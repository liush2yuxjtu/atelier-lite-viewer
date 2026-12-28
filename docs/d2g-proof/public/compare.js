import { Studio3DEngine } from '../public/studio3d.js';
import {
  SyncedCompareRig,
  Synced2DController,
  computeCompareDelta,
  exportComparisonPng,
} from '../public/compare_rig.js';
import { garmentFile, readConstruction, renderConstruction } from '../public/comparison_records.js';
import { ComparePostures } from '../public/compare_postures.js';
import { queryPosedCapsulesDistance } from '../shared/posture_video_studio.js';

const shell = document.querySelector('.compare-shell');
const workspace = document.getElementById('compare-workspace');
const modeButtons = [...document.querySelectorAll('#compare-modes button')];
const fitTools = document.getElementById('compare-fit-tools');
const mapBar = document.getElementById('compare-maps');
const mapButtons = [...mapBar.querySelectorAll('button')];
const camButtons = [...fitTools.querySelectorAll('[data-camera]')];
const lockBtn = document.getElementById('compare-lock');
const alignBtn = document.getElementById('compare-align');
const avatarBtn = document.getElementById('compare-avatar');
const wireBtn = document.getElementById('compare-wire');
const outlinesBtn = document.getElementById('compare-outlines');
const spinBtn = document.getElementById('compare-spin');
const lightBtn = document.getElementById('compare-light');
const swapBtn = document.getElementById('compare-swap');
const exportBtn = document.getElementById('compare-export-png');
const postureToggleBtn = document.getElementById('compare-toggle-postures');
const postureDrawer = document.getElementById('compare-postures');
const deltaPill = document.getElementById('compare-delta');
const blinkBar = document.getElementById('compare-blink-bar');
const blinkButtons = [...blinkBar.querySelectorAll('[data-blink-side]')];
const overlayBar = document.getElementById('compare-overlay-bar');
const overlayMix = document.getElementById('compare-overlay-mix');
const reset2dBtn = document.getElementById('compare-2d-reset');
const curtainDivider = document.getElementById('compare-curtain-divider');
const message = document.getElementById('compare-message');
const grid = document.getElementById('compare-panes');
const template = document.getElementById('compare-pane');

const LIGHT_CYCLE = [
  { id: 'studio', label: '展厅光' },
  { id: 'contrast', label: '高对比' },
  { id: 'warm', label: '暖光' },
];

let layout = 'side'; // 'side' | 'curtain' | 'blink' | 'pattern' | 'pattern-overlay'
let shade = 'textured';
let cameraPreset = 'front';
let showAvatar = true;
let showWire = false;
let showOutlines = false;
let spinOn = false;
let lightIdx = 0;
let blinkActiveSide = 'left';
let curtainRatio = 0.5;
let posturesOpen = false;
let hasFramedInitial = false;

const is3DLayout = (l = layout) => l === 'side' || l === 'curtain' || l === 'blink';
const is2DLayout = (l = layout) => l === 'pattern' || l === 'pattern-overlay';

const panes = [['left', 'A'], ['right', 'B']].map(([key, side]) => {
  const root = template.content.firstElementChild.cloneNode(true);
  const find = (selector) => root.querySelector(selector);
  root.dataset.side = key;
  find('.compare-side').textContent = side;
  const select = find('select');
  select.setAttribute('aria-label', side + ' 版本');
  const records = find('.compare-records');
  const recordButton = find('.compare-record-button');
  records.id = 'compare-records-' + key;
  recordButton.setAttribute('popovertarget', records.id);
  recordButton.setAttribute('aria-label', side + ' 版本记录');
  grid.append(root);
  return {
    key, side, root, select, records, recordButton,
    recordTitle: records.querySelector('h2'),
    verdictBadge: find('.compare-verdict'),
    fit: find('.compare-fit'),
    canvas: find('canvas'),
    crosshair: find('.compare-crosshair'),
    pattern: find('.compare-pattern'),
    patternSurface: find('.compare-pattern-surface'),
    image: find('img'),
    placeholder: find('.compare-placeholder'),
    links: find('.compare-links'),
    recordContent: find('.compare-record-content'),
    mapStatus: find('.compare-map-status'),
    probe: find('.compare-probe'),
    legend: find('.compare-legend'),
    engine: null,
    item: null,
    generation: 0,
    mapRequest: 0,
    fitState: 'idle',
    patternState: 'idle',
    patternScale: 1,
    rawSvg: '',
  };
});

