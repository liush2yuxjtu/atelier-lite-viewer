"""Deterministic paper-pattern diagnostics for the CLO3D headless check."""
from __future__ import annotations

from bisect import bisect_right
from dataclasses import dataclass
import math
from pathlib import Path
import re

from clo_luna_dxf_review import parse_aama_dxf
from clo_verification_ladder import ring_error, section_spans

DXF_JOIN_TOLERANCE_MM = 0.15


@dataclass
class Piece:
    name: str
    role: str
    ring: list
    width: float
    height: float
    grain_deg: float | None
    dart_markers: int
    shaping_marks: int
    joined_vertices: int

    def slice_width(self, fraction):
        """Outside span at a fraction of the height measured from the hem."""
        spans = section_spans(self.ring, fraction * self.height)
        return spans[-1][1] - spans[0][0]

    def vertical(self, fractions):
        ring = [(y, x) for x, y in self.ring]
        return [section_spans(ring, f * self.width) for f in fractions]


def _outline(points):
    ring = []
    for point in points:
        if not ring or point != ring[-1]:
            ring.append(point)
    if ring and ring[-1] == ring[0]:
        ring.pop()
    if len(ring) >= 3:
        xs, ys = zip(*ring)
        width, height = max(xs)-min(xs), max(ys)-min(ys)
        perimeter = sum(math.dist(a, b) for a, b in zip(ring, ring[1:] + ring[:1]))
        if not all(math.isfinite(v) for v in (width * height, perimeter)):
            raise ValueError("Outer contour dimensions exceed numeric range")
    issue = ring_error(ring)
    # Some factory exports double back by a fraction of a millimeter at a
    # notch. Merge only consecutive near-coincident points and recheck.
    if issue in ("self_crossing", "repeated_vertex"):
        joined = [ring[0]]
        for point in ring[1:]:
            if math.dist(point, joined[-1]) > DXF_JOIN_TOLERANCE_MM:
                joined.append(point)
        if math.dist(joined[0], joined[-1]) <= DXF_JOIN_TOLERANCE_MM:
            joined.pop()
        if len(joined) < len(ring) and ring_error(joined) is None:
            return joined, len(ring)-len(joined)
    if issue:
        raise ValueError(f"Invalid outer contour: {issue}")
    return ring, 0


def _piece(row, mm_per_unit):
    if not row["outer_explicitly_closed"]:
        raise ValueError("Open outer contour")
    if not all(math.isfinite(row[k]) for k in ("area_cm2", "perimeter_cm")):
        raise ValueError("Outer contour measurements exceed numeric range")
    rotation = row["layout_rotation_deg"]
    rad = math.radians(rotation)
    cos, sin = math.cos(rad), math.sin(rad)
    def orientation(points):
        return [((cos*x + sin*y)*mm_per_unit, (-sin*x + cos*y)*mm_per_unit) for x, y in points]

    outlines = [_outline(orientation(r)) for r in row["outer_rings"]]
    ring = outlines[0][0]
    x0, y0 = min(x for x, _ in ring), min(y for _, y in ring)
    ring = [(x-x0, y-y0) for x, y in ring]
    width, height = max(x for x, _ in ring), max(y for _, y in ring)
    grain = None
    if len(row["grainlines"]) == 1:
        a, b = row["grainlines"][0]
        if a != b:
            grain = math.remainder(math.degrees(math.atan2(b[0]-a[0], b[1]-a[1])) + rotation, 180)
    # Exclude closed rectangles and drill marks from dart evidence. An
    # elongated, pointed V or diamond is a dart candidate in AAMA layer 8/11.
    darts = 0
    shaping = 0
    for line in row["internal_lines"]:
        pts = list(dict.fromkeys(orientation(line["pts"])))
        if len(pts) <= 1:
            continue
        dx = max(x for x, _ in pts) - min(x for x, _ in pts)
        dy = max(y for _, y in pts) - min(y for _, y in pts)
        if not line["closed"] and math.hypot(dx, dy) >= 0.15 * height:
            shaping += 1
        if (len(pts), line["closed"]) not in ((3, False), (4, True)):
            continue
        if min(dx, dy) <= 0 or max(dx, dy) / min(dx, dy) < 1.8:
            continue
        if any(4 < abs(_angle(pts[i-1], pts[i], pts[(i+1) % len(pts)])) <= 45
               for i in (range(len(pts)) if line["closed"] else (1,))):
            darts += 1
    return Piece(row["name"], row["role"], ring, width, height, grain, darts, shaping,
                 sum(joins for _, joins in outlines))


