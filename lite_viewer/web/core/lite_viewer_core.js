/**
 * Unified Lite Viewer Core (Browser ES Module Parent Class + Plugin Host + AX Red-Zone-Off).
 *
 * Shared architectural contract for:
 *   - Standalone ONE Lite Viewer (`tools/lite-viewer/`, default preset: `full`)
 *   - Base-only Lite Viewer (`preset: 'base'`)
 *   - Atelier Gate partial Lite Viewer (`preset: 'atelier-gate'`)
 */

export const LITE_VIEWER_VERSION = 'v2026.12.24.1048';

export const LITE_VIEWER_PRESETS = Object.freeze({
  base: Object.freeze([]),
  minimal: Object.freeze([]),
  'atelier-gate': Object.freeze([
    'wasm-cloth-stage',
    'mia-garment-stage',
    'trackpad-mobile-gestures',
    'dimensions',
    'ax-red-zone-report',
  ]),
  full: Object.freeze([
    'fit-maps',
    'ax-red-zone-report',
    'dxf-editor',
    'posture-video',
    'dimensions',
    'sewing-pairs',
    'compare',
    'review-workbench',
    'offline-bake',
    'fabric-lab',
    'et-cad',
    'style3d-engine',
    'trackpad-mobile-gestures',
  ]),
});

export function resolveClientPlugins(config = {}) {
  const urlParams = typeof location !== 'undefined' ? new URLSearchParams(location.search) : null;
  const urlPreset = urlParams?.get('lv_preset');
  const urlPlugins = urlParams?.get('lv_plugins');
  const urlDisable = urlParams?.get('lv_disable');

  const preset = (urlPreset || config.preset || 'full').toLowerCase();
  let selected = [];
  if (urlPlugins) {
    selected = urlPlugins.split(',').map((s) => s.trim()).filter(Boolean);
  } else if (Array.isArray(config.plugins)) {
    selected = [...config.plugins];
  } else if (Array.isArray(config.enabled_plugins)) {
    selected = [...config.enabled_plugins];
  } else {
    selected = [...(LITE_VIEWER_PRESETS[preset] || LITE_VIEWER_PRESETS.full)];
  }

  for (const p of config.enable || []) {
    if (p && !selected.includes(p)) selected.push(p);
  }
  const disabled = new Set([
    ...(config.disable || []),
    ...(config.disabled_plugins || []),
    ...(urlDisable ? urlDisable.split(',').map((s) => s.trim()).filter(Boolean) : []),
  ]);
  return {
    version: LITE_VIEWER_VERSION,
    preset: urlPlugins || Array.isArray(config.plugins) ? 'custom' : preset,
    enabled: selected.filter((p) => !disabled.has(p)),
    disabled: [...disabled],
  };
}

/**
 * Browser-side `$red-zone-off` AX diagnostic evaluator (mirrors `plugins/ax_red_zone.py`).
 */
