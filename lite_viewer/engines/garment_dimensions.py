#!/usr/bin/env python3
"""Shared Avatar & Approximate Garment Dimension Extractor for Lite Viewers.

Pure Python stdlib module used by:
  - tools/garment-lite-viewer/server.py
  - tools/clo3d-dataset-viewer/server.py (+ bake_standalone_html.py & bake_review_html.py)
  - tools/style3d-lite-viewer/server.py

Design principles:
  1. Never hardcode an avatar label like "M40 人台" — extract the real avatar
     identity and measurements from native engine readbacks or 3D mesh slices.
  2. Never fabricate garment specs — combine verified pattern/readback specs with
     avatar-guided 3D draped mesh measurements, tagging each field's provenance.
  3. Produce ready-to-compare designer rows (人台尺寸 vs 衣服大致尺寸 + 差值/松量)
     plus standard M40 size-chart comparison so designers immediately see whether
     the try-on avatar matches M40 and how the garment fits relative to the body.
"""

from __future__ import annotations

import csv
import json
import math
import re
import struct
import threading
import zipfile
from collections import OrderedDict
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

REPO_ROOT = Path(__file__).resolve().parents[2]
SIZE_CHART_CSV = REPO_ROOT / "assets" / "standard_women_size_chart_cm.csv"

SLEEVE_RE = re.compile(r"(sleeve|cuff|袖)", re.I)
COLLAR_RE = re.compile(r"(collar|neck|hood|lapel|stand|领|帽)", re.I)
TRIM_RE = re.compile(r"(button|zip|pocket|flap|belt|tie|strap|fringe|lace_trim|placket|纽扣|口袋|腰带|门襟)", re.I)

_CACHE_LOCK = threading.Lock()
_DIM_CACHE: "OrderedDict[Tuple[Any, ...], Dict[str, Any]]" = OrderedDict()
_DIM_CACHE_MAX = 128

_SIZE_CHART_CACHE: Optional[List[Dict[str, Any]]] = None


# ---------------------------------------------------------------------------
# Standard Size Chart (assets/standard_women_size_chart_cm.csv)
# ---------------------------------------------------------------------------


def _safe_float(val: Any) -> Optional[float]:
    if val is None or isinstance(val, bool):
        return None
    try:
        v = float(val)
        return v if math.isfinite(v) else None
    except (TypeError, ValueError):
        return None


def _round1(val: Optional[float]) -> Optional[float]:
    return round(val, 1) if val is not None and math.isfinite(val) else None


def load_standard_size_chart() -> List[Dict[str, Any]]:
    global _SIZE_CHART_CACHE
    if _SIZE_CHART_CACHE is not None:
        return _SIZE_CHART_CACHE
    rows: List[Dict[str, Any]] = []
    if SIZE_CHART_CSV.is_file():
        try:
            with SIZE_CHART_CSV.open("r", encoding="utf-8-sig", newline="") as f:
                for row in csv.DictReader(f):
                    rows.append(
                        {
                            "size_preset": (row.get("size_preset") or "").strip(),
                            "size_label_zh": (row.get("size_label_zh") or "").strip(),
                            "factory_size": (row.get("factory_size") or "").strip(),
                            "us_size": (row.get("us_size") or "").strip(),
                            "is_default_preset": (row.get("is_default_preset") or "").strip().lower() == "true",
                            "height_range_cm": (row.get("height_range_cm") or "").strip(),
                            "height_cm": _safe_float(row.get("height_cm")),
                            "neck_cm": _safe_float(row.get("neck_cm")),
                            "shoulder_cm": _safe_float(row.get("shoulder_width_cm")),
                            "bust_cm": _safe_float(row.get("bust_cm")),
                            "waist_cm": _safe_float(row.get("waist_cm")),
                            "hip_cm": _safe_float(row.get("under_hip_cm")),
                            "back_waist_length_cm": _safe_float(row.get("back_waist_length_cm")),
                            "inseam_cm": _safe_float(row.get("inseam_cm")),
                        }
                    )
        except OSError:
            rows = []
    _SIZE_CHART_CACHE = rows
    return rows


def get_m40_reference() -> Dict[str, Any]:
    rows = load_standard_size_chart()
    for r in rows:
        if r["size_preset"] == "M" and (r["factory_size"] == "40码" or r["is_default_preset"]):
            return {
                "label": "标准 M40 (US 10)",
                "height_cm": _round1(r["height_cm"]),
                "bust_cm": _round1(r["bust_cm"]),
                "waist_cm": _round1(r["waist_cm"]),
                "hip_cm": _round1(r["hip_cm"]),
                "shoulder_cm": _round1(r["shoulder_cm"]),
                "back_waist_length_cm": _round1(r["back_waist_length_cm"]),
                "inseam_cm": _round1(r["inseam_cm"]),
            }
    return {
        "label": "标准 M40 (US 10)",
        "height_cm": 167.5,
        "bust_cm": 93.4,
        "waist_cm": 73.7,
        "hip_cm": 100.3,
        "shoulder_cm": 40.5,
        "back_waist_length_cm": 42.9,
        "inseam_cm": 80.0,
    }


def match_standard_size(avatar_cm: Dict[str, float]) -> Dict[str, Any]:
    """Compare measured avatar dimensions against the standard women's size chart & M40."""
    m40 = get_m40_reference()
    bust = _safe_float(avatar_cm.get("bust_cm"))
    waist = _safe_float(avatar_cm.get("waist_cm"))
    hip = _safe_float(avatar_cm.get("hip_cm"))
    height = _safe_float(avatar_cm.get("height_cm"))

    m40_deltas: Dict[str, float] = {}
    for k in ("height_cm", "bust_cm", "waist_cm", "hip_cm", "shoulder_cm"):
        av_v = _safe_float(avatar_cm.get(k))
        ref_v = _safe_float(m40.get(k))
        if av_v is not None and ref_v is not None:
            m40_deltas[k] = round(av_v - ref_v, 1)

    core_checks = []
    for k in ("bust_cm", "waist_cm", "hip_cm"):
        if k in m40_deltas:
            core_checks.append(abs(m40_deltas[k]) <= 2.2)
    is_standard_m40: Optional[bool] = None
    if len(core_checks) >= 2:
        h_ok = True if "height_cm" not in m40_deltas else abs(m40_deltas["height_cm"]) <= 3.5
        is_standard_m40 = all(core_checks) and h_ok

    closest: Optional[Dict[str, Any]] = None
    rows = load_standard_size_chart()
    if rows and any(v is not None for v in (bust, waist, hip)):
        best_score = float("inf")
        best_row = None
        for r in rows:
            score = 0.0
            weight = 0.0
            for k, val, w in (("bust_cm", bust, 1.4), ("waist_cm", waist, 1.0), ("hip_cm", hip, 1.0)):
                rv = _safe_float(r.get(k))
                if val is not None and rv is not None:
                    score += abs(val - rv) * w
                    weight += w
            if weight > 0:
                avg = score / weight
                if avg < best_score:
                    best_score = avg
                    best_row = r
        if best_row is not None:
            closest = {
                "size_preset": best_row["size_preset"],
                "size_label_zh": best_row["size_label_zh"],
                "factory_size": best_row["factory_size"],
                "us_size": best_row["us_size"],
                "label": f"{best_row['size_preset']}{best_row['factory_size'].replace('码', '')} ({best_row['size_label_zh']} / US {best_row['us_size']})",
                "mean_diff_cm": round(best_score, 1),
            }

    if is_standard_m40 is True:
        summary_zh = "匹配标准 M40 人台"
    elif is_standard_m40 is False:
        parts = ["非标准 M40"]
        if closest and closest["mean_diff_cm"] <= 4.5:
            parts.append(f"接近 {closest['size_preset']}{closest['factory_size'].replace('码', '')}")
        if "bust_cm" in m40_deltas:
            b_d = m40_deltas["bust_cm"]
            sign = "+" if b_d > 0 else ""
            parts.append(f"较 M40 胸围 {sign}{b_d:.1f} cm")
        summary_zh = " · ".join(parts)
    else:
        summary_zh = "未检出标准人台对照数据"

    return {
        "is_standard_m40": is_standard_m40,
        "closest_standard": closest,
        "m40_reference_cm": m40,
        "m40_deltas_cm": m40_deltas,
        "summary_zh": summary_zh,
    }


