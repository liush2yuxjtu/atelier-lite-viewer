"""Read-only resource estimates for the standalone CLO3D viewer."""

from __future__ import annotations

import hashlib
import math
import shutil
from pathlib import Path
from typing import Iterator, Optional

from server import DatasetViewerServer, REF_IMAGE_SUFFIXES

MIB = 1024 * 1024


def source_downloads(
    ctx: DatasetViewerServer, scope: str, spu: str, disk: dict,
) -> Iterator[tuple[str, str, Path]]:
    for key, label in (("zprj_file", "ZPRJ"), ("obj_file", "OBJ"), ("mtl_file", "MTL")):
        filename = disk.get(key)
        if filename:
            path = ctx.resolve_garment_file(scope, spu, filename)
            if path is not None:
                yield label, filename, path


def _avatar_sample(path: Path, size: int) -> tuple[int, bytes]:
    """Approximate avatar reuse without reading every copy in full."""
    with path.open("rb") as stream:
        start = stream.read(4096)
        stream.seek(max(0, size - 4096))
        end = stream.read(4096)
    return size, hashlib.sha256(start + end).digest()


def estimate_bake(
    ctx: DatasetViewerServer, *, out_html: Optional[Path], include_raw_pattern_png: bool,
    include_source_files: bool = False,
) -> dict:
    state = ctx.build_state(include_boat=False)
    items = state["items"]
    if not items:
        raise RuntimeError("No garments found to bake into standalone HTML.")

    mesh_sizes = []
    avatar_sizes = []
    unique_avatars = {}
    covers = {}
    originals = {}
    numbered_count = dxf_count = dxf_bytes = render_bytes = texture_bytes = 0
    chepei_count = 0
    source_sizes = []
    uncompressed_source_bytes = 0

    for item in items:
        spu, scope = item["spu"], item.get("scope") or "active"
        disk = item["disk"]
        if include_source_files:
            for kind, _, path in source_downloads(ctx, scope, spu, disk):
                size = path.stat().st_size
                source_sizes.append(size)
                if kind != "OBJ":
                    uncompressed_source_bytes += 4 * ((size + 2) // 3)
        if disk.get("has_obj"):
            mesh_sizes.append(disk["obj_size_bytes"])
        if disk.get("has_dxf"):
            dxf_path = ctx.resolve_garment_file(scope, spu, disk["dxf_file"])
            if dxf_path is not None:
                dxf_count += 1
                dxf_bytes += dxf_path.stat().st_size
        if disk.get("has_avatar"):
            avatar = ctx.resolve_avatar_path(scope, spu)
            if avatar is not None:
                size = avatar.stat().st_size
                avatar_sizes.append(size)
                unique_avatars[_avatar_sample(avatar, size)] = size

        design_ids = item.get("design_image_ids", [])
        chepei_views = item.get("gt_chepei_images", [])
        numbered_count += len(design_ids)
        chepei_count += len(chepei_views)
        for view in ("front", "back", *design_ids, *chepei_views):
            ref = ctx.resolve_ref_image(spu, view)
            if ref is None:
                if view in design_ids or view in chepei_views:
                    raise FileNotFoundError(f"Missing reference image during preflight: {spu}/{view}")
                continue
            info = ref.stat()
            images = originals if view in design_ids else covers
            images[(info.st_dev, info.st_ino)] = info.st_size

        renders = set(disk["renders"].values()) | {"comparison_front_back.png", "pattern_2d.png"}
        for name in disk["files"]:
            if name == "pattern_2d.png" and not include_raw_pattern_png:
                continue
            if name not in renders and (not disk.get("has_obj") or Path(name).suffix.lower() not in REF_IMAGE_SUFFIXES):
                continue
            image_file = ctx.resolve_garment_file(scope, spu, name)
            if image_file is not None:
                if name in renders:
                    render_bytes += image_file.stat().st_size
                else:
                    texture_bytes += image_file.stat().st_size

    count = len(items)
    mesh_bytes = sum(mesh_sizes)
    avatar_bytes = sum(unique_avatars.values())
    cover_bytes = sum(covers.values())
    original_bytes = sum(originals.values())
    original_encoded = sum(4 * ((size + 2) // 3) for size in originals.values())
    # Bounds use the source inventory and typical compression ratios. The baker may
    # reuse more assets or embed fewer candidate textures than the inventory counts.
    html_low = MIB / 2 + original_encoded + 0.12 * mesh_bytes + 0.25 * dxf_bytes + 0.30 * render_bytes + 0.12 * avatar_bytes
    html_high = (MIB + original_encoded + 0.40 * mesh_bytes + 0.80 * dxf_bytes + 1.34 * render_bytes
                 + 0.85 * cover_bytes + 0.35 * texture_bytes + 0.35 * avatar_bytes)
    source_bytes = sum(source_sizes)
    html_low += uncompressed_source_bytes
    html_high += sum(4 * ((size + 2) // 3) + 256 for size in source_sizes)
    image_mib = (cover_bytes + original_bytes + render_bytes + texture_bytes) / MIB
    mesh_mib = mesh_bytes / MIB
    seconds_low = 1 + 0.45 * count + 0.04 * mesh_mib + 0.012 * image_mib
    seconds_high = 2 + 1.20 * count + 0.16 * mesh_mib + 0.040 * image_mib

    # The writer retains a bounded set of parsed assets and encodes one asset at
    # a time. Model the cache and the largest input instead of the final HTML size.
    cache_meshes = sum(sorted(mesh_sizes, reverse=True)[:8])
    cache_avatars = sum(sorted(avatar_sizes, reverse=True)[:3])
    largest = max([*mesh_sizes, *avatar_sizes, *originals.values(), *source_sizes], default=0)
    memory_low = 80 * MIB + 0.45 * cache_meshes + 0.40 * cache_avatars + 2 * largest
    memory_high = 160 * MIB + 2 * cache_meshes + 2 * cache_avatars + 10 * largest

    target = out_html.expanduser().resolve() if out_html is not None else None
    parent = target.parent if target is not None else Path.cwd()
    while not parent.is_dir():
        parent = parent.parent
    disk_usage = shutil.disk_usage(parent)
    return {
        "mode": "preflight",
        "run_root": str(ctx.run_root),
        "out_html": str(target) if target is not None else None,
        "garment_count": count,
        "garments_with_3d": len(mesh_sizes),
        "garments_with_dxf": dxf_count,
        "numbered_originals": numbered_count,
        "chepei_photos": chepei_count,
        "quarantined_entries": state["counts"].get("quarantined", 0),
        "numbered_original_source_bytes": original_bytes,
        **({"source_downloads": len(source_sizes), "source_download_bytes": source_bytes}
           if include_source_files else {}),
        "estimated_html_bytes": {"low": math.ceil(html_low), "high": math.ceil(html_high)},
        "estimated_bake_seconds": {"low": math.ceil(seconds_low), "high": math.ceil(seconds_high)},
        "estimated_peak_rss_bytes": {"low": math.ceil(memory_low), "high": math.ceil(memory_high)},
        "disk_checked_at": str(parent),
        "available_disk_bytes": disk_usage.free,
        "estimate_basis": "Source file inventory and approximate compression, timing and cache sizes.",
    }
