import { Studio3DEngine } from '/public/studio3d.js';
import { SyncedCompareRig, computeCompareDelta, exportComparisonPng } from '/public/compare_rig.js';
import { DxfCadViewer, bindEtOpen } from '/public/dxf_cad_viewer.js';
import { PostureVideoStudio, queryPosedCapsulesDistance } from '/shared/posture_video_studio.js';
import { renderDimensionsPanel } from '/shared/dimensions_panel.js';
import { createReferencePhotos } from '/shared/reference_photos.js';

const cadViewer = new DxfCadViewer(document.getElementById('pattern-sheet'));
const assetUrl = (u) => (typeof window.__CLO_ASSET_URL__ === 'function' ? window.__CLO_ASSET_URL__(u) : u);
const isBakedOffline = () => Boolean(window.__CLO_BAKED__);
// Match the baker's urllib.parse.quote(..., safe='') for embedded routes.
const encodeRouteSegment = (value) => encodeURIComponent(value)
  .replace(/[!'()*]/g, (ch) => '%' + ch.charCodeAt(0).toString(16).toUpperCase());

const state = {
  payload: null,
  filter: isBakedOffline() ? 'all' : 'pass_first',
  list: [],
  currentIdx: 0,
  currentId: null,
  refMode: 'overview',
  roleMode: window.location.pathname.startsWith('/designer/') ? 'designer' : 'patternmaker',
  specData: null,
  specDraft: {},
  specFocusSlot: null,
  specSeq: 0,
  specSaving: false,
  specStatusMsg: '',
  galleryCat: 'pass',
  galleryQuery: '',
  lightboxItems: [],
  lightboxIdx: 0,
  dimSeq: 0,
};

const abSection = document.getElementById('section-ab-compare');
const abGrid = document.getElementById('ab-compare-grid');
const abLink = document.getElementById('btn-ab-compare');
const abSpin = document.getElementById('ab-spin');
const abLock = document.getElementById('ab-lock');
const abAvatar = document.getElementById('ab-avatar');
const abExport = document.getElementById('ab-export');
const abDelta = document.getElementById('ab-delta');
const abMapBar = document.getElementById('ab-map-bar');
const navCompareLink = document.getElementById('nav-compare-link');
const abRig = new SyncedCompareRig({ aligned: true, locked: true });
const ab = {
  group: null,
  items: [],
  views: [],
  visible: false,
  loading: false,
  box: null,
  shade: 'textured',
  camera: 'front',
  showAvatar: true,
};

const engine = new Studio3DEngine({
  queryPosedCapsulesDistance,
  canvas: document.getElementById('viewport'),
  wrap: document.getElementById('viewport-wrap'),
  toast: document.getElementById('status-toast'),
  probeBadge: document.getElementById('probe-badge'),
  legendCard: document.getElementById('legend-card'),
  legendTitle: document.getElementById('legend-title'),
  legendBar: document.getElementById('legend-bar'),
  legendTicks: document.getElementById('legend-ticks'),
  legendStats: document.getElementById('legend-stats'),
  selShade: document.getElementById('sel-shade'),
  btnAvatar: document.getElementById('btn-avatar'),
  btnUnfold: document.getElementById('btn-unfold'),
  btnWind: document.getElementById('btn-wind'),
  btnSpin: document.getElementById('btn-spin'),
  btnWire: document.getElementById('btn-wire'),
  btnOutline: document.getElementById('btn-outline'),
  slMorph: document.getElementById('sl-morph'),
  valMorph: document.getElementById('val-morph'),
  slExplode: document.getElementById('sl-explode'),
  valExplode: document.getElementById('val-explode'),
  slWind: document.getElementById('sl-wind'),
  valWind: document.getElementById('val-wind'),
  selLight: document.getElementById('sel-light'),
  selColorway: document.getElementById('sel-colorway'),
  colorwayWrap: document.getElementById('colorway-wrap'),
  physicsSummary: document.getElementById('physics-summary'),
  selectedPanel: document.getElementById('selected-panel'),
  selectedInfo: document.getElementById('selected-info'),
  pieceCount: document.getElementById('piece-count'),
  pieceList: document.getElementById('piece-list'),
  btnSoloPiece: document.getElementById('btn-solo-piece'),
  btnFocusPiece: document.getElementById('btn-focus-piece'),
  btnClearSel: document.getElementById('btn-clear-sel'),
  btnShowAll: document.getElementById('btn-show-all'),
  btnExportGlb: document.getElementById('btn-export-glb'),
});

const postureStudio = new PostureVideoStudio({
  mountEl: document.getElementById('posture-studio-mount'),
  viewportWrapEl: document.getElementById('viewport-wrap'),
  theme: 'light',
  floating: false,
  engineName: 'CLO3D',
  adapter: { getSceneContext: () => engine.getSceneContext() },
});
engine.onGarmentLoaded = () => postureStudio.onGarmentChanged();

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

function fmtNote(val) {
  if (val == null) return '';
  if (typeof val === 'string') return val;
  if (Array.isArray(val)) return val.map(fmtNote).filter(Boolean).join(' / ');
  if (typeof val === 'object') {
    return Object.entries(val)
      .map(([k, v]) => `${k}: ${fmtNote(v)}`)
      .join(' · ');
  }
  return String(val);
}

function fmtElapsedZh(iso) {
  if (!iso) return '刚刚';
  const diffS = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  const mins = Math.floor(diffS / 60);
  const secs = diffS % 60;
  return mins > 0 ? `${mins} 分 ${secs} 秒` : `${secs} 秒`;
}

function statusInfoZh(it) {
  if (oracleCode(it) === 'SEAMING_INVALID_RETRY_BOT2') return { text: '仅供车胚排查', cls: 'is-fail' };
  if (it.status === 'verified_pass') return { text: '已验收', cls: '' };
  if (it.status === 'simulated') return { text: '已仿真', cls: '' };
  if (it.status === 'running') return { text: '制作中', cls: 'is-run' };
  if (it.status === 'quarantined') return { text: '已隔离', cls: 'is-warn' };
  if (it.status === 'failed') return { text: '异常中断', cls: 'is-fail' };
  return { text: '待制作', cls: 'is-pend' };
}

function categoryZh(it) {
  if (it.category_zh) return it.category_zh;
  if (it.category_en === 'long_sleeve_tshirt') return '长袖T恤';
  if (it.category_en === 'short_sleeve_tshirt') return '短袖T恤';
  return '上衣款式';
}

function roundLabelZh(it) {
  if (it.round === 'SINGLE') return '单款展台';
  if (it.round === 'R1-Q') return '第一批隔离';
  if (it.round === 'R1') return '第一批';
  if (/^R\d+$/.test(it.round || '')) return `第 ${it.round.slice(1)} 轮`;
  return '队列中';
}

function fabricLabelZh(raw) {
  const s = fmtNote(raw).replaceAll('.zfab', '');
  if (!s) return '暂无';
  if (/jersey/i.test(s)) return '针织汗布 (Jersey)';
  if (/rib/i.test(s)) return '罗纹针织 (Rib)';
  if (/interlock/i.test(s)) return '双面针织 (Interlock)';
  if (/cotton/i.test(s)) return '棉质面料';
  return s;
}

function buildFilteredList() {
  const d = state.payload;
  if (!d) return [];
  let arr = [];
  if (state.filter === 'quarantine') {
    arr = [...(d.quarantined_items || [])];
  } else {
    arr = [...(d.items || [])];
    if (state.filter === 'pass_first') {
      arr = arr.filter((x) => x.status === 'verified_pass' || x.status === 'simulated');
      arr.sort((a, b) => (a.thread_group === 'resume' ? 0 : 1) - (b.thread_group === 'resume' ? 0 : 1) || (a.order - b.order));
    } else if (state.filter === 'running') {
      arr = arr.filter((x) => x.status === 'running');
    } else if (state.filter === 'original') {
      arr = arr.filter((x) => x.thread_group === 'original');
      arr.sort((a, b) => (a.disk?.has_obj ? 0 : 1) - (b.disk?.has_obj ? 0 : 1) || (a.order - b.order));
    } else if (state.filter === 'resume') {
      arr = arr.filter((x) => x.thread_group === 'resume');
      const rank = { running: 0, verified_pass: 1, failed: 2, pending: 3 };
      arr.sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9) || (a.order - b.order));
    } else if (state.filter === 'failed') {
      arr = arr.filter((x) => x.status === 'failed');
    } else if (!isBakedOffline()) {
      const rank = { verified_pass: 0, running: 1, failed: 2, pending: 3 };
      arr.sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9) || (a.order - b.order));
    }
  }
  state.list = arr;
  return arr;
}