# ---------------------------------------------------------------------------
# 3D Mesh Loading & Exact Triangle-Plane Loop Slicing
# ---------------------------------------------------------------------------


def _load_obj_mesh(path: Path) -> Tuple[List[Tuple[float, float, float]], List[Tuple[int, int, int, str]]]:
    verts: List[Tuple[float, float, float]] = []
    faces: List[Tuple[int, int, int, str]] = []
    cur = "default"
    try:
        with path.open("r", encoding="utf-8", errors="ignore") as f:
            for line in f:
                if line.startswith("v "):
                    a = line.split()
                    if len(a) >= 4:
                        try:
                            verts.append((float(a[1]), float(a[2]), float(a[3])))
                        except ValueError:
                            pass
                elif line.startswith(("g ", "o ")):
                    cur = line[2:].strip() or "default"
                elif line.startswith("f "):
                    toks = line.split()[1:]
                    idxs: List[int] = []
                    nv = len(verts)
                    for t in toks:
                        s = t.split("/", 1)[0]
                        if not s:
                            continue
                        try:
                            idx = int(s)
                        except ValueError:
                            continue
                        idx = nv + idx if idx < 0 else idx - 1
                        if 0 <= idx < nv:
                            idxs.append(idx)
                    for m in range(1, len(idxs) - 1):
                        faces.append((idxs[0], idxs[m], idxs[m + 1], cur))
    except OSError:
        return [], []
    return verts, faces


def _slice_segments(
    verts: Sequence[Tuple[float, float, float]],
    faces: Sequence[Tuple[int, int, int, str]],
    y0: float,
    group_filter: Optional[Callable[[str], bool]] = None,
) -> List[Tuple[Tuple[float, float], Tuple[float, float]]]:
    segs: List[Tuple[Tuple[float, float], Tuple[float, float]]] = []
    for i, j, k, g in faces:
        if group_filter is not None and not group_filter(g):
            continue
        v0 = verts[i]
        v1 = verts[j]
        v2 = verts[k]
        d0 = v0[1] - y0
        d1 = v1[1] - y0
        d2 = v2[1] - y0
        if (d0 > 0.0 and d1 > 0.0 and d2 > 0.0) or (d0 < 0.0 and d1 < 0.0 and d2 < 0.0):
            continue
        pts: List[Tuple[float, float]] = []
        for va, da, vb, db in ((v0, d0, v1, d1), (v1, d1, v2, d2), (v2, d2, v0, d0)):
            if da == 0.0:
                pts.append((va[0], va[2]))
            elif (da < 0.0 < db) or (db < 0.0 < da):
                t = da / (da - db)
                pts.append((va[0] + t * (vb[0] - va[0]), va[2] + t * (vb[2] - va[2])))
        if len(pts) >= 2:
            p0, p1 = pts[0], pts[1]
            if len(pts) == 3:
                p0, p1 = max(
                    ((pts[0], pts[1]), (pts[1], pts[2]), (pts[0], pts[2])),
                    key=lambda pair: (pair[0][0] - pair[1][0]) ** 2 + (pair[0][1] - pair[1][1]) ** 2,
                )
            if (p0[0] - p1[0]) ** 2 + (p0[1] - p1[1]) ** 2 > 1e-6:
                segs.append((p0, p1))
    return segs


def _hull_perimeter(pts: Sequence[Tuple[float, float]]) -> float:
    if len(pts) < 3:
        return 0.0
    uniq = sorted({(round(x, 2), round(z, 2)) for x, z in pts})
    if len(uniq) < 3:
        return 0.0

    def cross(o: Tuple[float, float], a: Tuple[float, float], b: Tuple[float, float]) -> float:
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    lo: List[Tuple[float, float]] = []
    for p in uniq:
        while len(lo) >= 2 and cross(lo[-2], lo[-1], p) <= 0.0:
            lo.pop()
        lo.append(p)
    up: List[Tuple[float, float]] = []
    for p in reversed(uniq):
        while len(up) >= 2 and cross(up[-2], up[-1], p) <= 0.0:
            up.pop()
        up.append(p)
    hull = lo[:-1] + up[:-1]
    n = len(hull)
    if n < 3:
        return 0.0
    perim = 0.0
    for idx in range(n):
        x1, z1 = hull[idx]
        x2, z2 = hull[(idx + 1) % n]
        perim += math.hypot(x2 - x1, z2 - z1)
    return perim


def _cluster_segments(
    segs: Sequence[Tuple[Tuple[float, float], Tuple[float, float]]],
    grid_mm: float = 5.0,
) -> List[Dict[str, Any]]:
    if not segs:
        return []
    cells: Dict[Tuple[int, int], List[int]] = {}
    for idx, (p0, p1) in enumerate(segs):
        for p in (p0, p1):
            cx = int(round(p[0] / grid_mm))
            cz = int(round(p[1] / grid_mm))
            for dx in (-1, 0, 1):
                for dz in (-1, 0, 1):
                    cells.setdefault((cx + dx, cz + dz), []).append(idx)
    vis = [False] * len(segs)
    comps: List[Dict[str, Any]] = []
    for i in range(len(segs)):
        if vis[i]:
            continue
        stack = [i]
        vis[i] = True
        pts: List[Tuple[float, float]] = []
        while stack:
            u = stack.pop()
            p0, p1 = segs[u]
            pts.append(p0)
            pts.append(p1)
            for p in (p0, p1):
                cx = int(round(p[0] / grid_mm))
                cz = int(round(p[1] / grid_mm))
                for nb in cells.get((cx, cz), ()):
                    if not vis[nb]:
                        vis[nb] = True
                        stack.append(nb)
        if len(pts) >= 6:
            xs = [p[0] for p in pts]
            zs = [p[1] for p in pts]
            comps.append(
                {
                    "pts": pts,
                    "cx": sum(xs) / len(xs),
                    "xmin": min(xs),
                    "xmax": max(xs),
                    "w": max(xs) - min(xs),
                    "d": max(zs) - min(zs),
                    "perim": _hull_perimeter(pts),
                }
            )
    return comps


def _infer_scale_to_mm(verts: Sequence[Tuple[float, float, float]], is_avatar: bool) -> float:
    if not verts:
        return 1.0
    ys = [v[1] for v in verts]
    h = max(ys) - min(ys)
    if h <= 0:
        return 1.0
    if is_avatar:
        if h < 3.0:
            return 1000.0
        if h < 30.0:
            return 100.0
        if h < 300.0:
            return 10.0
        return 1.0
    if h < 2.5:
        return 1000.0
    if h < 25.0:
        return 100.0
    if h < 200.0:
        return 10.0
    return 1.0