const rig = new SyncedCompareRig({
  aligned: true,
  locked: true,
  onManualCamera: () => motion.useManualCamera(),
});

const motion = new ComparePostures({
  panes,
  reframe: () => framePair(false),
});
// Keep 10-posture drawer hidden initially (progressive disclosure per DESIGN.md)
postureDrawer.hidden = true;

const synced2D = new Synced2DController(
  panes.map((pane) => ({
    container: pane.pattern,
    surface: pane.patternSurface,
    baseScale: () => {
      const ready = panes.filter((p) => p.patternState === 'ready' && p.patternScale > 0);
      if (ready.length < 2) return 1;
      const minScale = Math.min(...ready.map((p) => p.patternScale));
      return minScale / pane.patternScale;
    },
  }))
);

function fileLabel(item) {
  const base = item.display_spu || item.spu || item.name || item.id;
  return base + (item.scope === 'quarantine' ? ' · 隔离' : '');
}

function framePair(resize = true) {
  if (!is3DLayout()) return;
  const expandPosture = panes.some((pane) => pane.root.dataset.posture && pane.root.dataset.posture !== '00');
  rig.frameAll(cameraPreset, { resize, expandPosture });
  hasFramedInitial = true;
}

function updateDeltaScorecard() {
  const [left, right] = panes;
  const ready = left.fitState === 'ready' && right.fitState === 'ready';
  exportBtn.disabled = !(ready && is3DLayout());
  if (!ready || !is3DLayout()) {
    deltaPill.hidden = true;
    for (const p of panes) p.verdictBadge.hidden = true;
    return;
  }
  const summary = computeCompareDelta(left.engine, right.engine);
  if (!summary) {
    deltaPill.hidden = true;
    return;
  }

  // Update per-pane compact verdict badge
  const toneMap = { PASS: ['合体', 'pass'], WARN: ['偏紧', 'warn'], FAIL: ['红区', 'fail'] };
  for (const [pane, info] of [[left, summary.a], [right, summary.b]]) {
    const [txt, tone] = toneMap[info.verdict] || ['PASS', 'pass'];
    pane.verdictBadge.textContent = txt;
    pane.verdictBadge.dataset.tone = tone;
    pane.verdictBadge.hidden = false;
  }

  const fmtDelta = (val, unit = '', lowerIsBetter = true, digits = 1) => {
    const eps = digits === 0 ? 0.5 : 0.05;
    if (Math.abs(val) < eps) return `<span class="delta-diff is-neutral">0${unit}</span>`;
    const sign = val > 0 ? '+' : '';
    const cls = lowerIsBetter ? (val < 0 ? 'is-better' : 'is-worse') : (val > 0 ? 'is-better' : 'is-worse');
    return `<span class="delta-diff ${cls}">${sign}${val.toFixed(digits)}${unit}</span>`;
  };

  deltaPill.innerHTML = `
    <span class="delta-metric" title="过紧红区占比 (100%+)">红区 <strong>${summary.a.fitCantWearPct.toFixed(1)}%→${summary.b.fitCantWearPct.toFixed(1)}%</strong>${fmtDelta(summary.delta.fitCantWearPct, '%', true, 1)}</span>
    <span class="delta-metric" title="P95 面料应力 (kPa)">应力 <strong>${summary.a.stressP95Kpa.toFixed(1)}→${summary.b.stressP95Kpa.toFixed(1)}</strong> kPa${fmtDelta(summary.delta.stressP95Kpa, '', true, 1)}</span>
    <span class="delta-metric" title="P95 面料应变 (%)">应变 <strong>${summary.a.strainP95Pct.toFixed(1)}%→${summary.b.strainP95Pct.toFixed(1)}%</strong>${fmtDelta(summary.delta.strainP95Pct, '%', true, 1)}</span>
    <span class="delta-metric" title="裁片数">裁片 <strong>${summary.a.pieces}→${summary.b.pieces}</strong></span>
  `;
  deltaPill.hidden = false;
}

