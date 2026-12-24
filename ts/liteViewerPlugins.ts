/**
 * Shared Lite Viewer Base Class + Plugin Registry for Atelier Gate (Partial Plugin Preset).
 *
 * Mirrors `tools/lite-viewer/plugin_manifest.json` & `tools/lite-viewer/public/lite_viewer_core.js`:
 *   - Standalone Lite Viewer defaults to `full` (all plugins).
 *   - Atelier Gate defaults to `atelier-gate` (partial plugin subset):
 *       wasm-cloth-stage, mia-garment-stage, trackpad-mobile-gestures, dimensions, ax-red-zone-report.
 *   - Developers can override plugins via `LiteViewerPluginInput` args or URL query `?lv_preset=...&lv_plugins=...`.
 */

export const LITE_VIEWER_VERSION = "v2026.12.24.1048";

export type LiteViewerPluginId =
  | "fit-maps"
  | "ax-red-zone-report"
  | "dxf-editor"
  | "posture-video"
  | "dimensions"
  | "sewing-pairs"
  | "compare"
  | "review-workbench"
  | "offline-bake"
  | "fabric-lab"
  | "et-cad"
  | "style3d-engine"
  | "wasm-cloth-stage"
  | "mia-garment-stage"
  | "trackpad-mobile-gestures";

export type LiteViewerPresetName = "base" | "minimal" | "atelier-gate" | "full";

export const LITE_VIEWER_PRESETS: Record<LiteViewerPresetName, readonly LiteViewerPluginId[]> = {
  base: [],
  minimal: [],
  "atelier-gate": [
    "wasm-cloth-stage",
    "mia-garment-stage",
    "trackpad-mobile-gestures",
    "dimensions",
    "ax-red-zone-report",
  ],
  full: [
    "fit-maps",
    "ax-red-zone-report",
    "dxf-editor",
    "posture-video",
    "dimensions",
    "sewing-pairs",
    "compare",
    "review-workbench",
    "offline-bake",
    "fabric-lab",
    "et-cad",
    "style3d-engine",
    "trackpad-mobile-gestures",
  ],
};

export interface LiteViewerPluginInput {
  preset?: LiteViewerPresetName;
  plugins?: readonly LiteViewerPluginId[];
  enable?: readonly LiteViewerPluginId[];
  disable?: readonly LiteViewerPluginId[];
}

export interface ResolvedLiteViewerPlugins {
  version: string;
  preset: LiteViewerPresetName | "custom";
  enabled: LiteViewerPluginId[];
  disabled: LiteViewerPluginId[];
}

export interface AxRedZoneIssue {
  id: string;
  stage: string;
  severity: "RED" | "WARN";
  code: string;
  map: string;
  piece: string;
  value: string | number;
  threshold: string;
  message: string;
  clo_fix_action: string;
}

export interface AxRedZoneReport {
  schema: "lite-viewer.ax.red-zone-off.v1";
  viewer_version: string;
  generated_at: string;
  phase: "display" | "make" | "bake";
  garment_id: string;
  engine: "atelier-gate-wasm" | "atelier-gate-lv3d";
  verdict: "PASS" | "WARN" | "RED_ZONE_FAIL" | "UNVERIFIED";
  red_zone_count: number;
  warning_count: number;
  unverified_stages: string[];
  enabled_plugins: LiteViewerPluginId[];
  agent_summary: string;
  red_zones: AxRedZoneIssue[];
  warnings: AxRedZoneIssue[];
}

export interface LiteViewerStagePlugin<TScene = unknown> {
  readonly id: LiteViewerPluginId;
  onAttach?(stage: BaseLiteViewerStage<TScene>): void;
  onBeforeRender?(scene: TScene, stage: BaseLiteViewerStage<TScene>): void;
  onDispose?(): void;
}

