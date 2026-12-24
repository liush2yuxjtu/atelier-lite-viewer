#!/usr/bin/env python3
"""
Bake one or more CLO3D garments into a single 100% self-contained offline HTML file.

Features included offline (zero server, zero external CDN, works directly over `file://`):
  - Full interactive WebGL 3D garment + avatar viewer (Three.js + OrbitControls + GLTFExporter)
    with Textured / Clay / Pieces / Fit / Pressure / Stress / Strain / Air-Gap / Wrinkle /
    Normals / 2D⇄3D Morph / Explode / Wind Play / Live Point Probe / Export GLB
  - Full interactive 2D AAMA DXF CAD Pattern Blueprint Studio (role filters, layer toggles,
    pan/zoom, piece hover/click inspector, Export SVG, Export 2x PNG, Download real `.dxf`)
  - Design references + physical-sample photos and notes + 6-View Renders + Lightbox

Pure Python stdlib (uses macOS `sips` when available for compact JPEG image downscaling).
"""

from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import html
import json
import math
import mimetypes
import os
import re
import struct
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any, Dict, List, Optional, TextIO, Tuple

APP_ROOT = Path(__file__).resolve().parent
REPO_ROOT = APP_ROOT.parents[1]
PUBLIC_DIR = APP_ROOT / "public"
VENDOR_DIR = REPO_ROOT / "tools" / "style3d-lite-viewer" / "vendor"
BLOB_PART_BYTES = 3 * 1024 * 1024

if str(APP_ROOT) not in sys.path:
    sys.path.insert(0, str(APP_ROOT))
if __name__ == "__main__":
    sys.dont_write_bytecode = True

import server as viewer_server  # noqa: E402
from bake_preflight import estimate_bake, source_downloads  # noqa: E402


def _gz_b64(data: bytes, level: int = 6) -> str:
    return base64.b64encode(gzip.compress(data, compresslevel=level)).decode("ascii")


def _b64(data: memoryview) -> str:
    return base64.b64encode(data).decode("ascii")


_PBR_LOSSLESS_NAME_TOKENS = frozenset(
    {
        "normal",
        "norm",
        "nrm",
        "nrml",
        "bump",
        "roughness",
        "rough",
        "metalness",
        "metallic",
        "metal",
        "opacity",
        "alpha",
        "displacement",
        "disp",
        "height",
    }
)


def _png_has_alpha(raw: bytes) -> bool:
    """Return True when PNG bytes have an alpha channel (color type 4 or 6) or a tRNS chunk."""
    if len(raw) < 26 or raw[:8] != b"\x89PNG\r\n\x1a\n":
        return False
    pos = 8
    total = len(raw)
    while pos + 12 <= total:
        clen = struct.unpack_from(">I", raw, pos)[0]
        ctype = raw[pos + 4 : pos + 8]
        data_start = pos + 8
        data_end = data_start + clen
        if data_end + 4 > total:
            break
        if ctype == b"IHDR" and clen >= 10:
            color_type = raw[data_start + 9]
            if color_type in (4, 6):
                return True
        elif ctype == b"tRNS":
            return True
        elif ctype in (b"IDAT", b"IEND"):
            break
        pos = data_end + 4
    return False


def _is_pbr_lossless_texture_name(filename: str) -> bool:
    stem = Path(filename).stem
    norm = re.sub(r"([a-z])([A-Z])", r"\1_\2", stem)
    norm = re.sub(r"([a-zA-Z])([0-9])", r"\1_\2", norm)
    tokens = {tok.lower() for tok in re.split(r"[^a-zA-Z0-9]+", norm) if tok}
    return bool(tokens & _PBR_LOSSLESS_NAME_TOKENS)


def _compress_image_bytes(
    src_path: Path,
    max_w: int = 1080,
    quality: int = 84,
    *,
    preserve_lossless: bool = False,
    reference_photo: bool = False,
) -> Tuple[bytes, str]:
    """Compress opaque photos to JPEG and resize transparent references as PNG."""
    raw = src_path.read_bytes()
    ext = src_path.suffix.lower()
    if ext in (".svg",):
        return raw, "image/svg+xml"
    is_png = ext == ".png" or raw.startswith(b"\x89PNG\r\n\x1a\n")
    keep_png = is_png and (_png_has_alpha(raw) or _is_pbr_lossless_texture_name(src_path.name))
    ctype = "image/png" if is_png else (mimetypes.guess_type(str(src_path))[0] or "application/octet-stream")
    if preserve_lossless or (keep_png and not reference_photo):
        return raw, ctype
    if os.path.exists("/usr/bin/sips"):
        with tempfile.TemporaryDirectory(prefix="bake_img_") as td:
            out_photo = Path(td) / ("out.png" if keep_png else "out.jpg")
            cmd = [
                "/usr/bin/sips",
                "-s", "format", "png" if keep_png else "jpeg",
                "-Z", str(max_w),
                str(src_path),
                "--out", str(out_photo),
            ]
            if not keep_png:
                cmd[1:1] = ["-s", "formatOptions", str(quality)]
            r = subprocess.run(cmd, capture_output=True, timeout=20)
            if r.returncode == 0 and out_photo.is_file() and out_photo.stat().st_size > 0:
                resized = out_photo.read_bytes()
                if reference_photo or len(resized) < len(raw):
                    return resized, "image/png" if keep_png else "image/jpeg"
    return raw, ctype


_BUNDLE_LOSSLESS_TEXTURE_KEYS = (
    "normal",
    "normalMap",
    "roughnessMap",
    "metalnessMap",
    "alphaMap",
    "opacityMap",
    "displacementMap",
)


_BUNDLE_TEXTURE_KEYS = (
    "diffuse",
    "diffuseMap",
    "normal",
    "normalMap",
    "roughnessMap",
    "metalnessMap",
    "alphaMap",
    "opacityMap",
    "displacementMap",
    "texture",
)

_PBR_SIDECAR_TEXTURE_SLOTS = (
    ("diffuseMap", ("diffuseMap", "diffuse_map", "baseMap", "base_map", "diffuse", "albedoMap", "albedo_map")),
    ("normalMap", ("normalMap", "normal_map", "normal", "bumpMap", "bump_map")),
    ("roughnessMap", ("roughnessMap", "roughness_map")),
    ("metalnessMap", ("metalnessMap", "metalness_map", "metallicMap", "metallic_map")),
    ("opacityMap", ("opacityMap", "opacity_map", "alphaMap", "alpha_map")),
    ("displacementMap", ("displacementMap", "displacement_map", "heightMap", "height_map")),
)


def _sanitize_rel_texture_path(raw_tex: Any) -> Optional[str]:
    """Return a clean POSIX relative texture path without path traversal, drive prefixes, or leading slashes."""
    if isinstance(raw_tex, dict):
        raw_val = raw_tex.get("name") or raw_tex.get("path") or raw_tex.get("file")
    elif isinstance(raw_tex, str):
        raw_val = raw_tex
    else:
        return None
    if not isinstance(raw_val, str):
        return None
    s = raw_val.strip().strip('"').strip("'")
    if not s or "\x00" in s:
        return None
    if s.startswith("/") or s.startswith("\\") or re.match(r"^[A-Za-z]:", s):
        return None
    norm = s.replace("\\", "/")
    parts = norm.split("/")
    if any(part in ("", ".", "..") for part in parts):
        return None
    return norm