function showPane(pane) {
  const viewState = is3DLayout() ? pane.fitState : pane.patternState;
  pane.root.dataset.viewState = viewState;
  pane.fit.hidden = !is3DLayout() || viewState !== 'ready';
  pane.pattern.hidden = !is2DLayout() || viewState !== 'ready';
  const status = {
    idle: '请选择版本。',
    loading: is3DLayout() ? '正在载入 3D…' : '正在载入 2D 纸样…',
    missing: is3DLayout() ? '该版本缺少 3D 网格。' : '该版本缺少 2D 纸样。',
    error: is3DLayout() ? '无法显示 3D 试穿。' : '无法显示 2D 纸样。',
  };
  pane.placeholder.textContent = status[viewState] || '';
  pane.placeholder.hidden = viewState === 'ready';
}

function tintSvgMarkup(svgText, colorHex) {
  if (!svgText) return svgText;
  // Recolor dark ink strokes/fills for crisp 2D Overlay Diff while preserving transparency
  return svgText
    .replace(/<rect[^>]*class="[^"]*bg[^"]*"[^>]*\/?>/gi, '')
    .replace(/stroke="#(?:111318|111827|1f2937|0f172a|000000|000|222|333|1e293b|334155)"/gi, `stroke="${colorHex}"`)
    .replace(/fill="#(?:f4f4f2|ffffff|fff|f8fafc|f5f6f8)"/gi, 'fill="none"');
}