def measure_meshes_3d(
    av_verts: Sequence[Tuple[float, float, float]],
    av_faces: Sequence[Tuple[int, int, int, str]],
    g_verts: Sequence[Tuple[float, float, float]],
    g_faces: Sequence[Tuple[int, int, int, str]],
) -> Tuple[Dict[str, float], Dict[str, float], str]:
    """Measure avatar and draped garment directly from 3D triangles.

    Returns (avatar_cm, garment_3d_cm, garment_scope).
    """
    has_av = bool(av_verts and av_faces)
    has_g = bool(g_verts and g_faces)
    if not has_av and not has_g:
        return {}, {}, "upper"

    scale = _infer_scale_to_mm(av_verts, True) if has_av else _infer_scale_to_mm(g_verts, False)
    y_base = min(v[1] for v in av_verts) * scale if has_av else min(v[1] for v in g_verts) * scale
    sav = [(v[0] * scale, v[1] * scale - y_base, v[2] * scale) for v in av_verts] if has_av else []
    sg = [(v[0] * scale, v[1] * scale - y_base, v[2] * scale) for v in g_verts] if has_g else []

    av_cm: Dict[str, float] = {}
    av_ctx: Dict[str, float] = {}

    if sav:
        H = max(v[1] for v in sav) - min(v[1] for v in sav)
        if 900.0 <= H <= 2400.0:
            cx = sum(v[0] for v in sav) / len(sav)

            def _slice_av(y_mm: float) -> Tuple[Optional[Dict[str, Any]], List[Dict[str, Any]]]:
                comps = [c for c in _cluster_segments(_slice_segments(sav, av_faces, y_mm), 5.0) if c["perim"] > 100.0]
                if not comps:
                    return None, []
                cont = [c for c in comps if c["xmin"] <= cx <= c["xmax"]]
                best = max(cont, key=lambda c: c["perim"]) if cont else min(comps, key=lambda c: abs(c["cx"] - cx))
                arms = [c for c in comps if c is not best]
                return best, arms

            scan: List[Tuple[float, Dict[str, Any], List[Dict[str, Any]]]] = []
            for k in range(int(0.44 * H), int(0.89 * H), 12):
                c, arms = _slice_av(float(k))
                if c is not None:
                    scan.append((float(k), c, arms))

            waist_band = [r for r in scan if 0.56 * H <= r[0] <= 0.68 * H and r[1]["w"] < 370.0]
            waist_row = min(waist_band, key=lambda r: r[1]["perim"]) if waist_band else None
            y_waist = waist_row[0] if waist_row else 0.62 * H
            waist_w = waist_row[1]["w"] if waist_row else 240.0

            axilla_y = 0.77 * H
            for r in scan:
                if r[0] > y_waist + 80.0 and (
                    r[1]["w"] > max(365.0, waist_w * 1.42) or (len(r[2]) == 0 and r[1]["w"] > 345.0)
                ):
                    axilla_y = r[0]
                    break

            bust_band = [
                r
                for r in scan
                if (y_waist + 50.0) <= r[0] <= (axilla_y - 25.0) and r[1]["w"] < max(365.0, waist_w * 1.40)
            ]
            if not bust_band:
                bust_band = [r for r in scan if (y_waist + 40.0) <= r[0] <= (axilla_y - 10.0)]
            bust_row = max(bust_band, key=lambda r: (round(r[1]["d"] / 5.0), r[1]["perim"])) if bust_band else None

            hip_band = [r for r in scan if 0.45 * H <= r[0] <= (y_waist - 80.0) and 210.0 <= r[1]["w"] < 480.0]
            hip_row = max(hip_band, key=lambda r: r[1]["perim"]) if hip_band else None

            neck_band = [r for r in scan if r[0] >= axilla_y + 40.0 and r[1]["w"] < 210.0]
            y_neck = min(neck_band, key=lambda r: r[1]["w"])[0] if neck_band else axilla_y + 135.0
            y_shoulder = axilla_y + 0.50 * (y_neck - axilla_y)
            sh_row = min(scan, key=lambda r: abs(r[0] - y_shoulder)) if scan else None
            sh_w_mm = sh_row[1]["w"] * 0.88 if sh_row else 380.0

            av_cm["height_cm"] = round(H / 10.0, 1)
            if bust_row:
                av_cm["bust_cm"] = round(bust_row[1]["perim"] / 10.0, 1)
            if waist_row:
                av_cm["waist_cm"] = round(waist_row[1]["perim"] / 10.0, 1)
            if hip_row:
                av_cm["hip_cm"] = round(hip_row[1]["perim"] / 10.0, 1)
            if sh_row and 260.0 <= sh_w_mm <= 540.0:
                av_cm["shoulder_cm"] = round(sh_w_mm / 10.0, 1)

            # Estimate arm length from outer arm tip below shoulder
            arm_verts = [v for v in sav if 0.30 * H < v[1] < y_shoulder and abs(v[0] - cx) > sh_w_mm * 0.52]
            if len(arm_verts) > 30:
                side_av = [v for v in arm_verts if v[0] > cx]
                if len(side_av) < 15:
                    side_av = [v for v in arm_verts if v[0] < cx]
                if side_av:
                    sign = 1.0 if side_av[0][0] > cx else -1.0
                    sh_x = cx + sign * (sh_w_mm * 0.49)
                    tip = max(side_av, key=lambda v: (v[0] - sh_x) ** 2 + (v[1] - y_shoulder) ** 2)
                    d_tip = math.hypot(tip[0] - sh_x, tip[1] - y_shoulder)
                    arm_cm = round(d_tip * 0.78 / 10.0, 1)
                    if 38.0 <= arm_cm <= 72.0:
                        av_cm["arm_length_cm"] = arm_cm

            # Compute torso/arm X separation cuts at bust level for sleeve separation
            x_cut_l = cx - 220.0
            x_cut_r = cx + 220.0
            if bust_row:
                bt, barms = bust_row[1], bust_row[2]
                la = [a for a in barms if a["cx"] < cx]
                ra = [a for a in barms if a["cx"] > cx]
                x_cut_l = 0.5 * (bt["xmin"] + max(a["xmax"] for a in la)) if la else (cx - bt["w"] * 0.72)
                x_cut_r = 0.5 * (bt["xmax"] + min(a["xmin"] for a in ra)) if ra else (cx + bt["w"] * 0.72)

            av_ctx = {
                "H": H,
                "cx": cx,
                "y_bust": bust_row[0] if bust_row else 0.72 * H,
                "y_waist": y_waist,
                "y_hip": hip_row[0] if hip_row else 0.51 * H,
                "y_shoulder": y_shoulder,
                "y_neck": y_neck,
                "y_axilla": axilla_y,
                "sh_w": sh_w_mm,
                "x_cut_l": x_cut_l,
                "x_cut_r": x_cut_r,
            }

    gm_cm: Dict[str, float] = {}
    garment_scope = "upper"

    if sg:
        groups = sorted({g for _, _, _, g in g_faces})
        has_named_sleeves = any(SLEEVE_RE.search(g) for g in groups)
        cx = av_ctx.get("cx", sum(v[0] for v in sg) / len(sg))
        xcl = av_ctx.get("x_cut_l", cx - 230.0)
        xcr = av_ctx.get("x_cut_r", cx + 230.0)
        body_filter = (
            (lambda g: not SLEEVE_RE.search(g) and not COLLAR_RE.search(g) and not TRIM_RE.search(g))
            if has_named_sleeves
            else None
        )

        torso_vs = [v for v in sg if xcl - 40.0 <= v[0] <= xcr + 40.0]
        if has_named_sleeves and body_filter is not None:
            t2 = [sg[i] for i, _j, _k, g in g_faces if body_filter(g)]
            if len(t2) >= 20:
                torso_vs = t2
        if len(torso_vs) < 20:
            torso_vs = sg

        tys = sorted(v[1] for v in torso_vs)
        g_ymin = tys[int(len(tys) * 0.005)]
        g_ymax = tys[int(len(tys) * 0.995)]

        # Infer upper / lower / full body scope when avatar landmarks are known
        if av_ctx:
            if g_ymax < av_ctx["y_bust"] - 60.0:
                garment_scope = "lower"
            elif g_ymin < av_ctx["y_hip"] - 140.0:
                garment_scope = "full"
            else:
                garment_scope = "upper"

        if av_ctx and not has_named_sleeves and garment_scope in ("upper", "full"):
            g_ymax_body = min(g_ymax, av_ctx["H"] * 0.88)
        else:
            g_ymax_body = g_ymax

        length_cm = round((g_ymax_body - g_ymin) / 10.0, 1)
        if 15.0 <= length_cm <= 185.0:
            gm_cm["length_cm"] = length_cm

        def _garment_perim(y_mm: float, x_pad: float = 15.0) -> Optional[float]:
            segs = _slice_segments(sg, g_faces, y_mm, body_filter)
            if not has_named_sleeves:
                segs = [s for s in segs if (xcl - x_pad) <= 0.5 * (s[0][0] + s[1][0]) <= (xcr + x_pad)]
            pts = [p for s in segs for p in s]
            if len(pts) < 12:
                return None
            p = _hull_perimeter(pts)
            return round(p / 10.0, 1) if 250.0 <= p <= 2600.0 else None

        if garment_scope in ("upper", "full"):
            yb = av_ctx.get("y_bust", g_ymax_body - 0.30 * (g_ymax_body - g_ymin))
            if g_ymin + 25.0 < yb < g_ymax_body - 20.0:
                p = _garment_perim(yb, x_pad=15.0)
                if p is not None:
                    gm_cm["bust_cm"] = p

        yw = av_ctx.get("y_waist", g_ymax_body - 0.62 * (g_ymax_body - g_ymin))
        if garment_scope == "lower":
            p = _garment_perim(g_ymax_body - 25.0, x_pad=60.0)
            if p is not None:
                gm_cm["waist_cm"] = p
        elif g_ymin + 20.0 < yw < g_ymax_body - 50.0:
            p = _garment_perim(yw, x_pad=35.0)
            if p is not None:
                gm_cm["waist_cm"] = p

        if garment_scope in ("lower", "full") and "y_hip" in av_ctx:
            yh = av_ctx["y_hip"]
            if g_ymin + 25.0 < yh < g_ymax_body - 25.0:
                p = _garment_perim(yh, x_pad=80.0)
                if p is not None:
                    gm_cm["hip_cm"] = p

        p_hem = _garment_perim(g_ymin + 30.0, x_pad=110.0)
        if p_hem is not None:
            gm_cm["hem_cm"] = p_hem

        if garment_scope in ("upper", "full"):
            y_sh = av_ctx.get("y_shoulder", g_ymax_body - 45.0)
            sh_w_av = av_ctx.get("sh_w", 380.0)
            if has_named_sleeves:
                sh_vs = [v for v in torso_vs if y_sh - 50.0 <= v[1] <= g_ymax_body]
                if len(sh_vs) >= 10:
                    xs = sorted(v[0] for v in sh_vs)
                    sh_cm = round((xs[int(len(xs) * 0.985)] - xs[int(len(xs) * 0.015)]) / 10.0, 1)
                    if 20.0 <= sh_cm <= 68.0:
                        gm_cm["shoulder_cm"] = sh_cm
            else:
                sh_vs = [
                    v
                    for v in sg
                    if y_sh - 10.0 <= v[1] <= y_sh + 25.0 and abs(v[0] - cx) <= max(260.0, sh_w_av * 0.72)
                ]
                if len(sh_vs) >= 10:
                    xs = sorted(v[0] for v in sh_vs)
                    sh_cm = round((xs[int(len(xs) * 0.98)] - xs[int(len(xs) * 0.02)]) / 10.0, 1)
                    if 20.0 <= sh_cm <= 68.0:
                        gm_cm["shoulder_cm"] = sh_cm

            if has_named_sleeves:
                sl_vs = [sg[i] for i, _j, _k, g in g_faces if SLEEVE_RE.search(g)]
            else:
                sl_vs = [v for v in sg if abs(v[0] - cx) > sh_w_av * 0.50 + 18.0 and v[1] <= y_sh + 30.0]
            if len(sl_vs) >= 20:
                side = [v for v in sl_vs if v[0] > cx]
                if len(side) < 10:
                    side = [v for v in sl_vs if v[0] < cx]
                if side:
                    sign = 1.0 if side[0][0] > cx else -1.0
                    sh_anchor = (cx + sign * (sh_w_av * 0.50), y_sh, side[0][2])
                    cap = max(side, key=lambda v: v[1]) if has_named_sleeves else sh_anchor
                    cuff = max(
                        side,
                        key=lambda v: (v[0] - cap[0]) ** 2 + (v[1] - cap[1]) ** 2 + (v[2] - cap[2]) ** 2,
                    )
                    sl_cm = round(math.hypot(cuff[0] - cap[0], cuff[1] - cap[1]) / 10.0, 1)
                    if 10.0 <= sl_cm <= 88.0:
                        gm_cm["sleeve_cm"] = sl_cm

    return av_cm, gm_cm, garment_scope


