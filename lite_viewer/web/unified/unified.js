/**
 * Atelier 3D — 1-Click Unified Garment Lite Viewer controller.
 * Big visuals, few words, 1-click access to every feature, zero developer artifacts.
 */

import { renderDimensionsPanel } from '/shared/dimensions_panel.js';
import { createReferencePhotos } from '/shared/reference_photos.js';

function esc(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function humanizeGarmentName(raw) {
  const cleaned = String(raw || '')
    .replace(/^\[(Style3D|CLO3D)\]\s*/i, '')
    .replace(/\.(sproj|obj|glb|gltf)$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();
  if (!cleaned) return '未命名成衣';
  if (/^[a-z0-9\s]+$/i.test(cleaned)) {
    return cleaned.replace(/\b([a-z])/g, (m) => m.toUpperCase());
  }
  return cleaned;
}

function shortTabLabel(name, pieces, isDuplicate, idx) {
  const full = humanizeGarmentName(name);
  const compact = full.length > 26 ? full.slice(0, 25).trim() + '…' : full;
  if (!isDuplicate) return compact;
  return pieces ? `${compact} · ${pieces}片` : `${compact} #${idx + 1}`;
}

const fileSelect = document.getElementById('file-select');
const garmentTabsEl = document.getElementById('garment-tabs');
const engineFilterGroup = document.getElementById('engine-filter-group');
const cntAllEl = document.getElementById('cnt-all');
const cntS3dEl = document.getElementById('cnt-style3d');
const cntCloEl = document.getElementById('cnt-clo3d');

const garmentTitleEl = document.getElementById('garment-title');
const garmentMetaEl = document.getElementById('garment-meta');

const selLight = document.getElementById('sel-light');
const lightSegEl = document.getElementById('light-seg');
const selColorway = document.getElementById('sel-colorway');
const colorwaySegEl = document.getElementById('colorway-seg');

const dimensionsSectionEl = document.getElementById('dimensions-section');
const dimensionsBodyEl = document.getElementById('dimensions-body');
const referencePhotosEl = document.getElementById('reference-photos-section');
const mediaSectionEl = document.getElementById('media-gallery-section');
const mediaGridEl = document.getElementById('media-gallery-grid');
const mediaCountEl = document.getElementById('media-count');
const fabricCleanSectionEl = document.getElementById('fabric-clean-section');
const fabricCleanBodyEl = document.getElementById('fabric-clean-body');
const artifactDownloadsEl = document.getElementById('artifact-downloads');

const labDrawer = document.getElementById('fabric-lab-drawer');
const labFrame = document.getElementById('fabric-lab-frame');
const btnOpenLab = document.getElementById('btn-open-fabric-lab');
const btnCloseLab = document.getElementById('btn-close-fabric-lab');

const lightboxEl = document.getElementById('media-lightbox');
const lightboxImg = document.getElementById('lightbox-img');
const lightboxCap = document.getElementById('lightbox-cap');
const btnCloseLightbox = document.getElementById('btn-close-lightbox');

let allGarments = [];
let activeEngineFilter = 'all';
let lastMetaId = null;
let lastMetaSeq = 0;

// 1-Click Lighting Segmented Controls synced to native #sel-light
lightSegEl?.querySelectorAll('[data-light]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const val = btn.dataset.light || 'studio';
    lightSegEl.querySelectorAll('[data-light]').forEach((b) => b.classList.toggle('active', b === btn));
    if (selLight) {
      selLight.value = val;
      selLight.dispatchEvent(new Event('change'));
    }
  });
});

// Sync 1-Click Colorway buttons whenever viewer.js populates #sel-colorway
function syncColorwayButtons() {
  if (!selColorway || !colorwaySegEl) return;
  const opts = Array.from(selColorway.options || []);
  colorwaySegEl.innerHTML = '';
  if (opts.length <= 1) return;
  for (const opt of opts) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'seg-btn' + (opt.selected ? ' active' : '');
    btn.textContent = opt.textContent || opt.value;
    btn.addEventListener('click', () => {
      selColorway.value = opt.value;
      selColorway.dispatchEvent(new Event('change'));
      colorwaySegEl.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
    });
    colorwaySegEl.appendChild(btn);
  }
}

if (selColorway && typeof MutationObserver !== 'undefined') {
  new MutationObserver(syncColorwayButtons).observe(selColorway, { childList: true, attributes: true });
}