async function applyPatternImage(pane) {
  if (!pane.rawSvg) return;
  const markup = layout === 'pattern-overlay'
    ? tintSvgMarkup(pane.rawSvg, pane.key === 'left' ? '#1a56db' : '#dc2626')
    : pane.rawSvg;
  const svgUrl = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml' }));
  pane.image.src = svgUrl;
  try {
    await pane.image.decode();
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
  synced2D.apply();
}

async function loadPattern(pane, item, generation) {
  try {
    const response = await fetch('/api/dxf/svg?' + new URLSearchParams({ id: item.id, compact: '1' }));
    if (!response.ok) throw new Error('DXF 读取失败');
    const svg = await response.text();
    if (pane.generation !== generation) return;
    const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
    const scale = Number(root.getAttribute('data-px-per-mm')) || 1;
    pane.patternScale = scale > 0 ? scale : 1;
    pane.rawSvg = svg;
    await applyPatternImage(pane);
    if (pane.generation === generation) pane.patternState = 'ready';
  } catch {
    if (pane.generation === generation) pane.patternState = 'error';
  }
  showPane(pane);
  synced2D.apply();
}

async function loadView(pane) {
  const item = pane.item;
  const generation = pane.generation;
  if (!item) return;

  if (is2DLayout() && pane.patternState === 'idle') {
    pane.patternState = item.disk?.has_dxf ? 'loading' : 'missing';
    showPane(pane);
    if (pane.patternState === 'loading') await loadPattern(pane, item, generation);
    return;
  }

  if (is3DLayout() && pane.fitState === 'idle') {
    pane.fitState = item.disk?.has_obj ? 'loading' : 'missing';
    showPane(pane);
    motion.refresh();
    if (pane.fitState === 'missing') return;
    try {
      if (!pane.engine) {
        pane.engine = new Studio3DEngine({
          canvas: pane.canvas,
          wrap: pane.fit,
          comparison: true,
          isolated: true,
          exposeDebug: false,
          standardMapScale: true,
          queryPosedCapsulesDistance,
          probeBadge: pane.probe,
          legendCard: pane.legend,
          legendTitle: pane.legend.querySelector('.compare-legend-title'),
          legendBar: pane.legend.querySelector('.legend-bar'),
          legendTicks: pane.legend.querySelector('.legend-ticks'),
          legendStats: pane.legend.querySelector('.compare-legend-stats'),
        });
        rig.register(pane.key, pane.engine, {
          isReady: () => pane.fitState === 'ready',
          crosshairEl: pane.crosshair,
          label: pane.side,
        });
      }
      pane.engine.wantAvatar = showAvatar;
      await pane.engine.setShadeMode('textured');
      if (pane.generation !== generation) return;
      const loaded = await pane.engine.loadById(item.id);
      if (pane.generation !== generation) return;
      pane.fitState = loaded ? 'ready' : 'error';
    } catch {
      if (pane.generation !== generation) return;
      pane.fitState = 'error';
    }
    showPane(pane);
    motion.refresh();
    if (pane.fitState === 'ready') {
      // Await avatar BEFORE framing so full mannequin height is accurately framed!
      await updateAvatar(pane);
      if (pane.generation !== generation) return;
      syncMeshOverlays(pane);
      pane.engine.setLightingPreset?.(LIGHT_CYCLE[lightIdx].id);
      framePair(true);
      await updateShade(pane);
      if (pane.generation !== generation) return;
      if (spinOn) rig.setSpin(true);
      updateDeltaScorecard();
    }
  }
}

async function updateAvatar(pane) {
  if (!pane.engine) return;
  const engine = pane.engine;
  engine.wantAvatar = showAvatar;
  if (pane.fitState !== 'ready') return;
  if (showAvatar && engine.avatarLoadedForId !== pane.item?.id) {
    await engine.loadAvatarData(true);
  }
  engine.avatarGroup.visible = showAvatar && engine.avatarLoadedForId === pane.item?.id;
  engine.requestRender();
}

async function updateShade(pane) {
  if (pane.fitState !== 'ready') return;
  const generation = pane.generation;
  const request = ++pane.mapRequest;
  const current = () => pane.generation === generation && pane.mapRequest === request;
  const selected = shade;
  const { engine } = pane;
  pane.root.dataset.mapState = 'loading';
  pane.mapStatus.textContent = '计算中…';
  pane.mapStatus.hidden = false;
  pane.probe.classList.add('hidden');

  const applied = await engine.setShadeMode(selected).catch(() => false);
  if (!current()) return;
  if (!applied) await engine.setShadeMode('textured').catch(() => false);
  if (!current()) return;

  engine.avatarGroup.visible = showAvatar && engine.avatarLoadedForId === pane.item?.id;
  engine.requestRender();
  pane.root.dataset.mapState = applied ? 'ready' : 'unavailable';
  pane.root.dataset.activeMap = engine.shadeMode;
  pane.mapStatus.textContent = applied ? '' : (engine.currentMeta?.hasAvatar ? '图层不可用' : '缺少人台');
  pane.mapStatus.hidden = applied;
  updateDeltaScorecard();
}

function syncMeshOverlays(pane) {
  if (pane.fitState !== 'ready') return;
  const { engine } = pane;
  if (engine.wireframeOn !== showWire) engine.toggleWireframe();
  if (engine.outlinesOn !== showOutlines) engine.toggleOutlines();
}

function makeLinks(pane, item) {
  const links = [];
  const [scope, spu] = String(item.id || '').split(':');
  if (scope && spu) {
    const garment = document.createElement('a');
    garment.href = '/garment/' + encodeURIComponent(spu) + '?' + new URLSearchParams({ scope });
    garment.textContent = '打开本版';
    links.push(garment);
  }
  for (const [file, label] of [[item.disk?.dxf_file, 'DXF'], [item.disk?.zprj_file, 'CLO3D 工程']]) {
    if (!file) continue;
    const link = document.createElement('a');
    link.href = garmentFile(item, file);
    link.download = file;
    link.textContent = label;
    links.push(link);
  }
  pane.links.replaceChildren(...links);
}

async function loadRecords(pane, item, generation) {
  const data = await readConstruction(item);
  if (pane.generation !== generation) return;
  const base = data.notes?.posture_preview_base;
  pane.previewBase = base === null || typeof base === 'string' ? base : item.id;
  motion.refresh();
  if (typeof data.notes?.label === 'string' && data.notes.label.trim()) {
    const label = data.notes.label.trim();
    pane.recordTitle.textContent = label;
    for (const { select } of panes) {
      const option = [...select.options].find(({ value }) => value === item.id);
      if (option) option.textContent = label;
    }
  }
  renderConstruction(pane.recordContent, item, data);
}

function selectItem(pane, item) {
  if (pane.item === item) return;
  const generation = ++pane.generation;
  pane.item = item;
  pane.fitState = 'idle';
  pane.patternState = 'idle';
  pane.previewBase = undefined;
  pane.rawSvg = '';
  pane.root.dataset.posture = '00';
  delete pane.root.dataset.activeMap;
  delete pane.root.dataset.mapState;
  pane.verdictBadge.hidden = true;
  if (pane.engine) {
    motion.forget(pane.engine);
    pane.engine.activeLoadToken++;
    pane.engine.clearGarment();
    pane.engine.clearAvatar();
  }
  pane.image.removeAttribute('src');
  pane.recordButton.disabled = !item;
  pane.records.hidePopover?.();
  pane.recordTitle.textContent = pane.select.selectedOptions[0]?.textContent || '';
  pane.links.replaceChildren();
  pane.recordContent.textContent = item ? '正在读取记录…' : '';
  showPane(pane);
  updateDeltaScorecard();
  if (!item) return;
  makeLinks(pane, item);
  loadRecords(pane, item, generation);
  loadView(pane);
}

function setCurtainRatio(next) {
  curtainRatio = Math.max(0.05, Math.min(0.95, next));
  const pct = (curtainRatio * 100).toFixed(2) + '%';
  workspace.style.setProperty('--curtain-pct', pct);
  curtainDivider.setAttribute('aria-valuenow', String(Math.round(curtainRatio * 100)));
}

function setBlinkSide(side) {
  blinkActiveSide = side === 'right' ? 'right' : 'left';
  for (const pane of panes) {
    pane.root.dataset.blinkHidden = String(pane.key !== blinkActiveSide);
  }
  for (const btn of blinkButtons) {
    const active = btn.dataset.blinkSide === blinkActiveSide;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  }
  // Ensure camera stays synced onto active visible side
  if (rig.locked) rig.syncFrom(blinkActiveSide === 'left' ? 'right' : 'left');
}

function applyOverlayMix() {
  const v = Number(overlayMix.value) / 100; // 0 = mostly A, 1 = mostly B
  workspace.style.setProperty('--overlay-a-opacity', (1 - v * 0.72).toFixed(2));
  workspace.style.setProperty('--overlay-b-opacity', (0.28 + v * 0.72).toFixed(2));
}

function setLayout(nextLayout) {
  const prev3D = is3DLayout(layout);
  const prev2D = is2DLayout(layout);
  layout = nextLayout;
  shell.dataset.layout = layout;

  for (const button of modeButtons) {
    const active = button.dataset.layout === layout;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  }

  const now3D = is3DLayout(layout);
  const now2D = is2DLayout(layout);

  fitTools.hidden = !now3D;
  curtainDivider.hidden = layout !== 'curtain';
  blinkBar.hidden = layout !== 'blink';
  overlayBar.hidden = layout !== 'pattern-overlay';
  postureToggleBtn.hidden = !now3D;
  if (!now3D && posturesOpen) {
    posturesOpen = false;
    postureDrawer.hidden = true;
    postureToggleBtn.setAttribute('aria-expanded', 'false');
    motion.setVisible(false);
  }

  if (layout === 'curtain') {
    // Curtain wipe requires locked cameras so both mannequins overlap pixel-for-pixel.
    if (!rig.locked) {
      rig.setLocked(true);
      lockBtn.classList.add('is-active');
      lockBtn.setAttribute('aria-pressed', 'true');
    }
    setCurtainRatio(curtainRatio);
  }

  if (layout === 'blink') {
    setBlinkSide(blinkActiveSide);
  } else {
    for (const pane of panes) delete pane.root.dataset.blinkHidden;
  }

  for (const pane of panes) {
    showPane(pane);
    loadView(pane);
    if (now2D && pane.patternState === 'ready') {
      applyPatternImage(pane);
    }
  }

  if (now3D) {
    requestAnimationFrame(() => {
      if (!prev3D || !hasFramedInitial) framePair(true);
      else rig.resizePreserveCamera();
      updateDeltaScorecard();
    });
  } else if (now2D && !prev2D) {
    synced2D.reset();
    updateDeltaScorecard();
  }
}

// Draggable Split-Curtain Divider interactions
{
  let draggingCurtain = false;
  const updateFromClientX = (clientX) => {
    const rect = workspace.getBoundingClientRect();
    if (!rect.width) return;
    setCurtainRatio((clientX - rect.left) / rect.width);
  };
  curtainDivider.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    draggingCurtain = true;
    curtainDivider.setPointerCapture?.(e.pointerId);
    updateFromClientX(e.clientX);
  });
  curtainDivider.addEventListener('pointermove', (e) => {
    if (!draggingCurtain) return;
    updateFromClientX(e.clientX);
  });
  const endCurtain = () => { draggingCurtain = false; };
  curtainDivider.addEventListener('pointerup', endCurtain);
  curtainDivider.addEventListener('pointercancel', endCurtain);
  curtainDivider.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') setCurtainRatio(curtainRatio - 0.03);
    else if (e.key === 'ArrowRight') setCurtainRatio(curtainRatio + 0.03);
  });
}