# ---------------------------------------------------------------------------
# Structured JSON Metadata Readers (FormFabric / CLO3D / Style3D)
# ---------------------------------------------------------------------------


def _read_json(path: Path) -> Optional[Any]:
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8", errors="ignore"))
    except (OSError, json.JSONDecodeError):
        return None


def _extract_native_avatar_from_dir(garment_dir: Path) -> Tuple[Optional[str], Dict[str, float], Optional[str]]:
    """Extract authoritative avatar measurements from native_project_readback / draft_receipt / draft_payload."""
    # 1. native_project_readback.json (FormFabric body_list)
    npr = _read_json(garment_dir / "native_project_readback.json")
    if isinstance(npr, dict) and isinstance(npr.get("results"), list):
        for res in npr["results"]:
            if not isinstance(res, dict) or res.get("command") != "body_list":
                continue
            bodies = ((res.get("reply") or {}).get("result") or {}).get("bodies") or []
            if bodies and isinstance(bodies[0], dict):
                b0 = bodies[0]
                meas = b0.get("measurements") or {}
                out = _mm_body_dict_to_cm(meas)
                if out:
                    return str(b0.get("name") or "工程实测人台"), out, "native_readback"

    # 2. draft_receipt.json -> body_info
    dr = _read_json(garment_dir / "draft_receipt.json")
    if isinstance(dr, dict) and isinstance(dr.get("body_info"), dict):
        bi = dr["body_info"]
        meas = bi.get("measurements") or bi
        out = _mm_body_dict_to_cm(meas)
        if out:
            return str(bi.get("name") or "工程实测人台"), out, "native_readback"

    # 3. draft_payload.json -> body_resize_mm
    dp = _read_json(garment_dir / "draft_payload.json")
    if isinstance(dp, dict) and isinstance(dp.get("body_resize_mm"), dict):
        out = _mm_body_dict_to_cm(dp["body_resize_mm"])
        if out:
            return "MPFB2 Female", out, "native_readback"

    return None, {}, None


def _mm_body_dict_to_cm(d: Dict[str, Any]) -> Dict[str, float]:
    out: Dict[str, float] = {}
    key_map = (
        ("height_cm", ("height", "height_mm")),
        ("bust_cm", ("bust", "chest", "bust_mm", "chest_mm")),
        ("waist_cm", ("waist", "waist_mm")),
        ("hip_cm", ("hip", "under_hip", "hip_mm")),
        ("shoulder_cm", ("shoulder_width", "shoulder", "shoulder_width_mm")),
        ("arm_length_cm", ("arm_length", "arm_length_mm")),
        ("inseam_cm", ("inseam", "inseam_mm")),
    )
    for dst, srcs in key_map:
        for src in srcs:
            v = _safe_float(d.get(src))
            if v is not None and v > 0:
                # values > 250 are in mm, otherwise cm
                out[dst] = round(v / 10.0, 1) if v > 250.0 else round(v, 1)
                break
    return out


