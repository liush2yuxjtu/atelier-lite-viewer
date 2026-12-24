#!/usr/bin/env python3
"""Open CLO3D DXF in ET CAD Learning Edition without changing the source DXF."""

from __future__ import annotations

import argparse
import base64
import datetime
import gzip
import hashlib
import io
import json
import math
import mmap
import os
import re
import shlex
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import urllib.parse
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

# ---------------------------------------------------------------------------
# Constants & Safety Bounds
# ---------------------------------------------------------------------------

MAX_DXF_BYTES = 16 * 1024 * 1024
MAX_SEGMENTS = 200_000
_SAFE_STEM_RE = re.compile(r"[^A-Za-z0-9._-]+")

ET_MAGIC_EDU = b"\xff\x7a\xc4\x00"

# Standard AAMA/ASTM DXF layer -> ET CAD RGB line colors
AAMA_LAYER_RGB: Dict[str, Tuple[int, int, int]] = {
    "1": (255, 255, 0),    # Boundary / cut outline (yellow)
    "14": (255, 128, 0),   # Sew line (orange)
    "7": (0, 255, 0),      # Grainline (green)
    "8": (0, 255, 255),    # Internal line / dart (cyan)
    "4": (255, 0, 255),    # Notch (magenta)
    "11": (0, 220, 255),   # Internal cutout (light cyan)
    "13": (180, 180, 180), # Drill / reference mark (gray)
    "19": (255, 255, 255), # Text / annotation (white)
}

# Fixed 40 material slots in ET classic/PSV project header
_ET_MATERIAL_SLOTS: Tuple[str, ...] = tuple(
    [f"面{c}" for c in "ABCDEFGHIJ"]
    + [f"里{c}" for c in "ABCDEFGHIJ"]
    + [f"衬{c}" for c in "ABCDEFGHIJ"]
    + [f"实样{c}" for c in "ABCDEFGHIJ"]
)
_ET_ALPHA_SIZES: Tuple[str, ...] = ("2S", "S", "M", "L", "XL", "2XL")
_ET_NUM_SIZES: Tuple[str, ...] = ("34", "36", "38", "40", "42", "44")


# ---------------------------------------------------------------------------
# Pure-Stdlib AAMA/ASTM DXF Parser
# ---------------------------------------------------------------------------

def _safe_float(val: str, default: float = 0.0) -> float:
    try:
        v = float(val)
        return v if math.isfinite(v) else default
    except ValueError:
        return default


def _safe_int(val: str, default: int = 0) -> int:
    try:
        return int(float(val))
    except (ValueError, OverflowError):
        return default


def _arc_points(
    cx: float,
    cy: float,
    r: float,
    start_deg: float,
    end_deg: float,
    steps: int = 20,
) -> List[Tuple[float, float]]:
    if r <= 1e-6:
        return []
    sweep = (end_deg - start_deg) % 360.0
    if sweep <= 1e-6:
        sweep = 360.0
    n = max(6, int(round(steps * sweep / 90.0)))
    pts: List[Tuple[float, float]] = []
    for k in range(n + 1):
        ang = math.radians(start_deg + sweep * (k / n))
        pts.append((cx + r * math.cos(ang), cy + r * math.sin(ang)))
    return pts


