import { Studio3DEngine } from '/public/studio3d.js';
import { garmentFile, readConstruction, renderConstruction } from '/public/comparison_records.js';
import { ComparePostures } from '/public/compare_postures.js';
import { queryPosedCapsulesDistance } from '/shared/posture_video_studio.js';

const modeButtons = [...document.querySelectorAll('#compare-modes button')];
const fitTools = document.getElementById('compare-fit-tools');
const mapBar = document.getElementById('compare-maps');
const mapButtons = [...mapBar.querySelectorAll('button')];
const avatar = document.getElementById('compare-avatar');
const wire = document.getElementById('compare-wire');
const outlines = document.getElementById('compare-outlines');
const swap = document.getElementById('compare-swap');
const message = document.getElementById('compare-message');
const grid = document.getElementById('compare-panes');
const template = document.getElementById('compare-pane');

let mode = 'fit';
let shade = 'textured';
let cameraPreset = 'front';
let copyingCamera = false;

const panes = [['left', '左'], ['right', '右']].map(([key, side]) => {
  const root = template.content.firstElementChild.cloneNode(true);
  const find = (selector) => root.querySelector(selector);
  root.dataset.side = key;
  find('.compare-side').textContent = side;
  const select = find('select');
  select.setAttribute('aria-label', side + '侧版本');
  const records = find('.compare-records');
  const recordButton = find('.compare-record-button');
  records.id = 'compare-records-' + key;
  recordButton.setAttribute('popovertarget', records.id);
  recordButton.setAttribute('aria-label', side + '侧版本记录');
  grid.append(root);
  return {
    key, root, select, records, recordButton, recordTitle: records.querySelector('h2'),
    fit: find('.compare-fit'), canvas: find('canvas'),
    pattern: find('.compare-pattern'), image: find('img'),
    placeholder: find('.compare-placeholder'), links: find('.compare-links'),
    recordContent: find('.compare-record-content'), mapStatus: find('.compare-map-status'),
    probe: find('.compare-probe'), legend: find('.compare-legend'),
    engine: null, item: null, generation: 0, mapRequest: 0,
    fitState: 'idle', patternState: 'idle',
  };
});

const motion = new ComparePostures({
  panes,
  reframe: () => framePair(false),
});

function fileLabel(item) {
  return (item.display_spu || item.spu) + (item.scope === 'quarantine' ? ' · 隔离档案' : '');
}

function copyCamera(source) {
  if (copyingCamera || source.fitState !== 'ready' || mode !== 'fit') return;
  const target = panes.find((pane) => pane !== source && pane.fitState === 'ready');
  if (!target) return;
  copyingCamera = true;
  try {
    target.engine.camera.position.copy(source.engine.camera.position);
    target.engine.controls.target.copy(source.engine.controls.target);
    target.engine.controls.update();
    target.engine.requestRender();
  } finally {
    copyingCamera = false;
  }
}

function framePair(resize = true) {
  if (mode !== 'fit') return;
  const ready = panes.filter((pane) => pane.fitState === 'ready');
  if (!ready.length) return;
  if (resize) {
    for (const pane of ready) pane.engine.resize();
  }
  const box = ready[0].engine.getActiveBoundingBox();
  for (const pane of ready.slice(1)) box.union(pane.engine.getActiveBoundingBox());
  if (ready.some((pane) => pane.root.dataset.posture !== '00')) {
    box.expandByScalar((box.max.y - box.min.y) * 0.07);
  }
  // Both panes frame the same world-space bounds, including on narrow screens.
  const aspect = Math.min(...ready.map((pane) => pane.engine.camera.aspect));
  ready[0].engine.focusCameraOnBox(box, cameraPreset, aspect);
  copyCamera(ready[0]);
}