def _extract_bundle_texture_names(bundle_blob: bytes) -> List[str]:
    try:
        hlen = struct.unpack_from("<I", bundle_blob, 0)[0]
        meta = json.loads(bundle_blob[4 : 4 + hlen].decode("utf-8"))
    except Exception:
        return []
    names: List[str] = []
    seen: set[str] = set()

    def _add_tex(ti: Any) -> None:
        nm = _sanitize_rel_texture_path(ti)
        if nm and nm not in seen:
            seen.add(nm)
            names.append(nm)

    for fab in (meta.get("fabrics") or {}).values():
        if not isinstance(fab, dict):
            continue
        for tkey in _BUNDLE_TEXTURE_KEYS:
            _add_tex(fab.get(tkey))
        for cw in (fab.get("colorways") or []):
            if isinstance(cw, dict):
                for tkey in _BUNDLE_TEXTURE_KEYS:
                    _add_tex(cw.get(tkey))
    return names


def _extract_bundle_lossless_texture_names(bundle_blob: bytes) -> set[str]:
    """Return texture paths assigned to PBR data slots (normal/roughness/metalness/opacity/displacement/alpha)."""
    try:
        hlen = struct.unpack_from("<I", bundle_blob, 0)[0]
        meta = json.loads(bundle_blob[4 : 4 + hlen].decode("utf-8"))
    except Exception:
        return set()
    lossless: set[str] = set()

    def _add(ti: Any) -> None:
        nm = _sanitize_rel_texture_path(ti)
        if nm:
            lossless.add(nm)

    for fab in (meta.get("fabrics") or {}).values():
        if not isinstance(fab, dict):
            continue
        for tkey in _BUNDLE_LOSSLESS_TEXTURE_KEYS:
            _add(fab.get(tkey))
        for cw in (fab.get("colorways") or []):
            if isinstance(cw, dict):
                for tkey in _BUNDLE_LOSSLESS_TEXTURE_KEYS:
                    _add(cw.get(tkey))
    return lossless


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


