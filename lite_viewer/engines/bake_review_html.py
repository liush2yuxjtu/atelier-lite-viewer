"""Single-garment offline review profile for the CLO3D standalone baker."""
from __future__ import annotations

import base64
from collections import Counter
from dataclasses import dataclass
from functools import cached_property
import gzip
import hashlib
import html
import io
import json
import math
import os
from pathlib import Path
import shutil
import struct
import subprocess
import tempfile
from string import Template

from server import DatasetViewerServer, PUBLIC_DIR, REPO_ROOT, VENDOR_DIR

SHARED_DIR = REPO_ROOT / "tools" / "shared"


REVIEW_MAX_BYTES = 661_009
REVIEW_MARKER = b'<meta name="clo-bake-profile" content="review">'
# Cells are sized relative to the garment/avatar bounds. Try finer meshes first.
DETAIL_LEVELS = (
    (116, 86, 460, 74, True),
    (96, 72, 420, 70, True),
    (78, 60, 380, 66, True),
    (64, 48, 320, 62, True),
    (64, 48, 320, 62, False),
    (48, 36, 260, 56, False),
    (36, 28, 180, 50, False),
)
MAP_KEYS = ("stressmap", "strainmap", "fitmap", "pressuremap")


def _b64(data):
    return base64.b64encode(data).decode("ascii")


def _pack(data):
    return _b64(gzip.compress(data, compresslevel=9, mtime=0))


def _json(data):
    return json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def _read_buffer(body, region, format_code):
    start = region["offset"]
    return list(struct.iter_unpack(format_code, body[start : start + region["length"]]))


def _rest_det(a, b, c):
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


@dataclass
class Mesh:
    meta: dict
    points: list
    faces: list
    rest: list | None
    boundary: set

    @property
    def is_cloth(self):
        return self.rest is not None and not self.meta.get("isTrim")

    @cached_property
    def has_valid_rest(self):
        return self.is_cloth and all(
            abs(_rest_det(self.rest[a], self.rest[b], self.rest[c])) >= 0.0002
            for a, b, c in self.faces
        )


def _mesh_bundle(blob, *, avatar=False):
    header_len = struct.unpack_from("<I", blob)[0]
    meta = json.loads(blob[4 : 4 + header_len])
    body = memoryview(blob)[4 + header_len :]
    meshes = []
    for part in meta["meshes" if avatar else "pieces"]:
        regions = part["buffers"]
        if not avatar and part["pcEncoding"] != "float32":
            raise ValueError("The review profile requires CLO3D float32 geometry.")
        points = _read_buffer(body, regions["pos" if avatar else "pc3d"], "<3f")
        points_2d = None if avatar else _read_buffer(body, regions["pos2d"], "<3f")
        faces = _read_buffer(body, regions["tri" if avatar else "triPos"], "<3I")
        if not points or not faces or (points_2d is not None and len(points_2d) != len(points)):
            raise ValueError(f"Incomplete mesh in {part['name']}")
        if (not all(math.isfinite(v) for p in points for v in p)
                or not all(i < len(points) for face in faces for i in face)
                or points_2d is not None and not all(math.isfinite(v) for p in points_2d for v in p)):
            raise ValueError(f"Invalid mesh in {part['name']}")
        boundary = set()
        if not avatar:
            counts = Counter(
                (min(u, v), max(u, v))
                for a, b, c in faces
                for u, v in ((a, b), (b, c), (c, a))
            )
            boundary = {vertex for edge, count in counts.items() if count != 2 for vertex in edge}
        entry = {name: value for name, value in part.items() if name != "buffers"}
        meshes.append(Mesh(entry, points, faces, points_2d, boundary))
    if not meshes:
        raise ValueError("The mesh bundle contains no meshes.")
    return meta, meshes


def _root(parent, vertex):
    while parent[vertex] != vertex:
        parent[vertex] = parent[parent[vertex]]
        vertex = parent[vertex]
    return vertex


def _clusters(mesh, cell):
    points = mesh.points
    if mesh.is_cloth and mesh.has_valid_rest:
        # Rest coordinates distinguish cloth folds that come close in 3D.
        dimensions = [(u, v) for u, v, _ in mesh.rest]
    else:
        dimensions = points
    cells = [tuple(math.floor(value / cell) for value in point) for point in dimensions]
    if mesh.rest is None:
        # Avatar exports can duplicate indices at UV and normal seams.
        return cells

    parent = list(range(len(points)))
    for a, b, c in mesh.faces:
        for u, v in ((a, b), (b, c), (c, a)):
            if cells[u] == cells[v] and u not in mesh.boundary and v not in mesh.boundary:
                parent[_root(parent, u)] = _root(parent, v)
    return [_root(parent, vertex) for vertex in range(len(points))]