def parse_dxf_geometry(dxf_bytes: bytes) -> Dict[str, Any]:
    """Parse AAMA/ASTM DXF (BLOCKS + INSERT + ENTITIES) into polylines and text annotations."""
    if len(dxf_bytes) > MAX_DXF_BYTES or b"\0" in dxf_bytes:
        raise ValueError("请选择 16 MiB 以内的文本 DXF 纸样。")
    try:
        text = dxf_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = dxf_bytes.decode("gb18030", errors="replace")
    raw_lines = text.splitlines()
    if len(raw_lines) < 6 or len(raw_lines) % 2 or [line.strip() for line in raw_lines[-2:]] != ["0", "EOF"]:
        raise ValueError("DXF 文件不完整。")
    pairs: List[Tuple[str, str]] = []
    i = 0
    total_lines = len(raw_lines)
    while i + 1 < total_lines:
        pairs.append((raw_lines[i].strip(), raw_lines[i + 1].strip()))
        i += 2

    polylines: List[Tuple[str, List[Tuple[float, float]]]] = []
    texts: List[Tuple[float, float, str]] = []
    blocks = {}
    inserts = []

    insunits: Optional[int] = None
    in_header = False
    in_blocks = False
    in_entities = False
    cur_block: Optional[str] = None
    block_origin = (0.0, 0.0)
    cur_block_polys: List[Tuple[str, List[Tuple[float, float]]]] = []
    cur_block_texts: List[Tuple[float, float, str]] = []

    idx = 0
    n = len(pairs)
    while idx < n:
        code, val = pairs[idx]
        if code == "0" and val == "SECTION":
            if idx + 1 < n and pairs[idx + 1][0] == "2":
                sec = pairs[idx + 1][1].upper()
                in_header = sec == "HEADER"
                in_blocks = sec == "BLOCKS"
                in_entities = sec == "ENTITIES"
            idx += 1
            continue
        if code == "0" and val == "ENDSEC":
            in_header = in_blocks = in_entities = False
            cur_block = None
            idx += 1
            continue

        if in_header and code == "9" and val.upper() == "$INSUNITS":
            if idx + 1 < n and pairs[idx + 1][0] == "70":
                insunits = _safe_int(pairs[idx + 1][1], 0)
            idx += 1
            continue

        if in_blocks and code == "0" and val == "BLOCK":
            cur_block = None
            bx = by = 0.0
            cur_block_polys = []
            cur_block_texts = []
            idx += 1
            while idx < n and pairs[idx][0] != "0":
                if pairs[idx][0] == "2":
                    cur_block = pairs[idx][1]
                elif pairs[idx][0] == "10":
                    bx = _safe_float(pairs[idx][1])
                elif pairs[idx][0] == "20":
                    by = _safe_float(pairs[idx][1])
                idx += 1
            block_origin = (bx, by)
            continue

        if in_blocks and code == "0" and val == "ENDBLK":
            if cur_block is not None:
                blocks[cur_block] = (block_origin, cur_block_polys, cur_block_texts)
            cur_block = None
            idx += 1
            continue

        if (in_blocks and cur_block is not None) or in_entities:
            tp = cur_block_polys if (in_blocks and cur_block is not None) else polylines
            tt = cur_block_texts if (in_blocks and cur_block is not None) else texts
            if code == "0" and val in {"SPLINE", "ELLIPSE", "INSERT"} and (val != "INSERT" or in_blocks):
                raise ValueError(f"ET CAD 预览暂不支持此 DXF 图元（{val}）。")

            if code == "0" and val == "POLYLINE":
                layer = "1"
                closed = False
                pts: List[Tuple[float, float]] = []
                idx += 1
                while idx < n:
                    c, v = pairs[idx]
                    if c == "0":
                        if v == "VERTEX":
                            vx: Optional[float] = None
                            vy: Optional[float] = None
                            idx += 1
                            while idx < n and pairs[idx][0] != "0":
                                vc, vv = pairs[idx]
                                if vc == "10":
                                    vx = _safe_float(vv)
                                elif vc == "20":
                                    vy = _safe_float(vv)
                                elif vc == "42" and _safe_float(vv):
                                    raise ValueError("请选择将曲线输出为折线的 DXF 纸样。")
                                idx += 1
                            if vx is not None and vy is not None:
                                pts.append((vx, vy))
                            continue
                        if v == "SEQEND":
                            idx += 1
                            break
                        break
                    else:
                        if c == "8":
                            layer = v
                        elif c == "70":
                            closed = bool(_safe_int(v) & 1)
                    idx += 1
                if len(pts) >= 2:
                    if closed and pts[0] != pts[-1]:
                        pts.append(pts[0])
                    tp.append((layer, pts))
                continue

            if code == "0" and val == "LWPOLYLINE":
                layer = "1"
                closed = False
                pts = []
                cx: Optional[float] = None
                idx += 1
                while idx < n and pairs[idx][0] != "0":
                    c, v = pairs[idx]
                    if c == "8":
                        layer = v
                    elif c == "70":
                        closed = bool(_safe_int(v) & 1)
                    elif c == "10":
                        cx = _safe_float(v)
                    elif c == "20" and cx is not None:
                        pts.append((cx, _safe_float(v)))
                        cx = None
                    elif c == "42" and _safe_float(v):
                        raise ValueError("请选择将曲线输出为折线的 DXF 纸样。")
                    idx += 1
                if len(pts) >= 2:
                    if closed and pts[0] != pts[-1]:
                        pts.append(pts[0])
                    tp.append((layer, pts))
                continue

            if code == "0" and val == "LINE":
                layer = "1"
                x1 = y1 = x2 = y2 = None
                idx += 1
                while idx < n and pairs[idx][0] != "0":
                    c, v = pairs[idx]
                    if c == "8":
                        layer = v
                    elif c == "10":
                        x1 = _safe_float(v)
                    elif c == "20":
                        y1 = _safe_float(v)
                    elif c == "11":
                        x2 = _safe_float(v)
                    elif c == "21":
                        y2 = _safe_float(v)
                    idx += 1
                if None not in (x1, y1, x2, y2):
                    tp.append((layer, [(float(x1), float(y1)), (float(x2), float(y2))]))
                continue

            if code == "0" and val in ("ARC", "CIRCLE"):
                layer = "1"
                acx = acy = ar = 0.0
                a1 = 0.0
                a2 = 360.0
                idx += 1
                while idx < n and pairs[idx][0] != "0":
                    c, v = pairs[idx]
                    if c == "8":
                        layer = v
                    elif c == "10":
                        acx = _safe_float(v)
                    elif c == "20":
                        acy = _safe_float(v)
                    elif c == "40":
                        ar = _safe_float(v)
                    elif c == "50":
                        a1 = _safe_float(v)
                    elif c == "51":
                        a2 = _safe_float(v)
                    idx += 1
                apts = _arc_points(acx, acy, ar, a1, a2)
                if len(apts) >= 2:
                    tp.append((layer, apts))
                continue

            if code == "0" and val == "POINT":
                layer = "4"
                px: Optional[float] = None
                py: Optional[float] = None
                idx += 1
                while idx < n and pairs[idx][0] != "0":
                    c, v = pairs[idx]
                    if c == "8":
                        layer = v
                    elif c == "10":
                        px = _safe_float(v)
                    elif c == "20":
                        py = _safe_float(v)
                    idx += 1
                if px is not None and py is not None and layer in {"4", "13"}:
                    tp.append((layer, [(px, py)]))
                continue

            if code == "0" and val in ("TEXT", "MTEXT"):
                tx = ty = 0.0
                txt = ""
                idx += 1
                while idx < n and pairs[idx][0] != "0":
                    c, v = pairs[idx]
                    if c == "10":
                        tx = _safe_float(v)
                    elif c == "20":
                        ty = _safe_float(v)
                    elif c == "1":
                        txt = v.strip()
                    idx += 1
                if txt:
                    tt.append((tx, ty, txt))
                continue

            if in_entities and code == "0" and val == "INSERT":
                bname: Optional[str] = None
                ix = iy = 0.0
                sx = sy = 1.0
                rot_deg = 0.0
                idx += 1
                while idx < n and pairs[idx][0] != "0":
                    c, v = pairs[idx]
                    if c == "2":
                        bname = v
                    elif c == "10":
                        ix = _safe_float(v)
                    elif c == "20":
                        iy = _safe_float(v)
                    elif c == "41":
                        sx = _safe_float(v, 1.0)
                    elif c == "42":
                        sy = _safe_float(v, 1.0)
                    elif c == "50":
                        rot_deg = _safe_float(v, 0.0)
                    elif c in ("70", "71") and _safe_int(v) > 1:
                        raise ValueError("ET CAD 预览暂不支持阵列 INSERT。")
                    idx += 1
                if bname:
                    inserts.append((bname, ix, iy, sx, sy, rot_deg))
                continue

        idx += 1

    # Fallback: if ENTITIES had no INSERTs but BLOCKS has geometry, include blocks directly
    if not inserts and not polylines:
        for bname, (_, bp, bt) in blocks.items():
            if bname.startswith("*"):
                continue
            polylines.extend(bp)
            texts.extend(bt)

    point_count = sum(len(points) for _, points in polylines)
    for bname, ix, iy, sx, sy, rot_deg in inserts:
        if bname not in blocks:
            raise ValueError("DXF 的 INSERT 缺少对应版片。")
        (bx, by), bp, bt = blocks[bname]
        point_count += sum(len(points) for _, points in bp)
        if point_count > MAX_SEGMENTS:
            raise ValueError("DXF 的版片点数超过 ET CAD 预览上限。")
        rad = math.radians(rot_deg)
        ca, sa = math.cos(rad), math.sin(rad)

        def transform(px: float, py: float) -> Tuple[float, float]:
            x = (px - bx) * sx
            y = (py - by) * sy
            return (x * ca - y * sa + ix, x * sa + y * ca + iy)

        for layer, points in bp:
            polylines.append((layer, [transform(x, y) for x, y in points]))
        for tx, ty, annotation in bt:
            nx, ny = transform(tx, ty)
            texts.append((nx, ny, annotation))

    all_pts = [p for _, pts in polylines for p in pts]
    if not all_pts or point_count > MAX_SEGMENTS:
        raise ValueError("DXF 没有可显示的纸样或超过预览上限。")

    xs = [p[0] for p in all_pts]
    ys = [p[1] for p in all_pts]

    # CLO AAMA files without $INSUNITS declare their units in a TEXT entity.
    units = next((t.partition(":")[2].strip() for _, _, t in texts if t.upper().startswith("UNITS:")), "").upper()
    aama_units = {"METRIC": 0.1, "ENGLISH": 2.54, "IMPERIAL": 2.54}
    cad_units = {1: 2.54, 2: 30.48, 4: 0.1, 5: 1.0, 6: 100.0}
    scale = cad_units.get(insunits) if insunits else aama_units.get(units, 0.1)
    if scale is None:
        raise ValueError("ET CAD 预览不支持此 DXF 单位。")

    # Estimate piece count from outer boundary loops (layer "1") or blocks
    boundary_count = sum(1 for lay, pts in polylines if lay == "1" and len(pts) >= 4)
    piece_count = boundary_count

    return {
        "polylines": polylines,
        "texts": texts,
        "scale_to_cm": scale,
        "piece_count": piece_count,
        "bbox_cm": [
            min(xs) * scale,
            min(ys) * scale,
            max(xs) * scale,
            max(ys) * scale,
        ],
    }


