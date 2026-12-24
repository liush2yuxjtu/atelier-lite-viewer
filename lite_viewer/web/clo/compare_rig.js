/**
 * SyncedCompareRig — Shared multi-mannequin camera lock, aligned-anchor framing,
 * linked 3D hover probe, quantitative delta scorecard, synchronized 2D pan/zoom,
 * and composite PNG comparison exporter.
 *
 * Used by both standalone `/compare` and inline `#section-ab-compare` (live & offline baked).
 */

export class SyncedCompareRig {
  constructor({
    aligned = true,
    locked = true,
    onManualCamera = null,
    onProbePair = null,
  } = {}) {
    this.entries = new Map(); // id -> { id, engine, isReady, anchor, crosshairEl, label }
    this.aligned = aligned;
    this.locked = locked;
    this.masterId = null;
    this._syncing = false;
    this.onManualCamera = onManualCamera;
    this.onProbePair = onProbePair;
    this._lastPreset = 'front';
  }

  register(id, engine, { isReady = () => true, crosshairEl = null, label = '' } = {}) {
    if (!engine) return;
    if (this.entries.has(id)) {
      const prev = this.entries.get(id);
      if (prev.engine === engine) {
        prev.isReady = isReady;
        prev.crosshairEl = crosshairEl || prev.crosshairEl;
        prev.label = label || prev.label;
        return;
      }
      this.unregister(id);
    }

    const entry = {
      id,
      engine,
      isReady,
      anchor: null,
      crosshairEl,
      label,
      cleanups: [],
    };
    this.entries.set(id, entry);

    // Master drives smooth damping; followers mirror instantaneously without fighting damping.
    engine.controls.enableDamping = true;
    engine.controls.dampingFactor = 0.085;

    const claimMaster = () => {
      this.masterId = id;
      for (const item of this.entries.values()) {
        if (!item.engine?.controls) continue;
        item.engine.controls.enableDamping = !this.locked || item.id === id;
      }
    };

    const onStart = () => {
      claimMaster();
      if (typeof this.onManualCamera === 'function') this.onManualCamera(id);
    };
    const onPointerDown = () => claimMaster();
    const onWheel = () => {
      claimMaster();
      if (typeof this.onManualCamera === 'function') this.onManualCamera(id);
    };
    const onChange = () => {
      if (this._syncing || !this.locked) return;
      if (this.masterId && this.masterId !== id) return;
      this.syncFrom(id);
    };

    engine.controls.addEventListener('start', onStart);
    engine.controls.addEventListener('change', onChange);
    engine.canvas.addEventListener('pointerdown', onPointerDown, { passive: true });
    engine.canvas.addEventListener('wheel', onWheel, { passive: true });

    entry.cleanups.push(
      () => engine.controls.removeEventListener('start', onStart),
      () => engine.controls.removeEventListener('change', onChange),
      () => engine.canvas.removeEventListener('pointerdown', onPointerDown),
      () => engine.canvas.removeEventListener('wheel', onWheel),
    );

    // Linked hover probe across all ready engines at the exact same screen NDC.
    engine.els.onHoverNdc = (evt) => {
      if (!evt) {
        this._clearFollowerProbes(id);
        if (typeof this.onProbePair === 'function') this.onProbePair(null);
        return;
      }
      const results = new Map();
      results.set(id, evt.probe);
      for (const other of this.entries.values()) {
        if (other.id === id) {
          if (other.crosshairEl) other.crosshairEl.hidden = true;
          continue;
        }
        if (!other.isReady()) {
          if (other.crosshairEl) other.crosshairEl.hidden = true;
          continue;
        }
        const hit = this.locked ? other.engine.probeAtNdc(evt.ndcX, evt.ndcY, { renderBadge: true }) : null;
        results.set(other.id, hit);
        if (other.crosshairEl) {
          if (this.locked && hit) {
            other.crosshairEl.style.left = `${(evt.normX * 100).toFixed(2)}%`;
            other.crosshairEl.style.top = `${(evt.normY * 100).toFixed(2)}%`;
            other.crosshairEl.hidden = false;
          } else {
            other.crosshairEl.hidden = true;
          }
        }
      }
      if (typeof this.onProbePair === 'function') this.onProbePair({ sourceId: id, results });
    };
  }

