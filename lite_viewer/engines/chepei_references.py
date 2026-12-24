from __future__ import annotations

import re
from pathlib import Path
from typing import Any


CHEPEI_VIEW = re.compile(r"chepei-[1-9][0-9]*")
PHOTO_SUFFIXES = {".jpg", ".jpeg", ".png", ".webp"}


def chepei_references(
    garment_dir: Path,
    metadata: dict[str, Any],
    *,
    trusted_roots: tuple[Path, ...] = (),
) -> tuple[dict[str, Path], list[str]]:
    """Resolve ordered sample photos and notes from garment metadata."""
    garment_dir = garment_dir.resolve()
    roots = (garment_dir, *trusted_roots)
    primary = metadata.get("primary_images")
    paths = metadata.get("gt_chepei_images") or metadata.get("finished_garment")
    if not paths and isinstance(primary, dict):
        paths = primary.get("finished_garment")
    if isinstance(paths, str):
        paths = [paths]

    images: dict[str, Path] = {}
    for raw in paths if isinstance(paths, list) else []:
        if not isinstance(raw, str) or not raw.strip():
            continue
        try:
            target = (garment_dir / Path(raw.strip()).expanduser()).resolve()
            if (
                target.suffix.lower() in PHOTO_SUFFIXES
                and any(target.is_relative_to(root) for root in roots)
                and target.is_file()
                and target not in images.values()
            ):
                images[f"chepei-{len(images) + 1}"] = target
        except (OSError, RuntimeError, ValueError):
            continue

    raw_notes = metadata.get("gt_red_notes")
    if isinstance(raw_notes, str):
        raw_notes = [raw_notes]
    if not isinstance(raw_notes, list):
        raw_notes = []
    notes = [note.strip() for note in raw_notes if isinstance(note, str) and note.strip()]
    return images, notes