def _angle(a, p, b):
    u, v = (a[0]-p[0], a[1]-p[1]), (b[0]-p[0], b[1]-p[1])
    return math.degrees(math.remainder(math.atan2(v[1], v[0])-math.atan2(u[1], u[0]), math.tau))


def _turns(ring, span):
    """Measure angles with arc-length tangents so DXF tessellation density is irrelevant."""
    edges = list(zip(ring, ring[1:] + ring[:1]))
    orientation = -1 if sum(a[0]*b[1]-b[0]*a[1] for a, b in edges) > 0 else 1
    distances = [0.0]
    for a, b in edges:
        distances.append(distances[-1] + math.dist(a, b))

    def at(distance):
        d = distance % distances[-1]
        i = bisect_right(distances, d) - 1
        a, b = edges[i]
        t = (d-distances[i])/(distances[i+1]-distances[i])
        return (a[0] + t*(b[0]-a[0]), a[1] + t*(b[1]-a[1]))

    return [orientation * _angle(at(d-span), p, at(d+span)) for d, p in zip(distances, ring)]


def _rounded(values):
    return [round(v, 3) for v in values]


def _finding(code, pieces, observed, rule, fix, severity="WARN"):
    return {"code": f"PATTERN_2D_{code}", "severity": severity, "metric": f"pattern_2d.{code.lower()}",
            "pieces": [p.name for p in pieces], "observed": observed, "threshold": rule,
            "recommended_fix": fix}


def _bodice_findings(front, back, widths):
    if not (widths[front.name] and widths[back.name]):
        return []
    if front.dart_markers or back.dart_markers:
        return []
    f30, f50, f60 = widths[front.name]
    b30, b50, b60 = widths[back.name]
    swell, excess = max(f50, f60)-f30, max(f50-b50, f60-b60)
    observed = {"front_w30_w50_w60_mm": _rounded([f30, f50, f60]),
                "back_w30_w50_w60_mm": _rounded([b30, b50, b60]),
                "front_expansion_mm": round(swell, 3), "front_back_excess_mm": round(excess, 3),
                "front_height_mm": round(front.height, 3), "back_height_mm": round(back.height, 3),
                "dart_markers": [front.dart_markers, back.dart_markers]}
    findings = []
    if swell >= .22 * f30 and excess >= .14 * b50:
        findings.append(_finding("BODICE_BUST_WING", [front, back], observed,
                                 {"min_expansion_over_front_w30": .22, "min_excess_over_back_w50": .14},
                                 "True the side-bust curve. Check dart intake or distribute ease across the sewn panels."))
    height_delta = abs(front.height-back.height)
    shaped = front.shaping_marks or back.shaping_marks or any(
        re.search(r"cowl|dolman|cut[-_ ]?on|high[-_ ]?low|asym", p.name, re.I) for p in (front, back))
    if not shaped and height_delta >= .04 * max(front.height, back.height):
        findings.append(_finding("BODICE_HEIGHT_MISMATCH", [front, back],
                                 dict(observed, height_delta_mm=round(height_delta, 3)),
                                 {"min_height_delta_fraction": .04},
                                 "Walk the shoulder and side seams. Verify hem balance and any shaping or dart allowance."))
    return findings


