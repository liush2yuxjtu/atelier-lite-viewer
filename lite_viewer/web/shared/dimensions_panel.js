/**
 * Shared Avatar vs Approximate Garment Dimensions Renderer
 * Used by Garment Lite Viewer, CLO3D Lite Viewer, Style3D Lite Viewer,
 * and Offline Standalone/Review HTML.
 */

function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

function fmtCm(v) {
  if (v == null || Number.isNaN(Number(v))) return '—';
  return `${Number(v).toFixed(1)}`;
}

function fmtDelta(v) {
  if (v == null || Number.isNaN(Number(v))) return '—';
  const n = Number(v);
  const sign = n > 0 ? '+' : '';
  return `${sign}${n.toFixed(1)}`;
}

/**
 * Render avatar + approximate garment measurements comparison into a host container.
 * @param {HTMLElement} hostEl
 * @param {object|null} dims - Payload from garment_dimensions.py
 * @param {object} [opts]
 * @param {'compact'|'wide'} [opts.layout='compact']
 * @param {'light'|'dark'} [opts.theme='light']
 * @param {boolean} [opts.boxed=false]
 * @param {boolean} [opts.showHeader=true]
 */
export function renderDimensionsPanel(hostEl, dims, opts = {}) {
  if (!hostEl) return;
  const layout = opts.layout || 'compact';
  const theme = opts.theme || 'light';
  const boxed = Boolean(opts.boxed);
  const showHeader = opts.showHeader !== false;

  if (!dims || !dims.available || !Array.isArray(dims.comparison_rows) || !dims.comparison_rows.length) {
    hostEl.innerHTML = '';
    return;
  }

  const av = dims.avatar || {};
  const gm = dims.garment || {};
  const m40 = dims.m40_reference_cm || {};
  const rows = dims.comparison_rows;

  const badgeCls = av.is_standard_m40 === true
    ? 'is-m40'
    : av.is_standard_m40 === false
      ? 'is-non-m40'
      : '';
  const badgeText = av.is_standard_m40 === true
    ? '匹配标准 M40'
    : av.is_standard_m40 === false
      ? (av.closest_standard && av.closest_standard.mean_diff_cm <= 4.5
        ? `非 M40 · 近 ${av.closest_standard.size_preset}${String(av.closest_standard.factory_size || '').replace('码', '')}`
        : '非标准 M40')
      : (av.name || '人台');

  const isCompact = layout !== 'wide';
  const tableRowsHtml = rows.map((r) => {
    const avStr = r.avatar_cm != null ? fmtCm(r.avatar_cm) : '—';
    const gmStr = r.garment_cm != null ? fmtCm(r.garment_cm) : '—';
    const tagHtml = (!isCompact && r.garment_cm != null && r.garment_basis)
      ? `<span class="dim-subtag">${escHtml(r.garment_basis)}</span>`
      : '';
    const gmTitle = r.garment_basis ? ` title="${escHtml(r.garment_basis)}"` : '';
    const dCls = r.delta_cm == null ? '' : (r.delta_cm < 0 ? 'is-neg' : 'is-pos');
    const deltaTitle = r.ease_note_zh ? ` title="${escHtml(r.ease_note_zh)}"` : '';
    const deltaHtml = r.delta_cm != null
      ? `<span class="dim-delta ${dCls}"${deltaTitle}>${escHtml(fmtDelta(r.delta_cm))}</span>${r.ease_note_zh && !isCompact ? `<span class="dim-cue">${escHtml(r.ease_note_zh)}</span>` : ''}`
      : '<span class="dim-val is-muted">—</span>';
    return `
      <tr>
        <td class="dim-label">${escHtml(r.label_zh)}</td>
        <td class="dim-val ${r.avatar_cm == null ? 'is-muted' : ''}">${escHtml(avStr)}</td>
        <td class="dim-val ${r.garment_cm == null ? 'is-muted' : ''}"${gmTitle}>${escHtml(gmStr)}${tagHtml}</td>
        <td>${deltaHtml}</td>
      </tr>
    `;
  }).join('');

  const tableHtml = `
    <table class="dim-table" aria-label="人台尺寸与成衣大致尺寸对照表（单位 cm）">
      <thead>
        <tr>
          <th scope="col">部位</th>
          <th scope="col">${isCompact ? '人台' : '人台 (cm)'}</th>
          <th scope="col">${isCompact ? '成衣' : '成衣约数'}</th>
          <th scope="col">差值</th>
        </tr>
      </thead>
      <tbody>${tableRowsHtml}</tbody>
    </table>
  `;

  const m40Deltas = av.m40_deltas_cm || {};
  const fmtM40Chip = (label, key, val) => {
    if (val == null) return null;
    const d = m40Deltas[key];
    const deltaStr = d != null ? ` (人台 ${fmtDelta(d)})` : '';
    return `${label} ${fmtCm(val)} cm${deltaStr}`;
  };
  const m40Chips = [
    fmtM40Chip('身高', 'height_cm', m40.height_cm),
    fmtM40Chip('胸围', 'bust_cm', m40.bust_cm),
    fmtM40Chip('腰围', 'waist_cm', m40.waist_cm),
    fmtM40Chip('臀围', 'hip_cm', m40.hip_cm),
    fmtM40Chip('肩宽', 'shoulder_cm', m40.shoulder_cm),
  ].filter(Boolean);

  const m40DetailsHtml = m40Chips.length ? `
    <details class="dim-m40-details">
      <summary>对照标准 M40 (US 10) 参考尺寸</summary>
      <div class="dim-m40-grid">${m40Chips.map((s) => `<span>${escHtml(s)}</span>`).join('')}</div>
    </details>
  ` : '';

  const notes = [];
  if (av.source_label_zh || gm.source_label_zh) {
    notes.push(`来源：人台（${av.source_label_zh || '未知'}） · 成衣（${gm.source_label_zh || '未知'}）`);
  }
  if (Array.isArray(av.notes)) {
    for (const n of av.notes) notes.push(n);
  }
  if (gm.basis_note) {
    notes.push(gm.basis_note);
  }

  const cardClasses = [
    'dim-card',
    theme === 'dark' ? 'is-dark' : '',
    boxed ? 'is-boxed' : '',
    layout === 'wide' ? 'is-wide' : 'is-compact',
  ].filter(Boolean).join(' ');

  if (layout === 'wide') {
    const avm = av.measurements_cm || {};
    const avKv = [
      ['身高', avm.height_cm],
      ['胸围', avm.bust_cm],
      ['腰围', avm.waist_cm],
      ['臀围', avm.hip_cm],
      ['肩宽', avm.shoulder_cm],
      ['臂长', avm.arm_length_cm],
    ].filter(([, v]) => v != null);

    hostEl.innerHTML = `
      <div class="${cardClasses}" data-dim-ready="1">
        ${showHeader ? `
          <div class="dim-head">
            <span class="dim-title">人台与成衣尺寸对照</span>
            <span class="dim-badge ${badgeCls}">${escHtml(badgeText)}</span>
          </div>
        ` : ''}
        <div class="dim-body-grid">
          <div class="dim-avatar-box">
            <div class="dim-avatar-name">${escHtml(av.name || '当前试衣人台')}</div>
            <div class="dim-summary-line">${escHtml(av.standard_summary_zh || '')}</div>
            <div class="dim-avatar-kv">
              ${avKv.map(([k, v]) => `<div><span>${escHtml(k)}</span><strong>${escHtml(fmtCm(v))} cm</strong></div>`).join('')}
            </div>
            ${m40DetailsHtml}
          </div>
          <div>
            ${tableHtml}
            ${notes.length ? `<div class="dim-foot">${notes.map((n) => `<span>${escHtml(n)}</span>`).join('')}</div>` : ''}
          </div>
        </div>
      </div>
    `;
    return;
  }

  hostEl.innerHTML = `
    <div class="${cardClasses}" data-dim-ready="1">
      ${showHeader ? `
        <div class="dim-head">
          <span class="dim-title">${escHtml(av.name || '人台')}</span>
          <span class="dim-badge ${badgeCls}">${escHtml(badgeText)}</span>
        </div>
      ` : ''}
      ${av.standard_summary_zh ? `<p class="dim-summary-line">${escHtml(av.standard_summary_zh)}</p>` : ''}
      ${tableHtml}
      ${m40DetailsHtml}
      ${notes.length ? `<div class="dim-foot">${notes.map((n) => `<span>${escHtml(n)}</span>`).join('')}</div>` : ''}
    </div>
  `;
}
