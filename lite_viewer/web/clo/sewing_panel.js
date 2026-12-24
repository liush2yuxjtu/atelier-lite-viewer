const colors = ['#ca265d', '#087aa7', '#007f59', '#bb5213', '#7542ae', '#214fbd', '#ac2c31', '#127069'];
const colorOf = (group) => colors[(Number(group.id.slice(1)) - 1) % colors.length];
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const pointsAttr = (points) => points.map(([x, y]) => `${x},${-y}`).join(' ');

function drawSide(segments, panels, color, side) {
  const byPanel = new Map();
  for (const segment of segments) {
    const pieces = byPanel.get(segment.panel_id) || [];
    pieces.push(segment);
    byPanel.set(segment.panel_id, pieces);
  }
  return `<div class="sew-side"><b>${side}</b>${[...byPanel].map(([id, pieces]) => {
    const outline = panels.get(id)?.outline || [];
    const points = [...outline, ...pieces.flatMap((piece) => piece.points)];
    const xs = points.map(([x]) => x);
    const ys = points.map(([, y]) => -y);
    const left = Math.min(...xs), top = Math.min(...ys);
    const width = Math.max(...xs) - left, height = Math.max(...ys) - top;
    const pad = Math.max(width, height, 1) * 0.14;
    const mark = pad * 0.24;
    const paths = pieces.map((piece) => {
      const [[x0, y0]] = piece.points;
      const [x1, y1] = piece.points[piece.points.length - 1];
      return `<polyline data-edge="${piece.edge}" points="${pointsAttr(piece.points)}" fill="none" stroke="${color}"
          stroke-width="3" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
        <circle cx="${x0}" cy="${-y0}" r="${mark}" fill="${color}"/>
        <rect x="${x1 - mark}" y="${-y1 - mark}" width="${2 * mark}" height="${2 * mark}" fill="white"
          stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke"/>`;
    }).join('');
    return `<figure><svg viewBox="${left-pad} ${top-pad} ${width+2*pad} ${height+2*pad}" role="img"
      aria-label="${escape(pieces[0].panel)} 缝合线">
      ${outline.length ? `<polygon points="${pointsAttr(outline)}" fill="#edf0f5" stroke="#929eae" stroke-width="1" vector-effect="non-scaling-stroke"/>` : ''}
      ${paths}</svg><figcaption>${escape(pieces[0].panel)} · 裁片 ${id + 1}<small>${pieces
        .map((p) => `${p.shape ? '内线' : '外边'} ${p.edge + 1} · ${p.length_mm.toFixed(1)} mm`).join(' / ')}</small></figcaption></figure>`;
  }).join('')}</div>`;
}

function pairMarkup(group, panels) {
  const color = colorOf(group);
  return `<article class="sew-pair" data-group="${group.id}">
    <h3><span class="sew-swatch" style="background:${color}"></span>${group.id} · ${group.lengths_mm.map((v) => v.toFixed(1)).join(' / ')} mm</h3>
    <div class="sew-sides">${drawSide(group.sides[0], panels, color, 'A 边')}${drawSide(group.sides[1], panels, color, 'B 边')}</div></article>`;
}

function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const readingNote = 'A 边与 B 边按编号配对。圆点对圆点。方点对方点。图中为缝合线。车缝先后、缝份和吃势按工艺单复核。';
const guideStyles = `body{font:16px system-ui;margin:24px;color:#182338;background:#fff}
  .sew-sides{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
  .sew-side{min-width:0}.sew-side figure{margin:4px 0 8px}.sew-side svg{width:100%;height:180px}
  .sew-side small{display:block;color:#51616f}.sew-pair{border-top:1px solid #d7dee6;break-inside:avoid;margin:12px 0;padding:0 8px}
  .sew-swatch{display:inline-block;width:.75em;height:.75em;border-radius:100%;margin-right:.5em}
  @media print{body{margin:0}.sew-side svg{height:120px}}`;

function bindProblemReview(host, engine, evidence, select) {
  if (!evidence) return;
  const row = document.createElement('div');
  row.className = 'sew-controls sew-review';
  row.innerHTML = `<button type="button" data-review="pattern">查纸样</button>
    <button type="button" data-review="seaming">查缝合</button>
    <button type="button" data-review="simulation">查布料与仿真</button>`;
  const description = document.createElement('p');
  description.className = 'sew-status';
  description.setAttribute('role', 'status');
  function focusPanels(names) {
    const match = engine.pieceRecords.find((rec) => names?.includes(rec.meta.name));
    engine.selectPiece(match?.idx ?? -1);
  }
  row.addEventListener('click', (event) => {
    switch (event.target.dataset.review) {
      case 'pattern': {
        const paper = evidence.pattern;
        engine.setMorph(0);
        focusPanels(paper.panels);
        description.textContent = paper.checked
          ? `已检查 ${paper.pieces} 片 · 纸样提示 ${paper.flag_count} 项。请结合人体尺寸核对。`
          : '纸样归因未验证。请对照原生纸样尺寸。';
        break;
      }
      case 'seaming': {
        const seam = evidence.seaming;
        if (!select || !seam.sample) break;
        engine.setMorph(100);
        engine.selectPiece(-1);
        select.value = seam.sample;
        select.dispatchEvent(new Event('change'));
        description.textContent = `已定位边长差最大的一组 ${seam.sample}。两边相差 ${seam.delta_mm} mm。请核对配对与吃势。`;
        break;
      }
      case 'simulation': {
        const sim = evidence.simulation;
        engine.setMorph(100);
        engine.setShadeMode('airgap');
        focusPanels(sim.panels);
        description.textContent = sim.checked
          ? `已定位最大穿模读数 ${Number(sim.depth_mm || 0).toFixed(2)} mm。实物面料物性未验证。`
          : '已打开空隙图。面料与仿真原因仍需受控复算。';
        break;
      }
    }
  });
  row.querySelector('[data-review="seaming"]').disabled = !select;
  host.append(row, description);
}

export function bindSewingPanel(host, engine, map, evidence) {
  engine.setDisplayedSeams([], colorOf);
  host.replaceChildren();
  if (!map?.groups?.length) {
    host.hidden = !evidence;
    bindProblemReview(host, engine, evidence, null);
    return;
  }
  host.hidden = false;
  const panels = new Map(map.panels.map((panel) => [panel.id, panel]));
  host.innerHTML = `<div class="sew-controls">
    <label for="sew-select">缝合配对</label><select id="sew-select">
      <option value="">选择缝合组</option><option value="all">全部缝合线</option>
      ${map.groups.map((g) => `<option value="${g.id}">${g.id} · ${g.sides
        .map((side) => [...new Set(side.map((s) => s.panel))].map(escape).join(' + ')).join(' / ')}</option>`).join('')}
    </select>
    <button type="button" id="sew-guide">下载车坯配对图</button><button type="button" id="sew-data">下载缝合数据</button>
    </div><p class="sew-status" role="status"></p><div class="sew-diagram"></div>`;
  const select = host.querySelector('#sew-select');
  bindProblemReview(host, engine, evidence, select);
  const status = host.querySelector('.sew-status');
  const diagram = host.querySelector('.sew-diagram');
  const coverage = `工程已读回 ${map.groups.length} / ${map.total_groups} 组缝合。已对位 3D 网格 ${map.mesh_groups} 组。`;
  const missing = map.unresolved.length ? `待核对 ${map.unresolved.join('、')}。` : '';
  status.textContent = coverage + missing;
  select.addEventListener('change', () => {
    const groups = select.value === 'all' ? map.groups : map.groups.filter((g) => g.id === select.value);
    engine.setDisplayedSeams(groups, colorOf);
    diagram.innerHTML = groups.length === 1 ? pairMarkup(groups[0], panels) + `<p>${readingNote}</p>` : '';
    const positioned = groups.filter((g) => g.sides.every((side) => side.every((s) => s.mesh))).length;
    status.textContent = coverage + missing + (groups.length > positioned ? '所选组包含仅有纸样定位的缝合线。' : '');
  });
  host.querySelector('#sew-guide').addEventListener('click', () => {
    download('车坯缝合配对图.html', `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
      <title>车坯缝合配对图</title><style>${guideStyles}</style><h1>车坯缝合配对图</h1>
      <p>${escape(map.source)} · ${coverage}${missing}</p><p>${readingNote}</p>
      ${map.groups.map((group) => pairMarkup(group, panels)).join('')}
      <footer>工程指纹 ${escape(map.pac_sha256)}</footer></html>`, 'text/html;charset=utf-8');
  });
  host.querySelector('#sew-data').addEventListener('click', () => {
    const data = JSON.stringify(map, (key, value) => key === 'mesh' ? undefined : value, 2);
    download('sewing-map.json', data, 'application/json');
  });
}