function syncTopNav() {
  const d = state.payload;
  if (!d) return;
  const st = d.counts.by_status || {};
  const bt = d.counts.by_thread || {};
  const passN = (st.verified_pass || 0) + (st.simulated || 0);
  const totalN = d.counts.total || 0;
  const isSingle = d.mode === 'single_garment' || (totalN <= 1 && (d.counts.quarantined || 0) === 0);

  document.getElementById('nav-progress').textContent = isSingle ? '单件 3D 展台' : `已成衣 ${passN}/${totalN}`;

  document.getElementById('btn-open-gallery').classList.toggle('hidden', isSingle);
  document.getElementById('scope-filter').classList.toggle('hidden', isSingle);
  document.getElementById('spu-jump').classList.toggle('hidden', isSingle);
  document.getElementById('btn-prev').classList.toggle('hidden', isSingle);
  document.getElementById('btn-next').classList.toggle('hidden', isSingle);

  const sf = document.getElementById('scope-filter');
  sf.options[0].textContent = `已成衣 (${passN})`;
  sf.options[1].textContent = `制作中 (${st.running || 0})`;
  sf.options[2].textContent = `第一批 (${bt.original || 0})`;
  sf.options[3].textContent = `续做批 (${bt.resume || 0})`;
  sf.options[4].textContent = `隔离档案 (${d.counts.quarantined || 0})`;
  sf.options[5].textContent = `异常款式 (${st.failed || 0})`;
  sf.options[6].textContent = `全部款式 (${totalN})`;
  sf.value = state.filter;

  const picker = document.getElementById('garment-picker');
  picker.innerHTML = state.list.map((it, i) => {
    const tag = categoryZh(it).replace('T恤', '');
    return `<option value="${i}">#${esc(it.order ?? '?')} ${esc(it.spu)} · ${esc(it.review?.variant || tag)}</option>`;
  }).join('');

  if (state.list.length && state.currentIdx >= 0 && state.currentIdx < state.list.length) {
    picker.value = String(state.currentIdx);
  }
  document.getElementById('btn-prev').disabled = state.currentIdx <= 0;
  document.getElementById('btn-next').disabled = state.currentIdx >= state.list.length - 1;

  const running = d.running_tasks || [];
  const runBtn = document.getElementById('btn-running-jump');
  if (running.length > 0) {
    const first = running[0];
    runBtn.classList.remove('hidden');
    runBtn.dataset.jumpId = first.id;
    runBtn.innerHTML = `<span class="status-dot is-run"></span><span>制作中 ${esc(first.spu)}</span>`;
  } else {
    runBtn.classList.add('hidden');
  }
}

function designPhotos(it) {
  const spu = encodeURIComponent(it.spu);
  return (it.design_image_ids || []).map((id) => {
    const [view, index] = id.split('-');
    const src = `/ref/${spu}/${encodeURIComponent(id)}`;
    return {
      src: assetUrl(src),
      thumb: assetUrl(`${src}?w=640`),
      label: `${view === 'front' ? '正面组' : '背面组'} · 原图 ${index}`,
    };
  });
}

function buildLightboxDeck(it) {
  const scope = it.scope || 'active';
  const spuEnc = encodeURIComponent(it.spu);
  const disk = it.disk || {};
  const deck = [];

  if (it.has_ref_front) {
    deck.push({ src: assetUrl(`/ref/${spuEnc}/front`), label: `${it.spu} · 设计图正面` });
  }
  if (it.has_ref_back) {
    deck.push({ src: assetUrl(`/ref/${spuEnc}/back`), label: `${it.spu} · 设计图背面` });
  }
  const confirmedSpec = (state.specData && state.specData.spu === it.spu)
    ? (state.specData.confirmed_set?.images || [])
    : [];
  for (const img of confirmedSpec) {
    deck.push({ src: assetUrl(img.url), label: `${it.spu} · 定稿图集 · ${img.label}` });
  }
  if (disk.has_comparison) {
    deck.push({ src: assetUrl(`/files/${scope}/${spuEnc}/comparison_front_back.png`), label: `${it.spu} · 正背对照图` });
  }
  if (disk.has_dxf) {
    deck.push({ src: assetUrl(`/api/dxf/svg?id=${encodeURIComponent(it.id)}`), label: `${it.spu} · 二维净样纸样蓝图` });
  } else if (disk.has_pattern) {
    deck.push({ src: assetUrl(`/files/${scope}/${spuEnc}/pattern_2d.png`), label: `${it.spu} · 二维纸样` });
  }

  const renders = disk.renders || {};
  const viewDefs = [
    ['front', '成衣正面'],
    ['q_left', '成衣左前'],
    ['left', '成衣左侧'],
    ['back', '成衣背面'],
    ['q_right', '成衣右前'],
    ['right', '成衣右侧'],
  ];
  for (const [k, lbl] of viewDefs) {
    if (renders[k]) {
      deck.push({
        src: assetUrl(`/files/${scope}/${spuEnc}/${encodeURIComponent(renders[k])}`),
        label: `${it.spu} · ${lbl}`,
      });
    }
  }
  return deck;
}

function openLightbox(deck, index) {
  state.lightboxItems = deck;
  state.lightboxIdx = index;
  renderLightbox();
  const dialog = document.getElementById('lightbox');
  if (!dialog.open) dialog.showModal();
  dialog.classList.add('is-open');
}

function openLightboxBySrc(src) {
  const deck = buildLightboxDeck(state.list[state.currentIdx]);
  const idx = deck.findIndex((x) => x.src === src);
  if (idx >= 0) {
    openLightbox(deck, idx);
  } else {
    openLightbox([{ src, label: '' }], 0);
  }
}

function renderLightbox() {
  const item = state.lightboxItems[state.lightboxIdx];
  if (!item) return;
  const image = document.getElementById('lb-img');
  image.src = item.src;
  image.alt = item.label || '高清大图';
  const total = state.lightboxItems.length;
  document.getElementById('lb-caption').textContent = `${item.label} (${state.lightboxIdx + 1} / ${total})`;
  document.getElementById('lb-prev').style.visibility = total > 1 ? 'visible' : 'hidden';
  document.getElementById('lb-next').style.visibility = total > 1 ? 'visible' : 'hidden';
}

function closeLightbox() {
  const dialog = document.getElementById('lightbox');
  if (dialog.open) dialog.close();
}

function syncRoleViewUI() {
  const isDesigner = state.roleMode === 'designer';
  document.body.classList.toggle('is-designer-mode', isDesigner);
  const roleSwitch = document.getElementById('role-mode-switch');
  const hasSpec = Boolean(state.specData && state.specData.available);
  if (roleSwitch) {
    roleSwitch.classList.toggle('hidden', !hasSpec && !isDesigner);
    roleSwitch.querySelectorAll('[data-role-mode]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.roleMode === state.roleMode);
    });
  }
  const stage = document.getElementById('designer-spec-stage');
  if (stage) {
    stage.classList.toggle('hidden', !isDesigner);
  }
}

