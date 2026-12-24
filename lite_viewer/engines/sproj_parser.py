#!/usr/bin/env python3
"""
Ultra-lightweight native parser for Style3D (.sproj) garment files (v3).
Uses Python 3 stdlib + system `zstd` CLI (zero third-party pip dependencies).
Extracts draped 3D garment meshes (Draco pointClouds + geoMesh topology/UVs),
2D pattern layouts, PBR fabric materials & physics, colorways (with per-colorway
UV matrices), 3D buttons anchored via barycentric coordinates, zipper teeth
materials, and lazy-loaded avatar meshes.
"""

import base64
import gc
import io
import json
import math
import os
import shutil
import struct
import subprocess
import time
import zipfile
from typing import Any, BinaryIO, Dict, List, Optional, Tuple, Union

ZSTD_MAGIC = b"\x28\xb5\x2f\xfd"
SUBPROCESS_TIMEOUT_S = 20


def _find_zstd() -> Optional[str]:
    for candidate in (shutil.which("zstd"), "/opt/homebrew/bin/zstd", "/usr/local/bin/zstd", "/usr/bin/zstd"):
        if candidate and os.path.isfile(candidate) and os.access(candidate, os.X_OK):
            return candidate
    return None


def _decompress_sbin(raw: bytes) -> bytes:
    if raw[:4] != ZSTD_MAGIC:
        return raw
    zstd_bin = _find_zstd()
    if zstd_bin:
        res = subprocess.run([zstd_bin, "-d", "--stdout"], input=raw, capture_output=True, timeout=SUBPROCESS_TIMEOUT_S)
        if res.returncode == 0:
            return res.stdout
        raise RuntimeError(f"zstd decompression failed: {res.stderr.decode('utf-8', 'replace')}")
    try:
        import zstandard  # type: ignore

        dctx = zstandard.ZstdDecompressor()
        return dctx.decompress(raw, max_output_size=512 * 1024 * 1024)
    except ImportError as exc:
        raise RuntimeError("zstd CLI or python 'zstandard' package is required to read .sproj sbin0") from exc


def _parse_geomesh_v6(buf: bytes) -> Dict[str, Any]:
    """Parse Style3D geoMeshData v6 binary block (exact zero-remainder layout)."""
    n = len(buf)
    if n < 48:
        return {"nv": 0, "nf": 0, "pos_bytes": b"", "norm_bytes": b"", "uv_bytes": b"", "tri_pos_bytes": b"", "tri_uv_bytes": b""}
    pos = 0
    nv = struct.unpack_from("<Q", buf, pos)[0]
    pos += 8
    pos_bytes = buf[pos : pos + nv * 12]
    pos += nv * 12

    nn = struct.unpack_from("<Q", buf, pos)[0]
    pos += 8
    norm_bytes = buf[pos : pos + nn * 12]
    pos += nn * 12

    nuv = struct.unpack_from("<Q", buf, pos)[0]
    pos += 8
    uv_bytes = buf[pos : pos + nuv * 12]
    pos += nuv * 12

    nf = struct.unpack_from("<Q", buf, pos)[0]
    pos += 8
    tri_pos_bytes = buf[pos : pos + nf * 12]
    pos += nf * 12

    nf_n = struct.unpack_from("<Q", buf, pos)[0]
    pos += 8
    pos += nf_n * 12

    tri_uv_bytes = b""
    if pos + 8 <= n:
        nf_uv = struct.unpack_from("<Q", buf, pos)[0]
        pos += 8
        tri_uv_bytes = buf[pos : pos + nf_uv * 12]

    return {
        "nv": int(nv),
        "nn": int(nn),
        "nuv": int(nuv),
        "nf": int(nf),
        "pos_bytes": pos_bytes,
        "norm_bytes": norm_bytes,
        "uv_bytes": uv_bytes,
        "tri_pos_bytes": tri_pos_bytes,
        "tri_uv_bytes": tri_uv_bytes,
    }


def _extract_pointcloud(sbin: bytes, ref: Optional[Dict[str, Any]]) -> Tuple[str, bytes]:
    """Extract pointCloud slice as ('draco', raw_draco_bytes) or ('float32', raw_f32_bytes)."""
    if not ref or "offset" not in ref or "size" not in ref:
        return ("none", b"")
    off = int(ref["offset"])
    sz = int(ref["size"])
    if sz <= 8 or off + sz > len(sbin):
        return ("none", b"")
    chunk = sbin[off : off + sz]
    payload_len = struct.unpack_from("<Q", chunk, 0)[0]
    if payload_len == 0:
        return ("none", b"")
    body = chunk[8 : 8 + payload_len] if 8 + payload_len <= sz else chunk[8:]
    if body.startswith(b"RFJBQ08"):
        return ("draco", base64.b64decode(body))
    if body.startswith(b"DRACO"):
        return ("draco", body)
    if payload_len * 12 == sz - 8:
        return ("float32", chunk[8:])
    return ("none", b"")


