#!/usr/bin/env python3
"""Headless CLO3D Lite Viewer diagnostic linter (`--check`).

Follows a browser / TypeScript-linter philosophy rather than a blocking compiler gate:
  - Only fatal syntax/unrenderable errors (missing/empty garment OBJ, corrupt mesh,
    0 geometry, NaN/Inf exploded coordinates) mark `renderable=False` / `verdict="ERROR"`.
  - All 2D pattern, M40 standard-size, 3D physics (Wrinkle, Fit, Strain, Stress,
    Pressure, Air-Gap, Penetration, Self-Intersection, Normals), and optional asset
    findings are reported as structured advisory `WARN` / `INFO` diagnostics so the
    garment always renders/bakes completely and the agent decides what to improve.

Pure Python stdlib compatible; automatically accelerates vectorized math when
NumPy is installed (both macOS and Boat Linux VMs ship NumPy).
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import os
import re
import struct
import sys
import time
from collections import defaultdict
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

try:
    import numpy as np  # type: ignore
except Exception:  # pragma: no cover - stdlib fallback
    np = None  # type: ignore

VIEWER_DIR = Path(__file__).resolve().parent
SHARED_DIR = VIEWER_DIR.parent / "shared"
REPO_ROOT = VIEWER_DIR.parent.parent
MCP_DIR = REPO_ROOT / "mcp"
SIZE_CHART_CSV = REPO_ROOT / "assets" / "standard_women_size_chart_cm.csv"
for _p in (VIEWER_DIR, SHARED_DIR, MCP_DIR):
    if _p.is_dir() and str(_p) not in sys.path:
        sys.path.insert(0, str(_p))

from clo_bundle_parser import (  # noqa: E402
    _find_avatar_obj,
    parse_clo_avatar_bundle,
    parse_clo_garment_bundle,
)

try:
    from garment_dimensions import extract_dimensions_for_garment_dir  # noqa: E402
except Exception:  # pragma: no cover
    extract_dimensions_for_garment_dir = None  # type: ignore

try:
    from et_prj_parser import measure_aama_dxf_industrial_specs, parse_aama_dxf  # noqa: E402
except Exception:  # pragma: no cover
    measure_aama_dxf_industrial_specs = None  # type: ignore
    parse_aama_dxf = None  # type: ignore

try:
    from gate_2d_cad import _inspect_dxf_layers_and_geometry  # noqa: E402
except Exception:  # pragma: no cover
    _inspect_dxf_layers_and_geometry = None  # type: ignore

try:
    from pattern_2d_check import check_pattern_2d  # noqa: E402
except Exception:  # pragma: no cover
    check_pattern_2d = None  # type: ignore


MM_TO_M = 0.001
SHARP_FOLD_DEG = 20.0
SEVERE_CREASE_DEG = 45.0
DEFAULT_TARGET_SIZE = "M"

# Canonical M40 (US 10 / 40码) fallback when CSV is absent
DEFAULT_M40_CONTRACT_CM: Dict[str, Any] = {
    "size_preset": "M",
    "size_label_zh": "M码",
    "factory_size": "40码",
    "us_size": "10",
    "height_range_cm": "166-169",
    "height_cm": 167.5,
    "neck_cm": 38.10,
    "shoulder_width_cm": 40.50,
    "bust_cm": 93.35,
    "bust_height_cm": 26.99,
    "bust_span_cm": 20.64,
    "back_waist_length_cm": 42.86,
    "waist_cm": 73.66,
    "upper_hip_cm": 93.03,
    "hip_cm": 100.33,
    "arm_length_cm": 60.0,
    "bicep_cm": 29.0,
    "wrist_cm": 16.0,
}


def load_target_size_contract(size_preset: str = DEFAULT_TARGET_SIZE) -> Dict[str, Any]:
    """Load canonical target size contract (default M / 40码 / US 10) from standard_women_size_chart_cm.csv."""
    target = str(size_preset or DEFAULT_TARGET_SIZE).strip().upper()
    out: Dict[str, Any] = dict(DEFAULT_M40_CONTRACT_CM)
    out["size_preset"] = target
    out["source"] = str(SIZE_CHART_CSV) if SIZE_CHART_CSV.is_file() else "builtin_m40_default"
    if SIZE_CHART_CSV.is_file():
        matched_row: Optional[Dict[str, str]] = None
        with SIZE_CHART_CSV.open("r", encoding="utf-8-sig", newline="") as fh:
            for row in csv.DictReader(fh):
                preset = str(row.get("size_preset") or "").strip().upper()
                fsize = str(row.get("factory_size") or "").strip().upper()
                is_def = str(row.get("is_default_preset") or "").strip().lower() == "true"
                # Support "M", "M40", "40码", "38码", etc.
                if target in (fsize, f"{preset}{fsize.replace('码', '')}"):
                    matched_row = row
                    break
                if preset == target:
                    if is_def:
                        matched_row = row
                        break
                    if matched_row is None:
                        matched_row = row
        if matched_row is not None:
            out["size_preset"] = str(matched_row.get("size_preset") or target).strip().upper()
            for s_key in ("size_label_zh", "factory_size", "us_size", "height_range_cm"):
                if matched_row.get(s_key):
                    out[s_key] = str(matched_row[s_key]).strip()
            for f_key in (
                "height_cm",
                "neck_cm",
                "shoulder_width_cm",
                "bust_cm",
                "bust_height_cm",
                "bust_span_cm",
                "back_waist_length_cm",
                "waist_cm",
                "upper_hip_cm",
            ):
                if matched_row.get(f_key):
                    try:
                        out[f_key] = round(float(matched_row[f_key]), 2)
                    except ValueError:
                        pass
            if matched_row.get("under_hip_cm"):
                try:
                    out["hip_cm"] = round(float(matched_row["under_hip_cm"]), 2)
                except ValueError:
                    pass
    arm_map = {
        "XS": (57.5, 26.0, 14.5),
        "S": (58.5, 27.5, 15.0),
        "M": (60.0, 29.0, 16.0),
        "L": (61.5, 31.0, 16.5),
        "XL": (62.5, 33.5, 17.5),
        "XXL": (63.5, 36.0, 18.5),
        "3XL": (64.5, 37.5, 19.0),
    }
    if target in arm_map:
        out["arm_length_cm"], out["bicep_cm"], out["wrist_cm"] = arm_map[target]
    return out

REQUIRED_RENDERS = (
    "render_front.png",
    "render_back.png",
    "render_left.png",
    "render_right.png",
    "render_34_left.png",
    "render_34_right.png",
)

# Check profiles: standard (default), fitted (bodycon/knit), relaxed (oversized/draped)
CHECK_PROFILES: Dict[str, Dict[str, float]] = {
    "standard": {
        "penetration_fail_pct": 0.5,
        "penetration_warn_pct": 0.1,
        "deep_penetration_fail_mm": -2.5,
        "self_intersection_fail_count": 25,
        "self_intersection_warn_count": 1,
        "inverted_normal_fail_pct": 15.0,
        "inverted_normal_warn_pct": 5.0,
        "fit_cant_wear_fail_pct": 2.0,
        "fit_cant_wear_warn_pct": 0.2,
        "fit_tight_fail_pct": 25.0,
        "fit_tight_warn_pct": 10.0,
        "strain_p95_fail_pct": 118.0,
        "strain_p95_warn_pct": 108.0,
        "stress_p95_fail_kpa": 45.0,
        "stress_p95_warn_kpa": 25.0,
        "pressure_p95_fail_kpa": 3.5,
        "pressure_p95_warn_kpa": 2.0,
        "wrinkle_sharp_fold_fail_pct": 18.0,
        "wrinkle_sharp_fold_warn_pct": 8.0,
        "wrinkle_severe_crease_fail_pct": 3.0,
        "wrinkle_severe_crease_warn_pct": 0.8,
        "wrinkle_mean_fail_deg": 14.0,
        "wrinkle_mean_warn_deg": 9.0,
        "airgap_excess_tenting_warn_pct": 15.0,
    },
    "fitted": {
        "penetration_fail_pct": 0.5,
        "penetration_warn_pct": 0.1,
        "deep_penetration_fail_mm": -2.5,
        "self_intersection_fail_count": 20,
        "self_intersection_warn_count": 1,
        "inverted_normal_fail_pct": 15.0,
        "inverted_normal_warn_pct": 5.0,
        "fit_cant_wear_fail_pct": 5.0,
        "fit_cant_wear_warn_pct": 1.0,
        "fit_tight_fail_pct": 40.0,
        "fit_tight_warn_pct": 20.0,
        "strain_p95_fail_pct": 122.0,
        "strain_p95_warn_pct": 112.0,
        "stress_p95_fail_kpa": 55.0,
        "stress_p95_warn_kpa": 32.0,
        "pressure_p95_fail_kpa": 4.0,
        "pressure_p95_warn_kpa": 2.5,
        "wrinkle_sharp_fold_fail_pct": 12.0,
        "wrinkle_sharp_fold_warn_pct": 5.0,
        "wrinkle_severe_crease_fail_pct": 2.0,
        "wrinkle_severe_crease_warn_pct": 0.5,
        "wrinkle_mean_fail_deg": 11.0,
        "wrinkle_mean_warn_deg": 7.0,
        "airgap_excess_tenting_warn_pct": 8.0,
    },
    "relaxed": {
        "penetration_fail_pct": 0.5,
        "penetration_warn_pct": 0.1,
        "deep_penetration_fail_mm": -2.5,
        "self_intersection_fail_count": 30,
        "self_intersection_warn_count": 1,
        "inverted_normal_fail_pct": 15.0,
        "inverted_normal_warn_pct": 5.0,
        "fit_cant_wear_fail_pct": 2.0,
        "fit_cant_wear_warn_pct": 0.2,
        "fit_tight_fail_pct": 20.0,
        "fit_tight_warn_pct": 8.0,
        "strain_p95_fail_pct": 115.0,
        "strain_p95_warn_pct": 107.0,
        "stress_p95_fail_kpa": 40.0,
        "stress_p95_warn_kpa": 22.0,
        "pressure_p95_fail_kpa": 3.0,
        "pressure_p95_warn_kpa": 1.8,
        "wrinkle_sharp_fold_fail_pct": 24.0,
        "wrinkle_sharp_fold_warn_pct": 12.0,
        "wrinkle_severe_crease_fail_pct": 4.5,
        "wrinkle_severe_crease_warn_pct": 1.5,
        "wrinkle_mean_fail_deg": 17.0,
        "wrinkle_mean_warn_deg": 11.5,
        "airgap_excess_tenting_warn_pct": 30.0,
    },
}


def clo_get_strain_limit_pct(stiffness_clo: float) -> float:
    """Exact CLO3D wearable strain limit (%) matching studio3d.js / libCloScene.dylib."""
    k = max(0.0, float(stiffness_clo or 0.0))
    if k < 10000.0:
        return 160.0
    if k < 100000.0:
        return 160.0 - 20.0 * (k - 10000.0) / 90000.0
    if k < 300000.0:
        return 140.0 - 20.0 * (k - 100000.0) / 200000.0
    if k < 600000.0:
        return 120.0 - 10.0 * (k - 300000.0) / 300000.0
    return 110.0


def _read_clo_range_bounds(fm_settings: Optional[Dict[str, Any]], map_key: str, dmin: float, dmax: float) -> Tuple[float, float]:
    ranges = (fm_settings or {}).get(map_key, {}).get("listRanges")
    if not isinstance(ranges, list) or not ranges:
        return dmin, dmax
    vals = []
    for r in ranges:
        try:
            v = float(r.get("value"))
            if math.isfinite(v):
                vals.append(v)
        except Exception:
            pass
    if not vals or max(vals) <= min(vals):
        return dmin, dmax
    return min(vals), max(vals)


def _read_clo_fit_thresholds(fm_settings: Optional[Dict[str, Any]]) -> Tuple[float, float]:
    ranges = (fm_settings or {}).get("fitmap", {}).get("listRanges")
    tight, cant_wear = 80.0, 100.0
    if isinstance(ranges, list):
        for r in ranges:
            name = str(r.get("qsNameUTF8") or r.get("qsName") or "").lower()
            try:
                v = float(r.get("value"))
            except Exception:
                continue
            if not math.isfinite(v):
                continue
            if "tight" in name:
                tight = v
            elif "wear" in name:
                cant_wear = v
    if cant_wear <= tight:
        return 80.0, 100.0
    return tight, cant_wear


def _unpack_bundle(blob: bytes) -> Tuple[Dict[str, Any], memoryview]:
    hlen = struct.unpack_from("<I", blob, 0)[0]
    meta = json.loads(blob[4 : 4 + hlen].decode("utf-8"))
    body = memoryview(blob)[4 + hlen :]
    return meta, body


def _slice_f32(body: memoryview, desc: Dict[str, Any]) -> Any:
    off = int(desc["offset"])
    length = int(desc["length"])
    raw = body[off : off + length]
    if np is not None:
        return np.frombuffer(raw, dtype="<f4").copy()
    return list(struct.unpack(f"<{length // 4}f", raw))


def _slice_u32(body: memoryview, desc: Dict[str, Any]) -> Any:
    off = int(desc["offset"])
    length = int(desc["length"])
    raw = body[off : off + length]
    if np is not None:
        return np.frombuffer(raw, dtype="<u4").copy()
    return list(struct.unpack(f"<{length // 4}I", raw))


def _apply_matrix4_mm_to_m(pts_mm: Any, mat16: Sequence[float]) -> Any:
    """Apply column-major 4x4 matrix (Three.js Matrix4) and convert mm -> m."""
    if np is not None:
        pts = pts_mm.reshape(-1, 3).astype(np.float64, copy=False)
        m = np.array(mat16, dtype=np.float64).reshape(4, 4).T  # column-major -> row-major
        out = pts @ m[:3, :3].T + m[:3, 3]
        return out * MM_TO_M
    m = mat16
    out = []
    for i in range(0, len(pts_mm), 3):
        x, y, z = pts_mm[i], pts_mm[i + 1], pts_mm[i + 2]
        wx = (m[0] * x + m[4] * y + m[8] * z + m[12]) * MM_TO_M
        wy = (m[1] * x + m[5] * y + m[9] * z + m[13]) * MM_TO_M
        wz = (m[2] * x + m[6] * y + m[10] * z + m[14]) * MM_TO_M
        out.append((wx, wy, wz))
    return out


def _percentile(sorted_vals: Sequence[float], q: float) -> float:
    n = len(sorted_vals)
    if n == 0:
        return 0.0
    idx = min(n - 1, max(0, int(math.floor(n * q))))
    return float(sorted_vals[idx])


def _classify_zone(x: float, y: float, z: float, av_bounds: Tuple[float, float, float, float, float, float]) -> str:
    """Classify a 3D garment vertex (meters) into an anatomical body zone."""
    min_x, max_x, min_y, max_y, min_z, max_z = av_bounds
    h = max(0.5, max_y - min_y)
    cx = 0.5 * (min_x + max_x)
    cz = 0.5 * (min_z + max_z)
    ry = (y - min_y) / h  # 0=feet, ~0.82=neck, ~0.77=shoulder, ~0.71=chest, ~0.61=waist, ~0.52=hip
    dx = x - cx
    dz = z - cz
    abs_x = abs(dx)
    side = "left" if dx > 0 else "right"  # +X is avatar's anatomical left in CLO/Mia

    if ry >= 0.805 and abs_x < 0.14:
        return "collar_neck"
    if abs_x >= 0.21:
        if ry >= 0.72:
            return f"upper_sleeve_{side}"
        return f"sleeve_{side}"
    if ry >= 0.755:
        if abs_x >= 0.11:
            return f"shoulder_{side}"
        return "collar_neck"
    if ry >= 0.68:
        if abs_x >= 0.145:
            return f"armhole_underarm_{side}"
        return "chest_front" if dz >= 0 else "upper_back"
    if ry >= 0.58:
        return "waist_front" if dz >= 0 else "waist_back"
    if ry >= 0.46:
        return "hip_hem_front" if dz >= 0 else "hip_hem_back"
    return "lower_skirt_leg"


def _check_assets_and_mtl(garment_dir: Path, spu: str, avatar_path: Optional[Path]) -> Dict[str, Any]:
    """Verify CAD/export/render/texture file existence and MTL references."""
    obj_candidates = sorted(garment_dir.glob("*_garment.obj")) or sorted(garment_dir.glob("*.obj"))
    obj_candidates = [p for p in obj_candidates if "avatar" not in p.name.lower()]
    garment_obj = obj_candidates[0] if obj_candidates else None

    mtl_candidates = sorted(garment_dir.glob("*_garment.mtl")) or sorted(garment_dir.glob("*.mtl"))
    mtl_candidates = [p for p in mtl_candidates if "avatar" not in p.name.lower()]
    garment_mtl = mtl_candidates[0] if mtl_candidates else None

    zprj_candidates = sorted(garment_dir.glob("*.zprj"))
    dxf_candidates = [p for p in sorted(garment_dir.glob("*.dxf")) if not re.search(r"golden|(?:^|[-_])gt(?:[-_.]|$)", p.name, re.I)]
    dxf_selected = next((p for name in (f"{spu}_pattern.dxf", f"{spu}.dxf") for p in dxf_candidates if p.name == name), None)
    if dxf_selected is None and len(dxf_candidates) == 1:
        dxf_selected = dxf_candidates[0]
    resolved_avatar = _find_avatar_obj(garment_dir, avatar_path)

    missing_required: List[str] = []
    missing_recommended: List[str] = []
    empty_files: List[str] = []

    def _chk(path: Optional[Path], label: str, required: bool = True) -> Optional[str]:
        if path is None or not path.is_file():
            (missing_required if required else missing_recommended).append(label)
            return None
        if path.stat().st_size == 0:
            empty_files.append(path.name)
            return None
        return path.name

    _chk(garment_obj, f"{spu}_garment.obj", required=True)
    _chk(garment_mtl, f"{spu}_garment.mtl", required=False)
    _chk(zprj_candidates[0] if zprj_candidates else None, f"{spu}_final.zprj", required=False)
    _chk(dxf_selected, f"{spu}_pattern.dxf", required=False)
    _chk(resolved_avatar, "avatar_mia.obj", required=False)
    _chk(garment_dir / "ref_front.jpg", "ref_front.jpg", required=False)
    _chk(garment_dir / "pattern_2d.png", "pattern_2d.png", required=False)

    present_renders: List[str] = []
    for rname in REQUIRED_RENDERS:
        rp = garment_dir / rname
        if rp.is_file() and rp.stat().st_size > 0:
            present_renders.append(rname)
        else:
            missing_recommended.append(rname)

    broken_textures: List[str] = []
    resolved_textures: List[str] = []
    if garment_mtl is not None and garment_mtl.is_file():
        tex_re = re.compile(r"^\s*(?:map_Kd|map_Ks|map_Ka|map_d|map_Bump|bump|norm)\s+(.+?)\s*$", re.IGNORECASE)
        for line in garment_mtl.read_text(encoding="utf-8", errors="ignore").splitlines():
            m = tex_re.match(line)
            if not m:
                continue
            tok = m.group(1).strip().strip('"').strip("'")
            # Strip optional MTL flags like -bm 1.0
            parts = tok.split()
            tex_ref = parts[-1] if parts else tok
            cand = garment_dir / tex_ref
            if not cand.is_file():
                cand_base = garment_dir / Path(tex_ref).name
                if cand_base.is_file() and cand_base.stat().st_size > 0:
                    resolved_textures.append(cand_base.name)
                else:
                    broken_textures.append(tex_ref)
            elif cand.stat().st_size == 0:
                broken_textures.append(tex_ref)
            else:
                resolved_textures.append(cand.name)

    return {
        "garment_obj": garment_obj.name if garment_obj else None,
        "garment_mtl": garment_mtl.name if garment_mtl else None,
        "zprj": zprj_candidates[0].name if zprj_candidates else None,
        "dxf": dxf_selected.name if dxf_selected else None,
        "avatar_obj": str(resolved_avatar) if resolved_avatar else None,
        "present_renders": present_renders,
        "render_count": len(present_renders),
        "resolved_textures": sorted(set(resolved_textures)),
        "broken_textures": sorted(set(broken_textures)),
        "missing_required": missing_required,
        "missing_recommended": missing_recommended,
        "empty_files": empty_files,
    }


def _smooth_vertex_scalar_np(vals: Any, adj_lists: List[List[int]], passes: int = 1) -> Any:
    src = vals.copy()
    nv = len(src)
    for _ in range(passes):
        dst = src.copy()
        for i in range(nv):
            nbs = adj_lists[i]
            if nbs:
                dst[i] = 0.52 * src[i] + 0.48 * float(src[nbs].mean())
        src = dst
    return src


def _closest_point_on_triangles_batch(p: Any, ta: Any, tb: Any, tc: Any) -> Tuple[Any, Any]:
    """Vectorized closest-point-on-triangle for one point p (3,) against K triangles (K,3)."""
    ab = tb - ta
    ac = tc - ta
    ap = p - ta
    d1 = np.einsum("ij,ij->i", ab, ap)
    d2 = np.einsum("ij,ij->i", ac, ap)

    bp = p - tb
    d3 = np.einsum("ij,ij->i", ab, bp)
    d4 = np.einsum("ij,ij->i", ac, bp)

    cp = p - tc
    d5 = np.einsum("ij,ij->i", ab, cp)
    d6 = np.einsum("ij,ij->i", ac, cp)

    vc = d1 * d4 - d3 * d2
    vb = d5 * d2 - d1 * d6
    va = d3 * d6 - d5 * d4

    # Default: interior projection
    denom = va + vb + vc
    safe_denom = np.where(np.abs(denom) > 1e-18, denom, 1.0)
    v_int = vb / safe_denom
    w_int = vc / safe_denom
    q = ta + ab * v_int[:, None] + ac * w_int[:, None]

    # Region 6: edge BC
    m6 = (va <= 0.0) & ((d4 - d3) >= 0.0) & ((d5 - d6) >= 0.0)
    if np.any(m6):
        den = (d4[m6] - d3[m6]) + (d5[m6] - d6[m6])
        w = (d4[m6] - d3[m6]) / np.where(np.abs(den) > 1e-18, den, 1.0)
        q[m6] = tb[m6] + (tc[m6] - tb[m6]) * w[:, None]

    # Region 5: edge AC
    m5 = (vb <= 0.0) & (d2 >= 0.0) & (d6 <= 0.0)
    if np.any(m5):
        den = d2[m5] - d6[m5]
        w = d2[m5] / np.where(np.abs(den) > 1e-18, den, 1.0)
        q[m5] = ta[m5] + ac[m5] * w[:, None]

    # Region 4: vertex C
    m4 = (d6 >= 0.0) & (d5 <= d6)
    if np.any(m4):
        q[m4] = tc[m4]

    # Region 3: edge AB
    m3 = (vc <= 0.0) & (d1 >= 0.0) & (d3 <= 0.0)
    if np.any(m3):
        den = d1[m3] - d3[m3]
        v = d1[m3] / np.where(np.abs(den) > 1e-18, den, 1.0)
        q[m3] = ta[m3] + ab[m3] * v[:, None]

    # Region 2: vertex B
    m2 = (d3 >= 0.0) & (d4 <= d3)
    if np.any(m2):
        q[m2] = tb[m2]

    # Region 1: vertex A
    m1 = (d1 <= 0.0) & (d2 <= 0.0)
    if np.any(m1):
        q[m1] = ta[m1]

    diff = p - q
    d2_out = np.einsum("ij,ij->i", diff, diff)
    return q, d2_out


def _build_avatar_spatial_np(av_verts_m: Any, av_tris: Any, cell_size: float = 0.03) -> Dict[str, Any]:
    inv_cell = 1.0 / cell_size
    ta = av_verts_m[av_tris[:, 0]]
    tb = av_verts_m[av_tris[:, 1]]
    tc = av_verts_m[av_tris[:, 2]]
    e1 = tb - ta
    e2 = tc - ta
    normals = np.cross(e1, e2)
    lens = np.linalg.norm(normals, axis=1, keepdims=True)
    normals = np.where(lens > 1e-12, normals / np.where(lens > 1e-12, lens, 1.0), 0.0)

    tri_min = np.floor(np.minimum(np.minimum(ta, tb), tc) * inv_cell).astype(np.int32)
    tri_max = np.floor(np.maximum(np.maximum(ta, tb), tc) * inv_cell).astype(np.int32)

    grid: Dict[Tuple[int, int, int], List[int]] = defaultdict(list)
    for t in range(len(av_tris)):
        x0, y0, z0 = int(tri_min[t, 0]), int(tri_min[t, 1]), int(tri_min[t, 2])
        x1, y1, z1 = int(tri_max[t, 0]), int(tri_max[t, 1]), int(tri_max[t, 2])
        for gx in range(x0, x1 + 1):
            for gy in range(y0, y1 + 1):
                for gz in range(z0, z1 + 1):
                    grid[(gx, gy, gz)].append(t)

    # Convert bucket lists to numpy index arrays for fast vectorized lookup
    grid_np = {k: np.array(v, dtype=np.int32) for k, v in grid.items()}
    return {
        "grid": grid_np,
        "cell_size": cell_size,
        "inv_cell": inv_cell,
        "ta": ta,
        "tb": tb,
        "tc": tc,
        "tri_normals": normals,
    }


def _query_signed_avatar_distances_np(spatial: Dict[str, Any], pts_m: Any) -> Tuple[Any, Any]:
    """Query signed distances (meters) and nearest avatar normals for all vertices in pts_m (N,3)."""
    grid = spatial["grid"]
    cell_size = spatial["cell_size"]
    inv_cell = spatial["inv_cell"]
    ta = spatial["ta"]
    tb = spatial["tb"]
    tc = spatial["tc"]
    tri_normals = spatial["tri_normals"]

    n = len(pts_m)
    signed_m = np.full(n, 0.15, dtype=np.float64)
    hit_normals = np.zeros((n, 3), dtype=np.float64)

    # Group query vertices by grid cell so every cell gathers its candidate triangles ONCE!
    cells = np.floor(pts_m * inv_cell).astype(np.int32)
    cell_buckets: Dict[Tuple[int, int, int], List[int]] = defaultdict(list)
    for i in range(n):
        cell_buckets[(int(cells[i, 0]), int(cells[i, 1]), int(cells[i, 2]))].append(i)

    for (cx, cy, cz), v_indices in cell_buckets.items():
        # Collect triangles within Chebyshev radius r=0..5 until all verts in cell are certified
        cand_list = []
        seen_tris = set()
        # Start with r=0..1 (immediate 3x3x3 neighborhood covers >90% of cloth vertices within 30-60mm)
        for r in range(0, 6):
            added = False
            for dx in range(-r, r + 1):
                for dy in range(-r, r + 1):
                    for dz in range(-r, r + 1):
                        if r > 0 and max(abs(dx), abs(dy), abs(dz)) < r:
                            continue
                        b = grid.get((cx + dx, cy + dy, cz + dz))
                        if b is not None:
                            for tid in b.tolist():
                                if tid not in seen_tris:
                                    seen_tris.add(tid)
                                    cand_list.append(tid)
                                    added = True
            if cand_list and (r >= 1):
                # Evaluate current cell vertices against gathered triangles
                c_idx = np.array(cand_list, dtype=np.int32)
                c_ta, c_tb, c_tc = ta[c_idx], tb[c_idx], tc[c_idx]
                all_done = True
                for vi in v_indices:
                    p = pts_m[vi]
                    q, d2 = _closest_point_on_triangles_batch(p, c_ta, c_tb, c_tc)
                    best_k = int(np.argmin(d2))
                    best_d2 = float(d2[best_k])
                    min_bound = min(
                        p[0] - (cx - r) * cell_size, (cx + r + 1) * cell_size - p[0],
                        p[1] - (cy - r) * cell_size, (cy + r + 1) * cell_size - p[1],
                        p[2] - (cz - r) * cell_size, (cz + r + 1) * cell_size - p[2],
                    )
                    if best_d2 <= min_bound * min_bound or r == 5:
                        dist = math.sqrt(max(0.0, best_d2))
                        tid = int(c_idx[best_k])
                        nrm = tri_normals[tid]
                        dot = float(np.dot(p - q[best_k], nrm))
                        signed_m[vi] = dist if dot >= 0.0 else -dist
                        hit_normals[vi] = nrm
                    else:
                        all_done = False
                if all_done:
                    break
            elif r == 5 and cand_list:
                c_idx = np.array(cand_list, dtype=np.int32)
                c_ta, c_tb, c_tc = ta[c_idx], tb[c_idx], tc[c_idx]
                for vi in v_indices:
                    p = pts_m[vi]
                    q, d2 = _closest_point_on_triangles_batch(p, c_ta, c_tb, c_tc)
                    best_k = int(np.argmin(d2))
                    dist = math.sqrt(max(0.0, float(d2[best_k])))
                    tid = int(c_idx[best_k])
                    nrm = tri_normals[tid]
                    dot = float(np.dot(p - q[best_k], nrm))
                    signed_m[vi] = dist if dot >= 0.0 else -dist
                    hit_normals[vi] = nrm

    return signed_m, hit_normals


def _tri_tri_intersect_3d(a0: Any, a1: Any, a2: Any, b0: Any, b1: Any, b2: Any, eps: float = 1e-6) -> bool:
    """Fast Moller-style strict interior triangle-triangle intersection test in 3D."""
    # Plane of B
    nb = np.cross(b1 - b0, b2 - b0)
    nb_len = float(np.linalg.norm(nb))
    if nb_len < 1e-12:
        return False
    db = -float(np.dot(nb, b0))
    da0 = float(np.dot(nb, a0)) + db
    da1 = float(np.dot(nb, a1)) + db
    da2 = float(np.dot(nb, a2)) + db
    if (da0 > -eps and da1 > -eps and da2 > -eps) or (da0 < eps and da1 < eps and da2 < eps):
        return False

    # Plane of A
    na = np.cross(a1 - a0, a2 - a0)
    na_len = float(np.linalg.norm(na))
    if na_len < 1e-12:
        return False
    da = -float(np.dot(na, a0))
    db0 = float(np.dot(na, b0)) + da
    db1 = float(np.dot(na, b1)) + da
    db2 = float(np.dot(na, b2)) + da
    if (db0 > -eps and db1 > -eps and db2 > -eps) or (db0 < eps and db1 < eps and db2 < eps):
        return False

    # Intersection line direction D = na x nb
    D = np.cross(na, nb)
    axis = int(np.argmax(np.abs(D)))

    def _interval(p0: Any, p1: Any, p2: Any, d0: float, d1: float, d2: float) -> Optional[Tuple[float, float]]:
        # Find the isolated vertex on one side of the plane
        if (d0 * d1 > 0.0):
            iso, o1, o2 = (p2, d2), (p0, d0), (p1, d1)
        elif (d0 * d2 > 0.0):
            iso, o1, o2 = (p1, d1), (p0, d0), (p2, d2)
        elif (d1 * d2 > 0.0):
            iso, o1, o2 = (p0, d0), (p1, d1), (p2, d2)
        else:
            return None
        t1 = iso[1] / (iso[1] - o1[1])
        t2 = iso[1] / (iso[1] - o2[1])
        v1 = iso[0][axis] + (o1[0][axis] - iso[0][axis]) * t1
        v2 = iso[0][axis] + (o2[0][axis] - iso[0][axis]) * t2
        return (v1, v2) if v1 <= v2 else (v2, v1)

    ia = _interval(a0, a1, a2, da0, da1, da2)
    ib = _interval(b0, b1, b2, db0, db1, db2)
    if ia is None or ib is None:
        return False
    lo = max(ia[0], ib[0])
    hi = min(ia[1], ib[1])
    return (hi - lo) > 1e-5


def _detect_self_intersections_np(
    all_verts_m: Any,
    all_tris: Any,
    tri_piece_ids: Any,
    cell_size: float = 0.015,
    max_pairs_cap: int = 200,
) -> Dict[str, Any]:
    """Spatial-hash non-adjacent cloth triangle-triangle self-intersection check."""
    nf = len(all_tris)
    if nf == 0:
        return {"count": 0, "capped": False, "piece_pairs": []}
    ta = all_verts_m[all_tris[:, 0]]
    tb = all_verts_m[all_tris[:, 1]]
    tc = all_verts_m[all_tris[:, 2]]

    tmin = np.minimum(np.minimum(ta, tb), tc)
    tmax = np.maximum(np.maximum(ta, tb), tc)
    inv_cell = 1.0 / cell_size
    cmin = np.floor(tmin * inv_cell).astype(np.int32)
    cmax = np.floor(tmax * inv_cell).astype(np.int32)

    grid: Dict[Tuple[int, int, int], List[int]] = defaultdict(list)
    for t in range(nf):
        x0, y0, z0 = int(cmin[t, 0]), int(cmin[t, 1]), int(cmin[t, 2])
        x1, y1, z1 = int(cmax[t, 0]), int(cmax[t, 1]), int(cmax[t, 2])
        # Guard against giant exploded triangles flooding grid
        if (x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1) > 64:
            continue
        for gx in range(x0, x1 + 1):
            for gy in range(y0, y1 + 1):
                for gz in range(z0, z1 + 1):
                    grid[(gx, gy, gz)].append(t)

    tested = set()
    hits = 0
    capped = False
    piece_pair_counts: Dict[Tuple[int, int], int] = defaultdict(int)
    v0_all = all_tris[:, 0]
    v1_all = all_tris[:, 1]
    v2_all = all_tris[:, 2]

    # Quantized spatial weld check to ignore triangles that share an edge/vertex across seam boundaries
    qverts = np.round(all_verts_m * 2000.0).astype(np.int64)  # 0.5mm weld tolerance

    for bucket in grid.values():
        blen = len(bucket)
        if blen < 2 or blen > 120:
            continue
        for i in range(blen):
            t1 = bucket[i]
            t1_min = tmin[t1]
            t1_max = tmax[t1]
            a_set = {int(v0_all[t1]), int(v1_all[t1]), int(v2_all[t1])}
            for j in range(i + 1, blen):
                t2 = bucket[j]
                key = (t1, t2) if t1 < t2 else (t2, t1)
                if key in tested:
                    continue
                tested.add(key)
                # Fast AABB rejection
                if (
                    t1_max[0] < tmin[t2, 0] or tmax[t2, 0] < t1_min[0]
                    or t1_max[1] < tmin[t2, 1] or tmax[t2, 1] < t1_min[1]
                    or t1_max[2] < tmin[t2, 2] or tmax[t2, 2] < t1_min[2]
                ):
                    continue
                # Skip shared vertex indices
                if (
                    int(v0_all[t2]) in a_set
                    or int(v1_all[t2]) in a_set
                    or int(v2_all[t2]) in a_set
                ):
                    continue
                # Skip seam-adjacent triangles sharing welded 3D coordinates within 0.5mm
                qa = {tuple(qverts[int(v0_all[t1])]), tuple(qverts[int(v1_all[t1])]), tuple(qverts[int(v2_all[t1])])}
                if (
                    tuple(qverts[int(v0_all[t2])]) in qa
                    or tuple(qverts[int(v1_all[t2])]) in qa
                    or tuple(qverts[int(v2_all[t2])]) in qa
                ):
                    continue
                if _tri_tri_intersect_3d(ta[t1], tb[t1], tc[t1], ta[t2], tb[t2], tc[t2]):
                    hits += 1
                    p1, p2 = int(tri_piece_ids[t1]), int(tri_piece_ids[t2])
                    pp = (p1, p2) if p1 <= p2 else (p2, p1)
                    piece_pair_counts[pp] += 1
                    if hits >= max_pairs_cap:
                        capped = True
                        break
            if capped:
                break
        if capped:
            break

    return {
        "count": hits,
        "capped": capped,
        "piece_pairs": sorted(
            [{"piece_a_idx": k[0], "piece_b_idx": k[1], "count": v} for k, v in piece_pair_counts.items()],
            key=lambda x: -x["count"],
        )[:10],
    }


def _compute_piece_diagnostics_np(
    world3d: Any,
    raw2d_mm: Any,
    tri_pos: Any,
    shrink_weft: float,
    shrink_warp: float,
    fab_physics: Dict[str, Any],
    fm_config: Dict[str, float],
    is_trim: bool = False,
) -> Dict[str, Any]:
    """Exact NumPy port of studio3d.js::computeWeldedPieceDiagnostics."""
    nv = len(world3d)
    tris = tri_pos.reshape(-1, 3)
    nf = len(tris)

    s_weft = (shrink_weft if shrink_weft and shrink_weft > 0.1 else 1.0) * MM_TO_M
    s_warp = (shrink_warp if shrink_warp and shrink_warp > 0.1 else 1.0) * MM_TO_M

    k_weft_clo = max(2000.0, float(fab_physics.get("stretchWeft") or 20000.0))
    k_warp_clo = max(2000.0, float(fab_physics.get("stretchWarp") or 25000.0))
    exp_weft = max(0.0, float(fab_physics.get("expWeft") or 0.0))
    exp_warp = max(0.0, float(fab_physics.get("expWarp") or 0.0))
    has_exp_stiff = exp_weft > 0.5 or exp_warp > 0.5
    ku_nm = k_weft_clo * 0.0005
    kv_nm = k_warp_clo * 0.0005
    kh_nm = max(0.5, float(fab_physics.get("shearing") or 8500.0) * 0.0005)
    thk_m = max(0.00015, float(fab_physics.get("thicknessMm") or 0.5) * 0.001)

    weft_strain_limit_pct = clo_get_strain_limit_pct(k_weft_clo)
    warp_strain_limit_pct = clo_get_strain_limit_pct(k_warp_clo)
    wearable_strain_max_pct = clo_get_strain_limit_pct(0.5 * (k_weft_clo + k_warp_clo))

    ia, ib, ic = tris[:, 0], tris[:, 1], tris[:, 2]
    pa, pb, pc = world3d[ia], world3d[ib], world3d[ic]
    e1 = pb - pa
    e2 = pc - pa
    cross = np.cross(e1, e2)
    tri_lens = np.linalg.norm(cross, axis=1)
    deg_tri_count = int(np.sum(tri_lens <= 1e-12))
    safe_lens = np.where(tri_lens > 1e-12, tri_lens, 1.0)
    tri_normals = np.where((tri_lens > 1e-12)[:, None], cross / safe_lens[:, None], 0.0)

    vert_normals = np.zeros((nv, 3), dtype=np.float64)
    np.add.at(vert_normals, ia, cross)
    np.add.at(vert_normals, ib, cross)
    np.add.at(vert_normals, ic, cross)
    vn_len = np.linalg.norm(vert_normals, axis=1, keepdims=True)
    vert_normals = np.where(vn_len > 1e-12, vert_normals / np.where(vn_len > 1e-12, vn_len, 1.0), np.array([0.0, 0.0, 1.0]))

    area_sum = np.zeros(nv, dtype=np.float64)
    strain_ratio_sum = np.zeros(nv, dtype=np.float64)
    weft_strain_sum = np.zeros(nv, dtype=np.float64)
    warp_strain_sum = np.zeros(nv, dtype=np.float64)
    stress_kpa_sum = np.zeros(nv, dtype=np.float64)
    k_weft_eff_sum = np.zeros(nv, dtype=np.float64) if has_exp_stiff else None
    k_warp_eff_sum = np.zeros(nv, dtype=np.float64) if has_exp_stiff else None
    nodal_force_int = np.zeros((nv, 3), dtype=np.float64)

    if not is_trim and nf > 0:
        r2 = raw2d_mm.reshape(-1, 3).astype(np.float64, copy=False)
        du1 = (r2[ib, 0] - r2[ia, 0]) * s_weft
        dv1 = (r2[ib, 1] - r2[ia, 1]) * s_warp
        du2 = (r2[ic, 0] - r2[ia, 0]) * s_weft
        dv2 = (r2[ic, 1] - r2[ia, 1]) * s_warp
        det = du1 * dv2 - du2 * dv1
        area2d = 0.5 * np.abs(det)
        valid = area2d > 1e-10
        if np.any(valid):
            va, vb, vc = ia[valid], ib[valid], ic[valid]
            e1v, e2v = e1[valid], e2[valid]
            inv_det = 1.0 / det[valid]
            a2v = area2d[valid]
            gbu = dv2[valid] * inv_det
            gbv = -du2[valid] * inv_det
            gcu = -dv1[valid] * inv_det
            gcv = du1[valid] * inv_det
            gau = -(gbu + gcu)
            gav = -(gbv + gcv)

            wu = e1v * gbu[:, None] + e2v * gcu[:, None]
            wv = e1v * gbv[:, None] + e2v * gcv[:, None]
            cuu = np.einsum("ij,ij->i", wu, wu)
            cvv = np.einsum("ij,ij->i", wv, wv)
            cuv = np.einsum("ij,ij->i", wu, wv)

            lam_u = np.sqrt(np.maximum(1e-8, cuu))
            lam_v = np.sqrt(np.maximum(1e-8, cvv))
            eps_u = lam_u - 1.0
            eps_v = lam_v - 1.0
            gamma_uv = cuv / np.maximum(1e-6, lam_u * lam_v)

            tr = cuu + cvv
            disc = np.sqrt(np.maximum(0.0, (cuu - cvv) ** 2 + 4.0 * cuv * cuv))
            lam1 = np.sqrt(np.maximum(1e-8, 0.5 * (tr + disc)))

            eps_u_pos = np.maximum(0.0, eps_u)
            eps_v_pos = np.maximum(0.0, eps_v)
            mult_u = np.exp(np.minimum(1.30, 0.15 * exp_weft * eps_u_pos)) if exp_weft > 0.5 else np.ones_like(eps_u_pos)
            mult_v = np.exp(np.minimum(1.30, 0.15 * exp_warp * eps_v_pos)) if exp_warp > 0.5 else np.ones_like(eps_v_pos)

            tu = ku_nm * eps_u_pos * mult_u
            tv = kv_nm * eps_v_pos * mult_v
            th = kh_nm * gamma_uv
            sig_kpa = np.sqrt(tu * tu + tv * tv + th * th) / (thk_m * 1000.0)

            inv_lu = 1.0 / lam_u
            inv_lv = 1.0 / lam_v
            pu = (tu * inv_lu)[:, None] * wu + (th * inv_lv)[:, None] * wv
            pv = (tv * inv_lv)[:, None] * wv + (th * inv_lu)[:, None] * wu

            w_area = a2v / 3.0
            for idx_arr, gu, gv in ((va, gau, gav), (vb, gbu, gbv), (vc, gcu, gcv)):
                np.add.at(area_sum, idx_arr, w_area)
                np.add.at(strain_ratio_sum, idx_arr, lam1 * w_area)
                np.add.at(weft_strain_sum, idx_arr, eps_u * w_area)
                np.add.at(warp_strain_sum, idx_arr, eps_v * w_area)
                np.add.at(stress_kpa_sum, idx_arr, sig_kpa * w_area)
                if has_exp_stiff and k_weft_eff_sum is not None and k_warp_eff_sum is not None:
                    np.add.at(k_weft_eff_sum, idx_arr, k_weft_clo * mult_u * w_area)
                    np.add.at(k_warp_eff_sum, idx_arr, k_warp_clo * mult_v * w_area)
                f_contrib = a2v[:, None] * (pu * gu[:, None] + pv * gv[:, None])
                np.add.at(nodal_force_int, idx_arr, -f_contrib)

    # Edge map for dihedral angles (wrinkle curvature) & adjacency smoothing
    edge_map: Dict[int, List[int]] = {}
    ia_l, ib_l, ic_l = ia.tolist(), ib.tolist(), ic.tolist()
    for t in range(nf):
        a, b, c = ia_l[t], ib_l[t], ic_l[t]
        for x, y in ((a, b), (b, c), (c, a)):
            u, v = (x, y) if x < y else (y, x)
            key = u * nv + v
            e = edge_map.get(key)
            if e is None:
                edge_map[key] = [u, v, t, -1]
            elif e[3] == -1:
                e[3] = t

    dihedral_sum = np.zeros(nv, dtype=np.float64)
    dihedral_cnt = np.zeros(nv, dtype=np.int32)
    is_boundary = np.zeros(nv, dtype=np.uint8)
    adj_lists: List[List[int]] = [[] for _ in range(nv)]

    for u, v, t0, t1 in edge_map.values():
        adj_lists[u].append(v)
        adj_lists[v].append(u)
        if t1 == -1:
            is_boundary[u] = 1
            is_boundary[v] = 1
        else:
            dot = float(np.dot(tri_normals[t0], tri_normals[t1]))
            theta = math.acos(max(-1.0, min(1.0, dot)))
            dihedral_sum[u] += theta
            dihedral_cnt[u] += 1
            dihedral_sum[v] += theta
            dihedral_cnt[v] += 1

    strain_pct = np.full(nv, 100.0, dtype=np.float64)
    weft_strain_pct = np.zeros(nv, dtype=np.float64)
    warp_strain_pct = np.zeros(nv, dtype=np.float64)
    stress_kpa = np.zeros(nv, dtype=np.float64)
    curv_rad = np.zeros(nv, dtype=np.float64)

    if not is_trim:
        va_mask = area_sum > 1e-10
        if np.any(va_mask):
            inv_a = 1.0 / area_sum[va_mask]
            strain_pct[va_mask] = np.clip((strain_ratio_sum[va_mask] * inv_a) * 100.0, 70.0, 200.0)
            weft_strain_pct[va_mask] = np.clip((weft_strain_sum[va_mask] * inv_a) * 100.0, -50.0, 100.0)
            warp_strain_pct[va_mask] = np.clip((warp_strain_sum[va_mask] * inv_a) * 100.0, -50.0, 100.0)
            stress_kpa[va_mask] = np.clip(stress_kpa_sum[va_mask] * inv_a, 0.0, 300.0)

    interior_mask = (is_boundary == 0) & (dihedral_cnt > 0)
    curv_rad[interior_mask] = dihedral_sum[interior_mask] / dihedral_cnt[interior_mask]
    # Propagate interior curvature to boundary vertices like studio3d.js
    for i in range(nv):
        if is_boundary[i]:
            inbs = [nb for nb in adj_lists[i] if not is_boundary[nb]]
            if inbs:
                curv_rad[i] = float(curv_rad[inbs].mean())

    if not is_trim:
        strain_pct = _smooth_vertex_scalar_np(strain_pct, adj_lists, 1)
        weft_strain_pct = _smooth_vertex_scalar_np(weft_strain_pct, adj_lists, 1)
        warp_strain_pct = _smooth_vertex_scalar_np(warp_strain_pct, adj_lists, 1)
        stress_kpa = _smooth_vertex_scalar_np(stress_kpa, adj_lists, 1)

    fit_pct = np.zeros(nv, dtype=np.float64)
    if not is_trim:
        wear_ex = max(10.0, wearable_strain_max_pct - 100.0)
        weft_ex = max(10.0, weft_strain_limit_pct - 100.0)
        warp_ex = max(10.0, warp_strain_limit_pct - 100.0)
        if has_exp_stiff and k_weft_eff_sum is not None and k_warp_eff_sum is not None:
            for i in range(nv):
                if area_sum[i] > 1e-10:
                    inv_a = 1.0 / area_sum[i]
                    ku_eff = k_weft_eff_sum[i] * inv_a
                    kv_eff = k_warp_eff_sum[i] * inv_a
                    e_weft = max(10.0, clo_get_strain_limit_pct(ku_eff) - 100.0)
                    e_warp = max(10.0, clo_get_strain_limit_pct(kv_eff) - 100.0)
                    e_wear = max(10.0, clo_get_strain_limit_pct(0.5 * (ku_eff + kv_eff)) - 100.0)
                else:
                    e_weft, e_warp, e_wear = weft_ex, warp_ex, wear_ex
                fit_pct[i] = max(
                    (max(0.0, weft_strain_pct[i]) / e_weft) * 100.0,
                    (max(0.0, warp_strain_pct[i]) / e_warp) * 100.0,
                    (max(0.0, strain_pct[i] - 100.0) / e_wear) * 100.0,
                )
        else:
            weft_fit = (np.maximum(0.0, weft_strain_pct) / weft_ex) * 100.0
            warp_fit = (np.maximum(0.0, warp_strain_pct) / warp_ex) * 100.0
            prin_fit = (np.maximum(0.0, strain_pct - 100.0) / wear_ex) * 100.0
            fit_pct = np.maximum(np.maximum(weft_fit, warp_fit), prin_fit)

    return {
        "nv": nv,
        "nf": nf,
        "deg_tri_count": deg_tri_count,
        "vert_normals": vert_normals,
        "strain_pct": strain_pct,
        "weft_strain_pct": weft_strain_pct,
        "warp_strain_pct": warp_strain_pct,
        "stress_kpa": stress_kpa,
        "fit_pct": fit_pct,
        "curv_deg": curv_rad * (180.0 / math.pi),
        "is_boundary": is_boundary,
        "nodal_force_int": nodal_force_int,
        "dual_area": area_sum,
        "adj_lists": adj_lists,
        "wearable_strain_max_pct": wearable_strain_max_pct,
    }


def _poly_slice_width_mm(pts: Sequence[Tuple[float, float]], y_probe: float) -> Optional[float]:
    """Compute horizontal span (max_x - min_x) of polygon intersection at y = y_probe."""
    ixs: List[float] = []
    m = len(pts)
    for k in range(m):
        x0, y0 = pts[k]
        x1, y1 = pts[(k + 1) % m]
        if (y0 <= y_probe < y1) or (y1 <= y_probe < y0):
            t = (y_probe - y0) / (y1 - y0)
            ixs.append(x0 + t * (x1 - x0))
    if len(ixs) >= 2:
        return max(ixs) - min(ixs)
    return None


def _poly_area_cm2(pts: Sequence[Tuple[float, float]]) -> float:
    n = len(pts)
    if n < 3:
        return 0.0
    area2 = 0.0
    for i in range(n):
        x0, y0 = pts[i]
        x1, y1 = pts[(i + 1) % n]
        area2 += x0 * y1 - x1 * y0
    return abs(area2) * 0.5 / 100.0


def _classify_2d_piece_role(name: str, w_mm: float, h_mm: float) -> str:
    nl = name.lower()
    if any(k in nl for k in ("cuff", "袖口", "克夫")):
        return "cuff"
    if any(k in nl for k in ("hem", "下摆", "腰头", "waistband")):
        return "hem_band"
    if any(k in nl for k in ("collar", "neck", "cowl", "drape", "nape", "facing", "领", "贴")):
        if ("front" in nl or "back" in nl) and h_mm >= 360.0 and w_mm >= 280.0:
            return "front" if "front" in nl else "back"
        return "collar"
    if any(k in nl for k in ("sleeve", "袖")):
        return "sleeve"
    if any(k in nl for k in ("front", "前")):
        return "front"
    if any(k in nl for k in ("back", "后")):
        return "back"
    if nl in ("left", "right", "l", "r") and h_mm >= 340.0 and 180.0 <= w_mm <= 460.0:
        return "sleeve"
    return "other"


def _analyze_2d_pattern_dxf(
    garment_dir: Path,
    dxf_name: Optional[str],
    target_contract: Dict[str, Any],
) -> Tuple[Dict[str, Any], List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Run non-blocking 2D industrial pattern diagnostics on *_pattern.dxf."""
    warns: List[Dict[str, Any]] = []
    infos: List[Dict[str, Any]] = []
    if not dxf_name:
        warns.append({
            "code": "PATTERN_2D_DXF_MISSING",
            "severity": "WARN",
            "category": "2d_pattern",
            "priority": "medium",
            "metric": "pattern_2d.dxf",
            "observed": None,
            "threshold": "metric AAMA *_pattern.dxf present",
            "recommended_fix": "Export *_pattern.dxf from CLO3D so 2D industrial pattern diagnostics can inspect contours and M40 dimensions.",
        })
        return {"available": False, "dxf": None, "pieces": [], "industrial_specs_cm": {}}, warns, infos

    dxf_path = garment_dir / dxf_name
    if not dxf_path.is_file() or parse_aama_dxf is None or measure_aama_dxf_industrial_specs is None:
        return {"available": False, "dxf": dxf_name, "pieces": [], "industrial_specs_cm": {}}, warns, infos

    try:
        parsed_doc = parse_aama_dxf(dxf_path)
        dxf_meas = measure_aama_dxf_industrial_specs(dxf_path)
        layer_info = _inspect_dxf_layers_and_geometry(dxf_path) if _inspect_dxf_layers_and_geometry is not None else {}
    except Exception as exc:
        warns.append({
            "code": "PATTERN_2D_DXF_PARSE_ERROR",
            "severity": "WARN",
            "category": "2d_pattern",
            "priority": "medium",
            "metric": "pattern_2d.dxf",
            "observed": str(exc),
            "threshold": "valid metric AAMA DXF",
            "recommended_fix": "Re-export *_pattern.dxf in metric AAMA format from CLO3D.",
        })
        return {"available": False, "dxf": dxf_name, "error": str(exc), "pieces": [], "industrial_specs_cm": {}}, warns, infos

    specs = dict(dxf_meas.get("industrial_specs_cm") or {})
    # Distinguish real dart markings (explicit dart labels or Layer 8 dart entities) from CLO3D Layer 2/11 sew lines
    has_darts = bool(layer_info.get("dart_label_hits", 0) > 0)
    if not has_darts:
        try:
            dxf_txt = dxf_path.read_text(encoding="utf-8", errors="ignore")
            # Check for explicit Layer 8 internal polylines (excluding Layer 2/11 sew/frame lines)
            l8_polys = re.findall(r"(?m)^0\r?\n(?:LWPOLYLINE|POLYLINE)\r?\n8\r?\n(?:8|DART|dart)\r?\n", dxf_txt)
            has_darts = len(l8_polys) >= 2
        except Exception:
            has_darts = False
    hem_sagittas = dict(layer_info.get("hem_sagittas_mm") or {})
    sleeve_caps = list(layer_info.get("sleeve_cap_metrics") or [])

    pieces_2d: List[Dict[str, Any]] = []
    front_pieces: List[Dict[str, Any]] = []
    back_pieces: List[Dict[str, Any]] = []
    sleeve_pieces: List[Dict[str, Any]] = []
    collar_pieces: List[Dict[str, Any]] = []

    for rec in parsed_doc.get("pieces") or []:
        rings = rec.get("outer_rings") or []
        raw_pts = rings[0] if rings else (rec.get("boundary_mm") or rec.get("outer_mm") or [])
        pts = [(float(p[0]), float(p[1])) for p in raw_pts]
        if len(pts) < 3:
            continue
        name = str(rec.get("display_name") or rec.get("name") or "Piece")
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        min_x, max_x = min(xs), max(xs)
        min_y, max_y = min(ys), max(ys)
        w_mm = max_x - min_x
        h_mm = max_y - min_y
        role = _classify_2d_piece_role(name, w_mm, h_mm)

        # Sample width profile w(y_frac) from bottom (0.10) to top (0.90)
        profile_rows: List[Tuple[float, float]] = []
        for idx_f in range(4, 37):
            frac = idx_f * 0.025
            sw = _poly_slice_width_mm(pts, min_y + frac * h_mm)
            if sw is not None:
                profile_rows.append((frac, sw))

        waist_rows = [(f, w) for f, w in profile_rows if 0.20 <= f <= 0.48]
        waist_frac, waist_w_mm = min(waist_rows, key=lambda r: r[1]) if waist_rows else (0.35, w_mm)
        bust_rows = [(f, w) for f, w in profile_rows if max(waist_frac + 0.08, 0.45) <= f <= 0.78]
        bust_frac, bust_w_mm = max(bust_rows, key=lambda r: r[1]) if bust_rows else (0.60, w_mm)
        per_side_jump_mm = 0.5 * (bust_w_mm - waist_w_mm)
        dy_mm = max(50.0, (bust_frac - waist_frac) * h_mm)
        bulge_slope = per_side_jump_mm / dy_mm
        jump_ratio = bust_w_mm / max(1.0, waist_w_mm)

        # Approximate side-seam vertical-curve length on right edge between y_hem..y_bust
        side_pts = sorted(
            [p for p in pts if p[0] >= 0.5 * (min_x + max_x) and (min_y + 0.03 * h_mm) <= p[1] <= (min_y + bust_frac * h_mm)],
            key=lambda p: p[1],
        )
        side_seam_mm = 0.0
        if len(side_pts) >= 2:
            # Keep outer envelope points per 10mm Y band to avoid interior neckline/placket vertices
            band_max: Dict[int, Tuple[float, float]] = {}
            for px, py in side_pts:
                bk = int((py - min_y) // 10.0)
                cur = band_max.get(bk)
                if cur is None or px > cur[0]:
                    band_max[bk] = (px, py)
            env = [band_max[k] for k in sorted(band_max.keys())]
            for k in range(len(env) - 1):
                side_seam_mm += math.hypot(env[k + 1][0] - env[k][0], env[k + 1][1] - env[k][1])

        pinfo: Dict[str, Any] = {
            "name": name,
            "role": role,
            "n_points": len(pts),
            "width_cm": round(w_mm * 0.1, 2),
            "height_cm": round(h_mm * 0.1, 2),
            "area_cm2": round(_poly_area_cm2(pts), 1),
            "waist_width_cm": round(waist_w_mm * 0.1, 2),
            "bust_width_cm": round(bust_w_mm * 0.1, 2),
            "per_side_bust_bulge_mm": round(per_side_jump_mm, 1),
            "bust_bulge_slope": round(bulge_slope, 3),
            "bust_to_waist_width_ratio": round(jump_ratio, 3),
            "side_seam_approx_cm": round(side_seam_mm * 0.1, 2) if side_seam_mm > 0 else None,
        }
        pieces_2d.append(pinfo)
        if role == "front":
            front_pieces.append(pinfo)
        elif role == "back":
            back_pieces.append(pinfo)
        elif role == "sleeve":
            sleeve_pieces.append(pinfo)
        elif role == "collar":
            collar_pieces.append(pinfo)

        # Check A: Local side-seam bust bulge ("ear-shaped" distortion)
        if role in ("front", "back") and h_mm >= 360.0 and w_mm >= 280.0:
            if per_side_jump_mm >= 48.0 and (bulge_slope >= 0.30 or jump_ratio >= 1.32):
                warns.append({
                    "code": "PATTERN_2D_SIDE_SEAM_BULGE_EAR",
                    "severity": "WARN",
                    "category": "2d_pattern",
                    "priority": "high",
                    "metric": "pattern_2d.pieces[].per_side_bust_bulge_mm",
                    "observed": {
                        "piece": name,
                        "role": role,
                        "waist_width_cm": pinfo["waist_width_cm"],
                        "bust_width_cm": pinfo["bust_width_cm"],
                        "per_side_bust_bulge_mm": pinfo["per_side_bust_bulge_mm"],
                        "bulge_slope": pinfo["bust_bulge_slope"],
                        "bust_to_waist_ratio": pinfo["bust_to_waist_width_ratio"],
                        "has_internal_darts": has_darts,
                    },
                    "threshold": {"max_per_side_bulge_mm": 48.0, "max_slope": 0.30},
                    "recommended_fix": (
                        f"Piece `{name}` has an extreme side-seam bust bulge (+{pinfo['per_side_bust_bulge_mm']} mm/side, "
                        f"slope {pinfo['bust_bulge_slope']}). Start from an M40 industrial sloper (`mcp/factory_m40_sloper_blocks.py`) "
                        "and use bust/waist darts or calibrated knit stretch ease instead of pushing out the front side seam."
                    ),
                })

        # Check F: Low-vertex crude polygon piece (e.g., 6-vertex raw trapezoid cowl/collar)
        if role in ("collar", "front", "back", "sleeve") and len(pts) <= 8:
            infos.append({
                "code": "PATTERN_2D_SIMPLE_POLYGON_PIECE",
                "severity": "INFO",
                "category": "2d_pattern",
                "priority": "low",
                "metric": "pattern_2d.pieces[].n_points",
                "observed": {"piece": name, "role": role, "n_points": len(pts)},
                "threshold": "> 8 smooth curve points",
                "recommended_fix": f"Piece `{name}` only has {len(pts)} vertices; verify whether smooth curved shaping is needed for industrial grading.",
            })

    # Fill sleeve specs from detected paired sleeves if et_prj_parser missed generic names ("Left"/"Right")
    if sleeve_pieces:
        if specs.get("sleeve_length_cm") is None:
            specs["sleeve_length_cm"] = round(sum(p["height_cm"] for p in sleeve_pieces) / len(sleeve_pieces), 2)
        if specs.get("sleeve_bicep_cm") is None:
            specs["sleeve_bicep_cm"] = round(sum(p["width_cm"] for p in sleeve_pieces) / len(sleeve_pieces), 2)

    # Check B: Front vs Back bust/width imbalance
    if front_pieces and back_pieces:
        fp = max(front_pieces, key=lambda r: r["area_cm2"])
        bp = max(back_pieces, key=lambda r: r["area_cm2"])
        diff_cm = round(fp["bust_width_cm"] - bp["bust_width_cm"], 2)
        rel_diff = abs(diff_cm) / max(1.0, min(fp["bust_width_cm"], bp["bust_width_cm"]))
        if (abs(diff_cm) >= 4.0 or rel_diff >= 0.10) and not has_darts:
            warns.append({
                "code": "PATTERN_2D_FRONT_BACK_WIDTH_IMBALANCE",
                "severity": "WARN",
                "category": "2d_pattern",
                "priority": "high",
                "metric": "pattern_2d.front_minus_back_bust_cm",
                "observed": {
                    "front_piece": fp["name"],
                    "front_bust_cm": fp["bust_width_cm"],
                    "front_max_width_cm": fp["width_cm"],
                    "back_piece": bp["name"],
                    "back_bust_cm": bp["bust_width_cm"],
                    "back_max_width_cm": bp["width_cm"],
                    "diff_cm": diff_cm,
                    "relative_diff_pct": round(rel_diff * 100.0, 1),
                },
                "threshold": {"max_abs_diff_cm_without_darts": 4.0, "max_relative_diff_pct": 10.0},
                "recommended_fix": (
                    f"Front bust width ({fp['bust_width_cm']} cm) and Back bust width ({bp['bust_width_cm']} cm) differ by "
                    f"{diff_cm:+.2f} cm ({rel_diff*100:.1f}%) without bust darts; rebalance Front/Back widths on an M40 sloper block."
                ),
            })

        # Check C: Side-seam length mismatch
        if fp.get("side_seam_approx_cm") and bp.get("side_seam_approx_cm") and not has_darts:
            s_diff = round(float(fp["side_seam_approx_cm"]) - float(bp["side_seam_approx_cm"]), 2)
            if abs(s_diff) >= 1.8:
                warns.append({
                    "code": "PATTERN_2D_SIDE_SEAM_LENGTH_MISMATCH",
                    "severity": "WARN",
                    "category": "2d_pattern",
                    "priority": "medium",
                    "metric": "pattern_2d.front_minus_back_side_seam_cm",
                    "observed": {
                        "front_side_seam_cm": fp["side_seam_approx_cm"],
                        "back_side_seam_cm": bp["side_seam_approx_cm"],
                        "diff_cm": s_diff,
                    },
                    "threshold": {"max_abs_diff_cm_without_darts": 1.8},
                    "recommended_fix": "True Front and Back side-seam lengths/curves so they match cleanly without puckering or twisting.",
                })

    # Check D: Hourglass waist pinch without darts
    bust_a = specs.get("bust_cm")
    waist_a = specs.get("waist_cm")
    if isinstance(bust_a, (int, float)) and isinstance(waist_a, (int, float)):
        supp = round(float(bust_a) - float(waist_a), 2)
        if supp >= 16.0 and not has_darts:
            warns.append({
                "code": "PATTERN_2D_HOURGLASS_WAIST_PINCH",
                "severity": "WARN",
                "category": "2d_pattern",
                "priority": "medium",
                "metric": "pattern_2d.bust_minus_waist_cm",
                "observed": {"bust_cm": bust_a, "waist_cm": waist_a, "suppression_cm": supp, "has_internal_darts": False},
                "threshold": {"max_dartless_suppression_cm": 16.0},
                "recommended_fix": (
                    f"2D pattern removes {supp} cm from bust to waist solely via side seams with 0 darts (`挖侧缝代替收省`). "
                    "Distribute shaping into waist/bust darts or use a calibrated M40 knit sloper."
                ),
            })

    # Check E: 2D Dimensions vs M40 Target Size Contract
    t_bust = float(target_contract.get("bust_cm") or 93.35)
    t_waist = float(target_contract.get("waist_cm") or 73.66)
    t_bicep = float(target_contract.get("bicep_cm") or 29.0)
    t_label = f"{target_contract.get('size_preset', 'M')} ({target_contract.get('factory_size', '40码')})"
    size_deltas: Dict[str, Any] = {}
    size_issues: List[str] = []
    if isinstance(bust_a, (int, float)):
        d_b = round(float(bust_a) - t_bust, 2)
        size_deltas["bust_vs_target_body_cm"] = d_b
        if float(bust_a) < t_bust - 12.0:
            size_issues.append(f"2D bust {bust_a} cm is {d_b:+.1f} cm below {t_label} body ({t_bust} cm)")
    if isinstance(waist_a, (int, float)):
        d_w = round(float(waist_a) - t_waist, 2)
        size_deltas["waist_vs_target_body_cm"] = d_w
        if float(waist_a) < t_waist - 5.0:
            size_issues.append(f"2D waist {waist_a} cm is {d_w:+.1f} cm below {t_label} body ({t_waist} cm)")
    bicep_a = specs.get("sleeve_bicep_cm")
    if isinstance(bicep_a, (int, float)):
        d_bi = round(float(bicep_a) - t_bicep, 2)
        size_deltas["bicep_vs_target_body_cm"] = d_bi
        if float(bicep_a) < t_bicep - 2.0:
            size_issues.append(f"2D sleeve bicep {bicep_a} cm is narrower than {t_label} arm floor ({t_bicep - 2.0:.1f} cm)")
    if size_issues:
        warns.append({
            "code": "PATTERN_2D_UNDERSIZED_FOR_TARGET",
            "severity": "WARN",
            "category": "size_m40",
            "priority": "high",
            "metric": "pattern_2d.m40_deltas",
            "observed": {"measured_2d_cm": specs, "deltas_cm": size_deltas, "issues": size_issues},
            "threshold": {"target_size": t_label, "target_bust_cm": t_bust, "target_waist_cm": t_waist, "min_bicep_cm": round(t_bicep - 2.0, 1)},
            "recommended_fix": (
                f"2D pattern is drafted significantly smaller than target {t_label} ({'; '.join(size_issues)}). "
                "Draft from `mcp/factory_m40_sloper_blocks.py --size M` on an M40 avatar."
            ),
        })

    # Check G: Flat straight hem & missing collar trim (low-priority craft hints)
    if hem_sagittas:
        max_sag = max(hem_sagittas.values())
        if max_sag < 1.5:
            infos.append({
                "code": "PATTERN_2D_FLAT_STRAIGHT_HEM",
                "severity": "INFO",
                "category": "2d_pattern",
                "priority": "low",
                "metric": "pattern_2d.hem_sagittas_mm",
                "observed": hem_sagittas,
                "threshold": ">= 1.5 mm subtle side-seam hem lift",
                "recommended_fix": "Consider adding subtle side-seam hem lift (`起翘`) for cleaner hang on fitted tops.",
            })
    if not collar_pieces and (front_pieces or back_pieces):
        infos.append({
            "code": "PATTERN_2D_NO_NECK_TRIM_OR_FACING",
            "severity": "INFO",
            "category": "2d_pattern",
            "priority": "low",
            "metric": "pattern_2d.collar_piece_count",
            "observed": 0,
            "threshold": "neck binding / facing / collar piece when neckline requires finishing",
            "recommended_fix": "Verify whether neckline/placket needs a continuous binding (`拉捆`) or facing (`领贴`) via `generate_factory_trims_and_facings`.",
        })

    audit_2d = {
        "available": True,
        "dxf": dxf_name,
        "piece_count": len(pieces_2d),
        "has_internal_darts": has_darts,
        "has_hem_fold_lines": bool(layer_info.get("has_hem_fold_lines", False)),
        "collar_piece_count": len(collar_pieces),
        "sleeve_piece_count": len(sleeve_pieces),
        "hem_sagittas_mm": hem_sagittas,
        "sleeve_cap_metrics": sleeve_caps,
        "industrial_specs_cm": specs,
        "target_deltas_cm": size_deltas,
        "pieces": pieces_2d,
    }
    return audit_2d, warns, infos


def _recommend_sloper_block(
    pattern_2d: Dict[str, Any],
    dimensions_info: Optional[Dict[str, Any]],
    target_contract: Dict[str, Any],
    meta: Dict[str, Any],
) -> Dict[str, Any]:
    """Suggest the closest M40 industrial sloper block from mcp/factory_m40_sloper_blocks.py."""
    specs_2d = (pattern_2d or {}).get("industrial_specs_cm") or {}
    g3d = ((dimensions_info or {}).get("garment") or {}).get("measurements_cm") or {}
    bust_cm = specs_2d.get("bust_cm") or g3d.get("bust_cm")
    shoulder_cm = specs_2d.get("shoulder_width_cm") or g3d.get("shoulder_cm")
    t_bust = float(target_contract.get("bust_cm") or 93.35)
    t_sh = float(target_contract.get("shoulder_width_cm") or 40.50)

    # Check median fabric stretch stiffness from bundle meta
    stiffs: List[float] = []
    for fab in (meta.get("fabrics") or {}).values():
        ph = (fab or {}).get("physics") or {}
        sw = ph.get("stretchWeft")
        if isinstance(sw, (int, float)) and sw > 0:
            stiffs.append(float(sw))
    avg_stiff = (sum(stiffs) / len(stiffs)) if stiffs else 25000.0

    if (isinstance(shoulder_cm, (int, float)) and float(shoulder_cm) >= t_sh + 5.0) or (
        isinstance(bust_cm, (int, float)) and float(bust_cm) >= t_bust + 8.0
    ):
        block = "relaxed_drop_shoulder_top"
        reason = "Wide shoulder or positive-ease silhouette matches M40 relaxed drop-shoulder block."
    elif avg_stiff >= 60000.0:
        block = "woven_darted_bodice"
        reason = "Higher fabric stretch stiffness matches M40 woven darted bodice block (explicit bust & waist darts)."
    else:
        block = "knit_fitted_top"
        reason = "Stretch/medium knit fitted silhouette matches M40 knit fitted bodice + set-in sleeve block."

    size_preset = str(target_contract.get("size_preset") or DEFAULT_TARGET_SIZE).upper()
    return {
        "block_type": block,
        "size_preset": size_preset,
        "reason": reason,
        "cli_command": f"python3 mcp/factory_m40_sloper_blocks.py --block {block} --size {size_preset} --out-dxf <out.dxf>",
    }


def check_garment(
    garment_dir: Path,
    *,
    spu: Optional[str] = None,
    avatar_path: Optional[Path] = None,
    profile: str = "standard",
    target_size: str = DEFAULT_TARGET_SIZE,
    skip_self_intersection: bool = False,
) -> Dict[str, Any]:
    """Run headless Lite Viewer diagnostics (browser/TS-linter style: syntax errors vs advisory warnings)."""
    t0 = time.perf_counter()
    garment_dir = Path(garment_dir).expanduser().resolve()
    spu_id = spu or garment_dir.name
    thr = CHECK_PROFILES.get(profile, CHECK_PROFILES["standard"])
    target_contract = load_target_size_contract(target_size)

    assets = _check_assets_and_mtl(garment_dir, spu_id, avatar_path)
    syntax_errors: List[Dict[str, Any]] = []
    warnings: List[Dict[str, Any]] = []
    infos: List[Dict[str, Any]] = []

    def _warn(
        code: str,
        *,
        category: str,
        priority: str,
        metric: str,
        observed: Any,
        threshold: Any,
        recommended_fix: str,
        hotspots: Optional[Dict[str, Any]] = None,
    ) -> None:
        item: Dict[str, Any] = {
            "code": code,
            "severity": "WARN",
            "category": category,
            "priority": priority,
            "metric": metric,
            "observed": observed,
            "threshold": threshold,
            "recommended_fix": recommended_fix,
        }
        if hotspots:
            item["hotspots"] = hotspots
        warnings.append(item)

    if assets["missing_required"] or (assets["garment_obj"] is None) or (assets["garment_obj"] in assets["empty_files"]):
        syntax_errors.append({
            "code": "GARMENT_OBJ_MISSING",
            "severity": "ERROR",
            "category": "syntax",
            "priority": "fatal",
            "metric": "assets.garment_obj",
            "observed": {"missing": assets["missing_required"], "empty": assets["empty_files"]},
            "threshold": "non-empty *_garment.obj present",
            "recommended_fix": "Export a valid non-empty *_garment.obj mesh so Lite Viewer can render the 3D garment.",
        })
    if assets["avatar_obj"] is None:
        _warn(
            "AVATAR_OBJ_MISSING",
            category="assets",
            priority="medium",
            metric="assets.avatar_obj",
            observed=None,
            threshold="avatar_mia.obj / M40 avatar OBJ present",
            recommended_fix="Export the matching avatar OBJ alongside the garment to enable Air-Gap, Penetration, Pressure, and M40 size checks.",
        )
    if assets["broken_textures"]:
        _warn(
            "MTL_TEXTURE_MISSING",
            category="assets",
            priority="high",
            metric="assets.broken_textures",
            observed=assets["broken_textures"],
            threshold="0 missing MTL texture maps",
            recommended_fix="Copy or re-export every texture map referenced by *_garment.mtl into the garment directory (3D mesh still renders with fallback material).",
        )
    if assets["missing_recommended"]:
        infos.append({
            "code": "RECOMMENDED_ASSETS_MISSING",
            "severity": "INFO",
            "category": "assets",
            "priority": "low",
            "metric": "assets.missing_recommended",
            "observed": assets["missing_recommended"],
            "threshold": "zprj, dxf, mtl, pattern_2d.png, ref_front.jpg, and 6-view renders present",
            "recommended_fix": "Export full deliverable bundle (ZPRJ, DXF, MTL, 6-view renders, pattern_2d.png, ref_front.jpg) when ready for final handoff.",
        })

    # Always run 2D pattern audit (both contour/M40 audit and paper pattern_2d_check) as advisory WARN
    pattern_2d, p2d_warns, p2d_infos = _analyze_2d_pattern_dxf(garment_dir, assets.get("dxf"), target_contract)
    paper_pattern_2d: Optional[Dict[str, Any]] = None
    if check_pattern_2d is not None:
        try:
            paper_pattern_2d = check_pattern_2d(garment_dir / assets["dxf"] if assets.get("dxf") else None)
            for f in paper_pattern_2d.get("findings") or []:
                sev = str(f.get("severity") or "WARN").upper()
                item = dict(f)
                item["severity"] = "WARN"
                item.setdefault("category", "2d_pattern")
                item.setdefault("priority", "high" if sev == "FAIL" else "medium")
                item.setdefault("recommended_fix", item.get("message") or "Inspect 2D DXF pattern geometry.")
                warnings.append(item)
            pattern_2d["paper_check"] = paper_pattern_2d
        except Exception:
            pass
    warnings.extend(p2d_warns)
    infos.extend(p2d_infos)

    if np is None:
        raise RuntimeError("garment_check requires NumPy for vectorized geometric diagnostics (pip install numpy).")

    # Fatal parse check: if garment OBJ is missing or corrupt, return structured ERROR immediately
    if syntax_errors:
        return {
            "schema_version": "clo3d-lite-check-v2",
            "mode": "advisory",
            "spu": spu_id,
            "garment_dir": str(garment_dir),
            "profile": profile,
            "target_size_contract": target_contract,
            "renderable": False,
            "verdict": "ERROR",
            "passed": False,
            "elapsed_ms": round((time.perf_counter() - t0) * 1000.0, 1),
            "syntax_error_count": len(syntax_errors),
            "hard_failure_count": len(syntax_errors),
            "warning_count": len(warnings),
            "info_count": len(infos),
            "syntax_errors": syntax_errors,
            "hard_failures": syntax_errors,
            "warnings": warnings,
            "infos": infos,
            "fix_actions": [f"[{item['code']}] {item['recommended_fix']}" for item in (*syntax_errors, *warnings)],
            "improvement_suggestions": [],
            "assets": assets,
            "avatar": {"present": False},
            "pattern_2d": pattern_2d,
            "recommended_sloper_block": _recommend_sloper_block(pattern_2d, None, target_contract, {}),
            "metrics": {},
            "zones": {},
            "pieces": [],
            "dimensions": None,
        }

    # Parse garment & avatar via exact Lite Viewer bundle parsers
    try:
        garment_blob = parse_clo_garment_bundle(garment_dir, spu_id, avatar_path=avatar_path)
        meta, body = _unpack_bundle(garment_blob)
    except Exception as exc:
        syntax_errors.append({
            "code": "GARMENT_PARSE_ERROR",
            "severity": "ERROR",
            "category": "syntax",
            "priority": "fatal",
            "metric": "garment_bundle",
            "observed": str(exc),
            "threshold": "valid parseable OBJ mesh",
            "recommended_fix": "Fix or re-export *_garment.obj; Lite Viewer could not parse the mesh.",
        })
        return {
            "schema_version": "clo3d-lite-check-v2",
            "mode": "advisory",
            "spu": spu_id,
            "garment_dir": str(garment_dir),
            "profile": profile,
            "target_size_contract": target_contract,
            "renderable": False,
            "verdict": "ERROR",
            "passed": False,
            "elapsed_ms": round((time.perf_counter() - t0) * 1000.0, 1),
            "syntax_error_count": len(syntax_errors),
            "hard_failure_count": len(syntax_errors),
            "warning_count": len(warnings),
            "info_count": len(infos),
            "syntax_errors": syntax_errors,
            "hard_failures": syntax_errors,
            "warnings": warnings,
            "infos": infos,
            "fix_actions": [f"[{item['code']}] {item['recommended_fix']}" for item in (*syntax_errors, *warnings)],
            "improvement_suggestions": [],
            "assets": assets,
            "avatar": {"present": False},
            "pattern_2d": pattern_2d,
            "recommended_sloper_block": _recommend_sloper_block(pattern_2d, None, target_contract, {}),
            "metrics": {},
            "zones": {},
            "pieces": [],
            "dimensions": None,
        }

    fm_settings = meta.get("fitMapSettings")
    stress_min, stress_max = _read_clo_range_bounds(fm_settings, "stressmap", 0.0, 100.0)
    strain_min, strain_max = _read_clo_range_bounds(fm_settings, "strainmap", 100.0, 120.0)
    fit_tight, fit_cant_wear = _read_clo_fit_thresholds(fm_settings)
    press_min, press_max = _read_clo_range_bounds(fm_settings, "pressuremap", 0.0, 5.0)
    fm_config = {
        "stressMin": stress_min,
        "stressMax": stress_max,
        "strainMin": strain_min,
        "strainMax": strain_max,
        "fitTight": fit_tight,
        "fitCantWear": fit_cant_wear,
        "pressureMin": press_min,
        "pressureMax": press_max,
    }

    # Parse avatar if available
    avatar_spatial = None
    av_bounds = (-0.3, 0.3, 0.0, 1.75, -0.2, 0.2)
    avatar_stats: Dict[str, Any] = {"present": False}
    if meta.get("hasAvatar"):
        try:
            av_blob = parse_clo_avatar_bundle(garment_dir, avatar_path=avatar_path)
            av_meta, av_body = _unpack_bundle(av_blob)
            av_mesh = av_meta["meshes"][0]
            av_pos_mm = _slice_f32(av_body, av_mesh["buffers"]["pos"])
            av_tris = _slice_u32(av_body, av_mesh["buffers"]["tri"]).reshape(-1, 3)
            av_verts_m = _apply_matrix4_mm_to_m(av_pos_mm, av_mesh["matrix"])
            avatar_spatial = _build_avatar_spatial_np(av_verts_m, av_tris, cell_size=0.03)
            av_bounds = (
                float(av_verts_m[:, 0].min()), float(av_verts_m[:, 0].max()),
                float(av_verts_m[:, 1].min()), float(av_verts_m[:, 1].max()),
                float(av_verts_m[:, 2].min()), float(av_verts_m[:, 2].max()),
            )
            avatar_stats = {
                "present": True,
                "name": meta.get("avatarName"),
                "verts": int(len(av_verts_m)),
                "tris": int(len(av_tris)),
                "height_cm": round((av_bounds[3] - av_bounds[2]) * 100.0, 1),
            }
        except Exception as exc:
            warnings.append({
                "code": "AVATAR_PARSE_ERROR",
                "severity": "WARN",
                "metric": "avatar",
                "observed": str(exc),
                "threshold": "valid avatar_mia.obj",
                "recommended_fix": "Verify avatar_mia.obj is a valid non-corrupt OBJ mesh.",
            })

    # Per-piece evaluation
    pieces_summary: List[Dict[str, Any]] = []
    zone_accum: Dict[str, Dict[str, Any]] = defaultdict(lambda: {
        "verts": 0,
        "interior_verts": 0,
        "curv_sum": 0.0,
        "sharp_folds": 0,
        "severe_creases": 0,
        "max_curv_deg": 0.0,
        "fit_tight": 0,
        "fit_cant_wear": 0,
        "pen_verts": 0,
        "min_gap_mm": 9999.0,
        "max_stress_kpa": 0.0,
        "max_pressure_kpa": 0.0,
        "pieces": set(),
    })

    all_strain_ratio: List[float] = []
    all_weft_pos: List[float] = []
    all_warp_pos: List[float] = []
    all_stress_kpa: List[float] = []
    all_curv_interior: List[float] = []
    all_airgap_mm: List[float] = []
    all_pressure_kpa: List[float] = []
    contact_pressure_kpa: List[float] = []

    total_cloth_verts = 0
    total_cloth_tris = 0
    total_deg_tris = 0
    nan_inf_verts = 0
    cloth_piece_count = 0
    trim_piece_count = 0
    curved_pieces = 0
    tension_verts = 0
    high_stress_verts = 0
    fit_tight_verts = 0
    fit_cant_wear_verts = 0
    sharp_fold_verts = 0
    severe_crease_verts = 0
    pen_verts = 0
    deep_pen_verts = 0
    tight_contact_verts = 0
    excess_tenting_verts = 0
    high_pressure_verts = 0
    near_body_verts = 0
    inverted_normal_verts = 0

    cloth_verts_concat: List[Any] = []
    cloth_tris_concat: List[Any] = []
    cloth_tri_piece_concat: List[Any] = []
    cloth_piece_names: List[str] = []
    vert_offset = 0

    for idx, p in enumerate(meta.get("pieces", [])):
        b = p["buffers"]
        raw3d = _slice_f32(body, b["pc3d"])
        raw2d_mm = _slice_f32(body, b["pos2d"])
        tri_pos = _slice_u32(body, b["triPos"])
        if p.get("isFlipOrientationally3D"):
            t_view = tri_pos.reshape(-1, 3)
            t_view[:, [1, 2]] = t_view[:, [2, 1]]
            tri_pos = t_view.reshape(-1)

        nv = min(int(p["nv"]), len(raw3d) // 3)
        raw3d = raw3d[: nv * 3]
        raw2d_mm = raw2d_mm[: nv * 3]
        local_z = raw3d[2::3]
        local_z_span_mm = float(local_z.max() - local_z.min()) if len(local_z) else 0.0
        world3d = _apply_matrix4_mm_to_m(raw3d, p["matrix3D"])

        non_finite = int(np.sum(~np.isfinite(world3d)))
        nan_inf_verts += non_finite
        if non_finite:
            world3d = np.nan_to_num(world3d, nan=0.0, posinf=0.0, neginf=0.0)

        pname = str(p.get("name") or f"Piece_{idx + 1:02d}")
        fab_id = str(p.get("fabricId") or "")
        is_trim = bool(
            p.get("isTrim")
            or (p.get("patternId") is None and re.search(r"material\d+|topstitch|zipper|button", fab_id or pname, re.I))
        )
        if is_trim:
            trim_piece_count += 1
            continue

        cloth_piece_count += 1
        if local_z_span_mm > 20.0 and p.get("pcEncoding") != "rest2d":
            curved_pieces += 1

        fab = (meta.get("fabrics") or {}).get(fab_id, {})
        sim = p.get("sim") or {}
        diag = _compute_piece_diagnostics_np(
            world3d,
            raw2d_mm,
            tri_pos,
            float(sim.get("shrinkageWeft") or 1.0),
            float(sim.get("shrinkageWarp") or 1.0),
            fab.get("physics") or {},
            fm_config,
            is_trim=False,
        )

        # Accumulate for global self-intersection check
        cloth_verts_concat.append(world3d)
        tris_2d = tri_pos.reshape(-1, 3).astype(np.int64)
        cloth_tris_concat.append(tris_2d + vert_offset)
        cloth_tri_piece_concat.append(np.full(len(tris_2d), len(cloth_piece_names), dtype=np.int32))
        cloth_piece_names.append(pname)
        vert_offset += nv

        # Avatar contact: Air-Gap, Penetration, Pressure, Fit escalation, Inverted Normals
        gap_mm = None
        press_kpa = None
        p_inv_norm_pct = 0.0
        if avatar_spatial is not None and nv > 0:
            signed_m, hit_nrm = _query_signed_avatar_distances_np(avatar_spatial, world3d)
            gap_mm = signed_m * 1000.0

            # Contact weight shell matching studio3d.js (<= 4.8mm full, 4.8..6.8mm falloff)
            cw = np.where(gap_mm <= 4.8, 1.0, np.where(gap_mm < 6.8, (6.8 - gap_mm) / 2.0, 0.0))
            dual_a = diag["dual_area"]
            f_int = diag["nodal_force_int"]
            fn_inward = -np.einsum("ij,ij->i", f_int, hit_nrm)
            raw_press = np.where((cw > 0.0) & (dual_a > 1e-9), np.maximum(0.0, fn_inward / np.where(dual_a > 1e-9, dual_a * 1000.0, 1.0)) * cw, 0.0)

            # Tension-gated penetration safety floor (exact studio3d.js formula)
            t_pen = (gap_mm < -1.5) & (diag["stress_kpa"] > 12.0)
            if np.any(t_pen):
                t_scale = np.minimum(1.0, diag["stress_kpa"][t_pen] / 40.0)
                floor_p = np.minimum(press_max, (-gap_mm[t_pen] - 1.5) * 0.45 * t_scale)
                raw_press[t_pen] = np.maximum(raw_press[t_pen], floor_p)

            # Fit escalation for deep stressed penetration (exact studio3d.js formula)
            f_pen = (gap_mm < -3.0) & (diag["stress_kpa"] > 20.0) & (diag["fit_pct"] < fit_cant_wear)
            if np.any(f_pen):
                diag["fit_pct"][f_pen] = fit_cant_wear + np.minimum(20.0, (-gap_mm[f_pen] - 3.0) * 5.0)

            press_kpa = _smooth_vertex_scalar_np(raw_press, diag["adj_lists"], 2)

            # Inverted normal check: for cloth vertices within 50mm of avatar, cloth outward normal should align with avatar outward normal
            near_mask = (gap_mm > -10.0) & (gap_mm < 50.0) & (np.linalg.norm(hit_nrm, axis=1) > 0.5)
            n_near = int(np.sum(near_mask))
            if n_near > 0:
                ndot = np.einsum("ij,ij->i", diag["vert_normals"][near_mask], hit_nrm[near_mask])
                n_inv = int(np.sum(ndot < -0.35))
                near_body_verts += n_near
                inverted_normal_verts += n_inv
                p_inv_norm_pct = (n_inv / n_near) * 100.0

        # Aggregate global & per-piece & per-zone stats
        total_cloth_verts += nv
        total_cloth_tris += diag["nf"]
        total_deg_tris += diag["deg_tri_count"]

        sr = diag["strain_pct"]
        ws = np.maximum(0.0, diag["weft_strain_pct"])
        vs = np.maximum(0.0, diag["warp_strain_pct"])
        sig = diag["stress_kpa"]
        fp = diag["fit_pct"]
        cdeg = diag["curv_deg"]
        is_int = diag["is_boundary"] == 0

        all_strain_ratio.extend(sr.tolist())
        all_weft_pos.extend(ws.tolist())
        all_warp_pos.extend(vs.tolist())
        all_stress_kpa.extend(sig.tolist())
        int_curvs = cdeg[is_int]
        all_curv_interior.extend(int_curvs.tolist())

        tension_verts += int(np.sum((sr - 100.0) > 5.0))
        high_stress_verts += int(np.sum(sig >= 25.0))
        p_fit_cant = int(np.sum(fp >= fit_cant_wear))
        p_fit_tight = int(np.sum((fp >= fit_tight) & (fp < fit_cant_wear)))
        fit_cant_wear_verts += p_fit_cant
        fit_tight_verts += p_fit_tight

        p_int_n = max(1, int(np.sum(is_int)))
        p_sharp = int(np.sum(int_curvs > SHARP_FOLD_DEG))
        p_severe = int(np.sum(int_curvs >= SEVERE_CREASE_DEG))
        sharp_fold_verts += p_sharp
        severe_crease_verts += p_severe

        p_pen = 0
        p_deep_pen = 0
        p_min_gap = None
        p_med_gap = None
        p_p95_gap = None
        p_max_press = None
        p_p95_press = None
        if gap_mm is not None and press_kpa is not None:
            all_airgap_mm.extend(gap_mm.tolist())
            all_pressure_kpa.extend(press_kpa.tolist())
            cp = press_kpa[press_kpa >= 0.05]
            contact_pressure_kpa.extend(cp.tolist())
            p_pen = int(np.sum(gap_mm < -0.5))
            p_deep_pen = int(np.sum(gap_mm < -2.0))
            pen_verts += p_pen
            deep_pen_verts += p_deep_pen
            tight_contact_verts += int(np.sum(gap_mm < 4.0))
            excess_tenting_verts += int(np.sum(gap_mm > 80.0))
            high_pressure_verts += int(np.sum(press_kpa >= 3.0))
            p_min_gap = round(float(gap_mm.min()), 2)
            p_med_gap = round(float(np.median(gap_mm)), 2)
            p_p95_gap = round(float(np.percentile(gap_mm, 95)), 2)
            p_max_press = round(float(press_kpa.max()), 3)
            p_p95_press = round(float(np.percentile(press_kpa, 95)), 3)

        # Zone aggregation
        for i in range(nv):
            zname = _classify_zone(float(world3d[i, 0]), float(world3d[i, 1]), float(world3d[i, 2]), av_bounds)
            za = zone_accum[zname]
            za["verts"] += 1
            za["pieces"].add(pname)
            if is_int[i]:
                cd = float(cdeg[i])
                za["interior_verts"] += 1
                za["curv_sum"] += cd
                if cd > SHARP_FOLD_DEG:
                    za["sharp_folds"] += 1
                if cd >= SEVERE_CREASE_DEG:
                    za["severe_creases"] += 1
                if cd > za["max_curv_deg"]:
                    za["max_curv_deg"] = cd
            if fp[i] >= fit_cant_wear:
                za["fit_cant_wear"] += 1
            elif fp[i] >= fit_tight:
                za["fit_tight"] += 1
            if float(sig[i]) > za["max_stress_kpa"]:
                za["max_stress_kpa"] = float(sig[i])
            if gap_mm is not None and press_kpa is not None:
                gm = float(gap_mm[i])
                if gm < -0.5:
                    za["pen_verts"] += 1
                if gm < za["min_gap_mm"]:
                    za["min_gap_mm"] = gm
                if float(press_kpa[i]) > za["max_pressure_kpa"]:
                    za["max_pressure_kpa"] = float(press_kpa[i])

        pieces_summary.append({
            "name": pname,
            "fabric_id": fab_id,
            "verts": nv,
            "tris": diag["nf"],
            "local_z_span_mm": round(local_z_span_mm, 1),
            "strain_p95_pct": round(float(np.percentile(sr, 95)), 2) if nv else 100.0,
            "strain_max_pct": round(float(sr.max()), 2) if nv else 100.0,
            "stress_p95_kpa": round(float(np.percentile(sig, 95)), 2) if nv else 0.0,
            "stress_max_kpa": round(float(sig.max()), 2) if nv else 0.0,
            "fit_tight_pct": round((p_fit_tight / max(1, nv)) * 100.0, 2),
            "fit_cant_wear_pct": round((p_fit_cant / max(1, nv)) * 100.0, 2),
            "wrinkle_mean_deg": round(float(int_curvs.mean()), 2) if len(int_curvs) else 0.0,
            "wrinkle_p95_deg": round(float(np.percentile(int_curvs, 95)), 2) if len(int_curvs) else 0.0,
            "wrinkle_sharp_fold_pct": round((p_sharp / p_int_n) * 100.0, 2),
            "wrinkle_severe_crease_pct": round((p_severe / p_int_n) * 100.0, 2),
            "airgap_min_mm": p_min_gap,
            "airgap_median_mm": p_med_gap,
            "airgap_p95_mm": p_p95_gap,
            "penetration_verts": p_pen,
            "penetration_pct": round((p_pen / max(1, nv)) * 100.0, 3),
            "pressure_p95_kpa": p_p95_press,
            "pressure_max_kpa": p_max_press,
            "inverted_normal_pct": round(p_inv_norm_pct, 2),
        })

    # Cloth self-intersection check
    self_intersections: Dict[str, Any] = {"skipped": True, "count": 0, "capped": False, "piece_pairs": []}
    if not skip_self_intersection and cloth_verts_concat:
        all_v = np.vstack(cloth_verts_concat)
        all_t = np.vstack(cloth_tris_concat)
        all_tp = np.concatenate(cloth_tri_piece_concat)
        si = _detect_self_intersections_np(all_v, all_t, all_tp)
        for pp in si["piece_pairs"]:
            pp["piece_a"] = cloth_piece_names[pp["piece_a_idx"]]
            pp["piece_b"] = cloth_piece_names[pp["piece_b_idx"]]
        self_intersections = {"skipped": False, **si}

    # Global summary metrics (exact studio3d.js definitions)
    n_cloth = max(1, total_cloth_verts)
    n_int_all = max(1, len(all_curv_interior))
    all_strain_ratio.sort()
    all_weft_pos.sort()
    all_warp_pos.sort()
    all_stress_kpa.sort()
    all_curv_interior.sort()
    all_airgap_mm.sort()
    all_pressure_kpa.sort()
    contact_pressure_kpa.sort()

    is_simulated = curved_pieces > 0
    metrics = {
        "is_simulated": is_simulated,
        "physics_source": meta.get("physicsSource"),
        "pattern_audit": meta.get("patternAudit"),
        "pattern_2d": paper_pattern_2d,
        "cloth_piece_count": cloth_piece_count,
        "trim_piece_count": trim_piece_count,
        "total_cloth_verts": total_cloth_verts,
        "total_cloth_tris": total_cloth_tris,
        "degenerate_tri_count": total_deg_tris,
        "nan_inf_verts": nan_inf_verts,
        "strain": {
            "mean_ratio_pct": round(sum(all_strain_ratio) / max(1, len(all_strain_ratio)), 2),
            "p95_ratio_pct": round(_percentile(all_strain_ratio, 0.95), 2),
            "max_ratio_pct": round(all_strain_ratio[-1] if all_strain_ratio else 100.0, 2),
            "weft_p95_pct": round(_percentile(all_weft_pos, 0.95), 2),
            "warp_p95_pct": round(_percentile(all_warp_pos, 0.95), 2),
            "tension_over_5pct_verts_pct": round((tension_verts / n_cloth) * 100.0, 2),
        },
        "stress": {
            "median_kpa": round(_percentile(all_stress_kpa, 0.50), 2),
            "p95_kpa": round(_percentile(all_stress_kpa, 0.95), 2),
            "max_kpa": round(all_stress_kpa[-1] if all_stress_kpa else 0.0, 2),
            "high_over_25kpa_pct": round((high_stress_verts / n_cloth) * 100.0, 2),
        },
        "fit": {
            "tight_threshold_pct": fit_tight,
            "cant_wear_threshold_pct": fit_cant_wear,
            "tight_pct": round((fit_tight_verts / n_cloth) * 100.0, 2),
            "cant_wear_pct": round((fit_cant_wear_verts / n_cloth) * 100.0, 2),
        },
        "wrinkle": {
            "mean_curv_deg": round(sum(all_curv_interior) / n_int_all, 2),
            "p95_curv_deg": round(_percentile(all_curv_interior, 0.95), 2),
            "max_curv_deg": round(all_curv_interior[-1] if all_curv_interior else 0.0, 2),
            "sharp_fold_gt20deg_pct": round((sharp_fold_verts / n_int_all) * 100.0, 2),
            "severe_crease_ge45deg_pct": round((severe_crease_verts / n_int_all) * 100.0, 2),
        },
        "airgap": {
            "computed": bool(all_airgap_mm),
            "min_mm": round(all_airgap_mm[0], 2) if all_airgap_mm else None,
            "median_mm": round(_percentile(all_airgap_mm, 0.50), 2) if all_airgap_mm else None,
            "p95_mm": round(_percentile(all_airgap_mm, 0.95), 2) if all_airgap_mm else None,
            "max_mm": round(all_airgap_mm[-1], 2) if all_airgap_mm else None,
            "penetration_verts": pen_verts,
            "penetration_pct": round((pen_verts / n_cloth) * 100.0, 3) if all_airgap_mm else None,
            "deep_penetration_lt_neg2mm_verts": deep_pen_verts,
            "tight_contact_lt_4mm_pct": round((tight_contact_verts / n_cloth) * 100.0, 2) if all_airgap_mm else None,
            "excess_tenting_gt_80mm_pct": round((excess_tenting_verts / n_cloth) * 100.0, 2) if all_airgap_mm else None,
        },
        "pressure": {
            "computed": bool(all_pressure_kpa),
            "median_contact_kpa": round(_percentile(contact_pressure_kpa, 0.50), 3) if contact_pressure_kpa else 0.0,
            "p95_contact_kpa": round(_percentile(contact_pressure_kpa, 0.95), 3) if contact_pressure_kpa else 0.0,
            "max_kpa": round(all_pressure_kpa[-1], 3) if all_pressure_kpa else 0.0,
            "contact_pct": round((len(contact_pressure_kpa) / n_cloth) * 100.0, 2) if all_pressure_kpa else None,
            "high_over_3kpa_pct": round((high_pressure_verts / n_cloth) * 100.0, 2) if all_pressure_kpa else None,
        },
        "normals": {
            "checked_near_body_verts": near_body_verts,
            "inverted_verts": inverted_normal_verts,
            "inverted_pct": round((inverted_normal_verts / max(1, near_body_verts)) * 100.0, 2) if near_body_verts else 0.0,
        },
        "self_intersection": self_intersections,
    }

    # Format anatomical zone summary
    zones_report: Dict[str, Any] = {}
    for zname, za in sorted(zone_accum.items()):
        zv = max(1, za["verts"])
        zi = max(1, za["interior_verts"])
        zones_report[zname] = {
            "verts": za["verts"],
            "pieces": sorted(za["pieces"]),
            "wrinkle_mean_deg": round(za["curv_sum"] / zi, 2),
            "wrinkle_sharp_fold_pct": round((za["sharp_folds"] / zi) * 100.0, 2),
            "wrinkle_severe_crease_pct": round((za["severe_creases"] / zi) * 100.0, 2),
            "wrinkle_max_deg": round(za["max_curv_deg"], 1),
            "fit_tight_pct": round((za["fit_tight"] / zv) * 100.0, 2),
            "fit_cant_wear_pct": round((za["fit_cant_wear"] / zv) * 100.0, 2),
            "penetration_verts": za["pen_verts"],
            "min_gap_mm": round(za["min_gap_mm"], 2) if za["min_gap_mm"] < 9000.0 else None,
            "max_stress_kpa": round(za["max_stress_kpa"], 2),
            "max_pressure_kpa": round(za["max_pressure_kpa"], 3),
        }

    # Helper to extract top hotspot zones/pieces for any diagnostic
    def _top_zones(key: str, limit: int = 3) -> List[Dict[str, Any]]:
        rows = [
            {"zone": zn, "value": zd[key], "pieces": zd["pieces"], "verts": zd["verts"]}
            for zn, zd in zones_report.items()
            if zd["verts"] >= 20 and zd.get(key) is not None and zd[key] > 0
        ]
        rows.sort(key=lambda r: -float(r["value"]))
        return rows[:limit]

    def _top_pieces(key: str, limit: int = 3) -> List[Dict[str, Any]]:
        rows = [
            {"piece": ps["name"], "value": ps[key]}
            for ps in pieces_summary
            if ps.get(key) is not None and float(ps[key]) > 0
        ]
        rows.sort(key=lambda r: -float(r["value"]))
        return rows[:limit]

    # Evaluate Diagnostics -> fatal `syntax_errors` (unrenderable) vs advisory `warnings` (agent decides)
    if total_cloth_verts == 0 or total_cloth_tris == 0:
        syntax_errors.append({
            "code": "GARMENT_MESH_EMPTY",
            "severity": "ERROR",
            "category": "syntax",
            "priority": "fatal",
            "metric": "total_cloth_verts / total_cloth_tris",
            "observed": {"verts": total_cloth_verts, "tris": total_cloth_tris},
            "threshold": "verts > 0 and tris > 0",
            "recommended_fix": "Export a non-empty *_garment.obj mesh with triangulated cloth geometry.",
        })
    if nan_inf_verts > 0:
        syntax_errors.append({
            "code": "INVALID_VERTEX_COORDINATES",
            "severity": "ERROR",
            "category": "syntax",
            "priority": "fatal",
            "metric": "nan_inf_verts",
            "observed": nan_inf_verts,
            "threshold": 0,
            "recommended_fix": "Reset exploded/NaN vertices and re-simulate with stable time step / particle distance.",
        })
    if not is_simulated:
        _warn(
            "UNSIMULATED_FLAT_CLOTH",
            category="3d_geometry",
            priority="high",
            metric="is_simulated",
            observed=False,
            threshold=True,
            recommended_fix="Cloth appears flat/unsimulated (still renderable for quick inspection); run CLO3D simulation when ready to drape.",
        )

    # Pattern audit
    pa_status = (meta.get("patternAudit") or {}).get("status")
    if pa_status == "mismatch":
        _warn(
            "PATTERN_COUNT_MISMATCH",
            category="2d_pattern",
            priority="medium",
            metric="patternAudit",
            observed=meta.get("patternAudit"),
            threshold="DXF piece count matches 3D mesh group count",
            recommended_fix="Re-export both *_pattern.dxf and *_garment.obj from the same CLO3D project if piece counts should match.",
        )

    # Penetration (advisory WARN — agent decides)
    if metrics["airgap"]["computed"]:
        pen_pct = float(metrics["airgap"]["penetration_pct"] or 0.0)
        min_mm = float(metrics["airgap"]["min_mm"] or 0.0)
        if pen_pct >= thr["penetration_fail_pct"] or min_mm <= thr["deep_penetration_fail_mm"]:
            _warn(
                "BODY_PENETRATION",
                category="3d_geometry",
                priority="high",
                metric="airgap.penetration_pct / min_mm",
                observed={"penetration_pct": pen_pct, "min_mm": min_mm, "verts": pen_verts},
                threshold={"advisory_penetration_pct": thr["penetration_fail_pct"], "advisory_min_mm": thr["deep_penetration_fail_mm"]},
                hotspots={"zones": _top_zones("penetration_verts"), "pieces": _top_pieces("penetration_pct")},
                recommended_fix="Increase pattern ease or skin offset at penetrating zones, check arrangement offsets, and re-simulate.",
            )
        elif pen_pct >= thr["penetration_warn_pct"]:
            _warn(
                "BODY_PENETRATION_MINOR",
                category="3d_geometry",
                priority="low",
                metric="airgap.penetration_pct",
                observed={"penetration_pct": pen_pct, "min_mm": min_mm, "verts": pen_verts},
                threshold={"advisory_penetration_pct": thr["penetration_warn_pct"]},
                hotspots={"zones": _top_zones("penetration_verts"), "pieces": _top_pieces("penetration_pct")},
                recommended_fix="Relax local tightness or add +1-2 mm skin offset / strengthen-then-release pass at touched zones.",
            )

        tent_pct = float(metrics["airgap"]["excess_tenting_gt_80mm_pct"] or 0.0)
        if tent_pct >= thr["airgap_excess_tenting_warn_pct"]:
            _warn(
                "AIRGAP_EXCESS_TENTING",
                category="3d_geometry",
                priority="low",
                metric="airgap.excess_tenting_gt_80mm_pct",
                observed={"excess_tenting_pct": tent_pct, "p95_mm": metrics["airgap"]["p95_mm"]},
                threshold={"advisory_tenting_pct": thr["airgap_excess_tenting_warn_pct"]},
                recommended_fix="Check for ballooning/floating fabric; reduce bending stiffness or trim excess circumference if unintentional.",
            )

    # Self-intersection (advisory WARN — agent decides)
    if not self_intersections.get("skipped"):
        si_cnt = int(self_intersections["count"])
        if si_cnt >= thr["self_intersection_fail_count"]:
            _warn(
                "CLOTH_SELF_INTERSECTION",
                category="3d_geometry",
                priority="high",
                metric="self_intersection.count",
                observed={"count": si_cnt, "capped": self_intersections["capped"]},
                threshold={"advisory_count": thr["self_intersection_fail_count"]},
                hotspots={"piece_pairs": self_intersections["piece_pairs"][:5]},
                recommended_fix="Set proper collision layers, untangle overlapping folds/collars/hems, and re-simulate with lower particle distance or strengthen-then-release.",
            )
        elif si_cnt >= thr["self_intersection_warn_count"]:
            _warn(
                "CLOTH_SELF_INTERSECTION_MINOR",
                category="3d_geometry",
                priority="low",
                metric="self_intersection.count",
                observed={"count": si_cnt, "capped": self_intersections["capped"]},
                threshold={"advisory_count": 0},
                hotspots={"piece_pairs": self_intersections["piece_pairs"][:5]},
                recommended_fix="Inspect overlapping fold/seam edges between listed piece pairs and run a brief layer/collision settle.",
            )

    # Inverted normals (advisory WARN — agent decides)
    inv_pct = float(metrics["normals"]["inverted_pct"])
    if inv_pct >= thr["inverted_normal_fail_pct"]:
        _warn(
            "INVERTED_NORMALS",
            category="3d_geometry",
            priority="high",
            metric="normals.inverted_pct",
            observed=inv_pct,
            threshold=thr["inverted_normal_fail_pct"],
            hotspots={"pieces": _top_pieces("inverted_normal_pct")},
            recommended_fix="Flip inverted pattern normals outward in CLO3D and re-export OBJ.",
        )
    elif inv_pct >= thr["inverted_normal_warn_pct"]:
        _warn(
            "INVERTED_NORMALS_MINOR",
            category="3d_geometry",
            priority="low",
            metric="normals.inverted_pct",
            observed=inv_pct,
            threshold=thr["inverted_normal_warn_pct"],
            hotspots={"pieces": _top_pieces("inverted_normal_pct")},
            recommended_fix="Check facing/collar/turned-back piece orientation and ensure outward cloth normals.",
        )

    # Wrinkle / Fold-Angle (advisory WARN — agent decides; do not punish intentional cowl/drape!)
    sharp_pct = float(metrics["wrinkle"]["sharp_fold_gt20deg_pct"])
    severe_pct = float(metrics["wrinkle"]["severe_crease_ge45deg_pct"])
    mean_curv = float(metrics["wrinkle"]["mean_curv_deg"])
    if (
        sharp_pct >= thr["wrinkle_sharp_fold_fail_pct"]
        or severe_pct >= thr["wrinkle_severe_crease_fail_pct"]
        or mean_curv >= thr["wrinkle_mean_fail_deg"]
    ):
        _warn(
            "WRINKLE_EXCESS_CREASES",
            category="3d_physics",
            priority="high",
            metric="wrinkle",
            observed=metrics["wrinkle"],
            threshold={
                "advisory_sharp_fold_gt20deg_pct": thr["wrinkle_sharp_fold_fail_pct"],
                "advisory_severe_crease_ge45deg_pct": thr["wrinkle_severe_crease_fail_pct"],
                "advisory_mean_curv_deg": thr["wrinkle_mean_fail_deg"],
            },
            hotspots={
                "zones_sharp": _top_zones("wrinkle_sharp_fold_pct"),
                "zones_severe": _top_zones("wrinkle_severe_crease_pct"),
                "pieces_sharp": _top_pieces("wrinkle_sharp_fold_pct"),
                "pieces_severe": _top_pieces("wrinkle_severe_crease_pct"),
            },
            recommended_fix=(
                "Inspect sharp creases at hotspot zones; smooth unintentional bunching via seam truing or bending/buckling tuning "
                "(ignore if folds are intentional cowl/gathering/ruching)."
            ),
        )
    elif (
        sharp_pct >= thr["wrinkle_sharp_fold_warn_pct"]
        or severe_pct >= thr["wrinkle_severe_crease_warn_pct"]
        or mean_curv >= thr["wrinkle_mean_warn_deg"]
    ):
        _warn(
            "WRINKLE_ELEVATED_FOLDS",
            category="3d_physics",
            priority="low",
            metric="wrinkle",
            observed=metrics["wrinkle"],
            threshold={
                "advisory_sharp_fold_gt20deg_pct": thr["wrinkle_sharp_fold_warn_pct"],
                "advisory_severe_crease_ge45deg_pct": thr["wrinkle_severe_crease_warn_pct"],
                "advisory_mean_curv_deg": thr["wrinkle_mean_warn_deg"],
            },
            hotspots={
                "zones_sharp": _top_zones("wrinkle_sharp_fold_pct"),
                "zones_severe": _top_zones("wrinkle_severe_crease_pct"),
                "pieces_sharp": _top_pieces("wrinkle_sharp_fold_pct"),
                "pieces_severe": _top_pieces("wrinkle_severe_crease_pct"),
            },
            recommended_fix="Inspect elevated fold zones in Wrinkle map; keep intentional cowl/gather folds and smooth unintentional pulling.",
        )

    # Fit Map (advisory WARN — agent decides)
    fcw = float(metrics["fit"]["cant_wear_pct"])
    ft = float(metrics["fit"]["tight_pct"])
    if fcw >= thr["fit_cant_wear_fail_pct"] or ft >= thr["fit_tight_fail_pct"]:
        _warn(
            "FIT_TOO_TIGHT",
            category="3d_physics",
            priority="medium",
            metric="fit",
            observed=metrics["fit"],
            threshold={
                "advisory_cant_wear_pct": thr["fit_cant_wear_fail_pct"],
                "advisory_tight_pct": thr["fit_tight_fail_pct"],
            },
            hotspots={
                "zones": _top_zones("fit_cant_wear_pct") or _top_zones("fit_tight_pct"),
                "pieces": _top_pieces("fit_cant_wear_pct") or _top_pieces("fit_tight_pct"),
            },
            recommended_fix="Consider adding ease or checking knit stretch modulus (do NOT distort 2D side seams into bust ears just to zero this metric).",
        )
    elif fcw >= thr["fit_cant_wear_warn_pct"] or ft >= thr["fit_tight_warn_pct"]:
        _warn(
            "FIT_TIGHT_AREAS",
            category="3d_physics",
            priority="low",
            metric="fit",
            observed=metrics["fit"],
            threshold={
                "advisory_cant_wear_pct": thr["fit_cant_wear_warn_pct"],
                "advisory_tight_pct": thr["fit_tight_warn_pct"],
            },
            hotspots={
                "zones": _top_zones("fit_cant_wear_pct") or _top_zones("fit_tight_pct"),
                "pieces": _top_pieces("fit_cant_wear_pct") or _top_pieces("fit_tight_pct"),
            },
            recommended_fix="Review Fit map at tight zones; expected on fitted stretch knits.",
        )

    # Strain & Stress (advisory WARN — never force 2D reward-hacking!)
    sp95 = float(metrics["strain"]["p95_ratio_pct"])
    if sp95 >= thr["strain_p95_fail_pct"]:
        _warn(
            "STRAIN_EXCESS_DISTORTION",
            category="3d_physics",
            priority="medium",
            metric="strain.p95_ratio_pct",
            observed=metrics["strain"],
            threshold={"advisory_p95_ratio_pct": thr["strain_p95_fail_pct"]},
            hotspots={"pieces": _top_pieces("strain_p95_pct")},
            recommended_fix="Elevated fabric stretch; verify whether stretch is intentional for fitted knit or add balanced sloper ease / bust darts.",
        )
    elif sp95 >= thr["strain_p95_warn_pct"]:
        _warn(
            "STRAIN_ELEVATED",
            category="3d_physics",
            priority="low",
            metric="strain.p95_ratio_pct",
            observed=metrics["strain"],
            threshold={"advisory_p95_ratio_pct": thr["strain_p95_warn_pct"]},
            hotspots={"pieces": _top_pieces("strain_p95_pct")},
            recommended_fix="Check Strain map on highest-stretch pieces to verify pull lines are intentional.",
        )

    str95 = float(metrics["stress"]["p95_kpa"])
    if str95 >= thr["stress_p95_fail_kpa"]:
        _warn(
            "STRESS_EXCESS_TENSION",
            category="3d_physics",
            priority="medium",
            metric="stress.p95_kpa",
            observed=metrics["stress"],
            threshold={"advisory_p95_kpa": thr["stress_p95_fail_kpa"]},
            hotspots={"pieces": _top_pieces("stress_p95_kpa"), "zones": _top_zones("max_stress_kpa")},
            recommended_fix="Reduce internal tension spikes by balancing seam lengths or matching fabric stretch modulus to design.",
        )
    elif str95 >= thr["stress_p95_warn_kpa"]:
        _warn(
            "STRESS_ELEVATED",
            category="3d_physics",
            priority="low",
            metric="stress.p95_kpa",
            observed=metrics["stress"],
            threshold={"advisory_p95_kpa": thr["stress_p95_warn_kpa"]},
            hotspots={"pieces": _top_pieces("stress_p95_kpa"), "zones": _top_zones("max_stress_kpa")},
            recommended_fix="Inspect Stress map hotspots to verify whether tension comes from intentional fit or seam mismatch.",
        )

    # Per-piece local strain hotspots (advisory WARN)
    hot_strain_high = [
        {"piece": ps["name"], "strain_p95_pct": ps["strain_p95_pct"], "strain_max_pct": ps["strain_max_pct"]}
        for ps in pieces_summary
        if ps["verts"] >= 80 and ps["strain_p95_pct"] >= 122.0
    ]
    hot_strain_med = [
        {"piece": ps["name"], "strain_p95_pct": ps["strain_p95_pct"], "strain_max_pct": ps["strain_max_pct"]}
        for ps in pieces_summary
        if ps["verts"] >= 80 and 115.0 <= ps["strain_p95_pct"] < 122.0
    ]
    if hot_strain_high:
        hot_strain_high.sort(key=lambda r: -r["strain_p95_pct"])
        _warn(
            "PIECE_STRAIN_EXCESS",
            category="3d_physics",
            priority="medium",
            metric="pieces[].strain_p95_pct",
            observed=hot_strain_high[:5],
            threshold={"advisory_piece_strain_p95_pct": 122.0},
            hotspots={"pieces": hot_strain_high[:5]},
            recommended_fix="Check seam-length ratio or ease on listed stretched pieces (normal if intentional rib/neckband stretch).",
        )
    elif hot_strain_med:
        hot_strain_med.sort(key=lambda r: -r["strain_p95_pct"])
        _warn(
            "PIECE_STRAIN_ELEVATED",
            category="3d_physics",
            priority="low",
            metric="pieces[].strain_p95_pct",
            observed=hot_strain_med[:5],
            threshold={"advisory_piece_strain_p95_pct": 115.0},
            hotspots={"pieces": hot_strain_med[:5]},
            recommended_fix="Inspect listed pieces if stretch is not intentional rib/knit recovery.",
        )

    # Per-zone local wrinkle/bunching hotspots (advisory WARN)
    hot_zone_wrinkle_high = [
        {
            "zone": zn,
            "wrinkle_sharp_fold_pct": zd["wrinkle_sharp_fold_pct"],
            "wrinkle_severe_crease_pct": zd["wrinkle_severe_crease_pct"],
            "wrinkle_max_deg": zd["wrinkle_max_deg"],
            "pieces": zd["pieces"],
        }
        for zn, zd in zones_report.items()
        if zd["verts"] >= 100 and (zd["wrinkle_sharp_fold_pct"] >= 30.0 or zd["wrinkle_severe_crease_pct"] >= 5.0)
    ]
    hot_zone_wrinkle_med = [
        {
            "zone": zn,
            "wrinkle_sharp_fold_pct": zd["wrinkle_sharp_fold_pct"],
            "wrinkle_severe_crease_pct": zd["wrinkle_severe_crease_pct"],
            "wrinkle_max_deg": zd["wrinkle_max_deg"],
            "pieces": zd["pieces"],
        }
        for zn, zd in zones_report.items()
        if zd["verts"] >= 100
        and not (zd["wrinkle_sharp_fold_pct"] >= 30.0 or zd["wrinkle_severe_crease_pct"] >= 5.0)
        and (zd["wrinkle_sharp_fold_pct"] >= 18.0 or zd["wrinkle_severe_crease_pct"] >= 2.0)
    ]
    if hot_zone_wrinkle_high:
        hot_zone_wrinkle_high.sort(key=lambda r: -r["wrinkle_sharp_fold_pct"])
        _warn(
            "ZONE_WRINKLE_SEVERE_BUNCHING",
            category="3d_physics",
            priority="medium",
            metric="zones[].wrinkle_sharp_fold_pct / severe_crease_pct",
            observed=hot_zone_wrinkle_high[:5],
            threshold={"advisory_zone_sharp_fold_pct": 30.0, "advisory_zone_severe_crease_pct": 5.0},
            hotspots={"zones": hot_zone_wrinkle_high[:5]},
            recommended_fix="Review localized bunching in listed zones (balance seam lengths or keep if intentional cowl/drape).",
        )
    elif hot_zone_wrinkle_med:
        hot_zone_wrinkle_med.sort(key=lambda r: -r["wrinkle_sharp_fold_pct"])
        _warn(
            "ZONE_WRINKLE_HOTSPOT",
            category="3d_physics",
            priority="low",
            metric="zones[].wrinkle_sharp_fold_pct / severe_crease_pct",
            observed=hot_zone_wrinkle_med[:5],
            threshold={"advisory_zone_sharp_fold_pct": 18.0, "advisory_zone_severe_crease_pct": 2.0},
            hotspots={"zones": hot_zone_wrinkle_med[:5]},
            recommended_fix="Inspect localized wrinkle hotspot zones and smooth unintentional folds.",
        )

    # Local stress peak warning
    str_max = float(metrics["stress"]["max_kpa"])
    if str_max >= 50.0 and str95 < thr["stress_p95_fail_kpa"]:
        _warn(
            "STRESS_LOCAL_SPIKE",
            category="3d_physics",
            priority="low",
            metric="stress.max_kpa",
            observed={"max_kpa": str_max, "p95_kpa": str95},
            threshold={"advisory_max_kpa": 50.0},
            hotspots={"pieces": _top_pieces("stress_max_kpa"), "zones": _top_zones("max_stress_kpa")},
            recommended_fix="Check local seam corner or collar/armhole tension spike (>50 kPa) and smooth seam transition.",
        )

    # Pressure (advisory WARN)
    if metrics["pressure"]["computed"]:
        pp95 = float(metrics["pressure"]["p95_contact_kpa"])
        if pp95 >= thr["pressure_p95_fail_kpa"]:
            _warn(
                "PRESSURE_EXCESS_CONTACT",
                category="3d_physics",
                priority="medium",
                metric="pressure.p95_contact_kpa",
                observed=metrics["pressure"],
                threshold={"advisory_p95_contact_kpa": thr["pressure_p95_fail_kpa"]},
                hotspots={"pieces": _top_pieces("pressure_max_kpa"), "zones": _top_zones("max_pressure_kpa")},
                recommended_fix="Relieve high body contact pressure at neck/shoulder/bust/armhole if unintentional.",
            )
        elif pp95 >= thr["pressure_p95_warn_kpa"]:
            _warn(
                "PRESSURE_ELEVATED",
                category="3d_physics",
                priority="low",
                metric="pressure.p95_contact_kpa",
                observed=metrics["pressure"],
                threshold={"advisory_p95_contact_kpa": thr["pressure_p95_warn_kpa"]},
                hotspots={"pieces": _top_pieces("pressure_max_kpa"), "zones": _top_zones("max_pressure_kpa")},
                recommended_fix="Check Pressure map at contact hotspots.",
            )

    # 3D Garment & Avatar dimensions (supports both tools/shared/garment_dimensions.py schemas) + M40 contract audit
    dimensions_info: Optional[Dict[str, Any]] = None
    if extract_dimensions_for_garment_dir is not None:
        try:
            import inspect as _inspect
            _sig = _inspect.signature(extract_dimensions_for_garment_dir)
            _av_resolved = Path(assets["avatar_obj"]) if assets.get("avatar_obj") else avatar_path
            if "spu" in _sig.parameters:
                dimensions_info = extract_dimensions_for_garment_dir(
                    garment_dir, spu=spu_id, avatar_path=_av_resolved
                )
            else:
                dimensions_info = extract_dimensions_for_garment_dir(
                    garment_dir, fallback_avatar=avatar_path
                )
        except Exception as exc:
            dimensions_info = {"error": str(exc)}

    if isinstance(dimensions_info, dict):
        av_meas: Dict[str, Any] = {}
        av_name: Any = None
        av_closest: Any = None
        if isinstance(dimensions_info.get("avatar"), dict):
            av_meas = dict(dimensions_info["avatar"].get("measurements_cm") or {})
            av_name = dimensions_info["avatar"].get("name")
            av_closest = (dimensions_info["avatar"].get("closest_standard") or {}).get("label")
        elif isinstance(dimensions_info.get("comparison_rows"), list):
            av_name = dimensions_info.get("avatar_name") or avatar_stats.get("name") or "avatar"
            for row in dimensions_info["comparison_rows"]:
                rk = str(row.get("key") or "")
                val = row.get("avatar_cm")
                if isinstance(val, (int, float)):
                    if rk == "bust":
                        av_meas["bust_cm"] = float(val)
                    elif rk == "waist":
                        av_meas["waist_cm"] = float(val)
                    elif rk == "hip":
                        av_meas["hip_cm"] = float(val)
                    elif rk in ("shoulder", "shoulder_width"):
                        av_meas["shoulder_cm"] = float(val)
                    elif rk == "height":
                        av_meas["height_cm"] = float(val)
        av_bust = av_meas.get("bust_cm")
        av_waist = av_meas.get("waist_cm")
        av_sh = av_meas.get("shoulder_cm")
        t_bust = float(target_contract.get("bust_cm") or 93.35)
        t_waist = float(target_contract.get("waist_cm") or 73.66)
        t_sh = float(target_contract.get("shoulder_width_cm") or 40.50)
        t_label = f"{target_contract.get('size_preset', 'M')} ({target_contract.get('factory_size', '40码')})"
        deltas_av: Dict[str, float] = {}
        if isinstance(av_bust, (int, float)):
            deltas_av["bust_cm"] = round(float(av_bust) - t_bust, 1)
        if isinstance(av_waist, (int, float)):
            deltas_av["waist_cm"] = round(float(av_waist) - t_waist, 1)
        if isinstance(av_sh, (int, float)):
            deltas_av["shoulder_cm"] = round(float(av_sh) - t_sh, 1)
        if abs(deltas_av.get("bust_cm", 0.0)) >= 4.0 or abs(deltas_av.get("waist_cm", 0.0)) >= 4.0:
            _warn(
                "AVATAR_SIZE_MISMATCH_TARGET",
                category="size_m40",
                priority="high",
                metric="dimensions.avatar.measurements_cm",
                observed={
                    "avatar_name": av_name,
                    "avatar_measurements_cm": av_meas,
                    "closest_standard": av_closest,
                    "deltas_vs_target_cm": deltas_av,
                },
                threshold={
                    "target_size": t_label,
                    "target_bust_cm": t_bust,
                    "target_waist_cm": t_waist,
                    "target_shoulder_cm": t_sh,
                    "tolerance_cm": 4.0,
                },
                recommended_fix=(
                    f"Loaded avatar ({av_name}) deviates from target {t_label} "
                    f"(bust {deltas_av.get('bust_cm', 0):+.1f} cm, waist {deltas_av.get('waist_cm', 0):+.1f} cm). "
                    "Pass the canonical M40 contract and apply `Factory_Women_M40.avs` / `Female_M40.savt` so garments are not drafted undersized."
                ),
            )

    recommended_sloper = _recommend_sloper_block(pattern_2d, dimensions_info, target_contract, meta)

    # Prioritized, agent-friendly improvement suggestions (grouped by category)
    prio_rank = {"fatal": 0, "high": 1, "medium": 2, "low": 3}
    ranked_diags = sorted(
        [*syntax_errors, *warnings],
        key=lambda d: (prio_rank.get(str(d.get("priority") or "medium"), 2), str(d.get("category") or ""), str(d.get("code") or "")),
    )
    improvement_suggestions = [
        {
            "code": item["code"],
            "severity": item["severity"],
            "category": item.get("category", "general"),
            "priority": item.get("priority", "medium"),
            "action": item["recommended_fix"],
        }
        for item in ranked_diags
    ]
    fix_actions = [f"[{item['code']}] {item['recommended_fix']}" for item in ranked_diags]

    renderable = len(syntax_errors) == 0
    verdict = "ERROR" if syntax_errors else ("WARN" if warnings else "OK")

    return {
        "schema_version": "clo3d-lite-check-v2",
        "mode": "advisory",
        "spu": spu_id,
        "garment_dir": str(garment_dir),
        "profile": profile,
        "target_size_contract": target_contract,
        "renderable": renderable,
        "verdict": verdict,
        "passed": renderable,
        "elapsed_ms": round((time.perf_counter() - t0) * 1000.0, 1),
        "syntax_error_count": len(syntax_errors),
        "hard_failure_count": len(syntax_errors),
        "warning_count": len(warnings),
        "info_count": len(infos),
        "syntax_errors": syntax_errors,
        "hard_failures": syntax_errors,
        "warnings": warnings,
        "infos": infos,
        "fix_actions": fix_actions,
        "improvement_suggestions": improvement_suggestions,
        "recommended_sloper_block": recommended_sloper,
        "assets": assets,
        "avatar": avatar_stats,
        "pattern_2d": pattern_2d,
        "metrics": metrics,
        "zones": zones_report,
        "pieces": pieces_summary,
        "dimensions": dimensions_info,
    }


def _check_pattern_file(path: Path, *, target_size: str = DEFAULT_TARGET_SIZE) -> Dict[str, Any]:
    start = time.perf_counter()
    resolved = path.expanduser().resolve()
    target_contract = load_target_size_contract(target_size)
    syntax_errors: List[Dict[str, Any]] = []
    warnings: List[Dict[str, Any]] = []
    infos: List[Dict[str, Any]] = []
    if not resolved.is_file() or resolved.stat().st_size == 0:
        syntax_errors.append({
            "code": "DXF_MISSING_OR_EMPTY",
            "severity": "ERROR",
            "category": "syntax",
            "priority": "fatal",
            "metric": "dxf",
            "observed": str(resolved),
            "threshold": "non-empty .dxf file",
            "recommended_fix": "Provide an existing non-empty .dxf file.",
        })
        return {
            "schema_version": "clo3d-lite-check-v2",
            "mode": "advisory",
            "spu": resolved.stem,
            "profile": "pattern_only",
            "target_size_contract": target_contract,
            "renderable": False,
            "verdict": "ERROR",
            "passed": False,
            "elapsed_ms": round((time.perf_counter() - start) * 1000, 1),
            "syntax_error_count": len(syntax_errors),
            "hard_failure_count": len(syntax_errors),
            "warning_count": 0,
            "info_count": 0,
            "syntax_errors": syntax_errors,
            "hard_failures": syntax_errors,
            "warnings": [],
            "infos": [],
            "pattern_2d": {"available": False},
            "metrics": {"pattern_2d": None},
        }
    paper = check_pattern_2d(resolved) if check_pattern_2d is not None else None
    if paper is not None:
        for f in paper.get("findings") or []:
            item = dict(f)
            orig_sev = str(item.get("severity") or "WARN").upper()
            item["severity"] = "WARN"
            item.setdefault("category", "2d_pattern")
            item.setdefault("priority", "high" if orig_sev == "FAIL" else "medium")
            warnings.append(item)
    audit_2d, p2d_w, p2d_i = _analyze_2d_pattern_dxf(resolved.parent, resolved.name, target_contract)
    warnings.extend(p2d_w)
    infos.extend(p2d_i)
    if paper is not None:
        audit_2d["paper_check"] = paper
    verdict = "WARN" if warnings else "OK"
    return {
        "schema_version": "clo3d-lite-check-v2",
        "mode": "advisory",
        "spu": resolved.stem,
        "profile": "pattern_only",
        "target_size_contract": target_contract,
        "renderable": True,
        "verdict": verdict,
        "passed": True,
        "elapsed_ms": round((time.perf_counter() - start) * 1000, 1),
        "syntax_error_count": 0,
        "hard_failure_count": 0,
        "warning_count": len(warnings),
        "info_count": len(infos),
        "syntax_errors": [],
        "hard_failures": [],
        "warnings": warnings,
        "infos": infos,
        "pattern_2d": audit_2d,
        "metrics": {"pattern_2d": paper},
    }


def check_garments(
    garment_dirs: Sequence[Path],
    *,
    avatar_path: Optional[Path] = None,
    profile: str = "standard",
    target_size: str = DEFAULT_TARGET_SIZE,
    strict: bool = False,
    skip_self_intersection: bool = False,
    pattern_only: bool = False,
) -> Dict[str, Any]:
    """Run headless Lite Viewer diagnostics on one or more garment directories (advisory by default)."""
    target_contract = load_target_size_contract(target_size)
    results = [
        _check_pattern_file(gdir, target_size=target_size) if pattern_only else check_garment(
            gdir,
            avatar_path=avatar_path,
            profile=profile,
            target_size=target_size,
            skip_self_intersection=skip_self_intersection,
        )
        for gdir in garment_dirs
    ]
    error_n = sum(1 for r in results if not r["renderable"])
    warn_n = sum(1 for r in results if r["verdict"] == "WARN")
    ok_n = sum(1 for r in results if r["verdict"] == "OK")
    all_renderable = error_n == 0
    if error_n > 0:
        overall = "ERROR"
    elif strict and warn_n > 0:
        overall = "FAIL"
    elif warn_n > 0:
        overall = "WARN"
    else:
        overall = "OK"
    passed = (overall == "OK") if strict else all_renderable
    return {
        "schema_version": "clo3d-lite-check-v2",
        "mode": "strict" if strict else "advisory",
        "profile": "pattern_only" if pattern_only else profile,
        "target_size_contract": target_contract,
        "strict": strict,
        "renderable": all_renderable,
        "overall_verdict": overall,
        "passed": passed,
        "summary": {
            "total": len(results),
            "ok": ok_n,
            "pass": ok_n,
            "warn": warn_n,
            "error": error_n,
            "fail": error_n,
            "renderable": len(results) - error_n,
        },
        "garments": results,
    }


def _resolve_target_dirs(run_root: Optional[Path], garment_paths: Sequence[Path]) -> List[Path]:
    if garment_paths:
        out: List[Path] = []
        for p in garment_paths:
            rp = Path(p).expanduser().resolve()
            out.append(rp.parent if rp.is_file() else rp)
        return out
    if run_root is not None:
        rr = Path(run_root).expanduser().resolve()
        groot = rr / "garments"
        base = groot if groot.is_dir() else rr
        if any(base.glob("*_garment.obj")):
            return [base]
        found = sorted(d for d in base.iterdir() if d.is_dir() and any(d.glob("*.obj")))
        return found
    return []


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Headless CLO3D Lite Viewer diagnostic linter (--check): advisory WARN by default, ERROR only on unrenderable assets."
    )
    parser.add_argument("--run-root", type=Path, default=None, help="Run root containing garments/<SPU>/")
    parser.add_argument("--garment", dest="garments", action="append", type=Path, default=[], help="Garment directory (repeatable)")
    parser.add_argument("--avatar", type=Path, default=None, help="Fallback avatar_mia.obj path")
    parser.add_argument("--profile", choices=tuple(CHECK_PROFILES.keys()), default="standard", help="Diagnostic advisory profile")
    parser.add_argument("--target-size", default=DEFAULT_TARGET_SIZE, help="Target standard women size preset (default: M / 40码)")
    parser.add_argument("--strict", action="store_true", help="Opt-in: treat WARN diagnostics as non-zero exit failures")
    parser.add_argument("--skip-self-intersection", action="store_true", help="Skip triangle-triangle self-intersection scan")
    parser.add_argument("--out", type=Path, default=None, help="Optional JSON output file path")
    parser.add_argument("garment_paths", nargs="*", type=Path, help="Optional positional garment directory path(s)")
    args = parser.parse_args(argv)

    targets = _resolve_target_dirs(args.run_root, [*(args.garments or []), *(args.garment_paths or [])])
    if not targets:
        parser.error("Provide at least one --garment <dir> or --run-root <dir>")

    report = check_garments(
        targets,
        avatar_path=args.avatar,
        profile=args.profile,
        target_size=args.target_size,
        strict=args.strict,
        skip_self_intersection=args.skip_self_intersection,
    )
    text = json.dumps(report, ensure_ascii=False, indent=2)
    if args.out is not None:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(text + "\n", encoding="utf-8")
    print(text)
    if not report["passed"]:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