# ---------------------------------------------------------------------------
# Pure-Stdlib ET CAD Binary Encoder (`.edu` Learning Edition / `.prj` Classic)
# ---------------------------------------------------------------------------

def _u16_utf8(s: str) -> bytes:
    raw = (s or "").encode("utf-8")
    if len(raw) > 65535:
        raw = raw[:65535]
    return struct.pack("<H", len(raw)) + raw


def _build_et_header(
    *,
    style_name: str = "LiteViewer_DXF",
    base_size: str = "38",
    timestamp_sec: Optional[int] = None,
) -> bytes:
    """Encode the Learning Edition project header with length-prefixed metadata."""
    ts = int(time.time() if timestamp_sec is None else timestamp_sec) & 0xFFFFFFFF
    now = datetime.datetime.now()
    date_str = now.strftime("%Y-%m-%d")  # fixed 10 chars
    dt_str = f"{now.year}/{now.month}/{now.day}/{now.hour}/{now.minute:02d}"

    buf = bytearray()

    # 0x0000..0x0052: fixed binary prologue
    buf += ET_MAGIC_EDU
    buf += b"\x00\x00\x40\x40"
    buf += b"\x00\x00\x00\x00"
    buf += struct.pack("<H", 2) + b"PD"
    buf += b"\x00\x00"
    buf += _u16_utf8(date_str)
    buf += b"\xf6\x89\x01\x00\x00\x00\x00\x00"
    buf += struct.pack("<II", 2, 2)
    buf += b"\x00" * 9
    buf += b"\x32\x00\x00\x00"
    buf += struct.pack("<I", ts)
    buf += b"\xff\xff\xff\x01"
    buf += b"\x00" * 16

    # Metadata strings block (season, style_name, creator, timestamp, base_size, remark, size_summary)
    buf += _u16_utf8("无季节")
    buf += _u16_utf8(style_name[:48] or "DXF")
    buf += _u16_utf8("")
    buf += _u16_utf8(dt_str)
    buf += _u16_utf8(base_size)
    buf += _u16_utf8("")
    buf += _u16_utf8(f"{base_size} 总数: 1")
    buf += b"\x00"

    # 40 fabric / material slot labels
    for slot in _ET_MATERIAL_SLOTS:
        buf += _u16_utf8(slot)

    # Size group 1 (alpha sizes: 2S..2XL) in fixed 110-byte slot
    buf += b"\x01"
    buf += b"\x00" * 17
    alpha_block = bytearray()
    for sz in _ET_ALPHA_SIZES:
        alpha_block += _u16_utf8(sz)
    buf += alpha_block
    buf += b"\x00" * (110 - len(alpha_block))

    # Size group 2 (numeric sizes: 34..44) + zero-padded table (398 bytes total)
    num_block = bytearray()
    for sz in _ET_NUM_SIZES:
        num_block += _u16_utf8(sz)
    buf += num_block
    buf += b"\x00" * (398 - len(num_block))

    # View/canvas settings trailer before curve count
    buf += struct.pack("<III", 50, 1, 0)
    buf += struct.pack("<I", 2)
    buf += b"\x00"
    buf += struct.pack("<II", 9, 9)
    buf += b"\xf6\x89\x01"
    buf += b"\x00" * 37
    buf += struct.pack("<III", 1, 1, ts)
    buf += b"\x00\x00\x00\x00"
    buf += b"\xfb\xc4\x02"
    buf += struct.pack("<f", 1.0)
    buf += b"\x00\x00\x00\x00"
    buf += b"\x01"
    buf += _u16_utf8(base_size)
    buf += struct.pack("<I", 9)

    return bytes(buf)