def _sanitize_materials_pbr_sidecar(
    ctx: Any,
    scope: str,
    spu: str,
) -> Tuple[Optional[Dict[str, Any]], List[str]]:
    """Locate and sanitize `<spu>_materials_pbr.json` / `materials_pbr.json` inside `garment_dir`."""
    pbr_path: Optional[Path] = None
    pbr_fname: Optional[str] = None
    for cand in (f"{spu}_materials_pbr.json", "materials_pbr.json", f"{spu}.materials_pbr.json"):
        resolved = ctx.resolve_garment_file(scope, spu, cand)
        if resolved and resolved.is_file():
            pbr_path = resolved
            pbr_fname = cand
            break
    if pbr_path is None or pbr_fname is None:
        return None, []
    try:
        raw = json.loads(pbr_path.read_text(encoding="utf-8"))
    except Exception:
        return None, []

    entries: List[Tuple[str, Dict[str, Any]]] = []
    if isinstance(raw, list):
        for idx, item in enumerate(raw, 1):
            if isinstance(item, dict):
                nm = str(
                    item.get("name")
                    or item.get("fabric_name")
                    or item.get("fabricName")
                    or item.get("material_name")
                    or item.get("materialName")
                    or f"FABRIC {idx}"
                ).strip()
                entries.append((nm or f"FABRIC {idx}", item))
    elif isinstance(raw, dict):
        container: Any = None
        for ck in ("fabrics", "materials"):
            if ck in raw and isinstance(raw[ck], (list, dict)):
                container = raw[ck]
                break
        if isinstance(container, list):
            for idx, item in enumerate(container, 1):
                if isinstance(item, dict):
                    nm = str(
                        item.get("name")
                        or item.get("fabric_name")
                        or item.get("fabricName")
                        or item.get("material_name")
                        or item.get("materialName")
                        or f"FABRIC {idx}"
                    ).strip()
                    entries.append((nm or f"FABRIC {idx}", item))
        else:
            mapping = container if isinstance(container, dict) else raw
            for k, v in mapping.items():
                if isinstance(v, dict):
                    entries.append((str(k).strip(), v))

    def _safe_num(val: Any, lo: float, hi: float) -> Optional[float]:
        if isinstance(val, bool) or val is None:
            return None
        try:
            fv = float(val)
        except (TypeError, ValueError):
            return None
        if fv != fv or fv in (float("inf"), float("-inf")):
            return None
        return round(max(lo, min(hi, fv)), 4)

    def _pick(sources: List[Dict[str, Any]], keys: Tuple[str, ...]) -> Any:
        for src in sources:
            for k in keys:
                if k in src and src[k] is not None:
                    return src[k]
        return None

    sanitized_fabrics: List[Dict[str, Any]] = []
    safe_textures: List[str] = []
    seen_tex: set[str] = set()

    for fab_name, rec in entries:
        tex_sources = [rec]
        for subk in ("textures", "maps"):
            if isinstance(rec.get(subk), dict):
                tex_sources.append(rec[subk])
        scalar_sources = [rec]
        for subk in ("scalars", "pbr", "properties"):
            if isinstance(rec.get(subk), dict):
                scalar_sources.append(rec[subk])

        clean: Dict[str, Any] = {"name": fab_name}
        for slot_key, aliases in _PBR_SIDECAR_TEXTURE_SLOTS:
            rel = _sanitize_rel_texture_path(_pick(tex_sources, aliases))
            if not rel:
                continue
            resolved_tex = ctx.resolve_garment_file(scope, spu, rel)
            if resolved_tex and resolved_tex.is_file():
                clean[slot_key] = rel
                if rel not in seen_tex:
                    seen_tex.add(rel)
                    safe_textures.append(rel)

        scalar_specs = (
            ("roughness", ("roughness", "reflectionRoughness", "reflection_roughness"), 0.0, 1.0),
            ("metalness", ("metalness", "metallic"), 0.0, 1.0),
            ("normalStrength", ("normalStrength", "normal_strength", "normalMapIntensity", "normal_map_intensity"), 0.0, 5.0),
            ("sheen", ("sheen", "sheenWeight", "sheen_weight"), 0.0, 1.0),
            ("sheenRoughness", ("sheenRoughness", "sheen_roughness"), 0.0, 1.0),
            ("anisotropy", ("anisotropy",), 0.0, 1.0),
            ("ior", ("ior",), 1.0, 3.0),
        )
        for out_key, aliases, lo, hi in scalar_specs:
            num = _safe_num(_pick(scalar_sources, aliases), lo, hi)
            if num is not None:
                clean[out_key] = num

        raw_op = _pick(scalar_sources, ("opacity", "alpha", "opacityIntensity", "opacity_intensity"))
        if raw_op is not None and not isinstance(raw_op, bool):
            try:
                op_f = float(raw_op)
                if op_f == op_f and op_f not in (float("inf"), float("-inf")):
                    if 1.0 < op_f <= 100.0:
                        op_f = op_f / 100.0
                    clean["opacity"] = round(max(0.0, min(1.0, op_f)), 4)
            except (TypeError, ValueError):
                pass

        raw_hex = _pick(scalar_sources, ("baseColorHex", "base_color_hex", "colorHex", "color_hex"))
        parsed_hex: Optional[str] = None
        if isinstance(raw_hex, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", raw_hex.strip()):
            parsed_hex = raw_hex.strip().lower()

        raw_color = _pick(scalar_sources, ("color", "baseColor", "base_color", "albedo"))
        parsed_rgba = _parse_pbr_rgba(raw_color) if raw_color is not None else None
        if parsed_rgba is not None:
            r, g, b, col_a = parsed_rgba
            if "opacity" in clean:
                alpha_val = float(clean["opacity"])
            elif col_a is not None:
                alpha_val = col_a
                clean["opacity"] = col_a
            else:
                alpha_val = 1.0
            clean["color"] = [r, g, b, alpha_val]
            clean["baseColorHex"] = parsed_hex or (
                f"#{int(round(r * 255.0)):02x}{int(round(g * 255.0)):02x}{int(round(b * 255.0)):02x}"
            )
        elif parsed_hex is not None:
            clean["baseColorHex"] = parsed_hex
            clean["color"] = [
                round(int(parsed_hex[1:3], 16) / 255.0, 4),
                round(int(parsed_hex[3:5], 16) / 255.0, 4),
                round(int(parsed_hex[5:7], 16) / 255.0, 4),
                float(clean.get("opacity", 1.0)),
            ]

        sanitized_fabrics.append(clean)

    summary = {
        "file": pbr_fname,
        "pbrSource": "materials_pbr.json",
        "fabricCount": len(sanitized_fabrics),
        "fabrics": sanitized_fabrics,
    }
    return summary, safe_textures


def _write_html_start(output: TextIO, title: str) -> None:
    shared_dir = REPO_ROOT / "tools" / "shared"
    # Read index.html body & app.css
    idx_html = (PUBLIC_DIR / "index.html").read_text(encoding="utf-8")
    body_match = re.search(r"<body[^>]*>([\s\S]*?)</body>", idx_html, re.IGNORECASE)
    if not body_match:
        raise RuntimeError("Could not parse <body> from index.html")
    body_inner = body_match.group(1)
    # Remove server script tags from body
    body_inner = re.sub(r'<script[^>]*src="/public/[^"]+"[^>]*>\s*</script>', "", body_inner)
    body_inner = re.sub(r'<script[^>]*src="/vendor/[^"]+"[^>]*>\s*</script>', "", body_inner)
    # Prevent brand link from navigating to file:///
    body_inner = body_inner.replace('href="/" id="brand-link"', 'href="#top" id="brand-link"')

    app_css = (
        (PUBLIC_DIR / "app.css").read_text(encoding="utf-8")
        + "\n"
        + (shared_dir / "posture_video_studio.css").read_text(encoding="utf-8")
        + "\n"
        + (shared_dir / "dimensions_panel.css").read_text(encoding="utf-8")
        + "\n"
        + (shared_dir / "reference_photos.css").read_text(encoding="utf-8")
    )
    offline_css = """
/* Standalone Offline Mode Polish */
.offline-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  font-weight: 600;
  color: #15803d;
  background: rgba(21, 128, 61, 0.09);
  border: 1px solid rgba(21, 128, 61, 0.22);
  padding: 2px 9px;
  border-radius: 999px;
}
body.is-offline-baked #btn-refresh,
body.is-offline-baked #scope-filter {
  display: none !important;
}
#offline-boot-mask {
  position: fixed;
  inset: 0;
  z-index: 9999;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  background: #f5f6f8;
  color: #111318;
  font-family: var(--font-sans);
  transition: opacity 260ms ease;
}
#offline-boot-mask.is-done {
  opacity: 0;
  pointer-events: none;
}
.boot-spinner {
  width: 28px;
  height: 28px;
  border: 2.5px solid #d5dbe6;
  border-top-color: #1a56db;
  border-radius: 50%;
  animation: bootspin 0.8s linear infinite;
}
@keyframes bootspin { to { transform: rotate(360deg); } }
"""

    output.write(f"""<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; style-src 'unsafe-inline'; img-src blob: data:; media-src blob: data:; connect-src blob: data:; worker-src blob:; base-uri 'none'; form-action 'none'" />
  <title>{html.escape(title, quote=True)}</title>
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%23111318'/%3E%3Ctext x='16' y='21' text-anchor='middle' font-family='sans-serif' font-size='14' font-weight='700' fill='%23ffffff'%3E衣%3C/text%3E%3C/svg%3E" />
  <style>
{app_css}
{offline_css}
  </style>
</head>
<body>
  <div id="offline-boot-mask">
    <div class="boot-spinner"></div>
    <div id="offline-boot-text">正在载入离线 3D 成衣与 CAD 纸样展台…</div>
  </div>
{body_inner}
""")


def bake_standalone_html(
    *,
    run_root: Optional[Path] = None,
    garment_paths: Optional[List[Path]] = None,
    out_html: Path,
    title: str = "成衣工坊 · 3D 成衣与 CAD 纸样离线展台",
    ref_front: Optional[Path] = None,
    ref_back: Optional[Path] = None,
    avatar_path: Optional[Path] = None,
    spu: Optional[str] = None,
    include_raw_pattern_png: bool = True,
    include_source_files: bool = False,
    max_image_dim: int = 1080,
    jpeg_quality: int = 84,
) -> Dict[str, Any]:
    """Bake viewer state, 3D bundles, shared avatar, DXF CAD & renders into one offline HTML."""
    ctx = viewer_server.DatasetViewerServer(
        run_root=(run_root or viewer_server.DEFAULT_RUN_ROOT),
        garment_paths=garment_paths,
        ref_front=ref_front,
        ref_back=ref_back,
        avatar_path=avatar_path,
    )

    state_payload = ctx.build_state(include_boat=False)
    if spu is not None:
        filtered = [it for it in (state_payload.get("items") or []) if it.get("spu") == spu]
        if not filtered:
            raise ValueError(f"SPU not found in dataset/garments: {spu}")
        state_payload = dict(state_payload)
        state_payload["items"] = filtered
        state_payload["quarantined_items"] = []
        state_payload["running_tasks"] = [it for it in (state_payload.get("running_tasks") or []) if it.get("spu") == spu]
    if not state_payload.get("items"):
        raise RuntimeError("No garments found to bake into standalone HTML.")

    out_html = out_html.expanduser().resolve()
    out_html.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".clo-bake-", dir=out_html.parent) as scratch:
        staged = Path(scratch) / "viewer.html"
        with staged.open("w", encoding="utf-8") as output:
            _write_html_start(output, title)
            summary = _write_assets(
                ctx, state_payload, output,
                include_raw_pattern_png=include_raw_pattern_png,
                include_source_files=include_source_files,
                max_image_dim=max_image_dim,
                jpeg_quality=jpeg_quality,
            )
        size_bytes = staged.stat().st_size
        staged.replace(out_html)

    summary.update(
        out_html=str(out_html),
        size_bytes=size_bytes,
        size_mb=round(size_bytes / (1024 * 1024), 2),
    )
    return summary