def _strip_cad_ext(raw_name: str) -> str:
    base = Path(raw_name.replace("\\", "/")).name
    for ext in (".avt", ".savt", ".obj", ".glb", ".gltf", ".fbx"):
        if base.lower().endswith(ext):
            return base[: -len(ext)]
    return base


def _infer_avatar_name_from_dir(garment_dir: Path, avatar_path: Optional[Path]) -> str:
    for fname in ("design_spec.json", "verification_report.json"):
        obj = _read_json(garment_dir / fname)
        if not isinstance(obj, dict):
            continue
        av = obj.get("avatar")
        if isinstance(av, dict):
            name = av.get("name") or av.get("file")
            if isinstance(name, str) and name.strip():
                return _strip_cad_ext(name.strip())
        elif isinstance(av, str) and av.strip():
            return _strip_cad_ext(av.strip())
    if avatar_path is not None:
        stem = _strip_cad_ext(avatar_path.name)
        if stem.lower() == "avatar_mia":
            return "FV2.1_Mia"
        return stem
    return "3D 人台"


def _map_metric_name_to_key(metric: str) -> Optional[str]:
    m = metric.strip().lower()
    if any(t in m for t in ("袖长", "sleeve")):
        return "sleeve_cm"
    if any(t in m for t in ("袖肥", "袖宽", "bicep")):
        return "bicep_cm"
    if any(t in m for t in ("肩宽", "shoulder")):
        return "shoulder_cm"
    if any(t in m for t in ("胸围", "bust", "chest")):
        return "bust_cm"
    if any(t in m for t in ("腰围", "waist")):
        return "waist_cm"
    if any(t in m for t in ("臀围", "hip")) and "摆" not in m:
        return "hip_cm"
    if any(t in m for t in ("摆围", "下摆", "hem")):
        return "hem_cm"
    if any(t in m for t in ("领高", "领围", "领口", "collar", "neck")):
        return "collar_cm"
    if any(t in m for t in ("衣长", "裙长", "裤长", "length", "outseam")):
        return "length_cm"
    return None


def _extract_structured_garment_from_dir(
    garment_dir: Path,
) -> Tuple[Dict[str, float], Dict[str, str], Dict[str, float], Optional[str], Optional[str]]:
    """Return (measurements_cm, field_basis, targets_cm, primary_source, basis_note)."""
    meas: Dict[str, float] = {}
    basis: Dict[str, str] = {}
    targets: Dict[str, float] = {}
    primary_source: Optional[str] = None
    basis_note: Optional[str] = None

    # 1. deliverable_readback.json (FormFabric DXF readback)
    drb = _read_json(garment_dir / "deliverable_readback.json")
    if isinstance(drb, dict) and isinstance(drb.get("measurements"), list):
        for row in drb["measurements"]:
            if not isinstance(row, dict):
                continue
            k = _map_metric_name_to_key(str(row.get("measurement") or ""))
            if not k:
                continue
            rb_mm = _safe_float(row.get("dxf_readback_mm"))
            br_mm = _safe_float(row.get("brief_mm"))
            if rb_mm is not None and rb_mm > 0:
                meas[k] = round(rb_mm / 10.0, 1)
                basis[k] = "净样"
                primary_source = primary_source or "dxf_readback"
            elif br_mm is not None and br_mm > 0:
                meas[k] = round(br_mm / 10.0, 1)
                basis[k] = "输入约数"
                primary_source = primary_source or "designer_dimensions"
            if br_mm is not None and br_mm > 0:
                targets[k] = round(br_mm / 10.0, 1)

    # 2. verification_report.json -> dimensions_cm
    vr = _read_json(garment_dir / "verification_report.json")
    if isinstance(vr, dict) and isinstance(vr.get("dimensions_cm"), list):
        for row in vr["dimensions_cm"]:
            if not isinstance(row, dict):
                continue
            k = _map_metric_name_to_key(str(row.get("metric") or ""))
            if not k:
                continue
            rb = _safe_float(row.get("readback_cm"))
            tg = _safe_float(row.get("target_cm"))
            if rb is not None and rb > 0 and k not in meas:
                meas[k] = round(rb, 1)
                basis[k] = "净样"
                primary_source = primary_source or "verification_report"
            if tg is not None and tg > 0 and k not in targets:
                targets[k] = round(tg, 1)

    # 3. designer_dimensions.json (fallback & target reference)
    dd = _read_json(garment_dir / "designer_dimensions.json")
    if isinstance(dd, dict):
        if isinstance(dd.get("measurement_basis"), str) and dd["measurement_basis"].strip():
            basis_note = dd["measurement_basis"].strip()
        for src_k, dst_k in (
            ("length_mm", "length_cm"),
            ("shoulder_mm", "shoulder_cm"),
            ("bust_mm", "bust_cm"),
            ("waist_mm", "waist_cm"),
            ("hip_mm", "hip_cm"),
            ("hem_mm", "hem_cm"),
            ("sleeve_mm", "sleeve_cm"),
            ("bicep_mm", "bicep_cm"),
            ("collar_mm", "collar_cm"),
        ):
            v = _safe_float(dd.get(src_k))
            if v is not None and v > 0:
                v_cm = round(v / 10.0, 1)
                if dst_k not in targets:
                    targets[dst_k] = v_cm
                if dst_k not in meas:
                    meas[dst_k] = v_cm
                    basis[dst_k] = "输入约数"
                    primary_source = primary_source or "designer_dimensions"

    return meas, basis, targets, primary_source, basis_note


# ---------------------------------------------------------------------------
# Comparison Row Builder (For Designers)
# ---------------------------------------------------------------------------


def _ease_cue_zh(delta_cm: float, kind: str) -> str:
    if kind == "circumference":
        if delta_cm < -2.0:
            return "紧身/负松量"
        if delta_cm < 3.0:
            return "贴身"
        if delta_cm < 10.0:
            return "合体余量"
        if delta_cm < 18.0:
            return "适中宽松"
        return "宽松廓形"
    if kind == "shoulder":
        if delta_cm < -2.0:
            return "窄肩/削肩"
        if delta_cm <= 2.5:
            return "合肩"
        return "落肩/宽肩"
    if kind == "sleeve":
        if delta_cm < -15.0:
            return "短袖/五分"
        if delta_cm < -4.0:
            return "七分/九分"
        if delta_cm <= 4.0:
            return "常规袖长"
        return "加长袖"
    return ""


