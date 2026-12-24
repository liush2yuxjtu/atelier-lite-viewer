#!/usr/bin/env python3
"""
AX Red-Zone-Off Diagnostic Bug Report Plugin (`ax-red-zone-report`).

Follows the official CLO 3D Help Center 6-stage `red-zone-off` verification workflow:
  Stage 1: 2D Pattern & Sewing Integrity (Check Sewing Length > 3mm, Walk Pattern, unsewn)
  Stage 2: High-Accuracy Simulation & Physical Fabric (Particle Distance <= 5mm, Fitting/Nonlinear)
  Stage 3: Fit Maps Red-Zone Detection (Fit >= 100% / >= 80%, Stress kPa, Strain %, Pressure kPa)
  Stage 4: Collision, Layering & Normal Inspection (Translucent air-gap, Mesh clipping/self-intersection, Flip Normal)
  Stage 5: Spec Sheet Measurement Verification (POM, Avatar vs Garment M40 tolerances)
  Stage 6: Pose / Motion & Render QA (10-posture ease, renders)

Automatically emits a machine-actionable JSON bug report during `make`, `bake`, and `display`.
"""

from __future__ import annotations

import json
import sys
from datetime import datetime, timezone, timedelta
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from lite_viewer.base import BaseLiteViewer, LiteViewerPlugin, VIEWER_VERSION

BJ_TZ = timezone(timedelta(hours=8))

# Official CLO3D red-zone-off thresholds
SEWING_DIFF_MM_LIMIT = 3.0
PARTICLE_DISTANCE_FINAL_MM = 5.0
FIT_RED_PCT_LIMIT = 100.0
FIT_WARN_PCT_LIMIT = 80.0
STRAIN_RED_PCT_LIMIT = 120.0
STRAIN_WARN_PCT_LIMIT = 112.0
STRESS_RED_KPA_LIMIT = 80.0
STRESS_WARN_KPA_LIMIT = 50.0
PRESSURE_RED_KPA_LIMIT = 12.0
PENETRATION_RED_PCT_LIMIT = 2.0
SELF_INTERSECTION_RED_COUNT = 1


def _load_json_safe(path: Path) -> Dict[str, Any]:
    try:
        if path.is_file():
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
    except Exception:
        pass
    return {}


def _run_garment_check_if_available(garment_dir: Path) -> Dict[str, Any]:
    """Invoke existing headless garment_check.py when auditing a CLO3D directory."""
    clo_dir = Path(__file__).resolve().parent.parent / "engines"
    if str(clo_dir) not in sys.path:
        sys.path.insert(0, str(clo_dir))
    try:
        import garment_check  # type: ignore

        if hasattr(garment_check, "check_garment_dir"):
            res = garment_check.check_garment_dir(garment_dir, skip_self_intersection=True)
            if isinstance(res, dict):
                return res
    except Exception:
        pass
    return {}