def _extract_texture_info(objs: Dict[int, Dict[str, Any]], tex_id: Any, zip_names: set) -> Optional[Dict[str, Any]]:
    if not isinstance(tex_id, int) or tex_id not in objs:
        return None
    t = objs[tex_id]
    name = t.get("textureName") or ""
    if not name or name not in zip_names:
        return None
    mr = t.get("matrixInfoRepeat") or {}
    return {
        "name": name,
        "width": float(t.get("width") or mr.get("width") or 100.0),
        "height": float(t.get("height") or mr.get("height") or 100.0),
        "angle": float(t.get("angle") or mr.get("angle") or 0.0),
        "offset": list(t.get("offset") or mr.get("offset") or [0.0, 0.0]),
        "flipX": bool(t.get("flipX", mr.get("flipX", False))),
        "flipY": bool(t.get("flipY", mr.get("flipY", False))),
    }


def _extract_material(objs: Dict[int, Dict[str, Any]], mat_id: Any, zip_names: set) -> Dict[str, Any]:
    mat = objs.get(mat_id) if isinstance(mat_id, int) else None
    if not mat:
        return {
            "color": [0.92, 0.92, 0.92, 1.0],
            "roughness": 0.8,
            "metalness": 0.0,
            "alpha": 1.0,
            "diffuse": None,
            "normal": None,
            "normalStrength": 1.0,
        }
    col = (mat.get("colorInfo") or {}).get("color") or [1.0, 1.0, 1.0, 1.0]
    if len(col) == 3:
        col = [col[0], col[1], col[2], 1.0]
    return {
        "color": [float(c) for c in col[:4]],
        "roughness": float(mat.get("roughness", 0.8)),
        "metalness": float(mat.get("metalness", 0.0)),
        "alpha": float(mat.get("alpha", 1.0)),
        "diffuse": _extract_texture_info(objs, mat.get("diffuseTexture"), zip_names),
        "normal": _extract_texture_info(objs, mat.get("normalTexture"), zip_names),
        "normalStrength": float(mat.get("normalMapStrength", 1.0)),
    }