def _armhole_findings(piece):
    span = min(piece.width, piece.height)
    tight = _turns(piece.ring, .02 * span)
    broad = _turns(piece.ring, .08 * span)
    corners = [i for i, (x, y) in enumerate(piece.ring)
               if y >= .55 * piece.height and abs(x / piece.width - .5) >= .22
               and ((75 <= -tight[i] <= 120 and 75 <= -broad[i] <= 135)
                    or (105 <= -broad[i] <= 123 and -tight[i] >= 130))]
    if not corners:
        return []
    tips = []
    for right in (False, True):
        side = [i for i in corners if (piece.ring[i][0] >= piece.width/2) == right]
        if side:
            i = min(side, key=lambda i: abs(abs(tight[i])-90) if -tight[i] <= 120 else abs(abs(broad[i])-90))
            tips.append({"xy_mm": _rounded(piece.ring[i]),
                         "interior_angle_deg": _rounded([360+tight[i], 360+broad[i]])})
    return [_finding("ARMHOLE_STEP", [piece], {"corners": tips, "sides": len(tips),
                                             "tangent_spans_mm": _rounded([.02*span, .08*span])},
                     {"sharp_interior_angle_deg": [240, 285], "rounded_interior_angle_deg": [237, 255]},
                     "Inspect the re-entrant corner at the shoulder or armscye. True the curve unless the step is drafted intent.")]


def _sleeve_findings(piece):
    findings = []
    stations = [i / 50 for i in range(5, 46)]
    top = {x: s[-1][1] for x, s in zip(stations, piece.vertical(stations))}
    left = max((x for x in top if x <= .34), key=top.get)
    right = max((x for x in top if x >= .66), key=top.get)
    def sag(x):
        return top[left] + (top[right]-top[left]) * (x-left)/(right-left) - top[x]
    center = max((x for x in top if .36 <= x <= .64), key=sag)
    cap_sag = sag(center)
    if cap_sag >= .04 * piece.width and top[center] < min(top[left], top[right]):
        findings.append(_finding("SLEEVE_CAP_CONCAVE", [piece],
                                 {"sag_mm": round(cap_sag, 3), "cap_xy_mm": [
                                     _rounded((x*piece.width, top[x])) for x in (left, center, right)]},
                                 {"min_sag_fraction_of_width": .04},
                                 "Redraw a continuous sleeve-cap crown. Walk the cap against both armholes."))

    cuff, bicep = piece.slice_width(.15), piece.slice_width(.70)
    widths = {i/100: piece.slice_width(i/100) for i in range(25, 66, 5)}
    x, excess = max(((x, w - (cuff+(bicep-cuff)*(x-.15)/.55)) for x, w in widths.items()),
                    key=lambda r: r[1])
    if excess >= .055 * piece.width:
        findings.append(_finding("SLEEVE_REVERSE_TAPER", [piece],
                                 {"peak_fraction_from_cuff": x, "chord_excess_mm": round(excess, 3),
                                  "forearm_width_mm": round(widths[x], 3),
                                  "w15_w70_mm": _rounded([cuff, bicep])},
                                 {"min_chord_excess_fraction_of_width": .055},
                                 "True both underarm seams from cuff to bicep. Confirm any intended forearm fullness."))

    turns = _turns(piece.ring, .03 * min(piece.width, piece.height))
    sharp = [(x, y, a) for (x, y), a in zip(piece.ring, turns)
             if .55 <= y / piece.height <= .95 and abs(x / piece.width - .5) >= .39
             and (0 < a < 75 or (0 < a < 100 and piece.height-y <= .23 * piece.width
                                 and cuff <= .66 * piece.width))]
    if sharp:
        x, y, angle = min(sharp, key=lambda row: row[2])
        findings.append(_finding("SLEEVE_BICEP_SPIKE", [piece],
                                 {"xy_mm": _rounded([x, y]), "interior_angle_deg": round(angle, 3),
                                  "cap_rise_mm": round(piece.height-y, 3), "cuff_zone_w15_mm": round(cuff, 3)},
                                 {"max_acute_angle_deg": 75, "max_low_cap_angle_deg": 100,
                                  "max_cap_rise_fraction_of_width": .23, "max_w15_fraction_of_width": .66},
                                 "Blend the bicep point into the cap and underarm without changing the matched seam lengths."))
    return findings