def dxf_to_et_binary(
    dxf_bytes: bytes,
    *,
    style_name: str = "LiteViewer_DXF",
) -> Tuple[bytes, Dict[str, Any]]:
    """Encode the visible AAMA/ASTM geometry as an ET CAD .edu drawing."""
    parsed = parse_dxf_geometry(dxf_bytes)
    polylines = parsed["polylines"]
    raw_texts = parsed["texts"]
    scale = parsed["scale_to_cm"]
    min_x, min_y, max_x, max_y = parsed["bbox_cm"]
    cx = (min_x + max_x) * 0.5
    cy = (min_y + max_y) * 0.5

    segs = []
    seen = set()
    for lay, pts in polylines:
        cm_pts = [(x * scale - cx, y * scale - cy) for x, y in pts]
        rgb = AAMA_LAYER_RGB.get(lay, (255, 255, 255))
        if len(cm_pts) == 1:
            x, y = cm_pts[0]
            segs.extend([(rgb, (x - 0.2, y), (x + 0.2, y)), (rgb, (x, y - 0.2), (x, y + 0.2))])
        for a, b in zip(cm_pts, cm_pts[1:]):
            edge = (min(a, b), max(a, b))
            if a != b and edge not in seen:
                seen.add(edge)
                segs.append((rgb, a, b))
    if not segs or len(segs) > MAX_SEGMENTS:
        raise ValueError("DXF 没有可显示的纸样线段或超过预览上限。")

    # CLO emits both a display label and a PIECE NAME tag. Draw one copy.
    piece_labels = {t.partition(":")[2].strip() for _, _, t in raw_texts if t.upper().startswith("PIECE NAME:")}
    metadata_keys = {
        "AUTHOR", "CREATION DATE", "CREATION TIME", "CURVE TOLERANCE", "GRADE RULE",
        "PRODUCT", "QUANTITY", "SAMPLE SIZE", "SIZE", "STYLE", "STYLE NAME", "UNITS", "VERSION",
    }
    et_texts = []
    source_size = ""
    for tx, ty, raw_t in raw_texts:
        key, _, value = raw_t.partition(":")
        key = key.strip().upper()
        if key == "SAMPLE SIZE" and re.fullmatch(r"[A-Za-z0-9._-]{1,12}", value.strip()):
            source_size = value.strip()
        if key in metadata_keys or raw_t in piece_labels:
            continue
        label = (value if key == "PIECE NAME" else raw_t).strip()[:64]
        if label:
            et_texts.append((tx * scale - cx, ty * scale - cy, label))

    ts = int(time.time()) & 0xFFFFFFFF
    buf = bytearray(_build_et_header(style_name=style_name, base_size=source_size or "BASE", timestamp_sec=ts))

    # 1. Curves / Lines section (exact 107-byte ET LINE records)
    buf += struct.pack("<I", len(segs))
    pts_records: List[Tuple[int, float, float, int, int]] = []  # (eid, x, y, parent_curve, ptype)
    eid_counter = 0xFDFD1000

    for si, (rgb, (x1, y1), (x2, y2)) in enumerate(segs, start=1):
        line_eid = eid_counter
        p1_eid = eid_counter + 1
        p2_eid = eid_counter + 2
        eid_counter += 3

        p1_idx = len(pts_records) + 1
        pts_records.append((p1_eid, x1, y1, si, 0x00))
        p2_idx = len(pts_records) + 1
        pts_records.append((p2_eid, x2, y2, si, 0x00))

        rgb_b = bytes(rgb)
        rec = bytearray()
        rec += struct.pack("<I", line_eid)
        rec += rgb_b + b"\x00\x00\x00"
        rec += struct.pack("<I", 2)  # entity_type = 2 (LINE)
        rec += b"\x00" * 8
        rec += rgb_b
        rec += struct.pack("<f", 1.0)
        rec += b"\x00" * 5
        rec += struct.pack("<ffI", x1, y1, 0)
        rec += struct.pack("<ffI", x2, y2, 0)
        rec += struct.pack("<III", 2, p1_idx, p2_idx)
        rec += b"\x00" * 8
        rec += struct.pack("<f", 1.0)
        rec += b"\x00" * 13
        rec += struct.pack("<II", ts, 0)
        rec += struct.pack("<f", -1.0)
        buf += rec

    # Add anchor points (ptype=0x0d) for text annotations
    text_anchor_indices: List[Tuple[int, int]] = []  # (text_eid, point_1based_idx)
    for x_cm, y_cm, _label in et_texts:
        text_eid = eid_counter
        anchor_eid = eid_counter + 1
        eid_counter += 2
        pt_idx = len(pts_records) + 1
        pts_records.append((anchor_eid, x_cm, y_cm, 0, 0x0D))
        text_anchor_indices.append((text_eid, pt_idx))

    # 2. Points section (exact 40-byte ET POINT records)
    buf += struct.pack("<I", len(pts_records))
    for peid, px, py, parent_curve, ptype in pts_records:
        prec = bytearray()
        prec += struct.pack("<II", 6, peid)
        prec += bytes((0x00, 0x00, 0xFF, 0x00, 0x00, ptype))
        prec += struct.pack("<ffII", px, py, 0, parent_curve)
        prec += b"\x00" * 6
        prec += struct.pack("<f", 0.25)
        buf += prec

    # 3. Three unused geometry counts (0, 0, 0)
    buf += struct.pack("<III", 0, 0, 0)

    # 4. Text annotations section
    buf += struct.pack("<I", len(et_texts))
    for (x_cm, y_cm, label), (text_eid, pt_idx) in zip(et_texts, text_anchor_indices):
        raw_lbl = label.encode("utf-8")
        box_w = max(8.0, min(60.0, len(label) * 2.2))
        font_h = 2.8
        trec = bytearray()
        trec += struct.pack("<I", text_eid)
        trec += b"\x00\x00\x00\x00"
        trec += b"\xff\xff\xff"  # white text
        trec += struct.pack("<f", 1.0)
        trec += b"\x00" * 5
        trec += struct.pack("<I", 1)
        trec += b"\x00"
        trec += struct.pack("<I", 1)  # 1 text line
        trec += struct.pack("<ffffffI", x_cm, y_cm, 1.0, 0.0, box_w, font_h, 0)
        trec += struct.pack("<H", len(raw_lbl)) + raw_lbl
        trec += struct.pack("<ff", x_cm, y_cm)
        trec += b"\x00" * 44
        trec += struct.pack("<Ii", pt_idx, -1)
        buf += trec

    # 5. ET project footer (164 zero bytes matching official ET_PSV `.edu`)
    buf += b"\x00" * 164

    meta = {
        "format": "edu",
        "piece_count": parsed["piece_count"],
        "segment_count": len(segs),
        "text_count": len(et_texts),
        "source_size": source_size or None,
        "scale_to_cm": scale,
        "width_cm": round(max_x - min_x, 2),
        "height_cm": round(max_y - min_y, 2),
        "bytes": len(buf),
    }
    return bytes(buf), meta