export function resolveAtelierGatePlugins(
  input: LiteViewerPluginInput = {},
  defaultPreset: LiteViewerPresetName = "atelier-gate",
): ResolvedLiteViewerPlugins {
  const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  const qPreset = params?.get("lv_preset") as LiteViewerPresetName | null;
  const qPlugins = params?.get("lv_plugins");
  const qDisable = params?.get("lv_disable");

  const preset = qPreset && qPreset in LITE_VIEWER_PRESETS ? qPreset : (input.preset ?? defaultPreset);
  let selected: LiteViewerPluginId[];
  let resolvedPreset: LiteViewerPresetName | "custom" = preset;

  if (qPlugins) {
    selected = qPlugins
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean) as LiteViewerPluginId[];
    resolvedPreset = "custom";
  } else if (input.plugins) {
    selected = [...input.plugins];
    resolvedPreset = "custom";
  } else {
    selected = [...LITE_VIEWER_PRESETS[preset]];
  }

  for (const p of input.enable ?? []) {
    if (!selected.includes(p)) selected.push(p);
  }

  const disabledSet = new Set<LiteViewerPluginId>([
    ...(input.disable ?? []),
    ...((qDisable ? qDisable.split(",").map((s) => s.trim()).filter(Boolean) : []) as LiteViewerPluginId[]),
  ]);

  return {
    version: LITE_VIEWER_VERSION,
    preset: resolvedPreset,
    enabled: selected.filter((p) => !disabledSet.has(p)),
    disabled: [...disabledSet],
  };
}

/**
 * Parent class for Atelier Gate Lite Viewer 3D stages (`ClothStageRenderer` & `GarmentStageRenderer`).
 */
export abstract class BaseLiteViewerStage<TScene> {
  abstract readonly type: "WebGL" | "Canvas2D";
  readonly version = LITE_VIEWER_VERSION;
  readonly pluginConfig: ResolvedLiteViewerPlugins;
  private readonly attachedPlugins = new Map<LiteViewerPluginId, LiteViewerStagePlugin<TScene>>();
  private lastAxReport: AxRedZoneReport | null = null;

  constructor(pluginInput?: LiteViewerPluginInput) {
    this.pluginConfig = resolveAtelierGatePlugins(pluginInput, "atelier-gate");
  }

  usePlugin(plugin: LiteViewerStagePlugin<TScene>): this {
    if (this.hasPlugin(plugin.id)) {
      this.attachedPlugins.set(plugin.id, plugin);
      plugin.onAttach?.(this);
    }
    return this;
  }

  hasPlugin(id: LiteViewerPluginId): boolean {
    return this.pluginConfig.enabled.includes(id);
  }

  getEnabledPlugins(): readonly LiteViewerPluginId[] {
    return this.pluginConfig.enabled;
  }

  protected runBeforeRenderHooks(scene: TScene): void {
    for (const plugin of this.attachedPlugins.values()) {
      plugin.onBeforeRender?.(scene, this);
    }
  }

  setAxRedZoneReport(report: AxRedZoneReport | null): void {
    this.lastAxReport = report;
  }

  getAxRedZoneReport(): AxRedZoneReport | null {
    return this.lastAxReport;
  }

  abstract render(scene: TScene): void;

  dispose(): void {
    for (const plugin of this.attachedPlugins.values()) {
      plugin.onDispose?.();
    }
    this.attachedPlugins.clear();
  }
}

