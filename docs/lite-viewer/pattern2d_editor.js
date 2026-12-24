/**
 * Playable 2D Pattern Lite Viewer (ET CAD .prj & AAMA .dxf)
 * Follows DESIGN.md: Big Visuals · Few Words · No Developer Artifacts.
 * Strictly Append-Only: master pattern geometry is locked and never overwritten.
 */

const TAGS = ["放量", "收省", "刀口", "缝位", "工艺"];
const VERMILION = "#BD3C2F";
const INK = "#1D3557";
const ACCENT = "#2563EB";
const SEAM_WARN = "#C2410C";

function svgEl(tag, attrs = {}, text = "") {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) el.setAttribute(k, String(v));
  }
  if (text) el.textContent = text;
  return el;
}

function dist2d(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function polylineLength(pts) {
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += dist2d(pts[i - 1], pts[i]);
  return total;
}

function pointToSegDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return { dist: Math.hypot(px - ax, py - ay), x: ax, y: ay, t: 0 };
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const x = ax + t * dx;
  const y = ay + t * dy;
  return { dist: Math.hypot(px - x, py - y), x, y, t };
}

function signedArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a * 0.5;
}

function offsetPolygon(pts, offsetCm) {
  if (!pts || pts.length < 3) return [];
  const ccw = signedArea(pts) > 0;
  const sign = ccw ? 1 : -1;
  const n = pts.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    const e1x = curr[0] - prev[0];
    const e1y = curr[1] - prev[1];
    const l1 = Math.hypot(e1x, e1y) || 1;
    const e2x = next[0] - curr[0];
    const e2y = next[1] - curr[1];
    const l2 = Math.hypot(e2x, e2y) || 1;
    const n1x = (e1y / l1) * sign;
    const n1y = (-e1x / l1) * sign;
    const n2x = (e2y / l2) * sign;
    const n2y = (-e2x / l2) * sign;
    let bx = n1x + n2x;
    let by = n1y + n2y;
    const bl = Math.hypot(bx, by);
    if (bl < 1e-4) {
      out.push([curr[0] + n1x * offsetCm, curr[1] + n1y * offsetCm]);
    } else {
      bx /= bl;
      by /= bl;
      const dot = Math.max(0.45, bx * n1x + by * n1y);
      const scale = Math.min(offsetCm * 1.8, offsetCm / dot);
      out.push([curr[0] + bx * scale, curr[1] + by * scale]);
    }
  }
  return out;
}

function sliceSegmentRatio(pts, rStart, rEnd) {
  if (!pts || pts.length < 2) return pts || [];
  const s = Math.max(0, Math.min(1, Number(rStart ?? 0)));
  const e = Math.max(0, Math.min(1, Number(rEnd ?? 1)));
  if (s <= 0.001 && e >= 0.999) return pts;
  const total = polylineLength(pts);
  if (total < 1e-6) return pts;
  const d0 = total * Math.min(s, e);
  const d1 = total * Math.max(s, e);
  const out = [];
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const segLen = dist2d(a, b);
    const nextAcc = acc + segLen;
    if (nextAcc >= d0 && acc <= d1 && segLen > 1e-9) {
      if (!out.length) {
        const t0 = Math.max(0, Math.min(1, (d0 - acc) / segLen));
        out.push([a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0]);
      }
      if (nextAcc <= d1) {
        out.push([b[0], b[1]]);
      } else {
        const t1 = Math.max(0, Math.min(1, (d1 - acc) / segLen));
        out.push([a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1]);
      }
    }
    acc = nextAcc;
  }
  return out.length >= 2 ? out : pts;
}

function polylineMidpoint(pts) {
  if (!pts || !pts.length) return [0, 0];
  if (pts.length === 1) return pts[0];
  const half = polylineLength(pts) * 0.5;
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const seg = dist2d(pts[i - 1], pts[i]);
    if (acc + seg >= half && seg > 1e-9) {
      const t = (half - acc) / seg;
      return [
        pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t,
        pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t,
      ];
    }
    acc += seg;
  }
  return pts[Math.floor(pts.length / 2)];
}

function pointInPoly(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1];
    const xj = poly[j][0], yj = poly[j][1];
    if (((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-9) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}

function outwardNormalForCurve(curvePts, piecePoly) {
  if (!curvePts || curvePts.length < 2) return [0, -1];
  const mid = polylineMidpoint(curvePts);
  const a = curvePts[0];
  const b = curvePts[curvePts.length - 1];
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l = Math.hypot(dx, dy) || 1;
  let nx = -dy / l;
  let ny = dx / l;
  if (pointInPoly(mid[0] + nx * 0.25, mid[1] + ny * 0.25, piecePoly)) {
    nx = -nx;
    ny = -ny;
  }
  return [nx, ny];
}

function offsetOpenCurve(curvePts, piecePoly, offsetCm) {
  if (!curvePts || curvePts.length < 2 || Math.abs(offsetCm) < 1e-4) return curvePts || [];
  const [refNx, refNy] = outwardNormalForCurve(curvePts, piecePoly);
  const n = curvePts.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const prev = curvePts[Math.max(0, i - 1)];
    const curr = curvePts[i];
    const next = curvePts[Math.min(n - 1, i + 1)];
    const segNorm = (p0, p1) => {
      const dx = p1[0] - p0[0], dy = p1[1] - p0[1];
      const l = Math.hypot(dx, dy) || 1;
      let nx = -dy / l, ny = dx / l;
      if (nx * refNx + ny * refNy < 0) { nx = -nx; ny = -ny; }
      return [nx, ny];
    };
    let nx = refNx, ny = refNy;
    if (i === 0) [nx, ny] = segNorm(curr, next);
    else if (i === n - 1) [nx, ny] = segNorm(prev, curr);
    else {
      const [n1x, n1y] = segNorm(prev, curr);
      const [n2x, n2y] = segNorm(curr, next);
      let bx = n1x + n2x, by = n1y + n2y;
      const bl = Math.hypot(bx, by);
      if (bl > 1e-4) {
        bx /= bl; by /= bl;
        const dot = Math.max(0.55, bx * n1x + by * n1y);
        const scale = Math.min(1.5, 1 / dot);
        nx = bx * scale;
        ny = by * scale;
      } else {
        nx = n1x; ny = n1y;
      }
    }
    out.push([curr[0] + nx * offsetCm, curr[1] + ny * offsetCm]);
  }
  return out;
}

function computeGhostTransform(ptsA, ptsB, polyA, polyB) {
  const mA = polylineMidpoint(ptsA);
  const mB = polylineMidpoint(ptsB);
  const nA = outwardNormalForCurve(ptsA, polyA);
  const nB = outwardNormalForCurve(ptsB, polyB);
  const targetAng = Math.atan2(-nA[1], -nA[0]);
  const srcAng = Math.atan2(nB[1], nB[0]);
  const theta = targetAng - srcAng;
  const c = Math.cos(theta), s = Math.sin(theta);
  return (pt) => {
    const dx = pt[0] - mB[0];
    const dy = pt[1] - mB[1];
    return [mA[0] + dx * c - dy * s, mA[1] + dx * s + dy * c];
  };
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatTimeShort(iso) {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  } catch (_e) {
    return "";
  }
}

export class Pattern2DEngine {
  constructor(opts) {
    this.mount = opts.mount;
    this.popoverHost = opts.popoverHost;
    this.onPieceSelect = opts.onPieceSelect || (() => {});
    this.onAnnotationsChange = opts.onAnnotationsChange || (() => {});
    this.onHoverInfo = opts.onHoverInfo || (() => {});
    this.onModeChange = opts.onModeChange || (() => {});
    this.onSeamWalkChange = opts.onSeamWalkChange || (() => {});

    this.runId = null;
    this.pattern = null;
    this.annotations = { items: [], events: [], active_count: 0, revision: 0 };

    this.layout = []; // [{ piece, ox, oy, w, h, worldPoints, segWorldMap }]
    this.layoutById = new Map();
    this.worldBounds = { x: 0, y: 0, w: 120, h: 90 };
    this.viewBox = { x: 0, y: 0, w: 120, h: 90 };

    this.tool = "select"; // select | comment | measure | redline | notch
    this.measureMode = "two"; // two | seam
    this.showSeams = true;
    this.showAllowance = false;
    this.compareOriginal = false;
    this.isHero = true;

    this.selectedPieceId = null;
    this.hoveredPieceId = null;
    this.hoveredSeg = null; // { pieceId, segIdx, seam }
    this.activeSeamId = null;
    this.activePinId = null;
    this.activeFilter = "open"; // open | resolved | all
    this.activeTagFilter = "";

    // Interactive gesture states
    this.panning = false;
    this.spaceDown = false;
    this.panStart = null;
    this.draftRedline = null; // { pieceId, pointsWorld: [], pointsLocal: [] }
    this.draftMeasure = null; // { pieceId, p1World, p1Local, p2World, p2Local }
    this.draftOffset = null; // { pieceId, segIdx, offsetCm, pointsWorld, pointsLocal, origLen, newLen }
    this.ghostSeamId = null; // Virtual seam-walk ghost alignment
    this.customCompareEdges = []; // ET Ctrl+4 arbitrary two-edge compare
    this.hoverSnap = null;
    this.altKeyDown = false;
    this.altAnchor = null;

    this._buildDOM();
    this._bindEvents();
  }

  _buildDOM() {
    this.mount.innerHTML = "";
    this.svg = svgEl("svg", {
      class: "p2d-svg",
      preserveAspectRatio: "xMidYMid meet",
    });
    this.gBg = svgEl("g", { class: "p2d-layer-bg" });
    this.gAllowance = svgEl("g", { class: "p2d-layer-allowance" });
    this.gPieces = svgEl("g", { class: "p2d-layer-pieces" });
    this.gGhost = svgEl("g", { class: "p2d-layer-ghost" });
    this.gSeams = svgEl("g", { class: "p2d-layer-seams" });
    this.gOverlays = svgEl("g", { class: "p2d-layer-overlays" });
    this.gDraft = svgEl("g", { class: "p2d-layer-draft" });
    this.gPins = svgEl("g", { class: "p2d-layer-pins" });

    this.svg.append(
      this.gBg,
      this.gAllowance,
      this.gPieces,
      this.gGhost,
      this.gSeams,
      this.gOverlays,
      this.gDraft,
      this.gPins,
    );
    this.mount.appendChild(this.svg);

    this.cursorBadge = document.createElement("div");
    this.cursorBadge.className = "p2d-cursor-badge hidden";
    this.mount.appendChild(this.cursorBadge);
  }

  async load(runId) {
    this.runId = runId;
    const [patRes, annRes] = await Promise.all([
      fetch(`/api/runs/${encodeURIComponent(runId)}/pattern.json`),
      fetch(`/api/runs/${encodeURIComponent(runId)}/annotations`),
    ]);
    if (!patRes.ok) throw new Error("纸样数据未就绪");
    this.pattern = await patRes.json();
    if (annRes.ok) {
      this.annotations = await annRes.json();
    } else {
      this.annotations = { items: [], events: [], active_count: 0, revision: 0 };
    }
    this._computeLayout();
    this.fitAll();
    this.render();
    this.onAnnotationsChange(this.annotations);
    return this.pattern;
  }