def _build_comparison_payload(
    avatar_name: str,
    avatar_source: str,
    avatar_cm: Dict[str, float],
    garment_source: str,
    garment_cm: Dict[str, float],
    garment_basis: Dict[str, str],
    draped_3d_cm: Dict[str, float],
    targets_cm: Dict[str, float],
    garment_scope: str,
    basis_note: Optional[str] = None,
) -> Dict[str, Any]:
    std = match_standard_size(avatar_cm)
    m40 = std["m40_reference_cm"]

    avatar_src_labels = {
        "native_readback": "工程实测人台",
        "mesh_3d": "3D 人台网格实测",
        "design_spec": "设计规格目标人台（非3D实测）",
        "unavailable": "未检出人台数据",
    }
    garment_src_labels = {
        "dxf_readback": "DXF 净样读回",
        "verification_report": "验收净样读回",
        "designer_dimensions": "设计师输入约数",
        "sproj_2d": "2D 纸样网格约数",
        "mesh_3d": "3D 成衣网格估算",
        "mixed": "净样读回 + 3D 补测",
        "unavailable": "未检出成衣尺寸",
    }

    # Note if CLO3D Mia height includes hair/heels
    avatar_notes: List[str] = []
    if (
        avatar_source == "mesh_3d"
        and "mia" in avatar_name.lower()
        and (avatar_cm.get("height_cm") or 0.0) > 183.0
    ):
        avatar_notes.append("Mia 3D 网格身高含发型与鞋跟")

    length_label = "裤/裙长" if garment_scope == "lower" else ("裙长" if garment_scope == "full" else "衣长")

    rows: List[Dict[str, Any]] = []

    def add_row(
        key: str,
        label_zh: str,
        av_val: Optional[float],
        gm_val: Optional[float],
        gm_key: Optional[str] = None,
        cmp_kind: Optional[str] = None,
        m40_val: Optional[float] = None,
    ) -> None:
        if av_val is None and gm_val is None:
            return
        delta = round(gm_val - av_val, 1) if (av_val is not None and gm_val is not None and cmp_kind) else None
        rows.append(
            {
                "key": key,
                "label_zh": label_zh,
                "avatar_cm": _round1(av_val),
                "garment_cm": _round1(gm_val),
                "garment_basis": garment_basis.get(gm_key or "", "") if gm_val is not None else "",
                "draped_3d_cm": _round1(draped_3d_cm.get(gm_key or "")) if gm_key and gm_key in draped_3d_cm else None,
                "target_cm": _round1(targets_cm.get(gm_key or "")) if gm_key and gm_key in targets_cm else None,
                "delta_cm": delta,
                "ease_note_zh": _ease_cue_zh(delta, cmp_kind) if (delta is not None and cmp_kind) else "",
                "m40_cm": _round1(m40_val),
            }
        )

    add_row("height", "身高", avatar_cm.get("height_cm"), None, None, None, m40.get("height_cm"))
    add_row("length", length_label, None, garment_cm.get("length_cm"), "length_cm", None, None)

    if garment_scope != "lower" or "shoulder_cm" in garment_cm:
        add_row(
            "shoulder",
            "肩宽",
            avatar_cm.get("shoulder_cm"),
            garment_cm.get("shoulder_cm"),
            "shoulder_cm",
            "shoulder",
            m40.get("shoulder_cm"),
        )
    if garment_scope != "lower" or "bust_cm" in garment_cm:
        add_row(
            "bust",
            "胸围",
            avatar_cm.get("bust_cm"),
            garment_cm.get("bust_cm"),
            "bust_cm",
            "circumference",
            m40.get("bust_cm"),
        )
    add_row(
        "waist",
        "腰围",
        avatar_cm.get("waist_cm"),
        garment_cm.get("waist_cm"),
        "waist_cm",
        "circumference",
        m40.get("waist_cm"),
    )

    if "hip_cm" in garment_cm:
        add_row(
            "hip",
            "臀围",
            avatar_cm.get("hip_cm"),
            garment_cm.get("hip_cm"),
            "hip_cm",
            "circumference",
            m40.get("hip_cm"),
        )
        if "hem_cm" in garment_cm:
            add_row("hem", "摆围", None, garment_cm.get("hem_cm"), "hem_cm", None, None)
    else:
        add_row(
            "hip_hem",
            "臀围 / 摆围",
            avatar_cm.get("hip_cm"),
            garment_cm.get("hem_cm"),
            "hem_cm",
            "circumference",
            m40.get("hip_cm"),
        )

    if "sleeve_cm" in garment_cm or (garment_scope != "lower" and "arm_length_cm" in avatar_cm):
        add_row(
            "sleeve",
            "臂长 / 袖长",
            avatar_cm.get("arm_length_cm"),
            garment_cm.get("sleeve_cm"),
            "sleeve_cm",
            "sleeve",
            None,
        )

    if "bicep_cm" in garment_cm:
        add_row("bicep", "袖肥", None, garment_cm.get("bicep_cm"), "bicep_cm", None, None)
    if "collar_cm" in garment_cm:
        add_row("collar", "领高/领围", None, garment_cm.get("collar_cm"), "collar_cm", None, None)

    # Short badge string for viewer top headings (replaces hardcoded "M40 人台")
    b_s = f"{avatar_cm['bust_cm']:.0f}" if "bust_cm" in avatar_cm else "—"
    w_s = f"{avatar_cm['waist_cm']:.0f}" if "waist_cm" in avatar_cm else "—"
    h_s = f"{avatar_cm['hip_cm']:.0f}" if "hip_cm" in avatar_cm else "—"
    if std["is_standard_m40"] is True:
        short_avatar_badge = f"标准 M40 人台 ({b_s}/{w_s}/{h_s})"
    elif avatar_cm:
        suffix = "" if "人台" in avatar_name else " 人台"
        short_avatar_badge = f"{avatar_name}{suffix} ({b_s}/{w_s}/{h_s})"
    else:
        short_avatar_badge = avatar_name

    return {
        "schema_version": "1.0",
        "unit": "cm",
        "available": bool(rows),
        "garment_scope": garment_scope,
        "short_avatar_badge": short_avatar_badge,
        "avatar": {
            "name": avatar_name,
            "source": avatar_source,
            "source_label_zh": avatar_src_labels.get(avatar_source, avatar_source),
            "measurements_cm": avatar_cm,
            "is_standard_m40": std["is_standard_m40"],
            "closest_standard": std["closest_standard"],
            "m40_deltas_cm": std["m40_deltas_cm"],
            "standard_summary_zh": std["summary_zh"],
            "notes": avatar_notes,
        },
        "garment": {
            "source": garment_source,
            "source_label_zh": garment_src_labels.get(garment_source, garment_source),
            "measurements_cm": garment_cm,
            "field_basis": garment_basis,
            "draped_3d_cm": draped_3d_cm,
            "targets_cm": targets_cm,
            "basis_note": basis_note,
        },
        "m40_reference_cm": m40,
        "comparison_rows": rows,
    }


# ---------------------------------------------------------------------------
# Public Entry Points (Directory-based CLO3D / FormFabric & Style3D .sproj)
# ---------------------------------------------------------------------------


def _stat_sig(path: Optional[Path]) -> Tuple[str, int, int]:
    if path is None or not path.is_file():
        return ("", 0, 0)
    try:
        st = path.stat()
        return (str(path.resolve()), int(st.st_mtime_ns), int(st.st_size))
    except OSError:
        return ("", 0, 0)


def _find_garment_obj(garment_dir: Path) -> Optional[Path]:
    for pat in ("*_garment.obj", "*_draped.obj", "*.obj"):
        for p in sorted(garment_dir.glob(pat)):
            low = p.name.lower()
            if "avatar" in low or "body" in low or "nedo" in low or "welded" in low:
                continue
            if p.is_file():
                return p
    return None


def _find_avatar_obj(garment_dir: Path, fallback_avatar: Optional[Path] = None) -> Optional[Path]:
    for name in ("avatar_mia.obj", "avatar.obj", "body.obj"):
        p = garment_dir / name
        if p.is_file():
            return p
    for p in sorted(garment_dir.glob("*avatar*.obj")):
        if p.is_file():
            return p
    if fallback_avatar is not None and fallback_avatar.is_file():
        return fallback_avatar
    return None