// Upgrade PostureVideoStudio speed <select> to 1-Click segmented buttons once mounted
function upgradePostureSpeedButtons() {
  const mount = document.getElementById('posture-studio-mount');
  if (!mount) return;
  const speedSel = mount.querySelector('[data-pvs-speed]');
  if (!speedSel || mount.querySelector('.pvs-speed-rail')) return;
  const rail = document.createElement('div');
  rail.className = 'seg-rail seg-compact pvs-speed-rail';
  rail.setAttribute('role', 'group');
  rail.setAttribute('aria-label', '播放倍速');
  for (const opt of Array.from(speedSel.options)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'seg-btn' + (opt.selected ? ' active' : '');
    btn.textContent = opt.textContent;
    btn.addEventListener('click', () => {
      speedSel.value = opt.value;
      speedSel.dispatchEvent(new Event('change'));
      rail.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
    });
    rail.appendChild(btn);
  }
  speedSel.parentElement?.insertBefore(rail, speedSel);
}

const pvsMount = document.getElementById('posture-studio-mount');
if (pvsMount && typeof MutationObserver !== 'undefined') {
  new MutationObserver(upgradePostureSpeedButtons).observe(pvsMount, { childList: true, subtree: true });
}

// Fabric Lab modal
btnOpenLab?.addEventListener('click', () => {
  if (!labFrame.getAttribute('src')) {
    labFrame.setAttribute('src', '/fabric-lab/');
  }
  labDrawer.classList.remove('hidden');
});
btnCloseLab?.addEventListener('click', () => labDrawer.classList.add('hidden'));
labDrawer?.addEventListener('click', (e) => {
  if (e.target === labDrawer) labDrawer.classList.add('hidden');
});

// Lightbox
function openLightbox(url, caption) {
  lightboxImg.src = url;
  lightboxImg.alt = caption || '';
  lightboxCap.textContent = caption || '';
  lightboxEl.classList.remove('hidden');
}

function closeLightbox() {
  lightboxEl.classList.add('hidden');
  lightboxImg.src = '';
}

btnCloseLightbox?.addEventListener('click', closeLightbox);
lightboxEl?.addEventListener('click', (e) => {
  if (e.target === lightboxEl) closeLightbox();
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!lightboxEl.classList.contains('hidden')) closeLightbox();
    else if (!labDrawer.classList.contains('hidden')) labDrawer.classList.add('hidden');
  }
});

async function refreshGarmentsList() {
  try {
    const res = await fetch('/api/garments');
    if (!res.ok) return;
    const data = await res.json();
    allGarments = Array.isArray(data.garments) ? data.garments : [];
    const counts = data.counts_by_engine || {
      style3d: allGarments.filter((g) => g.engine === 'style3d').length,
      clo3d: allGarments.filter((g) => g.engine === 'clo3d').length,
    };
    if (cntAllEl) cntAllEl.textContent = String(allGarments.length);
    if (cntS3dEl) cntS3dEl.textContent = String(counts.style3d || 0);
    if (cntCloEl) cntCloEl.textContent = String(counts.clo3d || 0);

    const hasBothEngines = (counts.style3d || 0) > 0 && (counts.clo3d || 0) > 0;
    engineFilterGroup?.classList.toggle('hidden', !hasBothEngines);
    applyEngineFilter(activeEngineFilter, false);
  } catch (err) {
    console.warn('Failed to fetch /api/garments:', err);
  }
}

function applyEngineFilter(engine, triggerSwitch = true) {
  activeEngineFilter = engine;
  engineFilterGroup?.querySelectorAll('[data-engine]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.engine === engine);
  });

  const filtered = engine === 'all' ? allGarments : allGarments.filter((g) => g.engine === engine);
  const viewerStats = window.__S3D_VIEWER__?.getStats?.() || null;
  const currentId = viewerStats ? viewerStats.fileId || '' : fileSelect?.value || '';

  const baseNames = filtered.map((g) => humanizeGarmentName(g.name));
  const freq = new Map();
  for (const n of baseNames) freq.set(n, (freq.get(n) || 0) + 1);

  if (fileSelect) {
    fileSelect.innerHTML = '';
    filtered.forEach((g, idx) => {
      const opt = document.createElement('option');
      opt.value = g.id;
      opt.textContent = shortTabLabel(g.name, g.mesh_summary?.piece_count, (freq.get(baseNames[idx]) || 0) > 1, idx);
      if (g.id === currentId) opt.selected = true;
      fileSelect.appendChild(opt);
    });
  }

  const useDirectTabs = filtered.length > 0 && filtered.length <= 4;
  garmentTabsEl?.classList.toggle('hidden', !useDirectTabs);
  fileSelect?.classList.toggle('hidden', useDirectTabs || filtered.length === 0);

  let hasCurrent = false;
  if (garmentTabsEl && useDirectTabs) {
    garmentTabsEl.innerHTML = '';
    filtered.forEach((g, idx) => {
      const isCur = g.id === currentId || (!currentId && idx === 0);
      if (g.id === currentId) hasCurrent = true;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.role = 'tab';
      btn.className = 'seg-btn' + (isCur ? ' active' : '');
      btn.setAttribute('aria-selected', isCur ? 'true' : 'false');
      btn.dataset.gid = g.id;
      btn.textContent = shortTabLabel(g.name, g.mesh_summary?.piece_count, (freq.get(baseNames[idx]) || 0) > 1, idx);
      btn.addEventListener('click', () => {
        if (fileSelect) fileSelect.value = g.id;
        garmentTabsEl.querySelectorAll('.seg-btn').forEach((b) => {
          const on = b === btn;
          b.classList.toggle('active', on);
          b.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        window.__S3D_VIEWER__?.loadById?.(g.id);
        fetchAndRenderMeta(g.id);
      });
      garmentTabsEl.appendChild(btn);
    });
  }

  if (triggerSwitch && !hasCurrent && filtered.length > 0) {
    const targetId = filtered[0].id;
    if (fileSelect) fileSelect.value = targetId;
    window.__S3D_VIEWER__?.loadById?.(targetId);
    fetchAndRenderMeta(targetId);
  }
}

engineFilterGroup?.querySelectorAll('[data-engine]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    await refreshGarmentsList();
    applyEngineFilter(btn.dataset.engine || 'all', true);
  });
});