class BinaryPacker:
    """Packs 4-byte-aligned binary slices for zero-copy TypedArray views in JS."""

    def __init__(self) -> None:
        self._parts: List[bytes] = []
        self._offset = 0

    def add(self, data: bytes) -> Dict[str, int]:
        pad = (-self._offset) & 3
        if pad:
            self._parts.append(b"\x00" * pad)
            self._offset += pad
        start = self._offset
        self._parts.append(data)
        self._offset += len(data)
        return {"offset": start, "length": len(data)}

    def pack_with_header(self, meta: Dict[str, Any]) -> bytes:
        meta_bytes = json.dumps(meta, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        pad = (-len(meta_bytes)) & 3
        if pad:
            meta_bytes += b" " * pad
        header = struct.pack("<I", len(meta_bytes))
        return b"".join([header, meta_bytes, *self._parts])


def _open_zip(source: Union[str, bytes, BinaryIO]) -> zipfile.ZipFile:
    if isinstance(source, (bytes, bytearray, memoryview)):
        return zipfile.ZipFile(io.BytesIO(source), "r")
    return zipfile.ZipFile(source, "r")


def _load_project_and_sbin(zf: zipfile.ZipFile) -> Tuple[Dict[str, Any], Dict[int, Dict[str, Any]], bytes, set]:
    zip_names = set(zf.namelist())
    if "project.json" not in zip_names or "sbin0" not in zip_names:
        raise ValueError("Not a valid Style3D .sproj archive (missing project.json or sbin0)")
    proj = json.loads(zf.read("project.json"))
    objs: Dict[int, Dict[str, Any]] = {}
    for arr in proj.get("_objectsArrays", []):
        if isinstance(arr, list):
            for obj in arr:
                if isinstance(obj, dict) and "_id" in obj:
                    objs[obj["_id"]] = obj
    sbin = _decompress_sbin(zf.read("sbin0"))
    return proj, objs, sbin, zip_names


def _point_bary_in_2d_mesh(px: float, py: float, host_pos: Tuple[float, ...], host_tri: Tuple[int, ...]) -> Tuple[List[int], List[float]]:
    """Find containing (or nearest) triangle and barycentric weights for 2D point (px, py) on host 2D mesh."""
    best_verts = [int(host_tri[0]), int(host_tri[1]), int(host_tri[2])]
    best_bary = [1.0, 0.0, 0.0]
    best_err = float("inf")
    nf = len(host_tri) // 3
    for t in range(nf):
        i0, i1, i2 = host_tri[t * 3], host_tri[t * 3 + 1], host_tri[t * 3 + 2]
        x0, y0 = host_pos[i0 * 3], host_pos[i0 * 3 + 1]
        x1, y1 = host_pos[i1 * 3], host_pos[i1 * 3 + 1]
        x2, y2 = host_pos[i2 * 3], host_pos[i2 * 3 + 1]
        det = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
        if abs(det) < 1e-10:
            continue
        w0 = ((y1 - y2) * (px - x2) + (x2 - x1) * (py - y2)) / det
        w1 = ((y2 - y0) * (px - x2) + (x0 - x2) * (py - y2)) / det
        w2 = 1.0 - w0 - w1
        if w0 >= -1e-4 and w1 >= -1e-4 and w2 >= -1e-4:
            return [int(i0), int(i1), int(i2)], [float(w0), float(w1), float(w2)]
        # Otherwise compute clamped centroid distance fallback
        cx = (x0 + x1 + x2) / 3.0
        cy = (y0 + y1 + y2) / 3.0
        err = (px - cx) * (px - cx) + (py - cy) * (py - cy)
        if err < best_err:
            best_err = err
            best_verts = [int(i0), int(i1), int(i2)]
            # Clamp weights softly to triangle
            cw0, cw1, cw2 = max(0.0, w0), max(0.0, w1), max(0.0, w2)
            s = cw0 + cw1 + cw2
            best_bary = [cw0 / s, cw1 / s, cw2 / s] if s > 1e-9 else [1 / 3, 1 / 3, 1 / 3]
    return best_verts, best_bary


def parse_sproj_garment(source: Union[str, bytes, BinaryIO], display_name: str = "") -> bytes:
    """
    Parse a Style3D .sproj into a compact binary bundle (v3):
      [u32 header_len][JSON metadata padded to 4B][4B-aligned binary buffers]
    """
    t0 = time.perf_counter()
    with _open_zip(source) as zf:
        proj, objs, sbin, zip_names = _load_project_and_sbin(zf)

    root = objs.get(1)
    if not root:
        root = next((o for o in objs.values() if "garment" in o and "avatars" in o), {})

    garment_id = root.get("garment")
    garment = objs.get(garment_id, {}) if isinstance(garment_id, int) else {}

    # Collect active colorway & all colorways (including per-colorway pieceFabricMatrices, buttons, zippers)
    colorways: List[Dict[str, Any]] = []
    active_cw_idx = 0
    active_fabric_mat_map: Dict[int, int] = {}
    active_fabric_back_map: Dict[int, int] = {}
    active_piece_uv_mat_map: Dict[int, List[float]] = {}
    active_button_mats: Dict[int, List[int]] = {}
    active_zipper_cw: Dict[int, Dict[str, Any]] = {}

    cws_id = garment.get("colorWaySet")
    cws = objs.get(cws_id, {}) if isinstance(cws_id, int) else {}
    cw_ids = cws.get("colorWays") or []
    active_cw_idx = int(cws.get("currentIndex", 0) or 0)
    if active_cw_idx >= len(cw_ids):
        active_cw_idx = 0

    for idx, cwid in enumerate(cw_ids):
        cw = objs.get(cwid, {})
        fab_overrides: Dict[str, Dict[str, Any]] = {}
        piece_uv_mats: Dict[str, List[float]] = {}
        for pair in cw.get("fabricInfoMap") or []:
            if isinstance(pair, list) and len(pair) == 2:
                fid, fiid = pair
                fi = objs.get(fiid, {})
                mfront = fi.get("materialFront")
                mback = fi.get("materialBack")
                if isinstance(mfront, int):
                    md = _extract_material(objs, mfront, zip_names)
                    if isinstance(mback, int) and mback != mfront:
                        md["backColor"] = _extract_material(objs, mback, zip_names)["color"]
                    fab_overrides[str(fid)] = md
                    if idx == active_cw_idx:
                        active_fabric_mat_map[fid] = mfront
                        if isinstance(mback, int):
                            active_fabric_back_map[fid] = mback
        for pair in cw.get("clothPieceFabricMatrixMap") or []:
            if isinstance(pair, list) and len(pair) == 2 and isinstance(pair[1], list) and pair[1]:
                first_m = pair[1][0]
                if isinstance(first_m, list) and len(first_m) == 16:
                    m_floats = [float(x) for x in first_m]
                    piece_uv_mats[str(pair[0])] = m_floats
                    if idx == active_cw_idx:
                        active_piece_uv_mat_map[pair[0]] = m_floats
        if idx == active_cw_idx:
            for pair in cw.get("buttonStyleInfoMap") or []:
                if isinstance(pair, list) and len(pair) == 2:
                    bsid, bci = pair
                    mats = objs.get(bci, {}).get("materials") or []
                    if isinstance(mats, list) and mats:
                        active_button_mats[bsid] = [int(m) for m in mats if isinstance(m, int)]
            for pair in cw.get("zipperStyleInfoMap") or []:
                if isinstance(pair, list) and len(pair) == 2:
                    zsid, zci = pair
                    zinfo = objs.get(zci, {})
                    if zinfo:
                        active_zipper_cw[zsid] = zinfo
        colorways.append(
            {
                "id": cwid,
                "name": cw.get("_name") or f"Colorway {idx}",
                "fabrics": fab_overrides,
                "pieceFabricMatrices": piece_uv_mats,
            }
        )

    # Collect main clothPieces + zipper clothPieces (keeping opaque tape fabric; teeth & slider extracted separately)
    piece_entries: List[Tuple[int, bool]] = [(pid, False) for pid in (garment.get("clothPieces") or [])]
    seen_pids = {pid for pid, _ in piece_entries}
    for zid in garment.get("zippers") or []:
        zobj = objs.get(zid, {})
        for side_key in ("leftPiece", "rightPiece"):
            zp = objs.get(zobj.get(side_key), {})
            zcp = zp.get("clothPiece")
            if isinstance(zcp, int) and zcp in objs and zcp not in seen_pids:
                piece_entries.append((zcp, True))
                seen_pids.add(zcp)

    packer = BinaryPacker()
    pieces_meta: List[Dict[str, Any]] = []
    fabrics_meta: Dict[str, Dict[str, Any]] = {}
    button_meshes_meta: Dict[str, Dict[str, Any]] = {}
    buttons_meta: List[Dict[str, Any]] = []
    zipper_patches_meta: List[Dict[str, Any]] = []
    zipper_hardware_meta: List[Dict[str, Any]] = []
    piece_id_to_idx: Dict[int, int] = {}
    piece_2d_cache: Dict[int, Tuple[Tuple[float, ...], Tuple[int, ...]]] = {}
    total_verts = 0
    total_tris = 0

    for cpid, is_zipper in piece_entries:
        cp = objs.get(cpid)
        if not cp:
            continue
        m2d = objs.get(cp.get("mesh2D"), {})
        m3d = objs.get(cp.get("mesh3D"), {})

        gm_ref = (m2d.get("geoMesh") or {}).get("geoMeshData") or (m2d.get("coarseGeoMesh") or {}).get("geoMeshData")
        if not gm_ref or gm_ref.get("size", 0) < 48:
            continue
        gm_off = int(gm_ref["offset"])
        gm_sz = int(gm_ref["size"])
        gm = _parse_geomesh_v6(sbin[gm_off : gm_off + gm_sz])
        if gm["nv"] == 0 or gm["nf"] == 0:
            continue

        pc_ref = (m3d.get("positions") or {}).get("pointCloud")
        pc_enc, pc_bytes = _extract_pointcloud(sbin, pc_ref)
        # G3 fallback: unsimulated .sproj with empty pointCloud uses 2D rest positions + mesh3D.transform
        if pc_enc == "none":
            pc_enc = "rest2d"
            pc_bytes = gm["pos_bytes"]

        tr_obj = objs.get(m3d.get("transform"), {})
        tr_mat = tr_obj.get("matrix")
        if not (isinstance(tr_mat, list) and len(tr_mat) == 16):
            tr_mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

        cp_tr_obj = objs.get(cp.get("transform"), {})
        cp_tr_mat = cp_tr_obj.get("matrix")
        if not (isinstance(cp_tr_mat, list) and len(cp_tr_mat) == 16):
            cp_tr_mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

        fab_tr_mat = active_piece_uv_mat_map.get(cpid)
        if not fab_tr_mat:
            ft_obj = objs.get(cp.get("fabricTransform"), {})
            ftm = ft_obj.get("matrix")
            fab_tr_mat = (
                [float(x) for x in ftm]
                if (isinstance(ftm, list) and len(ftm) == 16)
                else [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
            )

        fab_id = cp.get("fabric")
        fab_key = str(fab_id) if fab_id is not None else "default"
        if fab_key not in fabrics_meta:
            fab = objs.get(fab_id, {}) if isinstance(fab_id, int) else {}
            mat_id = active_fabric_mat_map.get(fab_id, fab.get("materialFront"))
            mat_data = _extract_material(objs, mat_id, zip_names)
            back_id = active_fabric_back_map.get(fab_id, fab.get("materialBack"))
            if fab.get("hasBackMaterial") and isinstance(back_id, int) and back_id != mat_id:
                mat_data["backColor"] = _extract_material(objs, back_id, zip_names)["color"]
            phys = objs.get(fab.get("physicalProperty"), {}) if isinstance(fab.get("physicalProperty"), int) else {}
            fabrics_meta[fab_key] = {
                "id": fab_id,
                "name": fab.get("_name") or "Default Fabric",
                **mat_data,
                "physics": {
                    "preset": phys.get("subName") or phys.get("className") or "Default",
                    "weightGsm": float(phys.get("weight", 0.0) or 0.0),
                    "thicknessMm": float(phys.get("thickness", 0.0) or 0.0),
                    "stretchWarp": float(phys.get("stretchWarpRatio", 0.0) or 0.0),
                    "stretchWeft": float(phys.get("stretchWeftRatio", 0.0) or 0.0),
                    "bendingWarp": float(phys.get("bendingWarpRatio", 0.0) or 0.0),
                    "bendingWeft": float(phys.get("bendingWeftRatio", 0.0) or 0.0),
                    "bendingBias": float(phys.get("bendingBiasRatio", 0.0) or 0.0),
                    "shearing": float(phys.get("shearing", 0.0) or 0.0),
                    "frictionStatic": float(phys.get("staticFrictionCoefficient", 0.0) or 0.0),
                    "frictionDynamic": float(phys.get("dynamicFrictionCoefficient", 0.0) or 0.0),
                },
            }

        sim_prop = objs.get(cp.get("simProperty"), {}) if isinstance(cp.get("simProperty"), int) else {}
        cp_prop = objs.get(cp.get("clothPieceProperty"), {}) if isinstance(cp.get("clothPieceProperty"), int) else {}

        draco_slice = packer.add(pc_bytes)
        pos2d_slice = packer.add(gm["pos_bytes"])
        uv_slice = packer.add(gm["uv_bytes"])
        tri_pos_slice = packer.add(gm["tri_pos_bytes"])
        uv_same_as_pos = gm["tri_uv_bytes"] == gm["tri_pos_bytes"] or not gm["tri_uv_bytes"]
        tri_uv_slice = None if uv_same_as_pos else packer.add(gm["tri_uv_bytes"])

        total_verts += gm["nv"]
        total_tris += gm["nf"]

        piece_idx = len(pieces_meta)
        piece_id_to_idx[cpid] = piece_idx
        if is_zipper:
            piece_2d_cache[cpid] = (
                struct.unpack_from(f"<{gm['nv']*3}f", gm["pos_bytes"], 0),
                struct.unpack_from(f"<{gm['nf']*3}I", gm["tri_pos_bytes"], 0),
            )
        pieces_meta.append(
            {
                "id": cpid,
                "name": cp.get("_name") or f"Piece_{cpid}",
                "fabricId": fab_key,
                "fabricName": fabrics_meta[fab_key]["name"],
                "isZipper": is_zipper,
                "isInverted": bool(cp.get("isInverted", False)),
                "isFlipOrientationally3D": bool(cp.get("isFlipOrientationally3D", False)),
                "nv": gm["nv"],
                "nuv": gm["nuv"],
                "nf": gm["nf"],
                "pcEncoding": pc_enc,
                "sim": {
                    "particleDistanceMm": float(cp_prop.get("particleDistance", 0.0) or 0.0),
                    "collisionLayer": int(sim_prop.get("collisionLayer", 0) or 0),
                    "thicknessMm": float(sim_prop.get("thickness", 0.0) or 0.0),
                    "shrinkageWarp": float(sim_prop.get("shrinkageWarpRatio", 1.0) or 1.0),
                    "shrinkageWeft": float(sim_prop.get("shrinkageWeftRatio", 1.0) or 1.0),
                    "pressure": float(sim_prop.get("pressure", 0.0) or 0.0),
                    "isFrozen": bool(sim_prop.get("isFrozen", False)),
                    "isSolidify": bool(sim_prop.get("isSolidify", False)),
                    "isStrengthen": bool(sim_prop.get("isStrengthen", False)),
                },
                "matrix3D": [float(x) for x in tr_mat],
                "matrix2D": [float(x) for x in cp_tr_mat],
                "fabricMatrix": fab_tr_mat,
                "buffers": {
                    "pc3d": draco_slice,
                    "pos2d": pos2d_slice,
                    "uv": uv_slice,
                    "triPos": tri_pos_slice,
                    "triUv": tri_uv_slice,
                },
            }
        )

        # B6: Extract 3D buttons attached to this cloth piece
        for bid in cp.get("buttons") or []:
            bobj = objs.get(bid)
            if not bobj:
                continue
            fverts = bobj.get("faceVertices")
            bary = bobj.get("barycentric")
            bsid = bobj.get("buttonStyle")
            if not (isinstance(fverts, list) and len(fverts) == 3 and isinstance(bary, list) and len(bary) == 3):
                continue
            style_key = str(bsid)
            if style_key not in button_meshes_meta and isinstance(bsid, int) and bsid in objs:
                bstyle = objs[bsid]
                dm = objs.get(bstyle.get("dynamicMesh"), {})
                bgm_ref = (dm.get("geoMesh") or {}).get("geoMeshData")
                if bgm_ref and bgm_ref.get("size", 0) >= 48:
                    bgm = _parse_geomesh_v6(sbin[int(bgm_ref["offset"]) : int(bgm_ref["offset"]) + int(bgm_ref["size"])])
                    if bgm["nv"] > 0 and bgm["nf"] > 0:
                        cw_mats = active_button_mats.get(bsid) or []
                        sub_list = []
                        for s_idx, smid in enumerate(dm.get("subMeshes") or []):
                            sm = objs.get(smid, {})
                            mat_id = cw_mats[s_idx] if s_idx < len(cw_mats) else sm.get("material")
                            sub_list.append(
                                {
                                    "startFace": int(sm.get("startFace", 0)),
                                    "faceCount": int(sm.get("faceCount", 0)),
                                    "material": _extract_material(objs, mat_id, zip_names),
                                }
                            )
                        button_meshes_meta[style_key] = {
                            "styleId": bsid,
                            "name": bstyle.get("_name") or f"Button_{bsid}",
                            "nv": bgm["nv"],
                            "nf": bgm["nf"],
                            "subMeshes": sub_list,
                            "buffers": {
                                "pos": packer.add(bgm["pos_bytes"]),
                                "tri": packer.add(bgm["tri_pos_bytes"]),
                            },
                        }
            if style_key in button_meshes_meta:
                buttons_meta.append(
                    {
                        "id": bid,
                        "name": bobj.get("_name") or f"Button_{bid}",
                        "pieceIdx": piece_idx,
                        "styleKey": style_key,
                        "faceVertices": [int(v) for v in fverts],
                        "barycentric": [float(w) for w in bary],
                        "angle": float(bobj.get("angle", 0.0) or 0.0),
                        "invert": bool(bobj.get("invert", False)),
                    }
                )

    # B6: Extract Zipper Teeth Patches (normalized UVs, barycentrically bound to host zipper tape) + 3D Slider & Puller
    for zid in garment.get("zippers") or []:
        zobj = objs.get(zid, {})
        zstyle_id = zobj.get("style")
        zstyle = objs.get(zstyle_id, {}) if isinstance(zstyle_id, int) else {}
        zprop = objs.get(zobj.get("property"), {}) if isinstance(zobj.get("property"), int) else {}
        zcw = active_zipper_cw.get(zstyle_id, {}) if isinstance(zstyle_id, int) else {}

        teeth_mat_id = zcw.get("pullTeethMaterial")
        teeth_mat = _extract_material(objs, teeth_mat_id, zip_names)
        if teeth_mat.get("diffuse"):
            # Patch UVs are already in normalized tile units (not mm), so force 1x1 scale
            teeth_mat["diffuse"]["width"] = 1.0
            teeth_mat["diffuse"]["height"] = 1.0
            teeth_mat["diffuse"]["angle"] = 0.0
        if teeth_mat.get("normal"):
            teeth_mat["normal"]["width"] = 1.0
            teeth_mat["normal"]["height"] = 1.0

        for side_key in ("leftPiece", "rightPiece"):
            zp = objs.get(zobj.get(side_key), {})
            zcp_id = zp.get("clothPiece")
            pat = objs.get(zp.get("patch"), {})
            if not (isinstance(zcp_id, int) and zcp_id in piece_id_to_idx and zcp_id in piece_2d_cache and pat):
                continue
            pgm_ref = (pat.get("geoMesh") or {}).get("geoMeshData")
            if not pgm_ref or pgm_ref.get("size", 0) < 48:
                continue
            pgm = _parse_geomesh_v6(sbin[int(pgm_ref["offset"]) : int(pgm_ref["offset"]) + int(pgm_ref["size"])])
            if pgm["nv"] == 0 or pgm["nf"] == 0:
                continue
            host_pos2d, host_tri = piece_2d_cache[zcp_id]
            p_pos2d = struct.unpack_from(f"<{pgm['nv']*3}f", pgm["pos_bytes"], 0)
            p_uvs = struct.unpack_from(f"<{pgm['nuv']*3}f", pgm["uv_bytes"], 0)
            bind_verts: List[int] = []
            bind_bary: List[float] = []
            uv2_vals: List[float] = []
            for vi in range(pgm["nv"]):
                fv, bw = _point_bary_in_2d_mesh(p_pos2d[vi * 3], p_pos2d[vi * 3 + 1], host_pos2d, host_tri)
                bind_verts.extend(fv)
                bind_bary.extend(bw)
                uv2_vals.append(p_uvs[vi * 3] if vi * 3 < len(p_uvs) else 0.0)
                uv2_vals.append(p_uvs[vi * 3 + 1] if vi * 3 + 1 < len(p_uvs) else 0.0)
            zipper_patches_meta.append(
                {
                    "id": pat.get("_id"),
                    "name": pat.get("_name") or f"ZipperPatch_{side_key}",
                    "hostPieceIdx": piece_id_to_idx[zcp_id],
                    "nv": pgm["nv"],
                    "nf": pgm["nf"],
                    "material": teeth_mat,
                    "buffers": {
                        "bindVerts": packer.add(struct.pack(f"<{len(bind_verts)}I", *bind_verts)),
                        "bindBary": packer.add(struct.pack(f"<{len(bind_bary)}f", *bind_bary)),
                        "uv": packer.add(struct.pack(f"<{len(uv2_vals)}f", *uv2_vals)),
                        "tri": packer.add(pgm["tri_pos_bytes"]),
                    },
                }
            )

        # Extract Slider & Puller 3D hardware anchored along host zipper tape seam edge
        on_left = bool(zprop.get("isSliderOnLeft", True))
        host_zp = objs.get(zobj.get("leftPiece" if on_left else "rightPiece"), {})
        host_cp_id = host_zp.get("clothPiece")
        if isinstance(host_cp_id, int) and host_cp_id in piece_id_to_idx and host_cp_id in piece_2d_cache:
            host_pos2d, host_tri = piece_2d_cache[host_cp_id]
            xs = host_pos2d[0::3]
            ys = host_pos2d[1::3]
            min_y, max_y = min(ys), max(ys)
            inner_x = max(xs) if on_left else min(xs)
            ratio = max(0.0, min(1.0, float(zprop.get("sliderRatioOnEdge", 1.0))))
            if zprop.get("reverseZipDirection"):
                ratio = 1.0 - ratio
            anchor_y = min_y + (max_y - min_y) * ratio
            # Sample anchor point and a point 5 mm below along the zipper edge to compute exact tangent direction
            a_fv, a_bw = _point_bary_in_2d_mesh(inner_x, anchor_y, host_pos2d, host_tri)
            dy_step = -5.0 if anchor_y - 5.0 >= min_y else 5.0
            t_fv, t_bw = _point_bary_in_2d_mesh(inner_x, anchor_y + dy_step, host_pos2d, host_tri)

            slider_obj = objs.get(zstyle.get("slider"), {})
            puller_obj = objs.get(zstyle.get("puller"), {})
            connect_pt = slider_obj.get("connectPoint") or [0.0, -7.36, 4.19]

            hw_parts = []
            for part_name, part_obj, mat_ids, local_off in (
                ("slider", slider_obj, zcw.get("sliderMaterials") or [], [0.0, 0.0, 0.0]),
                ("puller", puller_obj, zcw.get("pullerMaterials") or [], [float(c) for c in connect_pt[:3]]),
            ):
                ms = objs.get(part_obj.get("modelStyle"), {})
                dms = ms.get("dynamicMeshs") or []
                if not dms:
                    continue
                dm = objs.get(dms[0], {})
                hgm_ref = (dm.get("geoMesh") or {}).get("geoMeshData")
                if not hgm_ref or hgm_ref.get("size", 0) < 48:
                    continue
                hgm = _parse_geomesh_v6(sbin[int(hgm_ref["offset"]) : int(hgm_ref["offset"]) + int(hgm_ref["size"])])
                if hgm["nv"] == 0 or hgm["nf"] == 0:
                    continue
                mid = mat_ids[0] if mat_ids and isinstance(mat_ids[0], int) else None
                hmat = _extract_material(objs, mid, zip_names)
                if mid is None:
                    hmat["color"] = [0.78, 0.80, 0.84, 1.0]
                    hmat["metalness"] = 0.8
                    hmat["roughness"] = 0.28
                hw_parts.append(
                    {
                        "name": f"{zobj.get('_name', 'Zipper')}_{part_name}",
                        "nv": hgm["nv"],
                        "nf": hgm["nf"],
                        "localOffsetMm": local_off,
                        "material": hmat,
                        "buffers": {
                            "pos": packer.add(hgm["pos_bytes"]),
                            "tri": packer.add(hgm["tri_pos_bytes"]),
                        },
                    }
                )
            if hw_parts:
                zipper_hardware_meta.append(
                    {
                        "id": zid,
                        "name": zobj.get("_name") or f"Zipper_{zid}",
                        "hostPieceIdx": piece_id_to_idx[host_cp_id],
                        "anchorVerts": a_fv,
                        "anchorBary": a_bw,
                        "tangentVerts": t_fv,
                        "tangentBary": t_bw,
                        "tangentSign": -1.0 if dy_step < 0 else 1.0,
                        "parts": hw_parts,
                    }
                )

    has_avatar = bool(root.get("avatars"))
    avatar_name = ""
    if has_avatar:
        av = objs.get(root["avatars"][0], {})
        avatar_name = av.get("_name") or "Avatar"

    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)

    meta = {
        "format": "style3d-sproj-lite-v3",
        "fileName": display_name or proj.get("_fileName") or "Garment",
        "garmentName": garment.get("_name") or proj.get("_fileName") or "Garment",
        "appVersion": proj.get("_appVersion") or "",
        "saveTime": proj.get("_saveTime") or "",
        "parseMs": elapsed_ms,
        "pieceCount": len(pieces_meta),
        "buttonCount": len(buttons_meta),
        "zipperPatchCount": len(zipper_patches_meta),
        "zipperHardwareCount": len(zipper_hardware_meta),
        "totalVerts": total_verts,
        "totalTris": total_tris,
        "hasAvatar": has_avatar,
        "avatarName": avatar_name,
        "simInfo": {
            "animState": int(root.get("animState", 0) or 0),
            "simulationType": int(root.get("simulationType", 0) or 0),
            "seamPairs": len(garment.get("connectPairs") or []),
            "animationFrames": len(root.get("animationRecords") or []),
        },
        "fabrics": fabrics_meta,
        "colorways": colorways,
        "activeColorway": active_cw_idx,
        "pieces": pieces_meta,
        "buttonMeshes": button_meshes_meta,
        "buttons": buttons_meta,
        "zipperPatches": zipper_patches_meta,
        "zipperHardware": zipper_hardware_meta,
    }

    result = packer.pack_with_header(meta)
    del proj, objs, sbin
    gc.collect()
    return result


_AVATAR_TAPE_KEYS = {
    "Height": "height", "Bust": "bust", "Waist": "waist", "Under Hip": "hip",
    "Shoulder Width": "shoulder", "Arm Length": "arm_length", "Neck": "neck",
}


def _read_avatar_tapes(objects, avatar, mesh, matrix):
    """Evaluate the saved measurement paths on their original body mesh."""
    component = objects.get(avatar.get("measureComponent"), {})
    positions = list(struct.iter_unpack("<3f", mesh["pos_bytes"]))
    faces = list(struct.iter_unpack("<3I", mesh["tri_pos_bytes"]))
    result = {}
    for reference in component.get("avatarMeasures") or []:
        tape = objects.get(reference, {})
        key = _AVATAR_TAPE_KEYS.get(tape.get("_name"))
        if not key:
            continue
        path = objects.get(tape.get("avatarGeodic"), {})
        points = []
        for point_id in path.get("discretePoints") or []:
            point = objects.get(point_id, {})
            face_id, weights = point.get("faceId"), point.get("barycentric")
            if not (isinstance(face_id, int) and 0 <= face_id < len(faces)
                    and isinstance(weights, list) and len(weights) == 3):
                break
            indices = faces[face_id]
            if max(indices) >= len(positions):
                break
            xyz = [sum(positions[index][axis] * weight for index, weight in zip(indices, weights))
                   for axis in range(3)]
            points.append(tuple(sum(matrix[axis + 4 * j] * xyz[j] for j in range(3)) + matrix[axis + 12]
                                for axis in range(3)))
        if len(points) != len(path.get("discretePoints") or []) or len(points) < 2:
            continue
        if not all(math.isfinite(coordinate) for point in points for coordinate in point):
            continue
        low_y, high_y = min(point[1] for point in points), max(point[1] for point in points)
        length = high_y - low_y if key == "height" else sum(math.dist(a, b) for a, b in zip(points, points[1:]))
        if not 0 < length < 4000:
            continue
        record = {"mm": round(length, 2)}
        if key in ("bust", "waist", "hip", "neck"):
            if math.dist(points[0], points[-1]) > 2:
                continue
            if high_y - low_y <= 3:
                record["sectionYmm"] = round((high_y + low_y) / 2, 2)
        result[key] = record
    return result


def parse_sproj_avatar(source: Union[str, bytes, BinaryIO], include_accessories: bool = False) -> bytes:
    """Lazy-load avatar body mesh (type 0) and optionally hair/shoes (type 1, 2)."""
    t0 = time.perf_counter()
    with _open_zip(source) as zf:
        proj, objs, sbin, _ = _load_project_and_sbin(zf)

    root = objs.get(1) or next((o for o in objs.values() if "avatars" in o), {})
    packer = BinaryPacker()
    meshes_meta: List[Dict[str, Any]] = []

    avatar_ids = root.get("avatars") or []
    avatar_name = ""
    avatar_tapes = {}
    for aid in avatar_ids:
        av = objs.get(aid, {})
        tr_obj = objs.get(av.get("transform"), {})
        av_mat = tr_obj.get("matrix")
        if not (isinstance(av_mat, list) and len(av_mat) == 16):
            av_mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

        body_ids = [smid for smid in av.get("currentSkinnedMeshes") or []
                    if objs.get(smid, {}).get("type", 0) == 0]
        for smid in av.get("currentSkinnedMeshes") or []:
            sm = objs.get(smid, {})
            sm_type = int(sm.get("type", 0))
            if not include_accessories and sm_type != 0:
                continue
            dm = objs.get(sm.get("mesh"), {})
            gm_ref = (dm.get("geoMesh") or {}).get("geoMeshData")
            if not gm_ref or gm_ref.get("size", 0) < 48:
                continue
            gm = _parse_geomesh_v6(sbin[int(gm_ref["offset"]) : int(gm_ref["offset"]) + int(gm_ref["size"])])
            if gm["nv"] == 0 or gm["nf"] == 0:
                continue

            if len(avatar_ids) == 1 and sm_type == 0:
                avatar_name = str(av.get("_name") or "")
                if len(body_ids) == 1:
                    try:
                        avatar_tapes = _read_avatar_tapes(objs, av, gm, av_mat)
                    except (TypeError, ValueError, struct.error):
                        pass
            pos_slice = packer.add(gm["pos_bytes"])
            tri_slice = packer.add(gm["tri_pos_bytes"])
            meshes_meta.append(
                {
                    "id": smid,
                    "name": sm.get("_name") or f"AvatarMesh_{smid}",
                    "type": sm_type,
                    "nv": gm["nv"],
                    "nf": gm["nf"],
                    "matrix": [float(x) for x in av_mat],
                    "buffers": {"pos": pos_slice, "tri": tri_slice},
                }
            )

    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)
    meta = {"format": "style3d-avatar-lite-v1", "parseMs": elapsed_ms, "meshes": meshes_meta,
            "avatarName": avatar_name, "avatarCount": len(avatar_ids), "avatarTapes": avatar_tapes}
    result = packer.pack_with_header(meta)
    del proj, objs, sbin
    gc.collect()
    return result