function showPane(pane) {
  const viewState = mode === 'fit' ? pane.fitState : pane.patternState;
  pane.root.dataset.viewState = viewState;
  pane.fit.hidden = mode !== 'fit' || viewState !== 'ready';
  pane.pattern.hidden = mode !== 'pattern' || viewState !== 'ready';
  const status = {
    idle: '请选择版本。',
    loading: mode === 'fit' ? '正在载入 3D…' : '正在载入 DXF…',
    missing: mode === 'fit' ? '这版缺少试穿网格。' : '这版缺少 DXF 纸样。',
    error: mode === 'fit' ? '无法显示这版的 3D 试穿。' : '无法显示这版的 DXF 纸样。',
  };
  pane.placeholder.textContent = status[viewState] || '';
  pane.placeholder.hidden = viewState === 'ready';
}

function scalePatterns() {
  const ready = panes.filter((pane) => pane.patternState === 'ready');
  const scale = Math.min(...ready.map((pane) => pane.patternScale));
  for (const pane of ready) pane.image.style.transform = 'scale(' + scale / pane.patternScale + ')';
}

async function loadPattern(pane, item, generation) {
  try {
    const response = await fetch('/api/dxf/svg?' + new URLSearchParams({ id: item.id, compact: '1' }));
    if (!response.ok) throw new Error('DXF 读取失败');
    const svg = await response.text();
    if (pane.generation !== generation) return;
    const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
    const scale = Number(root.getAttribute('data-px-per-mm'));
    if (!Number.isFinite(scale) || scale <= 0) throw new Error('DXF 图幅缺少比例');
    pane.patternScale = scale;
    const svgUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    pane.image.src = svgUrl;
    try {
      await pane.image.decode();
    } finally {
      URL.revokeObjectURL(svgUrl);
    }
    if (pane.generation === generation) pane.patternState = 'ready';
  } catch {
    if (pane.generation === generation) pane.patternState = 'error';
  }
  showPane(pane);
  scalePatterns();
}