async function start() {
  const response = await fetch('/api/state', { cache: 'no-store' });
  if (!response.ok) throw new Error('无法读取成衣版本');
  const state = await response.json();
  const items = [...(state.items || []), ...(state.quarantined_items || [])].filter((item) => item.disk?.exists);
  const byId = new Map(items.map((item) => [item.id, item]));
  motion.items = byId;
  const url = new URL(location.href);
  const [left, right] = panes;

  function updatePair(writeUrl = true) {
    if (panes.some((pane) => pane.item !== (byId.get(pane.select.value) || null))) motion.reset();
    for (const [pane, other] of [[left, right], [right, left]]) {
      for (const option of pane.select.options) {
        option.disabled = Boolean(option.value && option.value === other.select.value);
      }
      selectItem(pane, byId.get(pane.select.value) || null);
      if (writeUrl) {
        if (pane.select.value) url.searchParams.set(pane.key, pane.select.value);
        else url.searchParams.delete(pane.key);
      }
    }
    swapBtn.disabled = !left.item || !right.item;
    motion.refresh();
    if (writeUrl) {
      if (items.length >= 2) message.textContent = '';
      history.replaceState(null, '', url);
    }
  }

  for (const pane of panes) {
    pane.select.add(new Option('选择版本', ''));
    for (const item of items) pane.select.add(new Option(fileLabel(item), item.id));
    pane.select.disabled = !items.length;
    pane.select.addEventListener('change', () => updatePair());
  }

  const requestedLeft = url.searchParams.get('left');
  const requestedRight = url.searchParams.get('right');
  const requestedLayout = url.searchParams.get('layout');
  left.select.value = (requestedLeft && byId.has(requestedLeft) ? requestedLeft : items[0]?.id) || '';
  const defaultRight = items.find((item) => item.id !== left.select.value)?.id || '';
  right.select.value = (requestedRight && byId.has(requestedRight) ? requestedRight : defaultRight) || '';
  if (right.select.value === left.select.value) right.select.value = '';
  updatePair(false);

  if ((requestedLeft && !byId.has(requestedLeft)) || (requestedRight && !byId.has(requestedRight))) {
    message.textContent = '链接中的版本未载入，请从列表中选择。';
  } else if (items.length < 2) {
    message.textContent = '当前仅载入 1 个版本，载入至少 2 个版本即可并排对比。';
  } else {
    message.textContent = '';
  }

  if (requestedLayout && ['side', 'curtain', 'blink', 'pattern', 'pattern-overlay'].includes(requestedLayout)) {
    setLayout(requestedLayout);
  }

  swapBtn.addEventListener('click', () => {
    const oldLeft = left.select.value;
    left.select.value = right.select.value;
    right.select.value = oldLeft;
    updatePair();
  });
}