def _reduce_mesh(mesh, cell):
    keys = _clusters(mesh, cell)
    points = mesh.points if mesh.rest is None else [
        xyz + uv[:2] for xyz, uv in zip(mesh.points, mesh.rest)
    ]
    groups = {}
    for key, point in zip(keys, points):
        record = groups.setdefault(key, [0] * (len(point) + 1))
        record[-1] += 1
        for axis, value in enumerate(point):
            record[axis] += value

    # Quantize to 1/8 mm. Keep each panel's boundary vertices independent.
    quantized = {
        key: tuple(round(total * 8 / record[-1]) for total in record[:-1])
        for key, record in groups.items()
    }
    used = set()
    faces = []
    seen = set()
    for face in mesh.faces:
        a, b, c = (keys[vertex] for vertex in face)
        if a == b or a == c or b == c:
            continue
        ident = frozenset((a, b, c))
        if ident in seen:
            continue
        p, q, r = (quantized[key] for key in (a, b, c))
        if not any(_rest_det((p[i], p[j]), (q[i], q[j]), (r[i], r[j]))
                   for i, j in ((0, 1), (0, 2), (1, 2))):
            continue
        seen.add(ident)
        faces.append((a, b, c))
        used.update((a, b, c))
    if not faces:
        if cell > 0.25:
            return _reduce_mesh(mesh, cell / 2)
        raise ValueError(f"Mesh {mesh.meta['name']} has no usable triangles.")

    # Nearby vertices get nearby indices. Rotate each triangle without changing its winding.
    ordered = sorted(used, key=lambda key: (quantized[key], key))
    mapping = {key: i for i, key in enumerate(ordered)}
    indices = []
    for face in faces:
        tri = tuple(mapping[key] for key in face)
        first = tri.index(min(tri))
        indices.append(tri[first:] + tri[:first])
    return [quantized[key] for key in ordered], sorted(indices)


def _varint(out, number):
    unsigned = number * 2 if number >= 0 else -number * 2 - 1
    while unsigned >= 128:
        out.append((unsigned & 127) | 128)
        unsigned >>= 7
    out.append(unsigned)


def _span(meshes):
    return max(
        max(point[i] for mesh in meshes for point in mesh.points) -
        min(point[i] for mesh in meshes for point in mesh.points)
        for i in range(3)
    )


def _encode_meshes(meshes, cell):
    packed = bytearray()
    entries = []
    valid_rest = True
    for mesh in meshes:
        points, faces = _reduce_mesh(mesh, cell)
        entries.append(dict(mesh.meta, nv=len(points), nuv=len(points), nf=len(faces)))
        last = [0] * len(points[0])
        for point in points:
            for axis, value in enumerate(point):
                _varint(packed, value - last[axis])
                last[axis] = value

        first = 0
        for a, b, c in faces:
            _varint(packed, a - first)
            _varint(packed, b - a)
            _varint(packed, c - a)
            first = a
        if mesh.is_cloth:
            valid_rest = valid_rest and mesh.has_valid_rest and all(
                _rest_det(points[a][3:], points[b][3:], points[c][3:]) != 0
                for a, b, c in faces
            )

    return entries, _pack(packed), valid_rest


def _mesh_metadata(meta, parts):
    result = {
        key: meta[key] for key in (
            "format", "garmentName", "pieceCount", "physicsSource",
            "hasAvatar", "avatarName", "simInfo",
        )
    }
    result["fitMapSettings"] = {
        key: {"listRanges": [
            {k: row[k] for k in ("value", "qsName", "qsNameUTF8") if k in row}
            for row in value["listRanges"]
        ]}
        for key, value in (meta.get("fitMapSettings") or {}).items()
        if key in MAP_KEYS and isinstance(value.get("listRanges"), list)
    }
    # The review uses material colors and scalar settings. The source keeps its texture files.
    result["fabrics"] = {
        key: {k: fabric[k] for k in ("name", "color", "alpha", "roughness", "metalness", "physics") if k in fabric}
        for key, fabric in meta["fabrics"].items()
    }
    result.update(pieces=parts, totalVerts=sum(p["nv"] for p in parts), totalTris=sum(p["nf"] for p in parts))
    return result


