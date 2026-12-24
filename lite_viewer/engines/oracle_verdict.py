"""Project a Bot 2 receipt into the fields a Lite Viewer can display."""

from __future__ import annotations

import math
import re
from typing import Any

VERDICTS = {
    "PATTERN_PASS",
    "PATTERN_DEFECT_CONFIRMED",
    "SEAMING_INVALID_RETRY_BOT2",
    "LEGACY_V2",
}


def _object(value: Any) -> dict:
    return value if isinstance(value, dict) else {}


def _number(value: Any) -> float | None:
    if not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value):
        return None
    return value


def _text(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    return " ".join(re.sub(r"(?:file://)?/Users/[^\s]+", "", value).split())


def _directive(value: Any) -> str:
    if isinstance(value, list):
        grouped: dict[str, list[str]] = {}
        for entry in value:
            piece, change = _directive_parts(entry)
            if change:
                pieces = grouped.setdefault(change, [])
                if piece and piece not in pieces:
                    pieces.append(piece)
        return " / ".join(" · ".join(part for part in ("、".join(pieces), change) if part)
                          for change, pieces in grouped.items())
    return " · ".join(part for part in _directive_parts(value) if part)


def _directive_parts(value: Any) -> tuple[str, str]:
    if isinstance(value, dict):
        piece = _text(value.get("piece"))
        change = _text(value.get("requested_change") or value.get("code"))
        delta = _number(value.get("delta_mm"))
        if delta is not None and "delta_mm" in change:
            change = change.replace("delta_mm", f"{delta:g} mm")
        return piece, change
    return "", _text(value)


def normalize_oracle_verdict(value: Any) -> dict | None:
    """Accept either a verdict code, display metadata, or a complete oracle receipt."""
    detail = {"verdict": value} if isinstance(value, str) else _object(value)
    code = detail.get("code") or detail.get("verdict")
    if not isinstance(code, str) or code not in VERDICTS:
        return None

    routing = _object(detail.get("routing"))
    gates = _object(detail.get("gates"))
    explicit_gates = detail.get("failed_gates") or detail.get("failed_gate") or routing.get("blocked_gates") or []
    if isinstance(explicit_gates, str):
        explicit_gates = [explicit_gates]
    blocked = [
        name for name, gate in gates.items()
        if (gate.get("status") if isinstance(gate, dict) else gate) in ("fail", "failed", "unverified")
    ]
    gate_names = [*_strings(explicit_gates), *blocked]
    gate_names = list(dict.fromkeys(name for value in gate_names if (name := _text(value))))
    metrics = _object(detail.get("metrics"))
    penetration = _object(metrics.get("penetration") or detail.get("mesh_penetration"))
    depth = _number(detail.get("max_penetration_mm"))
    bounded = detail.get("penetration_is_upper_bound") is True
    if depth is None:
        depth = _number(metrics.get("max_penetration_mm"))
    if depth is None:
        depth = _number(penetration.get("upper_bound_mm"))
        bounded = depth is not None and depth != _number(penetration.get("lower_bound_mm"))
    seam = _object(_object(gates.get("g3_seam_coverage_100")).get("evidence"))
    coverage = next(
        (n for source in (detail, metrics, seam) if (n := _number(source.get("seam_coverage_pct"))) is not None),
        None,
    )
    if code != "LEGACY_V2":
        if coverage is not None and 0 <= coverage < 100 and "g3_seam_coverage_100" not in gate_names:
            gate_names.append("g3_seam_coverage_100")
        if (
            gate_names or routing.get("next_actor") == "BOT2"
            or (code == "PATTERN_DEFECT_CONFIRMED" and routing.get("pattern_blame_allowed") is False)
        ):
            code = "SEAMING_INVALID_RETRY_BOT2"

    result: dict[str, Any] = {"code": code}
    if depth is not None and depth >= 0:
        result["max_penetration_mm"] = depth
        if bounded:
            result["penetration_is_upper_bound"] = True
    if coverage is not None and 0 <= coverage <= 100:
        result["seam_coverage_pct"] = coverage
    if gate_names:
        result["failed_gates"] = gate_names
    if code == "PATTERN_DEFECT_CONFIRMED":
        directive = _directive(
            detail.get("bot1_directive") or routing.get("bot1_directives") or detail.get("bot1_patch_instructions")
        )
        if directive:
            result["bot1_directive"] = directive
    return result


def _strings(value: Any) -> list[str]:
    return [part for part in value if isinstance(part, str)] if isinstance(value, list) else []