def _collar_pairs(pieces):
    groups = {}
    for piece in pieces:
        tokens = re.findall(r"[^\W_]+", piece.name.casefold())
        sides = [t for t in tokens if t in {"front", "f", "back", "b"}]
        if len(sides) == 1:
            side = sides[0]
            key = tuple(t for t in tokens if t != side)
            group = groups.setdefault(key, {"front": [], "back": []})
            group["front" if side in ("f", "front") else "back"].append(piece)
    return [(g["front"][0], g["back"][0]) for g in groups.values()
            if len(g["front"]) == len(g["back"]) == 1]


def _collar_findings(front, back):
    # Compare strip thickness as well as total height. Neckline drop alone
    # legitimately raises the bounding height of a front neckband.
    def gauges(piece):
        return [sum(b-a for a, b in s) for s in piece.vertical((.2, .5, .8))]
    f, b = gauges(front), gauges(back)
    h = abs(front.height-back.height)
    center = abs(f[1]-b[1])
    if h < .08 * max(front.height, back.height) or center < .2 * max(f[1], b[1]):
        return []
    return [_finding("COLLAR_PAIR_MISMATCH", [front, back],
                     {"heights_mm": _rounded([front.height, back.height]), "height_delta_mm": round(h, 3),
                      "front_gauges_mm": _rounded(f), "back_gauges_mm": _rounded(b),
                      "center_gauge_delta_mm": round(center, 3)},
                     {"min_bbox_height_delta_fraction": .08, "min_center_gauge_delta_fraction": .2},
                     "Walk paired collar joins and compare the stand depth and curves at their sewing lines.")]


def _band_findings(piece):
    ring, width, height = piece.ring, piece.width, piece.height
    if width < height:
        ring, width, height = [(y, x) for x, y in ring], height, width
    if width < 2 * height:
        return []
    turns = _turns(ring, .012 * width)
    for edge in ("lower", "upper"):
        candidates = sorted((x, y, 360+a) for (x, y), a in zip(ring, turns)
                            if .04 <= x/width <= .96 and -145 <= a < -65
                            and (y <= .3*height if edge == "lower" else y >= .7*height))
        peaks = []
        for x, y, angle in candidates:
            if not peaks or x-peaks[-1][0] >= .027 * width:
                peaks.append((x, y, angle))
            elif angle > peaks[-1][2]:
                peaks[-1] = (x, y, angle)
        if len(peaks) >= 5:
            return [_finding("JAGGED_RAW_EDGE", [piece],
                             {"edge": edge, "cusp_count": len(peaks), "band_length_mm": round(width, 3),
                              "band_height_mm": round(height, 3), "cusp_xy_angle": [_rounded(p) for p in peaks]},
                             {"min_cusps": 5, "min_cusp_spacing_fraction": .027},
                             "True the raw edge into a continuous hem or cuff curve. Confirm any intentional scallops in the specification.")]
    return []