def _thumbnail(path, size, quality):
    try:
        from PIL import Image, ImageOps, features
    except ImportError:
        if not shutil.which("sips"):
            raise RuntimeError("Review images require macOS sips or Python Pillow.") from None
        cwebp = shutil.which("cwebp")
        with tempfile.TemporaryDirectory(prefix="clo-review-image-") as temp:
            image = Path(temp) / ("thumb.png" if cwebp else "thumb.jpg")
            codec = ["-s", "format", "png"] if cwebp else [
                "-s", "format", "jpeg", "-s", "formatOptions", str(quality),
            ]
            subprocess.run(
                ["sips", *codec, "-Z", str(size), str(path), "--out", str(image)],
                check=True, stdout=subprocess.DEVNULL, timeout=30,
            )
            if cwebp:
                encoded = subprocess.run(
                    [cwebp, "-quiet", "-q", str(quality), str(image), "-o", "-"],
                    check=True, stdout=subprocess.PIPE, timeout=30,
                ).stdout
                return {"mime": "image/webp", "b64": _b64(encoded)}
            return {"mime": "image/jpeg", "b64": _b64(image.read_bytes())}

    with Image.open(path) as image:
        image = ImageOps.exif_transpose(image)
        image.thumbnail((size, size), Image.Resampling.LANCZOS)
        data = io.BytesIO()
        foreground = image.convert("RGBA")
        if features.check("webp"):
            foreground.save(data, "WEBP", quality=quality)
            return {"mime": "image/webp", "b64": _b64(data.getvalue())}
        rgb = Image.new("RGB", image.size, "white")
        rgb.paste(foreground, mask=foreground.getchannel("A"))
        rgb.save(data, "JPEG", quality=quality, optimize=True)
        return {"mime": "image/jpeg", "b64": _b64(data.getvalue())}


def _image_sources(ctx, item):
    spu, scope = item["spu"], item["scope"]
    for view, label in (("front", "参考正面"), ("back", "参考背面")):
        path = ctx.resolve_ref_image(spu, view)
        if path:
            yield "reference", label, path
    for view in item.get("design_image_ids", []):
        path = ctx.resolve_ref_image(spu, view)
        if path:
            yield "design", view, path
    for view, label in (("front", "正面"), ("back", "背面"), ("left", "左侧"), ("right", "右侧")):
        filename = item["disk"].get("renders", {}).get(view)
        path = ctx.resolve_garment_file(scope, spu, filename) if filename else None
        if path:
            yield "render", label, path


def _viewer_code():
    css_bytes = (PUBLIC_DIR / "app.css").read_bytes() + b"\n" + (SHARED_DIR / "dimensions_panel.css").read_bytes()
    out = {
        name: _pack(path.read_bytes()) for name, path in {
            "three": VENDOR_DIR / "three.module.min.js",
            "orbit": VENDOR_DIR / "OrbitControls.js",
            "gltf": VENDOR_DIR / "GLTFExporter.js",
            "studio": PUBLIC_DIR / "studio3d.js",
            "cad": PUBLIC_DIR / "dxf_cad_viewer.js",
            "dim": SHARED_DIR / "dimensions_panel.js",
        }.items()
    }
    out["css"] = _pack(css_bytes)
    return out