// Mode & Dock Event Bindings
for (const button of modeButtons) {
  button.addEventListener('click', () => setLayout(button.dataset.layout));
}

for (const button of blinkButtons) {
  button.addEventListener('click', () => setBlinkSide(button.dataset.blinkSide));
}

overlayMix.addEventListener('input', applyOverlayMix);
reset2dBtn.addEventListener('click', () => synced2D.reset());

postureToggleBtn.addEventListener('click', () => {
  posturesOpen = !posturesOpen;
  postureDrawer.hidden = !posturesOpen;
  postureToggleBtn.setAttribute('aria-expanded', String(posturesOpen));
  postureToggleBtn.classList.toggle('is-active', posturesOpen);
  motion.setVisible(posturesOpen);
  requestAnimationFrame(() => rig.resizePreserveCamera());
});

for (const button of mapButtons) {
  button.addEventListener('click', () => {
    shade = button.dataset.map;
    for (const option of mapButtons) {
      const active = option === button;
      option.classList.toggle('is-active', active);
      option.setAttribute('aria-pressed', String(active));
    }
    panes.forEach(updateShade);
  });
}

for (const button of camButtons) {
  button.addEventListener('click', () => {
    cameraPreset = button.dataset.camera;
    for (const b of camButtons) b.classList.toggle('is-active', b === button);
    framePair(false);
  });
}