function renderStageHeading(meta) {
  if (garmentTitleEl) {
    garmentTitleEl.textContent = humanizeGarmentName(meta.name);
  }
  if (garmentMetaEl) {
    const parts = [];
    const pieces = meta.mesh_summary?.piece_count;
    if (pieces) parts.push(`${pieces} 片`);
    if (meta.dimensions?.short_avatar_badge) {
      parts.push(meta.dimensions.short_avatar_badge);
    } else if (meta.has_avatar) {
      parts.push('3D 人台');
    }
    garmentMetaEl.textContent = parts.join(' · ');
  }
  window.__POSTURE_STUDIO__?.setEngineName?.(meta.engine === 'style3d' ? 'Style3D' : 'Atelier');
}

function renderDimensions(meta) {
  if (!dimensionsSectionEl || !dimensionsBodyEl) return;
  const dims = meta?.dimensions;
  if (!dims || !dims.available) {
    dimensionsSectionEl.classList.add('hidden');
    dimensionsBodyEl.innerHTML = '';
    return;
  }
  dimensionsSectionEl.classList.remove('hidden');
  renderDimensionsPanel(dimensionsBodyEl, dims, {
    layout: 'compact',
    theme: 'light',
    boxed: false,
    showHeader: true,
  });
}

function renderCleanFabricAndCrafts(meta) {
  if (!fabricCleanSectionEl || !fabricCleanBodyEl) return;
  const rows = [];

  const ps = meta.physics_summary || {};
  const fabs = Array.isArray(ps.fabrics) ? ps.fabrics : [];
  for (const f of fabs) {
    if (f.is_measured) {
      const specs = [];
      if (f.weight_gsm != null) specs.push(`${Math.round(Number(f.weight_gsm))} g/m²`);
      if (f.thickness_mm != null) specs.push(`${Number(f.thickness_mm).toFixed(2)} mm`);
      if (f.warp_to_weft_ratio != null) specs.push(`经纬 ${Number(f.warp_to_weft_ratio).toFixed(2)}:1`);
      if (specs.length) rows.push({ k: f.fabric_name || '面料', v: specs.join(' · ') });
    } else if (f.fabric_name && f.expected_profile_zh) {
      rows.push({ k: '面料', v: `${f.fabric_name} · ${f.expected_profile_zh}` });
    }
  }

  const ss = meta.special_settings_summary || {};
  const activeCrafts = (ss.items || []).filter((it) => it.active);
  if (activeCrafts.length) {
    rows.push({ k: '工艺', v: activeCrafts.map((it) => it.label_zh).join(' · ') });
  }

  if (!rows.length) {
    fabricCleanSectionEl.classList.add('hidden');
    fabricCleanBodyEl.innerHTML = '';
    return;
  }

  fabricCleanSectionEl.classList.remove('hidden');
  fabricCleanBodyEl.innerHTML = rows
    .map((r) => `<div class="clean-row"><span class="clean-row-k">${esc(r.k)}</span><span class="clean-row-v">${esc(r.v)}</span></div>`)
    .join('');
}