export function evaluateRedZoneReport({
  phase = 'display',
  garmentId = 'garment',
  engine = 'lite',
  metrics = {},
  dimensions = [],
  enabledPlugins = [],
} = {}) {
  const redZones = [];
  const warnings = [];
  const unverified = [];

  const pushIssue = (stage, severity, code, map, piece, value, threshold, message, cloFixAction) => {
    const item = {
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
    if (severity === 'RED') redZones.push(item);
    else warnings.push(item);
  };

  // Stage 3: Fit Maps (Fit / Stress / Strain / Pressure)
  let s3 = 'UNVERIFIED';
  const strain = Number(metrics.strainP95Pct ?? metrics.warpStrainPct);
  const stress = Number(metrics.stressP95Kpa);
  const fitPct = Number(metrics.fitMaxPct ?? metrics.fitTightPct);
  const pressure = Number(metrics.pressureP95Kpa);
  if ([strain, stress, fitPct, pressure].some((v) => Number.isFinite(v))) s3 = 'PASS';

  if (Number.isFinite(fitPct)) {
    if (fitPct >= 100) {
      s3 = 'FAIL';
      pushIssue('stage_3_fit_maps', 'RED', 'FIT_MAP_RED_ZONE', 'Fit Map', 'garment', `${fitPct.toFixed(1)}%`, '< 100%', `Fit Map red Can't Wear zone (${fitPct.toFixed(1)}%).`, 'Switch to Fit Map and let out seams or add ease in 2D pattern.');
    } else if (fitPct >= 80) {
      if (s3 === 'PASS') s3 = 'WARN';
      pushIssue('stage_3_fit_maps', 'WARN', 'FIT_MAP_TIGHT_ZONE', 'Fit Map', 'garment', `${fitPct.toFixed(1)}%`, '< 80%', `Fit Map Tight zone (${fitPct.toFixed(1)}%).`, 'Verify ease against target silhouette.');
    }
  }
  if (Number.isFinite(strain)) {
    if (strain >= 120) {
      s3 = 'FAIL';
      pushIssue('stage_3_fit_maps', 'RED', 'STRAIN_RED_ZONE', 'Strain Map', 'garment', `${strain.toFixed(1)}%`, '< 120%', `Strain P95 (${strain.toFixed(1)}%) exceeds stretch limit.`, 'Check Strain Map in Fabric Mode and increase pattern ease.');
    } else if (strain >= 112) {
      if (s3 === 'PASS') s3 = 'WARN';
      pushIssue('stage_3_fit_maps', 'WARN', 'STRAIN_ELEVATED', 'Strain Map', 'garment', `${strain.toFixed(1)}%`, '< 112%', `Strain P95 (${strain.toFixed(1)}%) is approaching red zone.`, 'Inspect high-strain seams.');
    }
  }
  if (Number.isFinite(stress) && stress >= 80) {
    s3 = 'FAIL';
    pushIssue('stage_3_fit_maps', 'RED', 'STRESS_RED_ZONE', 'Stress Map', 'garment', `${stress.toFixed(1)} kPa`, '< 80 kPa', `Stress P95 (${stress.toFixed(1)} kPa) entered high-tension red zone.`, 'Release seam tension or add dart/ease.');
  }
  if (Number.isFinite(pressure) && pressure >= 12) {
    s3 = 'FAIL';
    pushIssue('stage_3_fit_maps', 'RED', 'PRESSURE_RED_ZONE', 'Pressure Map', 'garment', `${pressure.toFixed(2)} kPa`, '< 12 kPa', `Contact Pressure (${pressure.toFixed(2)} kPa) indicates tight skin contact.`, 'Increase clearance or pattern ease.');
  }
  if (s3 === 'UNVERIFIED') unverified.push('stage_3_fit_maps');

  // Stage 5: POM / Ease Dimensions
  let s5 = 'UNVERIFIED';
  if (Array.isArray(dimensions) && dimensions.length > 0) {
    s5 = 'PASS';
    for (const row of dimensions) {
      const delta = Number(row.deltaCm ?? row.delta_cm);
      if (Number.isFinite(delta) && delta < -2.0) {
        s5 = 'FAIL';
        pushIssue('stage_5_measurements', 'RED', 'NEGATIVE_EASE_MISMATCH', 'POM / 3D Measure', String(row.label || row.key || 'POM'), `${delta.toFixed(1)} cm`, '>= -2.0 cm', `${row.label || row.key} has negative ease (${delta.toFixed(1)} cm).`, 'Add ease to the corresponding 2D pattern seam.');
      }
    }
  } else {
    unverified.push('stage_5_measurements');
  }

  const verdict = redZones.length > 0 ? 'RED_ZONE_FAIL' : warnings.length > 0 ? 'WARN' : unverified.length >= 2 ? 'UNVERIFIED' : 'PASS';
  return {
    schema: 'lite-viewer.ax.red-zone-off.v1',
    viewer_version: LITE_VIEWER_VERSION,
    generated_at: new Date().toISOString(),
    phase,
    garment_id: garmentId,
    engine,
    verdict,
    red_zone_count: redZones.length,
    warning_count: warnings.length,
    unverified_stages: unverified,
    enabled_plugins: enabledPlugins,
    agent_summary: `[${verdict}] ${garmentId} (${engine}/${phase}): ${redZones.length} red-zone bug(s), ${warnings.length} warning(s).`,
    stages: {
      stage_3_fit_maps: { status: s3, metrics },
      stage_5_measurements: { status: s5, metrics: { measured_rows: dimensions.length } },
    },
    red_zones: redZones,
    warnings,
  };
}

export class LiteViewerPlugin {
  constructor(id, options = {}) {
    this.id = id;
    this.options = options;
  }
  onMount(_host) {}
  onDisplay(_ctx) {}
  onDispose() {}
}

export class BaseLiteViewer {
  constructor(config = {}) {
    this.version = LITE_VIEWER_VERSION;
    this.resolved = resolveClientPlugins(config);
    this.plugins = new Map();
    this.lastAxReport = null;
  }

  use(plugin) {
    if (!plugin?.id) throw new Error('LiteViewerPlugin requires an id');
    if (this.resolved.enabled.includes(plugin.id)) {
      this.plugins.set(plugin.id, plugin);
      plugin.onMount?.(this);
    }
    return this;
  }

  hasPlugin(id) {
    return this.resolved.enabled.includes(id);
  }

  applyVisibilityRules(root = document) {
    const pluginSelectors = {
      'fit-maps': '#map-bar-3d',
      'posture-video': '#posture-studio-mount',
      dimensions: '#section-dimensions, #dimensions-section',
      'fabric-lab': '#btn-open-fabric-lab',
    };
    for (const [pid, sel] of Object.entries(pluginSelectors)) {
      const enabled = this.hasPlugin(pid);
      root.querySelectorAll(sel).forEach((el) => {
        el.dataset.lvPlugin = pid;
        if (!enabled) el.classList.add('hidden');
      });
    }
  }

  publishAxReport(input) {
    if (!this.hasPlugin('ax-red-zone-report')) return null;
    this.lastAxReport = evaluateRedZoneReport({
      ...input,
      enabledPlugins: this.resolved.enabled,
    });
    if (typeof window !== 'undefined') {
      window.__LITE_VIEWER_AX__ = this.lastAxReport;
    }
    return this.lastAxReport;
  }

  dispose() {
    for (const p of this.plugins.values()) p.onDispose?.();
    this.plugins.clear();
  }
}
