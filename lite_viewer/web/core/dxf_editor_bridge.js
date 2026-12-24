/**
 * Fused DXF Blueprint Viewer + Pattern2DEngine Editor Bridge (`dxf-editor` plugin).
 *
 * Converts `/api/dxf/json` payload from `clo3d-dataset-viewer` into the schema expected by
 * this week's `Pattern2DEngine` (`pattern2d_editor.js`), enabling Seam Walk, Ghost Align,
 * Edge Offset, Seam Allowance, Ruler, Append-Only Annotations, and Undo/Redo inside the
 * unified Lite Viewer without breaking existing Blueprint SVG/PNG/DXF export or ET CAD open.
 */

import { Pattern2DEngine } from '/lite-viewer/pattern2d_editor.js';

export function adaptDxfJsonToPattern2D(dxfData, garmentId = 'garment') {
  const rawPieces = Array.isArray(dxfData?.pieces) ? dxfData.pieces : [];
  const pieces = rawPieces.map((pc, idx) => {
    const id = String(pc.id || pc.display_name || `P${idx + 1}`);
    const poly = Array.isArray(pc.outline_cm) && pc.outline_cm.length >= 3
      ? pc.outline_cm
      : Array.isArray(pc.outline) && pc.outline.length >= 3
        ? pc.outline.map(([x, y]) => [Number(x) * 0.1, Number(y) * 0.1])
        : [[0, 0], [Number(pc.width_cm || 20), 0], [Number(pc.width_cm || 20), Number(pc.height_cm || 30)], [0, Number(pc.height_cm || 30)]];
    const segments = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      segments.push({
        idx: i,
        name: `边 ${i + 1}`,
        pts: [a, b],
        length_cm: Math.hypot(b[0] - a[0], b[1] - a[1]),
      });
    }
    return {
      id,
      label: String(pc.zh_label || pc.display_name || id),
      role: String(pc.role || 'other'),
      outline: poly,
      segments,
      notches: Array.isArray(pc.notches_cm) ? pc.notches_cm : [],
      internal_lines: Array.isArray(pc.internal_lines_cm) ? pc.internal_lines_cm : [],
    };
  });

  return {
    garment_id: garmentId,
    title: String(dxfData?.sku || garmentId),
    pieces,
    seams: Array.isArray(dxfData?.seams) ? dxfData.seams : [],
  };
}

export async function mountFusedDxfEditor(container, dxfData, garmentId = 'garment') {
  if (!container) return null;
  const pattern = adaptDxfJsonToPattern2D(dxfData, garmentId);
  let items = [];
  try {
    const r = await fetch(`/api/dxf/editor/state?id=${encodeURIComponent(garmentId)}`);
    if (r.ok) {
      const j = await r.json();
      if (Array.isArray(j.items)) items = j.items;
    }
  } catch {
    // Offline/baked mode uses local in-memory append-only array
  }

  const postAction = async (action, body) => {
    try {
      const r = await fetch(`/api/dxf/editor/${action}?id=${encodeURIComponent(garmentId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, garmentId }),
      });
      if (r.ok) {
        const j = await r.json();
        if (Array.isArray(j.items)) items = j.items;
      }
    } catch {
      // Offline append-only fallback
    }
    return items;
  };

  container.innerHTML = '';
  const engine = new Pattern2DEngine({
    container,
    pattern,
    items,
    onAppendAnnotation: async (body) => {
      const next = await postAction('annotate', body);
      engine.items = next;
      engine.render();
    },
    onReplyAnnotation: async (itemId, text, author) => {
      const next = await postAction('reply', { itemId, text, author });
      engine.items = next;
      engine.render();
    },
    onToggleAnnotation: async (itemId, field, value) => {
      const next = await postAction('toggle', { itemId, field, value });
      engine.items = next;
      engine.render();
    },
    onUndo: async () => {
      const next = await postAction('undo', {});
      engine.items = next;
      engine.render();
    },
    onRedo: async () => {
      const next = await postAction('redo', {});
      engine.items = next;
      engine.render();
    },
  });
  return engine;
}