  setHero(flag) {
    this.isHero = Boolean(flag);
    if (!this.isHero) {
      this.closePopover();
      this.draftRedline = null;
      this.draftMeasure = null;
      this.hoverSnap = null;
      this.cursorBadge.classList.add("hidden");
    }
    this.render();
  }

  setTool(tool) {
    this.tool = tool;
    this.draftRedline = null;
    this.draftMeasure = null;
    this.hoverSnap = null;
    this.closePopover();
    this.svg.dataset.tool = tool;
    this.onModeChange({ tool: this.tool, measureMode: this.measureMode });
    this.renderDraft();
  }

  setMeasureMode(mode) {
    this.measureMode = mode === "seam" ? "seam" : "two";
    this.draftMeasure = null;
    this.onModeChange({ tool: this.tool, measureMode: this.measureMode });
    this.renderDraft();
  }

  setShowSeams(flag) {
    this.showSeams = Boolean(flag);
    this.renderSeams();
  }

  setShowAllowance(flag) {
    this.showAllowance = Boolean(flag);
    this.renderAllowance();
  }

  setCompareOriginal(flag) {
    this.compareOriginal = Boolean(flag);
    if (this.compareOriginal) this.closePopover();
    this.render();
  }

  setFilter(statusFilter, tagFilter = this.activeTagFilter) {
    this.activeFilter = statusFilter || "open";
    this.activeTagFilter = tagFilter || "";
    this.renderOverlays();
    this.renderPins();
  }

  selectPiece(pieceId, opts = {}) {
    this.selectedPieceId = pieceId || null;
    if (!opts.silent) this.onPieceSelect(this.selectedPieceId);
    if (opts.focus && this.selectedPieceId) this.fitPiece(this.selectedPieceId);
    this.renderPieces();
    this.renderSeams();
  }

  focusSeam(seamId, opts = {}) {
    const seams = this.pattern?.seams || [];
    const seam = seams.find((s) => s.id === seamId);
    if (!seam) return;
    this.activeSeamId = seamId;
    this.showSeams = true;
    const pts = [];
    const la = this.layoutById.get(seam.piece_a);
    const lb = this.layoutById.get(seam.piece_b);
    if (la?.segWorldMap.has(seam.line_a)) pts.push(...la.segWorldMap.get(seam.line_a));
    if (lb?.segWorldMap.has(seam.line_b)) pts.push(...lb.segWorldMap.get(seam.line_b));
    if (pts.length && opts.fit !== false) this._fitPoints(pts, 18);
    if (this.ghostSeamId && this.ghostSeamId !== seamId) {
      this.ghostSeamId = seam.piece_a !== seam.piece_b ? seamId : null;
    }
    this.renderGhost();
    this.renderSeams();
    this.onSeamWalkChange(this._buildSeamWalkState(seam));
  }

  closeSeamWalk() {
    this.activeSeamId = null;
    this.ghostSeamId = null;
    this.customCompareEdges = [];
    this.renderGhost();
    this.renderSeams();
    this.onSeamWalkChange(null);
  }

  toggleGhostAlign(seamId = this.activeSeamId) {
    if (!seamId) return;
    const seam = (this.pattern?.seams || []).find((s) => s.id === seamId);
    if (!seam || seam.piece_a === seam.piece_b) return;
    this.ghostSeamId = this.ghostSeamId === seamId ? null : seamId;
    this.activeSeamId = seamId;
    this.renderGhost();
    this.renderSeams();
    if (this.ghostSeamId) {
      const la = this.layoutById.get(seam.piece_a);
      if (la) this._fitPoints(la.worldPoints, 26);
    }
    this.onSeamWalkChange(this._buildSeamWalkState(seam));
  }

  _buildSeamWalkState(seam) {
    if (!seam) return null;
    const ordered = this._orderedSeams();
    const idx = ordered.findIndex((s) => s.id === seam.id);
    return {
      mode: "seam",
      seam,
      index: idx >= 0 ? idx + 1 : 1,
      total: ordered.length,
      canGhost: seam.piece_a !== seam.piece_b,
      ghostActive: this.ghostSeamId === seam.id,
      labelA: `${seam.piece_a_label} · ${seam.label}`,
      lenA: seam.len_a_cm,
      labelB: `${seam.piece_b_label} · ${seam.label}`,
      lenB: seam.len_b_cm,
      diff: seam.ease_cm,
      warn: Boolean(seam.review_required),
    };
  }

  _orderedSeams() {
    return [...(this.pattern?.seams || [])].sort(
      (a, b) => Number(Boolean(b.review_required)) - Number(Boolean(a.review_required)),
    );
  }

  stepSeamWalk(delta = 1) {
    const ordered = this._orderedSeams();
    if (!ordered.length) return;
    const cur = ordered.findIndex((s) => s.id === this.activeSeamId);
    const nextIdx = cur < 0 ? 0 : (cur + delta + ordered.length) % ordered.length;
    this.focusSeam(ordered[nextIdx].id);
  }

  annotateActiveSeam() {
    const seam = (this.pattern?.seams || []).find((s) => s.id === this.activeSeamId);
    if (!seam) return;
    const la = this.layoutById.get(seam.piece_a);
    const rawA = la?.segWorldMap.get(seam.line_a);
    if (!la || !rawA) return;
    const ptsA = sliceSegmentRatio(rawA, seam.start_a, seam.end_a);
    const midW = polylineMidpoint(ptsA);
    const midL = la.toLocal(midW[0], midW[1]);
    const sign = seam.ease_cm > 0 ? "+" : "";
    this._openComposerPopover({
      pieceId: seam.piece_a,
      pieceLabel: seam.piece_a_label,
      wx: midW[0],
      wy: midW[1],
      local: midL,
      defaultTag: "缝位",
      defaultText: `${seam.label}差 ${sign}${seam.ease_cm.toFixed(1)} cm（${seam.piece_a_label} ${seam.len_a_cm.toFixed(1)} / ${seam.piece_b_label} ${seam.len_b_cm.toFixed(1)} cm）`,
    });
  }

  focusItem(itemId, openThread = true) {
    const item = (this.annotations.items || []).find((x) => x.id === itemId && !x.undone);
    if (!item) return;
    this.activePinId = item.id;
    this.selectedPieceId = item.piece_id;
    const wp = this._itemAnchorWorld(item);
    if (wp) {
      const targetW = Math.min(this.worldBounds.w * 0.52, Math.max(36, this.viewBox.w));
      const aspect = this._svgAspect();
      const targetH = targetW / aspect;
      this.viewBox = { x: wp[0] - targetW / 2, y: wp[1] - targetH / 2, w: targetW, h: targetH };
      this._applyViewBox();
    }
    this.render();
    if (openThread && item.kind === "comment") {
      this._openThreadPopover(item);
    }
  }

  _computeLayout() {
    this.layout = [];
    this.layoutById.clear();
    const pieces = this.pattern?.pieces || [];
    if (!pieces.length) return;

    const cols = pieces.length <= 2 ? pieces.length : 3;
    const gapX = 12;
    const gapY = 14;
    const pad = 10;

    // Group into rows with tight individual widths for an architectural look
    const rows = [];
    for (let i = 0; i < pieces.length; i += cols) {
      rows.push(pieces.slice(i, i + cols));
    }

    let curY = pad;
    let maxRowW = 0;
    const placed = [];

    for (const row of rows) {
      const rowH = Math.max(...row.map((p) => p.bbox_cm.height));
      let curX = pad;
      for (const piece of row) {
        const bw = piece.bbox_cm.width;
        const bh = piece.bbox_cm.height;
        placed.push({ piece, ox: curX, oy: curY + (rowH - bh) * 0.5, w: bw, h: bh });
        curX += bw + gapX;
      }
      maxRowW = Math.max(maxRowW, curX - gapX + pad);
      curY += rowH + gapY;
    }

    // Center shorter rows horizontally
    const totalW = Math.max(60, maxRowW);
    const totalH = Math.max(50, curY - gapY + pad);

    let rowStartIdx = 0;
    for (const row of rows) {
      const slice = placed.slice(rowStartIdx, rowStartIdx + row.length);
      rowStartIdx += row.length;
      const rightEdge = Math.max(...slice.map((s) => s.ox + s.w));
      const shiftX = (totalW - pad - rightEdge) * 0.5;
      for (const entry of slice) {
        entry.ox += Math.max(0, shiftX);
      }
    }

    for (const entry of placed) {
      const { piece, ox, oy } = entry;
      const minX = piece.bbox_cm.min_x;
      const maxY = piece.bbox_cm.max_y;
      const toWorld = (pt) => [ox + (pt[0] - minX), oy + (maxY - pt[1])];
      const toLocal = (wx, wy) => [minX + (wx - ox), maxY - (wy - oy)];

      const worldPoints = piece.points_cm.map((pt) => toWorld(pt));
      const segWorldMap = new Map();
      for (const seg of piece.segments || []) {
        segWorldMap.set(seg.index, seg.points_cm.map((pt) => toWorld(pt)));
      }
      const grainWorld = (piece.grainline_cm || []).map((pt) => toWorld(pt));
      const allowanceWorld = offsetPolygon(worldPoints, 1.0);

      const rec = {
        piece,
        ox,
        oy,
        w: entry.w,
        h: entry.h,
        toWorld,
        toLocal,
        worldPoints,
        segWorldMap,
        grainWorld,
        allowanceWorld,
      };
      this.layout.push(rec);
      this.layoutById.set(piece.id, rec);
    }

    this.worldBounds = { x: 0, y: 0, w: totalW, h: totalH };
  }

  _svgAspect() {
    const r = this.svg.getBoundingClientRect();
    if (r.width > 10 && r.height > 10) return r.width / r.height;
    return 1.35;
  }

  fitAll() {
    if (!this.layout.length) return;
    const pad = 6;
    const bx = this.worldBounds.x - pad;
    const by = this.worldBounds.y - pad;
    const bw = this.worldBounds.w + pad * 2;
    const bh = this.worldBounds.h + pad * 2;
    const aspect = this._svgAspect();
    let vw = bw;
    let vh = bh;
    if (bw / bh > aspect) {
      vh = bw / aspect;
    } else {
      vw = bh * aspect;
    }
    this.viewBox = {
      x: bx - (vw - bw) / 2,
      y: by - (vh - bh) / 2,
      w: vw,
      h: vh,
    };
    this._applyViewBox();
  }

  fitPiece(pieceId) {
    const rec = this.layoutById.get(pieceId);
    if (!rec) return this.fitAll();
    this._fitPoints(rec.worldPoints, 10);
  }