lockBtn.addEventListener('click', () => {
  const next = !rig.locked;
  rig.setLocked(next);
  lockBtn.classList.toggle('is-active', next);
  lockBtn.setAttribute('aria-pressed', String(next));
  lockBtn.textContent = next ? '锁机位' : '独立机位';
});

alignBtn.addEventListener('click', () => {
  const next = !rig.aligned;
  rig.setAligned(next);
  alignBtn.classList.toggle('is-active', next);
  alignBtn.setAttribute('aria-pressed', String(next));
});

avatarBtn.addEventListener('click', async () => {
  showAvatar = !showAvatar;
  avatarBtn.classList.toggle('is-active', showAvatar);
  avatarBtn.setAttribute('aria-pressed', String(showAvatar));
  await Promise.all(panes.map(updateAvatar));
  rig.refreshAnchors();
});

wireBtn.addEventListener('click', () => {
  showWire = !showWire;
  wireBtn.classList.toggle('is-active', showWire);
  wireBtn.setAttribute('aria-pressed', String(showWire));
  panes.forEach(syncMeshOverlays);
});

outlinesBtn.addEventListener('click', () => {
  showOutlines = !showOutlines;
  outlinesBtn.classList.toggle('is-active', showOutlines);
  outlinesBtn.setAttribute('aria-pressed', String(showOutlines));
  panes.forEach(syncMeshOverlays);
});