def _write_assets(
    ctx: viewer_server.DatasetViewerServer,
    state_payload: Dict[str, Any],
    output: TextIO,
    *,
    include_raw_pattern_png: bool,
    include_source_files: bool,
    max_image_dim: int,
    jpeg_quality: int,
) -> Dict[str, Any]:
    items = state_payload["items"]
    # Retain the asset index only. Write each payload directly to the staged HTML.
    blobs: Dict[str, Dict[str, Any]] = {}
    routes: Dict[str, str] = {}  # normalized path -> hash_id
    avatar_sig_cache: Dict[str, str] = {}  # avatar geometry signature -> blob_id

    def _avatar_signature(ablob: bytes) -> str:
        try:
            hlen = struct.unpack_from("<I", ablob, 0)[0]
            # Hash the binary geometry payload directly (ignores volatile `parseMs` header timing)
            if 0 < hlen < len(ablob) - 4:
                return hashlib.sha256(ablob[4 + hlen :]).hexdigest()[:16]
        except Exception:
            pass
        return hashlib.sha256(ablob).hexdigest()[:16]

    def put_blob(data: bytes, mime: str, compress: bool = True) -> str:
        digest = hashlib.sha256(data).hexdigest()[:16]
        if digest in blobs:
            return digest

        payload = memoryview(gzip.compress(data, compresslevel=6) if compress else data)
        parts = 0
        for offset in range(0, len(payload), BLOB_PART_BYTES):
            encoded = _b64(payload[offset : offset + BLOB_PART_BYTES])
            output.write(f'<script id="clo-blob-{digest}-{parts}" type="application/octet-stream">{encoded}</script>\n')
            parts += 1
        blobs[digest] = {"mime": mime, "gz": compress, "parts": parts}
        return digest

    def bind_route(route_key: str, blob_id: str) -> None:
        routes[route_key] = blob_id

    # Bake per-garment assets
    baked_spus: List[str] = []
    baked_materials_pbr: Dict[str, Dict[str, Any]] = {}
    clean_items: List[Dict[str, Any]] = []
    source_count = 0
    bundled_renders_count = 0
    bundled_refs_count = 0
    bundled_chepei_count = 0
    bundled_dxfs_count = 0
    bundled_textures_count = 0
    missing_assets: List[str] = []
    for it in items:
        it_clean = dict(it)
        it_clean.pop("out_dir", None)
        if isinstance(it.get("disk"), dict):
            it_clean["disk"] = dict(it["disk"])
        scope = it.get("scope") or "active"
        spu = it["spu"]
        fid = it["id"]
        spu_enc = viewer_server.urllib.parse.quote(spu, safe="")
        fid_enc = viewer_server.urllib.parse.quote(fid, safe="")
        disk = it_clean.get("disk") or {}
        if not include_raw_pattern_png:
            disk["has_pattern"] = False
        baked_spus.append(spu)
        if include_source_files:
            downloads = []
            for kind, filename, path in source_downloads(ctx, scope, spu, disk):
                encoded_name = viewer_server.urllib.parse.quote(filename, safe="")
                route = f"/api/source/{scope}/{spu_enc}/{encoded_name}"
                bind_route(route, put_blob(path.read_bytes(), "application/octet-stream", compress=kind == "OBJ"))
                downloads.append({"kind": kind, "name": filename, "route": route})
            source_count += len(downloads)
            it_clean["offline_source_downloads"] = downloads

        pbr_summary, pbr_textures = _sanitize_materials_pbr_sidecar(ctx, scope, spu)
        bundled_textures: set[str] = set()
        lossless_textures: set[str] = set()
        if pbr_summary is not None:
            for pfab in (pbr_summary.get("fabrics") or []):
                if not isinstance(pfab, dict):
                    continue
                for lkey in ("normalMap", "roughnessMap", "metalnessMap", "opacityMap", "displacementMap"):
                    lval = pfab.get(lkey)
                    if isinstance(lval, str) and lval:
                        lossless_textures.add(lval)

        def _bundle_texture(tname: str) -> None:
            nonlocal bundled_textures_count
            safe_tname = _sanitize_rel_texture_path(tname)
            if not safe_tname or safe_tname in bundled_textures:
                return
            tpath = ctx.resolve_garment_file(scope, spu, safe_tname)
            if tpath and tpath.is_file():
                tb, tmime = _compress_image_bytes(
                    tpath,
                    max_w=1024,
                    quality=86,
                    preserve_lossless=(safe_tname in lossless_textures),
                )
                tid = put_blob(tb, tmime, compress=False)
                t_enc = viewer_server.urllib.parse.quote(safe_tname, safe="")
                bind_route(f"/api/tex?id={fid_enc}&name={t_enc}", tid)
                bind_route(f"/api/tex?id={fid}&name={safe_tname}", tid)
                bundled_textures.add(safe_tname)
                bundled_textures_count += 1
            else:
                missing_assets.append(f"{spu}: texture not resolvable: {safe_tname}")

        # 1. Garment 3D binary bundle
        if disk.get("has_obj"):
            gblob = ctx.get_garment_bundle(scope, spu)
            gid = put_blob(gblob, "application/octet-stream", compress=True)
            bind_route(f"/api/garment.bin?id={fid_enc}", gid)
            bind_route(f"/api/garment.bin?id={fid}", gid)

            # Embedded textures referenced by garment bundle (MTL + materials_pbr.json)
            lossless_textures.update(_extract_bundle_lossless_texture_names(gblob))
            for tname in _extract_bundle_texture_names(gblob):
                _bundle_texture(tname)

        # 1b. Sanitized `materials_pbr.json` sidecar summary & referenced textures
        if pbr_summary is not None:
            for tname in pbr_textures:
                _bundle_texture(tname)
            baked_materials_pbr[spu] = pbr_summary
            it_clean["materials_pbr"] = pbr_summary
            if isinstance(it_clean.get("disk"), dict):
                it_clean["disk"]["has_materials_pbr"] = True
                it_clean["disk"]["materials_pbr_file"] = pbr_summary["file"]
            pbr_bytes = json.dumps(pbr_summary, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            pbr_bid = put_blob(pbr_bytes, "application/json; charset=utf-8", compress=True)
            pbr_enc = viewer_server.urllib.parse.quote(pbr_summary["file"], safe="")
            bind_route(f"/api/materials_pbr?id={fid_enc}", pbr_bid)
            bind_route(f"/api/materials_pbr?id={fid}", pbr_bid)
            bind_route(f"/files/{scope}/{spu_enc}/{pbr_enc}", pbr_bid)

        # 1c. Avatar vs Approximate Garment Dimensions Comparison JSON
        try:
            dims = ctx.get_dimensions(scope, spu)
        except Exception:
            dims = None
        if dims:
            dim_bytes = json.dumps(dims, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            dim_bid = put_blob(dim_bytes, "application/json; charset=utf-8", compress=True)
            bind_route(f"/api/dimensions?id={fid_enc}", dim_bid)
            bind_route(f"/api/dimensions?id={fid}", dim_bid)

        clean_items.append(it_clean)

        # 2. Avatar 3D binary bundle (deduplicated by geometry signature across garments sharing the same avatar!)
        if disk.get("has_avatar"):
            ablob = ctx.get_avatar_bundle(scope, spu)
            asig = _avatar_signature(ablob)
            aid = avatar_sig_cache.get(asig)
            if aid is None:
                aid = put_blob(ablob, "application/octet-stream", compress=True)
                avatar_sig_cache[asig] = aid
            bind_route(f"/api/avatar.bin?id={fid_enc}&accessories=1", aid)
            bind_route(f"/api/avatar.bin?id={fid}&accessories=1", aid)
            bind_route(f"/api/avatar.bin?id={fid_enc}", aid)
            bind_route(f"/api/avatar.bin?id={fid}", aid)

        # 3. DXF CAD JSON, Full SVG, Compact SVG, and Real Downloadable `.dxf`
        if disk.get("has_dxf") and disk.get("dxf_file"):
            dxf_json = ctx.get_dxf_json(scope, spu)
            dj_id = put_blob(dxf_json, "application/json; charset=utf-8", compress=True)
            bind_route(f"/api/dxf/json?id={fid_enc}", dj_id)
            bind_route(f"/api/dxf/json?id={fid}", dj_id)

            dxf_svg_full = ctx.get_dxf_svg(scope, spu, compact=False)
            ds_id = put_blob(dxf_svg_full, "image/svg+xml; charset=utf-8", compress=True)
            bind_route(f"/api/dxf/svg?id={fid_enc}", ds_id)
            bind_route(f"/api/dxf/svg?id={fid}", ds_id)

            dxf_svg_compact = ctx.get_dxf_svg(scope, spu, compact=True)
            dsc_id = put_blob(dxf_svg_compact, "image/svg+xml; charset=utf-8", compress=True)
            bind_route(f"/api/dxf/svg?id={fid_enc}&compact=1", dsc_id)
            bind_route(f"/api/dxf/svg?id={fid}&compact=1", dsc_id)

            dxf_file = ctx.resolve_garment_file(scope, spu, disk["dxf_file"])
            if dxf_file and dxf_file.is_file():
                df_id = put_blob(dxf_file.read_bytes(), "application/dxf", compress=True)
                dxf_enc = viewer_server.urllib.parse.quote(disk["dxf_file"], safe="")
                bind_route(f"/files/{scope}/{spu_enc}/{dxf_enc}", df_id)
                bundled_dxfs_count += 1
            else:
                missing_assets.append(f"{spu}: dxf file not resolvable: {disk['dxf_file']}")

        # 4. Prepared design and physical-sample references, plus numbered design originals
        chepei_views = it.get("gt_chepei_images", [])
        for view in ("front", "back", *chepei_views):
            ref_p = ctx.resolve_ref_image(spu, view)
            if ref_p and ref_p.is_file():
                rb, rmime = _compress_image_bytes(
                    ref_p, max_w=max_image_dim, quality=jpeg_quality, reference_photo=True,
                )
                rid = put_blob(rb, rmime, compress=False)
                bind_route(f"/ref/{spu_enc}/{view}", rid)
                bundled_refs_count += 1
            elif view in chepei_views or it.get(f"has_ref_{view}"):
                missing_assets.append(f"{spu}: reference {view} image advertised but not resolvable")
        bundled_chepei_count += len(chepei_views)

        for view in it.get("design_image_ids", []):
            ref_p = ctx.resolve_ref_image(spu, view)
            if ref_p is None:
                raise FileNotFoundError(f"Missing design image during export: {spu}/{view}")
            mime = mimetypes.guess_type(ref_p.name)[0] or "application/octet-stream"
            rid = put_blob(ref_p.read_bytes(), mime, compress=False)
            bind_route(f"/ref/{spu_enc}/{view}", rid)
            bundled_refs_count += 1

        # 5. Six-view renders (+ optional comparison & raw CLO pattern_2d.png)
        for _k, rname in (disk.get("renders") or {}).items():
            rp = ctx.resolve_garment_file(scope, spu, rname)
            if rp and rp.is_file():
                ib, imime = _compress_image_bytes(rp, max_w=max_image_dim, quality=jpeg_quality)
                iid = put_blob(ib, imime, compress=False)
                r_enc = viewer_server.urllib.parse.quote(rname, safe="")
                bind_route(f"/files/{scope}/{spu_enc}/{r_enc}", iid)
                bundled_renders_count += 1
            else:
                missing_assets.append(f"{spu}: render advertised in state but not resolvable: {rname}")

        if disk.get("has_pattern"):
            pp = ctx.resolve_garment_file(scope, spu, "pattern_2d.png")
            if pp and pp.is_file():
                pb, pmime = _compress_image_bytes(pp, max_w=1100, quality=80)
                pid = put_blob(pb, pmime, compress=False)
                bind_route(f"/files/{scope}/{spu_enc}/pattern_2d.png", pid)
            else:
                missing_assets.append(f"{spu}: raw 2D pattern advertised in state but not resolvable")

        if disk.get("has_comparison"):
            cp = ctx.resolve_garment_file(scope, spu, "comparison_front_back.png")
            if cp and cp.is_file():
                cb, cmime = _compress_image_bytes(cp, max_w=1200, quality=84)
                cid = put_blob(cb, cmime, compress=False)
                bind_route(f"/files/{scope}/{spu_enc}/comparison_front_back.png", cid)

    if missing_assets:
        preview = "\n  - ".join(missing_assets[:12])
        more = f"\n  ... (+{len(missing_assets) - 12} more)" if len(missing_assets) > 12 else ""
        raise RuntimeError(
            f"Bake integrity gate failed: {len(missing_assets)} advertised asset(s) could not be bundled "
            f"(check symlinks or missing files):\n  - {preview}{more}"
        )

    # Bake state payload
    state_clean = dict(state_payload)
    state_clean.pop("run_root", None)
    state_clean["items"] = clean_items
    for key in ("quarantined_items", "running_tasks"):
        state_clean[key] = [{k: v for k, v in item.items() if k != "out_dir"} for item in state_payload.get(key, [])]
    state_clean["boat"] = {"ok": False, "vms": [], "updated_at": None, "error": None}
    state_clean["offline_baked"] = True
    state_id = put_blob(
        json.dumps(state_clean, ensure_ascii=False, separators=(",", ":")).encode("utf-8"),
        "application/json; charset=utf-8",
        compress=True,
    )
    bind_route("/api/state", state_id)

    # Bake Draco WASM decoder so both CLO3D and Style3D Draco-encoded meshes work 100% offline
    draco_wasm = VENDOR_DIR / "draco" / "draco_decoder.wasm"
    if draco_wasm.is_file():
        dw_id = put_blob(draco_wasm.read_bytes(), "application/wasm", compress=True)
        bind_route("/vendor/draco/draco_decoder.wasm", dw_id)

    # Bake 10-posture motion pack for offline playback & recording
    shared_dir = REPO_ROOT / "tools" / "shared"
    ten_pack = shared_dir / "ten_postures_pack.json"
    if ten_pack.is_file():
        tp_id = put_blob(ten_pack.read_bytes(), "application/json; charset=utf-8", compress=True)
        bind_route("/shared/ten_postures_pack.json", tp_id)

    # Bake JS ES modules (gzipped base64 so total HTML stays compact)
    lv_pub_dir = REPO_ROOT / "tools" / "lite-viewer" / "public"
    js_modules = {
        "draco_wrapper": _gz_b64((VENDOR_DIR / "draco" / "draco_wasm_wrapper.js").read_bytes()),
        "three": _gz_b64((VENDOR_DIR / "three.module.min.js").read_bytes()),
        "orbit": _gz_b64((VENDOR_DIR / "OrbitControls.js").read_bytes()),
        "gltf": _gz_b64((VENDOR_DIR / "GLTFExporter.js").read_bytes()),
        "posture_studio": _gz_b64((shared_dir / "posture_video_studio.js").read_bytes()),
        "dimensions_panel": _gz_b64((shared_dir / "dimensions_panel.js").read_bytes()),
        "reference_photos": _gz_b64((shared_dir / "reference_photos.js").read_bytes()),
        "studio3d": _gz_b64((PUBLIC_DIR / "studio3d.js").read_bytes()),
        "compare_rig": _gz_b64((PUBLIC_DIR / "compare_rig.js").read_bytes()),
        "dxf_cad": _gz_b64((PUBLIC_DIR / "dxf_cad_viewer.js").read_bytes()),
        "garment_page": _gz_b64((PUBLIC_DIR / "garment_page.js").read_bytes()),
        **(
            {
                "pattern2d_editor": _gz_b64((lv_pub_dir / "pattern2d_editor.js").read_bytes()),
                "dxf_editor_bridge": _gz_b64((lv_pub_dir / "dxf_editor_bridge.js").read_bytes()),
            }
            if (lv_pub_dir / "pattern2d_editor.js").is_file() and (lv_pub_dir / "dxf_editor_bridge.js").is_file()
            else {}
        ),
    }

    # Generate official CLO3D `$red-zone-off` AX diagnostic report for every baked garment
    ax_red_zone_reports: Dict[str, Any] = {}
    try:
        lv_dir = Path(__file__).resolve().parent.parent / "lite-viewer"
        if str(lv_dir) not in sys.path:
            sys.path.insert(0, str(lv_dir))
        from plugins.ax_red_zone import build_red_zone_off_report  # type: ignore

        for spu in baked_spus:
            gdir = None
            entries = getattr(ctx, "standalone_entries", None)
            if isinstance(entries, dict):
                ent = entries.get(spu)
                if isinstance(ent, dict):
                    gdir = ent.get("dir") or ent.get("garment_dir") or ent.get("path")
            elif isinstance(entries, list):
                for _e in entries:
                    if isinstance(_e, dict) and (_e.get("spu") == spu or _e.get("id") == spu):
                        gdir = _e.get("dir") or _e.get("garment_dir") or _e.get("path")
                        break
            if gdir is None and hasattr(ctx, "resolve_garment_dir"):
                gdir = ctx.resolve_garment_dir("pass", spu) or ctx.resolve_garment_dir("all", spu)
            if gdir is None and getattr(ctx, "run_root", None) and Path(ctx.run_root).is_dir():
                gdir = ctx.run_root
            ax_red_zone_reports[spu] = build_red_zone_off_report(
                phase="bake",
                garment_id=spu,
                engine="clo3d",
                garment_dir=Path(gdir) if gdir else None,
            )
    except Exception:
        pass

    baked_bundle_json = (
        json.dumps(
            {
                "format_version": 2,
                "viewer_version": 3,
                "routes": routes,
                "blobs": blobs,
                "modules": js_modules,
                "spus": baked_spus,
                "materials_pbr": baked_materials_pbr,
                "ax_red_zone_reports": ax_red_zone_reports,
            },
            ensure_ascii=False,
            separators=(",", ":"),
        )
        .replace("<", "\\u003c")
        .replace(">", "\\u003e")
        .replace("\u2028", "\\u2028")
        .replace("\u2029", "\\u2029")
    )

    bootstrap_js = r"""
(async function bootOfflineStudio() {
  window.__CLO_BAKED__ = true;
  document.body.classList.add('is-offline-baked');
  const mask = document.getElementById('offline-boot-mask');
  const bootTxt = document.getElementById('offline-boot-text');
  const setBoot = (t) => { if (bootTxt) bootTxt.textContent = t; };

  try {
    const rawJson = document.getElementById('clo-baked-bundle').textContent;
    const bundle = JSON.parse(rawJson);
    window.__LITE_VIEWER_AX__ = bundle.ax_red_zone_reports || null;
    const blobs = bundle.blobs || {};
    const routes = bundle.routes || {};
    const objectUrls = new Map();

    async function gunzipB64(b64) {
      const packed = new Blob([rawB64ToBytes(b64)]);
      return new Response(packed.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    }

    function rawB64ToBytes(b64) {
      const binStr = atob(b64);
      const len = binStr.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) bytes[i] = binStr.charCodeAt(i);
      return bytes;
    }

    function packedBlob(id) {
      const entry = blobs[id];
      const parts = [];
      for (let index = 0; index < entry.parts; index++) {
        const part = document.getElementById(`clo-blob-${id}-${index}`);
        if (!part) throw new Error(`Missing offline asset part ${id}/${index}`);
        parts.push(rawB64ToBytes(part.textContent));
      }
      return new Blob(parts, { type: entry.mime });
    }

    function assetResponse(id) {
      const entry = blobs[id];
      const packed = packedBlob(id);
      const body = entry.gz ? packed.stream().pipeThrough(new DecompressionStream('gzip')) : packed;
      return new Response(body, { headers: { 'Content-Type': entry.mime } });
    }

    function normalizePath(urlStr) {
      let s = String(urlStr || '');
      try {
        if (/^https?:\/\//i.test(s) || /^file:\/\//i.test(s)) {
          const u = new URL(s);
          s = u.pathname + u.search;
        }
      } catch (_) {}
      // Direct exact hit first
      if (routes[s]) return s;
      // Strip ?w=... image resize query params for baked JPEGs
      const qIdx = s.indexOf('?');
      if (qIdx >= 0) {
        const base = s.slice(0, qIdx);
        const qs = new URLSearchParams(s.slice(qIdx + 1));
        if (base === '/api/state') return '/api/state';
        if (base.startsWith('/ref/') || base.startsWith('/files/')) {
          if (routes[base]) return base;
        }
        if (base === '/api/dxf/svg') {
          const id = qs.get('id') || '';
          const compact = qs.get('compact') === '1';
          const cand1 = `/api/dxf/svg?id=${encodeURIComponent(id)}${compact ? '&compact=1' : ''}`;
          if (routes[cand1]) return cand1;
          const cand2 = `/api/dxf/svg?id=${id}${compact ? '&compact=1' : ''}`;
          if (routes[cand2]) return cand2;
        }
        if (base === '/api/dxf/json' || base === '/api/garment.bin' || base === '/api/avatar.bin' || base === '/api/materials_pbr' || base === '/api/dimensions') {
          const id = qs.get('id') || '';
          const c1 = `${base}?id=${encodeURIComponent(id)}`;
          if (routes[c1]) return c1;
          const c2 = `${base}?id=${id}`;
          if (routes[c2]) return c2;
        }
        if (base === '/api/tex') {
          const id = qs.get('id') || '';
          const name = qs.get('name') || '';
          const c1 = `/api/tex?id=${encodeURIComponent(id)}&name=${encodeURIComponent(name)}`;
          if (routes[c1]) return c1;
        }
      }
      return s;
    }

    setBoot('正在载入离线纸样资产…');
    // Compressed CAD previews and downloads need synchronous object URLs for the viewer.
    for (const [routeKey, blobId] of Object.entries(routes)) {
      const entry = blobs[blobId];
      if (!entry?.gz || objectUrls.has(blobId)) continue;
      const mime = entry.mime || 'application/octet-stream';
      const needsSyncUrl =
        mime.startsWith('image/') ||
        mime === 'application/dxf' ||
        routeKey.startsWith('/ref/') ||
        routeKey.startsWith('/files/') ||
        routeKey.startsWith('/api/dxf/svg') ||
        routeKey.startsWith('/api/tex');
      if (needsSyncUrl) {
        objectUrls.set(blobId, URL.createObjectURL(await assetResponse(blobId).blob()));
      }
    }

    window.__CLO_ASSET_URL__ = function(urlStr) {
      const key = normalizePath(urlStr);
      const blobId = routes[key];
      const entry = blobs[blobId];
      if (entry && !entry.gz && !objectUrls.has(blobId)) {
        objectUrls.set(blobId, URL.createObjectURL(packedBlob(blobId)));
      }
      return objectUrls.get(blobId) || urlStr;
    };

    const origFetch = window.fetch.bind(window);
    window.fetch = async function(input, init) {
      const urlStr = typeof input === 'string' ? input : (input && input.url) || '';
      const key = normalizePath(urlStr);
      const blobId = routes[key];
      if (blobId && blobs[blobId]) {
        if (objectUrls.has(blobId)) return origFetch(objectUrls.get(blobId), init);
        return assetResponse(blobId);
      }
      if (/^(blob|data):/i.test(urlStr)) return origFetch(input, init);
      return new Response('Offline resource not bundled: ' + urlStr, { status: 404 });
    };

    setBoot('正在启动离线 3D WebGL 引擎与交互式 CAD 蓝图…');
    const decText = new TextDecoder('utf-8');
    const mods = bundle.modules;
    if (mods.draco_wrapper) {
      const dracoJs = decText.decode(await gunzipB64(mods.draco_wrapper));
      const sc = document.createElement('script');
      sc.textContent = dracoJs;
      document.head.appendChild(sc);
    }
    const threeSrc = decText.decode(await gunzipB64(mods.three));
    const threeUrl = URL.createObjectURL(new Blob([threeSrc], { type: 'text/javascript' }));

    const orbitSrc = decText.decode(await gunzipB64(mods.orbit)).replace(/from\s+['"]three['"]/g, `from '${threeUrl}'`);
    const orbitUrl = URL.createObjectURL(new Blob([orbitSrc], { type: 'text/javascript' }));

    const gltfSrc = decText.decode(await gunzipB64(mods.gltf)).replace(/from\s+['"]three['"]/g, `from '${threeUrl}'`);
    const gltfUrl = URL.createObjectURL(new Blob([gltfSrc], { type: 'text/javascript' }));

    const postureSrc = decText.decode(await gunzipB64(mods.posture_studio))
      .replace(/from\s+['"]three['"]/g, `from '${threeUrl}'`);
    const postureUrl = URL.createObjectURL(new Blob([postureSrc], { type: 'text/javascript' }));

    const studioSrc = decText.decode(await gunzipB64(mods.studio3d))
      .replace(/from\s+['"]three['"]/g, `from '${threeUrl}'`)
      .replace(/from\s+['"]\/vendor\/OrbitControls\.js['"]/g, `from '${orbitUrl}'`)
      .replace(/from\s+['"]\/vendor\/GLTFExporter\.js['"]/g, `from '${gltfUrl}'`)
      .replace(/from\s+['"]\/shared\/posture_video_studio\.js['"]/g, `from '${postureUrl}'`);
    const studioUrl = URL.createObjectURL(new Blob([studioSrc], { type: 'text/javascript' }));

    if (mods.pattern2d_editor && mods.dxf_editor_bridge) {
      const p2dSrc = decText.decode(await gunzipB64(mods.pattern2d_editor));
      const p2dUrl = URL.createObjectURL(new Blob([p2dSrc], { type: 'text/javascript' }));
      const bridgeSrc = decText.decode(await gunzipB64(mods.dxf_editor_bridge))
        .replace(/from\s+['"](?:\.|\/lite-viewer)\/pattern2d_editor\.js['"]/g, `from '${p2dUrl}'`);
      window.__LITE_VIEWER_DXF_EDITOR_URL__ = URL.createObjectURL(new Blob([bridgeSrc], { type: 'text/javascript' }));
    }

    const dxfCadSrc = decText.decode(await gunzipB64(mods.dxf_cad));
    const dxfCadUrl = URL.createObjectURL(new Blob([dxfCadSrc], { type: 'text/javascript' }));

    const dimPanelSrc = mods.dimensions_panel
      ? decText.decode(await gunzipB64(mods.dimensions_panel))
      : 'export function renderDimensionsPanel() {}';
    const dimPanelUrl = URL.createObjectURL(new Blob([dimPanelSrc], { type: 'text/javascript' }));

    const refPhotosSrc = decText.decode(await gunzipB64(mods.reference_photos));
    const refPhotosUrl = URL.createObjectURL(new Blob([refPhotosSrc], { type: 'text/javascript' }));

    const compareRigSrc = mods.compare_rig
      ? decText.decode(await gunzipB64(mods.compare_rig))
      : 'export class SyncedCompareRig { register(){} frameAll(){} resizePreserveCamera(){} setLocked(){} setSpin(){} refreshAnchors(){} } export function computeCompareDelta(){ return null; } export function exportComparisonPng(){ return false; }';
    const compareRigUrl = URL.createObjectURL(new Blob([compareRigSrc], { type: 'text/javascript' }));

    const pageSrc = decText.decode(await gunzipB64(mods.garment_page))
      .replace(/from\s+['"]\/public\/studio3d\.js['"]/g, `from '${studioUrl}'`)
      .replace(/from\s+['"]\/public\/compare_rig\.js['"]/g, `from '${compareRigUrl}'`)
      .replace(/from\s+['"]\/public\/dxf_cad_viewer\.js['"]/g, `from '${dxfCadUrl}'`)
      .replace(/from\s+['"]\/shared\/posture_video_studio\.js['"]/g, `from '${postureUrl}'`)
      .replace(/from\s+['"]\/shared\/dimensions_panel\.js['"]/g, `from '${dimPanelUrl}'`)
      .replace(/from\s+['"]\/shared\/reference_photos\.js['"]/g, `from '${refPhotosUrl}'`);
    const pageUrl = URL.createObjectURL(new Blob([pageSrc], { type: 'text/javascript' }));

    await import(pageUrl);

    // Add crisp offline badge in top nav
    const navRight = document.querySelector('.nav-right');
    if (navRight) {
      const badge = document.createElement('span');
      badge.className = 'offline-badge';
      badge.textContent = '离线独立版 · 零服务可用';
      navRight.prepend(badge);
    }

    if (mask) {
      mask.classList.add('is-done');
      setTimeout(() => mask.remove(), 350);
    }
  } catch (err) {
    console.error('Offline studio bootstrap failed:', err);
    setBoot('离线展台初始化失败: ' + (err && err.message ? err.message : String(err)));
  }
})();
"""

    output.write(f"""  <script id="clo-baked-bundle" type="application/json">{baked_bundle_json}</script>
  <script>
{bootstrap_js}
  </script>
</body>
</html>
""")
    return {
        "garment_count": len(baked_spus),
        "spus": baked_spus,
        "unique_blobs": len(blobs),
        "blob_parts": sum(entry["parts"] for entry in blobs.values()),
        "routes": len(routes),
        "bundled_renders": bundled_renders_count,
        "bundled_refs": bundled_refs_count,
        "bundled_chepei_images": bundled_chepei_count,
        "bundled_dxfs": bundled_dxfs_count,
        "bundled_textures": bundled_textures_count,
        "materials_pbr_count": len(baked_materials_pbr),
        "ax_red_zone_report": ax_red_zone_reports,
        **({"source_downloads": source_count} if include_source_files else {}),
    }


def main(*, full_handoff_by_default: bool = False) -> None:
    ap = argparse.ArgumentParser(description="Bake CLO3D garments into a single self-contained offline HTML viewer.")
    ap.add_argument("--run-root", type=Path, default=None, help="Dataset / run root containing batch_state.json + garments/<SPU>/")
    ap.add_argument("--garment", dest="garments", action="append", type=Path, default=[], help="Standalone garment directory (repeatable)")
    ap.add_argument("--out", type=Path, help="Output HTML path or target disk for preflight")
    ap.add_argument("--preflight", action="store_true", help="Estimate disk, bake time and memory without exporting")
    ap.add_argument("--title", default="成衣工坊 · 3D 成衣与 CAD 纸样离线展台")
    ap.add_argument("--ref-front", type=Path, default=None)
    ap.add_argument("--ref-back", type=Path, default=None)
    ap.add_argument("--avatar", type=Path, default=None)
    ap.add_argument("--max-image-dim", type=int, default=1080)
    ap.add_argument("--jpeg-quality", type=int, default=84)
    ap.add_argument("--no-raw-pattern", action="store_true", help="Skip embedding raw CLO pattern_2d.png to save space")
    profile_options = ap.add_mutually_exclusive_group()
    profile_options.add_argument("--profile", choices=("full", "lite", "review"),
                                 help="full: complete viewer; lite: compact viewer without source downloads; review: byte-budgeted single-garment HTML.")
    profile_options.add_argument("--full", action="store_true",
                                 help="Bake the full viewer with downloadable original ZPRJ, OBJ, MTL and DXF files.")
    profile_options.add_argument("--lite", action="store_true",
                                 help="Bake the lightweight offline 3D viewer (omits heavy ZPRJ/OBJ/MTL downloads and raw pattern_2d.png).")
    ap.add_argument("--spu", help="Select one garment from --run-root (supported for --profile review and --zip).")
    ap.add_argument("--max-bytes", type=int, help="Maximum size of the review HTML (default: 661009).")
    ap.add_argument(
        "--zip",
        nargs="?",
        const="",
        default=None,
        metavar="OUT_ZIP",
        help="Package a human pattern-expert handoff ZIP containing DXF, offline 3D simulation HTML, input visual design artifacts, and optional golden truth DXF. Accepts an optional output .zip path or uses --out.",
    )
    ap.add_argument(
        "--golden-dxf",
        dest="golden_dxfs",
        action="append",
        default=[],
        help="With --zip: explicit golden truth DXF file, directory of <SPU>.dxf files, or SPU=/path/to/gt.dxf (repeatable).",
    )
    ap.add_argument(
        "--no-auto-golden-dxf",
        action="store_true",
        help="With --zip: disable automatic discovery of golden truth DXFs (only include explicit --golden-dxf).",
    )
    ap.add_argument(
        "--design-artifact",
        dest="design_artifacts",
        action="append",
        type=Path,
        default=[],
        help="With --zip: additional input visual design file or directory to include in design_inputs/ (repeatable).",
    )
    args = ap.parse_args()
    zip_mode = args.zip is not None
    profile = args.profile or ("lite" if args.lite else "full")
    include_source_files = bool(args.full or (full_handoff_by_default and profile == "full"))
    include_raw_pattern_png = not (args.no_raw_pattern or profile == "lite")
    max_image_dim = min(args.max_image_dim, 900) if profile == "lite" else args.max_image_dim
    jpeg_quality = min(args.jpeg_quality, 80) if profile == "lite" else args.jpeg_quality

    source_options = {
        "run_root": args.run_root or viewer_server.DEFAULT_RUN_ROOT,
        "garment_paths": args.garments or None,
        "ref_front": args.ref_front,
        "ref_back": args.ref_back,
        "avatar_path": args.avatar,
    }
    if not zip_mode and (args.golden_dxfs or args.no_auto_golden_dxf or args.design_artifacts):
        ap.error("--golden-dxf, --no-auto-golden-dxf, and --design-artifact require --zip")
    if profile != "review" and args.max_bytes is not None:
        ap.error("--max-bytes requires --profile review")
    if profile != "review" and not zip_mode and args.spu is not None:
        ap.error("--spu requires --profile review or --zip")

    if args.preflight and zip_mode:
        ap.error("--preflight is not supported with --zip")
    if args.preflight and profile == "review":
        ap.error("--preflight estimates the full profile")
    if args.preflight:
        ctx = viewer_server.DatasetViewerServer(**source_options)
        result = estimate_bake(
            ctx, out_html=args.out, include_raw_pattern_png=not args.no_raw_pattern,
            include_source_files=include_source_files,
        )
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return

    if zip_mode:
        from bake_handoff_zip import bake_handoff_zip

        if args.zip and args.out is not None:
            ap.error("Specify the output ZIP path with either --zip <path> or --zip --out <path>, not both")
        out_zip = Path(args.zip) if args.zip else args.out
        if out_zip is None:
            ap.error("--out <handoff.zip> or --zip <handoff.zip> is required in --zip mode")
        zip_profile = (
            args.profile
            if args.profile is not None
            else ("lite" if args.lite else ("full" if args.full else "default"))
        )
        res = bake_handoff_zip(
            **source_options,
            out_zip=out_zip,
            title=args.title,
            golden_dxf_specs=args.golden_dxfs,
            design_artifact_paths=args.design_artifacts,
            auto_golden_dxf=not args.no_auto_golden_dxf,
            profile=zip_profile,
            spu=args.spu,
            max_bytes=args.max_bytes,
            include_raw_pattern_png=not args.no_raw_pattern,
            max_image_dim=args.max_image_dim,
            jpeg_quality=args.jpeg_quality,
        )
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return

    if args.out is None:
        ap.error("--out is required unless --preflight is used")

    if profile == "review":
        from bake_review_html import REVIEW_MAX_BYTES, bake_review_html

        try:
            ctx = viewer_server.DatasetViewerServer(**source_options)
            result = bake_review_html(
                ctx, out_html=args.out, title=args.title, spu=args.spu,
                max_bytes=REVIEW_MAX_BYTES if args.max_bytes is None else args.max_bytes,
                max_image_dim=args.max_image_dim, jpeg_quality=args.jpeg_quality,
            )
        except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as error:
            ap.error(str(error))
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return
    res = bake_standalone_html(
        **source_options,
        out_html=args.out,
        title=args.title,
        include_raw_pattern_png=include_raw_pattern_png,
        include_source_files=include_source_files,
        max_image_dim=max_image_dim,
        jpeg_quality=jpeg_quality,
    )
    print(json.dumps(res, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