def bake_review_html(
    ctx: DatasetViewerServer, *, out_html: Path, title: str, spu: str | None,
    max_bytes: int, max_image_dim: int, jpeg_quality: int,
):
    if max_bytes < 1 or max_image_dim < 1 or not 1 <= jpeg_quality <= 100:
        raise ValueError("Byte and image bounds must be positive. JPEG quality must be 1–100.")
    if out_html.exists():
        with out_html.open("rb") as stream:
            if REVIEW_MARKER not in stream.read(512):
                raise ValueError("Choose a separate --out path for the review HTML.")

    items = ctx.build_state(include_boat=False)["items"]
    selected = [item for item in items if spu is None or spu == item["spu"]]
    if len(selected) != 1:
        raise ValueError("Review requires one garment. Use --garment or select one --spu from --run-root.")
    item = selected[0]
    spu, scope = item["spu"], item["scope"]
    viewer = _viewer_code()
    viewer_size = sum(map(len, viewer.values()))
    if viewer_size >= max_bytes:
        raise ValueError(f"Review budget {max_bytes:,} bytes cannot fit the {viewer_size:,}-byte viewer.")
    meta, meshes = _mesh_bundle(ctx.get_garment_bundle(scope, spu))
    avatars = []
    if item["disk"].get("has_avatar"):
        _, avatars = _mesh_bundle(ctx.get_avatar_bundle(scope, spu), avatar=True)
    avatar_span = _span(avatars) if avatars else 0
    garment_span = _span(meshes)
    dxf_name = item["disk"].get("dxf_file")
    dxf_path = ctx.resolve_garment_file(scope, spu, dxf_name) if dxf_name else None
    cad_json = ctx.get_dxf_json(scope, spu) if dxf_path else b""
    cad = _pack(cad_json) if cad_json else ""
    dxf = _pack(dxf_path.read_bytes()) if dxf_path else ""
    sources = [(group, label, path, hashlib.sha256(path.read_bytes()).digest())
               for group, label, path in _image_sources(ctx, item)]
    try:
        dims = ctx.get_dimensions(scope, spu)
    except Exception:
        dims = None
    base = {
        "spu": spu, "id": item["id"], "cad": cad, "viewer": viewer,
        "category": item.get("category_zh") or item.get("category_en") or "CLO3D",
        "project": item["disk"].get("zprj_file") or "",
        "dimensions": dims,
    }
    template = Template((PUBLIC_DIR / "standalone_review.html").read_text(encoding="utf-8"))
    bootstrap = (PUBLIC_DIR / "standalone_review.js").read_text(encoding="utf-8")
    smallest = math.inf
    thumbnails = {}
    for garment_detail, avatar_detail, image_size, quality, include_dxf in DETAIL_LEVELS:
        parts, cloth_bin, valid_rest = _encode_meshes(meshes, max(0.25, garment_span / garment_detail))
        bodies, avatar_bin, _ = (
            _encode_meshes(avatars, max(0.25, avatar_span / avatar_detail)) if avatars else ([], "", True)
        )
        manifest = _mesh_metadata(meta, parts)
        manifest["hasAvatar"] = bool(avatars)
        pictures = []
        image_blobs = []
        image_ids = {}
        for group, label, path, digest in sources:
            if digest not in image_ids:
                dim = min(max_image_dim, image_size if group == "reference" else round(image_size * 0.69))
                q = min(jpeg_quality, quality)
                key = (digest, dim, q)
                if key not in thumbnails:
                    thumbnails[key] = _thumbnail(path, dim, q)
                image_ids[digest] = len(image_blobs)
                image_blobs.append(thumbnails[key])
            pictures.append({"group": group, "label": label, "image": image_ids[digest]})
        data = dict(
            base, garment=_pack(_json(manifest)), cloth=cloth_bin, garmentFaces=manifest["totalTris"],
            bodies=bodies, avatar=avatar_bin, dxf=dxf if include_dxf else "", dxfName=dxf_name,
            images=pictures, imageBlobs=image_blobs,
            hasRest=valid_rest and any(mesh.is_cloth for mesh in meshes),
            sourceFaces=sum(len(mesh.faces) for mesh in meshes), sourceAvatarFaces=sum(len(mesh.faces) for mesh in avatars),
        )
        payload = _json(data).decode("utf-8").replace("<", "\\u003c")
        result = template.substitute(
            title=html.escape(title), spu=html.escape(spu), data=payload, bootstrap=bootstrap,
        ).encode("utf-8")
        smallest = min(smallest, len(result))
        if len(result) <= max_bytes:
            break
    else:
        raise ValueError(f"Review budget {max_bytes:,} bytes cannot fit this garment. Smallest bake: {smallest:,} bytes.")

    out_html.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=out_html.parent, suffix=".html", delete=False) as temp:
        temp_path = Path(temp.name)
        try:
            temp.write(result)
            temp.close()
            os.replace(temp_path, out_html)
        finally:
            temp_path.unlink(missing_ok=True)

    sizes = {
        "viewer_base64": viewer_size, "garment_base64": len(cloth_bin),
        "avatar_base64": len(avatar_bin), "cad_base64": len(cad), "dxf_base64": len(data["dxf"]),
        "images_base64": sum(len(image["b64"]) for image in image_blobs),
        "garment_header_base64": len(data["garment"]),
    }
    sizes["html_and_metadata"] = len(result) - sum(sizes.values())
    return {
        "out_html": str(out_html.resolve()), "profile": "review", "spu": spu,
        "size_bytes": len(result), "max_bytes": max_bytes, "assets_bytes": sizes,
        "faces": {"source": data["sourceFaces"], "review": manifest["totalTris"]},
        "avatar_faces": {"source": data["sourceAvatarFaces"], "review": sum(p["nf"] for p in bodies)},
        "mesh_groups": len(parts), "cad_pieces": json.loads(cad_json)["summary"]["piece_count"] if cad else 0,
        "images": dict(Counter(pic["group"] for pic in pictures)),
        "thumbnail_targets_px": {
            "reference": min(image_size, max_image_dim),
            "gallery": min(round(image_size * 0.69), max_image_dim),
        },
        "image_quality": min(quality, jpeg_quality), "dxf_download": bool(data["dxf"]),
        "rest_diagnostics": data["hasRest"], "contact_diagnostics": bool(avatars),
    }