spinBtn.addEventListener('click', () => {
  spinOn = !spinOn;
  spinBtn.classList.toggle('is-active', spinOn);
  spinBtn.setAttribute('aria-pressed', String(spinOn));
  rig.setSpin(spinOn);
});

lightBtn.addEventListener('click', () => {
  lightIdx = (lightIdx + 1) % LIGHT_CYCLE.length;
  const cur = LIGHT_CYCLE[lightIdx];
  lightBtn.textContent = cur.label;
  lightBtn.dataset.light = cur.id;
  rig.setLighting(cur.id);
});

exportBtn.addEventListener('click', () => {
  const [left, right] = panes;
  if (left.fitState !== 'ready' || right.fitState !== 'ready') return;
  left.engine.renderNow();
  right.engine.renderNow();
  const labelA = left.item ? fileLabel(left.item) : 'A';
  const labelB = right.item ? fileLabel(right.item) : 'B';
  const activeMapLabel = mapButtons.find((b) => b.dataset.map === shade)?.textContent || shade;
  exportComparisonPng({
    canvasA: left.canvas,
    canvasB: right.canvas,
    labelA,
    labelB,
    subtitle: `${activeMapLabel} · ${cameraPreset}`,
    layout: layout === 'curtain' ? 'curtain' : 'split',
    curtainRatio,
    filename: `compare-${labelA}-vs-${labelB}.png`.replace(/[^\w\u4e00-\u9fa5.-]+/g, '_'),
  });
});

// Keyboard Shortcuts for Pro Patternmakers & Designers
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') return;
  const k = e.key.toLowerCase();
  const camMap = { '1': 'front', '2': 'back', '3': 'left', '4': 'right', '5': 'three-quarter' };
  if (camMap[k] && is3DLayout()) {
    cameraPreset = camMap[k];
    for (const b of camButtons) b.classList.toggle('is-active', b.dataset.camera === cameraPreset);
    framePair(false);
  } else if (k === 'r' && is3DLayout()) {
    framePair(false);
  } else if (k === 'l' && is3DLayout()) {
    lockBtn.click();
  } else if (k === 'x' && !swapBtn.disabled) {
    swapBtn.click();
  } else if (k === 'a' && is3DLayout()) {
    avatarBtn.click();
  } else if (k === 'w' && is3DLayout()) {
    wireBtn.click();
  } else if (k === 'o' && is3DLayout()) {
    outlinesBtn.click();
  } else if (k === 'e' && !exportBtn.disabled) {
    exportBtn.click();
  } else if (e.key === ' ' && layout === 'blink') {
    e.preventDefault();
    setBlinkSide(blinkActiveSide === 'left' ? 'right' : 'left');
  } else if (is3DLayout()) {
    const shadeMap = { m: 'textured', f: 'fit', c: 'pressure', t: 'stress', s: 'strain', g: 'airgap', k: 'wrinkle' };
    if (shadeMap[k]) {
      const btn = mapButtons.find((b) => b.dataset.map === shadeMap[k]);
      btn?.click();
    }
  }
});

// Preserve user camera on window resize (NEVER wipe zoom/orbit!)
new ResizeObserver(() => {
  if (is3DLayout()) rig.resizePreserveCamera();
}).observe(grid);

// Clean inspection handle for verification & automation
window.__COMPARE_STUDIO__ = {
  rig,
  panes,
  getLayout: () => layout,
  setLayout,
  setCurtainRatio,
  setBlinkSide,
  framePair,
  getDelta: () => computeCompareDelta(panes[0]?.engine, panes[1]?.engine),
  getCameras: () => panes.map((p) => p.engine ? {
    key: p.key,
    pos: p.engine.camera.position.toArray(),
    target: p.engine.controls.target.toArray(),
    anchor: rig.entries.get(p.key)?.anchor?.toArray() || null,
  } : null),
};

start().catch(() => {
  message.textContent = '无法读取成衣版本，请刷新本页。';
});
