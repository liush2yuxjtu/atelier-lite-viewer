"""Read, orient and draw AAMA pieces without editing the source DXF."""

from __future__ import annotations

from dataclasses import dataclass, field
from html import escape
from math import cos, hypot, isfinite, radians, sin
from pathlib import Path
import re

Point = tuple[float, float]
Bounds = tuple[float, float, float, float]


@dataclass
class Curve:
    points: list[Point] = field(default_factory=list)
    closed: bool = False


@dataclass
class Piece:
    name: str
    cut: list[Curve] = field(default_factory=list)
    sew: list[Curve] = field(default_factory=list)
    grains: list[list[Point]] = field(default_factory=list)
    marks: list[tuple[Point, str]] = field(default_factory=list)


def dxf_records(path: Path):
    data = path.read_bytes()
    try:
        decoded = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        decoded = data.decode("gb18030", errors="replace")
    lines = iter(decoded.splitlines())
    kind = ""
    groups = []
    for code, value in zip(lines, lines):
        code, value = code.strip(), value.strip()
        if code == "0":
            if kind:
                yield kind, groups
            kind, groups = value, []
        else:
            groups.append((code, value))
    if kind:
        yield kind, groups


def point(groups: dict[str, str], x: str = "10", y: str = "20") -> Point | None:
    try:
        px, py = float(groups[x]), float(groups[y])
    except (KeyError, ValueError):
        return None
    return (px, py) if isfinite(px) and isfinite(py) else None


def read_pieces(path: Path, *, placed: bool = False) -> tuple[list[Piece], list[Curve]]:
    pieces: list[Piece] = []
    flat: list[Curve] = []
    inserts: list[dict[str, str]] = []
    piece: Piece | None = None
    polyline: Curve | None = None
    section = ""

    for kind, fields in dxf_records(path):
        groups = dict(fields)
        if kind == "VERTEX":
            vertex = point(groups)
            if polyline is not None and vertex is not None:
                polyline.points.append(vertex)
            continue
        polyline = None
        if kind == "SECTION":
            section = groups.get("2", "")
        elif kind == "BLOCK" and section == "BLOCKS":
            piece = Piece(groups.get("2", "裁片"))
        elif kind == "ENDBLK" and piece is not None:
            piece.cut = [curve for curve in piece.cut if len(curve.points) >= 2]
            piece.sew = [curve for curve in piece.sew if len(curve.points) >= 2]
            if piece.cut:
                pieces.append(piece)
            piece = None
        elif kind == "ENDSEC":
            section, piece = "", None
        elif placed and kind == "INSERT" and section == "ENTITIES":
            inserts.append(groups)

        layer = groups.get("8", "0")
        if piece is not None and kind == "TEXT":
            anchor = point(groups)
            label = groups.get("1", "")
            if anchor is not None and label in DIRECTION_MARKS:
                piece.marks.append((anchor, label))
        if kind not in {"LINE", "POLYLINE", "LWPOLYLINE"}:
            continue
        if piece is not None:
            if layer == "7" and kind == "LINE":
                start, end = point(groups), point(groups, "11", "21")
                if start is not None and end is not None and start != end:
                    piece.grains.append([start, end])
            target = {"1": piece.cut, "14": piece.sew}.get(layer)
        else:
            # The corpus also has flattened exports with all geometry on layer 11.
            target = flat if section == "ENTITIES" and layer in {"0", "1", "11", "14"} else None
        if target is None:
            continue

        if kind == "LINE":
            start, end = point(groups), point(groups, "11", "21")
            if start is not None and end is not None:
                target.append(Curve([start, end]))
            continue

        try:
            closed = bool(int(groups.get("70", "0")) & 1)
        except ValueError:
            closed = False
        curve = Curve(closed=closed)
        target.append(curve)
        if kind == "POLYLINE":
            polyline = curve
            continue
        x = None
        for code, value in fields:
            if code == "10":
                x = value
            elif code == "20" and x is not None:
                vertex = point({"10": x, "20": value})
                if vertex is not None:
                    curve.points.append(vertex)
                x = None

    if inserts:
        by_name = {part.name: part for part in pieces}
        used = {rec.get("2") for rec in inserts}
        pieces = [apply_insert(by_name[rec["2"]], rec) for rec in inserts if rec.get("2") in by_name]
        pieces.extend(part for name, part in by_name.items() if name not in used)
    return pieces, [curve for curve in flat if len(curve.points) >= 2]