def read_sproj_texture(source: Union[str, bytes, BinaryIO], tex_name: str) -> Optional[Tuple[bytes, str]]:
    """Read a single texture straight from the .sproj ZIP without extracting anything to disk."""
    with _open_zip(source) as zf:
        if tex_name not in zf.namelist():
            return None
        data = zf.read(tex_name)
    low = tex_name.lower()
    if low.endswith(".png"):
        mime = "image/png"
    elif low.endswith((".jpg", ".jpeg")):
        mime = "image/jpeg"
    elif low.endswith(".webp"):
        mime = "image/webp"
    else:
        mime = "application/octet-stream"
    return data, mime


if __name__ == "__main__":
    import sys

    if len(sys.argv) < 2:
        print("Usage: python3 sproj_parser.py [--garment|--avatar|--avatar-acc] <file.sproj|-> [display_name]", file=sys.stderr)
        sys.exit(1)

    mode = "summary"
    args = sys.argv[1:]
    if args[0] in ("--garment", "--avatar", "--avatar-acc"):
        mode = args[0]
        args = args[1:]

    target = args[0]
    disp = args[1] if len(args) > 1 else ("" if target == "-" else os.path.basename(target))
    src: Union[str, bytes] = sys.stdin.buffer.read() if target == "-" else target

    if mode == "--garment":
        sys.stdout.buffer.write(parse_sproj_garment(src, disp))
    elif mode == "--avatar":
        sys.stdout.buffer.write(parse_sproj_avatar(src, include_accessories=False))
    elif mode == "--avatar-acc":
        sys.stdout.buffer.write(parse_sproj_avatar(src, include_accessories=True))
    else:
        blob = parse_sproj_garment(src, disp)
        hlen = struct.unpack_from("<I", blob, 0)[0]
        hdr = json.loads(blob[4 : 4 + hlen])
        print(
            f"Parsed {hdr['fileName']}: {hdr['pieceCount']} pieces, {hdr['buttonCount']} buttons, "
            f"{hdr['totalVerts']} verts, {hdr['totalTris']} tris, "
            f"parse={hdr['parseMs']} ms, compact bundle={len(blob)/1024:.1f} KB"
        )