class EtUnavailable(RuntimeError):
    pass


def _wine_installation():
    prefix = Path(os.environ.get("ET_WINEPREFIX") or os.environ.get("WINEPREFIX") or Path.home() / "clo-wine/prefix")
    exe = prefix / "drive_c/ET_CAD/ETCOM_PSV.exe"
    wine = os.environ.get("ET_WINE_BIN") or "/opt/wine-devel/bin/wine"
    if not Path(wine).is_file():
        wine = shutil.which("wine")
    if not exe.is_file() or not wine:
        raise EtUnavailable("请在 Boat Wine 中安装 ET CAD 学习版。")
    return prefix, exe, wine


def _window_command(env, *args):
    return subprocess.run(args, env=env, check=True, capture_output=True, text=True, timeout=4).stdout


def _windows(env):
    windows = []
    for line in _window_command(env, "wmctrl", "-lpx").splitlines():
        fields = line.split(maxsplit=5)
        if len(fields) >= 5:
            wid, _, pid, window_class, _ = fields[:5]
            caption = fields[5] if len(fields) == 6 else ""
            windows.append((wid, pid, window_class.lower(), caption))
    return windows


def _wait_for_window(env, predicate, timeout=8):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        for window in _windows(env):
            if predicate(window):
                return window
        time.sleep(0.12)
    return None