function renderDesignerSpecStage(it) {
  const stage = document.getElementById('designer-spec-stage');
  if (!stage) return;
  syncRoleViewUI();
  if (state.roleMode !== 'designer') return;

  const data = state.specData;
  if (!data || data.spu !== it.spu) {
    stage.innerHTML = `<div class="dspec-tray"><p class="dspec-slot-hint">正在载入 ${esc(it.spu)} 视觉盲区图集…</p></div>`;
    return;
  }

  const slots = data.candidates || [];
  if (!slots.length) {
    stage.innerHTML = `
      <div class="dspec-tray">
        <div class="dspec-tray-head">
          <h3 style="margin:0;font-size:15px">${esc(it.spu)} 暂未配置盲区候选图</h3>
          <button class="btn-outline" type="button" id="btn-back-to-patternmaker">返回版师开版台</button>
        </div>
        <p class="dspec-slot-hint">将该款式的盲区候选图放入 <code>spec_candidates/</code> 后即可在此点图定稿。</p>
      </div>
    `;
    stage.querySelector('#btn-back-to-patternmaker')?.addEventListener('click', () => setRoleMode('patternmaker'));
    return;
  }

  const frontSrc = data.ref_front_url ? assetUrl(`${data.ref_front_url}?w=960`) : '';
  const backSrc = data.ref_back_url ? assetUrl(`${data.ref_back_url}?w=960`) : '';
  const receipt = data.confirmed_set?.receipt || null;
  const allSelected = slots.every((s) => Boolean(state.specDraft[s.id]));

  const pinsHtml = slots.map((s) => {
    const hs = s.hotspot || {};
    const x = Number.isFinite(Number(hs.x_pct)) ? Number(hs.x_pct) : 50;
    const y = Number.isFinite(Number(hs.y_pct)) ? Number(hs.y_pct) : 50;
    const activeCls = state.specFocusSlot === s.id ? 'is-active' : '';
    return `<button type="button" class="dspec-pin ${activeCls}" style="left:${x}%;top:${y}%" data-pin-slot="${esc(s.id)}" title="${esc(s.title)}">${esc(s.index)}</button>`;
  }).join('');

  const slotsHtml = slots.map((s) => {
    const chosen = state.specDraft[s.id] || '';
    const focusCls = state.specFocusSlot === s.id ? 'is-focus' : '';
    return `
      <div class="dspec-slot-card ${focusCls}" data-slot-card="${esc(s.id)}">
        <div class="dspec-slot-head">
          <h3>盲区 ${esc(s.index)} · ${esc(s.title)}</h3>
          <span class="dspec-slot-hint">${chosen ? '已选定' : '请点选一张确认效果'}</span>
        </div>
        ${s.prompt_hint ? `<p class="dspec-slot-hint" style="margin-bottom:12px">${esc(s.prompt_hint)}</p>` : ''}
        <div class="dspec-options">
          ${(s.options || []).map((opt) => {
            const selCls = chosen === opt.filename ? 'is-selected' : '';
            return `
              <button type="button" class="dspec-opt ${selCls}" data-pick-slot="${esc(s.id)}" data-pick-file="${esc(opt.filename)}">
                <img src="${esc(assetUrl(opt.thumb_url || opt.url))}" alt="${esc(opt.label)}" loading="lazy" />
                <span class="dspec-opt-label">${esc(opt.label)}</span>
                ${opt.caption ? `<span class="dspec-opt-cap">${esc(opt.caption)}</span>` : ''}
              </button>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }).join('');

  // Live assembled Design Spec Image Set preview
  const assembled = [];
  if (data.ref_front_url) {
    assembled.push({ url: assetUrl(data.ref_front_url), thumb: frontSrc, label: '01 正面原图' });
  }
  if (data.ref_back_url) {
    assembled.push({ url: assetUrl(data.ref_back_url), thumb: backSrc, label: '02 背面原图' });
  }
  slots.forEach((s, idx) => {
    const picked = (s.options || []).find((o) => o.filename === state.specDraft[s.id]);
    if (picked) {
      assembled.push({
        url: assetUrl(picked.url),
        thumb: assetUrl(picked.thumb_url || picked.url),
        label: `0${idx + 3} ${s.title} · ${picked.label}`,
      });
    }
  });

  stage.innerHTML = `
    <div class="dspec-grid">
      <div class="dspec-ref-card">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <strong style="font-size:14px">已验证爆款原图（点击红点定位盲区）</strong>
        </div>
        ${frontSrc ? `
          <div class="dspec-ref-stage">
            <img src="${esc(frontSrc)}" alt="原爆款正面图" />
            ${pinsHtml}
          </div>
        ` : ''}
        ${backSrc ? `
          <div class="dspec-ref-stage">
            <img src="${esc(backSrc)}" alt="原爆款背面图" />
          </div>
        ` : ''}
      </div>

      <div class="dspec-slots">
        ${slotsHtml}
      </div>
    </div>

    <div class="dspec-tray">
      <div class="dspec-tray-head">
        <div>
          <strong style="font-size:15px">打版规格图集预览（Design Spec Image Set · ${assembled.length} 张）</strong>
          <div class="dspec-slot-hint">选中图片与原爆款正背图组成唯一视觉交接物，无需填写任何纸样或毫米参数。</div>
        </div>
        <div style="display:flex;gap:10px;align-items:center">
          <button class="btn-outline" type="button" id="btn-go-patternmaker">去版师开版台查看</button>
          <button class="btn-primary" type="button" id="btn-confirm-spec-set" ${(!allSelected || state.specSaving) ? 'disabled' : ''}>
            ${state.specSaving ? '正在定稿保存…' : '确认定稿图集'}
          </button>
        </div>
      </div>
      <div class="dspec-tray-strip">
        ${assembled.map((tile) => `
          <div class="dspec-tray-tile" data-spec-zoom="${esc(tile.url)}" data-spec-label="${esc(tile.label)}">
            <img src="${esc(tile.thumb)}" alt="${esc(tile.label)}" />
            <span>${esc(tile.label)}</span>
          </div>
        `).join('')}
      </div>
      <div class="dspec-receipt-bar">
        <span>${state.specStatusMsg ? esc(state.specStatusMsg) : (receipt ? `已定稿 · ${esc(receipt.confirmed_at || '')} · 指纹 ${esc(String(receipt.set_sha256 || '').slice(0, 12))}` : '尚未提交定稿，点选全部盲区后点击右侧按钮确认。')}</span>
      </div>
    </div>
  `;

  stage.querySelectorAll('[data-pin-slot]').forEach((pin) => {
    pin.addEventListener('click', () => {
      state.specFocusSlot = pin.dataset.pinSlot;
      renderDesignerSpecStage(it);
      stage.querySelector(`[data-slot-card="${CSS.escape(state.specFocusSlot)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  });

  stage.querySelectorAll('[data-pick-slot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.specDraft[btn.dataset.pickSlot] = btn.dataset.pickFile;
      state.specFocusSlot = btn.dataset.pickSlot;
      state.specStatusMsg = '';
      renderDesignerSpecStage(it);
    });
  });

  stage.querySelectorAll('[data-spec-zoom]').forEach((tile) => {
    tile.addEventListener('click', () => {
      openLightbox([{ src: tile.dataset.specZoom, label: tile.dataset.specLabel || '' }], 0);
    });
  });

  stage.querySelector('#btn-go-patternmaker')?.addEventListener('click', () => setRoleMode('patternmaker'));

  stage.querySelector('#btn-confirm-spec-set')?.addEventListener('click', async () => {
    const scope = it.scope || 'active';
    const spuEnc = encodeURIComponent(it.spu);
    state.specSaving = true;
    state.specStatusMsg = '正在写入打版规格图集并计算 SHA-256 指纹…';
    renderDesignerSpecStage(it);
    try {
      const resp = await fetch(`/api/garment/${scope}/${spuEnc}/spec-images/select`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ selections: state.specDraft, confirmed_by: 'designer' }),
      });
      const out = await resp.json();
      if (!resp.ok) {
        throw new Error(out.error || `HTTP ${resp.status}`);
      }
      state.specData = out;
      state.specStatusMsg = `定稿成功 · 已保存 ${out.confirmed_set?.count || 0} 张图集 · 指纹 ${String(out.confirmed_set?.receipt?.set_sha256 || '').slice(0, 12)}`;
    } catch (err) {
      state.specStatusMsg = `保存失败：${err.message || err}`;
    } finally {
      state.specSaving = false;
      renderDesignerSpecStage(it);
    }
  });
}

async function loadSpecImagesForGarment(it) {
  const seq = ++state.specSeq;
  state.specData = null;
  state.specDraft = {};
  state.specFocusSlot = null;
  state.specStatusMsg = '';
  syncRoleViewUI();
  if (isBakedOffline() || window.location.protocol === 'file:') return;

  const scope = it.scope || 'active';
  const spuEnc = encodeURIComponent(it.spu);
  try {
    const resp = await fetch(`/api/garment/${scope}/${spuEnc}/spec-images`);
    if (!resp.ok) return;
    const data = await resp.json();
    if (seq !== state.specSeq) return;
    state.specData = data;
    const existingSel = data.confirmed_set?.receipt?.selections || {};
    const draft = {};
    for (const s of (data.candidates || [])) {
      if (existingSel[s.id]) {
        draft[s.id] = existingSel[s.id];
      } else if (s.options && s.options.length > 0) {
        draft[s.id] = s.options[0].filename;
      }
    }
    state.specDraft = draft;
    state.specFocusSlot = (data.candidates && data.candidates[0]) ? data.candidates[0].id : null;
    syncRoleViewUI();
    if (state.roleMode === 'designer') {
      renderDesignerSpecStage(it);
    } else {
      renderLeftVisualStage(it);
    }
  } catch (_) {
    // Non-blocking: garments without spec-images continue normally
  }
}

function setRoleMode(nextRole) {
  state.roleMode = nextRole === 'designer' ? 'designer' : 'patternmaker';
  const it = state.list[state.currentIdx];
  syncRoleViewUI();
  if (!it) return;
  const qSuffix = it.scope === 'quarantine' ? '?scope=quarantine' : '';
  const prefix = state.roleMode === 'designer' ? '/designer/' : '/garment/';
  const targetUrl = `${prefix}${encodeURIComponent(it.spu)}${qSuffix}`;
  if (window.location.protocol !== 'file:' && !isBakedOffline()) {
    try { window.history.replaceState(null, '', targetUrl); } catch (_) {}
  }
  if (state.roleMode === 'designer') {
    renderDesignerSpecStage(it);
  } else {
    renderLeftVisualStage(it);
    if (it.disk?.has_obj) {
      engine.loadById(it.id);
    }
  }
}

function renderLeftVisualStage(it) {
  const col = document.getElementById('visual-col');
  const scope = it.scope || 'active';
  const spuEnc = encodeURIComponent(it.spu);
  const disk = it.disk || {};

  const photos = designPhotos(it);
  const confirmedSpecImages = (state.specData && state.specData.spu === it.spu)
    ? (state.specData.confirmed_set?.images || [])
    : [];
  const specSetBtn = document.getElementById('seg-spec-set');
  const designBtn = document.getElementById('seg-design');
  const compareBtn = document.getElementById('seg-compare');
  const frontBtn = document.querySelector('#ref-mode-switch [data-ref-mode="front"]');
  const backBtn = document.querySelector('#ref-mode-switch [data-ref-mode="back"]');
  const renders = disk.renders || {};
  const hasRefFront = Boolean(it.has_ref_front);
  const hasRefBack = Boolean(it.has_ref_back);
  const hasFrontVisual = hasRefFront || Boolean(renders.front);
  const hasBackVisual = hasRefBack || Boolean(renders.back);

  compareBtn.classList.toggle('hidden', !disk.has_comparison);
  specSetBtn?.classList.toggle('hidden', !confirmedSpecImages.length);
  designBtn?.classList.toggle('hidden', !photos.length);
  if (frontBtn) frontBtn.classList.toggle('hidden', !hasFrontVisual);
  if (backBtn) backBtn.classList.toggle('hidden', !hasBackVisual);
  if (state.refMode === 'spec_set' && !confirmedSpecImages.length) {
    state.refMode = 'overview';
  } else if (state.refMode === 'design' && !photos.length) {
    state.refMode = 'overview';
  } else if (state.refMode === 'compare' && !disk.has_comparison) {
    state.refMode = 'overview';
  } else if (state.refMode === 'front' && !hasFrontVisual) {
    state.refMode = 'overview';
  } else if (state.refMode === 'back' && !hasBackVisual) {
    state.refMode = 'overview';
  }

  document.querySelectorAll('#ref-mode-switch .seg-item').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.refMode === state.refMode);
  });
  document.getElementById('hero-stage').classList.toggle(
    'has-reference-comparison', state.refMode === 'overview' && Boolean(it.gt_chepei_images?.length),
  );

  const frontThumb = hasRefFront
    ? assetUrl(`/ref/${spuEnc}/front?w=960`)
    : renders.front
    ? assetUrl(`/files/${scope}/${spuEnc}/${encodeURIComponent(renders.front)}?w=960`)
    : '';
  const frontFull = hasRefFront
    ? assetUrl(`/ref/${spuEnc}/front`)
    : renders.front
    ? assetUrl(`/files/${scope}/${spuEnc}/${encodeURIComponent(renders.front)}`)
    : '';
  const frontLabel = hasRefFront ? '设计图 · 正面' : '成衣正面';

  const backThumb = hasRefBack
    ? assetUrl(`/ref/${spuEnc}/back?w=960`)
    : renders.back
    ? assetUrl(`/files/${scope}/${spuEnc}/${encodeURIComponent(renders.back)}?w=960`)
    : '';
  const backFull = hasRefBack
    ? assetUrl(`/ref/${spuEnc}/back`)
    : renders.back
    ? assetUrl(`/files/${scope}/${spuEnc}/${encodeURIComponent(renders.back)}`)
    : '';
  const backLabel = hasRefBack ? '设计图 · 背面' : '成衣背面';

  const patternThumb = disk.has_dxf
    ? assetUrl(`/api/dxf/svg?id=${encodeURIComponent(it.id)}&compact=1`)
    : assetUrl(`/files/${scope}/${spuEnc}/pattern_2d.png`);
  const patternFull = disk.has_dxf
    ? assetUrl(`/api/dxf/svg?id=${encodeURIComponent(it.id)}`)
    : assetUrl(`/files/${scope}/${spuEnc}/pattern_2d.png`);
  const hasPatternCard = Boolean(disk.has_dxf || disk.has_pattern);
  const compareFull = assetUrl(`/files/${scope}/${spuEnc}/comparison_front_back.png`);

  if (state.refMode === 'spec_set' && confirmedSpecImages.length) {
    col.innerHTML = `
      <div class="ref-duo design-image-grid" aria-label="已定稿打版规格图集">
        ${confirmedSpecImages.map((img) => `
          <button class="photo-frame design-photo" type="button" data-zoom="${esc(assetUrl(img.url))}">
            <span class="photo-mat"><img src="${esc(assetUrl(img.thumb_url || img.url))}" alt="${esc(img.label)}" loading="lazy" decoding="async" /></span>
            <span class="photo-cap">${esc(img.label)}</span>
          </button>
        `).join('')}
      </div>
    `;
  } else if (state.refMode === 'design') {
    col.innerHTML = `
      <div class="ref-duo design-image-grid" aria-label="原始设计图">
        ${photos.map(({ src, thumb, label }) => `
          <button class="photo-frame design-photo" type="button" data-zoom="${esc(src)}">
            <span class="photo-mat"><img src="${esc(thumb)}" alt="" loading="lazy" decoding="async" /></span>
            <span class="photo-cap">${esc(label)}</span>
          </button>
        `).join('')}
      </div>
    `;
  } else if (state.refMode === 'front' && frontFull) {
    col.innerHTML = `
      <div class="visual-single">
        <figure class="photo-frame" data-zoom="${frontFull}">
          <div class="photo-mat"><img src="${frontThumb}" alt="${esc(frontLabel)}" /></div>
          <figcaption class="photo-cap"><span>${esc(frontLabel)}</span><span>点击放大</span></figcaption>
        </figure>
      </div>
    `;
  } else if (state.refMode === 'back' && backFull) {
    col.innerHTML = `
      <div class="visual-single">
        <figure class="photo-frame" data-zoom="${backFull}">
          <div class="photo-mat"><img src="${backThumb}" alt="${esc(backLabel)}" /></div>
          <figcaption class="photo-cap"><span>${esc(backLabel)}</span><span>点击放大</span></figcaption>
        </figure>
      </div>
    `;
  } else if (state.refMode === 'compare' && disk.has_comparison) {
    col.innerHTML = `
      <div class="visual-single">
        <figure class="photo-frame" data-zoom="${compareFull}">
          <div class="photo-mat"><img src="${compareFull}" alt="正背成衣对照图" /></div>
          <figcaption class="photo-cap"><span>实拍与 3D 成衣对照</span><span>点击放大</span></figcaption>
        </figure>
      </div>
    `;
  } else {
    const noPatternCls = hasPatternCard ? '' : 'no-pattern';
    const chepei = (it.gt_chepei_images || []).map((id, index) => {
      const route = `/ref/${spuEnc}/${encodeURIComponent(id)}`;
      return { src: assetUrl(route), thumb: assetUrl(`${route}?w=960`), label: `成品图${index + 1}` };
    });
    const notes = it.gt_red_notes || [];
    const duoCards = [];
    if (frontFull) {
      duoCards.push(`
        <figure class="photo-frame" data-zoom="${frontFull}">
          <div class="photo-mat"><img src="${frontThumb}" alt="${esc(frontLabel)}" /></div>
          <figcaption class="photo-cap"><span>${esc(frontLabel)}</span></figcaption>
        </figure>
      `);
    }
    if (backFull) {
      duoCards.push(`
        <figure class="photo-frame" data-zoom="${backFull}">
          <div class="photo-mat"><img src="${backThumb}" alt="${esc(backLabel)}" /></div>
          <figcaption class="photo-cap"><span>${esc(backLabel)}</span></figcaption>
        </figure>
      `);
    }
    const topVisual = duoCards.length
      ? `<div class="ref-duo">${duoCards.join('')}</div>`
      : disk.has_comparison
      ? `
        <figure class="photo-frame" data-zoom="${compareFull}">
          <div class="photo-mat"><img src="${compareFull}" alt="正背成衣对照图" /></div>
          <figcaption class="photo-cap"><span>正背对照图</span><span>点击放大</span></figcaption>
        </figure>
      `
      : '';
    const specStripHtml = confirmedSpecImages.length ? `
      <div class="spec-set-strip" id="patternmaker-spec-strip">
        <div class="spec-set-strip-head">
          <span>已定稿规格图集 (${confirmedSpecImages.length} 张)</span>
          <button class="text-link" type="button" id="btn-open-designer-from-strip">去设计师视图调整</button>
        </div>
        <div class="spec-set-thumbs">
          ${confirmedSpecImages.map((img) => `
            <button class="spec-set-thumb" type="button" data-zoom="${esc(assetUrl(img.url))}">
              <img src="${esc(assetUrl(img.thumb_url || img.url))}" alt="${esc(img.label)}" loading="lazy" />
              <span>${esc(img.label)}</span>
            </button>
          `).join('')}
        </div>
      </div>
    ` : '';
    col.innerHTML = `
      <div class="visual-overview ${noPatternCls}${chepei.length ? ' has-reference-comparison' : ''}">
        ${chepei.length ? '' : topVisual}
        ${specStripHtml}
        ${hasPatternCard ? `
          <figure class="photo-frame preview-pattern-card" data-zoom="${patternFull}">
            <div class="photo-mat is-pattern"><img src="${patternThumb}" alt="二维纸样缩览" /></div>
            <figcaption class="photo-cap"><span>二维纸样</span><span>点击看矢量蓝图</span></figcaption>
          </figure>
        ` : ''}
      </div>
    `;
    if (chepei.length || notes.length) {
      const design = [];
      if (hasRefFront) design.push({ src: frontFull, thumb: frontThumb, label: '正面' });
      if (hasRefBack) design.push({ src: backFull, thumb: backThumb, label: '背面' });
      const panel = createReferencePhotos({
        design: chepei.length ? [...design, ...photos] : [],
        chepei,
        notes,
        onZoom: (deck, index, title) => openLightbox(
          deck.map((photo) => ({ ...photo, label: `${it.spu} · ${title} · ${photo.label}` })),
          index,
        ),
      });
      if (chepei.length) col.querySelector('.visual-overview').prepend(panel);
      else col.prepend(panel);
    }
    col.querySelector('#btn-open-designer-from-strip')?.addEventListener('click', () => setRoleMode('designer'));
  }

  col.querySelectorAll('[data-zoom]').forEach((el, index) => {
    el.addEventListener('click', () => {
      if (state.refMode === 'design') {
        openLightbox(photos, index);
      } else {
        openLightboxBySrc(el.dataset.zoom);
      }
    });
  });
}

const oracleLabels = {
  PATTERN_PASS: ['pass', '车胚通过 · 版型合格'],
  PATTERN_DEFECT_CONFIRMED: ['warn', '车胚通过 · 确认版型缺陷'],
  SEAMING_INVALID_RETRY_BOT2: ['fail', '车胚未过 · 退回 Bot 2（不怪版师）'],
  LEGACY_V2: ['muted', '历史记录 · 无 Bot 2 v3 判定'],
};

function oracleCode(item) {
  const data = item.oracle_verdict;
  return typeof data === 'string' ? data : data?.code;
}

function reviewBadge(label, tone) {
  return `<span class="review-badge" data-tone="${esc(tone)}">${esc(label)}</span>`;
}

function reviewMetrics(review) {
  return (review?.metrics || []).map(({ label, value }) => `${label} ${value}`).join(' · ');
}

function renderGarmentReview(item) {
  const node = document.getElementById('garment-review');
  const review = item.review;
  const oracle = item.oracle_verdict;
  const code = oracleCode(item);
  const oracleLabel = Object.hasOwn(oracleLabels, code) ? oracleLabels[code] : null;
  const rows = [];

  if (review) {
    const badges = [review.status, review.winner, review.preferred].filter(Boolean);
    rows.push(`<div class="garment-review__line">
      ${badges.map((label, index) => reviewBadge(label, index === 0 ? review.tone : 'pass')).join('')}
      <span>${esc(reviewMetrics(review))}</span>
    </div>`);
    if (review.note) rows.push(`<span>${esc(review.note)}</span>`);
  }

  if (oracleLabel) {
    const [tone, label] = oracleLabel;
    const depth = oracle.max_penetration_mm;
    const coverage = oracle.seam_coverage_pct;
    const summary = [];
    if (Number.isFinite(depth)) summary.push(`最大穿模 ${oracle.penetration_is_upper_bound ? '≤ ' : ''}${depth.toFixed(2)} mm`);
    else if (code !== 'LEGACY_V2') summary.push('最大穿模未记录');
    if (Number.isFinite(coverage)) summary.push(`缝合覆盖 ${Number(coverage.toFixed(2))}%`);
    else if (code !== 'LEGACY_V2') summary.push('缝合覆盖未记录');
    if (oracle.failed_gates?.length) summary.push(`未通过 ${oracle.failed_gates.join('、')}`);
    if (code === 'PATTERN_DEFECT_CONFIRMED') summary.push(oracle.bot1_directive ? `Bot 1 ${oracle.bot1_directive}` : 'Bot 1 指令未记录');
    rows.push(`<div class="garment-review__line" data-oracle-verdict="${code}">
      ${reviewBadge(label, tone)}
      ${summary.length ? `<span class="oracle-summary">${esc(summary.join(' · '))}</span>` : ''}
    </div>`);
  }

  node.innerHTML = rows.join('');
  node.classList.toggle('hidden', !rows.length);
}

function renderAbComparison(item) {
  const group = item.review?.compare_group;
  const items = group ? state.payload.items.filter((row) => row.review?.compare_group === group) : [];
  const available = items.length > 1;
  abLink.classList.toggle('hidden', !available);
  abSection.classList.toggle('hidden', !available);
  if (!available || group === ab.group) return;

  ab.group = group;
  ab.items = items;
  ab.box = null;
  document.getElementById('ab-heading').textContent = `${group} · 并排 3D 对照`;
  setAbSpin(false);
  while (ab.views.length < items.length) {
    const article = document.createElement('article');
    article.className = 'ab-compare__card';
    article.innerHTML = `
      <div class="ab-compare__meta"></div>
      <div class="ab-compare__viewport">
        <canvas></canvas>
        <div class="ab-compare__crosshair" hidden aria-hidden="true"></div>
        <div class="probe-badge ab-compare__probe hidden" aria-live="polite"></div>
        <div class="stage-toast hidden" role="status"></div>
      </div>
      <div class="ab-compare__actions">
        <button type="button" class="text-link" data-ab-detail>本版详情</button>
        <button type="button" class="text-link" data-ab-pattern>二维纸样</button>
      </div>`;
    abGrid.append(article);
    ab.views.push({ article });
  }
  abGrid.style.gridTemplateColumns = `repeat(${Math.min(3, Math.max(2, items.length))}, minmax(0, 1fr))`;

  ab.views.forEach((view, i) => {
    const row = items[i];
    view.article.hidden = !row;
    view.article.dataset.run = row?.spu || '';
    const old = view.engine;
    if (old) {
      old.activeLoadToken++;
      old.clearGarment();
      old.clearAvatar();
      view.article.removeAttribute('data-mesh-ready');
    }
    if (!row) return;
    view.article.querySelector('canvas').setAttribute('aria-label', `${row.spu} · 360° 3D 成衣`);
    view.article.querySelector('.ab-compare__meta').innerHTML = `
      <h3>${esc(row.spu)} · ${esc(row.review.variant)}</h3>
      ${row.review.winner ? reviewBadge(row.review.winner, 'pass') : ''}
      ${row.review.preferred ? reviewBadge(row.review.preferred, 'muted') : ''}
      <p>${esc(reviewMetrics(row.review))}</p>`;
    const detail = view.article.querySelector('[data-ab-detail]');
    detail.setAttribute('aria-label', `查看 ${row.spu} 详情`);
    detail.onclick = () => jumpToGarmentId(row.id);
    const pattern = view.article.querySelector('[data-ab-pattern]');
    pattern.setAttribute('aria-label', `查看 ${row.spu} 二维纸样`);
    pattern.onclick = () => openLightbox([
      { src: assetUrl(`/api/dxf/svg?id=${encodeURIComponent(row.id)}`), label: `${row.spu} · 二维纸样` },
    ], 0);
  });
  loadAbMeshes();
}

function updateAbDelta() {
  if (!abDelta) return;
  const ready = ab.views.filter((v) => v.article.dataset.meshReady && v.engine);
  if (ready.length < 2) {
    abDelta.hidden = true;
    return;
  }
  const summary = computeCompareDelta(ready[0].engine, ready[ready.length - 1].engine);
  if (!summary) {
    abDelta.hidden = true;
    return;
  }
  const dRed = summary.delta.fitCantWearPct;
  const sign = dRed > 0 ? '+' : '';
  const cls = Math.abs(dRed) < 0.05 ? 'is-neutral' : (dRed < 0 ? 'is-better' : 'is-worse');
  abDelta.innerHTML = `红区 <strong>${summary.a.fitCantWearPct.toFixed(1)}%→${summary.b.fitCantWearPct.toFixed(1)}%</strong> <span class="ab-delta-pill ${cls}">${sign}${dRed.toFixed(1)}%</span> · 应力 <strong>${summary.a.stressP95Kpa.toFixed(1)}→${summary.b.stressP95Kpa.toFixed(1)}</strong> kPa`;
  abDelta.hidden = false;
}

async function applyAbAvatar() {
  const ready = ab.views.filter((v) => v.article.dataset.meshReady && v.engine);
  await Promise.all(ready.map(async (view) => {
    view.engine.wantAvatar = ab.showAvatar;
    if (ab.showAvatar && view.engine.avatarLoadedForId !== view.engine.currentFileId) {
      await view.engine.loadAvatarData(true);
    }
    view.engine.avatarGroup.visible = ab.showAvatar && view.engine.avatarLoadedForId === view.engine.currentFileId;
    view.engine.requestRender();
  }));
  abRig.refreshAnchors();
}

async function applyAbShade(mode) {
  ab.shade = mode;
  abMapBar?.querySelectorAll('[data-ab-map]').forEach((b) => {
    b.classList.toggle('is-active', b.dataset.abMap === mode);
  });
  const ready = ab.views.filter((v) => v.article.dataset.meshReady && v.engine);
  await Promise.all(ready.map(async (view) => {
    const ok = await view.engine.setShadeMode(mode).catch(() => false);
    if (!ok) await view.engine.setShadeMode('textured').catch(() => false);
    view.engine.avatarGroup.visible = ab.showAvatar && view.engine.avatarLoadedForId === view.engine.currentFileId;
    view.engine.requestRender();
  }));
  updateAbDelta();
}

async function loadAbMeshes() {
  if (!ab.visible || ab.loading || ab.box || abSection.classList.contains('hidden')) return;
  const items = ab.items;
  ab.loading = true;
  try {
    for (const [index, item] of items.entries()) {
      if (!ab.visible || items !== ab.items) return;
      const view = ab.views[index];
      if (view.article.dataset.meshReady === item.id) continue;
      const wrap = view.article.querySelector('.ab-compare__viewport');
      if (!view.engine) {
        view.engine = new Studio3DEngine({
          wrap,
          canvas: wrap.querySelector('canvas'),
          toast: wrap.querySelector('.stage-toast'),
          probeBadge: wrap.querySelector('.ab-compare__probe'),
          queryPosedCapsulesDistance,
          standardMapScale: true,
          comparison: true,
          isolated: true,
        });
        abRig.register(`ab-${index}`, view.engine, {
          isReady: () => Boolean(view.article.dataset.meshReady),
          crosshairEl: wrap.querySelector('.ab-compare__crosshair'),
        });
      }
      view.engine.wantAvatar = ab.showAvatar;
      await view.engine.loadById(item.id);
      if (items !== ab.items) return;
      if (view.engine.currentFileId === item.id && view.engine.pieceRecords.length) {
        view.article.dataset.meshReady = item.id;
        if (ab.showAvatar) await view.engine.loadAvatarData(true);
      }
    }
    const ready = ab.views.filter((view) => view.article.dataset.meshReady);
    if (ready.length) {
      ab.box = ready[0].engine.getActiveBoundingBox();
      ready.slice(1).forEach((view) => ab.box.union(view.engine.getActiveBoundingBox()));
      setAbCamera(ab.camera || 'front');
      if (ab.shade !== 'textured') await applyAbShade(ab.shade);
      updateAbDelta();
    }
  } finally {
    ab.loading = false;
    if (items !== ab.items) loadAbMeshes();
  }
}

function setAbCamera(preset) {
  ab.camera = preset || 'front';
  setAbSpin(false);
  document.querySelectorAll('[data-ab-camera]').forEach((b) => {
    b.classList.toggle('is-active', b.dataset.abCamera === ab.camera);
  });
  if (!ab.box) return;
  abRig.frameAll(ab.camera, { resize: true });
}

function setAbSpin(active) {
  abSpin.setAttribute('aria-pressed', String(active));
  abSpin.classList.toggle('is-active', active);
  abRig.setSpin(active);
}

function renderCurrentGarment(load3d = true) {
  const it = state.list[state.currentIdx];
  if (!it) return;
  state.currentId = it.id;

  const qSuffix = it.scope === 'quarantine' ? '?scope=quarantine' : '';
  const routePrefix = state.roleMode === 'designer' ? '/designer/' : '/garment/';
  const targetUrl = `${routePrefix}${encodeURIComponent(it.spu)}${qSuffix}`;
  if (window.location.protocol === 'file:' || isBakedOffline()) {
    try { window.location.hash = `#${encodeURIComponent(it.spu)}`; } catch (_) {}
  } else if (window.location.pathname + window.location.search !== targetUrl) {
    try { window.history.replaceState(null, '', targetUrl); } catch (_) {}
  }
  document.title = `${it.spu} · ${categoryZh(it)} · 成衣工坊`;

  syncTopNav();

  const scope = it.scope || 'active';
  const spuEnc = encodeURIComponent(it.spu);
  const disk = it.disk || {};
  const m = it.metrics || {};
  const stInfo = statusInfoZh(it);

  // 1. Direct H1 Identity Strip
  const swatchEl = document.getElementById('garment-swatch');
  if (it.dominant_color_hex) {
    swatchEl.style.background = it.dominant_color_hex;
    swatchEl.classList.remove('hidden');
  } else {
    swatchEl.classList.add('hidden');
  }

  document.getElementById('garment-h1').textContent = it.spu;
  const pieceBit = m.pattern_count != null ? ` · ${m.pattern_count} 片裁片` : '';
  document.getElementById('garment-sub').innerHTML = `
    <span>${esc(categoryZh(it))}${esc(pieceBit)}</span>
    <span>·</span>
    <span class="garment-status-text ${stInfo.cls}">${esc(stInfo.text)}</span>
    ${it.reference_spu && it.reference_spu !== it.spu ? `<span>· ${esc(it.reference_spu)}</span>` : ''}
    ${it.source_run && it.source_run !== it.spu ? `<span>· ${esc(it.source_run)}</span>` : ''}
    <span id="garment-avatar-badge" class="hidden"></span>
  `;
  renderGarmentReview(it);
  renderAbComparison(it);

  // 1b. Avatar vs Approximate Garment Dimensions Comparison (async, race-safe)
  const dimSeq = ++state.dimSeq;
  const secDims = document.getElementById('section-dimensions');
  const dimHost = document.getElementById('dimensions-panel');
  const avBadgeEl = document.getElementById('garment-avatar-badge');
  if (secDims && dimHost) {
    secDims.classList.add('hidden');
    dimHost.innerHTML = '';
    fetch(`/api/dimensions?id=${encodeURIComponent(it.id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((dims) => {
        if (dimSeq !== state.dimSeq) return;
        if (!dims || !dims.available) {
          secDims.classList.add('hidden');
          dimHost.innerHTML = '';
          return;
        }
        secDims.classList.remove('hidden');
        renderDimensionsPanel(dimHost, dims, {
          layout: 'wide',
          theme: 'light',
          boxed: true,
          showHeader: true,
        });
        if (avBadgeEl && dims.short_avatar_badge) {
          avBadgeEl.textContent = `· ${dims.short_avatar_badge}`;
          avBadgeEl.classList.remove('hidden');
        }
      })
      .catch(() => {});
  }

  // 2. Left BIG Visual Stage + Spec Image Set async sync
  renderLeftVisualStage(it);
  loadSpecImagesForGarment(it);

  // 3. Right HUGE 3D Stage vs No-3D Clean Overlay
  const overlay = document.getElementById('no3d-overlay');
  const mapBar = document.getElementById('map-bar-3d');
  const dock = document.getElementById('dock-3d');
  const strip = document.getElementById('studio-strip');
  const inspectorBtn = document.getElementById('btn-open-inspector');

  if (disk.has_obj) {
    overlay.classList.remove('is-visible');
    if (mapBar) mapBar.classList.remove('hidden');
    dock.classList.remove('hidden');
    strip.classList.remove('hidden');
    inspectorBtn.disabled = false;
    if (load3d) {
      engine.loadById(it.id);
    }
  } else {
    overlay.classList.add('is-visible');
    if (mapBar) mapBar.classList.add('hidden');
    dock.classList.add('hidden');
    strip.classList.add('hidden');
    inspectorBtn.disabled = true;
    engine.clearGarment();
    engine.clearAvatar();
    const titleEl = document.getElementById('no3d-title');
    const descEl = document.getElementById('no3d-desc');
    if (it.status === 'running') {
      titleEl.textContent = '正在云端打版与立体仿真';
      descEl.textContent = `已运行 ${fmtElapsedZh(it.dispatched_at)}，完成后将自动载入 3D 试衣视图。`;
    } else if (it.status === 'failed') {
      titleEl.textContent = '本次制作中断';
      descEl.textContent = it.error ? `中断原因: ${it.error}` : '尚未产出 3D 成衣模型。';
    } else {
      titleEl.textContent = '尚未生成 3D 成衣';
      descEl.textContent = '该款式仍在排队中，请先浏览左侧参考实拍图。';
    }
  }

  // 4. Below the Fold: Six-View Studio Renders
  const renders = disk.renders || {};
  const viewDefs = [
    ['front', '正面'],
    ['q_left', '左前'],
    ['left', '左侧'],
    ['back', '背面'],
    ['q_right', '右前'],
    ['right', '右侧'],
  ];
  const hasRenders = viewDefs.some(([k]) => Boolean(renders[k]));
  const secSix = document.getElementById('section-six');
  secSix.classList.toggle('hidden', !hasRenders);

  const btnCompare = document.getElementById('btn-open-compare');
  btnCompare.classList.toggle('hidden', !disk.has_comparison);
  btnCompare.onclick = () => openLightboxBySrc(assetUrl(`/files/${scope}/${spuEnc}/comparison_front_back.png`));

  if (hasRenders) {
    const grid = document.getElementById('six-grid');
    grid.innerHTML = viewDefs.map(([k, lbl]) => {
      if (!renders[k]) return '';
      const full = assetUrl(`/files/${scope}/${spuEnc}/${encodeURIComponent(renders[k])}`);
      return `
        <figure class="render-figure" data-zoom="${full}">
          <div class="render-frame"><img src="${full}" alt="${esc(lbl)}成衣渲染" loading="lazy" /></div>
          <figcaption>${esc(lbl)}</figcaption>
        </figure>
      `;
    }).join('');
    grid.querySelectorAll('[data-zoom]').forEach((el) => {
      el.addEventListener('click', () => openLightboxBySrc(el.dataset.zoom));
    });
  }

  // 5. Below the Fold: Full-Width 2D Pattern Sheet & Downloads
  const secPat = document.getElementById('section-pattern');
  const hasAnyFile = disk.has_pattern || disk.dxf_file || disk.zprj_file || disk.obj_file;
  secPat.classList.toggle('hidden', !hasAnyFile);

  if (hasAnyFile) {
    const actionsEl = document.getElementById('pattern-actions');
    const links = [];
    const dxfRoute = disk.dxf_file ? `/files/${scope}/${spuEnc}/${encodeRouteSegment(disk.dxf_file)}` : null;
    if (disk.zprj_file && !isBakedOffline()) {
      links.push(`<a class="text-link" href="${assetUrl(`/files/${scope}/${spuEnc}/${encodeURIComponent(disk.zprj_file)}`)}" download>下载 ZPRJ</a>`);
    }
    if (disk.obj_file && !isBakedOffline()) {
      links.push(`<a class="text-link" href="${assetUrl(`/files/${scope}/${spuEnc}/${encodeURIComponent(disk.obj_file)}`)}" download>下载 OBJ</a>`);
    }
    if (disk.has_obj) {
      links.push('<button class="text-link" type="button" id="btn-inline-glb">导出 GLB</button>');
    }
    if (disk.dxf_file) {
      links.push(`<a class="text-link" href="${assetUrl(`/api/dxf/svg?id=${encodeURIComponent(it.id)}`)}" download="${esc(it.spu)}_纸样蓝图.svg">导出 SVG</a>`);
      links.push('<button class="text-link" type="button" id="btn-export-dxf-png">导出高清 PNG</button>');
      links.push(`<a class="btn-primary" href="${assetUrl(dxfRoute)}" download="${esc(disk.dxf_file)}">下载 DXF 纸样</a>`);
      if (isBakedOffline() || ['127.0.0.1', 'localhost'].includes(location.hostname)) {
        links.push('<button class="text-link" id="btn-open-in-et" type="button">在 ET CAD 中打开</button>');
        links.push('<span id="et-open-status" role="status"></span>');
      }
    }
    actionsEl.innerHTML = links.join('');
    const inlineGlb = document.getElementById('btn-inline-glb');
    for (const { kind, name, route } of (it.offline_source_downloads || [])) {
      const button = document.createElement('button');
      button.className = 'text-link';
      button.type = 'button';
      button.textContent = `下载 ${kind}`;
      button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          const response = await fetch(route);
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const url = URL.createObjectURL(await response.blob());
          const link = document.createElement('a');
          link.href = url;
          link.download = name;
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 30000);
        } catch (error) {
          console.error('Offline source download failed:', error);
          engine.showToast(`下载 ${kind} 失败`, 3000);
        } finally {
          button.disabled = false;
        }
      });
      actionsEl.prepend(button);
    }
    if (inlineGlb) inlineGlb.addEventListener('click', () => engine.exportGLB());
    const btnDxfPng = document.getElementById('btn-export-dxf-png');
    if (btnDxfPng) btnDxfPng.addEventListener('click', () => cadViewer.exportPng());
    const btnEt = document.getElementById('btn-open-in-et');
    if (btnEt) {
      bindEtOpen(btnEt, document.getElementById('et-open-status'), {
        id: it.id, filename: disk.dxf_file, bakedPattern: isBakedOffline() ? dxfRoute : null,
      });
    }

    const sheetEl = document.getElementById('pattern-sheet');
    const renderSpecLine = (dxfData = null) => {
      const specs = [];
      const pCount = dxfData && dxfData.summary ? dxfData.summary.piece_count : m.pattern_count;
      if (pCount != null) specs.push(`<span>裁片数量<strong>${esc(pCount)} 片</strong></span>`);
      if (dxfData && dxfData.summary && dxfData.summary.total_area_cm2) {
        const aCm2 = dxfData.summary.total_area_cm2;
        specs.push(`<span>净用料面积<strong>${aCm2.toFixed(0)} cm² (${(aCm2 / 10000).toFixed(2)} m²)</strong></span>`);
      }
      if (m.seam_count != null) specs.push(`<span>缝合线<strong>${esc(m.seam_count)} 处</strong></span>`);
      if (m.fabric && m.fabric !== '暂无') specs.push(`<span>面料类型<strong>${esc(fabricLabelZh(m.fabric))}</strong></span>`);
      if (disk.total_mb) specs.push(`<span>文件总大小<strong>${esc(disk.total_mb)} MB</strong></span>`);
      document.getElementById('pattern-specs').innerHTML = specs.join('');
    };
    renderSpecLine(null);

    if (disk.has_dxf) {
      sheetEl.onclick = null;
      const rawUrl = disk.has_pattern ? assetUrl(`/files/${scope}/${spuEnc}/pattern_2d.png`) : null;
      cadViewer.load(it.id, { rawPatternUrl: rawUrl, onMeta: (dxfData) => renderSpecLine(dxfData) });
    } else if (disk.has_pattern) {
      sheetEl.classList.remove('is-cad-host');
      const pUrl = assetUrl(`/files/${scope}/${spuEnc}/pattern_2d.png`);
      sheetEl.innerHTML = `<img src="${pUrl}" alt="二维纸样大图" loading="lazy" />`;
      sheetEl.onclick = () => openLightboxBySrc(pUrl);
    } else {
      sheetEl.classList.remove('is-cad-host');
      sheetEl.innerHTML = '<div class="pattern-empty">暂无二维纸样文件，可在上方 3D 视图点击「纸样」展开查看。</div>';
      sheetEl.onclick = null;
    }
  }

  // 6. Below the Fold: Concise Chinese Fit Notes + Collapsed Technical Specs
  const notesEl = document.getElementById('notes-grid');
  const noteBlocks = [];
  if (it.quarantine_reason) {
    noteBlocks.push(`<div class="note-block"><h3>隔离原因</h3><p>${esc(it.quarantine_reason)}</p></div>`);
  } else {
    if (m.front_note) {
      noteBlocks.push(`<div class="note-block"><h3>正面特征</h3><p>${esc(fmtNote(m.front_note))}</p></div>`);
    }
    if (m.back_note) {
      noteBlocks.push(`<div class="note-block"><h3>背面特征</h3><p>${esc(fmtNote(m.back_note))}</p></div>`);
    }
    if (m.rescue_note) {
      noteBlocks.push(`<div class="note-block"><h3>修版记录</h3><p>${esc(fmtNote(m.rescue_note))}</p></div>`);
    }
    if (!noteBlocks.length) {
      const fallback = it.status === 'running'
        ? `当前由云端节点实时打版中，已运行 ${fmtElapsedZh(it.dispatched_at)}。`
        : it.error
        ? `制作中断: ${it.error}`
        : '该款式暂无补充版型说明。';
      noteBlocks.push(`<div class="note-block"><h3>当前状态</h3><p>${esc(fallback)}</p></div>`);
    }
  }
  notesEl.innerHTML = noteBlocks.join('');

  const techItems = [
    ['款号 (SPU)', it.spu],
    ['序号 / 批次', `#${it.order ?? '-'} · ${roundLabelZh(it)}`],
    ['品类', categoryZh(it)],
    ['状态', stInfo.text],
    ['网格顶点数', m.vertex_count ? m.vertex_count.toLocaleString() : '暂无'],
    ['网格面数', m.face_count ? m.face_count.toLocaleString() : '暂无'],
    ['最大边长', m.max_edge_mm ? `${m.max_edge_mm} mm` : '暂无'],
    ['粒子间距', m.particle_distance_mm ? `${m.particle_distance_mm} mm` : '暂无'],
    ['面料代号', fmtNote(m.fabric).replaceAll('.zfab', '') || '暂无'],
    ['人台版本', m.avatar || '暂无'],
    ['云端节点', it.sandbox_id ? `${it.sandbox_id} (槽位 ${it.pool_slot ?? '-'})` : '暂无'],
    ['落盘文件数', `${disk.file_count || 0} 个`],
  ];
  document.getElementById('tech-grid').innerHTML = techItems
    .map(([k, v]) => `<div class="tech-item"><span>${esc(k)}</span><strong>${esc(v)}</strong></div>`)
    .join('');
}

function renderGalleryGrid() {
  const d = state.payload;
  if (!d) return;
  let arr = [];
  if (state.galleryCat === 'quarantine') {
    arr = [...(d.quarantined_items || [])];
  } else {
    arr = [...(d.items || [])];
    if (state.galleryCat === 'pass') arr = arr.filter((x) => x.status === 'verified_pass');
    else if (state.galleryCat === 'long') arr = arr.filter((x) => categoryZh(x) === '长袖T恤');
    else if (state.galleryCat === 'short') arr = arr.filter((x) => categoryZh(x) === '短袖T恤');
    else if (state.galleryCat === 'running') arr = arr.filter((x) => x.status === 'running');
  }

  const q = state.galleryQuery.trim().toLowerCase();
  if (q) {
    arr = arr.filter((x) => x.spu.toLowerCase().includes(q) || String(x.order) === q || categoryZh(x).includes(q));
  }

  // Prefer completed garments first inside category tabs
  const rank = { verified_pass: 0, running: 1, quarantined: 2, failed: 3, pending: 4 };
  arr.sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9) || (a.order - b.order));

  const grid = document.getElementById('lookbook-grid');
  if (!arr.length) {
    grid.innerHTML = '<p style="color:var(--ink-muted)">没有找到匹配的款式。</p>';
    return;
  }

  grid.innerHTML = arr.map((it) => {
    const isCur = it.id === state.currentId ? 'is-current' : '';
    const st = statusInfoZh(it);
    const spuEnc = encodeURIComponent(it.spu);
    return `
      <button class="lookbook-card ${isCur}" type="button" data-pick-id="${esc(it.id)}">
        <div class="lookbook-thumb">
          <img src="${assetUrl(`/ref/${spuEnc}/front?w=420`)}" alt="${esc(it.spu)}" loading="lazy" />
        </div>
        <div class="lookbook-meta">
          <span class="lookbook-spu">${esc(it.spu)}</span>
          <span class="status-dot ${st.cls}" title="${esc(st.text)}"></span>
        </div>
        <div class="lookbook-sub">#${esc(it.order ?? '?')} · ${esc(categoryZh(it))}</div>
      </button>
    `;
  }).join('');

  grid.querySelectorAll('[data-pick-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeDrawers();
      jumpToGarmentId(btn.dataset.pickId);
    });
  });
}