function renderMediaGallery(meta) {
  if (!mediaSectionEl || !mediaGridEl) return;
  const mediaItems = [];
  const refs = meta.ref_urls || [];
  const chepei = meta.gt_chepei_images || [];
  const notes = meta.gt_red_notes || [];
  referencePhotosEl.replaceChildren();
  referencePhotosEl.classList.toggle('hidden', !chepei.length && !notes.length);
  if (chepei.length || notes.length) {
    referencePhotosEl.append(createReferencePhotos({
      design: chepei.length ? refs.map(({ view, url }) => ({ src: url, label: view === 'front' ? '正面' : '背面' })) : [],
      chepei: chepei.map(({ url, label }) => ({ src: url, label })),
      notes,
      onZoom: (photos, index, title) => openLightbox(photos[index].src, `${title} · ${photos[index].label}`),
    }));
  }
  if (!chepei.length) mediaItems.push(...refs);
  if (meta.pattern_2d_url) mediaItems.push({ label: '2D 纸样', url: meta.pattern_2d_url });
  for (const r of meta.render_urls || []) mediaItems.push({ label: r.label, url: r.url });

  if (mediaCountEl) mediaCountEl.textContent = mediaItems.length ? `${mediaItems.length} 张` : '';
  if (!mediaItems.length) {
    mediaSectionEl.classList.add('hidden');
    mediaGridEl.innerHTML = '';
    return;
  }

  mediaSectionEl.classList.remove('hidden');
  mediaGridEl.innerHTML = '';
  for (const m of mediaItems) {
    const card = document.createElement('div');
    card.className = 'thumb-card';
    card.title = m.label;
    card.innerHTML = `<img src="${esc(m.url)}" alt="${esc(m.label)}" loading="lazy" />`;
    card.addEventListener('click', () => openLightbox(m.url, m.label));
    mediaGridEl.appendChild(card);
  }
}

function renderTopDownloads(meta) {
  if (!artifactDownloadsEl) return;
  const USER_KINDS = new Set(['dxf', 'pattern', 'sproj', 'zprj', 'obj']);
  const SHORT_LABELS = {
    dxf: 'DXF',
    pattern: '纸样',
    sproj: 'SPROJ',
    zprj: 'ZPRJ',
    obj: 'OBJ',
  };
  const dls = (Array.isArray(meta.download_urls) ? meta.download_urls : []).filter((d) =>
    USER_KINDS.has(String(d.kind || '').toLowerCase())
  );

  artifactDownloadsEl.innerHTML = dls
    .map((d) => {
      const k = String(d.kind || '').toLowerCase();
      return `<a class="dl-link" href="${esc(d.url)}" download title="${esc(d.label || d.file)}">${esc(SHORT_LABELS[k] || k.toUpperCase())}</a>`;
    })
    .join('');
}

async function fetchAndRenderMeta(gid) {
  if (!gid) return;
  if (gid !== lastMetaId) {
    referencePhotosEl.classList.add('hidden');
    referencePhotosEl.replaceChildren();
  }
  const seq = ++lastMetaSeq;
  lastMetaId = gid;
  try {
    const res = await fetch(`/api/garment/${encodeURIComponent(gid)}/meta`);
    if (!res.ok) return;
    const meta = await res.json();
    if (seq !== lastMetaSeq) return;
    renderStageHeading(meta);
    renderDimensions(meta);
    renderMediaGallery(meta);
    renderCleanFabricAndCrafts(meta);
    renderTopDownloads(meta);
    garmentTabsEl?.querySelectorAll('.seg-btn').forEach((b) => {
      const on = b.dataset.gid === gid;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  } catch (err) {
    console.warn('Meta fetch failed:', err);
  }
}

fileSelect?.addEventListener('change', () => {
  if (fileSelect.value) fetchAndRenderMeta(fileSelect.value);
});

async function syncWithViewerState() {
  const viewerStats = window.__S3D_VIEWER__?.getStats?.() || null;
  if (!viewerStats) return;

  if (viewerStats.fileId === null) {
    if (lastMetaId !== null) {
      lastMetaId = null;
      lastMetaSeq += 1;
      dimensionsSectionEl?.classList.add('hidden');
      if (dimensionsBodyEl) dimensionsBodyEl.innerHTML = '';
      mediaSectionEl?.classList.add('hidden');
      referencePhotosEl.classList.add('hidden');
      referencePhotosEl.replaceChildren();
      fabricCleanSectionEl?.classList.add('hidden');
      if (artifactDownloadsEl) artifactDownloadsEl.innerHTML = '';
    }
    return;
  }

  const curId = viewerStats.fileId;
  if (curId && curId !== lastMetaId) {
    await refreshGarmentsList();
    fetchAndRenderMeta(curId);
  }
}

(async function bootstrapUnified() {
  await refreshGarmentsList();
  upgradePostureSpeedButtons();
  setInterval(syncWithViewerState, 600);
  setTimeout(syncWithViewerState, 250);
})();