export function evaluateAtelierGateRedZoneReport(input: {
  garmentId: string;
  engine: "atelier-gate-wasm" | "atelier-gate-lv3d";
  warpStrainPct?: number;
  weftStrainPct?: number;
  easeDeltasCm?: Array<{ key: string; label: string; deltaCm: number }>;
  enabledPlugins: LiteViewerPluginId[];
}): AxRedZoneReport {
  const redZones: AxRedZoneIssue[] = [];
  const warnings: AxRedZoneIssue[] = [];
  const unverified: string[] = [];

  const push = (
    stage: string,
    severity: "RED" | "WARN",
    code: string,
    map: string,
    piece: string,
    value: string,
    threshold: string,
    message: string,
    cloFixAction: string,
  ) => {
    const issue: AxRedZoneIssue = {
      id: `${stage}:${code}:${redZones.length + warnings.length + 1}`,
      stage,
      severity,
      code,
      map,
      piece,
      value,
      threshold,
      message,
      clo_fix_action: cloFixAction,
    };
    if (severity === "RED") redZones.push(issue);
    else warnings.push(issue);
  };

  // Stage 3: Strain check on WASM cloth swatch
  const maxStrain = Math.max(input.warpStrainPct ?? 0, input.weftStrainPct ?? 0);
  if (input.warpStrainPct !== undefined || input.weftStrainPct !== undefined) {
    const absStrain = 100 + maxStrain;
    if (absStrain >= 120) {
      push(
        "stage_3_fit_maps",
        "RED",
        "STRAIN_RED_ZONE",
        "Strain Map",
        "swatch",
        `${absStrain.toFixed(1)}%`,
        "< 120%",
        `Cloth strain (${absStrain.toFixed(1)}%) exceeded 120% red-zone threshold.`,
        "Increase pattern ease or select a higher-stretch fabric preset.",
      );
    } else if (absStrain >= 112) {
      push(
        "stage_3_fit_maps",
        "WARN",
        "STRAIN_ELEVATED",
        "Strain Map",
        "swatch",
        `${absStrain.toFixed(1)}%`,
        "< 112%",
        `Cloth strain (${absStrain.toFixed(1)}%) is elevated.`,
        "Check Strain Map in Fabric Mode before sign-off.",
      );
    }
  } else {
    unverified.push("stage_3_fit_maps");
  }

  // Stage 5: POM ease deltas on Mia garment
  if (input.easeDeltasCm && input.easeDeltasCm.length > 0) {
    for (const row of input.easeDeltasCm) {
      if (row.deltaCm < -2.0) {
        push(
          "stage_5_measurements",
          "RED",
          "NEGATIVE_EASE_MISMATCH",
          "POM / 3D Measure",
          row.label,
          `${row.deltaCm.toFixed(1)} cm`,
          ">= -2.0 cm",
          `${row.label} has negative ease (${row.deltaCm.toFixed(1)} cm) on Mia avatar.`,
          "Let out the seam or add ease in 2D pattern before CLO3D fitting.",
        );
      } else if (row.deltaCm < 1.5 && (row.key === "chest" || row.key === "waist")) {
        push(
          "stage_5_measurements",
          "WARN",
          "TIGHT_EASE_BAND",
          "Fit Map / POM",
          row.label,
          `${row.deltaCm.toFixed(1)} cm`,
          ">= +1.5 cm",
          `${row.label} ease (${row.deltaCm.toFixed(1)} cm) is tight for woven/standard fit.`,
          "Verify Fit Map tightness band in full CLO3D Lite Viewer.",
        );
      }
    }
  } else {
    unverified.push("stage_5_measurements");
  }

  const verdict: AxRedZoneReport["verdict"] =
    redZones.length > 0
      ? "RED_ZONE_FAIL"
      : warnings.length > 0
        ? "WARN"
        : unverified.length >= 2
          ? "UNVERIFIED"
          : "PASS";

  return {
    schema: "lite-viewer.ax.red-zone-off.v1",
    viewer_version: LITE_VIEWER_VERSION,
    generated_at: new Date().toISOString(),
    phase: "display",
    garment_id: input.garmentId,
    engine: input.engine,
    verdict,
    red_zone_count: redZones.length,
    warning_count: warnings.length,
    unverified_stages: unverified,
    enabled_plugins: input.enabledPlugins,
    agent_summary: `[${verdict}] ${input.garmentId} (${input.engine}/display): ${redZones.length} red-zone bug(s), ${warnings.length} warning(s).`,
    red_zones: redZones,
    warnings,
  };
}

export function publishAtelierGateAxReport(slot: "cloth" | "garment", report: AxRedZoneReport): void {
  if (typeof window === "undefined") return;
  const w = window as unknown as Record<string, unknown>;
  const prev = (w.__LITE_VIEWER_AX__ as Record<string, unknown> | undefined) ?? {};
  w.__LITE_VIEWER_AX__ = {
    ...prev,
    version: LITE_VIEWER_VERSION,
    preset: "atelier-gate",
    [slot]: report,
  };
}