def apply_insert(piece: Piece, groups: dict[str, str]) -> Piece:
    def number(code: str, default: float) -> float:
        try:
            value = float(groups.get(code, default))
            return value if isfinite(value) else default
        except ValueError:
            return default

    sx, sy = number("41", 1), number("42", 1)
    tx, ty = number("10", 0), number("20", 0)
    angle = radians(number("50", 0))
    c, s = cos(angle), sin(angle)

    def move(p: Point) -> Point:
        x, y = p[0] * sx, p[1] * sy
        return x * c - y * s + tx, x * s + y * c + ty

    return Piece(
        piece.name,
        [Curve([move(p) for p in line.points], line.closed) for line in piece.cut],
        [Curve([move(p) for p in line.points], line.closed) for line in piece.sew],
        [[move(p) for p in grain] for grain in piece.grains],
        [(move(p), label) for p, label in piece.marks],
    )


def bounds(curves: list[Curve]) -> Bounds:
    xs, ys = zip(*(p for curve in curves for p in curve.points))
    return min(xs), min(ys), max(xs), max(ys)


DIRECTION_MARKS = {
    "肩": 1, "肩点": 1, "领口": 1, "前领": 1, "后领": 1, "袖山": 1, "袖顶": 1,
    "脚口": -1, "下摆": -1, "摆口": -1, "袖口": -1,
}
SLEEVE = re.compile(r"(?:前|后|左|右)*袖(?:子|片)?(?:面|里)?")
BODICE = re.compile(r"[前后](?:左|右|中|侧)*(?:幅|片|身|大身|上|下)?(?:面|里)?")
UPPER_PANEL = re.compile(r"[前后](?:左|右|中|侧)?上(?:幅|片)?")
SPLIT_BODICE = re.compile(r"[前后][左右](?:幅|片|身|大身)?(?:面|里)?")
WHOLE_BODICE = re.compile(r"[前后](?:幅|片|身|大身)?")


def piece_part(piece: Piece) -> str:
    name_fields = piece.name.rsplit(".", 2)
    if len(name_fields) > 1:
        return name_fields[-2]
    # CLO uses these names for the same parts in its native DXF export.
    clo_name = re.sub(r"_[a-z0-9]+$", "", piece.name, flags=re.IGNORECASE)
    match = re.fullmatch(r"(front|back|sleeve)([lr]?)", clo_name, re.IGNORECASE)
    if match:
        part, side = match.group(1).lower(), match.group(2).lower()
        if part == "sleeve":
            return "袖"
        return {"front": "前", "back": "后"}[part] + {"": "", "l": "左", "r": "右"}[side]
    return piece.name


def grainline(piece: Piece) -> list[Point]:
    return max(piece.grains, key=lambda p: hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]), default=[])


def end_profile(outline: list[Point], box: Bounds, end: float, direction: int) -> tuple[float, float]:
    """Measure a flat hem or cuff and the opening between two shoulders."""
    x0, y0, x1, y1 = box
    width, height = max(x1 - x0, 1e-6), y1 - y0
    edges = list(zip(outline, outline[1:] + outline[:1]))

    def intersections(depth: float) -> list[float]:
        y = end + direction * height * depth
        return sorted((ax + (bx - ax) * (y - ay) / (by - ay) - x0) / width
                      for (ax, ay), (bx, by) in edges if min(ay, by) <= y < max(ay, by))

    slices = [intersections(depth) for depth in (0.035, 0.075, 0.14, 0.21)]
    spans = [xs[-1] - xs[0] if xs else 0.0 for xs in slices]
    edge_width = (spans[0] + spans[1]) / 2
    inner_width = max(edge_width, spans[2], spans[3], 1e-6)
    neckline = 0.0
    for xs in slices[:2]:
        for a, b, c, d in zip(xs[::2], xs[1::2], xs[2::2], xs[3::2]):
            if b - a > 0.025 and d - c > 0.025 and b < 0.55 and c > 0.45:
                neckline += max(0.0, c - b) / 2
    return 0.65 * edge_width / inner_width + 0.35 * edge_width, neckline


