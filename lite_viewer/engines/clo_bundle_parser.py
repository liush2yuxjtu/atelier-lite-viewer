#!/usr/bin/env python3
"""
CLO3D OBJ/MTL/Avatar -> Style3D Lite Viewer binary bundle adapter (`style3d-sproj-lite-v3`
& `style3d-avatar-lite-v1`). Pure Python 3 stdlib, zero third-party dependencies.

Converts CLO3D exported `<SPU>_garment.obj`, `<SPU>_garment.mtl`, and `avatar_mia.obj`
into the exact binary bundle format consumed natively by `tools/style3d-lite-viewer/public/viewer.js`,
enabling Textured, Clay, Pieces, Strain, Wrinkle, Air-Gap, Normals, Outlines, Wireframe,
Avatar, Wind Play, 2D Pattern <-> 3D Drape morph, Explode Pieces, and Export GLB.
"""

from __future__ import annotations

import io
import json
import math
import re
import statistics
import struct
import time
import zipfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple


class BinaryPacker:
    """Packs 4-byte aligned binary buffers with uint32 JSON header prefix."""

    def __init__(self) -> None:
        self._chunks: List[bytes] = []
        self._offset: int = 0

    def add(self, data: bytes) -> Dict[str, int]:
        pad = (4 - (self._offset % 4)) % 4
        if pad:
            self._chunks.append(b"\x00" * pad)
            self._offset += pad
        off = self._offset
        length = len(data)
        self._chunks.append(data)
        self._offset += length
        return {"offset": off, "length": length}

    def pack_with_header(self, meta: Dict[str, Any]) -> bytes:
        hdr = json.dumps(meta, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        pad = (4 - ((4 + len(hdr)) % 4)) % 4
        if pad:
            hdr += b" " * pad
        return struct.pack("<I", len(hdr)) + hdr + b"".join(self._chunks)


def _parse_mtl(mtl_path: Optional[Path]) -> Dict[str, Dict[str, Any]]:
    mats: Dict[str, Dict[str, Any]] = {}
    if not mtl_path or not mtl_path.is_file():
        return mats
    cur: Optional[Dict[str, Any]] = None
    for raw in mtl_path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.split(None, 1)
        if len(parts) < 2:
            continue
        key, val = parts[0], parts[1].strip()
        if key == "newmtl":
            cur = {
                "name": val,
                "color": [0.92, 0.92, 0.92, 1.0],
                "roughness": 0.80,
                "metalness": 0.0,
                "alpha": 1.0,
                "diffuse": None,
                "normal": None,
                "alphaMap": None,
                "normalStrength": 0.65,
                "_mtlHasRoughness": False,
                "_mtlHasMetalness": False,
            }
            mats[val] = cur
        elif cur is not None:
            if key == "Kd":
                try:
                    nums = [float(x) for x in val.split()[:3]]
                    if len(nums) == 3 and all(math.isfinite(x) for x in nums):
                        cur["color"] = [nums[0], nums[1], nums[2], cur["alpha"]]
                except ValueError:
                    pass
            elif key == "d":
                try:
                    a = float(val.split()[0])
                    if math.isfinite(a):
                        cur["alpha"] = max(0.0, min(1.0, a))
                        cur["color"][3] = cur["alpha"]
                except ValueError:
                    pass
            elif key == "Pr":
                try:
                    pr = float(val.split()[0])
                    if math.isfinite(pr):
                        cur["roughness"] = max(0.05, min(1.0, pr))
                        cur["_mtlHasRoughness"] = True
                except ValueError:
                    pass
            elif key == "Pm":
                try:
                    pm = float(val.split()[0])
                    if math.isfinite(pm):
                        cur["metalness"] = max(0.0, min(1.0, pm))
                        cur["_mtlHasMetalness"] = True
                except ValueError:
                    pass
            elif key == "map_Kd":
                tex_rel = val.strip().strip('"').strip("'").replace("\\", "/")
                # width=1, height=1 matches normalized OBJ UVs directly in viewer.js
                cur["diffuse"] = {
                    "name": tex_rel,
                    "width": 1.0,
                    "height": 1.0,
                    "angle": 0.0,
                    "offset": [0.0, 0.0],
                    "flipX": False,
                    "flipY": False,
                }
            elif key in ("map_bump", "bump", "norm"):
                tex_rel = val.strip().strip('"').strip("'").replace("\\", "/")
                cur["normal"] = {
                    "name": tex_rel,
                    "width": 1.0,
                    "height": 1.0,
                    "angle": 0.0,
                    "offset": [0.0, 0.0],
                    "flipX": False,
                    "flipY": False,
                }
            elif key in ("map_d", "map_opacity"):
                tex_rel = val.strip().strip('"').strip("'").replace("\\", "/")
                cur["alphaMap"] = {
                    "name": tex_rel,
                    "width": 1.0,
                    "height": 1.0,
                    "angle": 0.0,
                    "offset": [0.0, 0.0],
                    "flipX": False,
                    "flipY": False,
                }
    return mats


def _read_json(path: Path) -> Dict[str, Any]:
    try:
        if path.is_file():
            return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        pass
    return {}


def _display_name(value: Any, fallback: str) -> str:
    if isinstance(value, str):
        return value or fallback
    if isinstance(value, dict):
        return " / ".join(f"{key}: {_display_name(item, '—')}" for key, item in value.items()) or fallback
    if isinstance(value, list):
        return " / ".join(_display_name(item, "—") for item in value) or fallback
    return fallback if value is None else str(value)


def _rgb_channels(value: Any) -> Optional[Tuple[float, float, float]]:
    if isinstance(value, dict):
        if all(channel in value for channel in ("r", "g", "b")):
            return _rgb_channels([value[channel] for channel in ("r", "g", "b")])
        for key in dict.fromkeys(("main", "body", "shell", *value)):
            color = _rgb_channels(value.get(key))
            if color is not None:
                return color
    if isinstance(value, (list, tuple)) and len(value) >= 3:
        channels = value[:3]
        if all(type(c) in (int, float) and math.isfinite(c) and 0 <= c <= 255 for c in channels):
            return tuple(channels)
    if isinstance(value, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", value):
        return tuple(int(value[i : i + 2], 16) for i in (1, 3, 5))
    return None


Face = Tuple[int, int, int, int, int, int]


def _uv_islands(faces: List[Face]) -> List[List[Face]]:
    """Find panels in a welded export by their position/UV edges."""
    parents = list(range(len(faces)))
    seen_edges = {}

    def root(index: int) -> int:
        while parents[index] != index:
            parents[index] = parents[parents[index]]
            index = parents[index]
        return index

    for i, face in enumerate(faces):
        corners = list(zip(face[:3], face[3:]))
        for a, b in zip(corners, corners[1:] + corners[:1]):
            if a[1] < 0 or b[1] < 0 or a == b:
                continue
            previous = seen_edges.setdefault(tuple(sorted((a, b))), i)
            parents[root(previous)] = root(i)

    islands = {}
    for i, face in enumerate(faces):
        islands.setdefault(root(i), []).append(face)
    return list(islands.values())


def _find_avatar_obj(garment_dir: Path, avatar_path: Optional[Path] = None) -> Optional[Path]:
    if avatar_path is not None and avatar_path.is_file():
        return avatar_path
    mia = garment_dir / "avatar_mia.obj"
    if mia.is_file():
        return mia
    cands = sorted(garment_dir.glob("avatar*.obj"))
    if not cands:
        return None
    for cand in cands:
        if "body_only" not in cand.name.lower():
            return cand
    return cands[0]


def _normalize_fabric_key(name: str) -> str:
    base = re.sub(r"_(?:FRONT|BACK|SIDE)_\d+$", "", (name or "").strip(), flags=re.IGNORECASE)
    return re.sub(r"[^a-z0-9]+", "_", base.lower()).strip("_")


def _parse_clo_binary_map(buf: bytes, start: int) -> Optional[Dict[str, Any]]:
    """Decode CLO3D length-prefixed binary map record (e.g. `mapCreatorPP`)."""
    if start >= len(buf):
        return None
    n = buf[start]
    pos = start + 1
    if n == 0 or pos + n * 6 > len(buf):
        return None
    key_lens = list(buf[pos : pos + n])
    pos += n
    pos += n  # type tags
    val_lens = list(struct.unpack_from(f"<{n}I", buf, pos))
    pos += 4 * n
    out: Dict[str, Any] = {}
    for kl, vl in zip(key_lens, val_lens):
        if kl == 0 or kl > 96 or vl > 4096 or pos + kl + vl > len(buf):
            return None
        key = buf[pos : pos + kl].decode("ascii", errors="replace")
        pos += kl
        raw = buf[pos : pos + vl]
        pos += vl
        if vl == 4 and key.startswith("f"):
            val = struct.unpack("<f", raw)[0]
            if math.isfinite(val):
                out[key] = val
        elif vl == 4 and (key.startswith("i") or key.startswith("en") or key.startswith("ui")):
            out[key] = struct.unpack("<i", raw)[0]
        elif vl == 1 and key.startswith("b"):
            out[key] = bool(raw[0])
        elif key.startswith("qs"):
            out[key] = raw.decode("utf-8", errors="replace")
    return out


def _find_zprj_file(garment_dir: Path, spu: str) -> Optional[Path]:
    for cand in (garment_dir / f"{spu}_final.zprj", garment_dir / f"{spu}.zprj"):
        if cand.is_file():
            return cand
    cands = sorted(garment_dir.glob("*.zprj"))
    return cands[0] if cands else None


def _extract_zprj_physics(garment_dir: Path, spu: str) -> Dict[str, Any]:
    """Extract CLO3D native fabric physics (`fSuK`/`fSvK`/`fHK`/`fDensity`/`fThickness`),
    per-fabric UV physical tile size (`v2PhysicalSize`), and `fitmapsettings.json` from `.zprj`.
    Pure stdlib `zipfile` + `struct` (~15-30 ms).
    """
    result: Dict[str, Any] = {
        "hasZprj": False,
        "zprjFile": None,
        "fitMapSettings": None,
        "byBaseName": {},
        "fabricsList": [],
        "roughnessByMaterial": {},
        "pieceShrinkages": [],
    }
    zprj_path = _find_zprj_file(garment_dir, spu)
    if zprj_path is None:
        return result

    try:
        with zipfile.ZipFile(zprj_path, "r") as zf:
            result["hasZprj"] = True
            result["zprjFile"] = zprj_path.name
            names = zf.namelist()
            if "fitmapsettings.json" in names:
                try:
                    raw_fm = json.loads(zf.read("fitmapsettings.json").decode("utf-8", errors="replace"))
                    if isinstance(raw_fm, dict):
                        result["fitMapSettings"] = raw_fm
                except Exception:
                    pass

            zpac_names = [n for n in names if n.lower().endswith(".zpac")]
            if not zpac_names:
                return result
            with zipfile.ZipFile(io.BytesIO(zf.read(zpac_names[0])), "r") as zpac:
                pac_names = [n for n in zpac.namelist() if n.lower().endswith(".pac")]
                if not pac_names:
                    return result
                pac = zpac.read(pac_names[0])
    except Exception:
        return result

    # qsNameUTF8 repeats the name inside the same material record.
    mat_pat = re.compile(rb"qsName((?!UTF8)[A-Za-z0-9_.\- ]{1,80}?_(?:FRONT|BACK|SIDE)_\d+)")
    v2_pat = re.compile(rb"v2PhysicalSize")
    preset_pat = re.compile(rb"qsPhysicalPropertyNameUTF8([^\x00-\x1f]{1,72})$")
    gloss_pat = re.compile(rb"fGlossiness(.{4})fShininess", re.DOTALL)

    # Pre-index all fabric material headers, their nearest v2PhysicalSize (w_mm, h_mm), and PBR surface scalars
    mat_entries: List[Tuple[int, str, Optional[Tuple[float, float]], Dict[str, float]]] = []
    for m in mat_pat.finditer(pac):
        raw_name = m.group(1).decode("utf-8", errors="replace").strip()
        if not raw_name or "qsTrimType" in raw_name:
            continue
        uv_mm: Optional[Tuple[float, float]] = None
        sm = v2_pat.search(pac, m.end(), min(len(pac), m.end() + 8000))
        if sm and sm.end() + 8 <= len(pac):
            w_mm, h_mm = struct.unpack_from("<ff", pac, sm.end())
            if math.isfinite(w_mm) and math.isfinite(h_mm) and 5.0 <= w_mm <= 5000.0 and 5.0 <= h_mm <= 5000.0:
                uv_mm = (round(w_mm, 4), round(h_mm, 4))
        pbr_surf: Dict[str, float] = {}
        pwin_lo = max(0, m.start() - 600)
        pwin_hi = min(len(pac), m.end() + 2600)
        next_material = mat_pat.search(pac, m.end(), pwin_hi)
        if next_material:
            pwin_hi = next_material.start()
        pwin = pac[pwin_lo:pwin_hi]
        # CLO stores the inverse of its reflection roughness slider as fGlossiness.
        gloss = gloss_pat.search(pac, m.end(), pwin_hi)
        if gloss:
            glossiness = struct.unpack("<f", gloss.group(1))[0]
            if 0.0 <= glossiness <= 1.0:
                pbr_surf["roughness"] = round(1.0 - glossiness, 4)
        ri_pos = pwin.find(b"fReflectionIntensity")
        if ri_pos >= 0 and ri_pos + 24 <= len(pwin):
            ri_val = struct.unpack_from("<f", pwin, ri_pos + 20)[0]
            if math.isfinite(ri_val) and 0.0 <= ri_val <= 1.0:
                pbr_surf["reflectionIntensity"] = round(float(ri_val), 4)
        mt_pos = pwin.find(b"fMetalness")
        if mt_pos >= 0 and mt_pos + 14 <= len(pwin):
            mt_val = struct.unpack_from("<f", pwin, mt_pos + 10)[0]
            if math.isfinite(mt_val) and 0.0 <= mt_val <= 1.0:
                pbr_surf["metalness"] = round(float(mt_val), 3)
        ni_pos = pwin.find(b"iNormalIntensityInPercentage")
        if ni_pos >= 0 and ni_pos + 32 <= len(pwin):
            ni_val = struct.unpack_from("<i", pwin, ni_pos + 28)[0]
            if 0 <= ni_val <= 200:
                pbr_surf["normalIntensityPct"] = float(ni_val)
                pbr_surf["normalStrength"] = round(max(0.20, min(1.60, float(ni_val) / 20.0)), 3)
        if "roughness" in pbr_surf:
            result["roughnessByMaterial"].setdefault(raw_name, pbr_surf["roughness"])
        mat_entries.append((m.start(), raw_name, uv_mm, pbr_surf))

    for pp_m in re.finditer(rb"mapCreatorPP", pac):
        pp_off = pp_m.start()
        pre = pac[max(0, pp_off - 160) : pp_off]
        if b"qsPhysicalPropertyNameFusible" in pre or b"qsPhysicalPropertyNameUTF8Fusible" in pre:
            continue
        pp_map = _parse_clo_binary_map(pac, pp_m.end())
        if not pp_map:
            continue
        pm = preset_pat.search(pre)
        preset = pm.group(1).decode("utf-8", errors="replace").strip() if pm else ""

        # Associate with the closest preceding fabric material block (within 65 KB)
        matched_mat_name = ""
        matched_uv_mm: Optional[Tuple[float, float]] = None
        matched_pbr: Dict[str, float] = {}
        for m_off, m_name, m_uv, m_pbr in reversed(mat_entries):
            if m_off < pp_off:
                if pp_off - m_off <= 65000:
                    matched_mat_name = m_name
                    matched_uv_mm = m_uv
                    matched_pbr = m_pbr
                break

        density_g_mm2 = float(pp_map.get("fDensity") or 0.0)
        weight_gsm = round(density_g_mm2 * 1e6, 1) if 1e-6 < density_g_mm2 < 0.05 else 0.0
        thickness_mm = round(float(pp_map.get("fThickness") or 0.5), 3)
        if not (0.05 <= thickness_mm <= 10.0):
            thickness_mm = 0.5
        su_k = float(pp_map.get("fSuK") or 0.0)
        sv_k = float(pp_map.get("fSvK") or 0.0)
        h_k = float(pp_map.get("fHK") or pp_map.get("fLeftShearK") or 0.0)
        bu_k = float(pp_map.get("fBuK") or 0.0)
        bv_k = float(pp_map.get("fBvK") or 0.0)
        bh_k = float(pp_map.get("fBhK") or 0.0)
        friction = float(pp_map.get("fFriction") or 0.03)
        exp_su = float(pp_map.get("fexpSuK") or 0.0)
        exp_sv = float(pp_map.get("fexpSvK") or 0.0)

        # Ignore degenerate dummy entries with absurd stiffness (>1e8) or zero
        if not (100.0 <= su_k <= 5e7) and not (100.0 <= sv_k <= 5e7):
            continue

        fab_phys = {
            "preset": preset or _normalize_fabric_key(matched_mat_name) or "CLO3D Fabric",
            "materialName": matched_mat_name,
            "weightGsm": weight_gsm or 200.0,
            "thicknessMm": thickness_mm,
            "stretchWeft": round(su_k, 2),
            "stretchWarp": round(sv_k, 2),
            "shearing": round(h_k, 2),
            "bendingWeft": round(bu_k, 2),
            "bendingWarp": round(bv_k, 2),
            "bendingBias": round(bh_k, 2),
            "frictionStatic": round(friction, 4),
            "frictionDynamic": round(friction, 4),
            "expWeft": round(exp_su, 3),
            "expWarp": round(exp_sv, 3),
            "uvPhysicalSizeMm": list(matched_uv_mm) if matched_uv_mm else None,
            "pbrSurface": dict(matched_pbr) if matched_pbr else None,
            "source": "zprj_native",
        }
        result["fabricsList"].append(fab_phys)
        if matched_mat_name:
            norm_k = _normalize_fabric_key(matched_mat_name)
            if norm_k and norm_k not in result["byBaseName"]:
                result["byBaseName"][norm_k] = fab_phys

    # Also parse flat CLO3D Default-Fabric physical property blocks (`enActivatePPType`)
    # used by CLO3D Modular Library garments & default fabrics when `mapCreatorPP` is absent.
    def _read_f32_after(buf: bytes, tag: bytes) -> Optional[float]:
        tm = re.search(tag, buf)
        if tm and tm.end() + 4 <= len(buf):
            val = struct.unpack_from("<f", buf, tm.end())[0]
            if math.isfinite(val):
                return float(val)
        return None

    for act_m in re.finditer(rb"enActivatePPType", pac):
        act_off = act_m.start()
        pre = pac[max(0, act_off - 160) : act_off]
        if b"Fusible" in pre:
            continue
        post = pac[act_off : min(len(pac), act_off + 700)]
        su_k = _read_f32_after(post, rb"fSuK") or 0.0
        sv_k = _read_f32_after(post, rb"fSvK") or 0.0
        if not (100.0 <= su_k <= 5e7) and not (100.0 <= sv_k <= 5e7):
            continue
        h_k = _read_f32_after(post, rb"fHK") or _read_f32_after(post, rb"fLeftShearK") or 5000.0
        bu_k = _read_f32_after(post, rb"fBuK") or 0.0
        bv_k = _read_f32_after(post, rb"fBvK") or 0.0
        bh_k = _read_f32_after(post, rb"fBhK") or 0.0
        thk_v = _read_f32_after(post, rb"fThickness")
        thickness_mm = round(thk_v, 3) if thk_v is not None and 0.05 <= thk_v <= 10.0 else 0.5
        den_v = _read_f32_after(post, rb"fDensity") or 0.0
        weight_gsm = round(den_v * 1e6, 1) if 1e-6 < den_v < 0.05 else 300.0
        fric_v = _read_f32_after(post, rb"fFriction")
        friction = round(fric_v, 4) if fric_v is not None and 0.0 <= fric_v <= 2.0 else 0.03
        exp_su = _read_f32_after(post, rb"fexpSuK") or 0.0
        exp_sv = _read_f32_after(post, rb"fexpSvK") or 0.0
        pm = preset_pat.search(pre)
        preset = pm.group(1).decode("utf-8", errors="replace").strip() if pm else "CLO3D Default"

        matched_mat_name = ""
        matched_uv_mm = None
        matched_pbr: Dict[str, float] = {}
        for m_off, m_name, m_uv, m_pbr in reversed(mat_entries):
            if m_off < act_off:
                if act_off - m_off <= 85000:
                    matched_mat_name = m_name
                    matched_uv_mm = m_uv
                    matched_pbr = m_pbr
                break

        norm_k = _normalize_fabric_key(matched_mat_name) if matched_mat_name else ""
        if norm_k and norm_k in result["byBaseName"]:
            continue
        if not matched_mat_name and result["fabricsList"]:
            continue

        fab_phys = {
            "preset": preset or norm_k or "CLO3D Default",
            "materialName": matched_mat_name,
            "weightGsm": weight_gsm,
            "thicknessMm": thickness_mm,
            "stretchWeft": round(su_k, 2),
            "stretchWarp": round(sv_k, 2),
            "shearing": round(h_k, 2),
            "bendingWeft": round(bu_k, 2),
            "bendingWarp": round(bv_k, 2),
            "bendingBias": round(bh_k, 2),
            "frictionStatic": friction,
            "frictionDynamic": friction,
            "expWeft": round(exp_su, 3),
            "expWarp": round(exp_sv, 3),
            "uvPhysicalSizeMm": list(matched_uv_mm) if matched_uv_mm else None,
            "pbrSurface": dict(matched_pbr) if matched_pbr else None,
            "source": "zprj_native",
        }
        result["fabricsList"].append(fab_phys)
        if norm_k and norm_k not in result["byBaseName"]:
            result["byBaseName"][norm_k] = fab_phys

    # Extract per-pattern weft/warp shrinkage ratios (`fLu`, `fLv`) in pattern order.
    piece_shrinks: List[Tuple[float, float]] = []
    for sh_m in re.finditer(rb"fLu(.{4})fLv(.{4})", pac, re.S):
        lu = struct.unpack("<f", sh_m.group(1))[0]
        lv = struct.unpack("<f", sh_m.group(2))[0]
        if math.isfinite(lu) and math.isfinite(lv) and 0.40 <= lu <= 1.60 and 0.40 <= lv <= 1.60:
            piece_shrinks.append((round(float(lu), 4), round(float(lv), 4)))
    result["pieceShrinkages"] = piece_shrinks

    return result


def _fallback_fabric_physics(label: str) -> Dict[str, Any]:
    """Conservative heuristic fabric physics when `.zprj` is unavailable."""
    lo = (label or "").lower()
    if any(k in lo for k in ("denim", "canvas", "twill", "chino", "gabardine", "linen")):
        return {
            "preset": label or "Woven Denim (Fallback)",
            "weightGsm": 260.0,
            "thicknessMm": 0.55,
            "stretchWeft": 62000.0,
            "stretchWarp": 150000.0,
            "shearing": 14000.0,
            "bendingWeft": 2000.0,
            "bendingWarp": 14000.0,
            "bendingBias": 9000.0,
            "frictionStatic": 0.03,
            "frictionDynamic": 0.03,
            "expWeft": 0.0,
            "expWarp": 0.0,
            "uvPhysicalSizeMm": None,
            "source": "heuristic_fallback",
        }
    if any(k in lo for k in ("lace", "mesh", "tulle", "chiffon", "organza")):
        return {
            "preset": label or "Lace / Sheer (Fallback)",
            "weightGsm": 130.0,
            "thicknessMm": 0.45,
            "stretchWeft": 8000.0,
            "stretchWarp": 15000.0,
            "shearing": 6000.0,
            "bendingWeft": 400.0,
            "bendingWarp": 1200.0,
            "bendingBias": 600.0,
            "frictionStatic": 0.03,
            "frictionDynamic": 0.03,
            "expWeft": 0.0,
            "expWarp": 0.0,
            "uvPhysicalSizeMm": None,
            "source": "heuristic_fallback",
        }
    if any(k in lo for k in ("woven", "poplin", "cotton_woven", "shirting", "satin", "silk", "wool", "suiting")):
        return {
            "preset": label or "Woven Fabric (Fallback)",
            "weightGsm": 175.0,
            "thicknessMm": 0.45,
            "stretchWeft": 45000.0,
            "stretchWarp": 90000.0,
            "shearing": 12000.0,
            "bendingWeft": 900.0,
            "bendingWarp": 3500.0,
            "bendingBias": 1800.0,
            "frictionStatic": 0.03,
            "frictionDynamic": 0.03,
            "expWeft": 0.0,
            "expWarp": 0.0,
            "uvPhysicalSizeMm": None,
            "source": "heuristic_fallback",
        }
    return {
        "preset": label or "Knit Jersey (Fallback)",
        "weightGsm": 195.0,
        "thicknessMm": 0.50,
        "stretchWeft": 19500.0,
        "stretchWarp": 22000.0,
        "shearing": 8500.0,
        "bendingWeft": 120.0,
        "bendingWarp": 1500.0,
        "bendingBias": 600.0,
        "frictionStatic": 0.03,
        "frictionDynamic": 0.03,
        "expWeft": 0.0,
        "expWarp": 0.0,
        "uvPhysicalSizeMm": None,
        "source": "heuristic_fallback",
    }


def _match_zprj_fabric(mtl_name: str, zprj_info: Dict[str, Any], is_trim: bool) -> Optional[Dict[str, Any]]:
    if is_trim or not zprj_info.get("fabricsList"):
        return None
    norm = _normalize_fabric_key(mtl_name)
    by_name = zprj_info.get("byBaseName") or {}
    if norm and norm in by_name:
        return by_name[norm]
    for k, val in by_name.items():
        if norm and (norm in k or k in norm):
            return val
    return zprj_info["fabricsList"][0]


_REPO_ROOT = Path(__file__).resolve().parents[2]
_TRUSTED_ASSET_ROOTS = (
    (_REPO_ROOT / "artifacts").resolve(),
    (_REPO_ROOT / "datasets").resolve(),
    Path("/Users/liushiyu/Documents/测试用例").resolve(),
)


def _is_safe_asset_path(resolved: Path, gdir_root: Path) -> bool:
    return resolved.is_relative_to(gdir_root) or any(resolved.is_relative_to(root) for root in _TRUSTED_ASSET_ROOTS)


def _find_materials_pbr_json(garment_dir: Path, spu: str) -> Optional[Path]:
    """Locate a safe `materials_pbr.json` sidecar inside `garment_dir` (no untrusted symlink escape)."""
    try:
        gdir_root = garment_dir.resolve()
    except OSError:
        return None
    for cand_name in (f"{spu}_materials_pbr.json", "materials_pbr.json", f"{spu}.materials_pbr.json"):
        cand = garment_dir / cand_name
        try:
            resolved = cand.resolve()
            if resolved.is_file() and _is_safe_asset_path(resolved, gdir_root):
                return resolved
        except OSError:
            continue
    return None


def _load_materials_pbr(pbr_path: Optional[Path]) -> Dict[str, Dict[str, Any]]:
    """Load `materials_pbr.json` in list (`{"fabrics":[...]}` / `[...]`) or dict (`{"FABRIC 1":{...}}`) format."""
    if not pbr_path or not pbr_path.is_file():
        return {}
    try:
        raw = json.loads(pbr_path.read_text(encoding="utf-8"))
    except Exception:
        return {}

    out: Dict[str, Dict[str, Any]] = {}

    def _register_entry(name_candidates: List[Any], rec: Dict[str, Any]) -> None:
        if not isinstance(rec, dict):
            return
        for cand in name_candidates:
            if not isinstance(cand, str) or not cand.strip():
                continue
            nk = _normalize_fabric_key(cand)
            if nk and nk not in out:
                out[nk] = rec

    def _ingest_list(items: List[Any]) -> None:
        for idx, item in enumerate(items, 1):
            if not isinstance(item, dict):
                continue
            cands = [
                item.get(k)
                for k in (
                    "name",
                    "fabric_name",
                    "fabricName",
                    "material_name",
                    "materialName",
                    "mtl_name",
                    "mtlName",
                    "key",
                    "id",
                )
                if isinstance(item.get(k), str) and str(item.get(k)).strip()
            ]
            if not cands:
                cands = [f"fabric_{idx}"]
            _register_entry(cands, item)

    if isinstance(raw, list):
        _ingest_list(raw)
        return out

    if isinstance(raw, dict):
        container = None
        for ck in ("fabrics", "materials"):
            if ck in raw and isinstance(raw[ck], (list, dict)):
                container = raw[ck]
                break
        if isinstance(container, list):
            _ingest_list(container)
            return out
        mapping = container if isinstance(container, dict) else raw
        for k, v in mapping.items():
            if not isinstance(v, dict):
                continue
            cands = [str(k)] + [
                v.get(nk)
                for nk in ("name", "fabric_name", "fabricName", "material_name", "materialName", "mtl_name", "mtlName")
                if isinstance(v.get(nk), str) and str(v.get(nk)).strip()
            ]
            _register_entry(cands, v)
    return out


def _match_materials_pbr(
    mtl_name: str,
    display_fab_name: str,
    pbr_map: Dict[str, Dict[str, Any]],
    is_trim: bool,
) -> Optional[Dict[str, Any]]:
    if not pbr_map:
        return None
    stem = re.sub(r"_\d+$", "", (mtl_name or "").strip())
    candidates: List[str] = []
    for raw_name in (mtl_name, stem, display_fab_name):
        nk = _normalize_fabric_key(raw_name)
        if nk and nk not in candidates:
            candidates.append(nk)
    for cand in candidates:
        if cand in pbr_map:
            return pbr_map[cand]
    for cand in candidates:
        if cand == "default":
            continue
        for k, val in pbr_map.items():
            if cand in k or k in cand:
                return val
    if not is_trim and (mtl_name == "default" or not candidates) and len(pbr_map) == 1:
        return next(iter(pbr_map.values()))
    return None


def _resolve_safe_pbr_texture(garment_dir: Path, raw_tex: Any) -> Tuple[Optional[str], Optional[str], Dict[str, Any]]:
    """Resolve a texture path from `materials_pbr.json` strictly inside `garment_dir` without `..` or escapes."""
    uv_meta: Dict[str, Any] = {}
    if isinstance(raw_tex, dict):
        raw_path = raw_tex.get("name") or raw_tex.get("path") or raw_tex.get("file") or ""
        uv_meta = raw_tex
    elif isinstance(raw_tex, str):
        raw_path = raw_tex
    else:
        return None, None, uv_meta

    s = str(raw_path).strip().strip('"').strip("'")
    if not s or "\x00" in s:
        return None, None, uv_meta
    if s.startswith("/") or s.startswith("\\") or re.match(r"^[A-Za-z]:", s):
        return None, None, uv_meta
    norm_rel = s.replace("\\", "/")
    parts = norm_rel.split("/")
    if any(part in ("", ".", "..") for part in parts):
        return None, None, uv_meta

    try:
        gdir_root = garment_dir.resolve()
        cand_path = (garment_dir / norm_rel).resolve()
        if not _is_safe_asset_path(cand_path, gdir_root):
            return None, None, uv_meta
        if cand_path.is_file():
            return norm_rel, None, uv_meta
        return None, norm_rel, uv_meta
    except OSError:
        return None, None, uv_meta


def _build_pbr_tex_descriptor(safe_rel: str, uv_meta: Dict[str, Any]) -> Dict[str, Any]:
    def _pos_float(val: Any, default: float) -> float:
        if isinstance(val, (int, float)) and not isinstance(val, bool) and math.isfinite(float(val)) and float(val) > 0:
            return float(val)
        return default

    def _any_float(val: Any, default: float) -> float:
        if isinstance(val, (int, float)) and not isinstance(val, bool) and math.isfinite(float(val)):
            return float(val)
        return default

    raw_off = uv_meta.get("offset")
    offset = (
        [_any_float(raw_off[0], 0.0), _any_float(raw_off[1], 0.0)]
        if isinstance(raw_off, (list, tuple)) and len(raw_off) >= 2
        else [0.0, 0.0]
    )
    return {
        "name": safe_rel,
        "width": _pos_float(uv_meta.get("width"), 1.0),
        "height": _pos_float(uv_meta.get("height"), 1.0),
        "angle": _any_float(uv_meta.get("angle"), 0.0),
        "offset": offset,
        "flipX": bool(uv_meta.get("flipX", False)),
        "flipY": bool(uv_meta.get("flipY", False)),
    }


def _coerce_pbr_float(val: Any, lo: float, hi: float) -> Optional[float]:
    if isinstance(val, bool) or val is None:
        return None
    try:
        fv = float(val)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(fv):
        return None
    return round(max(lo, min(hi, fv)), 4)


def _parse_pbr_rgba(raw_val: Any) -> Optional[Tuple[float, float, float, Optional[float]]]:
    """Parse PBR base color from [r,g,b] / [r,g,b,a] (0..1 or 0..255), {r,g,b[,a]}, or #RRGGBB."""
    if isinstance(raw_val, str):
        s = raw_val.strip()
        if re.fullmatch(r"#[0-9a-fA-F]{6}", s):
            r = int(s[1:3], 16) / 255.0
            g = int(s[3:5], 16) / 255.0
            b = int(s[5:7], 16) / 255.0
            return (round(r, 4), round(g, 4), round(b, 4), None)
        return None
    if isinstance(raw_val, dict):
        if all(k in raw_val for k in ("r", "g", "b")):
            seq = [raw_val["r"], raw_val["g"], raw_val["b"]]
            if "a" in raw_val and raw_val["a"] is not None:
                seq.append(raw_val["a"])
            raw_val = seq
        else:
            return None
    if isinstance(raw_val, (list, tuple)) and len(raw_val) >= 3:
        vals: List[float] = []
        for ch in raw_val[:4]:
            if isinstance(ch, bool) or ch is None:
                return None
            try:
                fv = float(ch)
            except (TypeError, ValueError):
                return None
            if not math.isfinite(fv) or fv < 0.0 or fv > 255.0:
                return None
            vals.append(fv)
        rgb_scale = 255.0 if max(vals[:3]) > 1.001 else 1.0
        r = round(max(0.0, min(1.0, vals[0] / rgb_scale)), 4)
        g = round(max(0.0, min(1.0, vals[1] / rgb_scale)), 4)
        b = round(max(0.0, min(1.0, vals[2] / rgb_scale)), 4)
        a: Optional[float] = None
        if len(vals) >= 4:
            a_scale = 255.0 if vals[3] > 1.001 else 1.0
            a = round(max(0.0, min(1.0, vals[3] / a_scale)), 4)
        return (r, g, b, a)
    return None


def _merge_materials_pbr_into_fabric(
    fab_entry: Dict[str, Any],
    pbr_rec: Dict[str, Any],
    garment_dir: Path,
) -> None:
    """Merge safe texture filenames & scalar PBR values from `materials_pbr.json` without touching mechanical physics."""
    tex_sources = [pbr_rec]
    for subk in ("textures", "maps"):
        if isinstance(pbr_rec.get(subk), dict):
            tex_sources.append(pbr_rec[subk])

    scalar_sources = [pbr_rec]
    for subk in ("scalars", "pbr", "properties"):
        if isinstance(pbr_rec.get(subk), dict):
            scalar_sources.append(pbr_rec[subk])

    def _pick(sources: List[Dict[str, Any]], keys: Tuple[str, ...]) -> Any:
        for src in sources:
            for k in keys:
                if k in src and src[k] is not None:
                    return src[k]
        return None

    missing_tex: List[str] = list(fab_entry.get("missingTextures") or [])

    tex_slots = (
        ("diffuseMap", ("diffuseMap", "diffuse_map", "baseMap", "base_map", "diffuse", "albedoMap", "albedo_map"), "diffuse"),
        ("normalMap", ("normalMap", "normal_map", "normal", "bumpMap", "bump_map"), "normal"),
        ("roughnessMap", ("roughnessMap", "roughness_map"), None),
        ("metalnessMap", ("metalnessMap", "metalness_map", "metallicMap", "metallic_map"), None),
        ("opacityMap", ("opacityMap", "opacity_map", "alphaMap", "alpha_map"), "alphaMap"),
        ("displacementMap", ("displacementMap", "displacement_map", "heightMap", "height_map"), None),
    )
    for slot_key, aliases, studio_alias in tex_slots:
        raw_val = _pick(tex_sources, aliases)
        if raw_val is None:
            continue
        safe_rel, missing_rel, uv_meta = _resolve_safe_pbr_texture(garment_dir, raw_val)
        if safe_rel is not None:
            desc = _build_pbr_tex_descriptor(safe_rel, uv_meta)
            fab_entry[slot_key] = desc
            if studio_alias:
                fab_entry[studio_alias] = dict(desc)
        elif missing_rel is not None and missing_rel not in missing_tex:
            missing_tex.append(missing_rel)

    if missing_tex:
        fab_entry["missingTextures"] = missing_tex

    rough = _coerce_pbr_float(_pick(scalar_sources, ("roughness", "reflectionRoughness", "reflection_roughness")), 0.0, 1.0)
    if rough is not None:
        fab_entry["roughness"] = rough

    metal = _coerce_pbr_float(_pick(scalar_sources, ("metalness", "metallic")), 0.0, 1.0)
    if metal is not None:
        fab_entry["metalness"] = metal

    explicit_op: Optional[float] = None
    raw_op = _pick(scalar_sources, ("opacity", "alpha", "opacityIntensity", "opacity_intensity"))
    if raw_op is not None and not isinstance(raw_op, bool):
        try:
            op_f = float(raw_op)
            if math.isfinite(op_f):
                if 1.0 < op_f <= 100.0:
                    op_f = op_f / 100.0
                explicit_op = round(max(0.0, min(1.0, op_f)), 4)
                fab_entry["opacity"] = explicit_op
                fab_entry["alpha"] = explicit_op
                if isinstance(fab_entry.get("color"), list) and len(fab_entry["color"]) >= 4:
                    fab_entry["color"] = list(fab_entry["color"][:3]) + [explicit_op]
        except (TypeError, ValueError):
            pass

    norm_s = _coerce_pbr_float(
        _pick(scalar_sources, ("normalStrength", "normal_strength", "normalMapIntensity", "normal_map_intensity")),
        0.0,
        5.0,
    )
    if norm_s is not None:
        fab_entry["normalStrength"] = norm_s

    sheen = _coerce_pbr_float(_pick(scalar_sources, ("sheen", "sheenWeight", "sheen_weight")), 0.0, 1.0)
    if sheen is not None:
        fab_entry["sheen"] = sheen

    sheen_r = _coerce_pbr_float(_pick(scalar_sources, ("sheenRoughness", "sheen_roughness")), 0.0, 1.0)
    if sheen_r is not None:
        fab_entry["sheenRoughness"] = sheen_r

    aniso = _coerce_pbr_float(_pick(scalar_sources, ("anisotropy",)), 0.0, 1.0)
    if aniso is not None:
        fab_entry["anisotropy"] = aniso

    ior = _coerce_pbr_float(_pick(scalar_sources, ("ior",)), 1.0, 3.0)
    if ior is not None:
        fab_entry["ior"] = ior

    raw_hex = _pick(scalar_sources, ("baseColorHex", "base_color_hex", "colorHex", "color_hex"))
    parsed_hex: Optional[str] = None
    if isinstance(raw_hex, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", raw_hex.strip()):
        parsed_hex = raw_hex.strip().lower()

    raw_color = _pick(scalar_sources, ("color", "baseColor", "base_color", "albedo"))
    parsed_rgba = _parse_pbr_rgba(raw_color) if raw_color is not None else None
    if parsed_rgba is not None:
        r, g, b, col_a = parsed_rgba
        if explicit_op is not None:
            alpha_val = explicit_op
        elif col_a is not None:
            alpha_val = col_a
            fab_entry["opacity"] = col_a
            fab_entry["alpha"] = col_a
        else:
            alpha_val = float(fab_entry.get("alpha", 1.0))
        fab_entry["color"] = [r, g, b, alpha_val]
        fab_entry["baseColorHex"] = parsed_hex or (
            f"#{int(round(r * 255.0)):02x}{int(round(g * 255.0)):02x}{int(round(b * 255.0)):02x}"
        )
    elif parsed_hex is not None:
        fab_entry["baseColorHex"] = parsed_hex
        rgb = _rgb_channels(parsed_hex)
        if rgb is not None:
            alpha_val = float(fab_entry.get("alpha", 1.0))
            fab_entry["color"] = [round(rgb[0] / 255.0, 4), round(rgb[1] / 255.0, 4), round(rgb[2] / 255.0, 4), alpha_val]

    fab_entry["pbrSource"] = "materials_pbr.json"


def parse_clo_garment_bundle(
    garment_dir: Path,
    spu: str,
    include_topstitch: bool = False,
    avatar_path: Optional[Path] = None,
) -> bytes:
    """Convert CLO3D `<SPU>_garment.obj` + `.mtl` into `style3d-sproj-lite-v3` binary bundle."""
    t0 = time.perf_counter()

    # Locate garment OBJ / MTL
    obj_path = garment_dir / f"{spu}_garment.obj"
    if not obj_path.is_file():
        cands = sorted(p for p in garment_dir.glob("*.obj") if not p.name.startswith("avatar"))
        if not cands:
            raise FileNotFoundError(f"No garment OBJ found in {garment_dir}")
        obj_path = cands[0]

    mtl_path = garment_dir / f"{spu}_garment.mtl"
    if not mtl_path.is_file():
        mcands = sorted(p for p in garment_dir.glob("*.mtl") if not p.name.startswith("avatar"))
        mtl_path = mcands[0] if mcands else None

    mtl_defs = _parse_mtl(mtl_path)
    report = _read_json(garment_dir / "verification_report.json")
    spec = _read_json(garment_dir / "design_spec.json")
    clo_scene = report.get("clo_scene") or {}
    sim_report = report.get("simulation") or {}

    # Parse OBJ vertices, UVs, and per-group faces
    all_v: List[Tuple[float, float, float]] = []
    all_vt: List[Tuple[float, float]] = []
    groups_faces: Dict[Tuple[int, str], List[Face]] = {}
    group_names = {0: "Garment"}
    group_idx = 0
    cur_mtl = "default"
    skip_group = False
    has_explicit_groups = False
    welded_export = False

    with obj_path.open("r", encoding="utf-8", errors="replace") as fh:
        for raw in fh:
            line = raw.partition("#")[0].strip()
            if not line:
                welded_export |= raw.startswith("# CLO3D welded fabric surface")
                continue
            if line.startswith("v "):
                p = line.split()
                all_v.append((float(p[1]), float(p[2]), float(p[3])))
            elif line.startswith("vt "):
                p = line.split()
                all_vt.append((float(p[1]), float(p[2])))
            elif line.startswith("g ") or line.startswith("o "):
                has_explicit_groups = True
                gname = line[2:].strip() or "Garment"
                group_idx += 1
                group_names[group_idx] = gname
                skip_group = not include_topstitch and gname.lower().startswith("topstitch")
            elif line.startswith("usemtl "):
                cur_mtl = line[7:].strip()
                if not has_explicit_groups:
                    # CLO single-object export writes one material section per panel or trim.
                    group_idx += 1
                    group_names[group_idx] = f"Piece_{group_idx:02d}"
            elif line.startswith("f "):
                if skip_group:
                    continue
                toks = line.split()[1:]
                if len(toks) < 3:
                    continue
                idxs: List[Tuple[int, int]] = []
                for tok in toks:
                    sp = tok.split("/")
                    position = int(sp[0])
                    vi = position - 1 if position > 0 else len(all_v) + position
                    if position == 0 or not 0 <= vi < len(all_v):
                        raise ValueError(f"Invalid position index in {obj_path.name}")
                    uv = int(sp[1]) if len(sp) > 1 and sp[1] else 0
                    vti = (uv - 1 if uv > 0 else len(all_vt) + uv) if uv else -1
                    idxs.append((vi, vti))
                v0, vt0 = idxs[0]
                glist = groups_faces.setdefault((group_idx, cur_mtl), [])
                for k in range(1, len(idxs) - 1):
                    v1, vt1 = idxs[k]
                    v2, vt2 = idxs[k + 1]
                    glist.append((v0, v1, v2, vt0, vt1, vt2))

    if not groups_faces:
        raise RuntimeError(f"Garment OBJ {obj_path.name} has zero cloth triangles")

    pattern_names = {
        name.casefold()
        for name in (clo_scene.get("pattern_names") or clo_scene.get("pattern_piece_names") or [])
        if isinstance(name, str)
    }
    generated_material = re.compile(r"(?:Material\d+|PT_FABRIC_FRONT_\d+)", re.IGNORECASE)
    hardware_name = re.compile(r"(?:topstitch|zipper|buttonhole|button)_", re.IGNORECASE)
    named_fabric = any(mtl != "default" and not generated_material.fullmatch(mtl) for _, mtl in groups_faces)
    sections = []
    pattern_source = "obj_group" if has_explicit_groups else "obj_material_section"
    for (group_id, mtl), faces in groups_faces.items():
        name = group_names[group_id]
        is_trim = name.casefold() not in pattern_names and (
            hardware_name.match(name) or (named_fabric and generated_material.fullmatch(mtl))
        )
        if welded_export and len(groups_faces) == 1 and all_vt:
            pattern_source = "obj_uv_island"
            for i, island in enumerate(_uv_islands(faces), 1):
                sections.append((i, f"{name} · {i}", mtl, island, False))
        else:
            sections.append((group_id, name, mtl, faces, bool(is_trim)))

    pattern_count = len({group_id for group_id, _, _, _, is_trim in sections if not is_trim})
    mesh_report = _read_json(garment_dir / "mesh_verification.json")
    expected_counts = {
        source: count
        for source, count in (
            ("clo_scene", clo_scene.get("pattern_count")),
            ("simulation", sim_report.get("pattern_count")),
            ("verification_report.mesh_verification", (report.get("mesh_verification") or {}).get("pattern_count")),
            ("mesh_verification", mesh_report.get("pattern_count")),
        )
        if type(count) is int and count > 0
    }
    audit_status = "unverified"
    if expected_counts:
        audit_status = "match" if set(expected_counts.values()) == {pattern_count} else "mismatch"

    # Detect units: CLO3D exports in mm (~400-1800), if in meters (< 10), convert to mm
    xs = [p[0] for p in all_v]
    ys = [p[1] for p in all_v]
    zs = [p[2] for p in all_v]
    max_span = max(max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs)) if all_v else 1000.0
    pos_to_mm = 1000.0 if max_span < 20.0 else 1.0

    packer = BinaryPacker()
    fabrics_meta: Dict[str, Dict[str, Any]] = {}
    pieces_meta: List[Dict[str, Any]] = []
    total_verts = 0
    total_tris = 0

    # Prepare shelf packing offsets for 2D Pattern <-> 3D Drape morph
    shelf_x = 0.0
    shelf_y = 0.0
    shelf_row_h = 0.0
    SHELF_MAX_W = 1400.0
    SHELF_PAD = 65.0

    # Ensure fabric entries exist
    det_color = ((report.get("deterministic_gates") or {}).get("render_color_consistency") or {}).get("front_median_rgb")
    default_rgb = (
        _rgb_channels(clo_scene.get("color_rgb"))
        or _rgb_channels(clo_scene.get("color_hex"))
        or _rgb_channels(spec.get("color_rgb"))
        or _rgb_channels(spec.get("dominant_color_hex"))
        or _rgb_channels(det_color)
        or (210, 210, 215)
    )
    default_col = [round(c / 255.0, 4) for c in default_rgb[:3]] + [1.0]
    fabric_name_label = _display_name(clo_scene.get("fabric") or spec.get("fabric"), "CLO3D Fabric")
    sim_fine = sim_report.get("fine") if isinstance(sim_report.get("fine"), dict) else {}
    def _coerce_pd(val: Any) -> Optional[float]:
        if isinstance(val, (int, float)) and not isinstance(val, bool) and math.isfinite(float(val)) and float(val) > 0:
            return float(val)
        if isinstance(val, str):
            try:
                fv = float(val.strip())
                if math.isfinite(fv) and fv > 0:
                    return fv
            except Exception:
                return None
        if isinstance(val, dict):
            nums = [
                float(v) for v in val.values()
                if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(float(v)) and float(v) > 0
            ]
            if nums:
                return max(nums)
        return None

    particle_dist = (
        _coerce_pd(clo_scene.get("particle_distance_mm"))
        or _coerce_pd(sim_fine.get("particle_distance_mm"))
        or _coerce_pd(sim_report.get("particle_distance_mm"))
        or _coerce_pd(report.get("particle_distance_mm"))
        or 8.0
    )
    zprj_info = _extract_zprj_physics(garment_dir, spu)
    pbr_path = _find_materials_pbr_json(garment_dir, spu)
    materials_pbr_map = _load_materials_pbr(pbr_path)

    # Pass 1: Extract local vertices/UVs and collect shared per-fabric UV->mm edge scale across cloth panels
    # so tight panels are NEVER zeroed out by their own per-piece median and non-square textures stay accurate!
    prepared_sections: List[Dict[str, Any]] = []
    fabric_ratios_iso: Dict[str, List[float]] = {}
    fabric_ratios_u: Dict[str, List[float]] = {}
    fabric_ratios_v: Dict[str, List[float]] = {}

    for p_idx, (group_id, gname, mtl_name, faces, is_trim) in enumerate(sections):
        # A welded position may have a different UV on each side of a seam.
        v_map: Dict[Tuple[int, int], int] = {}
        local_v: List[Tuple[float, float, float]] = []
        local_vt: List[Tuple[float, float]] = []
        tri_indices: List[int] = []

        for v0, v1, v2, vt0, vt1, vt2 in faces:
            for vi, vti in ((v0, vt0), (v1, vt1), (v2, vt2)):
                key = (vi, vti)
                li = v_map.get(key)
                if li is None:
                    li = len(local_v)
                    v_map[key] = li
                    vx, vy, vz = all_v[vi]
                    local_v.append((vx * pos_to_mm, vy * pos_to_mm, vz * pos_to_mm))
                    if 0 <= vti < len(all_vt):
                        local_vt.append(all_vt[vti])
                    else:
                        local_vt.append((0.0, 0.0))
                tri_indices.append(li)

        nv = len(local_v)
        nf = len(tri_indices) // 3
        if nv == 0 or nf == 0:
            continue

        sec_iso: List[float] = []
        sec_u: List[float] = []
        sec_v: List[float] = []
        step = max(1, nf // 120)
        for ti in range(0, nf, step):
            a = tri_indices[ti * 3]
            b = tri_indices[ti * 3 + 1]
            c = tri_indices[ti * 3 + 2]
            for i1, i2 in ((a, b), (b, c)):
                du = local_vt[i2][0] - local_vt[i1][0]
                dv = local_vt[i2][1] - local_vt[i1][1]
                d_uv = math.hypot(du, dv)
                if d_uv > 1e-5:
                    dx = local_v[i2][0] - local_v[i1][0]
                    dy = local_v[i2][1] - local_v[i1][1]
                    dz = local_v[i2][2] - local_v[i1][2]
                    d_3d = math.sqrt(dx * dx + dy * dy + dz * dz)
                    if d_3d > 1e-3:
                        rat = d_3d / d_uv
                        sec_iso.append(rat)
                        if abs(du) > 2.5 * abs(dv) and abs(du) > 1e-5:
                            sec_u.append(d_3d / abs(du))
                        elif abs(dv) > 2.5 * abs(du) and abs(dv) > 1e-5:
                            sec_v.append(d_3d / abs(dv))

        if not is_trim:
            fabric_ratios_iso.setdefault(mtl_name, []).extend(sec_iso)
            fabric_ratios_u.setdefault(mtl_name, []).extend(sec_u)
            fabric_ratios_v.setdefault(mtl_name, []).extend(sec_v)

        prepared_sections.append(
            {
                "p_idx": p_idx,
                "group_id": group_id,
                "gname": gname,
                "mtl_name": mtl_name,
                "is_trim": is_trim,
                "local_v": local_v,
                "local_vt": local_vt,
                "tri_indices": tri_indices,
                "nv": nv,
                "nf": nf,
                "sec_iso": sec_iso,
            }
        )

    # Resolve shared physical UV scale (mm_per_u, mm_per_v) per cloth fabric
    fabric_uv_scale: Dict[str, Tuple[float, float, str]] = {}
    for mtl_name, iso_list in fabric_ratios_iso.items():
        emp_iso = statistics.median(iso_list) if iso_list else 150.0
        z_fab = _match_zprj_fabric(mtl_name, zprj_info, is_trim=False)
        z_uv = z_fab.get("uvPhysicalSizeMm") if z_fab else None
        if z_uv and len(z_uv) == 2 and z_uv[0] > 5.0 and z_uv[1] > 5.0:
            z_avg = 0.5 * (z_uv[0] + z_uv[1])
            ratio_chk = z_avg / max(1e-3, emp_iso)
            if 0.45 <= ratio_chk <= 2.2:
                fabric_uv_scale[mtl_name] = (float(z_uv[0]), float(z_uv[1]), "zprj_native")
                continue
        # Detect CLO3D untextured pattern-mm UV coordinates (1.0 mm/UV, e.g. Modular Library / Default Fabric):
        # Raw UV spans > 30 units with d_3d/d_uv close to 1.0 (even under weft shrinkage 0.65..1.35).
        # Preserve exact 1.0 mm/UV so `fLu`/`fLv` panel shrinkage is never absorbed into UV scale.
        mtl_uv_spans = [
            max(
                max(uv[0] for uv in sec["local_vt"]) - min(uv[0] for uv in sec["local_vt"]),
                max(uv[1] for uv in sec["local_vt"]) - min(uv[1] for uv in sec["local_vt"]),
            )
            for sec in prepared_sections
            if not sec["is_trim"] and sec["mtl_name"] == mtl_name and sec["local_vt"]
        ]
        if mtl_uv_spans and max(mtl_uv_spans) >= 30.0 and 0.55 <= emp_iso <= 1.45:
            fabric_uv_scale[mtl_name] = (1.0, 1.0, "obj_pattern_mm")
            continue
        # Fallback: shared lower-quartile (p20) across all panels of this fabric preserves global tightness
        iso_sorted = sorted(iso_list)
        p20_iso = iso_sorted[int(0.20 * len(iso_sorted))] if iso_sorted else 150.0
        u_sorted = sorted(fabric_ratios_u.get(mtl_name) or [])
        v_sorted = sorted(fabric_ratios_v.get(mtl_name) or [])
        u_scale = u_sorted[int(0.20 * len(u_sorted))] if len(u_sorted) >= 20 else p20_iso
        v_scale = v_sorted[int(0.20 * len(v_sorted))] if len(v_sorted) >= 20 else p20_iso
        u_scale = max(0.5, min(5000.0, u_scale))
        v_scale = max(0.5, min(5000.0, v_scale))
        fabric_uv_scale[mtl_name] = (u_scale, v_scale, "obj_fabric_rest")

    # Pass 2: Pack buffers with true anisotropic rest coordinates & native fabric physics
    any_native_physics = False
    zprj_shrinks = list(zprj_info.get("pieceShrinkages") or [])
    cloth_piece_cursor = 0
    for sec in prepared_sections:
        p_idx = sec["p_idx"]
        group_id = sec["group_id"]
        gname = sec["gname"]
        mtl_name = sec["mtl_name"]
        is_trim = sec["is_trim"]
        local_v = sec["local_v"]
        local_vt = sec["local_vt"]
        tri_indices = sec["tri_indices"]
        nv = sec["nv"]
        nf = sec["nf"]

        if not is_trim and mtl_name in fabric_uv_scale:
            mm_per_u, mm_per_v, uv_scale_src = fabric_uv_scale[mtl_name]
        else:
            emp = statistics.median(sec["sec_iso"]) if sec["sec_iso"] else 150.0
            emp = max(1.0, min(5000.0, emp))
            mm_per_u, mm_per_v, uv_scale_src = emp, emp, "trim_local"

        # Compute 2D bounding box in mm for neat non-overlapping 2D Pattern shelf layout
        u_mm_list = [uv[0] * mm_per_u for uv in local_vt]
        v_mm_list = [uv[1] * mm_per_v for uv in local_vt]
        u_min, u_max = min(u_mm_list), max(u_mm_list)
        v_min, v_max = min(v_mm_list), max(v_mm_list)
        pw = max(20.0, u_max - u_min)
        ph = max(20.0, v_max - v_min)

        if shelf_x > 0.0 and shelf_x + pw > SHELF_MAX_W:
            shelf_x = 0.0
            shelf_y -= shelf_row_h + SHELF_PAD
            shelf_row_h = 0.0

        tx2d = shelf_x - u_min
        ty2d = shelf_y - v_max
        shelf_x += pw + SHELF_PAD
        shelf_row_h = max(shelf_row_h, ph)

        # Pack binary buffers
        pos3d_flat: List[float] = []
        pos2d_flat: List[float] = []
        uv_flat: List[float] = []
        for i in range(nv):
            vx, vy, vz = local_v[i]
            pos3d_flat.extend((vx, vy, vz))
            u, v = local_vt[i]
            pos2d_flat.extend((u * mm_per_u, v * mm_per_v, 0.0))
            uv_flat.extend((u, v, 0.0))

        pos3d_bytes = struct.pack(f"<{nv * 3}f", *pos3d_flat)
        pos2d_bytes = struct.pack(f"<{nv * 3}f", *pos2d_flat)
        uv_bytes = struct.pack(f"<{nv * 3}f", *uv_flat)
        tri_bytes = struct.pack(f"<{nf * 3}I", *tri_indices)

        fab_key = mtl_name
        if fab_key not in fabrics_meta:
            mdef = mtl_defs.get(mtl_name)
            if mdef is None and mtl_defs:
                # CLO3D assigns fresh numeric ID suffixes (e.g. _2536482 vs _1882154) when re-exporting posed OBJs
                stem = re.sub(r"_\d+$", "", mtl_name)
                if stem:
                    for mk, mv in mtl_defs.items():
                        if re.sub(r"_\d+$", "", mk) == stem:
                            mdef = mv
                            break
            z_fab = _match_zprj_fabric(mtl_name, zprj_info, is_trim=is_trim)
            if z_fab is not None:
                phys_dict = dict(z_fab)
                any_native_physics = True
            else:
                phys_dict = _fallback_fabric_physics(f"{mtl_name} {fabric_name_label}")
            phys_dict["uvScaleMm"] = [round(mm_per_u, 3), round(mm_per_v, 3)]
            phys_dict["uvScaleSource"] = uv_scale_src

            display_fab_name = (
                phys_dict.get("preset")
                if z_fab is not None and phys_dict.get("preset")
                else (fabric_name_label if mtl_name != "default" else "Default Fabric")
            )
            z_pbr = (z_fab or {}).get("pbrSurface") or {}
            native_roughness = zprj_info["roughnessByMaterial"].get(mtl_name)
            if native_roughness is None and z_fab and (
                _normalize_fabric_key(mtl_name) == _normalize_fabric_key(z_fab.get("materialName", ""))
            ):
                native_roughness = z_pbr.get("roughness")
            satin_or_silk = not is_trim and bool(
                re.search(r"\b(satin|silk)\b", f"{mtl_name} {display_fab_name}".replace("_", " "), re.I)
            )
            roughness = native_roughness if native_roughness is not None else (0.32 if satin_or_silk else 0.80)
            if mdef:
                fab_entry = dict(mdef)
                fab_entry["id"] = len(fabrics_meta) + 1
                fab_entry["name"] = display_fab_name
                # Guard against dangling MTL texture paths missing from garment_dir (prevents browser 404 & pure-black mesh fallback)
                gdir_root = garment_dir.resolve()
                missing_tex: List[str] = []
                for tex_slot in ("diffuse", "normal", "alphaMap", "opacityMap"):
                    tinfo = fab_entry.get(tex_slot)
                    if not isinstance(tinfo, dict) or not tinfo.get("name"):
                        continue
                    trel = str(tinfo["name"]).replace("\\", "/").lstrip("/")
                    found_name: Optional[str] = None
                    if "\x00" not in trel:
                        for cand_rel in dict.fromkeys((trel, Path(trel).name)):
                            if not cand_rel:
                                continue
                            try:
                                cand_path = (garment_dir / cand_rel).resolve()
                                if cand_path.is_file() and _is_safe_asset_path(cand_path, gdir_root):
                                    found_name = (
                                        cand_path.relative_to(gdir_root).as_posix()
                                        if cand_path.is_relative_to(gdir_root)
                                        else cand_rel
                                    )
                                    break
                            except (OSError, ValueError):
                                continue
                    if found_name is not None:
                        tcopy = dict(tinfo)
                        tcopy["name"] = found_name
                        fab_entry[tex_slot] = tcopy
                    else:
                        missing_tex.append(trel)
                        fab_entry[tex_slot] = None
                if missing_tex:
                    fab_entry["missingTextures"] = missing_tex
                if not fab_entry.pop("_mtlHasRoughness"):
                    fab_entry["roughness"] = roughness
                if not fab_entry.pop("_mtlHasMetalness") and z_pbr.get("metalness") is not None:
                    fab_entry["metalness"] = float(z_pbr["metalness"])
                if z_pbr.get("normalStrength") is not None:
                    fab_entry["normalStrength"] = float(z_pbr["normalStrength"])
            else:
                fab_entry = {
                    "id": len(fabrics_meta) + 1,
                    "name": display_fab_name,
                    "color": default_col,
                    "roughness": roughness,
                    "metalness": float(z_pbr.get("metalness", 0.0)),
                    "alpha": 1.0,
                    "diffuse": None,
                    "normal": None,
                    "alphaMap": None,
                    "normalStrength": float(z_pbr.get("normalStrength", 0.65)),
                }
            if satin_or_silk:
                fab_entry["sheen"] = 0.28
            pbr_rec = _match_materials_pbr(mtl_name, display_fab_name, materials_pbr_map, is_trim=is_trim)
            if pbr_rec is not None:
                _merge_materials_pbr_into_fabric(fab_entry, pbr_rec, garment_dir)
            diffuse = fab_entry.get("diffuse")
            rgb = fab_entry["color"][:3]
            if not is_trim and diffuse and max(rgb) - min(rgb) > 0.005 and re.fullmatch(
                r"(?:Woven|Knit|NonWoven)_.+_BASE_rgb(?:_.+)?",
                Path(diffuse["name"]).stem,
                re.I,
            ):
                # CLO's stock swatch can carry a different dye. Preserve its weave under the material tint.
                fab_entry["diffuse"] = {**diffuse, "useLuminance": True}
            fab_entry["physics"] = phys_dict
            fabrics_meta[fab_key] = fab_entry

        fab_thk = float((fabrics_meta[fab_key].get("physics") or {}).get("thicknessMm") or 0.5)
        shrink_weft_val = 1.0
        shrink_warp_val = 1.0
        if not is_trim:
            if cloth_piece_cursor < len(zprj_shrinks):
                shrink_weft_val, shrink_warp_val = zprj_shrinks[cloth_piece_cursor]
            cloth_piece_cursor += 1
        identity_m = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0]
        # Column-major Three.js Matrix4 for 2D translation (tx2d, ty2d, 0)
        mat2d = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, tx2d, ty2d, 0.0, 1.0]

        pieces_meta.append(
            {
                "id": p_idx + 1,
                "name": gname,
                "patternId": None if is_trim else group_id,
                "isTrim": bool(is_trim),
                "fabricId": fab_key,
                "fabricName": fabrics_meta[fab_key]["name"],
                "isZipper": False,
                "isInverted": False,
                "isFlipOrientationally3D": False,
                "nv": nv,
                "nuv": nv,
                "nf": nf,
                "pcEncoding": "float32",
                "sim": {
                    "particleDistanceMm": particle_dist,
                    "collisionLayer": 0,
                    "thicknessMm": fab_thk,
                    "shrinkageWarp": shrink_warp_val,
                    "shrinkageWeft": shrink_weft_val,
                    "pressure": 0.0,
                    "isFrozen": False,
                    "isSolidify": False,
                    "isStrengthen": False,
                },
                "matrix3D": identity_m,
                "matrix2D": mat2d,
                "fabricMatrix": identity_m,
                "buffers": {
                    "pc3d": packer.add(pos3d_bytes),
                    "pos2d": packer.add(pos2d_bytes),
                    "uv": packer.add(uv_bytes),
                    "triPos": packer.add(tri_bytes),
                    "triUv": None,
                },
            }
        )
        total_verts += nv
        total_tris += nf

    resolved_avatar = _find_avatar_obj(garment_dir, avatar_path)
    has_avatar = resolved_avatar is not None
    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)

    sim_steps_raw = report.get("simulation_steps")
    sim_steps_val = (
        sim_steps_raw.get("fine")
        if isinstance(sim_steps_raw, dict)
        else (sim_steps_raw if isinstance(sim_steps_raw, int) else None)
    )
    meta = {
        "format": "style3d-sproj-lite-v3",
        "fileName": f"{spu} (CLO3D)",
        "garmentName": spu,
        "appVersion": "CLO 2026.1.382",
        "saveTime": "",
        "parseMs": elapsed_ms,
        "pieceCount": pattern_count,
        "meshGroupCount": len(pieces_meta),
        "patternAudit": {"source": pattern_source, "status": audit_status, "expectedCounts": expected_counts},
        "physicsSource": "zprj_native" if any_native_physics else "heuristic_fallback",
        "zprjFile": zprj_info.get("zprjFile"),
        "materialsPbrFile": pbr_path.name if pbr_path else None,
        "fitMapSettings": zprj_info.get("fitMapSettings"),
        "buttonCount": 0,
        "zipperPatchCount": 0,
        "zipperHardwareCount": 0,
        "totalVerts": total_verts,
        "totalTris": total_tris,
        "hasAvatar": has_avatar,
        "avatarName": _display_name(clo_scene.get("avatar") or report.get("avatar"), "FV2.1_Mia.avt"),
        "simInfo": {
            "animState": 1,
            "simulationType": 1,
            "seamPairs": int(
                clo_scene.get("seam_count")
                or sim_report.get("seam_count")
                or report.get("seam_count")
                or 0
            ),
            "animationFrames": int(
                clo_scene.get("simulation_steps")
                or sim_fine.get("steps")
                or sim_steps_val
                or 150
            ),
        },
        "fabrics": fabrics_meta,
        "colorways": [{"name": "Default", "active": True}],
        "activeColorway": 0,
        "pieces": pieces_meta,
        "buttonMeshes": {},
        "buttons": [],
        "zipperPatches": [],
        "zipperHardware": [],
    }
    return packer.pack_with_header(meta)