  _clearFollowerProbes(sourceId) {
    for (const other of this.entries.values()) {
      if (other.id !== sourceId) {
        other.engine._renderProbeBadge?.(null);
      }
      if (other.crosshairEl) other.crosshairEl.hidden = true;
    }
  }

  unregister(id) {
    const entry = this.entries.get(id);
    if (!entry) return;
    for (const fn of entry.cleanups) fn();
    if (entry.engine?.els) entry.engine.els.onHoverNdc = null;
    this.entries.delete(id);
    if (this.masterId === id) this.masterId = null;
  }

  setLocked(nextLocked, { syncNow = true } = {}) {
    this.locked = Boolean(nextLocked);
    for (const item of this.entries.values()) {
      if (!item.engine?.controls) continue;
      item.engine.controls.enableDamping = !this.locked || item.id === this.masterId;
    }
    if (this.locked && syncNow) {
      const ready = this.readyEntries();
      const source = ready.find((e) => e.id === this.masterId) || ready[0];
      if (source) {
        this.masterId = source.id;
        this.syncFrom(source.id);
      }
    }
  }

  setAligned(nextAligned, { syncNow = true } = {}) {
    this.aligned = Boolean(nextAligned);
    this.refreshAnchors();
    if (this.locked && syncNow) {
      const ready = this.readyEntries();
      const source = ready.find((e) => e.id === this.masterId) || ready[0];
      if (source) this.syncFrom(source.id);
    }
  }

  readyEntries() {
    return [...this.entries.values()].filter((entry) => entry.isReady());
  }

  refreshAnchors() {
    for (const entry of this.readyEntries()) {
      entry.anchor = entry.engine.getAnchorCenter();
    }
  }

  syncFrom(sourceId) {
    if (this._syncing || !this.locked) return;
    const source = this.entries.get(sourceId);
    if (!source || !source.isReady()) return;
    if (!source.anchor) source.anchor = source.engine.getAnchorCenter();
    const snap = source.engine.getCameraSnapshot(source.anchor);
    this._syncing = true;
    try {
      for (const target of this.entries.values()) {
        if (target.id === sourceId || !target.isReady()) continue;
        if (!target.anchor) target.anchor = target.engine.getAnchorCenter();
        target.engine.applyCameraSnapshot(snap, target.anchor, { aligned: this.aligned });
      }
    } finally {
      this._syncing = false;
    }
  }

  /**
   * Frame all ready mannequins to the exact same physical scale and camera angle.
   * Uses the largest bounding extent across ready mannequins centered on each mannequin's own anchor,
   * so both mannequins appear identically sized and centered even if their raw world origins differ.
   */
  frameAll(preset = this._lastPreset, { resize = true, expandPosture = false } = {}) {
    this._lastPreset = preset || 'front';
    const ready = this.readyEntries();
    if (!ready.length) return;
    if (resize) {
      for (const entry of ready) entry.engine.resize();
    }
    this.refreshAnchors();

    // Compute union half-extents relative to each mannequin's anchor so both get identical scale.
    let maxHx = 0.25;
    let maxHy = 0.45;
    let maxHz = 0.25;
    const worldUnion = ready[0].engine.getActiveBoundingBox();
    for (const entry of ready) {
      const b = entry.engine.getActiveBoundingBox();
      worldUnion.union(b);
      const sx = (b.max.x - b.min.x) * 0.5;
      const sy = (b.max.y - b.min.y) * 0.5;
      const sz = (b.max.z - b.min.z) * 0.5;
      maxHx = Math.max(maxHx, sx);
      maxHy = Math.max(maxHy, sy);
      maxHz = Math.max(maxHz, sz);
    }
    if (expandPosture) {
      const pad = maxHy * 0.14;
      maxHx += pad;
      maxHy += pad;
      maxHz += pad;
      worldUnion.expandByScalar(pad);
    }

    const aspect = Math.min(...ready.map((e) => e.engine.camera.aspect || 1));
    const lead = ready[0];
    this.masterId = lead.id;

    this._syncing = true;
    try {
      // Reset turntable spin rotation cleanly when switching preset.
      for (const entry of ready) {
        entry.engine.garmentGroup.rotation.y = 0;
        entry.engine.avatarGroup.rotation.y = 0;
      }
      if (this.aligned && lead.anchor) {
        const refBox = worldUnion.clone();
        refBox.min.set(lead.anchor.x - maxHx, lead.anchor.y - maxHy, lead.anchor.z - maxHz);
        refBox.max.set(lead.anchor.x + maxHx, lead.anchor.y + maxHy, lead.anchor.z + maxHz);
        lead.engine.focusCameraOnBox(refBox, this._lastPreset, aspect);
      } else {
        lead.engine.focusCameraOnBox(worldUnion, this._lastPreset, aspect);
      }
    } finally {
      this._syncing = false;
    }

    this.syncFrom(lead.id);
  }