function openDrawer(drawerId) {
  closeDrawers();
  if (drawerId === 'gallery-drawer') {
    document.getElementById('drawer-backdrop').classList.add('is-open');
    renderGalleryGrid();
  }
  document.getElementById(drawerId).classList.add('is-open');
}

function closeDrawers() {
  document.getElementById('drawer-backdrop').classList.remove('is-open');
  document.getElementById('gallery-drawer').classList.remove('is-open');
  document.getElementById('inspector-drawer').classList.remove('is-open');
}

function jumpToGarmentId(id) {
  let idx = state.list.findIndex((x) => x.id === id);
  if (idx < 0) {
    state.filter = id.startsWith('quarantine:') ? 'quarantine' : 'all';
    document.getElementById('scope-filter').value = state.filter;
    buildFilteredList();
    idx = state.list.findIndex((x) => x.id === id);
  }
  if (idx >= 0) {
    state.currentIdx = idx;
    renderCurrentGarment(true);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
}

function resolveInitialGarmentFromUrl() {
  const m = window.location.pathname.match(/^\/(?:garment|designer|pattern)\/([^/?#]+)/);
  if (window.location.pathname.startsWith('/designer/')) {
    state.roleMode = 'designer';
  } else if (window.location.pathname.startsWith('/pattern/') || window.location.pathname.startsWith('/garment/')) {
    state.roleMode = 'patternmaker';
  }
  const qs = new URLSearchParams(window.location.search);
  const hashSpu = (window.location.hash || '').replace(/^#\/?/, '').trim();
  const spu = m ? decodeURIComponent(m[1]) : (qs.get('spu') || (hashSpu ? decodeURIComponent(hashSpu) : null));
  const scope = qs.get('scope') === 'quarantine' ? 'quarantine' : 'active';
  if (!spu) return null;
  return `${scope}:${spu}`;
}

async function refreshState(forceBoat = false, initial = false) {
  const res = await fetch(forceBoat ? '/api/state?refresh_boat=1' : '/api/state');
  if (!res.ok) return;
  state.payload = await res.json();
  if (navCompareLink && !isBakedOffline()) {
    const allCount = (state.payload.items?.length || 0) + (state.payload.quarantined_items?.length || 0);
    navCompareLink.classList.toggle('hidden', allCount < 2);
  }

  if (initial) {
    buildFilteredList();
    if (state.list.length === 0 && (state.payload.items || []).length > 0) {
      state.filter = 'all';
      buildFilteredList();
    }
    const urlId = resolveInitialGarmentFromUrl();
    if (urlId) {
      jumpToGarmentId(urlId);
    } else if (state.list.length > 0) {
      state.currentIdx = 0;
      renderCurrentGarment(true);
    }
  } else {
    const prevId = state.currentId;
    const previous = state.list[state.currentIdx];
    buildFilteredList();
    const nextIdx = state.list.findIndex((x) => x.id === prevId);
    if (nextIdx >= 0) {
      state.currentIdx = nextIdx;
      const next = state.list[nextIdx];
      const addedMesh = !previous?.disk?.has_obj && Boolean(next.disk?.has_obj);
      const changedVerdict = JSON.stringify(previous?.oracle_verdict) !== JSON.stringify(next.oracle_verdict);
      if (addedMesh || changedVerdict || previous?.status !== next.status) {
        renderCurrentGarment(addedMesh);
      } else {
        syncTopNav();
      }
    } else {
      syncTopNav();
    }
  }
}

// Navigation & Drawer bindings
document.getElementById('brand-link').addEventListener('click', (e) => {
  e.preventDefault();
  openDrawer('gallery-drawer');
});

document.getElementById('btn-open-gallery').addEventListener('click', () => openDrawer('gallery-drawer'));
document.getElementById('btn-close-gallery').addEventListener('click', closeDrawers);
document.getElementById('btn-open-inspector').addEventListener('click', () => openDrawer('inspector-drawer'));
abLink.addEventListener('click', () => abSection.scrollIntoView({ block: 'start' }));
document.querySelectorAll('[data-ab-camera]').forEach((button) => {
  button.addEventListener('click', () => setAbCamera(button.dataset.abCamera));
});
abMapBar?.querySelectorAll('[data-ab-map]').forEach((button) => {
  button.addEventListener('click', () => applyAbShade(button.dataset.abMap));
});
abLock?.addEventListener('click', () => {
  const next = !abRig.locked;
  abRig.setLocked(next);
  abLock.classList.toggle('is-active', next);
  abLock.setAttribute('aria-pressed', String(next));
  abLock.textContent = next ? '锁机位' : '独立机位';
});
abAvatar?.addEventListener('click', async () => {
  ab.showAvatar = !ab.showAvatar;
  abAvatar.classList.toggle('is-active', ab.showAvatar);
  abAvatar.setAttribute('aria-pressed', String(ab.showAvatar));
  await applyAbAvatar();
});
abSpin.addEventListener('click', () => {
  if (ab.box) setAbSpin(abSpin.getAttribute('aria-pressed') !== 'true');
});
abExport?.addEventListener('click', () => {
  const ready = ab.views.filter((v) => v.article.dataset.meshReady && v.engine);
  if (ready.length < 2) return;
  ready[0].engine.renderNow();
  ready[ready.length - 1].engine.renderNow();
  const aLabel = ready[0].article.dataset.run || 'A';
  const bLabel = ready[ready.length - 1].article.dataset.run || 'B';
  exportComparisonPng({
    canvasA: ready[0].article.querySelector('canvas'),
    canvasB: ready[ready.length - 1].article.querySelector('canvas'),
    labelA: aLabel,
    labelB: bLabel,
    subtitle: `${ab.shade} · ${ab.camera}`,
    filename: `compare-${aLabel}-vs-${bLabel}.png`,
  });
});
new ResizeObserver(() => abRig.resizePreserveCamera()).observe(abGrid);
new IntersectionObserver(([entry]) => {
  ab.visible = entry.isIntersecting;
  if (ab.visible) loadAbMeshes();
  else if (abSpin.getAttribute('aria-pressed') === 'true') setAbSpin(false);
}).observe(abSection);
document.getElementById('btn-close-inspector').addEventListener('click', closeDrawers);
document.getElementById('drawer-backdrop').addEventListener('click', closeDrawers);

document.getElementById('scope-filter').addEventListener('change', (e) => {
  state.filter = e.target.value;
  buildFilteredList();
  state.currentIdx = 0;
  renderCurrentGarment(true);
});

document.getElementById('garment-picker').addEventListener('change', (e) => {
  state.currentIdx = Number(e.target.value);
  renderCurrentGarment(true);
});

document.getElementById('btn-prev').addEventListener('click', () => {
  if (state.currentIdx > 0) {
    state.currentIdx--;
    renderCurrentGarment(true);
  }
});

document.getElementById('btn-next').addEventListener('click', () => {
  if (state.currentIdx < state.list.length - 1) {
    state.currentIdx++;
    renderCurrentGarment(true);
  }
});

document.getElementById('spu-jump').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const q = e.target.value.trim().toLowerCase();
  if (!q || !state.payload) return;
  const all = [...state.payload.items, ...state.payload.quarantined_items];
  const hit = all.find((x) => x.spu.toLowerCase().includes(q) || String(x.order) === q);
  if (hit) {
    jumpToGarmentId(hit.id);
    e.target.value = '';
    e.target.blur();
  }
});

document.getElementById('btn-running-jump').addEventListener('click', (e) => {
  const id = e.currentTarget.dataset.jumpId;
  if (id) jumpToGarmentId(id);
});

document.getElementById('btn-refresh').addEventListener('click', async () => {
  await refreshState(true, false);
  engine.showToast('已刷新最新进度', 1600);
});

document.querySelectorAll('#role-mode-switch [data-role-mode]').forEach((btn) => {
  btn.addEventListener('click', () => setRoleMode(btn.dataset.roleMode));
});

document.querySelectorAll('#ref-mode-switch .seg-item').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.refMode = btn.dataset.refMode;
    const it = state.list[state.currentIdx];
    if (it) renderLeftVisualStage(it);
  });
});