def parse_clo_avatar_bundle(garment_dir: Path, avatar_path: Optional[Path] = None) -> bytes:
    """Convert `avatar_mia.obj` (or fallback avatar OBJ) into `style3d-avatar-lite-v1` binary bundle."""
    t0 = time.perf_counter()
    av_path = _find_avatar_obj(garment_dir, avatar_path)
    if av_path is None or not av_path.is_file():
        raise FileNotFoundError(f"Avatar not found in {garment_dir}")

    verts: List[float] = []
    tris: List[int] = []
    with av_path.open("r", encoding="utf-8", errors="replace") as fh:
        for raw in fh:
            line = raw.partition("#")[0].strip()
            if not line:
                continue
            if line.startswith("v "):
                p = line.split()
                if len(p) >= 4:
                    verts.extend((float(p[1]), float(p[2]), float(p[3])))
            elif line.startswith("f "):
                toks = line.split()[1:]
                if len(toks) < 3:
                    continue
                nv_cur = len(verts) // 3
                face_vi: List[int] = []
                for tok in toks:
                    position = int(tok.split("/")[0])
                    vi = position - 1 if position > 0 else nv_cur + position
                    if position == 0 or not (0 <= vi < nv_cur):
                        raise ValueError(
                            f"Invalid vertex index {position} in {av_path.name} (vertex count {nv_cur})"
                        )
                    face_vi.append(vi)
                v0 = face_vi[0]
                for k in range(1, len(face_vi) - 1):
                    tris.extend((v0, face_vi[k], face_vi[k + 1]))

    nv = len(verts) // 3
    nf = len(tris) // 3
    # Detect meters vs mm
    if nv > 0:
        ys = verts[1::3]
        if (max(ys) - min(ys)) < 20.0:
            verts = [v * 1000.0 for v in verts]

    packer = BinaryPacker()
    pos_slice = packer.add(struct.pack(f"<{nv * 3}f", *verts))
    tri_slice = packer.add(struct.pack(f"<{nf * 3}I", *tris))

    identity_m = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0]
    meta = {
        "format": "style3d-avatar-lite-v1",
        "parseMs": round((time.perf_counter() - t0) * 1000.0, 1),
        "meshes": [
            {
                "id": 1,
                "name": "FV2.1_Mia",
                "type": 0,
                "nv": nv,
                "nf": nf,
                "matrix": identity_m,
                "buffers": {"pos": pos_slice, "tri": tri_slice},
            }
        ],
    }
    return packer.pack_with_header(meta)


if __name__ == "__main__":
    import sys

    gdir = Path(sys.argv[1])
    spu = sys.argv[2] if len(sys.argv) > 2 else gdir.name
    gb = parse_clo_garment_bundle(gdir, spu)
    hlen = struct.unpack_from("<I", gb, 0)[0]
    hdr = json.loads(gb[4 : 4 + hlen])
    print(
        f"Garment bundle {spu}: {hdr['pieceCount']} patterns, {hdr['meshGroupCount']} mesh groups, "
        f"pattern audit={hdr['patternAudit']['status']}, {hdr['totalVerts']} verts, "
        f"{hdr['totalTris']} tris, parse={hdr['parseMs']} ms, size={len(gb)/1024:.1f} KB"
    )
    if (gdir / "avatar_mia.obj").is_file():
        ab = parse_clo_avatar_bundle(gdir)
        ahlen = struct.unpack_from("<I", ab, 0)[0]
        ahdr = json.loads(ab[4 : 4 + ahlen])
        print(
            f"Avatar bundle: nv={ahdr['meshes'][0]['nv']} nf={ahdr['meshes'][0]['nf']}, "
            f"parse={ahdr['parseMs']} ms, size={len(ab)/1024:.1f} KB"
        )
