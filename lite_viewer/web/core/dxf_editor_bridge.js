/**
 * Fused DXF Blueprint Viewer + Pattern2DEngine Editor Bridge (`dxf-editor` plugin).
 *
 * Converts `/api/dxf/json` payload into the exact `Pattern2DEngine` schema (`points_cm`,
 * `bbox_cm`, `segments`, `grainline_cm`) and mounts an interactive Seam-Walk / Edge-Offset /
 * Seam-Allowance / Ruler / Append-Only Annotation canvas right inside `#cad-viewport`.
 */

import { Pattern2DEngine } from './pattern2d_editor.js';

function toPointsCm(pc) {
  const outerRing = Array.isArray(pc.outer_rings) && pc.outer_rings.length > 0 && Array.isArray(pc.outer_rings[0]) && pc.outer_rings[0].length >= 3
    ? pc.outer_rings[0]
    : null;
  const raw =
    outerRing ||
    (Array.isArray(pc.outline_cm) && pc.outline_cm.length >= 3 && pc.outline_cm) ||
    (Array.isArray(pc.boundary) && pc.boundary.length >= 3 && pc.boundary) ||
    (Array.isArray(pc.outer_loop) && pc.outer_loop.length >= 3 && pc.outer_loop) ||
    (Array.isArray(pc.outline) && pc.outline.length >= 3 && pc.outline) ||
    null;

  if (raw) {
    const pts = raw.map((pt) => [Number(pt[0]) || 0, Number(pt[1]) || 0]);
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    // Auto-convert mm to cm when coordinate span exceeds 250 units (or matches width_cm * 10)
    const scale = (pc.width_cm && span > pc.width_cm * 4) || span > 250 ? 0.1 : 1.0;
    const out = pts.map(([x, y]) => [x * scale, y * scale]);
    // Remove duplicate closing point if identical to first
    if (out.length > 3 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 1e-3) {
      out.pop();
    }
    return { pts: out, scale };
  }
  const w = Math.max(5, Number(pc.width_cm || 30));
  const h = Math.max(5, Number(pc.height_cm || 45));
  return { pts: [[0, 0], [w, 0], [w, h], [0, h]], scale: 1.0 };
}

export function adaptDxfJsonToPattern2D(dxfData, garmentId = 'garment') {
  const rawPieces = Array.isArray(dxfData?.pieces) ? dxfData.pieces : [];
  const pieces = rawPieces.map((pc, idx) => {
    const id = String(pc.id || pc.display_name || `P${idx + 1}`);
    const { pts, scale } = toPointsCm(pc);
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const width = Math.max(1, maxX - minX);
    const height = Math.max(1, maxY - minY);

    // Group outline into <= 24 clean clickable segments for fast Seam Walk & Offset editing
    const stride = Math.max(1, Math.floor(pts.length / 24));
    const segments = [];
    for (let i = 0; i < pts.length; i += stride) {
      const end = Math.min(pts.length, i + stride);
      const segPts = pts.slice(i, end);
      segPts.push(pts[end % pts.length]);
      let len = 0;
      for (let k = 1; k < segPts.length; k++) {
        len += Math.hypot(segPts[k][0] - segPts[k - 1][0], segPts[k][1] - segPts[k - 1][1]);
      }
      segments.push({
        index: segments.length,
        name: `边 ${segments.length + 1}`,
        points_cm: segPts,
        length_cm: +len.toFixed(2),
      });
    }

    const cx = (minX + maxX) * 0.5;
    const realGrain = Array.isArray(pc.grainlines) && pc.grainlines.length > 0 && pc.grainlines[0].length >= 2
      ? pc.grainlines[0].map(([gx, gy]) => [Number(gx) * scale, Number(gy) * scale])
      : null;
    const grainline_cm = realGrain || [[cx, minY + height * 0.25], [cx, maxY - height * 0.25]];

    return {
      id,
      name: String(pc.display_name || id),
      label: String(pc.zh_label || pc.display_name || id),
      role: String(pc.role || 'other'),
      area_cm2: Number(pc.area_cm2 || width * height),
      points_cm: pts,
      bbox_cm: { min_x: minX, max_x: maxX, min_y: minY, max_y: maxY, width, height },
      segments,
      grainline_cm,
      notches: [],
    };
  });

  return {
    garment_id: garmentId,
    title: String(dxfData?.sku || garmentId),
    pieces,
    seams: Array.isArray(dxfData?.seams) ? dxfData.seams : [],
  };
}

