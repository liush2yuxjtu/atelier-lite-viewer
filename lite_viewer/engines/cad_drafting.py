"""Lay out native DXF geometry for the interactive and static drafting views."""

from __future__ import annotations

from collections import defaultdict, deque
from html import escape
from pathlib import Path
import re

from dxf_drafting import Curve, Piece, orient, pack, paired_cross_grain, path_data, read_pieces


def is_layout_frame(piece: dict) -> bool:
    # CLO writes the bounds of the entire sheet as a separate layer-1 block.
    return re.fullmatch(r"BoundingBox_[-0-9]+", piece["name"], re.IGNORECASE) is not None


def upright_layout(path: Path, pieces: list[dict]) -> tuple[list[dict], tuple]:
    details = defaultdict(deque)
    for part in read_pieces(path, placed=True)[0]:
        details[part.name].append(part)

    drafting = []
    layers = []
    for pc in pieces:
        part = details[pc["name"]].popleft() if details[pc["name"]] else None
        cut = [Curve(ring, True) for ring in pc["outer_rings"]]
        internal = pc["internal_lines"]
        sew = [Curve(line["pts"], line["closed"]) for line in internal]
        line_layers = [line["layer"] for line in internal]
        if part:
            sew.extend(part.sew)
            line_layers.extend(["14"] * len(part.sew))
        grain = [list(line) for line in pc["grainlines"] if line[0] != line[1]]
        drafting.append(Piece(pc["name"], cut, sew, grain, part.marks if part else []))
        layers.append(line_layers)

    cross_grain = paired_cross_grain(drafting)
    oriented = [orient(part, i in cross_grain) for i, part in enumerate(drafting)]
    if not oriented:
        return [], (0.0, 0.0, 1.0, 1.0)
    sizes = [(max(x1 - x0, 0.01), max(y1 - y0, 0.01)) for _, _, _, (x0, y0, x1, y1) in oriented]
    board_w, board_h = 1248, 652
    scale, positions = pack(sizes, board_w, board_h)
    out = []
    for i, (pc, (cut, sew, grain, box)) in enumerate(zip(pieces, oriented)):
        x, y = positions[i]
        x0, y0, x1, y1 = box
        dx, dy = x / scale - x0, -y / scale - y1
        w, h = sizes[i]

        def translate(points):
            return [[round(px + dx, 3), round(py + dy, 3)] for px, py in points]

        clipped_grain = _clip_grainline(grain, box)
        out.append({
            **pc,
            "width_cm": round(w / 10, 1),
            "height_cm": round(h / 10, 1),
            "bbox": (x0 + dx, y0 + dy, x1 + dx, y1 + dy),
            "outer_rings": [translate(line.points) for line in cut],
            "internal_lines": [
                {"pts": translate(line.points), "layer": layer, "closed": line.closed}
                for line, layer in zip(sew, layers[i])
            ],
            "grainlines": [translate(clipped_grain)] if clipped_grain else [],
        })
    return out, (0.0, -board_h / scale, board_w / scale, 0.0)


def _clip_grainline(grain: list, box: tuple) -> list:
    if not grain:
        return []
    start, end = sorted(grain, key=lambda pt: (pt[1], pt[0]))
    x, y = start
    dx, dy = end[0] - x, end[1] - y
    x0, y0, x1, y1 = box
    # Native CLO grain marks can extend outside narrow trims. Clip the mark
    # along its original axis so it cannot cross into another piece.
    low, high = 0.0, 1.0
    for direction, offset in ((-dx, x - x0), (dx, x1 - x), (-dy, y - y0), (dy, y1 - y)):
        if abs(direction) < 1e-8:
            if offset < 0:
                return []
        elif direction < 0:
            low = max(low, offset / direction)
        else:
            high = min(high, offset / direction)
    return [(x + t * dx, y + t * dy) for t in (low, high)] if high > low else []


def render_sheet(data: dict, width: int, height: int, *, grid: bool, labels: bool, dims: bool, grain: bool) -> str:
    """Draw the same positioned pieces as the interactive SVG."""
    box = data["layout_bbox"]
    x0, y0, x1, y1 = box
    scale = min((width - 26) / max(x1 - x0, 1), (height - 26) / max(y1 - y0, 1))
    x = (width - (x1 - x0) * scale) / 2
    y = (height - (y1 - y0) * scale) / 2
    content = []
    for part in data["pieces"]:
        outline = [Curve(ring, True) for ring in part["outer_rings"]]
        content.append(f'<g class="piece"><title>{escape(part["display_name"])}</title>')
        draw = path_data(outline, box, x, y, scale)
        content.append(f'<path class="cut" d="{draw}" fill="#E0ECFF" fill-rule="evenodd" stroke="#0F172A" stroke-width="2.6"/>')
        for line in part["internal_lines"]:
            closed_cut = line["layer"] == "11"
            draw = path_data([Curve(line["pts"], line["closed"] or closed_cut)], box, x, y, scale)
            if closed_cut:
                content.append(f'<path d="{draw}" fill="#FFF" stroke="#0F172A" stroke-width="1.4"/>')
            else:
                content.append(f'<path class="sew" d="{draw}" fill="none" stroke="#2563EB" stroke-width="1.5" stroke-dasharray="5 4"/>')
        if grain:
            for axis in part["grainlines"]:
                (ax, ay), (bx, by) = [(x + (px - x0) * scale, y + (y1 - py) * scale) for px, py in axis]
                if (bx - ax) ** 2 + (by - ay) ** 2 >= 64:
                    content.append(
                        f'<line class="grain" x1="{ax:.2f}" y1="{ay:.2f}" x2="{bx:.2f}" y2="{by:.2f}" '
                        'stroke="#DC2626" stroke-width="2" marker-end="url(#grain-tip)"/>'
                    )
        if labels or dims:
            text = [part["zh_label"]] if labels else []
            if dims:
                text.append(f'{part["width_cm"]:g} × {part["height_cm"]:g} cm')
            cx = x + (part["center"][0] - x0) * scale
            bottom = y + (y1 - part["bbox"][1]) * scale + 12
            content.append(
                f'<text x="{cx:.1f}" y="{min(bottom, height - 5):.1f}" text-anchor="middle" '
                f'fill="#334155" font-size="11">{escape(" · ".join(text))}</text>'
            )
        content.append("</g>")

    background = '<rect width="100%" height="100%" fill="url(#draft-grid)"/>' if grid else ""
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}">'
        '<defs><pattern id="draft-grid" width="16" height="16" patternUnits="userSpaceOnUse">'
        '<path d="M16 0H0V16" fill="none" stroke="#E2E8F0" stroke-width="1"/>'
        '</pattern><marker id="grain-tip" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" '
        'markerHeight="8" markerUnits="userSpaceOnUse" orient="auto">'
        '<path d="M1 1l6 3-6 3" fill="none" stroke="#DC2626" stroke-width="1.5"/>'
        '</marker></defs><rect width="100%" height="100%" fill="#FFF"/>'
        f'{background}<g stroke-linecap="round" stroke-linejoin="round" font-family="system-ui, sans-serif">{"".join(content)}</g></svg>'
    )