  /**
   * Resize all viewports WITHOUT wiping out the user's current camera angle/zoom.
   */
  resizePreserveCamera() {
    const ready = this.readyEntries();
    if (!ready.length) return;
    for (const entry of ready) {
      entry.engine.resize();
    }
    if (this.locked) {
      const source = ready.find((e) => e.id === this.masterId) || ready[0];
      if (source) this.syncFrom(source.id);
    }
  }

  /**
   * Synchronize turntable spin across all ready mannequins from the exact same timestamp.
   */
  setSpin(active) {
    const ready = this.readyEntries();
    const startMs = performance.now();
    for (const entry of ready) {
      if (typeof entry.engine.setSpin === 'function') {
        entry.engine.setSpin(active, startMs);
      } else {
        entry.engine.autoSpin = active;
        if (active) {
          entry.engine._spinStartAngle = entry.engine.garmentGroup.rotation.y;
          entry.engine._spinStartMs = startMs;
          entry.engine.requestRender();
        }
      }
    }
  }

  setLighting(preset) {
    for (const entry of this.readyEntries()) {
      entry.engine.setLightingPreset?.(preset);
    }
  }
}

/**
 * Compute quantitative physics & fit delta between two ready Studio3DEngine instances.
 */
export function computeCompareDelta(engineA, engineB) {
  if (!engineA?.pieceRecords?.length || !engineB?.pieceRecords?.length) return null;
  const a = engineA.getDiagnosticMetrics();
  const b = engineB.getDiagnosticMetrics();
  const verdictFor = (m) => {
    if ((m.fitCantWearPct || 0) >= 1.5 || (m.strainP95Pct || 100) >= 125) return 'FAIL';
    if ((m.fitCantWearPct || 0) >= 0.3 || (m.fitTightPct || 0) >= 8.0 || (m.strainP95Pct || 100) >= 115) return 'WARN';
    return 'PASS';
  };
  return {
    a: {
      ...a,
      pieces: engineA.pieceRecords.length,
      verdict: verdictFor(a),
    },
    b: {
      ...b,
      pieces: engineB.pieceRecords.length,
      verdict: verdictFor(b),
    },
    delta: {
      fitCantWearPct: (b.fitCantWearPct || 0) - (a.fitCantWearPct || 0),
      fitTightPct: (b.fitTightPct || 0) - (a.fitTightPct || 0),
      stressP95Kpa: (b.stressP95Kpa || 0) - (a.stressP95Kpa || 0),
      strainP95Pct: (b.strainP95Pct || 100) - (a.strainP95Pct || 100),
      pieces: engineB.pieceRecords.length - engineA.pieceRecords.length,
    },
  };
}

/**
 * Export a crisp composite comparison PNG from two live WebGL canvases.
 * Supports both 'split' (side-by-side) and 'curtain' (split-curtain overlay at ratio 0..1).
 */