def extract_dimensions_for_garment_dir(
    garment_dir: Path,
    fallback_avatar: Optional[Path] = None,
) -> Dict[str, Any]:
    """Extract avatar + approximate garment measurements for a CLO3D or FormFabric garment folder."""
    garment_dir = Path(garment_dir)
    g_obj = _find_garment_obj(garment_dir)
    av_obj = _find_avatar_obj(garment_dir, fallback_avatar)

    cache_key = (
        "dir",
        str(garment_dir.resolve()),
        _stat_sig(g_obj),
        _stat_sig(av_obj),
        _stat_sig(garment_dir / "native_project_readback.json"),
        _stat_sig(garment_dir / "deliverable_readback.json"),
        _stat_sig(garment_dir / "verification_report.json"),
        _stat_sig(garment_dir / "designer_dimensions.json"),
        _stat_sig(garment_dir / "design_spec.json"),
    )
    with _CACHE_LOCK:
        hit = _DIM_CACHE.get(cache_key)
        if hit is not None:
            _DIM_CACHE.move_to_end(cache_key)
            return hit

    # 1. Native avatar readback (if present)
    av_name, av_native_cm, av_native_src = _extract_native_avatar_from_dir(garment_dir)

    # 2. Structured garment specs (DXF readback / verification_report / designer_dimensions)
    gm_struct_cm, gm_basis, gm_targets, gm_struct_src, basis_note = _extract_structured_garment_from_dir(garment_dir)

    # 3. 3D mesh slicing (always used for CLO3D/FormFabric 3D draped approximation & missing fields)
    av_v, av_f = _load_obj_mesh(av_obj) if av_obj is not None else ([], [])
    g_v, g_f = _load_obj_mesh(g_obj) if g_obj is not None else ([], [])
    av_3d_cm, gm_3d_cm, garment_scope = measure_meshes_3d(av_v, av_f, g_v, g_f)

    # Merge avatar: Priority 1 native_readback -> Priority 2 mesh_3d -> Priority 3 design_spec
    if av_native_cm:
        avatar_cm = dict(av_native_cm)
        for k, v in av_3d_cm.items():
            if k not in avatar_cm:
                avatar_cm[k] = v
        avatar_source = av_native_src or "native_readback"
        avatar_name = av_name or _infer_avatar_name_from_dir(garment_dir, av_obj)
    elif av_3d_cm:
        avatar_cm = dict(av_3d_cm)
        avatar_source = "mesh_3d"
        avatar_name = _infer_avatar_name_from_dir(garment_dir, av_obj)
    else:
        spec = _read_json(garment_dir / "design_spec.json") or {}
        spec_m = spec.get("measurements_cm") if isinstance(spec, dict) else None
        avatar_cm = {}
        if isinstance(spec_m, dict):
            for src_k, dst_k in (
                ("height_cm", "height_cm"),
                ("bust_cm", "bust_cm"),
                ("waist_cm", "waist_cm"),
                ("hip_cm", "hip_cm"),
                ("under_hip_cm", "hip_cm"),
                ("shoulder_width_cm", "shoulder_cm"),
                ("back_waist_length_cm", "back_waist_length_cm"),
                ("inseam_cm", "inseam_cm"),
            ):
                v = _safe_float(spec_m.get(src_k))
                if v is not None and v > 0 and dst_k not in avatar_cm:
                    avatar_cm[dst_k] = round(v, 1)
        avatar_source = "design_spec" if avatar_cm else "unavailable"
        avatar_name = _infer_avatar_name_from_dir(garment_dir, av_obj)

    # Merge garment: structured readback first, fill missing fields from 3D mesh
    garment_cm = dict(gm_struct_cm)
    used_3d_fill = False
    for k, v in gm_3d_cm.items():
        if k not in garment_cm:
            garment_cm[k] = v
            gm_basis[k] = "3D约数"
            used_3d_fill = True

    if gm_struct_src and used_3d_fill:
        garment_source = "mixed"
    elif gm_struct_src:
        garment_source = gm_struct_src
    elif gm_3d_cm:
        garment_source = "mesh_3d"
    else:
        garment_source = "unavailable"

    payload = _build_comparison_payload(
        avatar_name=avatar_name,
        avatar_source=avatar_source,
        avatar_cm=avatar_cm,
        garment_source=garment_source,
        garment_cm=garment_cm,
        garment_basis=gm_basis,
        draped_3d_cm=gm_3d_cm,
        targets_cm=gm_targets,
        garment_scope=garment_scope,
        basis_note=basis_note,
    )

    with _CACHE_LOCK:
        _DIM_CACHE[cache_key] = payload
        while len(_DIM_CACHE) > _DIM_CACHE_MAX:
            _DIM_CACHE.popitem(last=False)
    return payload


def _unpack_bundle_meshes(
    blob: bytes,
    is_avatar: bool,
) -> Tuple[List[Tuple[float, float, float]], List[Tuple[int, int, int, str]]]:
    """Decode Style3D/CLO Lite Viewer binary bundle (header JSON + Float32/Uint32 buffers)."""
    if not blob or len(blob) < 8:
        return [], []
    hlen = struct.unpack_from("<I", blob, 0)[0]
    if 4 + hlen > len(blob):
        return [], []
    try:
        meta = json.loads(blob[4 : 4 + hlen].decode("utf-8", errors="ignore"))
    except json.JSONDecodeError:
        return [], []
    bin_off = 4 + hlen
    verts: List[Tuple[float, float, float]] = []
    faces: List[Tuple[int, int, int, str]] = []
    items = meta.get("meshes" if is_avatar else "pieces") or []
    for item in items:
        if not isinstance(item, dict):
            continue
        if not is_avatar and item.get("pcEncoding") not in (None, "float32"):
            continue
        bufs = item.get("buffers") or {}
        pb = bufs.get("pos" if is_avatar else "pc3d")
        tb = bufs.get("tri" if is_avatar else "triPos")
        if not pb or not tb:
            continue
        plen = int(pb["length"])
        tlen = int(tb["length"])
        if plen <= 0 or tlen <= 0 or plen % 12 != 0 or tlen % 12 != 0:
            continue
        p0 = bin_off + int(pb["offset"])
        p1 = p0 + plen
        t0 = bin_off + int(tb["offset"])
        t1 = t0 + tlen
        if p1 > len(blob) or t1 > len(blob):
            continue
        base = len(verts)
        p_arr = struct.unpack(f"<{plen // 4}f", blob[p0:p1])
        for i in range(0, len(p_arr) - 2, 3):
            verts.append((p_arr[i], p_arr[i + 1], p_arr[i + 2]))
        t_arr = struct.unpack(f"<{tlen // 4}I", blob[t0:t1])
        gname = str(item.get("name") or "piece")
        nv = len(verts)
        for i in range(0, len(t_arr) - 2, 3):
            a, b, c = base + t_arr[i], base + t_arr[i + 1], base + t_arr[i + 2]
            if a < nv and b < nv and c < nv:
                faces.append((a, b, c, gname))
    return verts, faces