document.querySelectorAll('#gallery-tabs .seg-item').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.galleryCat = btn.dataset.gcat;
    document.querySelectorAll('#gallery-tabs .seg-item').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.gcat === state.galleryCat);
    });
    renderGalleryGrid();
  });
});

document.getElementById('gallery-search').addEventListener('input', (e) => {
  state.galleryQuery = e.target.value;
  renderGalleryGrid();
});

// Lightbox controls
document.getElementById('lb-close').addEventListener('click', closeLightbox);
document.getElementById('lightbox').addEventListener('close', (e) => e.currentTarget.classList.remove('is-open'));
document.getElementById('lb-stage').addEventListener('click', (e) => {
  if (e.target.id === 'lb-stage') closeLightbox();
});
document.getElementById('lb-prev').addEventListener('click', () => {
  if (state.lightboxItems.length < 2) return;
  state.lightboxIdx = (state.lightboxIdx - 1 + state.lightboxItems.length) % state.lightboxItems.length;
  renderLightbox();
});
document.getElementById('lb-next').addEventListener('click', () => {
  if (state.lightboxItems.length < 2) return;
  state.lightboxIdx = (state.lightboxIdx + 1) % state.lightboxItems.length;
  renderLightbox();
});

// Unified Keyboard Shortcuts
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;

  const lbOpen = document.getElementById('lightbox').open;
  if (lbOpen) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeLightbox();
    }
    else if (e.key === 'ArrowLeft') document.getElementById('lb-prev').click();
    else if (e.key === 'ArrowRight') document.getElementById('lb-next').click();
    return;
  }

  if (e.key === 'Escape') {
    closeDrawers();
    return;
  }
  if (e.key === ' ' && e.target.closest?.('button, a, summary')) return;

  const k = e.key.toLowerCase();
  if (e.key === 'ArrowLeft' || e.key === '[') {
    if (state.currentIdx > 0) { state.currentIdx--; renderCurrentGarment(true); }
  } else if (e.key === 'ArrowRight' || e.key === ']') {
    if (state.currentIdx < state.list.length - 1) { state.currentIdx++; renderCurrentGarment(true); }
  } else if (k === '1') engine.setCamera('front');
  else if (k === '2') engine.setCamera('back');
  else if (k === '3') engine.setCamera('left');
  else if (k === '4') engine.setCamera('right');
  else if (k === 'r') engine.setCamera('reset');
  else if (k === 'a') engine.toggleAvatar();
  else if (k === 'p') engine.toggleWindPlay();
  else if (k === 'w') engine.toggleWireframe();
  else if (k === 'o') engine.toggleOutlines();
  else if (k === 'm') engine.setShadeMode('textured');
  else if (k === 'f') engine.setShadeMode('fit');
  else if (k === 'c') engine.setShadeMode('pressure');
  else if (k === 't') engine.setShadeMode('stress');
  else if (k === 's') engine.setShadeMode('strain');
  else if (k === 'k') engine.setShadeMode('wrinkle');
  else if (k === 'g') engine.setShadeMode('airgap');
  else if (e.key === ' ') { e.preventDefault(); engine.toggleSpin(); }
});

window.addEventListener('popstate', () => {
  const urlId = resolveInitialGarmentFromUrl();
  if (urlId && urlId !== state.currentId) jumpToGarmentId(urlId);
});

// Boot directly into the deep-linked garment (zero wasted double-load)
refreshState(false, true).catch(console.error);

if (!isBakedOffline()) {
  setInterval(() => {
    refreshState(false, false).catch(() => {});
  }, 15000);
}