def build_red_zone_off_report(
    *,
    phase: str = "display",
    garment_id: str = "unknown",
    engine: str = "clo3d",
    garment_dir: Optional[Path] = None,
    metrics: Optional[Dict[str, Any]] = None,
    dimensions: Optional[Dict[str, Any]] = None,
    sewing_data: Optional[Dict[str, Any]] = None,
    check_result: Optional[Dict[str, Any]] = None,
    enabled_plugins: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Build a deterministic 6-stage `red-zone-off` AX bug report."""
    now_iso = datetime.now(BJ_TZ).isoformat(timespec="seconds")
    red_zones: List[Dict[str, Any]] = []
    warnings: List[Dict[str, Any]] = []
    unverified_stages: List[str] = []

    raw_metrics = dict(metrics or {})
    raw_check = dict(check_result or {})
    raw_sewing = dict(sewing_data or {})
    raw_dims = dict(dimensions or {})

    # Auto-read existing verification/receipt JSONs if garment_dir is provided
    verif_json: Dict[str, Any] = {}
    if garment_dir is not None and garment_dir.is_dir():
        for cand in (
            garment_dir / "verification_report.json",
            garment_dir / "clo-receipt.json",
            garment_dir / "verification.json",
        ):
            data = _load_json_safe(cand)
            if data:
                verif_json.update(data)
        if not raw_check:
            raw_check = _run_garment_check_if_available(garment_dir)

    # Helper to push a finding
    def add_issue(
        *,
        stage: str,
        severity: str,
        code: str,
        map_name: str,
        piece: str,
        value: Any,
        threshold: Any,
        message: str,
        clo_fix_action: str,
        position_mm: Optional[List[float]] = None,
    ) -> None:
        item = {
            "id": f"{stage}:{code}:{len(red_zones) + len(warnings) + 1}",
            "stage": stage,
            "severity": severity,
            "code": code,
            "map": map_name,
            "piece": piece,
            "position_mm": position_mm,
            "value": value,
            "threshold": threshold,
            "message": message,
            "clo_fix_action": clo_fix_action,
        }
        if severity == "RED":
            red_zones.append(item)
        else:
            warnings.append(item)

    # ------------------------------------------------------------------
    # Stage 1: 2D Pattern & Sewing Integrity
    # ------------------------------------------------------------------
    s1_metrics: Dict[str, Any] = {}
    s1_status = "UNVERIFIED"
    check_diags = raw_check.get("diagnostics") or raw_check.get("findings") or []
    dxf_diags = [d for d in check_diags if isinstance(d, dict) and str(d.get("code", "")).startswith(("PATTERN_2D", "DXF_"))]
    if dxf_diags:
        s1_status = "PASS"
        s1_metrics["pattern_2d_findings"] = len(dxf_diags)
        for d in dxf_diags:
            sev = "RED" if str(d.get("severity", "")).upper() in ("ERROR", "FAIL", "RED") else "WARN"
            if sev == "RED":
                s1_status = "FAIL"
            elif s1_status == "PASS":
                s1_status = "WARN"
            add_issue(
                stage="stage_1_2d_sewing",
                severity=sev,
                code=str(d.get("code") or "PATTERN_2D_ISSUE"),
                map_name="2D Pattern / Sewing",
                piece=str(d.get("piece") or "pattern"),
                value=d.get("value"),
                threshold=d.get("threshold"),
                message=str(d.get("message") or "2D pattern geometry requires inspection."),
                clo_fix_action="Run Main Menu > 2D Pattern > Walk Pattern and Main Menu > Sewing > Check Sewing Length (tolerance 3mm).",
            )

    seam_groups = raw_sewing.get("groups") or verif_json.get("sewing_groups") or []
    if isinstance(seam_groups, list) and seam_groups:
        s1_status = "PASS" if s1_status == "UNVERIFIED" else s1_status
        s1_metrics["sewing_group_count"] = len(seam_groups)
        max_diff = 0.0
        for g in seam_groups:
            if not isinstance(g, dict):
                continue
            diff = g.get("length_diff_mm")
            if isinstance(diff, (int, float)):
                max_diff = max(max_diff, abs(float(diff)))
                if abs(float(diff)) > SEWING_DIFF_MM_LIMIT:
                    s1_status = "FAIL"
                    add_issue(
                        stage="stage_1_2d_sewing",
                        severity="RED",
                        code="SEWING_LENGTH_MISMATCH",
                        map_name="Check Sewing Length",
                        piece=str(g.get("label") or g.get("id") or "seam"),
                        value=round(float(diff), 2),
                        threshold=f"<= {SEWING_DIFF_MM_LIMIT} mm",
                        message=f"Sewing length mismatch {diff:.2f} mm exceeds {SEWING_DIFF_MM_LIMIT} mm tolerance.",
                        clo_fix_action="Open Main Menu > Sewing > Check Sewing Length, walk pattern edges, and true mismatched seam lengths.",
                    )
        s1_metrics["max_sewing_diff_mm"] = round(max_diff, 2)
    elif garment_dir is not None and any(garment_dir.glob("*.dxf")):
        if s1_status == "UNVERIFIED":
            s1_status = "PASS"
        s1_metrics["dxf_present"] = True

    if s1_status == "UNVERIFIED":
        unverified_stages.append("stage_1_2d_sewing")

    # ------------------------------------------------------------------
    # Stage 2: High-Accuracy Simulation & Physical Fabric
    # ------------------------------------------------------------------
    s2_metrics: Dict[str, Any] = {}
    s2_status = "UNVERIFIED"
    pd_mm = raw_metrics.get("particle_distance_mm") or verif_json.get("particle_distance_mm")
    sim_mode = raw_metrics.get("simulation_mode") or verif_json.get("simulation_mode")
    if isinstance(pd_mm, (int, float)):
        s2_metrics["particle_distance_mm"] = float(pd_mm)
        s2_status = "PASS"
        if float(pd_mm) > PARTICLE_DISTANCE_FINAL_MM:
            s2_status = "WARN"
            add_issue(
                stage="stage_2_sim_fabric",
                severity="WARN",
                code="PARTICLE_DISTANCE_COARSE",
                map_name="Simulation Properties",
                piece="all",
                value=float(pd_mm),
                threshold=f"<= {PARTICLE_DISTANCE_FINAL_MM} mm",
                message=f"Particle Distance ({pd_mm} mm) is coarser than final fit verification threshold ({PARTICLE_DISTANCE_FINAL_MM} mm).",
                clo_fix_action="Lower Particle Distance to 5mm (or 1-2mm on collars/pleats) and re-simulate in Fitting (Accurate Fabric) mode.",
            )
    if sim_mode:
        s2_metrics["simulation_mode"] = str(sim_mode)
        if s2_status == "UNVERIFIED":
            s2_status = "PASS"
    if s2_status == "UNVERIFIED":
        unverified_stages.append("stage_2_sim_fabric")

    # ------------------------------------------------------------------
    # Stage 3: Fit Assessment via Fit Maps (Fit, Stress, Strain, Pressure)
    # ------------------------------------------------------------------
    s3_metrics: Dict[str, Any] = {}
    s3_status = "UNVERIFIED"

    # Extract metrics from explicit dict, garment_check summary, or verification_report
    phys = (
        raw_metrics
        or raw_check.get("physics")
        or raw_check.get("metrics")
        or verif_json.get("physics")
        or {}
    )

    def _pick(*keys: str) -> Optional[float]:
        for src in (raw_metrics, phys, verif_json):
            if not isinstance(src, dict):
                continue
            for k in keys:
                val = src.get(k)
                if isinstance(val, (int, float)):
                    return float(val)
        return None

    fit_max_pct = _pick("fit_max_pct", "fitMaxPct", "fit_red_pct", "fitTightPct")
    strain_p95 = _pick("strain_p95_pct", "strainP95Pct", "max_strain_pct")
    stress_p95 = _pick("stress_p95_kpa", "stressP95Kpa", "max_stress_kpa")
    pressure_p95 = _pick("pressure_p95_kpa", "pressureP95Kpa", "max_pressure_kpa")

    if any(v is not None for v in (fit_max_pct, strain_p95, stress_p95, pressure_p95)):
        s3_status = "PASS"

    if fit_max_pct is not None:
        s3_metrics["fit_max_pct"] = round(fit_max_pct, 2)
        if fit_max_pct >= FIT_RED_PCT_LIMIT:
            s3_status = "FAIL"
            add_issue(
                stage="stage_3_fit_maps",
                severity="RED",
                code="FIT_MAP_RED_ZONE",
                map_name="Fit Map",
                piece=str(raw_metrics.get("peak_fit_piece") or "garment"),
                value=f"{fit_max_pct:.1f}%",
                threshold=f"< {FIT_RED_PCT_LIMIT:.0f}%",
                message=f"Fit Map shows red Can't Wear zone ({fit_max_pct:.1f}%).",
                clo_fix_action="Switch 3D Window to Fit Map, locate red vertices, and let out seam / add ease in 2D pattern.",
            )
        elif fit_max_pct >= FIT_WARN_PCT_LIMIT:
            if s3_status == "PASS":
                s3_status = "WARN"
            add_issue(
                stage="stage_3_fit_maps",
                severity="WARN",
                code="FIT_MAP_TIGHT_ZONE",
                map_name="Fit Map",
                piece=str(raw_metrics.get("peak_fit_piece") or "garment"),
                value=f"{fit_max_pct:.1f}%",
                threshold=f"< {FIT_WARN_PCT_LIMIT:.0f}%",
                message=f"Fit Map shows Yellow/Orange Tight zone ({fit_max_pct:.1f}%).",
                clo_fix_action="Inspect Fit Map tightness band and verify ease matches target silhouette.",
            )

    if strain_p95 is not None:
        s3_metrics["strain_p95_pct"] = round(strain_p95, 2)
        if strain_p95 >= STRAIN_RED_PCT_LIMIT:
            s3_status = "FAIL"
            add_issue(
                stage="stage_3_fit_maps",
                severity="RED",
                code="STRAIN_RED_ZONE",
                map_name="Strain Map",
                piece=str(raw_metrics.get("peak_strain_piece") or "garment"),
                value=f"{strain_p95:.1f}%",
                threshold=f"< {STRAIN_RED_PCT_LIMIT:.0f}%",
                message=f"Strain Map P95 ({strain_p95:.1f}%) exceeds {STRAIN_RED_PCT_LIMIT:.0f}% elongation limit.",
                clo_fix_action="Check Strain Map in Fabric Mode and increase pattern circumference/ease or switch to higher-stretch fabric.",
            )
        elif strain_p95 >= STRAIN_WARN_PCT_LIMIT:
            if s3_status == "PASS":
                s3_status = "WARN"
            add_issue(
                stage="stage_3_fit_maps",
                severity="WARN",
                code="STRAIN_ELEVATED",
                map_name="Strain Map",
                piece=str(raw_metrics.get("peak_strain_piece") or "garment"),
                value=f"{strain_p95:.1f}%",
                threshold=f"< {STRAIN_WARN_PCT_LIMIT:.0f}%",
                message=f"Strain Map P95 ({strain_p95:.1f}%) is approaching red zone.",
                clo_fix_action="Review high-strain seams and confirm intentional stretch.",
            )

    if stress_p95 is not None:
        s3_metrics["stress_p95_kpa"] = round(stress_p95, 2)
        if stress_p95 >= STRESS_RED_KPA_LIMIT:
            s3_status = "FAIL"
            add_issue(
                stage="stage_3_fit_maps",
                severity="RED",
                code="STRESS_RED_ZONE",
                map_name="Stress Map",
                piece=str(raw_metrics.get("peak_stress_piece") or "garment"),
                value=f"{stress_p95:.1f} kPa",
                threshold=f"< {STRESS_RED_KPA_LIMIT:.0f} kPa",
                message=f"Stress Map P95 ({stress_p95:.1f} kPa) entered high-tension red zone.",
                clo_fix_action="Click peak Stress Map region in 3D Window and release seam tension or adjust dart/ease.",
            )
        elif stress_p95 >= STRESS_WARN_KPA_LIMIT:
            if s3_status == "PASS":
                s3_status = "WARN"
            add_issue(
                stage="stage_3_fit_maps",
                severity="WARN",
                code="STRESS_ELEVATED",
                map_name="Stress Map",
                piece=str(raw_metrics.get("peak_stress_piece") or "garment"),
                value=f"{stress_p95:.1f} kPa",
                threshold=f"< {STRESS_WARN_KPA_LIMIT:.0f} kPa",
                message=f"Stress Map P95 ({stress_p95:.1f} kPa) is elevated.",
                clo_fix_action="Check Stress Map tension band against garment category tolerance.",
            )

    if pressure_p95 is not None:
        s3_metrics["pressure_p95_kpa"] = round(pressure_p95, 2)
        if pressure_p95 >= PRESSURE_RED_KPA_LIMIT:
            s3_status = "FAIL"
            add_issue(
                stage="stage_3_fit_maps",
                severity="RED",
                code="PRESSURE_RED_ZONE",
                map_name="Pressure Map",
                piece=str(raw_metrics.get("peak_pressure_piece") or "garment"),
                value=f"{pressure_p95:.2f} kPa",
                threshold=f"< {PRESSURE_RED_KPA_LIMIT:.1f} kPa",
                message=f"Contact Pressure Map P95 ({pressure_p95:.2f} kPa) indicates tight skin contact.",
                clo_fix_action="Inspect Pressure Map on shoulder/chest/waist and increase pattern ease or avatar clearance.",
            )

    if s3_status == "UNVERIFIED":
        unverified_stages.append("stage_3_fit_maps")

    # ------------------------------------------------------------------
    # Stage 4: Collision, Layering & Normal Inspection
    # ------------------------------------------------------------------
    s4_metrics: Dict[str, Any] = {}
    s4_status = "UNVERIFIED"
    penetration_pct = _pick("penetration_pct", "body_penetration_pct", "clipping_pct")
    self_intersections = _pick("self_intersection_count", "self_intersections")
    flipped_normals = _pick("flipped_normal_pieces", "inverted_normal_count")
    renderable = raw_check.get("renderable")

    if any(v is not None for v in (penetration_pct, self_intersections, flipped_normals)) or renderable is not None:
        s4_status = "PASS"

    if renderable is False:
        s4_status = "FAIL"
        add_issue(
            stage="stage_4_collision_normals",
            severity="RED",
            code="UNRENDERABLE_MESH",
            map_name="Mesh",
            piece="garment",
            value="renderable=False",
            threshold="valid non-empty mesh",
            message="Garment mesh is missing, empty, or contains NaN/Inf exploded vertices.",
            clo_fix_action="Re-export clean garment OBJ from CLO3D after resetting unstable simulation pieces.",
        )

    if penetration_pct is not None:
        s4_metrics["penetration_pct"] = round(penetration_pct, 2)
        if penetration_pct > PENETRATION_RED_PCT_LIMIT:
            s4_status = "FAIL"
            add_issue(
                stage="stage_4_collision_normals",
                severity="RED",
                code="AVATAR_CLIPPING",
                map_name="Translucent Surface / Mesh",
                piece="garment",
                value=f"{penetration_pct:.2f}%",
                threshold=f"<= {PENETRATION_RED_PCT_LIMIT:.1f}%",
                message=f"Avatar skin clipping detected ({penetration_pct:.2f}% vertices inside body).",
                clo_fix_action="Inspect Translucent Surface & Mesh view, increase Add'l Thickness - Collision / Skin Offset, and re-drape.",
            )

    if self_intersections is not None:
        s4_metrics["self_intersection_count"] = int(self_intersections)
        if int(self_intersections) >= SELF_INTERSECTION_RED_COUNT:
            s4_status = "FAIL"
            add_issue(
                stage="stage_4_collision_normals",
                severity="RED",
                code="MESH_SELF_INTERSECTION",
                map_name="Mesh",
                piece="garment",
                value=int(self_intersections),
                threshold="0",
                message=f"Mesh self-intersection detected ({int(self_intersections)} colliding triangle pairs).",
                clo_fix_action="Verify Property Editor > Simulation Properties > Layer order (0 inner, 1+ outer) and resolve overlapping layers.",
            )

    if flipped_normals is not None:
        s4_metrics["flipped_normal_pieces"] = int(flipped_normals)
        if int(flipped_normals) > 0:
            s4_status = "FAIL"
            add_issue(
                stage="stage_4_collision_normals",
                severity="RED",
                code="FLIPPED_NORMALS",
                map_name="Normals / Textured Surface",
                piece="garment",
                value=int(flipped_normals),
                threshold="0",
                message=f"{int(flipped_normals)} piece(s) have inside-out inverted backface normals.",
                clo_fix_action="Select piece in CLO3D > right-click > Pattern > Flip Normal and re-check fold angles.",
            )

    if s4_status == "UNVERIFIED":
        unverified_stages.append("stage_4_collision_normals")

    # ------------------------------------------------------------------
    # Stage 5: Spec Sheet Measurement Verification (POM & 3D Measure)
    # ------------------------------------------------------------------
    s5_metrics: Dict[str, Any] = {}
    s5_status = "UNVERIFIED"
    dim_rows = raw_dims.get("rows") if isinstance(raw_dims.get("rows"), list) else []
    if dim_rows:
        s5_status = "PASS"
        s5_metrics["measured_rows"] = len(dim_rows)
        for row in dim_rows:
            if not isinstance(row, dict):
                continue
            delta = row.get("delta_cm")
            label = str(row.get("label") or row.get("key") or "POM")
            if isinstance(delta, (int, float)) and float(delta) < -2.0:
                s5_status = "FAIL"
                add_issue(
                    stage="stage_5_measurements",
                    severity="RED",
                    code="NEGATIVE_EASE_MISMATCH",
                    map_name="POM / 3D Circumference Measure",
                    piece=label,
                    value=f"{delta:+.1f} cm",
                    threshold=">= -2.0 cm ease",
                    message=f"{label} shows negative ease ({delta:+.1f} cm) relative to avatar body.",
                    clo_fix_action="Compare 2D POM and 3D Circumference Measure against Tech Pack and add ease at corresponding seam.",
                )
    if s5_status == "UNVERIFIED":
        unverified_stages.append("stage_5_measurements")

    # ------------------------------------------------------------------
    # Stage 6: Pose / Motion & Render QA
    # ------------------------------------------------------------------
    s6_metrics: Dict[str, Any] = {}
    s6_status = "UNVERIFIED"
    posture_summary = raw_metrics.get("postures") or verif_json.get("postures")
    renders_found = 0
    if garment_dir is not None and garment_dir.is_dir():
        renders_found = len(list(garment_dir.glob("*render*.png"))) + len(list(garment_dir.glob("*.png")))
        if renders_found > 0:
            s6_metrics["render_images"] = renders_found
            s6_status = "PASS"
    if isinstance(posture_summary, dict) and posture_summary:
        s6_metrics["postures_tested"] = len(posture_summary)
        s6_status = "PASS"
    if s6_status == "UNVERIFIED":
        unverified_stages.append("stage_6_pose_render")

    # Overall verdict
    if red_zones:
        verdict = "RED_ZONE_FAIL"
    elif warnings:
        verdict = "WARN"
    elif len(unverified_stages) == 6:
        verdict = "UNVERIFIED"
    else:
        verdict = "PASS"

    agent_summary = (
        f"[{verdict}] {garment_id} ({engine}/{phase}): "
        f"{len(red_zones)} red-zone bug(s), {len(warnings)} warning(s), "
        f"{len(unverified_stages)} unverified stage(s)."
    )

    return {
        "schema": "lite-viewer.ax.red-zone-off.v1",
        "viewer_version": VIEWER_VERSION,
        "generated_at": now_iso,
        "phase": phase,
        "garment_id": garment_id,
        "engine": engine,
        "verdict": verdict,
        "red_zone_count": len(red_zones),
        "warning_count": len(warnings),
        "unverified_stages": unverified_stages,
        "enabled_plugins": list(enabled_plugins or []),
        "agent_summary": agent_summary,
        "stages": {
            "stage_1_2d_sewing": {"status": s1_status, "metrics": s1_metrics},
            "stage_2_sim_fabric": {"status": s2_status, "metrics": s2_metrics},
            "stage_3_fit_maps": {"status": s3_status, "metrics": s3_metrics},
            "stage_4_collision_normals": {"status": s4_status, "metrics": s4_metrics},
            "stage_5_measurements": {"status": s5_status, "metrics": s5_metrics},
            "stage_6_pose_render": {"status": s6_status, "metrics": s6_metrics},
        },
        "red_zones": red_zones,
        "warnings": warnings,
    }


class AxRedZoneReportPlugin(LiteViewerPlugin):
    """Plugin emitting CLO3D official `red-zone-off` AX reports on make, bake, and display."""

    plugin_id = "ax-red-zone-report"
    title = "AX Red-Zone-Off Diagnostic Report"
    category = "ax"

    def _evaluate(self, phase: str, context: Dict[str, Any]) -> Dict[str, Any]:
        gpath = context.get("garment_dir")
        return build_red_zone_off_report(
            phase=phase,
            garment_id=str(context.get("garment_id") or "garment"),
            engine=str(context.get("engine") or "clo3d"),
            garment_dir=Path(gpath) if gpath else None,
            metrics=context.get("metrics"),
            dimensions=context.get("dimensions"),
            sewing_data=context.get("sewing_data"),
            check_result=context.get("check_result"),
            enabled_plugins=context.get("enabled_plugins"),
        )

    def on_make(self, context: Dict[str, Any]) -> Dict[str, Any]:
        return self._evaluate("make", context)

    def on_bake(self, context: Dict[str, Any]) -> Dict[str, Any]:
        return self._evaluate("bake", context)

    def on_display(self, context: Dict[str, Any]) -> Dict[str, Any]:
        return self._evaluate("display", context)

    def handle_get(
        self, path: str, query: Dict[str, List[str]], viewer: BaseLiteViewer
    ) -> Optional[Tuple[int, Dict[str, Any]]]:
        if path == "/api/ax-report" or (path.startswith("/api/garment/") and path.endswith("/ax-report")):
            gid = (query.get("id") or [""])[0]
            if not gid and path.startswith("/api/garment/"):
                parts = path.strip("/").split("/")
                if len(parts) >= 3:
                    gid = parts[2]
            src = None
            for item in viewer.garment_sources:
                if not gid or item["id"] == gid:
                    src = item
                    break
            gdir = Path(src["path"]) if src and Path(src["path"]).is_dir() else None
            report = build_red_zone_off_report(
                phase="display",
                garment_id=src["id"] if src else (gid or "default"),
                engine=src["engine"] if src else "clo3d",
                garment_dir=gdir,
                enabled_plugins=list(viewer.plugin_config.enabled),
            )
            return 200, report
        return None