def paired_cross_grain(pieces: list[Piece]) -> set[int]:
    """Use another cut of the same body or the matching front/back length."""
    horizontal = []
    vertical = []
    for i, piece in enumerate(pieces):
        part = piece_part(piece)
        axis = grainline(piece)
        if not WHOLE_BODICE.fullmatch(part) or not axis:
            continue
        (ax, ay), (bx, by) = axis
        dx, dy = abs(bx - ax), abs(by - ay)
        x0, y0, x1, y1 = bounds(piece.cut)
        cut = (i, piece.name, part[0], x1 - x0, y1 - y0)
        if dx > 3 * dy:
            horizontal.append(cut)
        elif dy > 3 * dx:
            vertical.append(cut)

    preferred = {
        i for i, name, _, w, h in horizontal
        if any(name == other and abs(w - vw) < 0.15 * w and abs(h - vh) < 0.15 * h
               for _, other, _, vw, vh in vertical)
    }
    if len(horizontal) == 2 and not vertical:
        (i, _, front, w1, h1), (j, _, back, w2, h2) = horizontal
        if front != back and max(h1, h2) < 1.10 * min(h1, h2) and max(w1, w2) > 1.45 * min(w1, w2):
            preferred.update((i, j))
    return preferred


def orient(piece: Piece, paired_cross: bool) -> tuple[list[Curve], list[Curve], list[Point], Bounds]:
    x0, y0, x1, y1 = bounds(piece.cut)
    grain = grainline(piece)
    if grain:
        dx, dy = grain[1][0] - grain[0][0], grain[1][1] - grain[0][1]
    else:
        dx, dy = (1.0, 0.0) if x1 - x0 > y1 - y0 else (0.0, 1.0)
    horizontal = abs(dx) > abs(dy)
    length = hypot(dx, dy)
    sign = -1 if (dx if horizontal else dy) < 0 else 1
    ux, uy = sign * dx / length, sign * dy / length
    part = piece_part(piece)
    sleeve = SLEEVE.fullmatch(part)
    bodice = BODICE.fullmatch(part)
    upper_panel = UPPER_PANEL.fullmatch(part)
    narrow_upper = upper_panel and min(x1 - x0, y1 - y0) < 0.25 * max(x1 - x0, y1 - y0)
    bias_panel = (grain and SPLIT_BODICE.fullmatch(part) and min(abs(ux), abs(uy)) > 0.20
                  and y1 - y0 > 1.15 * (x1 - x0))
    if bias_panel:
        ux, uy = 0.0, 1.0
    outline = max((curve.points for curve in piece.cut), key=len)

    def end_scores(x_axis: float, y_axis: float) -> tuple[Bounds, tuple[float, float], tuple[float, float]]:
        points = [(y_axis * (x - x0) - x_axis * (y - y0),
                   x_axis * (x - x0) + y_axis * (y - y0)) for x, y in outline]
        box = bounds([Curve(points)])
        return box, end_profile(points, box, box[1], 1), end_profile(points, box, box[3], -1)

    box, (bottom_score, bottom_neck), (top_score, top_neck) = end_scores(ux, uy)
    cross_grain = False
    if grain and horizontal and (sleeve or bodice) and not (bias_panel or narrow_upper):
        # Some factory panels use cross-grain cutting. Compare the two axes
        # before using the grainline as the anatomical up direction.
        cross_box, (cross_bottom, cross_bottom_neck), (cross_top, cross_top_neck) = end_scores(-uy, ux)
        across_width, across_height = cross_box[2] - cross_box[0], cross_box[3] - cross_box[1]
        along_width, along_height = box[2] - box[0], box[3] - box[1]
        along_neck = abs(bottom_neck - top_neck)
        stronger_neck = bodice and abs(cross_bottom_neck - cross_top_neck) > along_neck + 0.10
        stronger_hem = abs(cross_bottom - cross_top) > abs(bottom_score - top_score) + 0.075
        tall_bodice = (bodice and along_width > 1.45 * along_height and across_height > 1.15 * across_width
                       and max(cross_bottom, cross_top) > max(bottom_score, top_score) - 0.045)
        if paired_cross or stronger_neck or tall_bodice or (along_neck < 0.12 and stronger_hem):
            ux, uy = -uy, ux
            bottom_score, top_score = cross_bottom, cross_top
            bottom_neck, top_neck = cross_bottom_neck, cross_top_neck
            cross_grain = True

    def rotate(p: Point) -> Point:
        x, y = p[0] - x0, p[1] - y0
        return uy * x - ux * y, ux * x + uy * y

    def map_curves(curves: list[Curve]) -> list[Curve]:
        return [Curve([rotate(p) for p in curve.points], curve.closed) for curve in curves]

    cut, sew = map_curves(piece.cut), map_curves(piece.sew)
    axis = [rotate(p) for p in grain]
    box = bounds(cut)
    _, bottom, _, top = box
    margin = 0.18 * (top - bottom)
    middle = (top + bottom) / 2
    hints = [DIRECTION_MARKS[label] * (rotate(p)[1] - middle) for p, label in piece.marks]
    hints = [hint for hint in hints if abs(hint) >= margin]
    # A spliced upper panel ends at a seam, so that edge is a poor hem cue.
    source_up = not horizontal or cross_grain or bias_panel
    hem_margin = (0.16 if bodice else 0.10) if source_up else 0.04
    if hints:
        upside_down = sum(hints) < 0
    elif bodice and abs(bottom_neck - top_neck) > 0.10:
        upside_down = bottom_neck > top_neck
    else:
        upside_down = not (upper_panel and source_up) and top_score > bottom_score + hem_margin
    if upside_down:
        for curve in cut + sew:
            curve.points = [(-x, -y) for x, y in curve.points]
        axis = [(-x, -y) for x, y in axis]
        box = bounds(cut)
    return cut, sew, axis, box


