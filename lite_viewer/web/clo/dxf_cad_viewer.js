/**
 * Interactive 2D AAMA/ASTM DXF CAD Pattern Blueprint Studio for CLO3D Lite Viewer.
 * Pure browser ES module (zero external dependencies).
 */

const ROLE_ORDER = ['front', 'back', 'sleeve', 'collar', 'trim', 'cuff', 'hem', 'other'];

export function bindEtOpen(button, status, { id, filename, bakedPattern = null }) {
  button.addEventListener('click', async () => {
    if (bakedPattern !== null) {
      if (location.protocol !== 'file:') {
        status.textContent = '请先保存 HTML，再从 Boat 桌面打开。';
        return;
      }
      const file = new URL(location.href);
      file.hash = '';
      file.search = '';
      const query = new URLSearchParams({ file: file.href, pattern: bakedPattern });
      status.textContent = '请允许浏览器打开 ET CAD。若没有提示，请检查 ET CAD 连接器。';
      location.href = `etdxf://open-baked?${query}`;
      return;
    }
    button.disabled = true;
    status.textContent = '正在 ET CAD 中打开纸样…';
    try {
      const query = new URLSearchParams({ id, file: filename });
      const response = await fetch(`/api/open-in-et?${query}`, {
        method: 'POST',
        mode: 'same-origin',
        signal: AbortSignal.timeout(24_000),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || 'ET CAD 无法打开纸样。');
      status.textContent = `ET CAD 已打开 ${result.dxf_name} 的预览。`;
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
}

function escHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class DxfCadViewer {
  constructor(containerEl, opts = {}) {
    this.root = containerEl;
    this.opts = opts;
    this.request = opts.request || ((...args) => fetch(...args));
    this.data = null;
    this.garmentId = null;
    this.rawPatternUrl = null;

    this.viewMode = 'cad'; // 'cad' | 'raw'
    this.showGrid = true;
    this.showLabels = false;
    this.showDims = true;
    this.showGrain = true;
    this.activeRole = null;
    this.selectedSeq = null;
    this.hoveredSeq = null;

    // Pan & zoom state (normalized around base viewBox)
    this.zoom = 1.0;
    this.panX = 0.0;
    this.panY = 0.0;
    this._dragging = false;
    this._dragStart = null;
    this._baseW = 1360;
    this._baseH = 740;
    this._svgEl = null;
    this._reqSeq = 0;
  }

  async load(garmentId, { rawPatternUrl = null, onMeta = null } = {}) {
    this.garmentId = garmentId;
    this.rawPatternUrl = rawPatternUrl;
    this.activeRole = null;
    this.selectedSeq = null;
    this.hoveredSeq = null;
    this.zoom = 1.0;
    this.panX = 0.0;
    this.panY = 0.0;
    this.viewMode = 'cad';

    const myReq = ++this._reqSeq;
    this.root.classList.add('is-cad-host');
    this.root.innerHTML = '<div class="cad-loading">正在解析 AAMA DXF 矢量纸样…</div>';

    try {
      const resp = await this.request(`/api/dxf/json?id=${encodeURIComponent(garmentId)}`, { cache: 'no-store' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      if (myReq !== this._reqSeq) return;
      if (!data.pieces?.length) throw new Error('未读到裁片');
      this.data = data;
      if (onMeta) onMeta(this.data);
      this.render();
    } catch (err) {
      if (myReq !== this._reqSeq) return;
      if (rawPatternUrl) {
        this.root.classList.remove('is-cad-host');
        this.root.innerHTML = `<img src="${escHtml(rawPatternUrl)}" alt="二维纸样大图" loading="lazy" />`;
      } else {
        this.root.innerHTML = `<div class="pattern-empty">DXF 纸样加载失败 (${escHtml(err.message)})。</div>`;
      }
    }
  }

  _roleStyle(role) {
    const meta = (this.data && this.data.roles_meta) || {};
    return meta[role] || meta.other || {
      zh: '裁片',
      stroke: '#334155',
      fill: '#475569',
      tint: '#f8fafc',
      badge: '#475569',
    };
  }

  render() {
    if (!this.data) return;
    const d = this.data;
    const summ = d.summary || {};
    const rc = summ.roles_count || {};
    const presentRoles = ROLE_ORDER.filter((r) => (rc[r] || 0) > 0);
    const areaM2 = ((summ.total_area_cm2 || 0) / 10000).toFixed(2);

    const roleChips = [
      `<button type="button" class="cad-role-chip ${this.activeRole === null ? 'is-active' : ''}" data-cad-role="">全部 ${summ.piece_count || 0}</button>`,
      ...presentRoles.map((r) => {
        const st = this._roleStyle(r);
        const active = this.activeRole === r ? 'is-active' : '';
        return `
          <button type="button" class="cad-role-chip ${active}" data-cad-role="${r}" style="--chip-col:${st.stroke};--chip-tint:${st.tint}">
            <span class="cad-dot" style="background:${st.stroke}"></span>${escHtml(st.zh)} ${rc[r]}
          </button>
        `;
      }),
    ].join('');

    const editorEnabled = !window.__LITE_VIEWER_CONFIG__ || (window.__LITE_VIEWER_CONFIG__?.config?.enabled_plugins || []).includes('dxf-editor');
    const rawToggleHtml = `
      <div class="segmented cad-view-seg" role="group" aria-label="纸样视图模式">
        <button type="button" class="seg-item ${this.viewMode === 'cad' ? 'is-active' : ''}" data-cad-view="cad">CAD 蓝图</button>
        ${editorEnabled ? `<button type="button" class="seg-item ${this.viewMode === 'editor' ? 'is-active' : ''}" data-cad-view="editor">走线编辑</button>` : ''}
        ${this.rawPatternUrl ? `<button type="button" class="seg-item ${this.viewMode === 'raw' ? 'is-active' : ''}" data-cad-view="raw">CLO 原图</button>` : ''}
      </div>
    `;

    this.root.innerHTML = `
      <div class="cad-studio">
        <div class="cad-toolbar">
          <div class="cad-toolbar-left">
            <div class="cad-role-bar">${roleChips}</div>
          </div>
          <div class="cad-toolbar-right">
            ${this.viewMode === 'cad' ? `
              <div class="segmented cad-layer-seg" role="group" aria-label="CAD 图层开关">
                <button type="button" class="seg-item ${this.showLabels ? 'is-active' : ''}" data-cad-toggle="labels">标注</button>
                <button type="button" class="seg-item ${this.showDims ? 'is-active' : ''}" data-cad-toggle="dims">尺寸</button>
                <button type="button" class="seg-item ${this.showGrain ? 'is-active' : ''}" data-cad-toggle="grain">丝缕</button>
                <button type="button" class="seg-item ${this.showGrid ? 'is-active' : ''}" data-cad-toggle="grid">网格</button>
              </div>
              <div class="cad-zoom-group" role="group" aria-label="画布缩放">
                <button type="button" class="cad-zoom-btn" data-cad-zoom="out" title="缩小">−</button>
                <span class="cad-zoom-val" id="cad-zoom-val">${Math.round(this.zoom * 100)}%</span>
                <button type="button" class="cad-zoom-btn" data-cad-zoom="in" title="放大">+</button>
                <button type="button" class="cad-zoom-btn is-fit" data-cad-zoom="fit" title="重置适应画布">适应</button>
              </div>
            ` : ''}
            ${rawToggleHtml}
          </div>
        </div>

        <div class="cad-viewport ${this.viewMode === 'raw' ? 'is-raw' : ''} ${this.viewMode === 'editor' ? 'is-editor' : ''}" id="cad-viewport">
          ${this.viewMode === 'raw'
            ? `<img class="cad-raw-img" src="${escHtml(this.rawPatternUrl)}" alt="CLO 原生二维纸样快照" />`
            : this.viewMode === 'editor'
              ? '<div class="cad-loading">正在载入走线/放量交互编辑器…</div>'
              : this._buildSvgMarkup()
          }
          ${this.viewMode === 'cad' ? `
            <div class="cad-hint-corner">滚轮缩放 · 拖拽平移 · 悬停或点击裁片查看尺寸</div>
          ` : ''}
        </div>

        <div class="cad-inspector" id="cad-inspector"></div>
        <div class="cad-piece-strip" id="cad-piece-strip">${this._buildPieceChips()}</div>
      </div>
    `;

    this._bindEvents();
    this._updateInspector();
    if (this.viewMode === 'cad') {
      this._svgEl = this.root.querySelector('#cad-svg');
      this._applyViewBox();
      this._syncHighlightClasses();
    } else if (this.viewMode === 'editor') {
      const vp = this.root.querySelector('#cad-viewport');
      const bridgeUrl = window.__LITE_VIEWER_DXF_EDITOR_URL__ || new URL('./lite-viewer/dxf_editor_bridge.js', window.location.href).href;
      import(bridgeUrl)
        .then(({ mountFusedDxfEditor }) => mountFusedDxfEditor(vp, this.data, this.garmentId))
        .catch((err) => {
          if (vp) vp.innerHTML = `<div class="pattern-empty">走线编辑器加载失败 (${escHtml(err?.message || String(err))})。</div>`;
        });
    }
  }

  _buildSvgMarkup() {
    const d = this.data;
    const pieces = d.pieces || [];
    const [minX, minY, maxX, maxY] = d.layout_bbox || [0, 0, 1000, 600];
    const W = this._baseW;
    const H = this._baseH;
    const padX = 30;
    const padY = 30;
    const drawW = W - padX * 2;
    const drawH = H - padY * 2;
    const spanW = Math.max(1, maxX - minX);
    const spanH = Math.max(1, maxY - minY);
    const scale = Math.min(drawW / spanW, drawH / spanH);
    const usedW = spanW * scale;
    const usedH = spanH * scale;
    const offX = padX + (drawW - usedW) * 0.5;
    const offY = padY + (drawH - usedH) * 0.5;

    const toPx = (pt) => [offX + (pt[0] - minX) * scale, offY + (maxY - pt[1]) * scale];

    // Grid & cm rulers
    const gridParts = [];
    if (this.showGrid && pieces.length) {
      const step5 = 50 * scale;
      const step10 = 100 * scale;
      if (step5 >= 15) {
        for (let gx = offX - Math.floor(offX / step5) * step5; gx < W - 8; gx += step5) {
          if (gx > 8) gridParts.push(`<line x1="${gx.toFixed(1)}" y1="8" x2="${gx.toFixed(1)}" y2="${H - 8}" stroke="#f2f4f8" stroke-width="0.75"/>`);
        }
        for (let gy = offY - Math.floor(offY / step5) * step5; gy < H - 8; gy += step5) {
          if (gy > 8) gridParts.push(`<line x1="8" y1="${gy.toFixed(1)}" x2="${W - 8}" y2="${gy.toFixed(1)}" stroke="#f2f4f8" stroke-width="0.75"/>`);
        }
      }
      if (step10 >= 18) {
        const kx0 = -Math.floor(offX / step10);
        for (let k = kx0; ; k++) {
          const gx = offX + k * step10;
          if (gx >= W - 8) break;
          if (gx > 8) {
            gridParts.push(`<line x1="${gx.toFixed(1)}" y1="8" x2="${gx.toFixed(1)}" y2="${H - 8}" stroke="#e4e8f0" stroke-width="1"/>`);
            if (k >= 0 && (step10 >= 30 || k % 2 === 0)) {
              gridParts.push(`<text x="${(gx + 3).toFixed(1)}" y="21" class="cad-mono" font-size="9.5" fill="#94a3b8">${k * 10}</text>`);
            }
          }
        }
        const ky0 = -Math.floor(offY / step10);
        for (let k = ky0; ; k++) {
          const gy = offY + k * step10;
          if (gy >= H - 8) break;
          if (gy > 8) {
            gridParts.push(`<line x1="8" y1="${gy.toFixed(1)}" x2="${W - 8}" y2="${gy.toFixed(1)}" stroke="#e4e8f0" stroke-width="1"/>`);
            if (k >= 0 && gy < H - 36 && (step10 >= 30 || k % 2 === 0)) {
              gridParts.push(`<text x="14" y="${(gy - 3).toFixed(1)}" class="cad-mono" font-size="9.5" fill="#94a3b8">${k * 10}</text>`);
            }
          }
        }
      }
    }

    // Pieces
    const pieceSvg = pieces.map((pc) => {
      const st = this._roleStyle(pc.role);
      const [bx0, by0, bx1, by1] = pc.bbox;
      const [px0, py1] = toPx([bx0, by0]);
      const [px1, py0] = toPx([bx1, by1]);
      const pw = Math.max(1, px1 - px0);
      const ph = Math.max(1, py1 - py0);
      const [ax, ay] = toPx(pc.center);
      const cxB = 0.5 * (px0 + px1);
      const cyB = 0.5 * (py0 + py1);
      const solidity = pc.area_cm2 / Math.max(1, pc.width_cm * pc.height_cm);

      const segs = [];
      for (const ring of pc.outer_rings || []) {
        if (ring.length < 3) continue;
        const pts = ring.map(toPx);
        const dPath = 'M ' + pts.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' L ') + ' Z';
        segs.push(
          `<path class="cad-outline" d="${dPath}" fill="#E0ECFF" stroke="#0F172A" stroke-width="2.1" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/>`
        );
      }

      for (const il of pc.internal_lines || []) {
        if (!il.pts || il.pts.length < 2) continue;
        const pts = il.pts.map(toPx);
        const isCut = il.layer === '11';
        const dInt = 'M ' + pts.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' L ') + (il.closed || isCut ? ' Z' : '');
        if (isCut) {
          segs.push(`<path d="${dInt}" fill="#ffffff" stroke="#0F172A" stroke-width="1.5" stroke-linejoin="round" pointer-events="none"/>`);
        } else {
          segs.push(`<path class="cad-sew" d="${dInt}" fill="none" stroke="#2563EB" stroke-width="1.05" stroke-dasharray="5 4" vector-effect="non-scaling-stroke" pointer-events="none"/>`);
        }
      }

      if (this.showGrain) {
        for (const [start, end] of pc.grainlines || []) {
          const [ax, ay] = toPx(start);
          const [bx, by] = toPx(end);
          if (Math.hypot(bx - ax, by - ay) >= 14) {
            segs.push(
              `<line class="cad-grain" x1="${ax.toFixed(1)}" y1="${ay.toFixed(1)}" x2="${bx.toFixed(1)}" y2="${by.toFixed(1)}" stroke="#DC2626" stroke-width="1.6" vector-effect="non-scaling-stroke" marker-end="url(#cad-grain)" pointer-events="none"/>`
            );
          }
        }
      }

      if (this.showDims && pw >= 100 && ph >= 100 && solidity >= 0.35) {
        const dyBar = py1 + 12;
        if (dyBar < H - 14) {
          segs.push(
            `<g class="cad-dim" pointer-events="none" opacity="0.82">` +
            `<line x1="${px0.toFixed(1)}" y1="${dyBar.toFixed(1)}" x2="${px1.toFixed(1)}" y2="${dyBar.toFixed(1)}" stroke="#94a3b8" stroke-width="0.9"/>` +
            `<line x1="${px0.toFixed(1)}" y1="${(dyBar - 3.5).toFixed(1)}" x2="${px0.toFixed(1)}" y2="${(dyBar + 3.5).toFixed(1)}" stroke="#94a3b8" stroke-width="0.9"/>` +
            `<line x1="${px1.toFixed(1)}" y1="${(dyBar - 3.5).toFixed(1)}" x2="${px1.toFixed(1)}" y2="${(dyBar + 3.5).toFixed(1)}" stroke="#94a3b8" stroke-width="0.9"/>` +
            `<rect x="${(cxB - 24).toFixed(1)}" y="${(dyBar - 7).toFixed(1)}" width="48" height="14" rx="3" fill="#ffffff"/>` +
            `<text x="${cxB.toFixed(1)}" y="${(dyBar + 3.2).toFixed(1)}" text-anchor="middle" class="cad-mono" font-size="9.5" fill="#64748b">${pc.width_cm.toFixed(1)} cm</text>` +
            `</g>`
          );
        }
      }

      if (this.showLabels) {
        const seqStr = String(pc.seq).padStart(2, '0');
        if (pw >= 126 && ph >= 74 && solidity >= 0.35) {
          const dimArea = `${pc.width_cm.toFixed(1)}×${pc.height_cm.toFixed(1)} cm · ${Math.round(pc.area_cm2)} cm²`;
          const rawShort = (pc.display_name || '').slice(0, 20);
          const reqW = Math.max(138, rawShort.length * 6.8 + 24, dimArea.length * 6.6 + 24, (pc.zh_label.length + 4) * 11 + 22);
          const cardW = Math.min(pw - 12, reqW);
          const cardH = 54;
          segs.push(
            `<g class="cad-lbl" pointer-events="none">` +
            `<rect x="${(ax - cardW * 0.5).toFixed(1)}" y="${(ay - cardH * 0.5).toFixed(1)}" width="${cardW.toFixed(1)}" height="${cardH}" rx="8" fill="#ffffff" fill-opacity="0.92" stroke="${st.stroke}" stroke-opacity="0.24" stroke-width="1"/>` +
            `<text x="${ax.toFixed(1)}" y="${(ay - 10).toFixed(1)}" text-anchor="middle" class="cad-font" font-size="12.5" font-weight="700" fill="#111318">${seqStr} · ${escHtml(pc.zh_label)}</text>` +
            `<text x="${ax.toFixed(1)}" y="${(ay + 6).toFixed(1)}" text-anchor="middle" class="cad-mono" font-size="9.8" fill="#64748b">${escHtml(rawShort)}</text>` +
            `<text x="${ax.toFixed(1)}" y="${(ay + 20).toFixed(1)}" text-anchor="middle" class="cad-mono" font-size="10" font-weight="600" fill="${st.stroke}">${escHtml(dimArea)}</text>` +
            `</g>`
          );
        } else if (ph >= 115 && pw < 126 && solidity >= 0.30) {
          const vTxt = `${seqStr} ${pc.zh_label} · ${Math.round(pc.width_cm)}×${Math.round(pc.height_cm)}cm`;
          const pillW = Math.min(ph - 18, Math.max(106, vTxt.length * 7.4 + 16));
          const pillH = Math.min(Math.max(20, pw - 7), 23);
          segs.push(
            `<g class="cad-lbl" transform="translate(${cxB.toFixed(1)},${cyB.toFixed(1)}) rotate(-90)" pointer-events="none">` +
            `<rect x="${(-pillW * 0.5).toFixed(1)}" y="${(-pillH * 0.5).toFixed(1)}" width="${pillW.toFixed(1)}" height="${pillH.toFixed(1)}" rx="6" fill="#ffffff" fill-opacity="0.92" stroke="${st.stroke}" stroke-opacity="0.28" stroke-width="1"/>` +
            `<text x="0" y="3.8" text-anchor="middle" class="cad-font" font-size="10.2" font-weight="600" fill="#111318">${escHtml(vTxt)}</text>` +
            `</g>`
          );
        } else if (pw >= 84 && (ph < 74 || solidity < 0.35)) {
          const sTxt = `${seqStr} ${pc.zh_label} ${pc.width_cm.toFixed(1)}×${pc.height_cm.toFixed(1)}`;
          const pillW = Math.min(Math.max(pw + 4, 108), Math.max(114, sTxt.length * 6.8 + 18));
          const pyLbl = Math.min(H - 16, py1 + 17);
          segs.push(
            `<g class="cad-lbl" pointer-events="none">` +
            `<line x1="${cxB.toFixed(1)}" y1="${(py1 + 1).toFixed(1)}" x2="${cxB.toFixed(1)}" y2="${(pyLbl - 9).toFixed(1)}" stroke="${st.stroke}" stroke-width="0.9" opacity="0.55"/>` +
            `<rect x="${(cxB - pillW * 0.5).toFixed(1)}" y="${(pyLbl - 10).toFixed(1)}" width="${pillW.toFixed(1)}" height="19" rx="5.5" fill="#ffffff" fill-opacity="0.94" stroke="${st.stroke}" stroke-opacity="0.32" stroke-width="1"/>` +
            `<text x="${cxB.toFixed(1)}" y="${(pyLbl + 3.4).toFixed(1)}" text-anchor="middle" class="cad-font" font-size="9.5" font-weight="600" fill="#111318">${escHtml(sTxt)}</text>` +
            `</g>`
          );
        } else {
          segs.push(
            `<g class="cad-lbl" pointer-events="none">` +
            `<circle cx="${cxB.toFixed(1)}" cy="${cyB.toFixed(1)}" r="10.5" fill="${st.badge}" stroke="#ffffff" stroke-width="1.8"/>` +
            `<text x="${cxB.toFixed(1)}" y="${(cyB + 3.6).toFixed(1)}" text-anchor="middle" class="cad-mono" font-size="10" font-weight="700" fill="#ffffff">${seqStr}</text>` +
            `</g>`
          );
        }
      }

      return `<g class="cad-piece-node" data-seq="${pc.seq}" data-role="${escHtml(pc.role)}"><title>${escHtml(pc.display_name)}</title>${segs.join('')}</g>`;
    }).join('');

    // Metric scale bar (0 - 10 - 20 cm) at bottom-left inside canvas
    const bar10 = 100 * scale;
    const barY = H - 16;
    const scaleBar = `
      <g class="cad-scale-svg" pointer-events="none">
        <rect x="20" y="${barY - 5}" width="${bar10.toFixed(1)}" height="5" fill="#111318"/>
        <rect x="${(20 + bar10).toFixed(1)}" y="${barY - 5}" width="${bar10.toFixed(1)}" height="5" fill="#ffffff" stroke="#111318" stroke-width="1"/>
        <text x="20" y="${barY - 9}" class="cad-mono" font-size="9.5" fill="#525a69">0</text>
        <text x="${(20 + bar10).toFixed(1)}" y="${barY - 9}" text-anchor="middle" class="cad-mono" font-size="9.5" fill="#525a69">10</text>
        <text x="${(20 + bar10 * 2).toFixed(1)}" y="${barY - 9}" text-anchor="middle" class="cad-mono" font-size="9.5" fill="#525a69">20 cm</text>
      </g>
    `;

    return `
      <svg id="cad-svg" class="cad-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" shape-rendering="geometricPrecision">
        <defs>
          <marker id="cad-grain" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="13" markerHeight="13" markerUnits="userSpaceOnUse" orient="auto">
            <path d="M1 1l6 3-6 3" fill="none" stroke="#DC2626" stroke-width="1.5"/>
          </marker>
        </defs>
        <rect x="8" y="8" width="${W - 16}" height="${H - 16}" rx="10" fill="#ffffff" stroke="#dde2ea" stroke-width="1.2"/>
        <g class="cad-grid-layer">${gridParts.join('')}</g>
        <g class="cad-pieces-layer">${pieceSvg}</g>
        ${scaleBar}
      </svg>
    `;
  }

  _buildPieceChips() {
    if (!this.data || !this.data.pieces) return '';
    return this.data.pieces.map((pc) => {
      const st = this._roleStyle(pc.role);
      const seqStr = String(pc.seq).padStart(2, '0');
      const isSel = this.selectedSeq === pc.seq;
      return `
        <button type="button" class="cad-piece-chip ${isSel ? 'is-selected' : ''}" data-chip-seq="${pc.seq}" data-role="${pc.role}" style="--chip-col:${st.stroke}">
          <span class="cad-chip-num" style="background:${st.stroke}">${seqStr}</span>
          <span class="cad-chip-name">${escHtml(pc.zh_label)}</span>
          <span class="cad-chip-dim">${pc.width_cm.toFixed(1)}×${pc.height_cm.toFixed(1)}</span>
        </button>
      `;
    }).join('');
  }

  _bindEvents() {
    this.root.querySelectorAll('[data-cad-role]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const r = btn.dataset.cadRole || null;
        this.activeRole = this.activeRole === r ? null : r;
        this.selectedSeq = null;
        this.render();
      });
    });

    this.root.querySelectorAll('[data-cad-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const k = btn.dataset.cadToggle;
        if (k === 'labels') this.showLabels = !this.showLabels;
        if (k === 'dims') this.showDims = !this.showDims;
        if (k === 'grain') this.showGrain = !this.showGrain;
        if (k === 'grid') this.showGrid = !this.showGrid;
        this.render();
      });
    });

    this.root.querySelectorAll('[data-cad-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.viewMode = btn.dataset.cadView;
        this.render();
      });
    });

    this.root.querySelectorAll('[data-cad-zoom]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.dataset.cadZoom;
        if (act === 'in') this.zoom = Math.min(4.5, this.zoom * 1.25);
        else if (act === 'out') this.zoom = Math.max(0.7, this.zoom / 1.25);
        else {
          this.zoom = 1.0;
          this.panX = 0.0;
          this.panY = 0.0;
        }
        this._applyViewBox();
      });
    });

    const vp = this.root.querySelector('#cad-viewport');
    if (vp && this.viewMode === 'cad') {
      vp.addEventListener('wheel', (e) => {
        if (!e.ctrlKey && !e.metaKey && Math.abs(e.deltaY) < 4) return;
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.12 : 0.89;
        this.zoom = Math.max(0.7, Math.min(4.5, this.zoom * factor));
        this._applyViewBox();
      }, { passive: false });

      vp.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        if (e.target.closest('.cad-piece-node')) return;
        this._dragging = true;
        this._dragStart = { x: e.clientX, y: e.clientY, panX: this.panX, panY: this.panY };
        vp.classList.add('is-dragging');
        vp.setPointerCapture(e.pointerId);
      });
      vp.addEventListener('pointermove', (e) => {
        if (!this._dragging || !this._dragStart) return;
        const rect = vp.getBoundingClientRect();
        const scaleX = (this._baseW / this.zoom) / Math.max(1, rect.width);
        const scaleY = (this._baseH / this.zoom) / Math.max(1, rect.height);
        this.panX = this._dragStart.panX - (e.clientX - this._dragStart.x) * scaleX;
        this.panY = this._dragStart.panY - (e.clientY - this._dragStart.y) * scaleY;
        this._applyViewBox();
      });
      const stopDrag = () => {
        if (!this._dragging) return;
        this._dragging = false;
        this._dragStart = null;
        vp.classList.remove('is-dragging');
      };
      vp.addEventListener('pointerup', stopDrag);
      vp.addEventListener('pointercancel', stopDrag);

      vp.addEventListener('click', (e) => {
        if (!e.target.closest('.cad-piece-node') && this.selectedSeq !== null) {
          this.selectedSeq = null;
          this._syncHighlightClasses();
          this._updateInspector();
        }
      });
    }

    this.root.querySelectorAll('.cad-piece-node').forEach((node) => {
      const seq = Number(node.dataset.seq);
      node.addEventListener('mouseenter', () => {
        this.hoveredSeq = seq;
        this._syncHighlightClasses();
        this._updateInspector();
      });
      node.addEventListener('mouseleave', () => {
        if (this.hoveredSeq === seq) {
          this.hoveredSeq = null;
          this._syncHighlightClasses();
          this._updateInspector();
        }
      });
      node.addEventListener('click', (e) => {
        e.stopPropagation();
        this.selectedSeq = this.selectedSeq === seq ? null : seq;
        this._syncHighlightClasses();
        this._updateInspector();
      });
    });

    this.root.querySelectorAll('[data-chip-seq]').forEach((chip) => {
      const seq = Number(chip.dataset.chipSeq);
      chip.addEventListener('mouseenter', () => {
        this.hoveredSeq = seq;
        this._syncHighlightClasses();
        this._updateInspector();
      });
      chip.addEventListener('mouseleave', () => {
        if (this.hoveredSeq === seq) {
          this.hoveredSeq = null;
          this._syncHighlightClasses();
          this._updateInspector();
        }
      });
      chip.addEventListener('click', () => {
        this.selectedSeq = this.selectedSeq === seq ? null : seq;
        this._syncHighlightClasses();
        this._updateInspector();
      });
    });
  }

  _applyViewBox() {
    if (!this._svgEl) return;
    const vw = this._baseW / this.zoom;
    const vh = this._baseH / this.zoom;
    const vx = (this._baseW - vw) * 0.5 + this.panX;
    const vy = (this._baseH - vh) * 0.5 + this.panY;
    this._svgEl.setAttribute('viewBox', `${vx.toFixed(1)} ${vy.toFixed(1)} ${vw.toFixed(1)} ${vh.toFixed(1)}`);
    const zv = this.root.querySelector('#cad-zoom-val');
    if (zv) zv.textContent = `${Math.round(this.zoom * 100)}%`;
  }

  _syncHighlightClasses() {
    const focusSeq = this.hoveredSeq || this.selectedSeq;
    this.root.querySelectorAll('.cad-piece-node').forEach((node) => {
      const seq = Number(node.dataset.seq);
      const role = node.dataset.role;
      const roleHidden = this.activeRole && role !== this.activeRole;
      const isFocus = focusSeq === seq;
      const isDim = roleHidden || (focusSeq !== null && !isFocus);
      node.classList.toggle('is-focus', isFocus);
      node.classList.toggle('is-dim', Boolean(isDim));
    });
    this.root.querySelectorAll('[data-chip-seq]').forEach((chip) => {
      const seq = Number(chip.dataset.chipSeq);
      const role = chip.dataset.role;
      chip.classList.toggle('is-selected', this.selectedSeq === seq);
      chip.classList.toggle('is-hover', this.hoveredSeq === seq);
      chip.classList.toggle('is-dim', Boolean(this.activeRole && role !== this.activeRole));
    });
  }

  _updateInspector() {
    const el = this.root.querySelector('#cad-inspector');
    if (!el || !this.data) return;
    const focusSeq = this.hoveredSeq || this.selectedSeq;
    const pc = focusSeq ? (this.data.pieces || []).find((p) => p.seq === focusSeq) : null;
    if (!pc) {
      const s = this.data.summary || {};
      const areaM2 = ((s.total_area_cm2 || 0) / 10000).toFixed(2);
      el.innerHTML = `
        <span class="cad-ins-muted">将鼠标移至任意裁片或点击下方编号查看精确实测尺寸</span>
        <span class="cad-ins-stats">总裁片 <strong>${s.piece_count || 0} 片</strong> · 净面积 <strong>${(s.total_area_cm2 || 0).toFixed(0)} cm² (${areaM2} m²)</strong> · 内部工艺线 <strong>${s.internal_line_total || 0} 条</strong></span>
      `;
      return;
    }
    const st = this._roleStyle(pc.role);
    const seqStr = String(pc.seq).padStart(2, '0');
    const symTxt = pc.lr_symmetry_err_pct != null ? ` · 左右对称误差 <strong>${pc.lr_symmetry_err_pct}%</strong>` : '';
    el.innerHTML = `
      <div class="cad-ins-main">
        <span class="cad-chip-num" style="background:${st.stroke}">${seqStr}</span>
        <strong>${escHtml(pc.zh_label)}</strong>
        <span class="cad-ins-raw">${escHtml(pc.display_name)}</span>
        <span class="cad-ins-tag" style="color:${st.stroke};background:${st.tint}">${escHtml(pc.role_zh)}</span>
      </div>
      <div class="cad-ins-stats">
        净宽 <strong>${pc.width_cm.toFixed(1)} cm</strong> × 净高 <strong>${pc.height_cm.toFixed(1)} cm</strong> ·
        周长 <strong>${pc.perimeter_cm.toFixed(1)} cm</strong> ·
        面积 <strong>${pc.area_cm2.toFixed(0)} cm²</strong>${symTxt}
      </div>
    `;
  }

  async exportPng() {
    if (!this.garmentId || !this.data) return;
    const svgUrl = `/api/dxf/svg?id=${encodeURIComponent(this.garmentId)}&grid=${this.showGrid ? 1 : 0}&labels=${this.showLabels ? 1 : 0}&dims=${this.showDims ? 1 : 0}&grain=${this.showGrain ? 1 : 0}`;
    const svgResp = await this.request(svgUrl, { cache: 'no-store' });
    if (!svgResp.ok) return;
    const svgText = await svgResp.text();
    const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.decoding = 'async';
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = url;
      });
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = 1440 * scale;
      canvas.height = 920 * scale;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#faf9f5';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = `${this.data.sku}_纸样蓝图.png`;
      a.click();
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}