function ensureEditorStyles() {
  if (document.getElementById('lv-p2d-editor-css')) return;
  const st = document.createElement('style');
  st.id = 'lv-p2d-editor-css';
  st.textContent = `
    .lv-p2d-shell { position: relative; width: 100%; height: 100%; min-height: 460px; background: #faf9f5; overflow: hidden; }
    .lv-p2d-bar { position: absolute; top: 10px; left: 10px; z-index: 8; display: flex; gap: 6px; padding: 4px 6px; border-radius: 999px; background: rgba(255,255,255,0.92); border: 1px solid rgba(23,22,20,0.12); box-shadow: 0 4px 14px rgba(0,0,0,0.06); }
    .lv-p2d-bar button { border: 0; background: transparent; padding: 4px 10px; border-radius: 999px; font-size: 12px; cursor: pointer; color: #1d3557; }
    .lv-p2d-bar button.is-active { background: #1d3557; color: #fff; }
    .lv-p2d-mount { width: 100%; height: 100%; min-height: 460px; }
    .lv-p2d-mount .p2d-svg { width: 100%; height: 100%; min-height: 460px; display: block; }
    .lv-p2d-popovers { position: absolute; inset: 0; pointer-events: none; z-index: 10; }
    .lv-p2d-popovers > * { pointer-events: auto; }
    .p2d-cursor-badge { position: absolute; pointer-events: none; padding: 3px 8px; border-radius: 6px; background: #171614; color: #fff; font-size: 12px; z-index: 9; }
    .p2d-cursor-badge.hidden { display: none; }
  `;
  document.head.appendChild(st);
}

export async function mountFusedDxfEditor(container, dxfData, garmentId = 'garment') {
  if (!container) return null;
  ensureEditorStyles();
  const pattern = adaptDxfJsonToPattern2D(dxfData, garmentId);

  let items = [];
  if (!window.__CLO_BAKED__) {
    try {
      const r = await fetch(`/api/dxf/editor/state?id=${encodeURIComponent(garmentId)}`);
      if (r.ok) {
        const j = await r.json();
        if (Array.isArray(j.items)) items = j.items;
      }
    } catch {
      // Offline fallback
    }
  }

  container.innerHTML = `
    <div class="lv-p2d-shell">
      <div class="lv-p2d-bar" role="toolbar" aria-label="纸样交互工具">
        <button type="button" class="is-active" data-p2d-tool="select">选择 / 放量</button>
        <button type="button" data-p2d-tool="measure">标尺量距</button>
        <button type="button" data-p2d-tool="comment">只追加批注</button>
        <button type="button" data-p2d-tool="redline">红线草绘</button>
        <button type="button" data-p2d-allowance="1">缝份 1cm</button>
        <button type="button" data-p2d-fit="1">适应画布</button>
      </div>
      <div class="lv-p2d-mount"></div>
      <div class="lv-p2d-popovers"></div>
    </div>
  `;

  const mountEl = container.querySelector('.lv-p2d-mount');
  const popoverEl = container.querySelector('.lv-p2d-popovers');

  const engine = new Pattern2DEngine({
    mount: mountEl,
    popoverHost: popoverEl,
  });
  engine.runId = garmentId;
  engine.pattern = pattern;
  engine.annotations = { items, events: [], active_count: items.length, revision: 0 };
  engine._computeLayout();
  engine.fitAll();
  engine.render();

  const bar = container.querySelector('.lv-p2d-bar');
  bar?.querySelectorAll('[data-p2d-tool]').forEach((btn) => {
    btn.addEventListener('click', () => {
      bar.querySelectorAll('[data-p2d-tool]').forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      engine.setTool(btn.dataset.p2dTool);
    });
  });
  const allowBtn = bar?.querySelector('[data-p2d-allowance]');
  allowBtn?.addEventListener('click', () => {
    const next = !engine.showAllowance;
    allowBtn.classList.toggle('is-active', next);
    engine.setShowAllowance(next);
  });
  bar?.querySelector('[data-p2d-fit]')?.addEventListener('click', () => engine.fitAll());

  return engine;
}