def pack(sizes: list[Point], width: int, height: int) -> tuple[float, dict[int, Point]]:
    """Use a single scale and height-sorted shelves with fixed screen-space gutters."""
    pad, gap = 14, 11
    inner_width, inner_height = width - 2 * pad, height - 2 * pad
    order = sorted(range(len(sizes)), key=lambda i: (sizes[i][1], sizes[i][0]), reverse=True)

    def rows_at(scale: float):
        rows: list[list[int]] = []
        widths: list[float] = []
        for i in order:
            w = sizes[i][0] * scale
            for j, row in enumerate(rows):
                if widths[j] + gap + w <= inner_width:
                    row.append(i)
                    widths[j] += gap + w
                    break
            else:
                rows.append([i])
                widths.append(w)
        return rows, widths

    lo = 0.0
    hi = min(inner_width / max(w for w, _ in sizes), inner_height / max(h for _, h in sizes))
    for _ in range(22):
        scale = (lo + hi) / 2
        rows, _ = rows_at(scale)
        if sum(sizes[row[0]][1] * scale for row in rows) + gap * (len(rows) - 1) <= inner_height:
            lo = scale
        else:
            hi = scale

    rows, widths = rows_at(lo)
    heights = [sizes[row[0]][1] * lo for row in rows]
    y = (height - sum(heights) - gap * (len(rows) - 1)) / 2
    positions = {}
    for row, row_width, row_height in zip(rows, widths, heights):
        x = (width - row_width) / 2
        for i in row:
            w, h = sizes[i]
            positions[i] = (x, y + (row_height - h * lo) / 2)
            x += w * lo + gap
        y += row_height + gap
    return lo, positions