def _open_in_window(env, main_window, win_path):
    wid, pid, _, _ = main_window
    existing = {row[0] for row in _windows(env) if row[1] == pid}
    _window_command(env, "xdotool", "windowactivate", "--sync", wid)
    _window_command(env, "xdotool", "key", "--clearmodifiers", "ctrl+o")
    dialog_titles = {"打开ET工程文件", "打开", "Open"}
    dialog = _wait_for_window(
        env, lambda row: row[0] not in existing and row[1] == pid and row[3] in dialog_titles, timeout=3,
    )
    if dialog is None:
        raise EtUnavailable("请完成 ET CAD 当前操作后重试。")
    _window_command(env, "xdotool", "windowactivate", "--sync", dialog[0])
    _window_command(env, "xdotool", "key", "--clearmodifiers", "alt+n", "ctrl+a")
    _window_command(env, "xdotool", "type", "--clearmodifiers", "--", win_path)
    _window_command(env, "xdotool", "key", "Return")


def open_dxf_in_et(dxf, filename=None):
    """Load an .edu copy in the active Boat Wine desktop and verify its window title."""
    if sys.platform != "linux":
        raise EtUnavailable("请在运行 ET CAD 的 Boat Wine 桌面打开。")
    import fcntl

    prefix, exe, wine = _wine_installation()
    if isinstance(dxf, Path):
        filename = dxf.name
        with dxf.open("rb") as source:
            dxf = source.read(MAX_DXF_BYTES + 1)
    filename = filename or "pattern.dxf"
    stem = _SAFE_STEM_RE.sub("_", Path(filename).stem).strip("._")[:48] or "pattern"
    digest = hashlib.sha256(dxf).hexdigest()
    edu, meta = dxf_to_et_binary(dxf, style_name=stem)
    stage = prefix / "drive_c/lite_viewer_et"
    stage.mkdir(mode=0o700, exist_ok=True)
    target = stage / f"{stem}_{digest[:12]}.edu"
    win_path = f"C:\\lite_viewer_et\\{target.name}"
    env = os.environ.copy()
    env.update(WINEPREFIX=str(prefix), LANG="zh_CN.UTF-8", LC_ALL="zh_CN.UTF-8")
    env.setdefault("DISPLAY", ":0")
    env.setdefault("WINEDLLOVERRIDES", "opengl32,glu32=b")
    env.setdefault("WINEDEBUG", "-all")

    with (stage / ".open.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise EtUnavailable("ET CAD 正在打开另一份纸样。请稍后重试。") from error

        try:
            project_caption = re.compile(r"(?:\[|\\)" + re.escape(target.name) + r"(?:\]|----)", re.I)

            def is_et(row):
                return row[3].startswith("BUYI_TECHNOLOGY") and "etcom_psv.exe" in row[2]

            def is_target(row):
                return is_et(row) and project_caption.search(row[3]) is not None

            windows = _windows(env)
            if already_open := next((row for row in windows if is_target(row)), None):
                _window_command(env, "xdotool", "windowactivate", "--sync", already_open[0])
                opened = already_open
            else:
                with tempfile.NamedTemporaryFile(dir=stage, suffix=".tmp", delete=False) as pending:
                    temporary = Path(pending.name)
                    try:
                        pending.write(edu)
                        pending.close()
                        temporary.replace(target)
                    finally:
                        temporary.unlink(missing_ok=True)
                if existing := next((row for row in windows if is_et(row)), None):
                    _open_in_window(env, existing, win_path)
                else:
                    with (stage / "et-launch.log").open("ab") as log:
                        subprocess.Popen([wine, str(exe), win_path], cwd=exe.parent, env=env,
                                         stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True)
                opened = _wait_for_window(env, is_target, timeout=12)
        except (OSError, subprocess.SubprocessError) as error:
            raise EtUnavailable("请在 ET CAD 所在的 Boat 桌面重试。") from error

        if opened is None:
            raise EtUnavailable("ET CAD 未确认打开纸样。请检查 ET CAD 窗口。")
        receipt = {"ok": True, "dxf_name": filename, "dxf_sha256": digest,
                   "et_file": str(target), "window_title": opened[3], **meta}
        (stage / "last-open.json").write_text(json.dumps(receipt, ensure_ascii=False) + "\n", encoding="utf-8")
        return receipt


def _script_contents(html, script_id, media_type, limit):
    # The two bakers emit these exact inert data tags. The reader never executes HTML.
    tags = (f'<script id="{script_id}" type="{media_type}">',
            f'<script type="{media_type}" id="{script_id}">')
    for tag in tags:
        marker = tag.encode("ascii")
        start = html.find(marker)
        if start >= 0:
            start += len(marker)
            end = html.find(b"</script>", start, start + limit + len(b"</script>"))
            if end >= 0:
                return html[start:end]
    raise ValueError("离线文件缺少可打开的 DXF 数据。")


def _unpack_dxf(packed, compressed):
    if compressed:
        with gzip.GzipFile(fileobj=io.BytesIO(packed)) as stream:
            packed = stream.read(MAX_DXF_BYTES + 1)
    if len(packed) > MAX_DXF_BYTES:
        raise ValueError("DXF 超过 16 MiB。")
    return packed


def _baked_dxf(path, pattern):
    with path.open("rb") as source, mmap.mmap(source.fileno(), 0, access=mmap.ACCESS_READ) as html:
        if pattern == "review":
            review = json.loads(_script_contents(html, "review-bundle", "application/json", 32 << 20))
            return _unpack_dxf(base64.b64decode(review["dxf"], validate=True), True), review["dxfName"]

        if not re.fullmatch(r"/files/(?:active|quarantine|review)/[A-Za-z0-9_-]{3,40}/[^/?#]+\.dxf", pattern, re.I):
            raise ValueError("离线纸样路径无效。")
        bundle = json.loads(_script_contents(html, "clo-baked-bundle", "application/json", 16 << 20))
        if bundle.get("format_version") != 2:
            raise ValueError("请用新版 Lite Viewer 重新生成离线文件。")
        blob_id = bundle["routes"][pattern]
        if not re.fullmatch(r"[0-9a-f]{16}", blob_id):
            raise ValueError("离线纸样数据无效。")
        blob = bundle["blobs"][blob_id]
        parts = blob["parts"]
        if blob.get("mime") != "application/dxf" or type(parts) is not int or not 1 <= parts <= 8:
            raise ValueError("离线纸样数据无效。")
        packed = bytearray()
        for index in range(parts):
            chunk = _script_contents(html, f"clo-blob-{blob_id}-{index}", "application/octet-stream", 4 << 20)
            packed.extend(base64.b64decode(chunk, validate=True))
            if len(packed) > MAX_DXF_BYTES:
                raise ValueError("DXF 超过 16 MiB。")
        dxf = _unpack_dxf(packed, blob["gz"])
        if hashlib.sha256(dxf).hexdigest()[:16] != blob_id:
            raise ValueError("离线 DXF 校验失败。")
        return dxf, urllib.parse.unquote(pattern.rsplit("/", 1)[1])


def open_baked_uri(uri):
    if len(uri) > 12_000:
        raise ValueError("离线文件地址过长。")
    link = urllib.parse.urlsplit(uri)
    if (link.scheme, link.netloc, link.path, link.fragment) != ("etdxf", "open-baked", "", ""):
        raise ValueError("ET CAD 只接受 Lite Viewer 的离线打开链接。")
    args = urllib.parse.parse_qs(link.query, strict_parsing=True, max_num_fields=2)
    if args.keys() != {"file", "pattern"}:
        raise ValueError("离线文件地址无效。")
    file_url = urllib.parse.urlsplit(args["file"][0])
    local_path = urllib.parse.unquote(file_url.path)
    path = Path(local_path)
    if (file_url.scheme != "file" or file_url.netloc or local_path.startswith("//")
            or file_url.query or file_url.fragment or not path.is_absolute()
            or path.suffix.lower() != ".html" or not path.is_file()):
        raise ValueError("请从 Boat 桌面打开保存的 HTML 文件。")
    return open_dxf_in_et(*_baked_dxf(path, args["pattern"][0]))


def install_protocol():
    if sys.platform != "linux":
        raise EtUnavailable("此 ET CAD 连接器适用于 Boat Wine。")
    data_home = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local/share")
    apps = data_home / "applications"
    apps.mkdir(parents=True, exist_ok=True)
    wrapper = data_home / "lite-viewer-et-open"
    state = Path(os.environ.get("XDG_STATE_HOME") or Path.home() / ".local/state") / "lite-viewer-et"
    state.mkdir(parents=True, mode=0o700, exist_ok=True)
    command = shlex.join([sys.executable, str(Path(__file__).resolve()), "--uri"])
    log = shlex.quote(str(state / "open.log"))
    wrapper.write_text(f'#!/bin/sh\nexec {command} "$1" >>{log} 2>&1\n', encoding="utf-8")
    wrapper.chmod(0o700)
    desktop = apps / "etdxf-handler.desktop"
    # The generic xdg-open launcher uses which on the first word of Exec.
    executable = str(wrapper)
    if not re.fullmatch(r"[A-Za-z0-9_./-]+", executable):
        escaped = executable.replace("%", "%%").replace('"', '\\"')
        executable = f'"{escaped}"'
    desktop.write_text("[Desktop Entry]\nType=Application\nName=Lite Viewer ET CAD\n"
                       f"Exec={executable} %u\nNoDisplay=true\nMimeType=x-scheme-handler/etdxf;\n", encoding="utf-8")
    subprocess.run(["xdg-mime", "default", desktop.name, "x-scheme-handler/etdxf"], check=True)
    default = subprocess.check_output(["xdg-mime", "query", "default", "x-scheme-handler/etdxf"], text=True).strip()
    if default != desktop.name:
        raise EtUnavailable("系统未采用 Lite Viewer 的 ET CAD 打开程序。")
    return {"handler": default, "desktop_file": str(desktop)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--install-protocol", action="store_true")
    action.add_argument("--uri")
    action.add_argument("--open", type=Path)
    options = parser.parse_args()
    try:
        if options.install_protocol:
            result = install_protocol()
        elif options.uri:
            result = open_baked_uri(options.uri)
        else:
            result = open_dxf_in_et(options.open)
    except (ValueError, OSError, EOFError, KeyError, TypeError, EtUnavailable, subprocess.SubprocessError) as error:
        message = str(error) if isinstance(error, (ValueError, EtUnavailable)) else "无法读取离线 DXF 或打开 ET CAD。"
        if options.uri and shutil.which("notify-send"):
            subprocess.run(["notify-send", "Lite Viewer · ET CAD", message], check=False, timeout=4)
        sys.exit(message)
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