def _cowl_findings(front, back, pieces, widths):
    if not any("cowl" in p.name.casefold() for p in (front, back)):
        return []
    patches = [p for p in pieces if p.role == "other" and re.search(r"\b(?:drape|nape|cowl)\b", p.name.replace("_", " "), re.I)
               and p.grain_deg is not None and abs(math.remainder(p.grain_deg, 90)) <= 5]
    if not patches or not widths[front.name] or not widths[back.name]:
        return []
    if (abs(front.height-back.height) > .03 * front.height
            or max(abs(a-b) for a, b in zip(widths[front.name], widths[back.name])) > .03 * front.width):
        return []
    return [_finding("DETACHED_COWL", [front, back, *patches],
                     {"bodice_heights_mm": _rounded([front.height, back.height]),
                      "patches": [{"piece": p.name, "width_height_mm": _rounded([p.width, p.height]),
                                   "grain_deg": round(p.grain_deg, 3)} for p in patches]},
                     {"max_bodice_difference_fraction": .03, "straight_grain_within_deg": 5},
                     "Confirm the drape construction against the design. Draft the cowl into the bodice when it is an integrated neckline.")]


def check_pattern_2d(path: Path | None):
    """Return the same finding schema for a standalone DXF and a full garment."""
    result = {"source": str(path) if path else None, "piece_count": 0, "pieces": [], "findings": []}
    findings = result["findings"]
    if path is None:
        findings.append(_finding("MISSING_DXF", [], None, "One delivered DXF", "Export the final paper patterns."))
    else:
        try:
            if path.stat().st_size > 32 * 1024**2:
                raise ValueError("DXF exceeds the inspection budget")
            parsed = parse_aama_dxf(path, strict_geometry=True)
            if not parsed["complete_records"] or not parsed["pieces"]:
                raise ValueError("Incomplete DXF records or no pattern outlines")
            units = parsed["aama_units"]
            if units not in ([], ["METRIC"], ["ENGLISH"]):
                raise ValueError(f"Unsupported or conflicting AAMA units: {units}")
            mm_per_unit = 25.4 if units == ["ENGLISH"] else 1.0
        except (OSError, ValueError, OverflowError) as exc:
            findings.append(_finding("INVALID_DXF", [], str(exc), "Readable DXF with closed outer contours",
                                     "Export a complete AAMA DXF from the approved project.", "FAIL"))
        else:
            result["mm_per_unit"] = mm_per_unit
            _inspect(parsed["pieces"], mm_per_unit, result)
    severity = {f["severity"] for f in findings}
    result["status"] = "FAIL" if "FAIL" in severity else "WARN" if severity else "PASS"
    return result


def _inspect(rows, mm_per_unit, result):
    result["piece_count"] = len(rows)
    findings, pieces, widths = result["findings"], [], {}
    for row in rows:
        try:
            p = _piece(row, mm_per_unit)
            if any(q.name == p.name for q in pieces):
                raise ValueError("Duplicate pattern piece name")
            stations = [p.slice_width(f) for f in (.30, .50, .60)] if p.role in ("front", "back") else []
            pieces.append(p)
            widths[p.name] = stations
            result["pieces"].append({"piece": p.name, "role": p.role, "width_mm": round(p.width, 3),
                                     "height_mm": round(p.height, 3), "w30_w50_w60_mm": _rounded(stations),
                                     "dart_markers": p.dart_markers, "joined_vertices": p.joined_vertices})
            if p.role in ("front", "back"):
                findings.extend(_armhole_findings(p))
            elif p.role == "sleeve":
                findings.extend(_sleeve_findings(p))
            elif p.role in ("hem", "cuff"):
                findings.extend(_band_findings(p))
        except ValueError as exc:
            findings.append(_finding("INVALID_CONTOUR", [], {"piece": row["name"], "reason": str(exc)},
                                     "Closed, finite and measurable outline",
                                     "Repair the piece contour and re-export the DXF.", "FAIL"))
    fronts = [p for p in pieces if p.role == "front"]
    backs = [p for p in pieces if p.role == "back"]
    if len(fronts) == len(backs) == 1:
        findings.extend(_bodice_findings(fronts[0], backs[0], widths))
        findings.extend(_cowl_findings(fronts[0], backs[0], pieces, widths))
    for front, back in _collar_pairs(p for p in pieces if p.role == "collar"):
        findings.extend(_collar_findings(front, back))