def path_data(curves: list[Curve], box: Bounds, x: float, y: float, scale: float) -> str:
    x0, _, _, y1 = box
    paths = []
    for curve in curves:
        points = " L".join(f"{x + (px - x0) * scale:.2f},{y + (y1 - py) * scale:.2f}" for px, py in curve.points)
        paths.append(f"M{points}" + (" Z" if curve.closed else ""))
    return " ".join(paths)


def drafting_svg(path: Path, width: int, height: int) -> str:
    pieces, flat = read_pieces(path)
    paths = []
    if pieces:
        paired_cross = paired_cross_grain(pieces)
        oriented = [orient(piece, i in paired_cross) for i, piece in enumerate(pieces)]
        sizes = [(max(x1 - x0, 1e-3), max(y1 - y0, 1e-3)) for _, _, _, (x0, y0, x1, y1) in oriented]
        scale, positions = pack(sizes, width, height)
        for i, (cut, sew, grain, box) in enumerate(oriented):
            x, y = positions[i]
            paths.append(f'<g class="piece"><title>{escape(pieces[i].name)}</title>')
            for curve in cut:
                fill = "#E0ECFF" if curve.closed else "none"
                paths.append(f'<path class="cut" d="{path_data([curve], box, x, y, scale)}" fill="{fill}" stroke="#0F172A" stroke-width="3.2"/>')
            if sew:
                paths.append(f'<path class="sew" d="{path_data(sew, box, x, y, scale)}" fill="none" stroke="#2563EB" stroke-opacity="0.55" stroke-width="1.5" stroke-dasharray="4 3"/>')
            if grain and min(sizes[i]) * scale >= 24:
                x0, _, _, y1 = box
                (ax, ay), (bx, by) = [(x + (px - x0) * scale, y + (y1 - py) * scale) for px, py in grain]
                if abs(ay - by) < 1e-6:
                    direction = "cross"
                    ay = by = (ay + by) / 2
                elif abs(ax - bx) < 1e-6:
                    direction = "vertical"
                    ax = bx = (ax + bx) / 2
                    ay, by = max(ay, by), min(ay, by)
                else:
                    direction = "bias"
                    if ay < by:
                        ax, ay, bx, by = bx, by, ax, ay
                paths.append(
                    f'<line class="grain" data-direction="{direction}" x1="{ax:.2f}" y1="{ay:.2f}" '
                    f'x2="{bx:.2f}" y2="{by:.2f}" stroke="#DC2626" stroke-width="2" marker-end="url(#grain-tip)"/>'
                )
            paths.append('</g>')
    elif flat:
        box = bounds(flat)
        w, h = max(box[2] - box[0], 1e-3), max(box[3] - box[1], 1e-3)
        scale = min((width - 28) / w, (height - 28) / h)
        d = path_data(flat, box, (width - w * scale) / 2, (height - h * scale) / 2, scale)
        paths.append(f'<path class="flat" d="{d}" fill="none" stroke="#0F172A" stroke-width="2.2"/>')
    else:
        return ""

    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}">'
        '<defs><pattern id="draft-grid" width="16" height="16" patternUnits="userSpaceOnUse">'
        '<path d="M16 0H0V16" fill="none" stroke="#E2E8F0" stroke-width="1"/>'
        '</pattern><marker id="grain-tip" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" '
        'markerHeight="8" markerUnits="userSpaceOnUse" orient="auto">'
        '<path d="M1 1l6 3-6 3" fill="none" stroke="#DC2626" stroke-width="1.5"/>'
        '</marker></defs><rect width="100%" height="100%" fill="#FFFFFF"/>'
        '<rect width="100%" height="100%" fill="url(#draft-grid)"/>'
        f'<g stroke-linecap="round" stroke-linejoin="round">{"".join(paths)}</g></svg>'
    )