export function exportComparisonPng({
  canvasA,
  canvasB,
  labelA = 'A',
  labelB = 'B',
  subtitle = '',
  layout = 'split',
  curtainRatio = 0.5,
  filename = 'atelier-compare.png',
}) {
  if (!canvasA || !canvasB) return false;
  const wA = canvasA.width || 800;
  const hA = canvasA.height || 900;
  const wB = canvasB.width || wA;
  const hB = canvasB.height || hA;
  const H = Math.max(hA, hB);
  const headerH = Math.round(Math.max(44, H * 0.055));
  const out = document.createElement('canvas');
  const ctx = out.getContext('2d');
  if (!ctx) return false;

  if (layout === 'curtain') {
    const W = Math.max(wA, wB);
    out.width = W;
    out.height = H + headerH;
    ctx.fillStyle = '#eceff4';
    ctx.fillRect(0, 0, out.width, out.height);

    const cutX = Math.round(W * Math.max(0.02, Math.min(0.98, curtainRatio)));
    // Left half = A
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, headerH, cutX, H);
    ctx.clip();
    ctx.drawImage(canvasA, 0, headerH, W, H);
    ctx.restore();
    // Right half = B
    ctx.save();
    ctx.beginPath();
    ctx.rect(cutX, headerH, W - cutX, H);
    ctx.clip();
    ctx.drawImage(canvasB, 0, headerH, W, H);
    ctx.restore();
    // Crisp divider line
    ctx.fillStyle = '#171614';
    ctx.fillRect(cutX - 1, headerH, 2, H);
  } else {
    const gap = 2;
    out.width = wA + wB + gap;
    out.height = H + headerH;
    ctx.fillStyle = '#eceff4';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(canvasA, 0, headerH, wA, H);
    ctx.fillStyle = '#d4d8e2';
    ctx.fillRect(wA, headerH, gap, H);
    ctx.drawImage(canvasB, wA + gap, headerH, wB, H);
  }

  // Minimal studio header bar
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, headerH);
  ctx.fillStyle = '#e2e5ec';
  ctx.fillRect(0, headerH - 1, out.width, 1);

  const fontSize = Math.round(Math.max(15, headerH * 0.38));
  ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
  ctx.fillStyle = '#111318';
  ctx.textBaseline = 'middle';
  const cy = headerH * 0.5;
  ctx.textAlign = 'left';
  ctx.fillText(`A · ${labelA}`, 18, cy);
  ctx.textAlign = 'right';
  ctx.fillText(`B · ${labelB}`, out.width - 18, cy);
  if (subtitle) {
    ctx.textAlign = 'center';
    ctx.fillStyle = '#525a69';
    ctx.font = `500 ${Math.round(fontSize * 0.88)}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
    ctx.fillText(subtitle, out.width * 0.5, cy);
  }

  const link = document.createElement('a');
  link.href = out.toDataURL('image/png');
  link.download = filename;
  link.click();
  return true;
}

/**
 * Synchronized 2D Pattern Pan & Zoom controller across side-by-side or overlay 2D containers.
 */
export class Synced2DController {
  constructor(targets = []) {
    this.targets = targets; // Array<{ container, surface, baseScale?: () => number }>
    this.zoom = 1;
    this.tx = 0;
    this.ty = 0;
    this._dragging = false;
    this._lastX = 0;
    this._lastY = 0;
    this._bind();
  }

  _bind() {
    for (const item of this.targets) {
      const el = item.container;
      if (!el) continue;
      el.addEventListener('wheel', (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
        const nextZoom = Math.max(0.45, Math.min(8, this.zoom * factor));
        const rect = el.getBoundingClientRect();
        const cx = e.clientX - rect.left - rect.width * 0.5;
        const cy = e.clientY - rect.top - rect.height * 0.5;
        const ratio = nextZoom / this.zoom;
        this.tx = cx - (cx - this.tx) * ratio;
        this.ty = cy - (cy - this.ty) * ratio;
        this.zoom = nextZoom;
        this.apply();
      }, { passive: false });

      el.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        this._dragging = true;
        this._lastX = e.clientX;
        this._lastY = e.clientY;
        el.setPointerCapture?.(e.pointerId);
      });
      el.addEventListener('pointermove', (e) => {
        if (!this._dragging) return;
        this.tx += e.clientX - this._lastX;
        this.ty += e.clientY - this._lastY;
        this._lastX = e.clientX;
        this._lastY = e.clientY;
        this.apply();
      });
      const endDrag = () => { this._dragging = false; };
      el.addEventListener('pointerup', endDrag);
      el.addEventListener('pointercancel', endDrag);
      el.addEventListener('dblclick', () => this.reset());
    }
  }

  reset() {
    this.zoom = 1;
    this.tx = 0;
    this.ty = 0;
    this.apply();
  }

  apply() {
    for (const item of this.targets) {
      if (!item.surface) continue;
      const base = typeof item.baseScale === 'function' ? item.baseScale() : 1;
      const s = base * this.zoom;
      item.surface.style.transform = `translate(${this.tx.toFixed(1)}px, ${this.ty.toFixed(1)}px) scale(${s.toFixed(4)})`;
    }
  }
}