def _measure_sproj_2d_patterns(garment_bundle: bytes) -> Tuple[Dict[str, float], str]:
    """Estimate flat 2D garment dimensions from uncompressed pos2d buffers in .sproj bundle."""
    if not garment_bundle or len(garment_bundle) < 8:
        return {}, "upper"
    hlen = struct.unpack_from("<I", garment_bundle, 0)[0]
    if 4 + hlen > len(garment_bundle):
        return {}, "upper"
    try:
        meta = json.loads(garment_bundle[4 : 4 + hlen].decode("utf-8", errors="ignore"))
    except json.JSONDecodeError:
        return {}, "upper"
    bin_off = 4 + hlen

    body_pieces: List[Dict[str, Any]] = []
    sleeve_hs: List[float] = []
    cuff_hs: List[float] = []
    collar_hs: List[float] = []

    for item in meta.get("pieces") or []:
        if not isinstance(item, dict) or item.get("isZipper"):
            continue
        pb = (item.get("buffers") or {}).get("pos2d")
        if not pb:
            continue
        plen = int(pb["length"])
        if plen < 36 or plen % 12 != 0:
            continue
        p0 = bin_off + int(pb["offset"])
        p1 = p0 + plen
        if p1 > len(garment_bundle):
            continue
        arr = struct.unpack(f"<{plen // 4}f", garment_bundle[p0:p1])
        xs = arr[0::3]
        ys = arr[1::3]
        xmin, xmax = min(xs), max(xs)
        ymin, ymax = min(ys), max(ys)
        w = xmax - xmin
        h = ymax - ymin
        if w < 15.0 or h < 15.0:
            continue
        name = str(item.get("name") or "")
        low = name.lower()
        if any(tok in low for tok in ("lining", "facing", "interlining", "binding", "gusset", "pocket", "flap", "placket", "tab", "loop", "belt", "trim", "waistband", "里布", "贴边", "衬", "滚边", "口袋")):
            continue
        if "cuff" in low or "袖口" in low:
            cuff_hs.append(min(w, h))
            continue
        if SLEEVE_RE.search(name):
            sleeve_hs.append(max(h, w) if h >= w * 0.7 else h)
            continue
        if COLLAR_RE.search(name):
            collar_hs.append(min(w, h))
            continue

        # Slice width at bust (72% height from bottom), waist (40%), hem (10%), shoulder (88%)
        def width_at(frac: float) -> Optional[float]:
            yt = ymin + frac * h
            band = max(12.0, h * 0.04)
            sxs = [xs[i] for i in range(len(xs)) if abs(ys[i] - yt) <= band]
            return (max(sxs) - min(sxs)) if len(sxs) >= 2 else None

        body_pieces.append(
            {
                "name": name,
                "w": w,
                "h": h,
                "w_bust": width_at(0.72) or w,
                "w_waist": width_at(0.40) or w,
                "w_hem": width_at(0.08) or w,
                "w_sh": width_at(0.90) or w,
            }
        )

    out: Dict[str, float] = {}
    scope = "upper"
    if body_pieces:
        # Filter out small auxiliary panels (< 45% height of tallest main body piece)
        max_h = max(p["h"] for p in body_pieces)
        mains = [p for p in body_pieces if p["h"] >= max_h * 0.45]
        if mains:
            out["length_cm"] = round(max_h / 10.0, 1)
            bust_sum = sum(p["w_bust"] for p in mains)
            waist_sum = sum(p["w_waist"] for p in mains)
            hem_sum = sum(p["w_hem"] for p in mains)
            if 500.0 <= bust_sum <= 2200.0:
                out["bust_cm"] = round(bust_sum / 10.0, 1)
            if 450.0 <= waist_sum <= 2200.0:
                out["waist_cm"] = round(waist_sum / 10.0, 1)
            if 450.0 <= hem_sum <= 2600.0:
                out["hem_cm"] = round(hem_sum / 10.0, 1)
            # Shoulder width ≈ half of summed shoulder widths across front+back
            sh_sum = sum(p["w_sh"] for p in mains)
            sh_est = sh_sum * 0.5
            if 220.0 <= sh_est <= 640.0:
                out["shoulder_cm"] = round(sh_est / 10.0, 1)
            if max_h > 920.0:
                scope = "full"
            if any(tok in " ".join(p["name"].lower() for p in mains) for tok in ("pant", "trouser", "skirt", "short", "裤", "裙")):
                scope = "lower" if max_h < 1050.0 else "full"

    if sleeve_hs:
        sl = max(sleeve_hs) + (max(cuff_hs) * 0.5 if cuff_hs else 0.0)
        if 100.0 <= sl <= 880.0:
            out["sleeve_cm"] = round(sl / 10.0, 1)
    if collar_hs:
        col = max(collar_hs)
        if 15.0 <= col <= 250.0:
            out["collar_cm"] = round(col / 10.0, 1)
    return out, scope


def _infer_sproj_avatar_name(sproj_path: Path) -> str:
    try:
        with zipfile.ZipFile(sproj_path, "r") as zf:
            if "project.json" in zf.namelist():
                raw = zf.read("project.json").decode("utf-8", errors="ignore")
                m = re.search(r"(Female_M40|Female|Male|Avatar[^\"/\\]{0,30})\.savt", raw, re.I)
                if m:
                    return m.group(1)
    except (OSError, zipfile.BadZipFile):
        pass
    return "Style3D 人台"


def extract_dimensions_for_sproj(
    sproj_path: Path,
    garment_bundle: Optional[bytes] = None,
    avatar_bundle: Optional[bytes] = None,
) -> Dict[str, Any]:
    """Extract avatar + approximate garment measurements for a Style3D .sproj file."""
    sproj_path = Path(sproj_path)
    cache_key = (
        "sproj",
        _stat_sig(sproj_path),
        len(garment_bundle) if garment_bundle else 0,
        len(avatar_bundle) if avatar_bundle else 0,
    )
    with _CACHE_LOCK:
        hit = _DIM_CACHE.get(cache_key)
        if hit is not None:
            _DIM_CACHE.move_to_end(cache_key)
            return hit

    if garment_bundle is None or avatar_bundle is None:
        import sys

        s3d_dir = str(REPO_ROOT / "tools" / "style3d-lite-viewer")
        if s3d_dir not in sys.path:
            sys.path.insert(0, s3d_dir)
        import sproj_parser  # type: ignore

        if garment_bundle is None:
            try:
                garment_bundle = sproj_parser.parse_sproj_garment(str(sproj_path))
            except Exception:
                garment_bundle = b""
        if avatar_bundle is None:
            try:
                avatar_bundle = sproj_parser.parse_sproj_avatar(str(sproj_path))
            except Exception:
                avatar_bundle = b""

    av_v, av_f = _unpack_bundle_meshes(avatar_bundle or b"", is_avatar=True)
    g_v, g_f = _unpack_bundle_meshes(garment_bundle or b"", is_avatar=False)
    av_3d_cm, gm_3d_cm, garment_scope = measure_meshes_3d(av_v, av_f, g_v, g_f)
    gm_2d_cm: Dict[str, float] = {}
    if not gm_3d_cm and garment_bundle:
        gm_2d_cm, scope_2d = _measure_sproj_2d_patterns(garment_bundle)
        garment_scope = scope_2d

    # Check sibling structured garment specs if present
    parent = sproj_path.parent
    gm_struct_cm, gm_basis, gm_targets, gm_struct_src, basis_note = _extract_structured_garment_from_dir(parent)
    garment_cm = dict(gm_struct_cm)
    used_est = False
    est_src_cm = gm_3d_cm or gm_2d_cm
    est_tag = "3D约数" if gm_3d_cm else "2D纸样约数"
    for k, v in est_src_cm.items():
        if k not in garment_cm:
            garment_cm[k] = v
            gm_basis[k] = est_tag
            used_est = True

    if gm_struct_src and used_est:
        garment_source = "mixed"
    elif gm_struct_src:
        garment_source = gm_struct_src
    elif gm_3d_cm:
        garment_source = "mesh_3d"
    elif gm_2d_cm:
        garment_source = "sproj_2d"
    else:
        garment_source = "unavailable"

    av_name = _infer_sproj_avatar_name(sproj_path)
    payload = _build_comparison_payload(
        avatar_name=av_name,
        avatar_source="mesh_3d" if av_3d_cm else "unavailable",
        avatar_cm=av_3d_cm,
        garment_source=garment_source,
        garment_cm=garment_cm,
        garment_basis=gm_basis,
        draped_3d_cm=gm_3d_cm,
        targets_cm=gm_targets,
        garment_scope=garment_scope,
        basis_note=basis_note,
    )

    with _CACHE_LOCK:
        _DIM_CACHE[cache_key] = payload
        while len(_DIM_CACHE) > _DIM_CACHE_MAX:
            _DIM_CACHE.popitem(last=False)
    return payload