  _fitPoints(pts, pad = 10) {
    if (!pts.length) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of pts) {
      if (p[0] < minX) minX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] > maxY) maxY = p[1];
    }
    const bw = Math.max(18, maxX - minX + pad * 2);
    const bh = Math.max(18, maxY - minY + pad * 2);
    const aspect = this._svgAspect();
    let vw = bw;
    let vh = bh;
    if (bw / bh > aspect) vh = bw / aspect;
    else vw = bh * aspect;
    this.viewBox = {
      x: (minX + maxX) / 2 - vw / 2,
      y: (minY + maxY) / 2 - vh / 2,
      w: vw,
      h: vh,
    };
    this._applyViewBox();
  }

  _applyViewBox() {
    const { x, y, w, h } = this.viewBox;
    this.svg.setAttribute("viewBox", `${x.toFixed(3)} ${y.toFixed(3)} ${w.toFixed(3)} ${h.toFixed(3)}`);
    this._updateScaleDependentSizes();
  }

  _cmPerPx() {
    const r = this.svg.getBoundingClientRect();
    if (r.width < 10) return 0.25;
    return this.viewBox.w / r.width;
  }

  _clientToWorld(clientX, clientY) {
    const r = this.svg.getBoundingClientRect();
    const fx = (clientX - r.left) / Math.max(1, r.width);
    const fy = (clientY - r.top) / Math.max(1, r.height);
    return [this.viewBox.x + fx * this.viewBox.w, this.viewBox.y + fy * this.viewBox.h];
  }

  _worldToClient(wx, wy) {
    const r = this.svg.getBoundingClientRect();
    const x = r.left + ((wx - this.viewBox.x) / this.viewBox.w) * r.width;
    const y = r.top + ((wy - this.viewBox.y) / this.viewBox.h) * r.height;
    return [x, y];
  }

  _findSnap(wx, wy, radiusPx = 10) {
    const radiusCm = radiusPx * this._cmPerPx();
    let best = null;

    // 1. Prefer snapping to corner vertices (flag === 0)
    for (const rec of this.layout) {
      for (let i = 0; i < rec.piece.points_cm.length; i++) {
        if (rec.piece.points_cm[i][2] !== 0) continue;
        const wp = rec.worldPoints[i];
        const d = Math.hypot(wx - wp[0], wy - wp[1]);
        if (d <= radiusCm * 1.15 && (!best || d < best.dist)) {
          best = {
            kind: "vertex",
            pieceId: rec.piece.id,
            pieceLabel: rec.piece.label,
            wx: wp[0],
            wy: wp[1],
            local: [rec.piece.points_cm[i][0], rec.piece.points_cm[i][1]],
            dist: d,
            segIdx: null,
            nx: 0,
            ny: -1,
            alongCm: 0,
          };
        }
      }
    }
    if (best) return best;

    // 2. Snap to nearest edge segment point
    for (const rec of this.layout) {
      for (const seg of rec.piece.segments || []) {
        const wpts = rec.segWorldMap.get(seg.index) || [];
        let acc = 0;
        for (let i = 1; i < wpts.length; i++) {
          const a = wpts[i - 1];
          const b = wpts[i];
          const segLen = dist2d(a, b);
          const hit = pointToSegDist(wx, wy, a[0], a[1], b[0], b[1]);
          if (hit.dist <= radiusCm && (!best || hit.dist < best.dist)) {
            const dx = b[0] - a[0];
            const dy = b[1] - a[1];
            const ll = Math.hypot(dx, dy) || 1;
            best = {
              kind: "edge",
              pieceId: rec.piece.id,
              pieceLabel: rec.piece.label,
              segIdx: seg.index,
              segLengthCm: seg.length_cm,
              wx: hit.x,
              wy: hit.y,
              local: rec.toLocal(hit.x, hit.y),
              dist: hit.dist,
              nx: -dy / ll,
              ny: dx / ll,
              alongCm: acc + segLen * hit.t,
            };
          }
          acc += segLen;
        }
      }
    }
    return best;
  }

  _pieceAtWorld(wx, wy) {
    // Check bounding box + point-in-polygon
    for (const rec of this.layout) {
      if (wx < rec.ox - 4 || wx > rec.ox + rec.w + 4 || wy < rec.oy - 4 || wy > rec.oy + rec.h + 4) {
        continue;
      }
      let inside = false;
      const pts = rec.worldPoints;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const xi = pts[i][0], yi = pts[i][1];
        const xj = pts[j][0], yj = pts[j][1];
        const intersect = ((yi > wy) !== (yj > wy)) && (wx < ((xj - xi) * (wy - yi)) / ((yj - yi) || 1e-9) + xi);
        if (intersect) inside = !inside;
      }
      if (inside) return rec;
    }
    // Nearest piece fallback within 8 cm
    let nearest = null;
    let bestD = 8;
    for (const rec of this.layout) {
      const cx = rec.ox + rec.w / 2;
      const cy = rec.oy + rec.h / 2;
      const d = Math.hypot(wx - cx, wy - cy) - Math.max(rec.w, rec.h) * 0.5;
      if (d < bestD) {
        bestD = d;
        nearest = rec;
      }
    }
    return nearest || this.layout[0] || null;
  }

  _seamForEdge(pieceId, segIdx) {
    return (this.pattern?.seams || []).find(
      (s) => (s.piece_a === pieceId && s.line_a === segIdx) || (s.piece_b === pieceId && s.line_b === segIdx),
    ) || null;
  }

  _itemAnchorWorld(item) {
    const rec = this.layoutById.get(item.piece_id);
    if (!rec) return null;
    const p = item.payload || {};
    if (Array.isArray(p.point_cm)) return rec.toWorld(p.point_cm);
    if (Array.isArray(p.p1_cm) && Array.isArray(p.p2_cm)) {
      const a = rec.toWorld(p.p1_cm);
      const b = rec.toWorld(p.p2_cm);
      return [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5];
    }
    if (Array.isArray(p.points_cm) && p.points_cm.length) {
      const wpts = p.points_cm.map((pt) => rec.toWorld(pt));
      return polylineMidpoint(wpts);
    }
    return [rec.ox + rec.w * 0.5, rec.oy + rec.h * 0.5];
  }

  render() {
    this.renderBg();
    this.renderAllowance();
    this.renderPieces();
    this.renderGhost();
    this.renderSeams();
    this.renderOverlays();
    this.renderDraft();
    this.renderPins();
    this._updateScaleDependentSizes();
  }

  renderGhost() {
    this.gGhost.innerHTML = "";
    if (!this.isHero || this.compareOriginal || !this.ghostSeamId) return;
    const seam = (this.pattern?.seams || []).find((s) => s.id === this.ghostSeamId);
    if (!seam || seam.piece_a === seam.piece_b) return;
    const la = this.layoutById.get(seam.piece_a);
    const lb = this.layoutById.get(seam.piece_b);
    const rawA = la?.segWorldMap.get(seam.line_a);
    const rawB = lb?.segWorldMap.get(seam.line_b);
    if (!la || !lb || !rawA || !rawB) return;

    const ptsA = sliceSegmentRatio(rawA, seam.start_a, seam.end_a);
    const ptsB = sliceSegmentRatio(rawB, seam.start_b, seam.end_b);
    const xform = computeGhostTransform(ptsA, ptsB, la.worldPoints, lb.worldPoints);
    const ghostPoly = lb.worldPoints.map(xform);
    const ghostEdge = ptsB.map(xform);

    const dPoly = ghostPoly.map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(" ") + " Z";
    const dEdge = ghostEdge.map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(" ");

    this.gGhost.appendChild(svgEl("path", {
      d: dPoly,
      fill: "rgba(37, 99, 235, 0.09)",
      stroke: ACCENT,
      "stroke-width": 1.6,
      "stroke-dasharray": "5 3",
      "stroke-linejoin": "round",
      "vector-effect": "non-scaling-stroke",
      "pointer-events": "none",
    }));
    this.gGhost.appendChild(svgEl("path", {
      d: dEdge,
      fill: "none",
      stroke: ACCENT,
      "stroke-width": 2.8,
      "stroke-linecap": "round",
      "vector-effect": "non-scaling-stroke",
      "pointer-events": "none",
    }));
    const midB = polylineMidpoint(ghostEdge);
    const s = this._cmPerPx();
    this._drawCanvasPill(this.gGhost, midB[0], midB[1] - 14 * s, `试贴 · ${seam.piece_b_label}`, ACCENT);
  }

  renderBg() {
    this.gBg.innerHTML = "";
    // Subtle studio dot grid only in hero mode
    if (!this.isHero) return;
    const step = 10; // 10 cm grid
    const x0 = Math.floor((this.worldBounds.x - 40) / step) * step;
    const x1 = Math.ceil((this.worldBounds.x + this.worldBounds.w + 40) / step) * step;
    const y0 = Math.floor((this.worldBounds.y - 40) / step) * step;
    const y1 = Math.ceil((this.worldBounds.y + this.worldBounds.h + 40) / step) * step;
    const pathParts = [];
    for (let x = x0; x <= x1; x += step) {
      pathParts.push(`M${x},${y0} L${x},${y1}`);
    }
    for (let y = y0; y <= y1; y += step) {
      pathParts.push(`M${x0},${y} L${x1},${y}`);
    }
    this.gBg.appendChild(svgEl("path", {
      d: pathParts.join(" "),
      fill: "none",
      stroke: "rgba(23, 22, 20, 0.045)",
      "stroke-width": 0.16,
    }));
  }

  renderAllowance() {
    this.gAllowance.innerHTML = "";
    if (!this.showAllowance || this.compareOriginal) return;
    for (const rec of this.layout) {
      if (!rec.allowanceWorld.length) continue;
      const d = rec.allowanceWorld.map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(" ") + " Z";
      this.gAllowance.appendChild(svgEl("path", {
        d,
        fill: "none",
        stroke: "rgba(29, 53, 87, 0.36)",
        "stroke-width": 0.28,
        "stroke-dasharray": "1.2 1.0",
        "vector-effect": "non-scaling-stroke",
      }));
    }
  }

  renderPieces() {
    this.gPieces.innerHTML = "";
    for (const rec of this.layout) {
      const isSel = !this.compareOriginal && rec.piece.id === this.selectedPieceId;
      const isHov = !this.compareOriginal && rec.piece.id === this.hoveredPieceId;
      const grp = svgEl("g", {
        class: "p2d-piece",
        "data-piece-id": rec.piece.id,
      });

      const d = rec.worldPoints.map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(" ") + " Z";
      grp.appendChild(svgEl("path", {
        d,
        fill: isSel
          ? "rgba(37, 99, 235, 0.08)"
          : isHov
            ? "rgba(29, 53, 87, 0.065)"
            : "rgba(255, 255, 255, 0.72)",
        stroke: isSel ? "#171614" : INK,
        "stroke-width": isSel ? 2.1 : 1.35,
        "stroke-linejoin": "round",
        "vector-effect": "non-scaling-stroke",
      }));

      // Grainline
      if (rec.grainWorld.length === 2 && this.isHero) {
        const [ga, gb] = rec.grainWorld;
        grp.appendChild(svgEl("line", {
          x1: ga[0].toFixed(2),
          y1: ga[1].toFixed(2),
          x2: gb[0].toFixed(2),
          y2: gb[1].toFixed(2),
          stroke: "rgba(29, 53, 87, 0.22)",
          "stroke-width": 0.9,
          "stroke-dasharray": "3 3",
          "vector-effect": "non-scaling-stroke",
        }));
      }

      // Interactive invisible hit-targets per edge segment (only in hero mode)
      if (this.isHero) {
        for (const seg of rec.piece.segments || []) {
          const wpts = rec.segWorldMap.get(seg.index);
          if (!wpts || wpts.length < 2) continue;
          const sd = wpts.map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(" ");
          grp.appendChild(svgEl("path", {
            d: sd,
            fill: "none",
            stroke: "transparent",
            "stroke-width": 10,
            "vector-effect": "non-scaling-stroke",
            class: "p2d-seg-hit",
            "data-piece-id": rec.piece.id,
            "data-seg-idx": seg.index,
            "data-seg-len": seg.length_cm.toFixed(1),
          }));
        }
      }

      // Clean piece label + dimensions (hero shows W×H subtle caption)
      const s = this._cmPerPx();
      const labelSize = Math.max(2.0, Math.min(4.4, 13 * s));
      const dimSize = Math.max(1.4, Math.min(2.8, 9.5 * s));
      const cx = rec.ox + rec.w * 0.5;
      const cy = rec.oy + rec.h * 0.5;
      grp.appendChild(svgEl("text", {
        x: cx.toFixed(2),
        y: cy.toFixed(2),
        "text-anchor": "middle",
        "dominant-baseline": "central",
        "font-size": labelSize.toFixed(2),
        class: "p2d-piece-label",
        fill: isSel ? "#171614" : INK,
      }, rec.piece.label));

      if (this.isHero) {
        grp.appendChild(svgEl("text", {
          x: cx.toFixed(2),
          y: (cy + labelSize * 1.25).toFixed(2),
          "text-anchor": "middle",
          "dominant-baseline": "central",
          "font-size": dimSize.toFixed(2),
          class: "p2d-piece-dim",
        }, `${rec.piece.bbox_cm.width.toFixed(1)} × ${rec.piece.bbox_cm.height.toFixed(1)} cm`));
      }

      this.gPieces.appendChild(grp);
    }
  }

  renderSeams() {
    this.gSeams.innerHTML = "";
    if (!this.isHero || this.compareOriginal || !this.pattern?.seams?.length) return;

    const activeSeam = this.hoveredSeg?.seam
      || (this.activeSeamId ? this.pattern.seams.find((s) => s.id === this.activeSeamId) : null);

    const seamsToDraw = this.showSeams
      ? this.pattern.seams
      : (activeSeam ? [activeSeam] : []);

    const s = this._cmPerPx();
    const dotR = 2.4 * s;

    for (let idx = 0; idx < seamsToDraw.length; idx++) {
      const seam = seamsToDraw[idx];
      const isFocused = activeSeam && activeSeam.id === seam.id;
      const la = this.layoutById.get(seam.piece_a);
      const lb = this.layoutById.get(seam.piece_b);
      if (!la || !lb) continue;

      const rawA = la.segWorldMap.get(seam.line_a);
      const rawB = lb.segWorldMap.get(seam.line_b);
      if (!rawA || !rawB) continue;
      const ptsA = sliceSegmentRatio(rawA, seam.start_a, seam.end_a);
      const ptsB = sliceSegmentRatio(rawB, seam.start_b, seam.end_b);

      const baseColor = seam.review_required ? SEAM_WARN : "#475569";
      const focusColor = seam.review_required ? SEAM_WARN : ACCENT;
      const edgeColor = isFocused ? focusColor : (seam.review_required ? SEAM_WARN : (seam.color || "#64748b"));
      const edgeOpacity = activeSeam ? (isFocused ? 0.94 : 0.14) : (seam.review_required ? 0.62 : 0.34);
      const edgeWidth = isFocused ? 2.8 : (seam.review_required ? 1.85 : 1.25);

      const dA = ptsA.map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(" ");
      const dB = ptsB.map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(" ");

      this.gSeams.appendChild(svgEl("path", {
        d: dA,
        fill: "none",
        stroke: edgeColor,
        "stroke-width": edgeWidth,
        "stroke-linecap": "round",
        opacity: edgeOpacity,
        "vector-effect": "non-scaling-stroke",
        "pointer-events": "none",
      }));
      this.gSeams.appendChild(svgEl("path", {
        d: dB,
        fill: "none",
        stroke: edgeColor,
        "stroke-width": edgeWidth,
        "stroke-linecap": "round",
        opacity: edgeOpacity,
        "vector-effect": "non-scaling-stroke",
        "pointer-events": "none",
      }));

      // Whisper-quiet subtle seam-connection arc between paired edges (blooms crisply on hover/focus)
      if (seam.piece_a !== seam.piece_b) {
        const mA = polylineMidpoint(ptsA);
        const mB = polylineMidpoint(ptsB);
        const span = dist2d(mA, mB);
        const archDir = (idx % 2 === 0 ? -1 : 1);
        const lift = Math.min(14, Math.max(4, span * 0.16)) * archDir;
        const mx = (mA[0] + mB[0]) * 0.5;
        const my = (mA[1] + mB[1]) * 0.5 + lift;

        const arcColor = isFocused ? focusColor : baseColor;
        const arcOpacity = activeSeam
          ? (isFocused ? 0.88 : 0.06)
          : (seam.review_required ? 0.34 : 0.17);
        const arcWidth = isFocused ? 1.65 : 0.85;

        this.gSeams.appendChild(svgEl("path", {
          d: `M${mA[0].toFixed(2)},${mA[1].toFixed(2)} Q${mx.toFixed(2)},${my.toFixed(2)} ${mB[0].toFixed(2)},${mB[1].toFixed(2)}`,
          fill: "none",
          stroke: arcColor,
          "stroke-width": arcWidth,
          "stroke-dasharray": isFocused ? "4 3" : "2 4.5",
          "stroke-linecap": "round",
          opacity: arcOpacity,
          "vector-effect": "non-scaling-stroke",
          "pointer-events": "none",
        }));

        const dotOpacity = activeSeam ? (isFocused ? 0.92 : 0.08) : (seam.review_required ? 0.42 : 0.24);
        const r = isFocused ? dotR * 1.25 : dotR;
        this.gSeams.appendChild(svgEl("circle", {
          cx: mA[0].toFixed(2), cy: mA[1].toFixed(2), r,
          fill: arcColor, opacity: dotOpacity, "pointer-events": "none",
        }));
        this.gSeams.appendChild(svgEl("circle", {
          cx: mB[0].toFixed(2), cy: mB[1].toFixed(2), r,
          fill: arcColor, opacity: dotOpacity, "pointer-events": "none",
        }));
      }
    }

    // Highlight hovered edge even if it has no seam partner
    if (this.hoveredSeg && !this.hoveredSeg.seam) {
      const rec = this.layoutById.get(this.hoveredSeg.pieceId);
      const pts = rec?.segWorldMap.get(this.hoveredSeg.segIdx);
      if (pts && pts.length >= 2) {
        const d = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(" ");
        this.gSeams.appendChild(svgEl("path", {
          d,
          fill: "none",
          stroke: ACCENT,
          "stroke-width": 2.6,
          "stroke-linecap": "round",
          "vector-effect": "non-scaling-stroke",
          "pointer-events": "none",
        }));
      }
    }
  }

  _visibleItems() {
    return (this.annotations.items || []).filter((item) => {
      if (item.undone || item.visible === false) return false;
      if (this.activeFilter === "open" && item.resolved) return false;
      if (this.activeFilter === "resolved" && !item.resolved) return false;
      if (this.activeTagFilter && item.tag !== this.activeTagFilter) return false;
      return true;
    });
  }

  renderOverlays() {
    this.gOverlays.innerHTML = "";
    if (this.compareOriginal) return;

    const items = this._visibleItems();
    const s = this._cmPerPx();

    for (const item of items) {
      const rec = this.layoutById.get(item.piece_id);
      if (!rec) continue;
      const p = item.payload || {};

      if (item.kind === "redline" && Array.isArray(p.points_cm) && p.points_cm.length >= 2) {
        const wpts = p.points_cm.map((pt) => rec.toWorld(pt));
        const d = wpts.map((pt, i) => `${i === 0 ? "M" : "L"}${pt[0].toFixed(2)},${pt[1].toFixed(2)}`).join(" ");
        this.gOverlays.appendChild(svgEl("path", {
          d,
          fill: "none",
          stroke: VERMILION,
          "stroke-width": 2.4,
          "stroke-dasharray": "6 3",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          "vector-effect": "non-scaling-stroke",
        }));
        if (this.isHero) {
          const mid = polylineMidpoint(wpts);
          const lenText = p.length_cm ? `${Number(p.length_cm).toFixed(1)} cm` : (item.text || "红线");
          this._drawCanvasPill(this.gOverlays, mid[0], mid[1] - 12 * s, `#${item.seq} ${lenText}`, VERMILION);
        }
      } else if (item.kind === "measure" && Array.isArray(p.p1_cm) && Array.isArray(p.p2_cm)) {
        const a = rec.toWorld(p.p1_cm);
        const b = rec.toWorld(p.p2_cm);
        const isArc = p.mode === "seam" && Array.isArray(p.points_cm) && p.points_cm.length >= 2;
        if (isArc) {
          const wpts = p.points_cm.map((pt) => rec.toWorld(pt));
          const d = wpts.map((pt, i) => `${i === 0 ? "M" : "L"}${pt[0].toFixed(2)},${pt[1].toFixed(2)}`).join(" ");
          this.gOverlays.appendChild(svgEl("path", {
            d,
            fill: "none",
            stroke: VERMILION,
            "stroke-width": 2.6,
            "vector-effect": "non-scaling-stroke",
          }));
          if (this.isHero) {
            const mid = polylineMidpoint(wpts);
            this._drawCanvasPill(this.gOverlays, mid[0], mid[1] - 12 * s, `沿缝 ${Number(p.dist_cm).toFixed(1)} cm`, VERMILION);
          }
        } else {
          this.gOverlays.appendChild(svgEl("line", {
            x1: a[0].toFixed(2),
            y1: a[1].toFixed(2),
            x2: b[0].toFixed(2),
            y2: b[1].toFixed(2),
            stroke: VERMILION,
            "stroke-width": 1.8,
            "vector-effect": "non-scaling-stroke",
          }));
          const r = 3.5 * s;
          this.gOverlays.appendChild(svgEl("circle", { cx: a[0], cy: a[1], r, fill: VERMILION }));
          this.gOverlays.appendChild(svgEl("circle", { cx: b[0], cy: b[1], r, fill: VERMILION }));
          if (this.isHero) {
            const mx = (a[0] + b[0]) * 0.5;
            const my = (a[1] + b[1]) * 0.5;
            this._drawCanvasPill(this.gOverlays, mx, my - 12 * s, `${Number(p.dist_cm).toFixed(1)} cm`, VERMILION);
          }
        }
      } else if (item.kind === "notch" && Array.isArray(p.point_cm)) {
        const pt = rec.toWorld(p.point_cm);
        const nx = Number(p.nx ?? 0);
        const ny = Number(p.ny ?? -1);
        const tick = 10 * s;
        this.gOverlays.appendChild(svgEl("line", {
          x1: (pt[0] - nx * tick).toFixed(2),
          y1: (pt[1] - ny * tick).toFixed(2),
          x2: (pt[0] + nx * tick).toFixed(2),
          y2: (pt[1] + ny * tick).toFixed(2),
          stroke: VERMILION,
          "stroke-width": 2.4,
          "stroke-linecap": "round",
          "vector-effect": "non-scaling-stroke",
        }));
        this.gOverlays.appendChild(svgEl("circle", {
          cx: pt[0],
          cy: pt[1],
          r: 3 * s,
          fill: "#fff",
          stroke: VERMILION,
          "stroke-width": 1.8,
          "vector-effect": "non-scaling-stroke",
        }));
        if (this.isHero) {
          const lbl = p.along_cm !== undefined ? `刀口 ${Number(p.along_cm).toFixed(1)} cm` : "刀口";
          this._drawCanvasPill(this.gOverlays, pt[0] + nx * 20 * s, pt[1] + ny * 20 * s, lbl, VERMILION);
        }
      }
    }
  }

  _drawCanvasPill(parent, wx, wy, text, color) {
    const s = this._cmPerPx();
    const fontSize = 11 * s;
    const padX = 7 * s;
    const h = 20 * s;
    const approxW = Math.max(36 * s, text.length * 7.2 * s + padX * 2);
    const g = svgEl("g", { class: "p2d-label-pill", "pointer-events": "none" });
    g.appendChild(svgEl("rect", {
      x: wx - approxW / 2,
      y: wy - h / 2,
      width: approxW,
      height: h,
      rx: h / 2,
      fill: "rgba(255, 255, 255, 0.92)",
      stroke: color,
      "stroke-width": 1.1,
      "vector-effect": "non-scaling-stroke",
    }));
    g.appendChild(svgEl("text", {
      x: wx,
      y: wy,
      "text-anchor": "middle",
      "dominant-baseline": "central",
      "font-size": fontSize,
      "font-weight": 600,
      fill: color,
      "font-family": "-apple-system, BlinkMacSystemFont, sans-serif",
    }, text));
    parent.appendChild(g);
  }

  renderPins() {
    this.gPins.innerHTML = "";
    if (this.compareOriginal) return;
    const items = this._visibleItems().filter((x) => x.kind === "comment");
    const s = this._cmPerPx();
    const radius = (this.isHero ? 12 : 8.5) * s;

    for (const item of items) {
      const wp = this._itemAnchorWorld(item);
      if (!wp) continue;
      const isSelected = item.id === this.activePinId;
      const fill = item.resolved ? "#4B5563" : VERMILION;
      const g = svgEl("g", {
        class: "p2d-pin",
        "data-item-id": item.id,
        style: "cursor:pointer;",
      });
      if (isSelected) {
        g.appendChild(svgEl("circle", {
          cx: wp[0],
          cy: wp[1],
          r: radius * 1.48,
          fill: "rgba(189, 60, 47, 0.18)",
        }));
      }
      g.appendChild(svgEl("circle", {
        cx: wp[0],
        cy: wp[1],
        r: radius,
        fill,
        stroke: "#ffffff",
        "stroke-width": 2,
        "vector-effect": "non-scaling-stroke",
      }));
      g.appendChild(svgEl("text", {
        x: wp[0],
        y: wp[1],
        "text-anchor": "middle",
        "dominant-baseline": "central",
        "font-size": (this.isHero ? 11 : 8.5) * s,
        "font-weight": 700,
        fill: "#ffffff",
        "pointer-events": "none",
        "font-family": "-apple-system, BlinkMacSystemFont, sans-serif",
      }, String(item.seq)));
      this.gPins.appendChild(g);
    }
  }

  renderDraft() {
    this.gDraft.innerHTML = "";
    if (!this.isHero || this.compareOriginal) return;
    const s = this._cmPerPx();

    // Hover snap ring (for measure / notch / comment)
    if (this.hoverSnap && ["measure", "notch", "comment"].includes(this.tool)) {
      const sn = this.hoverSnap;
      this.gDraft.appendChild(svgEl("circle", {
        cx: sn.wx,
        cy: sn.wy,
        r: 5.5 * s,
        fill: "rgba(189, 60, 47, 0.16)",
        stroke: VERMILION,
        "stroke-width": 1.6,
        "vector-effect": "non-scaling-stroke",
        "pointer-events": "none",
      }));
      if (this.tool === "notch") {
        const tick = 10 * s;
        this.gDraft.appendChild(svgEl("line", {
          x1: sn.wx - sn.nx * tick,
          y1: sn.wy - sn.ny * tick,
          x2: sn.wx + sn.nx * tick,
          y2: sn.wy + sn.ny * tick,
          stroke: VERMILION,
          "stroke-width": 2.2,
          "vector-effect": "non-scaling-stroke",
          "pointer-events": "none",
        }));
      }
    }

    // Live precision offset redline preview (ET 偏移建议线)
    if (this.draftOffset && this.draftOffset.pointsWorld?.length >= 2) {
      const d = this.draftOffset.pointsWorld
        .map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(2)},${p[1].toFixed(2)}`)
        .join(" ");
      this.gDraft.appendChild(svgEl("path", {
        d,
        fill: "none",
        stroke: VERMILION,
        "stroke-width": 2.6,
        "stroke-dasharray": "6 3",
        "stroke-linecap": "round",
        "vector-effect": "non-scaling-stroke",
        "pointer-events": "none",
      }));
      const mid = polylineMidpoint(this.draftOffset.pointsWorld);
      const sign = this.draftOffset.offsetCm > 0 ? "+" : "";
      this._drawCanvasPill(
        this.gDraft,
        mid[0],
        mid[1] - 14 * s,
        `偏移 ${sign}${this.draftOffset.offsetCm.toFixed(1)} cm · 弧长 ${this.draftOffset.newLen.toFixed(1)} cm`,
        VERMILION,
      );
    }

    // Active redline stroke (supports both freehand drag AND ET click-by-click polyline)
    if (this.draftRedline && this.draftRedline.pointsWorld.length >= 1) {
      const previewWorld = this.draftRedline.cursorWorld
        ? [...this.draftRedline.pointsWorld, this.draftRedline.cursorWorld]
        : this.draftRedline.pointsWorld;
      if (previewWorld.length >= 2) {
        const d = previewWorld
          .map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(2)},${p[1].toFixed(2)}`)
          .join(" ");
        this.gDraft.appendChild(svgEl("path", {
          d,
          fill: "none",
          stroke: VERMILION,
          "stroke-width": 2.4,
          "stroke-dasharray": "6 3",
          "vector-effect": "non-scaling-stroke",
          "pointer-events": "none",
        }));
      }
      for (const pt of this.draftRedline.pointsWorld) {
        this.gDraft.appendChild(svgEl("circle", {
          cx: pt[0], cy: pt[1], r: 3.2 * s,
          fill: "#fff", stroke: VERMILION, "stroke-width": 1.6,
          "vector-effect": "non-scaling-stroke", "pointer-events": "none",
        }));
      }
      const previewLocal = this.draftRedline.cursorLocal
        ? [...this.draftRedline.pointsLocal, this.draftRedline.cursorLocal]
        : this.draftRedline.pointsLocal;
      const len = polylineLength(previewLocal);
      const last = previewWorld[previewWorld.length - 1];
      if (len >= 0.1) {
        this._drawCanvasPill(this.gDraft, last[0], last[1] - 14 * s, `${len.toFixed(1)} cm · 右键收笔`, VERMILION);
      }
    }

    // Active two-point measurement preview
    if (this.draftMeasure && this.draftMeasure.p1World && this.draftMeasure.p2World) {
      const a = this.draftMeasure.p1World;
      const b = this.draftMeasure.p2World;
      const dist = dist2d(this.draftMeasure.p1Local, this.draftMeasure.p2Local);
      this.gDraft.appendChild(svgEl("line", {
        x1: a[0], y1: a[1], x2: b[0], y2: b[1],
        stroke: VERMILION,
        "stroke-width": 1.8,
        "stroke-dasharray": "4 3",
        "vector-effect": "non-scaling-stroke",
        "pointer-events": "none",
      }));
      this._drawCanvasPill(this.gDraft, (a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5 - 12 * s, `${dist.toFixed(1)} cm`, VERMILION);
    }

    // Alt quick-measure in select mode
    if (this.altKeyDown && this.altAnchor && this.hoverSnap) {
      const a = this.altAnchor;
      const b = this.hoverSnap;
      const d = dist2d([a.wx, a.wy], [b.wx, b.wy]);
      this.gDraft.appendChild(svgEl("line", {
        x1: a.wx, y1: a.wy, x2: b.wx, y2: b.wy,
        stroke: ACCENT,
        "stroke-width": 1.5,
        "stroke-dasharray": "3 3",
        "vector-effect": "non-scaling-stroke",
        "pointer-events": "none",
      }));
      this._drawCanvasPill(this.gDraft, (a.wx + b.wx) * 0.5, (a.wy + b.wy) * 0.5 - 12 * s, `${d.toFixed(1)} cm`, ACCENT);
    }
  }

  _updateScaleDependentSizes() {
    const s = this._cmPerPx();
    const labelSize = Math.max(2.2, Math.min(5.2, 13 * s));
    const dimSize = Math.max(1.5, Math.min(3.4, 9.5 * s));
    for (const el of this.gPieces.querySelectorAll(".p2d-piece-label")) {
      el.setAttribute("font-size", labelSize.toFixed(2));
    }
    for (const el of this.gPieces.querySelectorAll(".p2d-piece-dim")) {
      el.setAttribute("font-size", dimSize.toFixed(2));
    }
    this.renderOverlays();
    this.renderPins();
  }

  _bindEvents() {
    // Wheel zoom around cursor
    this.svg.addEventListener("wheel", (ev) => {
      if (!this.isHero) return;
      ev.preventDefault();
      const [wx, wy] = this._clientToWorld(ev.clientX, ev.clientY);
      const factor = ev.deltaY > 0 ? 1.12 : 0.89;
      const newW = Math.max(8, Math.min(this.worldBounds.w * 3.5, this.viewBox.w * factor));
      const newH = newW / this._svgAspect();
      const fx = (wx - this.viewBox.x) / this.viewBox.w;
      const fy = (wy - this.viewBox.y) / this.viewBox.h;
      this.viewBox = {
        x: wx - fx * newW,
        y: wy - fy * newH,
        w: newW,
        h: newH,
      };
      this._applyViewBox();
    }, { passive: false });

    this.svg.addEventListener("pointerdown", (ev) => {
      if (!this.isHero || ev.button === 2) return;
      const pinEl = ev.target.closest(".p2d-pin");
      if (pinEl) {
        ev.stopPropagation();
        const item = (this.annotations.items || []).find((x) => x.id === pinEl.dataset.itemId);
        if (item) {
          this.activePinId = item.id;
          this.renderPins();
          this._openThreadPopover(item);
        }
        return;
      }

      const [wx, wy] = this._clientToWorld(ev.clientX, ev.clientY);
      const wantsPan = ev.button === 1 || this.spaceDown;

      if (wantsPan) {
        this.panning = true;
        this.panStart = { clientX: ev.clientX, clientY: ev.clientY, vb: { ...this.viewBox } };
        this.svg.setPointerCapture(ev.pointerId);
        return;
      }

      if (this.tool === "select") {
        const pieceEl = ev.target.closest(".p2d-piece");
        if (pieceEl) {
          this.selectPiece(pieceEl.dataset.pieceId);
          this.altAnchor = this._findSnap(wx, wy, 14) || { wx, wy };
        } else {
          this.panning = true;
          this.panStart = { clientX: ev.clientX, clientY: ev.clientY, vb: { ...this.viewBox } };
          this.svg.setPointerCapture(ev.pointerId);
        }
        return;
      }

      if (this.compareOriginal) return;

      if (this.tool === "comment") {
        const sn = this._findSnap(wx, wy, 10);
        const rec = sn ? this.layoutById.get(sn.pieceId) : this._pieceAtWorld(wx, wy);
        if (!rec) return;
        const ptWorld = sn ? [sn.wx, sn.wy] : [wx, wy];
        const ptLocal = sn ? sn.local : rec.toLocal(wx, wy);
        this._openComposerPopover({
          pieceId: rec.piece.id,
          pieceLabel: rec.piece.label,
          wx: ptWorld[0],
          wy: ptWorld[1],
          local: ptLocal,
        });
        return;
      }

      if (this.tool === "notch") {
        const sn = this._findSnap(wx, wy, 16);
        if (!sn || sn.kind !== "edge") return;
        this.appendAnnotation({
          kind: "notch",
          piece_id: sn.pieceId,
          tag: "刀口",
          text: `距端 ${sn.alongCm.toFixed(1)} cm`,
          payload: {
            point_cm: [Number(sn.local[0].toFixed(2)), Number(sn.local[1].toFixed(2))],
            nx: Number(sn.nx.toFixed(3)),
            ny: Number(sn.ny.toFixed(3)),
            along_cm: Number(sn.alongCm.toFixed(1)),
            seg_idx: sn.segIdx,
          },
        });
        return;
      }

      if (this.tool === "measure") {
        if (this.measureMode === "seam") {
          const segHit = ev.target.closest(".p2d-seg-hit");
          if (!segHit) return;
          const rec = this.layoutById.get(segHit.dataset.pieceId);
          const seg = (rec?.piece.segments || []).find((s) => s.index === Number(segHit.dataset.segIdx));
          if (!rec || !seg || seg.points_cm.length < 2) return;
          // ET Ctrl+4 arbitrary two-edge compare when clicking two edges in sequence
          this.customCompareEdges.push({ pieceId: rec.piece.id, pieceLabel: rec.piece.label, seg });
          if (this.customCompareEdges.length > 2) this.customCompareEdges.shift();
          if (this.customCompareEdges.length === 2) {
            const [e1, e2] = this.customCompareEdges;
            const diff = Number((e1.seg.length_cm - e2.seg.length_cm).toFixed(2));
            this.onSeamWalkChange({
              mode: "custom",
              labelA: `${e1.pieceLabel} · 边 ${e1.seg.index + 1}`,
              lenA: e1.seg.length_cm,
              labelB: `${e2.pieceLabel} · 边 ${e2.seg.index + 1}`,
              lenB: e2.seg.length_cm,
              diff,
              warn: Math.abs(diff) >= 1.2,
              canGhost: false,
              ghostActive: false,
            });
          }
          this.appendAnnotation({
            kind: "measure",
            piece_id: rec.piece.id,
            tag: "缝位",
            text: `沿缝 ${seg.length_cm.toFixed(1)} cm`,
            payload: {
              mode: "seam",
              p1_cm: seg.points_cm[0],
              p2_cm: seg.points_cm[seg.points_cm.length - 1],
              points_cm: seg.points_cm,
              dist_cm: Number(seg.length_cm.toFixed(2)),
              seg_idx: seg.index,
            },
          });
          return;
        }
        const sn = this._findSnap(wx, wy, 12);
        const rec = sn ? this.layoutById.get(sn.pieceId) : this._pieceAtWorld(wx, wy);
        if (!rec) return;
        const pWorld = sn ? [sn.wx, sn.wy] : [wx, wy];
        const pLocal = sn ? sn.local : rec.toLocal(wx, wy);

        if (!this.draftMeasure) {
          this.draftMeasure = {
            pieceId: rec.piece.id,
            p1World: pWorld,
            p1Local: pLocal,
            p2World: pWorld,
            p2Local: pLocal,
          };
          this.renderDraft();
        } else {
          const baseRec = this.layoutById.get(this.draftMeasure.pieceId) || rec;
          const endLocal = baseRec.toLocal(pWorld[0], pWorld[1]);
          const dist = dist2d(this.draftMeasure.p1Local, endLocal);
          if (dist >= 0.2) {
            this.appendAnnotation({
              kind: "measure",
              piece_id: baseRec.piece.id,
              tag: "放量",
              text: `两点 ${dist.toFixed(1)} cm`,
              payload: {
                mode: "two",
                p1_cm: [Number(this.draftMeasure.p1Local[0].toFixed(2)), Number(this.draftMeasure.p1Local[1].toFixed(2))],
                p2_cm: [Number(endLocal[0].toFixed(2)), Number(endLocal[1].toFixed(2))],
                dist_cm: Number(dist.toFixed(2)),
              },
            });
          }
          this.draftMeasure = null;
          this.renderDraft();
        }
        return;
      }

      if (this.tool === "redline") {
        const sn = this._findSnap(wx, wy, 10);
        const rec = this.draftRedline
          ? (this.layoutById.get(this.draftRedline.pieceId) || this._pieceAtWorld(wx, wy))
          : (sn ? this.layoutById.get(sn.pieceId) : this._pieceAtWorld(wx, wy));
        if (!rec) return;
        const pw = sn ? [sn.wx, sn.wy] : [wx, wy];
        const pl = rec.toLocal(pw[0], pw[1]);
        const localPt = [Number(pl[0].toFixed(2)), Number(pl[1].toFixed(2))];
        if (!this.draftRedline) {
          this.draftRedline = {
            pieceId: rec.piece.id,
            mode: "poly", // switches to "freehand" if pointer drags smoothly
            dragging: true,
            downClient: [ev.clientX, ev.clientY],
            pointsWorld: [pw],
            pointsLocal: [localPt],
            cursorWorld: pw,
            cursorLocal: localPt,
          };
        } else {
          // ET Smart Pen click-by-click append point
          this.draftRedline.pointsWorld.push(pw);
          this.draftRedline.pointsLocal.push(localPt);
          this.draftRedline.cursorWorld = pw;
          this.draftRedline.cursorLocal = localPt;
          this.draftRedline.dragging = false;
        }
        this.renderDraft();
      }
    });

    // ET Right-click: finish Smart Pen polyline OR open instant Edge Action menu
    this.svg.addEventListener("contextmenu", (ev) => {
      if (!this.isHero) return;
      ev.preventDefault();
      if (this.draftRedline) {
        this._commitDraftRedline();
        return;
      }
      if (this.draftMeasure) {
        this.draftMeasure = null;
        this.renderDraft();
        return;
      }
      const [wx, wy] = this._clientToWorld(ev.clientX, ev.clientY);
      const sn = this._findSnap(wx, wy, 16);
      if (sn && sn.kind === "edge") {
        this._openEdgeMenu(sn);
      }
    });

    this.svg.addEventListener("pointermove", (ev) => {
      if (!this.isHero) return;
      const [wx, wy] = this._clientToWorld(ev.clientX, ev.clientY);

      if (this.panning && this.panStart) {
        const r = this.svg.getBoundingClientRect();
        const dx = ((ev.clientX - this.panStart.clientX) / Math.max(1, r.width)) * this.panStart.vb.w;
        const dy = ((ev.clientY - this.panStart.clientY) / Math.max(1, r.height)) * this.panStart.vb.h;
        this.viewBox.x = this.panStart.vb.x - dx;
        this.viewBox.y = this.panStart.vb.y - dy;
        this._applyViewBox();
        return;
      }

      if (this.draftRedline) {
        const rec = this.layoutById.get(this.draftRedline.pieceId);
        if (rec) {
          const sn = this._findSnap(wx, wy, 10);
          const pw = sn ? [sn.wx, sn.wy] : [wx, wy];
          const pl = rec.toLocal(pw[0], pw[1]);
          const localPt = [Number(pl[0].toFixed(2)), Number(pl[1].toFixed(2))];
          if (this.draftRedline.dragging) {
            const movedPx = Math.hypot(ev.clientX - this.draftRedline.downClient[0], ev.clientY - this.draftRedline.downClient[1]);
            if (movedPx > 12) this.draftRedline.mode = "freehand";
            if (this.draftRedline.mode === "freehand") {
              const last = this.draftRedline.pointsWorld[this.draftRedline.pointsWorld.length - 1];
              if (dist2d(last, pw) >= 0.45) {
                this.draftRedline.pointsWorld.push(pw);
                this.draftRedline.pointsLocal.push(localPt);
              }
            }
          }
          this.draftRedline.cursorWorld = pw;
          this.draftRedline.cursorLocal = localPt;
          this.renderDraft();
        }
        return;
      }

      if (this.draftMeasure) {
        const sn = this._findSnap(wx, wy, 12);
        const pWorld = sn ? [sn.wx, sn.wy] : [wx, wy];
        const rec = this.layoutById.get(this.draftMeasure.pieceId);
        this.draftMeasure.p2World = pWorld;
        this.draftMeasure.p2Local = rec ? rec.toLocal(pWorld[0], pWorld[1]) : [0, 0];
        this.renderDraft();
      }

      // Snap preview
      this.hoverSnap = this._findSnap(wx, wy, 12);
      if (this.tool !== "select" || this.altKeyDown) {
        this.renderDraft();
      }

      // Edge / piece hover inspection
      const segHit = ev.target.closest(".p2d-seg-hit");
      if (segHit) {
        const pieceId = segHit.dataset.pieceId;
        const segIdx = Number(segHit.dataset.segIdx);
        const segLen = Number(segHit.dataset.segLen);
        const seam = this._seamForEdge(pieceId, segIdx);
        const changed = !this.hoveredSeg || this.hoveredSeg.pieceId !== pieceId || this.hoveredSeg.segIdx !== segIdx;
        this.hoveredSeg = { pieceId, segIdx, segLen, seam };
        this.hoveredPieceId = pieceId;
        if (changed) {
          this.renderSeams();
        }
        this._showCursorBadge(ev.clientX, ev.clientY, pieceId, segLen, seam);
        this.onHoverInfo({ pieceId, segIdx, segLen, seam });
      } else {
        const pinEl = ev.target.closest(".p2d-pin");
        if (pinEl) {
          const item = (this.annotations.items || []).find((x) => x.id === pinEl.dataset.itemId);
          if (item) {
            this._showSimpleBadge(ev.clientX, ev.clientY, `#${item.seq} ${item.tag || "批注"} · ${item.text || item.piece_label}`);
          }
          return;
        }
        if (this.hoveredSeg) {
          this.hoveredSeg = null;
          this.renderSeams();
          this.onHoverInfo(null);
        }
        const pieceEl = ev.target.closest(".p2d-piece");
        const nextPid = pieceEl ? pieceEl.dataset.pieceId : null;
        if (nextPid !== this.hoveredPieceId) {
          this.hoveredPieceId = nextPid;
          this.renderPieces();
        }
        this.cursorBadge.classList.add("hidden");
      }
    });

    const endGesture = () => {
      if (this.panning) {
        this.panning = false;
        this.panStart = null;
      }
      if (this.draftRedline) {
        this.draftRedline.dragging = false;
        if (this.draftRedline.mode === "freehand") {
          this._commitDraftRedline();
        }
      }
    };

    this.svg.addEventListener("pointerup", endGesture);
    this.svg.addEventListener("pointercancel", endGesture);
    this.svg.addEventListener("dblclick", () => {
      if (!this.isHero) return;
      if (this.draftRedline) {
        this._commitDraftRedline();
        return;
      }
      if (this.tool === "select") this.fitAll();
    });

    // Keyboard shortcuts (ET CAD muscle memory + Figma spatial shortcuts)
    window.addEventListener("keydown", (ev) => {
      if (!this.isHero) return;
      const tag = (ev.target?.tagName || "").toLowerCase();
      const typing = tag === "input" || tag === "textarea" || ev.target?.isContentEditable;
      if (ev.key === "Alt") {
        this.altKeyDown = true;
        this.renderDraft();
        return;
      }
      if (ev.key === "Escape") {
        this.draftMeasure = null;
        this.draftRedline = null;
        this.draftOffset = null;
        this.closePopover();
        this.closeSeamWalk();
        this.renderDraft();
        return;
      }
      if (typing) return;

      // ET Smart Pen Enter to finish polyline, Backspace to pop point or undo
      if (ev.key === "Enter" && this.draftRedline) {
        ev.preventDefault();
        this._commitDraftRedline();
        return;
      }
      if (ev.key === "Backspace") {
        ev.preventDefault();
        if (this.draftRedline && this.draftRedline.pointsWorld.length > 1) {
          this.draftRedline.pointsWorld.pop();
          this.draftRedline.pointsLocal.pop();
          this.renderDraft();
        } else if (this.draftRedline) {
          this.draftRedline = null;
          this.renderDraft();
        } else {
          this.undo();
        }
        return;
      }

      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "z") {
        ev.preventDefault();
        if (ev.shiftKey) this.redo();
        else this.undo();
        return;
      }

      // ET CAD Ctrl+1..4 measure & seam-walk shortcuts
      if (ev.ctrlKey && !ev.metaKey && ["1", "2", "3", "4"].includes(ev.key)) {
        ev.preventDefault();
        if (ev.key === "1" || ev.key === "2") {
          this.setTool("measure");
          this.setMeasureMode("seam");
        } else if (ev.key === "3") {
          this.setTool("measure");
          this.setMeasureMode("two");
        } else if (ev.key === "4") {
          this._cycleSeamWalk();
        }
        return;
      }

      // ET Alt+S toggles seam allowance preview (+1.0 cm)
      if (ev.altKey && ev.key.toLowerCase() === "s") {
        ev.preventDefault();
        this.setShowAllowance(!this.showAllowance);
        return;
      }

      if (ev.code === "Space") {
        this.spaceDown = true;
        return;
      }

      // ET Smart Pen (~ / `)
      if (ev.key === "`" || ev.key === "~" || ev.code === "Backquote") {
        ev.preventDefault();
        this.setTool("redline");
        return;
      }

      const k = ev.key.toLowerCase();
      if (k === "v") this.setTool("select");
      else if (k === "c") this.setTool("comment");
      else if (k === "m") this.setTool("measure");
      else if (k === "r") this.setTool("redline");
      else if (k === "n") this.setTool("notch");
      else if (k === "z" && !ev.metaKey && !ev.ctrlKey) this.zoomBy(0.82);
      else if (k === "x") this.zoomBy(1.22);
      else if (k === "s") this.setCompareOriginal(!this.compareOriginal);
      else if (k === "0" || k === "f") this.fitAll();
    });

    window.addEventListener("keyup", (ev) => {
      if (ev.code === "Space") this.spaceDown = false;
      if (ev.key === "Alt") {
        this.altKeyDown = false;
        this.renderDraft();
      }
    });
  }

  _showCursorBadge(clientX, clientY, pieceId, segLen, seam) {
    const rec = this.layoutById.get(pieceId);
    const label = rec?.piece.label || "";
    let text = `${label} · 边长 ${segLen.toFixed(1)} cm`;
    if (seam) {
      const sign = seam.ease_cm > 0 ? "+" : "";
      text = `${seam.label} · ${seam.piece_a_label} ${seam.len_a_cm.toFixed(1)} / ${seam.piece_b_label} ${seam.len_b_cm.toFixed(1)} cm（差 ${sign}${seam.ease_cm.toFixed(1)}）`;
    }
    this._showSimpleBadge(clientX, clientY, text, Boolean(seam?.review_required));
  }

  _showSimpleBadge(clientX, clientY, text, warn = false) {
    const mr = this.mount.getBoundingClientRect();
    const x = Math.min(mr.width - 260, Math.max(12, clientX - mr.left + 14));
    const y = Math.min(mr.height - 46, Math.max(12, clientY - mr.top - 32));
    this.cursorBadge.textContent = text;
    this.cursorBadge.classList.toggle("warn", warn);
    this.cursorBadge.style.left = `${x}px`;
    this.cursorBadge.style.top = `${y}px`;
    this.cursorBadge.classList.remove("hidden");
  }

  zoomBy(factor) {
    const cx = this.viewBox.x + this.viewBox.w * 0.5;
    const cy = this.viewBox.y + this.viewBox.h * 0.5;
    const newW = Math.max(8, Math.min(this.worldBounds.w * 3.5, this.viewBox.w * factor));
    const newH = newW / this._svgAspect();
    this.viewBox = { x: cx - newW * 0.5, y: cy - newH * 0.5, w: newW, h: newH };
    this._applyViewBox();
  }

  _cycleSeamWalk() {
    this.stepSeamWalk(1);
  }

  _openOffsetPopover(rec, seg, sn) {
    this.closePopover();
    let offsetCm = 0.6;
    const rawWorld = rec.segWorldMap.get(seg.index) || [];

    const updatePreview = () => {
      const offWorld = offsetOpenCurve(rawWorld, rec.worldPoints, offsetCm);
      const offLocal = offWorld.map((p) => {
        const l = rec.toLocal(p[0], p[1]);
        return [Number(l[0].toFixed(2)), Number(l[1].toFixed(2))];
      });
      const newLen = polylineLength(offLocal);
      this.draftOffset = {
        pieceId: rec.piece.id,
        segIdx: seg.index,
        offsetCm,
        pointsWorld: offWorld,
        pointsLocal: offLocal,
        origLen: seg.length_cm,
        newLen,
      };
      this.renderDraft();
      const readEl = card.querySelector(".p2d-off-read");
      if (readEl) {
        const sign = offsetCm > 0 ? "+" : "";
        const dLen = newLen - seg.length_cm;
        const dSign = dLen >= 0 ? "+" : "";
        readEl.textContent = `偏移 ${sign}${offsetCm.toFixed(1)} cm · 新弧长 ${newLen.toFixed(1)} cm（${dSign}${dLen.toFixed(1)}）`;
      }
    };

    const card = document.createElement("div");
    card.className = "p2d-popover";
    const presets = [-1.0, -0.5, 0.5, 0.8, 1.0, 1.5];
    card.innerHTML = `
      <div class="p2d-pop-head">
        <strong>${escapeHtml(rec.piece.label)} · 偏移建议线</strong>
        <button type="button" class="p2d-pop-close" aria-label="关闭">×</button>
      </div>
      <div class="p2d-tag-row">
        ${presets.map((v) => `<button type="button" class="p2d-tag-chip ${v === offsetCm ? "active" : ""}" data-off="${v}">${v > 0 ? "+" : ""}${v.toFixed(1)}</button>`).join("")}
      </div>
      <div style="display:flex;align-items:center;gap:8px;">
        <input type="number" step="0.1" min="-5" max="5" value="${offsetCm.toFixed(1)}" class="p2d-reply-input p2d-off-num" />
        <span class="p2d-pop-hint">cm（正放出 / 负收进）</span>
      </div>
      <div class="p2d-pop-hint p2d-off-read"></div>
      <div class="p2d-pop-actions">
        <span class="p2d-pop-hint">只追加 · 原版锁定</span>
        <button type="button" class="p2d-pop-submit p2d-off-apply">追加红线</button>
      </div>
    `;
    this.popoverHost.appendChild(card);
    this._positionPopover(card, sn.wx, sn.wy);
    updatePreview();

    const numInput = card.querySelector(".p2d-off-num");
    const closeAll = () => {
      this.draftOffset = null;
      this.closePopover();
      this.renderDraft();
    };
    card.querySelector(".p2d-pop-close").addEventListener("click", closeAll);
    card.querySelectorAll("[data-off]").forEach((btn) => {
      btn.addEventListener("click", () => {
        offsetCm = Number(btn.dataset.off);
        numInput.value = offsetCm.toFixed(1);
        card.querySelectorAll("[data-off]").forEach((b) => b.classList.toggle("active", b === btn));
        updatePreview();
      });
    });
    numInput.addEventListener("input", () => {
      const v = Number(numInput.value);
      if (Number.isFinite(v) && Math.abs(v) >= 0.1 && Math.abs(v) <= 5) {
        offsetCm = v;
        updatePreview();
      }
    });
    const commit = async () => {
      if (!this.draftOffset || this.draftOffset.pointsLocal.length < 2) return;
      const d = this.draftOffset;
      this.draftOffset = null;
      this.closePopover();
      const sign = d.offsetCm > 0 ? "+" : "";
      await this.appendAnnotation({
        kind: "redline",
        piece_id: rec.piece.id,
        tag: d.offsetCm >= 0 ? "放量" : "收省",
        text: `${rec.piece.label}边线偏移 ${sign}${d.offsetCm.toFixed(1)} cm（弧长 ${d.newLen.toFixed(1)} cm）`,
        payload: {
          points_cm: d.pointsLocal,
          length_cm: Number(d.newLen.toFixed(2)),
          offset_cm: Number(d.offsetCm.toFixed(2)),
          orig_length_cm: Number(d.origLen.toFixed(2)),
          base_seg_idx: d.segIdx,
        },
      });
      this.renderDraft();
    };
    card.querySelector(".p2d-off-apply").addEventListener("click", commit);
    numInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") { ev.preventDefault(); commit(); }
    });
  }

  _openEdgeMenu(sn) {
    this.closePopover();
    const rec = this.layoutById.get(sn.pieceId);
    const seg = (rec?.piece.segments || []).find((s) => s.index === sn.segIdx);
    const seam = this._seamForEdge(sn.pieceId, sn.segIdx);
    if (!rec || !seg) return;

    const card = document.createElement("div");
    card.className = "p2d-popover p2d-edge-menu";
    const sign = seam && seam.ease_cm > 0 ? "+" : "";
    card.innerHTML = `
      <div class="p2d-pop-head">
        <strong>${escapeHtml(rec.piece.label)} · ${seg.length_cm.toFixed(1)} cm</strong>
        <button type="button" class="p2d-pop-close" aria-label="关闭">×</button>
      </div>
      <button type="button" class="p2d-edge-act" data-act="offset">偏移建议线<span>± cm 精准放缩</span></button>
      <button type="button" class="p2d-edge-act" data-act="measure">沿缝记长<span>${seg.length_cm.toFixed(1)} cm</span></button>
      ${seam ? `<button type="button" class="p2d-edge-act" data-act="seam">拼合检查<span>${escapeHtml(seam.label)} ${sign}${seam.ease_cm.toFixed(1)} cm</span></button>` : ""}
      ${seam && seam.piece_a !== seam.piece_b ? `<button type="button" class="p2d-edge-act" data-act="ghost">对位试贴<span>查接角圆顺</span></button>` : ""}
      <button type="button" class="p2d-edge-act" data-act="notch">此处加刀口<span>距端 ${sn.alongCm.toFixed(1)} cm</span></button>
      <button type="button" class="p2d-edge-act" data-act="comment">此处贴签批注<span>只追加</span></button>
    `;
    this.popoverHost.appendChild(card);
    this._positionPopover(card, sn.wx, sn.wy);

    card.querySelector(".p2d-pop-close").addEventListener("click", () => this.closePopover());
    card.querySelectorAll(".p2d-edge-act").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const act = btn.dataset.act;
        this.closePopover();
        if (act === "offset") {
          this._openOffsetPopover(rec, seg, sn);
        } else if (act === "measure") {
          await this.appendAnnotation({
            kind: "measure",
            piece_id: rec.piece.id,
            tag: "缝位",
            text: `沿缝 ${seg.length_cm.toFixed(1)} cm`,
            payload: {
              mode: "seam",
              p1_cm: seg.points_cm[0],
              p2_cm: seg.points_cm[seg.points_cm.length - 1],
              points_cm: seg.points_cm,
              dist_cm: Number(seg.length_cm.toFixed(2)),
              seg_idx: seg.index,
            },
          });
        } else if (act === "seam" && seam) {
          this.focusSeam(seam.id);
        } else if (act === "ghost" && seam) {
          this.focusSeam(seam.id, { fit: false });
          this.toggleGhostAlign(seam.id);
        } else if (act === "notch") {
          await this.appendAnnotation({
            kind: "notch",
            piece_id: sn.pieceId,
            tag: "刀口",
            text: `距端 ${sn.alongCm.toFixed(1)} cm`,
            payload: {
              point_cm: [Number(sn.local[0].toFixed(2)), Number(sn.local[1].toFixed(2))],
              nx: Number(sn.nx.toFixed(3)),
              ny: Number(sn.ny.toFixed(3)),
              along_cm: Number(sn.alongCm.toFixed(1)),
              seg_idx: sn.segIdx,
            },
          });
        } else if (act === "comment") {
          this._openComposerPopover({
            pieceId: rec.piece.id,
            pieceLabel: rec.piece.label,
            wx: sn.wx,
            wy: sn.wy,
            local: sn.local,
          });
        }
      });
    });
  }

  closePopover() {
    if (this.popoverHost) this.popoverHost.innerHTML = "";
  }

  _positionPopover(el, wx, wy) {
    const [cx, cy] = this._worldToClient(wx, wy);
    const mr = this.mount.getBoundingClientRect();
    const left = Math.min(mr.width - 296, Math.max(14, cx - mr.left + 16));
    const top = Math.min(mr.height - 230, Math.max(58, cy - mr.top - 24));
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  }

  _openComposerPopover({ pieceId, pieceLabel, wx, wy, local, defaultTag = TAGS[0], defaultText = "" }) {
    this.closePopover();
    let chosenTag = TAGS.includes(defaultTag) ? defaultTag : TAGS[0];
    const card = document.createElement("div");
    card.className = "p2d-popover";
    card.innerHTML = `
      <div class="p2d-pop-head">
        <strong>${escapeHtml(pieceLabel)} · 贴签留言</strong>
        <button type="button" class="p2d-pop-close" aria-label="关闭">×</button>
      </div>
      <div class="p2d-tag-row">
        ${TAGS.map((t) => `<button type="button" class="p2d-tag-chip ${t === chosenTag ? "active" : ""}" data-tag="${t}">${t}</button>`).join("")}
      </div>
      <textarea class="p2d-pop-input" rows="2" placeholder="例：侧缝放 0.6 cm，袖山加对位刀口…">${escapeHtml(defaultText)}</textarea>
      <div class="p2d-pop-actions">
        <span class="p2d-pop-hint">仅追加 · 原版锁定</span>
        <button type="button" class="p2d-pop-submit">提交</button>
      </div>
    `;
    this.popoverHost.appendChild(card);
    this._positionPopover(card, wx, wy);

    const input = card.querySelector(".p2d-pop-input");
    input.focus();

    card.querySelector(".p2d-pop-close").addEventListener("click", () => this.closePopover());
    card.querySelectorAll(".p2d-tag-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        chosenTag = btn.dataset.tag;
        card.querySelectorAll(".p2d-tag-chip").forEach((b) => b.classList.toggle("active", b === btn));
      });
    });

    const submit = async () => {
      const text = input.value.trim() || `${pieceLabel} ${chosenTag}建议`;
      card.querySelector(".p2d-pop-submit").disabled = true;
      await this.appendAnnotation({
        kind: "comment",
        piece_id: pieceId,
        tag: chosenTag,
        text,
        author: "打版师",
        payload: {
          point_cm: [Number(local[0].toFixed(2)), Number(local[1].toFixed(2))],
        },
      });
      this.closePopover();
    };

    card.querySelector(".p2d-pop-submit").addEventListener("click", submit);
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && !ev.shiftKey) {
        ev.preventDefault();
        submit();
      }
    });
  }

  _openThreadPopover(item) {
    this.closePopover();
    const wp = this._itemAnchorWorld(item);
    if (!wp) return;

    const card = document.createElement("div");
    card.className = "p2d-popover";
    const repliesHtml = (item.replies || []).map((r) => `
      <div class="p2d-reply">
        <div class="p2d-reply-meta"><span>${escapeHtml(r.author)}</span><span>${formatTimeShort(r.created_at)}</span></div>
        <div class="p2d-reply-body">${escapeHtml(r.text)}</div>
      </div>
    `).join("");

    card.innerHTML = `
      <div class="p2d-pop-head">
        <strong>#${item.seq} ${escapeHtml(item.piece_label)} · ${escapeHtml(item.tag || "批注")}</strong>
        <button type="button" class="p2d-pop-close" aria-label="关闭">×</button>
      </div>
      <div class="p2d-thread-main">${escapeHtml(item.text || "空间标记")}</div>
      <div class="p2d-thread-meta">${escapeHtml(item.author || "打版师")} · ${formatTimeShort(item.created_at)}</div>
      <div class="p2d-replies">${repliesHtml}</div>
      <div class="p2d-reply-bar">
        <input type="text" class="p2d-reply-input" placeholder="追加回复…" />
        <button type="button" class="p2d-pop-submit p2d-reply-send">回复</button>
      </div>
      <div class="p2d-pop-actions">
        <button type="button" class="p2d-pop-ghost p2d-btn-resolve">${item.resolved ? "重开" : "标记已处理"}</button>
        <button type="button" class="p2d-pop-ghost danger p2d-btn-undo">撤回此条</button>
      </div>
    `;
    this.popoverHost.appendChild(card);
    this._positionPopover(card, wp[0], wp[1]);

    card.querySelector(".p2d-pop-close").addEventListener("click", () => this.closePopover());
    const replyInput = card.querySelector(".p2d-reply-input");
    const sendReply = async () => {
      const txt = replyInput.value.trim();
      if (!txt) return;
      const updated = await this.replyAnnotation(item.id, txt);
      const next = (updated?.items || []).find((x) => x.id === item.id);
      if (next) this._openThreadPopover(next);
    };
    card.querySelector(".p2d-reply-send").addEventListener("click", sendReply);
    replyInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        sendReply();
      }
    });
    card.querySelector(".p2d-btn-resolve").addEventListener("click", async () => {
      await this.toggleAnnotation(item.id, "resolved", !item.resolved);
      this.closePopover();
    });
    card.querySelector(".p2d-btn-undo").addEventListener("click", async () => {
      await this.undo(item.id);
      this.closePopover();
    });
  }

  async _postAnnotation(action, body) {
    if (!this.runId) return null;
    const res = await fetch(`/api/runs/${encodeURIComponent(this.runId)}/annotations/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {}),
    });
    if (!res.ok) return null;
    this.annotations = await res.json();
    this.render();
    this.onAnnotationsChange(this.annotations);
    return this.annotations;
  }

  appendAnnotation(body) {
    return this._postAnnotation("append", body);
  }

  replyAnnotation(itemId, text, author = "打版师") {
    return this._postAnnotation("reply", { item_id: itemId, text, author });
  }

  toggleAnnotation(itemId, field, value) {
    return this._postAnnotation("toggle", { item_id: itemId, field, value });
  }

  undo(itemId) {
    return this._postAnnotation("undo", itemId ? { item_id: itemId } : {});
  }

  redo(itemId) {
    return this._postAnnotation("redo", itemId ? { item_id: itemId } : {});
  }
}