async function loadView(pane) {
  const item = pane.item;
  const generation = pane.generation;
  if (!item) return;
  if (mode === 'pattern' && pane.patternState === 'idle') {
    pane.patternState = item.disk.has_dxf ? 'loading' : 'missing';
    showPane(pane);
    if (pane.patternState === 'loading') await loadPattern(pane, item, generation);
  } else if (mode === 'fit' && pane.fitState === 'idle') {
    pane.fitState = item.disk.has_obj ? 'loading' : 'missing';
    showPane(pane);
    motion.refresh();
    if (pane.fitState === 'missing') return;
    try {
      if (!pane.engine) {
        pane.engine = new Studio3DEngine({
          canvas: pane.canvas,
          wrap: pane.fit,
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
        pane.engine.controls.enableDamping = false;
        pane.engine.controls.addEventListener('start', () => motion.useManualCamera());
        pane.engine.controls.addEventListener('change', () => copyCamera(pane));
      }
      pane.engine.wantAvatar = avatar.checked;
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
      framePair();
      syncMeshOverlays(pane);
      updateAvatar(pane);
      updateShade(pane);
    }
  }
}

async function updateAvatar(pane) {
  if (!pane.engine) return;
  const engine = pane.engine;
  engine.wantAvatar = avatar.checked;
  if (pane.fitState !== 'ready') return;
  if (avatar.checked && !engine.avatarLoadedForId) await engine.loadAvatarData(true);
  engine.avatarGroup.visible = avatar.checked && engine.avatarLoadedForId === pane.item?.id;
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

  engine.avatarGroup.visible = avatar.checked && engine.avatarLoadedForId === pane.item?.id;
  engine.requestRender();
  pane.root.dataset.mapState = applied ? 'ready' : 'unavailable';
  pane.root.dataset.activeMap = engine.shadeMode;
  pane.mapStatus.textContent = applied ? '' : (engine.currentMeta?.hasAvatar ? '图层不可用' : '缺少人台');
  pane.mapStatus.hidden = applied;
}

function syncMeshOverlays(pane) {
  if (pane.fitState !== 'ready') return;
  const { engine } = pane;
  if (engine.wireframeOn !== wire.checked) engine.toggleWireframe();
  if (engine.outlinesOn !== outlines.checked) engine.toggleOutlines();
}

function makeLinks(pane, item) {
  const links = [];
  const [scope, spu] = item.id.split(':');
  const garment = document.createElement('a');
  garment.href = '/garment/' + encodeURIComponent(spu) + '?' + new URLSearchParams({ scope });
  garment.textContent = '打开本版';
  links.push(garment);
  for (const [file, label] of [[item.disk.dxf_file, 'DXF'], [item.disk.zprj_file, 'CLO3D 工程']]) {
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
  pane.root.dataset.posture = '00';
  delete pane.root.dataset.activeMap;
  delete pane.root.dataset.mapState;
  if (pane.engine) {
    motion.forget(pane.engine);
    pane.engine.activeLoadToken++;
    pane.engine.clearGarment();
    pane.engine.clearAvatar();
  }
  pane.image.removeAttribute('src');
  scalePatterns();
  pane.recordButton.disabled = !item;
  pane.records.hidePopover?.();
  pane.recordTitle.textContent = pane.select.selectedOptions[0]?.textContent || '';
  pane.links.replaceChildren();
  pane.recordContent.textContent = item ? '正在读取本版记录…' : '';
  showPane(pane);
  if (!item) return;
  makeLinks(pane, item);
  loadRecords(pane, item, generation);
  loadView(pane);
}

function setMode(next) {
  mode = next;
  for (const button of modeButtons) {
    const active = button.dataset.mode === mode;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  }
  fitTools.hidden = mode !== 'fit';
  mapBar.hidden = mode !== 'fit';
  motion.setVisible(mode === 'fit');
  for (const pane of panes) {
    showPane(pane);
    loadView(pane);
  }
  framePair();
}

async function start() {
  const response = await fetch('/api/state', { cache: 'no-store' });
  if (!response.ok) throw new Error('无法读取成衣版本');
  const state = await response.json();
  const items = [...state.items, ...state.quarantined_items].filter((item) => item.disk?.exists);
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
    swap.disabled = !left.item || !right.item;
    motion.refresh();
    if (writeUrl) {
      if (items.length >= 2) message.textContent = '';
      history.replaceState(null, '', url);
    }
    framePair();
  }

  for (const pane of panes) {
    pane.select.add(new Option('选择版本', ''));
    for (const item of items) pane.select.add(new Option(fileLabel(item), item.id));
    pane.select.disabled = !items.length;
    pane.select.addEventListener('change', () => updatePair());
  }
  const requestedLeft = url.searchParams.get('left');
  const requestedRight = url.searchParams.get('right');
  left.select.value = (requestedLeft ?? items[0]?.id) || '';
  right.select.value = (requestedRight ?? (items.length === 2
    ? items.find((item) => item.id !== left.select.value).id : '')) || '';
  if (right.select.value === left.select.value) right.select.value = '';
  updatePair(false);

  if ((requestedLeft && !byId.has(requestedLeft)) || (requestedRight && !byId.has(requestedRight))) {
    message.textContent = '链接中的版本未载入。请从列表中选择。';
  } else if (requestedLeft && requestedLeft === requestedRight) {
    message.textContent = '请选择两个不同的版本。';
  } else {
    message.textContent = items.length < 2 ? '请在同一个 Lite Viewer 中载入至少两个试穿版本。' : '';
  }

  swap.addEventListener('click', () => {
    const oldLeft = left.select.value;
    left.select.value = right.select.value;
    right.select.value = oldLeft;
    updatePair();
  });
}

for (const button of modeButtons) button.addEventListener('click', () => setMode(button.dataset.mode));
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
for (const button of fitTools.querySelectorAll('[data-camera]')) {
  button.addEventListener('click', () => {
    cameraPreset = button.dataset.camera;
    framePair();
  });
}
avatar.addEventListener('change', () => panes.forEach(updateAvatar));
for (const input of [wire, outlines]) input.addEventListener('change', () => panes.forEach(syncMeshOverlays));
new ResizeObserver(() => framePair()).observe(grid);

start().catch(() => {
  message.textContent = '无法读取成衣版本。请刷新本页。';
});
