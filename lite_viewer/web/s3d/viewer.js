import * as THREE from 'three';
import { OrbitControls } from '/vendor/OrbitControls.js';
import { GLTFLoader } from '/vendor/GLTFLoader.js';
import { OBJLoader } from '/vendor/OBJLoader.js';
import { GLTFExporter } from '/vendor/GLTFExporter.js';
import { PostureVideoStudio, queryPosedCapsulesDistance } from '/shared/posture_video_studio.js';
import { renderDimensionsPanel } from '/shared/dimensions_panel.js';

const MM_TO_M = 0.001;

const PIECE_PALETTE = [
  0x6aa6ff, 0xf28b82, 0x7bd389, 0xf6c177, 0xc39eff,
  0x5fd4d4, 0xf497c6, 0xa8d672, 0xffa66b, 0x89b4fa,
  0xe5a4cb, 0x74c7ec, 0xf9e2af, 0x94e2d5, 0xcba6f7,
];

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// DOM elements
const canvas = document.getElementById('viewport');
const fileSelect = document.getElementById('file-select');
const fileInput = document.getElementById('file-input');
const dropOverlay = document.getElementById('drop-overlay');
const toastEl = document.getElementById('status-toast');
const simBadgeEl = document.getElementById('sim-badge');
const garmentTitleEl = document.getElementById('garment-title');
const garmentMetaEl = document.getElementById('garment-meta');
const physicsSummaryEl = document.getElementById('physics-summary');
const physStatusTagEl = document.getElementById('phys-status-tag');
const legendCardEl = document.getElementById('legend-card');
const legendTitleEl = document.getElementById('legend-title');
const legendBarEl = document.getElementById('legend-bar');
const legendTicksEl = document.getElementById('legend-ticks');
const legendStatsEl = document.getElementById('legend-stats');
const pieceCountEl = document.getElementById('piece-count');
const pieceListEl = document.getElementById('piece-list');
const selectedPanelEl = document.getElementById('selected-panel');
const selectedInfoEl = document.getElementById('selected-info');
const slMorph = document.getElementById('sl-morph');
const valMorph = document.getElementById('val-morph');
const slExplode = document.getElementById('sl-explode');
const valExplode = document.getElementById('val-explode');
const slWind = document.getElementById('sl-wind');
const valWind = document.getElementById('val-wind');
const selLight = document.getElementById('sel-light');
const selColorway = document.getElementById('sel-colorway');
const colorwayWrap = document.getElementById('colorway-wrap');
const pathInput = document.getElementById('path-input');
const mParse = document.getElementById('m-parse');
const mTris = document.getElementById('m-tris');
const mRss = document.getElementById('m-rss');
const mFps = document.getElementById('m-fps');
const btnWire = document.getElementById('btn-wire');
const btnOutline = document.getElementById('btn-outline');
const btnAvatar = document.getElementById('btn-avatar');
const btnWind = document.getElementById('btn-wind');
const btnSpin = document.getElementById('btn-spin');
const isLightGallery = document.documentElement.dataset.theme === 'light';

// Three.js scene setup
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = isLightGallery ? 0.86 : 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(36, 1, 0.02, 40);
camera.position.set(0.35, 1.15, 2.1);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.target.set(0, 0.95, 0);
controls.minDistance = 0.15;
controls.maxDistance = 12;

function buildStudioEnv() {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(isLightGallery ? 0x262a32 : 0x161922);
  const panels = isLightGallery
    ? [
        { pos: [0, 6, 0], rot: [Math.PI / 2, 0, 0], size: [8, 8], color: 0xffffff, intensity: 0.95 },
        { pos: [5, 2.8, 4], rot: [0, -Math.PI / 4, 0], size: [5, 5], color: 0xfff8ee, intensity: 1.15 },
        { pos: [-5, 2.2, -3], rot: [0, (3 * Math.PI) / 4, 0], size: [5, 5], color: 0xdce6f5, intensity: 0.82 },
        { pos: [0, 1.5, -5], rot: [0, 0, 0], size: [6, 4], color: 0xe6edf8, intensity: 0.65 },
      ]
    : [
        { pos: [0, 6, 0], rot: [Math.PI / 2, 0, 0], size: [8, 8], color: 0xffffff, intensity: 1.5 },
        { pos: [5, 2.5, 4], rot: [0, -Math.PI / 4, 0], size: [5, 5], color: 0xfff3e6, intensity: 1.8 },
        { pos: [-5, 2.0, -3], rot: [0, (3 * Math.PI) / 4, 0], size: [5, 5], color: 0xcce0ff, intensity: 1.4 },
        { pos: [0, 1.5, -5], rot: [0, 0, 0], size: [6, 4], color: 0xdbe8ff, intensity: 0.9 },
      ];
  for (const p of panels) {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(p.size[0], p.size[1]),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(p.color).multiplyScalar(p.intensity), side: THREE.DoubleSide })
    );
    m.position.set(...p.pos);
    m.rotation.set(...p.rot);
    envScene.add(m);
  }
  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  return rt.texture;
}
scene.environment = buildStudioEnv();

const hemiLight = new THREE.HemisphereLight(
  isLightGallery ? 0xf6f8fc : 0xf2f6ff,
  isLightGallery ? 0x2e323b : 0x1b1e28,
  isLightGallery ? 0.34 : 0.55
);
scene.add(hemiLight);

const keyLight = new THREE.DirectionalLight(0xfffaf2, isLightGallery ? 1.38 : 1.55);
keyLight.position.set(2.2, 3.6, 2.8);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(1024, 1024);
keyLight.shadow.camera.near = 0.5;
keyLight.shadow.camera.far = 10;
const d = 1.4;
keyLight.shadow.camera.left = -d;
keyLight.shadow.camera.right = d;
keyLight.shadow.camera.top = d;
keyLight.shadow.camera.bottom = -d;
keyLight.shadow.bias = -0.0005;
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(isLightGallery ? 0xdde7f7 : 0xd4e5ff, isLightGallery ? 0.34 : 0.65);
fillLight.position.set(-2.5, 1.8, 1.5);
scene.add(fillLight);

const rimLight = new THREE.DirectionalLight(isLightGallery ? 0xd8e4f5 : 0xbcd6ff, isLightGallery ? 0.66 : 0.85);
rimLight.position.set(-0.6, 2.5, -2.8);
scene.add(rimLight);

const floorGroup = new THREE.Group();
const grid = new THREE.GridHelper(3.0, 24, 0x2d3548, 0x1b202c);
grid.position.y = 0;
if (isLightGallery) grid.visible = false;
floorGroup.add(grid);
const shadowPlane = new THREE.Mesh(
  new THREE.PlaneGeometry(4, 4),
  new THREE.ShadowMaterial({ opacity: isLightGallery ? 0.14 : 0.28 })
);
shadowPlane.rotation.x = -Math.PI / 2;
shadowPlane.receiveShadow = true;
floorGroup.add(shadowPlane);
scene.add(floorGroup);

const garmentGroup = new THREE.Group();
garmentGroup.name = 'Garment';
scene.add(garmentGroup);

const buttonsGroup = new THREE.Group();
buttonsGroup.name = 'Buttons';
garmentGroup.add(buttonsGroup);

const avatarGroup = new THREE.Group();
avatarGroup.name = 'Avatar';
avatarGroup.visible = false;
scene.add(avatarGroup);

// State
let dracoModule = null;
let activeLoadToken = 0;
let currentFileId = null;
let currentMeta = null;
let avatarLoadedForId = null;
let avatarBodySpatial = null; // Spatial triangle grid for exact signed Air-Gap & Wind Play collision
let shadeMode = 'textured';
let wireframeOn = false;
let outlinesOn = false;
let autoSpin = false;
let windPlayOn = false;
let windStrength = 0.35;
let prevWindSec = 0;
let morphFactor = 1.0;
let explodeFactor = 0.0;
let selectedPieceIdx = -1;
let garmentCenter = new THREE.Vector3(0, 0.9, 0);
let garmentSize = new THREE.Vector3(0.6, 0.8, 0.4);
let garmentMinY = 0;
let garmentMaxY = 1.5;

let pieceRecords = [];
let buttonRecords = [];
let zipperPatchRecords = [];
let zipperHwRecords = [];
let seamClusters = []; // Cross-piece welded seam vertex clusters for Wind Play (G1)

let garmentDiag = {
  isSimulated: false,
  meanAbsStrainPct: 0,
  p95StrainPct: 0,
  p95StrainRatioPct: 100,
  maxStrainPct: 0,
  maxStrainRatioPct: 100,
  tensionPct: 0,
  stressMedianKpa: 0,
  stressP95Kpa: 0,
  stressMaxKpa: 0,
  fitTightPct: 0,
  fitCantWearPct: 0,
  meanCurvDeg: 0,
  wrinkleP95Deg: 0,
  sharpFoldPct: 0,
  airGapComputed: false,
  airGapMinMm: 0,
  airGapMedianMm: 0,
  airGapP95Mm: 0,
  airGapTightPct: 0,
  airGapPenPct: 0,
  pressureComputed: false,
  pressureP95Kpa: 0,
  pressureMaxKpa: 0,
  pressureContactPct: 0,
};

// Canonical CLO3D 2026.1 fitmapsettings.json scales (single source of truth: mcp/clo_map_reference_bands.json)
const CLO_DEFAULT_FIT_MAP_CONFIG = Object.freeze({
  stressMin: 0.0,
  stressMax: 100.0,
  strainMin: 100.0,
  strainMax: 120.0,
  fitTight: 80.0,
  fitCantWear: 100.0,
  pressureMin: 0.0,
  pressureMax: 5.0,
});

const FIT_MAP_CONFIG = { ...CLO_DEFAULT_FIT_MAP_CONFIG };

function readCloRangeBounds(fmSettings, mapKey, defaultMin, defaultMax) {
  const ranges = fmSettings?.[mapKey]?.listRanges;
  if (!Array.isArray(ranges) || !ranges.length) return [defaultMin, defaultMax];
  let lo = Infinity, hi = -Infinity;
  for (const r of ranges) {
    const v = Number(r?.value);
    if (Number.isFinite(v)) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return [defaultMin, defaultMax];
  return [lo, hi];
}

function readCloFitThresholds(fmSettings) {
  const ranges = fmSettings?.fitmap?.listRanges;
  let tight = CLO_DEFAULT_FIT_MAP_CONFIG.fitTight;
  let cantWear = CLO_DEFAULT_FIT_MAP_CONFIG.fitCantWear;
  if (Array.isArray(ranges)) {
    for (const r of ranges) {
      const name = String(r?.qsNameUTF8 || r?.qsName || '').toLowerCase();
      const v = Number(r?.value);
      if (!Number.isFinite(v)) continue;
      if (name.includes('tight')) tight = v;
      else if (name.includes('wear')) cantWear = v;
    }
  }
  if (cantWear <= tight) {
    tight = CLO_DEFAULT_FIT_MAP_CONFIG.fitTight;
    cantWear = CLO_DEFAULT_FIT_MAP_CONFIG.fitCantWear;
  }
  return [tight, cantWear];
}

function syncFitMapConfigFromMeta(meta) {
  const fmSettings = meta?.fitMapSettings || null;
  const [stressMin, stressMax] = readCloRangeBounds(
    fmSettings,
    'stressmap',
    CLO_DEFAULT_FIT_MAP_CONFIG.stressMin,
    CLO_DEFAULT_FIT_MAP_CONFIG.stressMax,
  );
  const [strainMin, strainMax] = readCloRangeBounds(
    fmSettings,
    'strainmap',
    CLO_DEFAULT_FIT_MAP_CONFIG.strainMin,
    CLO_DEFAULT_FIT_MAP_CONFIG.strainMax,
  );
  const [fitTight, fitCantWear] = readCloFitThresholds(fmSettings);
  const [pressureMin, pressureMax] = readCloRangeBounds(
    fmSettings,
    'pressuremap',
    CLO_DEFAULT_FIT_MAP_CONFIG.pressureMin,
    CLO_DEFAULT_FIT_MAP_CONFIG.pressureMax,
  );
  Object.assign(FIT_MAP_CONFIG, {
    stressMin,
    stressMax,
    strainMin,
    strainMax,
    fitTight,
    fitCantWear,
    pressureMin,
    pressureMax,
  });
}

const DIAG_MODES = new Set(['fit', 'pressure', 'stress', 'strain', 'wrinkle', 'airgap']);
let postureStudio = null;
let poseActive = false;
let recordingLock = false;

const textureCache = new Map(); // key: `${fileId}::${texName}::${cs}` -> THREE.Texture (base)
const textureLoader = new THREE.TextureLoader();
const pokeImpulses = [];

// Expose debug handle for automated verification checks
window.__S3D_VIEWER__ = {
  getStats: () => ({
    fileId: currentFileId,
    garmentName: currentMeta?.garmentName || null,
    pieceCount: pieceRecords.length,
    buttonCount: buttonRecords.length,
    shadeMode,
    outlinesOn,
    windPlayOn,
    morphFactor,
    explodeFactor,
    diag: { ...garmentDiag },
    fitMapConfig: { ...FIT_MAP_CONFIG },
    gpuTextures: renderer.info.memory.textures,
    gpuGeometries: renderer.info.memory.geometries,
  }),
  setShadeMode: (m) => setShadeMode(m),
  toggleAvatar: () => toggleAvatar(),
  setMorph: (pct) => {
    slMorph.value = String(pct);
    morphFactor = pct / 100;
    valMorph.textContent = `${pct}%`;
    updateMorphAndExplode();
    window.dispatchEvent(new CustomEvent('s3d:morphchange', { detail: { pct: Number(pct) } }));
  },
  setExplode: (pct) => {
    slExplode.value = String(pct);
    explodeFactor = pct / 100;
    valExplode.textContent = `${pct}%`;
    updateMorphAndExplode();
  },
  setCamera: (preset) => focusCameraOnBox(getActiveBoundingBox(), preset),
  loadById: (id) => loadById(id),
  requestRender: () => requestRender(),
};

function showToast(msg, autoHideMs = 0) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(showToast._t);
  if (autoHideMs > 0) {
    showToast._t = setTimeout(() => toastEl.classList.add('hidden'), autoHideMs);
  }
}
function hideToast() {
  toastEl.classList.add('hidden');
}

async function getDraco() {
  if (dracoModule) return dracoModule;
  const wasmRes = await fetch('/vendor/draco/draco_decoder.wasm');
  const wasmBinary = await wasmRes.arrayBuffer();
  dracoModule = await window.DracoDecoderModule({ wasmBinary });
  return dracoModule;
}

function decodeDracoPoints(draco, bytes) {
  const decoder = new draco.Decoder();
  const buf = new draco.DecoderBuffer();
  buf.Init(new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), bytes.byteLength);
  const gType = decoder.GetEncodedGeometryType(buf);
  let geom, status;
  if (gType === draco.POINT_CLOUD) {
    geom = new draco.PointCloud();
    status = decoder.DecodeBufferToPointCloud(buf, geom);
  } else {
    geom = new draco.Mesh();
    status = decoder.DecodeBufferToMesh(buf, geom);
  }
  if (!status.ok()) {
    draco.destroy(geom);
    draco.destroy(buf);
    draco.destroy(decoder);
    throw new Error('Draco decode failed: ' + status.error_msg());
  }
  const numPts = geom.num_points();
  let attr = decoder.GetAttribute(geom, draco.POSITION);
  if (!attr) attr = decoder.GetAttributeByUniqueId(geom, 0);
  const arr = new draco.DracoFloat32Array();
  decoder.GetAttributeFloatForAllPoints(geom, attr, arr);
  const out = new Float32Array(numPts * 3);
  for (let i = 0; i < numPts * 3; i++) out[i] = arr.GetValue(i);
  draco.destroy(arr);
  draco.destroy(geom);
  draco.destroy(buf);
  draco.destroy(decoder);
  return out;
}

// B5 + B7: Shared base texture per (fileId, texName, colorSpace) + lightweight independent Matrix3 clone
function getConfiguredTexture(fileId, texInfo, isSRGB) {
  if (!fileId || !texInfo?.name) return null;
  const key = `${fileId}::${texInfo.name}::${isSRGB ? 'srgb' : 'lin'}`;
  let base = textureCache.get(key);
  if (!base) {
    const url = `/api/tex?id=${encodeURIComponent(fileId)}&name=${encodeURIComponent(texInfo.name)}`;
    base = textureLoader.load(url, () => requestRender());
    base.wrapS = THREE.RepeatWrapping;
    base.wrapT = THREE.RepeatWrapping;
    base.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    base.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    textureCache.set(key, base);
  }
  // Clone shares GPU image source while carrying independent per-channel repeat/rotation Matrix3
  const tex = base.clone();
  tex.source = base.source;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  const w = texInfo.width > 0.001 ? texInfo.width : 100.0;
  const h = texInfo.height > 0.001 ? texInfo.height : 100.0;
  const ox = texInfo.offset?.[0] || 0;
  const oy = texInfo.offset?.[1] || 0;
  const ang = ((texInfo.angle || 0) * Math.PI) / 180;
  const sx = texInfo.flipX ? -1 : 1;
  const sy = texInfo.flipY ? -1 : 1;

  // B2 + B5: Use standard offset/repeat/rotation so Three.js AND GLTFExporter KHR_texture_transform stay identical!
  tex.center.set(0, 0);
  tex.offset.set(ox, oy);
  tex.repeat.set(sx / w, sy / h);
  tex.rotation = ang;
  tex.matrixAutoUpdate = true;
  tex.updateMatrix();
  tex.needsUpdate = true;
  return tex;
}

function disposeAllCachedTextures() {
  for (const tex of textureCache.values()) {
    tex.dispose();
  }
  textureCache.clear();
}

function disposeMaterialAndClones(mat) {
  if (!mat) return;
  if (Array.isArray(mat)) {
    for (const m of mat) disposeMaterialAndClones(m);
    return;
  }
  if (mat.map) mat.map.dispose();
  if (mat.normalMap) mat.normalMap.dispose();
  mat.dispose();
}

function sampleRamp(t, stops) {
  const x = Math.max(0, Math.min(1, t));
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (x >= a[0] && x <= b[0]) {
      const f = (x - a[0]) / Math.max(1e-6, b[0] - a[0]);
      return [
        a[1] + (b[1] - a[1]) * f,
        a[2] + (b[2] - a[2]) * f,
        a[3] + (b[3] - a[3]) * f,
      ];
    }
  }
  const last = stops[stops.length - 1];
  return [last[1], last[2], last[3]];
}

// CLO / Style3D 8-stop spectrum ramp for Stress & Strain
const SPECTRUM_STOPS = [
  [0.0, 0.318, 0.604, 1.0],
  [0.143, 0.153, 0.890, 1.0],
  [0.286, 0.153, 1.0, 0.776],
  [0.429, 0.224, 1.0, 0.153],
  [0.571, 1.0, 1.0, 0.0],
  [0.714, 1.0, 0.6, 0.0],
  [0.857, 1.0, 0.365, 0.0],
  [1.0, 0.965, 0.0, 0.0],
];

// Wrinkle Dihedral Fold ramp: 0 deg slate -> 8 deg teal -> 22 deg amber -> 45+ deg crimson
const WRINKLE_STOPS = [
  [0.0, 0.13, 0.17, 0.25],
  [0.2, 0.08, 0.68, 0.65],
  [0.52, 0.96, 0.62, 0.04],
  [1.0, 0.96, 0.25, 0.37],
];

// Signed Air-Gap ramp: <0mm penetration magenta -> 0-2mm red -> 8mm amber -> 20mm green -> 45+mm indigo
const AIRGAP_STOPS = [
  [0.0, 0.94, 0.27, 0.27],
  [0.16, 0.96, 0.62, 0.04],
  [0.42, 0.13, 0.77, 0.37],
  [0.75, 0.22, 0.74, 0.97],
  [1.0, 0.39, 0.40, 0.95],
];

function colorForFitPct(pct, tight = 80, cantWear = 100) {
  if (pct >= cantWear) return [0.965, 0.0, 0.0];
  if (pct >= tight) {
    const t = Math.max(0, Math.min(1, (pct - tight) / Math.max(1, cantWear - tight)));
    return [1.0, 0.92 - 0.56 * t, 0.12 * (1 - t)];
  }
  return [0.87, 0.89, 0.93];
}

function colorForPressureKpa(pKpa, pMax = 5.0) {
  if (pKpa < 0.05) return [0.84, 0.86, 0.90];
  return sampleRamp(Math.min(1, pKpa / Math.max(0.5, pMax)), SPECTRUM_STOPS);
}

function smoothVertexScalar(values, adjOffsets, adjList, passes = 1) {
  let cur = new Float32Array(values);
  const nv = values.length;
  for (let p = 0; p < passes; p++) {
    const next = new Float32Array(nv);
    for (let i = 0; i < nv; i++) {
      const start = adjOffsets[i];
      const end = adjOffsets[i + 1];
      if (end <= start) {
        next[i] = cur[i];
        continue;
      }
      let sum = cur[i] * 2.0;
      for (let e = start; e < end; e++) sum += cur[adjList[e]];
      next[i] = sum / (end - start + 2.0);
    }
    cur = next;
  }
  return cur;
}

// Exact CLO3D wearable strain limit (%) disassembled from libCloScene.dylib
// Marvelous::FitmapProperties::GetStrainLimit(float) (0x18a3c4c), input in CLO g/s^2.
function cloGetStrainLimitPct(stiffnessClo) {
  const k = Math.max(0.0, Number(stiffnessClo) || 0.0);
  if (k < 10000.0) return 160.0;
  if (k < 100000.0) return 160.0 - 20.0 * (k - 10000.0) / 90000.0;
  if (k < 300000.0) return 140.0 - 20.0 * (k - 100000.0) / 200000.0;
  if (k < 600000.0) return 120.0 - 10.0 * (k - 300000.0) / 300000.0;
  return 110.0;
}

// B1 + G2 + CST FEM: Welded vertex normals, shrinkage-aware strain/stress/fit/nodalForceInt, boundary edges, dihedral fold curvature
function computeWeldedPieceDiagnostics(world3d, raw2dMm, triPos, shrinkWeft, shrinkWarp, fabPhysics = null) {
  const nv = world3d.length / 3;
  const nf = triPos.length / 3;
  const sWeft = (shrinkWeft > 0.1 ? shrinkWeft : 1.0) * MM_TO_M;
  const sWarp = (shrinkWarp > 0.1 ? shrinkWarp : 1.0) * MM_TO_M;

  const kWeftClo = Math.max(2000.0, Number(fabPhysics?.stretchWeft || 20000.0));
  const kWarpClo = Math.max(2000.0, Number(fabPhysics?.stretchWarp || 25000.0));
  const expWeft = Math.max(0.0, Number(fabPhysics?.expWeft || 0.0));
  const expWarp = Math.max(0.0, Number(fabPhysics?.expWarp || 0.0));
  const hasExpStiff = expWeft > 0.5 || expWarp > 0.5;
  const kuNm = kWeftClo * 0.0005;
  const kvNm = kWarpClo * 0.0005;
  const khNm = Math.max(0.5, Number(fabPhysics?.shearing || 8500.0) * 0.0005);
  const thkM = Math.max(0.00015, Number(fabPhysics?.thicknessMm || 0.5) * 0.001);
  const weftStrainLimitPct = cloGetStrainLimitPct(kWeftClo);
  const warpStrainLimitPct = cloGetStrainLimitPct(kWarpClo);
  const wearableStrainMaxPct = cloGetStrainLimitPct(0.5 * (kWeftClo + kWarpClo));

  const triNormals = new Float32Array(nf * 3);
  const vertNormals = new Float32Array(nv * 3);
  const edgeMap = new Map();

  const areaSum = new Float32Array(nv);
  const strainRatioSum = new Float32Array(nv);
  const weftStrainSum = new Float32Array(nv);
  const warpStrainSum = new Float32Array(nv);
  const stressKpaSum = new Float32Array(nv);
  const kWeftEffSum = hasExpStiff ? new Float32Array(nv) : null;
  const kWarpEffSum = hasExpStiff ? new Float32Array(nv) : null;
  const nodalForceInt = new Float32Array(nv * 3);

  for (let t = 0; t < nf; t++) {
    const a = triPos[t * 3];
    const b = triPos[t * 3 + 1];
    const c = triPos[t * 3 + 2];
    const ax = world3d[a * 3], ay = world3d[a * 3 + 1], az = world3d[a * 3 + 2];
    const e1x = world3d[b * 3] - ax, e1y = world3d[b * 3 + 1] - ay, e1z = world3d[b * 3 + 2] - az;
    const e2x = world3d[c * 3] - ax, e2y = world3d[c * 3 + 1] - ay, e2z = world3d[c * 3 + 2] - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-12) {
      const inv = 1 / len;
      triNormals[t * 3] = nx * inv;
      triNormals[t * 3 + 1] = ny * inv;
      triNormals[t * 3 + 2] = nz * inv;
      vertNormals[a * 3] += nx; vertNormals[a * 3 + 1] += ny; vertNormals[a * 3 + 2] += nz;
      vertNormals[b * 3] += nx; vertNormals[b * 3 + 1] += ny; vertNormals[b * 3 + 2] += nz;
      vertNormals[c * 3] += nx; vertNormals[c * 3 + 1] += ny; vertNormals[c * 3 + 2] += nz;
    }

    // 2D->3D CST FEM membrane mechanics
    const du1 = (raw2dMm[b * 3] - raw2dMm[a * 3]) * sWeft;
    const dv1 = (raw2dMm[b * 3 + 1] - raw2dMm[a * 3 + 1]) * sWarp;
    const du2 = (raw2dMm[c * 3] - raw2dMm[a * 3]) * sWeft;
    const dv2 = (raw2dMm[c * 3 + 1] - raw2dMm[a * 3 + 1]) * sWarp;
    const det = du1 * dv2 - du2 * dv1;
    const area2d = 0.5 * Math.abs(det);
    if (area2d > 1e-10) {
      const invDet = 1.0 / det;
      const gbu = dv2 * invDet, gbv = -du2 * invDet;
      const gcu = -dv1 * invDet, gcv = du1 * invDet;
      const gau = -(gbu + gcu), gav = -(gbv + gcv);

      const wux = e1x * gbu + e2x * gcu;
      const wuy = e1y * gbu + e2y * gcu;
      const wuz = e1z * gbu + e2z * gcu;
      const wvx = e1x * gbv + e2x * gcv;
      const wvy = e1y * gbv + e2y * gcv;
      const wvz = e1z * gbv + e2z * gcv;

      const cuu = wux * wux + wuy * wuy + wuz * wuz;
      const cvv = wvx * wvx + wvy * wvy + wvz * wvz;
      const cuv = wux * wvx + wuy * wvy + wuz * wvz;

      const lamU = Math.sqrt(Math.max(1e-8, cuu));
      const lamV = Math.sqrt(Math.max(1e-8, cvv));
      const epsU = lamU - 1.0;
      const epsV = lamV - 1.0;
      const gammaUv = cuv / Math.max(1e-6, lamU * lamV);

      const tr = cuu + cvv;
      const disc = Math.sqrt(Math.max(0.0, (cuu - cvv) * (cuu - cvv) + 4.0 * cuv * cuv));
      const lam1 = Math.sqrt(Math.max(1e-8, 0.5 * (tr + disc)));

      const epsUPos = Math.max(0.0, epsU);
      const epsVPos = Math.max(0.0, epsV);
      const multU = expWeft > 0.5 ? Math.exp(Math.min(1.30, 0.15 * expWeft * epsUPos)) : 1.0;
      const multV = expWarp > 0.5 ? Math.exp(Math.min(1.30, 0.15 * expWarp * epsVPos)) : 1.0;
      const tu = kuNm * epsUPos * multU;
      const tv = kvNm * epsVPos * multV;
      const th = khNm * gammaUv;
      const sigKpa = Math.sqrt(tu * tu + tv * tv + th * th) / (thkM * 1000.0);

      const invLu = 1.0 / lamU;
      const invLv = 1.0 / lamV;
      const pux = tu * wux * invLu + th * wvx * invLv;
      const puy = tu * wuy * invLu + th * wvy * invLv;
      const puz = tu * wuz * invLu + th * wvz * invLv;
      const pvx = tv * wvx * invLv + th * wux * invLu;
      const pvy = tv * wvy * invLv + th * wuy * invLu;
      const pvz = tv * wvz * invLv + th * wuz * invLu;

      const wArea = area2d / 3.0;
      const nodes = [[a, gau, gav], [b, gbu, gbv], [c, gcu, gcv]];
      for (let k = 0; k < 3; k++) {
        const idxV = nodes[k][0];
        const gu = nodes[k][1];
        const gv = nodes[k][2];
        areaSum[idxV] += wArea;
        strainRatioSum[idxV] += lam1 * wArea;
        weftStrainSum[idxV] += (epsU * 100.0) * wArea;
        warpStrainSum[idxV] += (epsV * 100.0) * wArea;
        stressKpaSum[idxV] += sigKpa * wArea;
        if (hasExpStiff) {
          kWeftEffSum[idxV] += kWeftClo * multU * wArea;
          kWarpEffSum[idxV] += kWarpClo * multV * wArea;
        }
        nodalForceInt[idxV * 3] -= area2d * (pux * gu + pvx * gv);
        nodalForceInt[idxV * 3 + 1] -= area2d * (puy * gu + pvy * gv);
        nodalForceInt[idxV * 3 + 2] -= area2d * (puz * gu + pvz * gv);
      }
    }

    const pairs = [[a, b], [b, c], [c, a]];
    for (let k = 0; k < 3; k++) {
      const u = pairs[k][0] < pairs[k][1] ? pairs[k][0] : pairs[k][1];
      const v = pairs[k][0] < pairs[k][1] ? pairs[k][1] : pairs[k][0];
      const key = u * nv + v;
      const entry = edgeMap.get(key);
      if (!entry) {
        edgeMap.set(key, [u, v, t, -1]);
      } else if (entry[3] === -1) {
        entry[3] = t;
      }
    }
  }

  for (let i = 0; i < nv; i++) {
    const nx = vertNormals[i * 3], ny = vertNormals[i * 3 + 1], nz = vertNormals[i * 3 + 2];
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-12) {
      const inv = 1 / len;
      vertNormals[i * 3] = nx * inv;
      vertNormals[i * 3 + 1] = ny * inv;
      vertNormals[i * 3 + 2] = nz * inv;
    } else {
      vertNormals[i * 3 + 2] = 1;
    }
  }

  const strainSum = new Float32Array(nv);
  const strainCnt = new Uint16Array(nv);
  const dihedralSum = new Float32Array(nv);
  const dihedralCnt = new Uint16Array(nv);
  const isBoundary = new Uint8Array(nv);
  const boundaryPairs = [];
  const adjInterior = new Map();
  const deg = new Uint16Array(nv);

  for (const entry of edgeMap.values()) {
    const u = entry[0], v = entry[1], t0 = entry[2], t1 = entry[3];
    deg[u]++; deg[v]++;

    const dx2 = (raw2dMm[u * 3] - raw2dMm[v * 3]) * sWeft;
    const dy2 = (raw2dMm[u * 3 + 1] - raw2dMm[v * 3 + 1]) * sWarp;
    const d2 = Math.hypot(dx2, dy2);

    const dx3 = world3d[u * 3] - world3d[v * 3];
    const dy3 = world3d[u * 3 + 1] - world3d[v * 3 + 1];
    const dz3 = world3d[u * 3 + 2] - world3d[v * 3 + 2];
    const d3 = Math.hypot(dx3, dy3, dz3);

    if (d2 > 1e-6) {
      const s = (d3 - d2) / d2;
      strainSum[u] += s; strainCnt[u]++;
      strainSum[v] += s; strainCnt[v]++;
    }

    if (t1 === -1) {
      isBoundary[u] = 1;
      isBoundary[v] = 1;
      boundaryPairs.push(u, v);
    } else {
      const dot =
        triNormals[t0 * 3] * triNormals[t1 * 3] +
        triNormals[t0 * 3 + 1] * triNormals[t1 * 3 + 1] +
        triNormals[t0 * 3 + 2] * triNormals[t1 * 3 + 2];
      const clamped = Math.max(-1, Math.min(1, dot));
      const theta = Math.acos(clamped);
      dihedralSum[u] += theta; dihedralCnt[u]++;
      dihedralSum[v] += theta; dihedralCnt[v]++;
    }
  }

  const adjOffsets = new Uint32Array(nv + 1);
  for (let i = 0; i < nv; i++) adjOffsets[i + 1] = adjOffsets[i] + deg[i];
  const adjList = new Uint32Array(adjOffsets[nv]);
  const cursor = new Uint32Array(adjOffsets);

  for (const entry of edgeMap.values()) {
    const u = entry[0], v = entry[1];
    adjList[cursor[u]++] = v;
    adjList[cursor[v]++] = u;
    if (isBoundary[u] && !isBoundary[v]) {
      let arr = adjInterior.get(u);
      if (!arr) { arr = []; adjInterior.set(u, arr); }
      arr.push(v);
    } else if (isBoundary[v] && !isBoundary[u]) {
      let arr = adjInterior.get(v);
      if (!arr) { arr = []; adjInterior.set(v, arr); }
      arr.push(u);
    }
  }

  const strainVals = new Float32Array(nv);
  let strainPct = new Float32Array(nv);
  let weftStrainPct = new Float32Array(nv);
  let warpStrainPct = new Float32Array(nv);
  let stressKpa = new Float32Array(nv);
  const curvRad = new Float32Array(nv);

  for (let i = 0; i < nv; i++) {
    strainVals[i] = strainCnt[i] > 0 ? strainSum[i] / strainCnt[i] : 0;
    if (areaSum[i] > 1e-10) {
      const invA = 1.0 / areaSum[i];
      strainPct[i] = Math.max(70.0, Math.min(200.0, (strainRatioSum[i] * invA) * 100.0));
      weftStrainPct[i] = Math.max(-50.0, Math.min(100.0, weftStrainSum[i] * invA));
      warpStrainPct[i] = Math.max(-50.0, Math.min(100.0, warpStrainSum[i] * invA));
      stressKpa[i] = Math.max(0.0, Math.min(300.0, stressKpaSum[i] * invA));
    } else {
      strainPct[i] = 100.0 + strainVals[i] * 100.0;
      weftStrainPct[i] = strainVals[i] * 100.0;
      warpStrainPct[i] = strainVals[i] * 100.0;
      stressKpa[i] = 0.0;
    }
    if (!isBoundary[i]) {
      curvRad[i] = dihedralCnt[i] > 0 ? dihedralSum[i] / dihedralCnt[i] : 0;
    }
  }

  for (let i = 0; i < nv; i++) {
    if (isBoundary[i]) {
      const nbs = adjInterior.get(i);
      if (nbs && nbs.length > 0) {
        let sum = 0;
        for (let k = 0; k < nbs.length; k++) sum += curvRad[nbs[k]];
        curvRad[i] = sum / nbs.length;
      } else {
        curvRad[i] = 0;
      }
    }
  }

  strainPct = smoothVertexScalar(strainPct, adjOffsets, adjList, 1);
  weftStrainPct = smoothVertexScalar(weftStrainPct, adjOffsets, adjList, 1);
  warpStrainPct = smoothVertexScalar(warpStrainPct, adjOffsets, adjList, 1);
  stressKpa = smoothVertexScalar(stressKpa, adjOffsets, adjList, 1);

  const fitPct = new Float32Array(nv);
  const strainColors = new Float32Array(nv * 3);
  const stressColors = new Float32Array(nv * 3);
  const fitColors = new Float32Array(nv * 3);
  const wrinkleColors = new Float32Array(nv * 3);

  const MAX_FOLD_RAD = (45 * Math.PI) / 180;
  const wearStrainExcess = Math.max(10.0, wearableStrainMaxPct - 100.0);
  const weftLimitExcess = Math.max(10.0, weftStrainLimitPct - 100.0);
  const warpLimitExcess = Math.max(10.0, warpStrainLimitPct - 100.0);
  const { strainMin, strainMax, stressMin, stressMax, fitTight, fitCantWear } = FIT_MAP_CONFIG;
  const strainSpan = Math.max(1.0, strainMax - strainMin);
  const stressSpan = Math.max(1.0, stressMax - stressMin);

  for (let i = 0; i < nv; i++) {
    // Exact CLO3D Fit Map % (bStrainBasedFitmap = true in libCloScene.dylib 0x2c00a60)
    let effWeftEx = weftLimitExcess;
    let effWarpEx = warpLimitExcess;
    let effWearEx = wearStrainExcess;
    if (hasExpStiff && areaSum[i] > 1e-10) {
      const invA = 1.0 / areaSum[i];
      const kuEff = kWeftEffSum[i] * invA;
      const kvEff = kWarpEffSum[i] * invA;
      effWeftEx = Math.max(10.0, cloGetStrainLimitPct(kuEff) - 100.0);
      effWarpEx = Math.max(10.0, cloGetStrainLimitPct(kvEff) - 100.0);
      effWearEx = Math.max(10.0, cloGetStrainLimitPct(0.5 * (kuEff + kvEff)) - 100.0);
    }
    const weftFit = (Math.max(0.0, weftStrainPct[i]) / effWeftEx) * 100.0;
    const warpFit = (Math.max(0.0, warpStrainPct[i]) / effWarpEx) * 100.0;
    const prinFit = (Math.max(0.0, strainPct[i] - 100.0) / effWearEx) * 100.0;
    fitPct[i] = Math.max(weftFit, warpFit, prinFit);

    const sc = sampleRamp((strainPct[i] - strainMin) / strainSpan, SPECTRUM_STOPS);
    strainColors[i * 3] = sc[0]; strainColors[i * 3 + 1] = sc[1]; strainColors[i * 3 + 2] = sc[2];

    const stc = sampleRamp((stressKpa[i] - stressMin) / stressSpan, SPECTRUM_STOPS);
    stressColors[i * 3] = stc[0]; stressColors[i * 3 + 1] = stc[1]; stressColors[i * 3 + 2] = stc[2];

    const fc = colorForFitPct(fitPct[i], fitTight, fitCantWear);
    fitColors[i * 3] = fc[0]; fitColors[i * 3 + 1] = fc[1]; fitColors[i * 3 + 2] = fc[2];

    const wc = sampleRamp(curvRad[i] / MAX_FOLD_RAD, WRINKLE_STOPS);
    wrinkleColors[i * 3] = wc[0]; wrinkleColors[i * 3 + 1] = wc[1]; wrinkleColors[i * 3 + 2] = wc[2];
  }

  return {
    vertNormals,
    strainVals,
    strainPct,
    stressKpa,
    fitPct,
    curvRad,
    nodalForceInt,
    dualArea: areaSum,
    adjOffsets,
    adjList,
    isBoundary,
    boundaryPairs: new Uint32Array(boundaryPairs),
    strainColors,
    stressColors,
    fitColors,
    wrinkleColors,
  };
}

// B3: Exact point-to-triangle closest point (Ericson, Real-Time Collision Detection)
function closestPointOnTriangle(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz, out) {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) { out[0] = ax; out[1] = ay; out[2] = az; return; }

  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) { out[0] = bx; out[1] = by; out[2] = bz; return; }

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    out[0] = ax + v * abx; out[1] = ay + v * aby; out[2] = az + v * abz;
    return;
  }

  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) { out[0] = cx; out[1] = cy; out[2] = cz; return; }

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    out[0] = ax + w * acx; out[1] = ay + w * acy; out[2] = az + w * acz;
    return;
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    out[0] = bx + w * (cx - bx); out[1] = by + w * (cy - by); out[2] = bz + w * (cz - bz);
    return;
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  out[0] = ax + abx * v + acx * w;
  out[1] = ay + aby * v + acy * w;
  out[2] = az + abz * v + acz * w;
}

function buildAvatarTriangleGrid(positions, indices, cellSize = 0.03) {
  const invCell = 1 / cellSize;
  const nf = indices.length / 3;
  const triNormals = new Float32Array(nf * 3);
  const grid = new Map();

  for (let t = 0; t < nf; t++) {
    const a = indices[t * 3] * 3;
    const b = indices[t * 3 + 1] * 3;
    const c = indices[t * 3 + 2] * 3;
    const ax = positions[a], ay = positions[a + 1], az = positions[a + 2];
    const bx = positions[b], by = positions[b + 1], bz = positions[b + 2];
    const cx = positions[c], cy = positions[c + 1], cz = positions[c + 2];

    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-12) {
      triNormals[t * 3] = nx / len;
      triNormals[t * 3 + 1] = ny / len;
      triNormals[t * 3 + 2] = nz / len;
    }

    const minX = Math.floor(Math.min(ax, bx, cx) * invCell);
    const maxX = Math.floor(Math.max(ax, bx, cx) * invCell);
    const minY = Math.floor(Math.min(ay, by, cy) * invCell);
    const maxY = Math.floor(Math.max(ay, by, cy) * invCell);
    const minZ = Math.floor(Math.min(az, bz, cz) * invCell);
    const maxZ = Math.floor(Math.max(az, bz, cz) * invCell);

    for (let gx = minX; gx <= maxX; gx++) {
      for (let gy = minY; gy <= maxY; gy++) {
        for (let gz = minZ; gz <= maxZ; gz++) {
          const key = `${gx},${gy},${gz}`;
          let bucket = grid.get(key);
          if (!bucket) {
            bucket = [];
            grid.set(key, bucket);
          }
          bucket.push(t);
        }
      }
    }
  }
  return { grid, cellSize, invCell, positions, indices, triNormals };
}

const _tmpClosest = new Float32Array(3);
const _queryStampBuf = { stamp: 1, seen: null };

// B3: Exact signed nearest point on avatar triangle mesh (continuous shells 0..5 + provable lower-bound break)
function querySignedAvatarDistance(spatial, x, y, z, outClosest = null) {
  const { grid, cellSize, invCell, positions, indices, triNormals } = spatial;
  const nf = indices.length / 3;
  if (!_queryStampBuf.seen || _queryStampBuf.seen.length < nf) {
    _queryStampBuf.seen = new Uint32Array(nf);
    _queryStampBuf.stamp = 1;
  }
  const seen = _queryStampBuf.seen;
  let stamp = ++_queryStampBuf.stamp;
  if (stamp >= 0xfffffffe) {
    seen.fill(0);
    _queryStampBuf.stamp = 1;
    stamp = 1;
  }

  const cx = Math.floor(x * invCell);
  const cy = Math.floor(y * invCell);
  const cz = Math.floor(z * invCell);

  let bestD2 = Infinity;
  let bestTri = -1;
  let bestQx = 0, bestQy = 0, bestQz = 0;

  for (let r = 0; r <= 5; r++) {
    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dz = -r; dz <= r; dz++) {
          if (r > 0 && Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) < r) continue;
          const bucket = grid.get(`${cx + dx},${cy + dy},${cz + dz}`);
          if (!bucket) continue;
          for (let k = 0; k < bucket.length; k++) {
            const t = bucket[k];
            if (seen[t] === stamp) continue;
            seen[t] = stamp;
            const a = indices[t * 3] * 3;
            const b = indices[t * 3 + 1] * 3;
            const c = indices[t * 3 + 2] * 3;
            closestPointOnTriangle(
              x, y, z,
              positions[a], positions[a + 1], positions[a + 2],
              positions[b], positions[b + 1], positions[b + 2],
              positions[c], positions[c + 1], positions[c + 2],
              _tmpClosest
            );
            const ddx = x - _tmpClosest[0];
            const ddy = y - _tmpClosest[1];
            const ddz = z - _tmpClosest[2];
            const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
            if (d2 < bestD2) {
              bestD2 = d2;
              bestTri = t;
              bestQx = _tmpClosest[0];
              bestQy = _tmpClosest[1];
              bestQz = _tmpClosest[2];
            }
          }
        }
      }
    }
    const minBound = Math.min(
      x - (cx - r) * cellSize, (cx + r + 1) * cellSize - x,
      y - (cy - r) * cellSize, (cy + r + 1) * cellSize - y,
      z - (cz - r) * cellSize, (cz + r + 1) * cellSize - z
    );
    if (bestD2 <= minBound * minBound) break;
  }

  if (bestTri === -1) return 0.15;
  const dist = Math.sqrt(bestD2);
  const nx = triNormals[bestTri * 3];
  const ny = triNormals[bestTri * 3 + 1];
  const nz = triNormals[bestTri * 3 + 2];
  const dot = (x - bestQx) * nx + (y - bestQy) * ny + (z - bestQz) * nz;
  if (outClosest) {
    outClosest[0] = bestQx; outClosest[1] = bestQy; outClosest[2] = bestQz;
    outClosest[3] = nx; outClosest[4] = ny; outClosest[5] = nz;
  }
  return dot >= 0 ? dist : -dist;
}

async function ensureAirGapComputed() {
  if (garmentDiag.airGapComputed && garmentDiag.pressureComputed) return true;
  if (!currentFileId || !currentMeta?.hasAvatar) {
    if (poseActive) return true;
    showToast('Air-Gap / Pressure map requires an avatar in this .sproj', 2600);
    return false;
  }
  const token = activeLoadToken;
  if (!avatarBodySpatial) {
    const ok = await loadAvatarData(false);
    if (!ok || !avatarBodySpatial || token !== activeLoadToken) return false;
  }

  const t0 = performance.now();
  const allMm = [];
  const allPress = [];
  let tightCount = 0;
  let penCount = 0;
  let contactCount = 0;
  let totalVerts = 0;
  const hit = new Float32Array(6);
  const { fitTight, fitCantWear, pressureMax } = FIT_MAP_CONFIG;

  for (const rec of pieceRecords) {
    const nv = rec.weldedWorld3d.length / 3;
    const weldedGapColors = new Float32Array(nv * 3);
    const weldedPressColors = new Float32Array(nv * 3);
    const weldedFitColors = new Float32Array(nv * 3);
    const rawPress = new Float32Array(nv);
    const fInt = rec.nodalForceInt;
    const dualA = rec.dualArea;

    for (let i = 0; i < nv; i++) {
      const signedM = querySignedAvatarDistance(
        avatarBodySpatial,
        rec.weldedWorld3d[i * 3],
        rec.weldedWorld3d[i * 3 + 1],
        rec.weldedWorld3d[i * 3 + 2],
        hit
      );
      const dmm = signedM * 1000;
      allMm.push(dmm);
      totalVerts++;
      if (dmm < -0.5) penCount++;
      if (dmm < 4.0) tightCount++;
      if (dmm < -0.5) {
        weldedGapColors[i * 3] = 0.93;
        weldedGapColors[i * 3 + 1] = 0.28;
        weldedGapColors[i * 3 + 2] = 0.60;
      } else {
        const c = sampleRamp(Math.max(0, dmm) / 50.0, AIRGAP_STOPS);
        weldedGapColors[i * 3] = c[0];
        weldedGapColors[i * 3 + 1] = c[1];
        weldedGapColors[i * 3 + 2] = c[2];
      }

      let cw = 0.0;
      if (dmm <= 4.8) cw = 1.0;
      else if (dmm < 6.8) cw = (6.8 - dmm) / 2.0;
      let pKpa = 0.0;
      if (cw > 0.0 && fInt && dualA && dualA[i] > 1e-9) {
        const fnInward = -(fInt[i * 3] * hit[3] + fInt[i * 3 + 1] * hit[4] + fInt[i * 3 + 2] * hit[5]);
        pKpa = Math.max(0.0, fnInward / (dualA[i] * 1000.0)) * cw;
      }
      if (dmm < -1.5 && rec.stressKpa && rec.stressKpa[i] > 12.0) {
        const tScale = Math.min(1.0, rec.stressKpa[i] / 40.0);
        pKpa = Math.max(pKpa, Math.min(pressureMax, (-dmm - 1.5) * 0.45 * tScale));
      }
      rawPress[i] = pKpa;

      if (rec.fitPct && dmm < -3.0 && rec.stressKpa && rec.stressKpa[i] > 20.0 && rec.fitPct[i] < fitCantWear) {
        rec.fitPct[i] = fitCantWear + Math.min(20.0, (-dmm - 3.0) * 5.0);
      }
    }

    const smoothP = rec.adjOffsets && rec.adjList
      ? smoothVertexScalar(rawPress, rec.adjOffsets, rec.adjList, 2)
      : rawPress;
    rec.pressureKpa = smoothP;
    for (let i = 0; i < nv; i++) {
      const pk = smoothP[i];
      allPress.push(pk);
      if (pk >= 0.05) contactCount++;
      const pc = colorForPressureKpa(pk, pressureMax);
      weldedPressColors[i * 3] = pc[0];
      weldedPressColors[i * 3 + 1] = pc[1];
      weldedPressColors[i * 3 + 2] = pc[2];
      const fc = colorForFitPct(rec.fitPct ? rec.fitPct[i] : 0, fitTight, fitCantWear);
      weldedFitColors[i * 3] = fc[0];
      weldedFitColors[i * 3 + 1] = fc[1];
      weldedFitColors[i * 3 + 2] = fc[2];
    }

    rec.airgapColors = expandWeldedToRender(weldedGapColors, 3, rec.triPosMap);
    rec.pressureColors = expandWeldedToRender(weldedPressColors, 3, rec.triPosMap);
    rec.fitColors = expandWeldedToRender(weldedFitColors, 3, rec.triPosMap);
  }

  allMm.sort((a, b) => a - b);
  allPress.sort((a, b) => a - b);
  const n = allMm.length || 1;
  const nP = allPress.length || 1;
  garmentDiag.airGapComputed = true;
  garmentDiag.airGapMinMm = allMm[0] || 0;
  garmentDiag.airGapMedianMm = allMm[Math.floor(n * 0.5)] || 0;
  garmentDiag.airGapP95Mm = allMm[Math.floor(n * 0.95)] || 0;
  garmentDiag.airGapTightPct = (tightCount / n) * 100;
  garmentDiag.airGapPenPct = (penCount / n) * 100;
  garmentDiag.pressureComputed = true;
  garmentDiag.pressureP95Kpa = allPress[Math.min(nP - 1, Math.floor(nP * 0.95))] || 0;
  garmentDiag.pressureMaxKpa = allPress[nP - 1] || 0;
  garmentDiag.pressureContactPct = (contactCount / Math.max(1, totalVerts)) * 100;
  showToast(`Exact Air-Gap & Pressure computed in ${Math.round(performance.now() - t0)} ms`, 1800);
  return true;
}

function expandWeldedToRender(weldedArr, stride, triPosMap) {
  if (!triPosMap) return weldedArr;
  const out = new Float32Array(triPosMap.length * stride);
  for (let i = 0; i < triPosMap.length; i++) {
    const vi = triPosMap[i];
    for (let k = 0; k < stride; k++) out[i * stride + k] = weldedArr[vi * stride + k];
  }
  return out;
}

function clearGarment() {
  // B7: Recursively dispose every geometry, material, and cloned texture in garmentGroup
  garmentGroup.traverse((obj) => {
    if (obj === garmentGroup || obj === buttonsGroup) return;
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) disposeMaterialAndClones(obj.material);
  });
  for (const rec of pieceRecords) {
    disposeMaterialAndClones(rec.pbrMat);
    disposeMaterialAndClones(rec.clayMat);
    disposeMaterialAndClones(rec.pieceMat);
    disposeMaterialAndClones(rec.diagMat);
    disposeMaterialAndClones(rec.normalMat);
  }
  garmentGroup.clear();
  buttonsGroup.clear();
  garmentGroup.add(buttonsGroup);
  garmentGroup.rotation.y = 0;

  disposeAllCachedTextures();
  pieceRecords = [];
  buttonRecords = [];
  zipperPatchRecords = [];
  zipperHwRecords = [];
  seamClusters = [];
  pokeImpulses.length = 0;
  selectedPieceIdx = -1;
  selectedPanelEl.classList.add('hidden');
}

function clearAvatar() {
  avatarGroup.traverse((obj) => {
    if (obj.isMesh) {
      obj.geometry.dispose();
      disposeMaterialAndClones(obj.material);
    }
  });
  avatarGroup.clear();
  avatarGroup.rotation.y = 0;
  avatarLoadedForId = null;
  avatarBodySpatial = null;
  avatarGroup.visible = false;
  btnAvatar.classList.remove('active');
}

function unpackHeaderAndBody(arrayBuffer) {
  const dv = new DataView(arrayBuffer);
  const headerLen = dv.getUint32(0, true);
  const metaStr = new TextDecoder('utf-8').decode(new Uint8Array(arrayBuffer, 4, headerLen));
  const meta = JSON.parse(metaStr);
  const bodyOffset = 4 + headerLen;
  return { meta, bodyOffset };
}

// B5 + G3: Calibrated fabric PBR material with independent diffuse/normal Matrix3 UV transforms
function makeFabricMaterial(fileId, fab, isHardware = false) {
  const c = fab?.color || [0.92, 0.92, 0.92, 1];
  const color = new THREE.Color(c[0], c[1], c[2]);
  const rawMetal = Math.min(1, Math.max(0.0, fab?.metalness ?? 0.0));
  // G3: Non-metallic Style3D textiles store subtle sheen (~0.13) in metalness; scale softly so white cotton stays crisp
  const metalness = isHardware || rawMetal >= 0.45 ? rawMetal : rawMetal * 0.25;
  const mat = new THREE.MeshStandardMaterial({
    color,
    roughness: Math.min(1, Math.max(0.15, fab?.roughness ?? 0.82)),
    metalness,
    side: THREE.DoubleSide,
    transparent: (fab?.alpha ?? 1) < 0.98,
    opacity: fab?.alpha ?? 1,
  });

  if (fileId && fab?.diffuse?.name) {
    mat.map = getConfiguredTexture(fileId, fab.diffuse, true);
    if (fab.diffuse.name.toLowerCase().includes('zipper')) {
      mat.alphaTest = 0.25;
    }
  }
  if (fileId && fab?.normal?.name) {
    mat.normalMap = getConfiguredTexture(fileId, fab.normal, false);
    const ns = fab.normalStrength ?? 0.7;
    mat.normalScale = new THREE.Vector2(ns * 0.65, ns * 0.65);
  }
  return mat;
}

// B5: Store millimeter UV coordinates transformed by piece fabricMatrix (per-channel repeat/angle lives on Texture.matrix!)
function computeMmUVArray(rawUvVec3, count, fabricMatrix) {
  const out = new Float32Array(count * 2);
  const m = fabricMatrix || [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (let i = 0; i < count; i++) {
    const ux = rawUvVec3[i * 3];
    const uy = rawUvVec3[i * 3 + 1];
    out[i * 2] = m[0] * ux + m[4] * uy + m[12];
    out[i * 2 + 1] = m[1] * ux + m[5] * uy + m[13];
  }
  return out;
}

// G1: Weld cross-piece seam boundary vertices within 2.5 mm so Wind Play never tears seams
function buildSeamClusters() {
  const cellSize = 0.004; // 4 mm spatial hash
  const inv = 1 / cellSize;
  const buckets = new Map();
  const nodes = [];

  for (let p = 0; p < pieceRecords.length; p++) {
    const rec = pieceRecords[p];
    const nv = rec.weldedWorld3d.length / 3;
    for (let v = 0; v < nv; v++) {
      if (!rec.isBoundary[v]) continue;
      const x = rec.weldedWorld3d[v * 3];
      const y = rec.weldedWorld3d[v * 3 + 1];
      const z = rec.weldedWorld3d[v * 3 + 2];
      const nodeIdx = nodes.length;
      nodes.push({ p, v, x, y, z, cluster: -1 });
      const key = `${Math.floor(x * inv)},${Math.floor(y * inv)},${Math.floor(z * inv)}`;
      let b = buckets.get(key);
      if (!b) { b = []; buckets.set(key, b); }
      b.push(nodeIdx);
    }
  }

  const maxD2 = 0.0025 * 0.0025; // 2.5 mm
  const minSelfSeam2d2 = 0.015 * 0.015; // 15 mm in 2D pattern space distinguishes folded self-seams from adjacent hem vertices
  const clusters = [];
  for (let i = 0; i < nodes.length; i++) {
    const ni = nodes[i];
    if (ni.cluster !== -1) continue;
    const cx = Math.floor(ni.x * inv);
    const cy = Math.floor(ni.y * inv);
    const cz = Math.floor(ni.z * inv);
    const members = [ni];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const b = buckets.get(`${cx + dx},${cy + dy},${cz + dz}`);
          if (!b) continue;
          for (let k = 0; k < b.length; k++) {
            const j = b[k];
            if (j <= i) continue;
            const nj = nodes[j];
            if (nj.cluster !== -1) continue;
            if (nj.p === ni.p) {
              const f2 = pieceRecords[ni.p].weldedFlat2d;
              if (!f2) continue;
              const d2d = (f2[ni.v * 3] - f2[nj.v * 3]) ** 2 + (f2[ni.v * 3 + 1] - f2[nj.v * 3 + 1]) ** 2;
              if (d2d < minSelfSeam2d2) continue;
            }
            const d2 = (ni.x - nj.x) ** 2 + (ni.y - nj.y) ** 2 + (ni.z - nj.z) ** 2;
            if (d2 <= maxD2) {
              members.push(nj);
            }
          }
        }
      }
    }
    if (members.length > 1) {
      const cid = clusters.length;
      let avgMob = 0;
      for (const m of members) {
        m.cluster = cid;
        avgMob += pieceRecords[m.p].weldedMobility[m.v];
      }
      avgMob /= members.length;
      for (const m of members) {
        pieceRecords[m.p].weldedMobility[m.v] = avgMob;
      }
      clusters.push(members);
    }
  }
  seamClusters = clusters;
}

// B6: Build and anchor 3D button instances onto host cloth piece triangles
const _bP0 = new THREE.Vector3();
const _bP1 = new THREE.Vector3();
const _bP2 = new THREE.Vector3();
const _bPos = new THREE.Vector3();
const _bE1 = new THREE.Vector3();
const _bE2 = new THREE.Vector3();
const _bNorm = new THREE.Vector3();
const _bTan = new THREE.Vector3();
const _bBitan = new THREE.Vector3();
const _bMat = new THREE.Matrix4();
const _bQuat = new THREE.Quaternion();
const _bRotZ = new THREE.Quaternion();

function buildButtons(meta, arrayBuffer, bodyOffset, fileId) {
  buttonsGroup.clear();
  buttonRecords = [];
  zipperPatchRecords = [];
  zipperHwRecords = [];

  // 1. 3D Buttons
  if (meta.buttons && meta.buttons.length && meta.buttonMeshes) {
    const templates = new Map();
    for (const [styleKey, bm] of Object.entries(meta.buttonMeshes)) {
      const rawPos = new Float32Array(arrayBuffer, bodyOffset + bm.buffers.pos.offset, bm.buffers.pos.length / 4);
      const tri = new Uint32Array(arrayBuffer, bodyOffset + bm.buffers.tri.offset, bm.buffers.tri.length / 4);
      const scaledPos = new Float32Array(rawPos.length);
      for (let i = 0; i < rawPos.length; i++) scaledPos[i] = rawPos[i] * MM_TO_M;

      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(scaledPos, 3));
      geom.setIndex(new THREE.BufferAttribute(new Uint32Array(tri), 1));
      geom.computeVertexNormals();

      const mats = [];
      if (bm.subMeshes && bm.subMeshes.length) {
        for (let s = 0; s < bm.subMeshes.length; s++) {
          const sm = bm.subMeshes[s];
          geom.addGroup(sm.startFace * 3, sm.faceCount * 3, s);
          mats.push(makeFabricMaterial(fileId, sm.material, true));
        }
      } else {
        mats.push(new THREE.MeshStandardMaterial({ color: 0xd99b26, roughness: 0.4, metalness: 0.8 }));
      }
      templates.set(styleKey, { geom, mats });
    }

    for (const b of meta.buttons) {
      const tpl = templates.get(b.styleKey);
      const hostRec = pieceRecords[b.pieceIdx];
      if (!tpl || !hostRec) continue;
      const mesh = new THREE.Mesh(tpl.geom, tpl.mats);
      mesh.name = b.name;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      buttonsGroup.add(mesh);
      buttonRecords.push({ meta: b, hostRec, mesh });
    }
  }

  // 2. B6: Zipper Teeth Patches (normalized UVs over solid white tape, +0.4 mm outward normal offset)
  for (const zp of meta.zipperPatches || []) {
    const hostRec = pieceRecords[zp.hostPieceIdx];
    if (!hostRec) continue;
    const bindVerts = new Uint32Array(arrayBuffer, bodyOffset + zp.buffers.bindVerts.offset, zp.buffers.bindVerts.length / 4);
    const bindBary = new Float32Array(arrayBuffer, bodyOffset + zp.buffers.bindBary.offset, zp.buffers.bindBary.length / 4);
    const uvArr = new Float32Array(arrayBuffer, bodyOffset + zp.buffers.uv.offset, zp.buffers.uv.length / 4);
    const tri = new Uint32Array(arrayBuffer, bodyOffset + zp.buffers.tri.offset, zp.buffers.tri.length / 4);

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(zp.nv * 3), 3));
    geom.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvArr), 2));
    geom.setIndex(new THREE.BufferAttribute(new Uint32Array(tri), 1));

    const mat = makeFabricMaterial(fileId, zp.material, true);
    mat.alphaTest = 0.25;
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -1.0;
    mat.polygonOffsetUnits = -2.0;

    const mesh = new THREE.Mesh(geom, mat);
    mesh.name = zp.name;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    buttonsGroup.add(mesh);
    zipperPatchRecords.push({
      meta: zp,
      hostRec,
      bindVerts: new Uint32Array(bindVerts),
      bindBary: new Float32Array(bindBary),
      mesh,
    });
  }

  // 3. B6: Zipper 3D Slider & Puller Hardware
  for (const zhw of meta.zipperHardware || []) {
    const hostRec = pieceRecords[zhw.hostPieceIdx];
    if (!hostRec) continue;
    const hwGroup = new THREE.Group();
    hwGroup.name = zhw.name;
    for (const part of zhw.parts || []) {
      const rawPos = new Float32Array(arrayBuffer, bodyOffset + part.buffers.pos.offset, part.buffers.pos.length / 4);
      const tri = new Uint32Array(arrayBuffer, bodyOffset + part.buffers.tri.offset, part.buffers.tri.length / 4);
      const scaledPos = new Float32Array(rawPos.length);
      const lo = part.localOffsetMm || [0, 0, 0];
      for (let i = 0; i < rawPos.length / 3; i++) {
        scaledPos[i * 3] = (rawPos[i * 3] + lo[0]) * MM_TO_M;
        scaledPos[i * 3 + 1] = (rawPos[i * 3 + 1] + lo[1]) * MM_TO_M;
        scaledPos[i * 3 + 2] = (rawPos[i * 3 + 2] + lo[2]) * MM_TO_M;
      }
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(scaledPos, 3));
      geom.setIndex(new THREE.BufferAttribute(new Uint32Array(tri), 1));
      geom.computeVertexNormals();
      const mat = makeFabricMaterial(fileId, part.material, true);
      const mesh = new THREE.Mesh(geom, mat);
      mesh.name = part.name;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      hwGroup.add(mesh);
    }
    buttonsGroup.add(hwGroup);
    zipperHwRecords.push({ meta: zhw, hostRec, group: hwGroup });
  }

  updateButtonTransforms();
}

function updateButtonTransforms() {
  for (const br of buttonRecords) {
    const { meta: b, hostRec, mesh } = br;
    mesh.visible = hostRec.mesh.visible;
    const fv = b.faceVertices;
    const w = b.barycentric;
    const wp = hostRec.liveWeldedPos;
    const ex = hostRec.mesh.position;

    const i0 = fv[0] * 3, i1 = fv[1] * 3, i2 = fv[2] * 3;
    if (i0 + 2 >= wp.length || i1 + 2 >= wp.length || i2 + 2 >= wp.length) continue;

    _bP0.set(wp[i0] + ex.x, wp[i0 + 1] + ex.y, wp[i0 + 2] + ex.z);
    _bP1.set(wp[i1] + ex.x, wp[i1 + 1] + ex.y, wp[i1 + 2] + ex.z);
    _bP2.set(wp[i2] + ex.x, wp[i2 + 1] + ex.y, wp[i2 + 2] + ex.z);

    _bPos.set(
      _bP0.x * w[0] + _bP1.x * w[1] + _bP2.x * w[2],
      _bP0.y * w[0] + _bP1.y * w[1] + _bP2.y * w[2],
      _bP0.z * w[0] + _bP1.z * w[1] + _bP2.z * w[2]
    );

    _bE1.subVectors(_bP1, _bP0);
    _bE2.subVectors(_bP2, _bP0);
    _bNorm.crossVectors(_bE1, _bE2);
    if (_bNorm.lengthSq() < 1e-12) _bNorm.set(0, 0, 1);
    else _bNorm.normalize();
    if (b.invert) _bNorm.negate();

    // Ensure outward normal faces away from garment center if ambiguous
    const outCheck = _bPos.clone().sub(garmentCenter);
    if (!b.invert && _bNorm.dot(outCheck) < 0) _bNorm.negate();

    _bTan.copy(_bE1);
    if (_bTan.lengthSq() < 1e-12) _bTan.set(1, 0, 0);
    else _bTan.normalize();
    _bBitan.crossVectors(_bNorm, _bTan).normalize();
    _bTan.crossVectors(_bBitan, _bNorm).normalize();

    _bMat.makeBasis(_bTan, _bBitan, _bNorm);
    _bQuat.setFromRotationMatrix(_bMat);
    if (b.angle) {
      _bRotZ.setFromAxisAngle(new THREE.Vector3(0, 0, 1), (b.angle * Math.PI) / 180);
      _bQuat.multiply(_bRotZ);
    }

    mesh.position.copy(_bPos).addScaledVector(_bNorm, 0.0008);
    mesh.quaternion.copy(_bQuat);
  }

  // B6: Update barycentrically bound Zipper Teeth Patches (+0.4 mm outward along host triangle normal)
  for (const zpr of zipperPatchRecords) {
    const { meta: zp, hostRec, bindVerts, bindBary, mesh } = zpr;
    mesh.visible = hostRec.mesh.visible;
    const wp = hostRec.liveWeldedPos;
    const ex = hostRec.mesh.position;
    const posAttr = mesh.geometry.getAttribute('position');
    const out = posAttr.array;

    for (let i = 0; i < zp.nv; i++) {
      const i0 = bindVerts[i * 3] * 3;
      const i1 = bindVerts[i * 3 + 1] * 3;
      const i2 = bindVerts[i * 3 + 2] * 3;
      const w0 = bindBary[i * 3];
      const w1 = bindBary[i * 3 + 1];
      const w2 = bindBary[i * 3 + 2];

      _bP0.set(wp[i0] + ex.x, wp[i0 + 1] + ex.y, wp[i0 + 2] + ex.z);
      _bP1.set(wp[i1] + ex.x, wp[i1 + 1] + ex.y, wp[i1 + 2] + ex.z);
      _bP2.set(wp[i2] + ex.x, wp[i2 + 1] + ex.y, wp[i2 + 2] + ex.z);

      _bPos.set(
        _bP0.x * w0 + _bP1.x * w1 + _bP2.x * w2,
        _bP0.y * w0 + _bP1.y * w1 + _bP2.y * w2,
        _bP0.z * w0 + _bP1.z * w1 + _bP2.z * w2
      );
      _bE1.subVectors(_bP1, _bP0);
      _bE2.subVectors(_bP2, _bP0);
      _bNorm.crossVectors(_bE1, _bE2);
      if (_bNorm.lengthSq() < 1e-12) _bNorm.set(0, 0, 1);
      else _bNorm.normalize();
      if (_bNorm.dot(_bPos.clone().sub(garmentCenter)) < 0) _bNorm.negate();

      out[i * 3] = _bPos.x + _bNorm.x * 0.0004;
      out[i * 3 + 1] = _bPos.y + _bNorm.y * 0.0004;
      out[i * 3 + 2] = _bPos.z + _bNorm.z * 0.0004;
    }
    posAttr.needsUpdate = true;
    mesh.geometry.computeVertexNormals();
    mesh.geometry.computeBoundingSphere();
  }

  // B6: Update 3D Zipper Slider & Puller Hardware anchored along host zipper tape seam edge
  const _tPos = new THREE.Vector3();
  for (const hwr of zipperHwRecords) {
    const { meta: hw, hostRec, group } = hwr;
    group.visible = hostRec.mesh.visible;
    const wp = hostRec.liveWeldedPos;
    const ex = hostRec.mesh.position;

    const evalBary = (fv, bw, dst) => {
      const i0 = fv[0] * 3, i1 = fv[1] * 3, i2 = fv[2] * 3;
      _bP0.set(wp[i0] + ex.x, wp[i0 + 1] + ex.y, wp[i0 + 2] + ex.z);
      _bP1.set(wp[i1] + ex.x, wp[i1 + 1] + ex.y, wp[i1 + 2] + ex.z);
      _bP2.set(wp[i2] + ex.x, wp[i2 + 1] + ex.y, wp[i2 + 2] + ex.z);
      dst.set(
        _bP0.x * bw[0] + _bP1.x * bw[1] + _bP2.x * bw[2],
        _bP0.y * bw[0] + _bP1.y * bw[1] + _bP2.y * bw[2],
        _bP0.z * bw[0] + _bP1.z * bw[1] + _bP2.z * bw[2]
      );
    };

    evalBary(hw.anchorVerts, hw.anchorBary, _bPos);
    _bE1.subVectors(_bP1, _bP0);
    _bE2.subVectors(_bP2, _bP0);
    _bNorm.crossVectors(_bE1, _bE2);
    if (_bNorm.lengthSq() < 1e-12) _bNorm.set(0, 0, 1);
    else _bNorm.normalize();
    if (_bNorm.dot(_bPos.clone().sub(garmentCenter)) < 0) _bNorm.negate();

    evalBary(hw.tangentVerts, hw.tangentBary, _tPos);
    // Upward Y axis along zipper edge
    _bBitan.subVectors(_tPos, _bPos).multiplyScalar(hw.tangentSign || -1.0);
    // Gram-Schmidt orthogonalize Y against outward normal Z
    _bBitan.addScaledVector(_bNorm, -_bBitan.dot(_bNorm));
    if (_bBitan.lengthSq() < 1e-12) _bBitan.set(0, 1, 0);
    else _bBitan.normalize();
    _bTan.crossVectors(_bBitan, _bNorm).normalize();

    _bMat.makeBasis(_bTan, _bBitan, _bNorm);
    group.position.copy(_bPos).addScaledVector(_bNorm, 0.0012);
    group.quaternion.setFromRotationMatrix(_bMat);
  }
}

function renderPhysicsSummary(meta) {
  const fabs = Object.values(meta.fabrics || {});
  const primaryFab = fabs[0] || {};
  const ph = primaryFab.physics || {};
  const p0Sim = meta.pieces?.[0]?.sim || {};
  const simInfo = meta.simInfo || {};

  if (simBadgeEl) {
    simBadgeEl.classList.remove('hidden', 'flat');
    if (garmentDiag.isSimulated) {
      simBadgeEl.textContent = '✓ Physics Draped';
    } else {
      simBadgeEl.textContent = '⚠ Pre-Sim / Flat';
      simBadgeEl.classList.add('flat');
    }
  }
  if (physStatusTagEl) {
    physStatusTagEl.textContent = garmentDiag.isSimulated ? 'DRAPED 3D' : 'UNSIMULATED';
  }
  if (!physicsSummaryEl) return;

  // G2: Full Warp/Weft/Bias bending + shearing + friction readout
  const bendStr = ph.bendingWarp
    ? `${Math.round(ph.bendingWarp)}/${Math.round(ph.bendingWeft)}/${Math.round(ph.bendingBias)}`
    : '—';
  const shearStr = ph.shearing ? `${Math.round(ph.shearing / 1000)}k` : '—';

  physicsSummaryEl.innerHTML = `
    <div class="kv"><span class="k">3D Strain (Mean / Max)</span><span class="v">${garmentDiag.meanAbsStrainPct.toFixed(2)}% / ${garmentDiag.maxStrainPct.toFixed(1)}%</span></div>
    <div class="kv"><span class="k">Tension (&gt;2%) · Folds</span><span class="v">${garmentDiag.tensionPct.toFixed(1)}% · ${garmentDiag.sharpFoldPct.toFixed(1)}%</span></div>
    <div class="kv"><span class="k">Seams · Particle Dist</span><span class="v">${simInfo.seamPairs || 0} pairs · ${p0Sim.particleDistanceMm || '—'} mm</span></div>
    <div class="kv"><span class="k">Weight · Thickness</span><span class="v">${ph.weightGsm ? ph.weightGsm.toFixed(0) + ' g/m²' : '—'} · ${ph.thicknessMm ? ph.thicknessMm.toFixed(2) + ' mm' : '—'}</span></div>
    <div class="kv"><span class="k">Stretch (W/Wf) · Shear</span><span class="v">${ph.stretchWarp ? Math.round(ph.stretchWarp / 1000) + 'k/' + Math.round(ph.stretchWeft / 1000) + 'k' : '—'} · ${shearStr}</span></div>
    <div class="kv"><span class="k">Bend (W/Wf/B) · Frict</span><span class="v">${bendStr} · ${(ph.frictionDynamic ?? 0).toFixed(2)}</span></div>
  `;
}

function updateLegendUI() {
  const specGrad = 'linear-gradient(90deg, #519aff 0%, #27e3ff 14%, #27ffc6 29%, #39ff27 43%, #ffff00 57%, #ff9900 71%, #ff5d00 86%, #f60000 100%)';
  if (shadeMode === 'fit') {
    const { fitTight, fitCantWear } = FIT_MAP_CONFIG;
    legendCardEl.classList.remove('hidden');
    legendTitleEl.textContent = isLightGallery ? '试身舒适度' : 'Fit Wearability Map (CLO3D Scale)';
    legendBarEl.style.background = 'linear-gradient(90deg, #dfe4ed 0%, #dfe4ed 60%, #facc15 68%, #ff9900 84%, #f60000 88%, #f60000 100%)';
    legendTicksEl.innerHTML = isLightGallery
      ? `<span>舒适</span><span>偏紧 ${fitTight.toFixed(0)}%</span><span>过紧 ${fitCantWear.toFixed(0)}%+</span>`
      : `<span>Comfort &lt;${fitTight.toFixed(0)}%</span><span>Tight ${fitTight.toFixed(0)}%</span><span>Can't Wear ${fitCantWear.toFixed(0)}%+</span>`;
    legendStatsEl.innerHTML = isLightGallery
      ? `偏紧 ${garmentDiag.fitTightPct.toFixed(1)}% · 过紧 ${garmentDiag.fitCantWearPct.toFixed(1)}%`
      : `Tight: ${garmentDiag.fitTightPct.toFixed(1)}% · Can't Wear: ${garmentDiag.fitCantWearPct.toFixed(1)}%`;
  } else if (shadeMode === 'pressure' && garmentDiag.pressureComputed) {
    const pMax = FIT_MAP_CONFIG.pressureMax;
    legendCardEl.classList.remove('hidden');
    legendTitleEl.textContent = isLightGallery ? `接触压力 (0-${pMax.toFixed(1)} kPa)` : `Contact Pressure Map (CLO3D 0–${pMax.toFixed(1)} kPa)`;
    legendBarEl.style.background = 'linear-gradient(90deg, #d6dce6 0%, #519aff 12%, #27e3ff 26%, #39ff27 52%, #ffff00 68%, #ff7800 84%, #f60000 100%)';
    legendTicksEl.innerHTML = `<span>0</span><span>${(pMax * 0.5).toFixed(1)}</span><span>${pMax.toFixed(1)}+ kPa</span>`;
    legendStatsEl.innerHTML = isLightGallery
      ? `接触 ${garmentDiag.pressureContactPct.toFixed(1)}% · P95 ${garmentDiag.pressureP95Kpa.toFixed(2)} kPa`
      : `Contact: ${garmentDiag.pressureContactPct.toFixed(1)}% · P95: ${garmentDiag.pressureP95Kpa.toFixed(2)} kPa<br/>Peak: ${garmentDiag.pressureMaxKpa.toFixed(2)} kPa · Ref capillary: 4.30 kPa`;
  } else if (shadeMode === 'stress') {
    const sMax = FIT_MAP_CONFIG.stressMax;
    legendCardEl.classList.remove('hidden');
    legendTitleEl.textContent = isLightGallery ? `面料应力 (0-${sMax.toFixed(0)} kPa)` : `Fabric Stress Map (CLO3D 0–${sMax.toFixed(0)} kPa)`;
    legendBarEl.style.background = specGrad;
    legendTicksEl.innerHTML = `<span>0</span><span>${(sMax * 0.5).toFixed(0)}</span><span>${sMax.toFixed(0)}+ kPa</span>`;
    legendStatsEl.innerHTML = isLightGallery
      ? `中位 ${garmentDiag.stressMedianKpa.toFixed(1)} · P95 ${garmentDiag.stressP95Kpa.toFixed(1)} kPa`
      : `Med: ${garmentDiag.stressMedianKpa.toFixed(1)} · P95: ${garmentDiag.stressP95Kpa.toFixed(1)} kPa<br/>Peak: ${garmentDiag.stressMaxKpa.toFixed(1)} kPa`;
  } else if (shadeMode === 'strain') {
    const { strainMin, strainMax } = FIT_MAP_CONFIG;
    const span = strainMax - strainMin;
    legendCardEl.classList.remove('hidden');
    legendTitleEl.textContent = isLightGallery ? `拉伸应变 (${strainMin.toFixed(0)}%-${strainMax.toFixed(0)}%)` : `Physics Strain Map (CLO3D ${strainMin.toFixed(0)}%–${strainMax.toFixed(0)}%)`;
    legendBarEl.style.background = specGrad;
    legendTicksEl.innerHTML = `<span>${strainMin.toFixed(0)}%</span><span>${(strainMin + span * 0.5).toFixed(0)}%</span><span>${strainMax.toFixed(0)}%+</span>`;
    legendStatsEl.innerHTML = isLightGallery
      ? `P95 ${garmentDiag.p95StrainRatioPct.toFixed(1)}% · 峰值 ${garmentDiag.maxStrainRatioPct.toFixed(1)}%`
      : `P95: ${garmentDiag.p95StrainRatioPct.toFixed(1)}% · Peak: ${garmentDiag.maxStrainRatioPct.toFixed(1)}%<br/>Mean |ε|: ${garmentDiag.meanAbsStrainPct.toFixed(2)}% · Tension &gt;2%: ${garmentDiag.tensionPct.toFixed(1)}%`;
  } else if (shadeMode === 'wrinkle') {
    legendCardEl.classList.remove('hidden');
    legendTitleEl.textContent = isLightGallery ? '褶皱曲率' : 'Wrinkle Dihedral Fold Map';
    legendBarEl.style.background = 'linear-gradient(90deg, #212b40 0%, #14ada6 20%, #f59e0b 52%, #f43f5e 100%)';
    legendTicksEl.innerHTML = isLightGallery
      ? '<span>平整 0°</span><span>柔和 15°</span><span>深折 45°+</span>'
      : '<span>0° flat</span><span>9° wave</span><span>23° crease</span><span>45°+ fold</span>';
    legendStatsEl.innerHTML = isLightGallery
      ? `均值 ${garmentDiag.meanCurvDeg.toFixed(1)}° · P95 ${garmentDiag.wrinkleP95Deg.toFixed(1)}°`
      : `Mean: ${garmentDiag.meanCurvDeg.toFixed(1)}° · P95: ${garmentDiag.wrinkleP95Deg.toFixed(1)}°<br/>Sharp creases (&gt;20°): ${garmentDiag.sharpFoldPct.toFixed(1)}%`;
  } else if (shadeMode === 'airgap' && garmentDiag.airGapComputed) {
    legendCardEl.classList.remove('hidden');
    legendTitleEl.textContent = isLightGallery ? '人台松量 (mm)' : 'Exact Signed Air-Gap vs Avatar (mm)';
    legendBarEl.style.background = 'linear-gradient(90deg, #ec4899 0%, #ef4444 8%, #f59e0b 22%, #22c55e 46%, #38bdf8 76%, #6366f1 100%)';
    legendTicksEl.innerHTML = isLightGallery
      ? '<span>贴肤 0mm</span><span>10mm</span><span>50+mm</span>'
      : '<span>&lt;0 pen</span><span>2mm</span><span>10mm</span><span>25mm</span><span>50+mm</span>';
    legendStatsEl.innerHTML = isLightGallery
      ? `最小 ${garmentDiag.airGapMinMm.toFixed(1)} mm · 中位 ${garmentDiag.airGapMedianMm.toFixed(1)} mm`
      : `Min: ${garmentDiag.airGapMinMm.toFixed(1)}mm · Med: ${garmentDiag.airGapMedianMm.toFixed(1)}mm · P95: ${garmentDiag.airGapP95Mm.toFixed(1)}mm<br/>Tight (&lt;4mm): ${garmentDiag.airGapTightPct.toFixed(1)}% · Pen (&lt;-0.5mm): ${garmentDiag.airGapPenPct.toFixed(1)}%`;
  } else {
    legendCardEl.classList.add('hidden');
  }
}

async function loadSprojBundle(fileId, arrayBuffer, loadToken) {
  const tClient0 = performance.now();
  const { meta, bodyOffset } = unpackHeaderAndBody(arrayBuffer);
  const draco = await getDraco();
  if (loadToken !== activeLoadToken) return;

  clearGarment();
  clearAvatar();
  currentFileId = fileId;
  currentMeta = meta;
  syncFitMapConfigFromMeta(meta);
  windPlayOn = false;
  btnWind.classList.remove('active');

  const decodedPieces = [];
  const box3D = new THREE.Box3();
  const box2D = new THREE.Box3();
  const tmpV = new THREE.Vector3();
  const m3 = new THREE.Matrix4();
  const m2 = new THREE.Matrix4();

  let hasAnyDiffuseTex = false;
  for (const p of meta.pieces || []) {
    if (!p.isZipper && meta.fabrics?.[p.fabricId]?.diffuse?.name) hasAnyDiffuseTex = true;
  }

  for (let idx = 0; idx < meta.pieces.length; idx++) {
    const p = meta.pieces[idx];
    const b = p.buffers;
    const pcBytes = new Uint8Array(arrayBuffer, bodyOffset + b.pc3d.offset, b.pc3d.length);
    let raw3d;
    if (p.pcEncoding === 'draco') {
      raw3d = decodeDracoPoints(draco, pcBytes);
    } else {
      raw3d = new Float32Array(arrayBuffer, bodyOffset + b.pc3d.offset, b.pc3d.length / 4);
    }

    const raw2dMm = new Float32Array(arrayBuffer, bodyOffset + b.pos2d.offset, b.pos2d.length / 4);
    const rawUv = new Float32Array(arrayBuffer, bodyOffset + b.uv.offset, b.uv.length / 4);
    const rawTriPos = new Uint32Array(arrayBuffer, bodyOffset + b.triPos.offset, b.triPos.length / 4);
    const triPos = new Uint32Array(rawTriPos);
    const triUv = b.triUv ? new Uint32Array(arrayBuffer, bodyOffset + b.triUv.offset, b.triUv.length / 4) : null;

    // G3: Respect isFlipOrientationally3D winding flip
    if (p.isFlipOrientationally3D) {
      for (let t = 0; t + 2 < triPos.length; t += 3) {
        const tmp = triPos[t + 1];
        triPos[t + 1] = triPos[t + 2];
        triPos[t + 2] = tmp;
        if (triUv) {
          const tu = triUv[t + 1];
          triUv[t + 1] = triUv[t + 2];
          triUv[t + 2] = tu;
        }
      }
    }

    m3.fromArray(p.matrix3D);
    const nv = Math.min(p.nv, Math.floor(raw3d.length / 3));
    const world3d = new Float32Array(nv * 3);
    let localMinZ = 1e9, localMaxZ = -1e9;
    for (let i = 0; i < nv; i++) {
      const lz = raw3d[i * 3 + 2];
      if (lz < localMinZ) localMinZ = lz;
      if (lz > localMaxZ) localMaxZ = lz;
      tmpV.set(raw3d[i * 3], raw3d[i * 3 + 1], lz).applyMatrix4(m3).multiplyScalar(MM_TO_M);
      world3d[i * 3] = tmpV.x;
      world3d[i * 3 + 1] = tmpV.y;
      world3d[i * 3 + 2] = tmpV.z;
      box3D.expandByPoint(tmpV);
    }

    m2.fromArray(p.matrix2D);
    const flat2d = new Float32Array(nv * 3);
    for (let i = 0; i < nv; i++) {
      tmpV.set(raw2dMm[i * 3], raw2dMm[i * 3 + 1], 0).applyMatrix4(m2).multiplyScalar(MM_TO_M);
      flat2d[i * 3] = tmpV.x;
      flat2d[i * 3 + 1] = tmpV.y;
      flat2d[i * 3 + 2] = 0;
      box2D.expandByPoint(tmpV);
    }

    decodedPieces.push({ p, nv, world3d, flat2d, raw2dMm, rawUv, triPos, triUv, localZSpanMm: localMaxZ - localMinZ });
  }

  const c3 = new THREE.Vector3();
  const c2 = new THREE.Vector3();
  box3D.getCenter(c3);
  box2D.getCenter(c2);
  garmentCenter.copy(c3);
  box3D.getSize(garmentSize);
  garmentMinY = box3D.min.y;
  garmentMaxY = box3D.max.y;

  const allAbsStrain = [];
  const allStrainRatio = [];
  const allStressKpa = [];
  const allCurvDeg = [];
  let tensionVerts = 0;
  let fitTightVerts = 0;
  let fitCantWearVerts = 0;
  let totalVertsAll = 0;
  let curvSumInterior = 0;
  let interiorCountAll = 0;
  let sharpFoldVerts = 0;
  let curvedPieces = 0;
  const SHARP_FOLD_RAD = (20 * Math.PI) / 180;

  for (let idx = 0; idx < decodedPieces.length; idx++) {
    const { p, nv, world3d, flat2d, raw2dMm, rawUv, triPos, triUv, localZSpanMm } = decodedPieces[idx];
    if (localZSpanMm > 20 && p.pcEncoding !== 'rest2d') curvedPieces++;

    for (let i = 0; i < nv; i++) {
      flat2d[i * 3] = flat2d[i * 3] - c2.x + c3.x;
      flat2d[i * 3 + 1] = flat2d[i * 3 + 1] - c2.y + c3.y;
      flat2d[i * 3 + 2] = c3.z;
    }

    // B1 + G2 + CST FEM: Always compute diagnostics on welded topology (nv, triPos)
    const sim = p.sim || {};
    const fab = meta.fabrics[p.fabricId] || {};
    const diag = computeWeldedPieceDiagnostics(world3d, raw2dMm, triPos, sim.shrinkageWeft, sim.shrinkageWarp, fab.physics || {});

    let pStrainAbsSum = 0, pStrainMax = 0;
    for (let i = 0; i < nv; i++) {
      const s = diag.strainVals[i];
      const absS = Math.abs(s);
      allAbsStrain.push(absS);
      allStrainRatio.push(diag.strainPct[i]);
      allStressKpa.push(diag.stressKpa[i]);
      pStrainAbsSum += absS;
      if (absS > pStrainMax) pStrainMax = absS;
      if (s > 0.02) tensionVerts++;
      if (diag.fitPct[i] >= FIT_MAP_CONFIG.fitCantWear) fitCantWearVerts++;
      else if (diag.fitPct[i] >= FIT_MAP_CONFIG.fitTight) fitTightVerts++;
      totalVertsAll++;
      if (!diag.isBoundary[i]) {
        curvSumInterior += diag.curvRad[i];
        allCurvDeg.push((diag.curvRad[i] * 180) / Math.PI);
        interiorCountAll++;
        if (diag.curvRad[i] > SHARP_FOLD_RAD) sharpFoldVerts++;
      }
    }

    const uvMmAll = computeMmUVArray(rawUv, Math.floor(rawUv.length / 3), p.fabricMatrix);

    const geom = new THREE.BufferGeometry();
    let pos3Buf, pos2Buf, triPosMap = null;

    if (!triUv) {
      pos3Buf = world3d;
      pos2Buf = flat2d;
      geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos3Buf), 3));
      geom.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(diag.vertNormals), 3));
      if (uvMmAll.length >= nv * 2) {
        geom.setAttribute('uv', new THREE.BufferAttribute(uvMmAll.subarray(0, nv * 2), 2));
      }
      geom.setIndex(new THREE.BufferAttribute(new Uint32Array(triPos), 1));
    } else {
      triPosMap = triPos;
      const nIdx = triPos.length;
      pos3Buf = expandWeldedToRender(world3d, 3, triPos);
      pos2Buf = expandWeldedToRender(flat2d, 3, triPos);
      const normBuf = expandWeldedToRender(diag.vertNormals, 3, triPos);
      const uvOut = new Float32Array(nIdx * 2);
      for (let i = 0; i < nIdx; i++) {
        const ui = triUv[i];
        uvOut[i * 2] = uvMmAll[ui * 2] || 0;
        uvOut[i * 2 + 1] = uvMmAll[ui * 2 + 1] || 0;
      }
      geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos3Buf), 3));
      geom.setAttribute('normal', new THREE.BufferAttribute(normBuf, 3));
      geom.setAttribute('uv', new THREE.BufferAttribute(uvOut, 2));
    }

    const renderStrainColors = expandWeldedToRender(diag.strainColors, 3, triPosMap);
    const renderStressColors = expandWeldedToRender(diag.stressColors, 3, triPosMap);
    const renderFitColors = expandWeldedToRender(diag.fitColors, 3, triPosMap);
    const renderWrinkleColors = expandWeldedToRender(diag.wrinkleColors, 3, triPosMap);
    // B2: Do NOT attach 'color' attribute unless a diagnostic mode is active!

    geom.computeBoundingBox();
    geom.computeBoundingSphere();

    const pieceCenter = new THREE.Vector3();
    geom.boundingBox.getCenter(pieceCenter);
    const explodeDir = pieceCenter.clone().sub(c3);
    if (explodeDir.lengthSq() < 1e-6) explodeDir.set(0, 0, 1);
    else explodeDir.normalize();

    const swatchHex = PIECE_PALETTE[idx % PIECE_PALETTE.length];
    const pbrMat = makeFabricMaterial(fileId, fab, false);
    const clayMat = new THREE.MeshStandardMaterial({
      color: 0xe6dfd6,
      roughness: 0.72,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    const pieceMat = new THREE.MeshStandardMaterial({
      color: swatchHex,
      roughness: 0.65,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
    const diagMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.58,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
    const normalMat = new THREE.MeshNormalMaterial({ side: THREE.DoubleSide });

    const mesh = new THREE.Mesh(geom, pbrMat);
    mesh.name = p.name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.pieceIdx = idx;

    const wireMat = new THREE.MeshBasicMaterial({
      color: 0x0c111d,
      wireframe: true,
      transparent: true,
      opacity: 0.28,
      depthTest: true,
    });
    const wireMesh = new THREE.Mesh(geom, wireMat);
    wireMesh.visible = wireframeOn;
    mesh.add(wireMesh);

    // B6: Crisp pattern/seam boundary outlines (LineSegments sharing live welded positions)
    const outGeom = new THREE.BufferGeometry();
    const outPos = new Float32Array(diag.boundaryPairs.length * 3);
    for (let k = 0; k < diag.boundaryPairs.length; k++) {
      const vi = diag.boundaryPairs[k];
      outPos[k * 3] = world3d[vi * 3];
      outPos[k * 3 + 1] = world3d[vi * 3 + 1];
      outPos[k * 3 + 2] = world3d[vi * 3 + 2];
    }
    outGeom.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
    const outlineLine = new THREE.LineSegments(
      outGeom,
      new THREE.LineBasicMaterial({ color: 0x202736, transparent: true, opacity: 0.75 })
    );
    outlineLine.renderOrder = 2;
    mesh.add(outlineLine);

    garmentGroup.add(mesh);

    const pieceSize = new THREE.Vector3();
    geom.boundingBox.getSize(pieceSize);

    // Wind Play mobility on welded vertices
    const weldedMobility = new Float32Array(nv);
    const ySpan = Math.max(0.15, garmentMaxY - garmentMinY);
    const phys = fab.physics || {};
    const stiffnessScale = Math.max(0.35, Math.min(1.4, 240 / Math.max(120, phys.weightGsm || 250)));
    for (let i = 0; i < nv; i++) {
      const hNorm = (garmentMaxY - world3d[i * 3 + 1]) / ySpan;
      const rDist = Math.hypot(world3d[i * 3] - c3.x, world3d[i * 3 + 2] - c3.z);
      weldedMobility[i] = Math.min(1, Math.pow(Math.max(0, hNorm), 1.35) + Math.max(0, rDist - 0.16) * 0.9) * stiffnessScale;
    }

    pieceRecords.push({
      idx,
      meta: p,
      fab,
      swatchHex,
      mesh,
      wireMesh,
      outlineLine,
      boundaryPairs: diag.boundaryPairs,
      isBoundary: diag.isBoundary,
      weldedWorld3d: world3d,
      weldedFlat2d: flat2d,
      liveWeldedPos: new Float32Array(world3d),
      raw2dMmCopy: new Float32Array(raw2dMm),
      triPosCopy: new Uint32Array(triPos),
      shrinkWeft: sim.shrinkageWeft,
      shrinkWarp: sim.shrinkageWarp,
      rawUvCopy: new Float32Array(rawUv),
      triUvCopy: triUv ? new Uint32Array(triUv) : null,
      triPosMap,
      pos3Buf,
      pos2Buf,
      weldedMobility,
      velBuf: new Float32Array(nv * 3),
      dispBuf: new Float32Array(nv * 3),
      strainPct: diag.strainPct,
      stressKpa: diag.stressKpa,
      fitPct: diag.fitPct,
      curvRad: diag.curvRad,
      nodalForceInt: diag.nodalForceInt,
      dualArea: diag.dualArea,
      adjOffsets: diag.adjOffsets,
      adjList: diag.adjList,
      strainColors: renderStrainColors,
      stressColors: renderStressColors,
      fitColors: renderFitColors,
      wrinkleColors: renderWrinkleColors,
      pressureColors: null,
      airgapColors: null,
      meanAbsStrainPct: (pStrainAbsSum / Math.max(1, nv)) * 100,
      maxStrainPct: pStrainMax * 100,
      explodeDir,
      sizeCm: [pieceSize.x * 100, pieceSize.y * 100, pieceSize.z * 100],
      pbrMat,
      clayMat,
      pieceMat,
      diagMat,
      normalMat,
    });
  }

  // G1: Weld cross-piece boundary seam clusters so Wind Play stays seamless
  buildSeamClusters();

  // B6: Instantiate 3D buttons anchored on cloth triangles
  buildButtons(meta, arrayBuffer, bodyOffset, fileId);

  // Auto-enable crisp seam outlines for untextured white garments (e.g. jeans)
  outlinesOn = isLightGallery ? false : !hasAnyDiffuseTex;
  btnOutline.classList.toggle('active', outlinesOn);

  allAbsStrain.sort((a, b) => a - b);
  allStrainRatio.sort((a, b) => a - b);
  allStressKpa.sort((a, b) => a - b);
  allCurvDeg.sort((a, b) => a - b);
  const nS = allAbsStrain.length || 1;
  const nR = allStrainRatio.length || 1;
  const nK = allStressKpa.length || 1;
  const nC = allCurvDeg.length || 1;
  const meanAbs = allAbsStrain.reduce((acc, v) => acc + v, 0) / nS;
  garmentDiag = {
    isSimulated: curvedPieces >= Math.max(1, Math.floor(decodedPieces.length * 0.5)) && (allAbsStrain[nS - 1] || 0) > 0.005,
    meanAbsStrainPct: meanAbs * 100,
    p95StrainPct: (allAbsStrain[Math.floor(nS * 0.95)] || 0) * 100,
    p95StrainRatioPct: allStrainRatio[Math.min(nR - 1, Math.floor(nR * 0.95))] || 100,
    maxStrainPct: (allAbsStrain[nS - 1] || 0) * 100,
    maxStrainRatioPct: allStrainRatio[nR - 1] || 100,
    tensionPct: (tensionVerts / Math.max(1, totalVertsAll)) * 100,
    stressMedianKpa: allStressKpa[Math.floor(nK * 0.5)] || 0,
    stressP95Kpa: allStressKpa[Math.min(nK - 1, Math.floor(nK * 0.95))] || 0,
    stressMaxKpa: allStressKpa[nK - 1] || 0,
    fitTightPct: (fitTightVerts / Math.max(1, totalVertsAll)) * 100,
    fitCantWearPct: (fitCantWearVerts / Math.max(1, totalVertsAll)) * 100,
    meanCurvDeg: ((curvSumInterior / Math.max(1, interiorCountAll)) * 180) / Math.PI,
    wrinkleP95Deg: allCurvDeg[Math.min(nC - 1, Math.floor(nC * 0.95))] || 0,
    sharpFoldPct: (sharpFoldVerts / Math.max(1, interiorCountAll)) * 100,
    airGapComputed: false,
    airGapMinMm: 0,
    airGapMedianMm: 0,
    airGapP95Mm: 0,
    airGapTightPct: 0,
    airGapPenPct: 0,
    pressureComputed: false,
    pressureP95Kpa: 0,
    pressureMaxKpa: 0,
    pressureContactPct: 0,
  };

  floorGroup.position.y = Math.min(0, box3D.min.y - 0.005);

  morphFactor = 1.0;
  explodeFactor = 0.0;
  slMorph.value = '100';
  valMorph.textContent = '100%';
  slExplode.value = '0';
  valExplode.textContent = '0%';
  window.dispatchEvent(new CustomEvent('s3d:morphchange', { detail: { pct: 100 } }));

  if (shadeMode === 'airgap' || shadeMode === 'pressure') {
    await ensureAirGapComputed();
  }
  applyShadeMode();
  renderPhysicsSummary(meta);
  renderPieceList();
  renderColorways(meta);
  focusCameraOnBox(box3D, 'front');

  const clientMs = Math.round(performance.now() - tClient0);
  if (garmentTitleEl) garmentTitleEl.textContent = meta.garmentName || meta.fileName;
  if (garmentMetaEl) {
    if (isLightGallery) {
      garmentMetaEl.textContent = `${meta.pieceCount} 片${meta.hasAvatar ? ' · 含人台' : ''}`;
    } else {
      const btnTxt = meta.buttonCount ? ` · ${meta.buttonCount} btns` : '';
      garmentMetaEl.textContent = `${meta.fileName} · ${meta.appVersion || 'Style3D'} · ${meta.pieceCount} pcs${btnTxt}`;
    }
  }
  if (mParse) mParse.innerHTML = `Load <strong>${Math.round(meta.parseMs)}+${clientMs} ms</strong>`;
  if (mTris) mTris.innerHTML = `Tris <strong>${meta.totalTris.toLocaleString()}</strong>`;
  btnAvatar.disabled = !meta.hasAvatar;
  btnAvatar.title = meta.hasAvatar
    ? (isLightGallery ? '显示或隐藏人台 (A)' : `Toggle Avatar: ${meta.avatarName} (A)`)
    : (isLightGallery ? '当前样衣无人台' : 'No avatar in this .sproj');

  if (isLightGallery && meta.hasAvatar) {
    await loadAvatarData(true, true);
  }
  requestRender();
  if (mRss) refreshServerStats();
  if (postureStudio) {
    postureStudio.onGarmentChanged();
  }
}

function applyShadeMode(silent = false) {
  const isDiag = DIAG_MODES.has(shadeMode);
  for (let i = 0; i < pieceRecords.length; i++) {
    const rec = pieceRecords[i];
    const geom = rec.mesh.geometry;
    let mat = rec.pbrMat;
    if (shadeMode === 'clay') mat = rec.clayMat;
    else if (shadeMode === 'pieces') mat = rec.pieceMat;
    else if (shadeMode === 'normals') mat = rec.normalMat;
    else if (isDiag) {
      mat = rec.diagMat;
      let src = rec.strainColors;
      if (shadeMode === 'fit') src = rec.fitColors || rec.strainColors;
      else if (shadeMode === 'stress') src = rec.stressColors || rec.strainColors;
      else if (shadeMode === 'pressure') src = rec.pressureColors || rec.stressColors || rec.strainColors;
      else if (shadeMode === 'wrinkle') src = rec.wrinkleColors;
      else if (shadeMode === 'airgap') src = rec.airgapColors || rec.strainColors;
      let colAttr = geom.getAttribute('color');
      if (!colAttr || colAttr.array.length !== src.length) {
        geom.setAttribute('color', new THREE.BufferAttribute(new Float32Array(src), 3));
      } else {
        colAttr.array.set(src);
        colAttr.needsUpdate = true;
      }
    }

    // B2: Keep 'color' attribute removed outside diagnostic modes
    if (!isDiag && geom.getAttribute('color')) {
      geom.deleteAttribute('color');
    }

    rec.mesh.material = mat;
    const isSel = i === selectedPieceIdx;
    if (mat.emissive) {
      if (isSel) {
        mat.emissive.setHex(0x234c88);
        mat.emissiveIntensity = 0.55;
      } else {
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;
      }
    }
    // G4: Highlight wireMesh on selection so Normals mode also shows clear selection feedback
    rec.wireMesh.visible = wireframeOn || (isSel && shadeMode === 'normals');
    rec.wireMesh.material.color.setHex(isSel ? 0x5ea1ff : 0x0c111d);
    rec.wireMesh.material.opacity = isSel ? 0.65 : 0.28;
    rec.outlineLine.visible = outlinesOn && !wireframeOn;
  }
  if (!silent) updateLegendUI();
  requestRender();
}

function syncPieceOutlineAndRender(rec) {
  const geom = rec.mesh.geometry;
  const posAttr = geom.getAttribute('position');
  const live = rec.liveWeldedPos;
  if (!rec.triPosMap) {
    posAttr.array.set(live);
    posAttr.needsUpdate = true;
    geom.computeVertexNormals();
  } else {
    // Keep smooth welded vertex normals even on non-indexed triUv meshes!
    const map = rec.triPosMap;
    const out = posAttr.array;
    const nv = live.length / 3;
    const wn = new Float32Array(nv * 3);
    for (let t = 0; t + 2 < map.length; t += 3) {
      const a = map[t], b = map[t + 1], c = map[t + 2];
      const ax = live[a * 3], ay = live[a * 3 + 1], az = live[a * 3 + 2];
      const e1x = live[b * 3] - ax, e1y = live[b * 3 + 1] - ay, e1z = live[b * 3 + 2] - az;
      const e2x = live[c * 3] - ax, e2y = live[c * 3 + 1] - ay, e2z = live[c * 3 + 2] - az;
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      wn[a * 3] += nx; wn[a * 3 + 1] += ny; wn[a * 3 + 2] += nz;
      wn[b * 3] += nx; wn[b * 3 + 1] += ny; wn[b * 3 + 2] += nz;
      wn[c * 3] += nx; wn[c * 3 + 1] += ny; wn[c * 3 + 2] += nz;
    }
    for (let i = 0; i < nv; i++) {
      const len = Math.hypot(wn[i * 3], wn[i * 3 + 1], wn[i * 3 + 2]);
      if (len > 1e-12) { wn[i * 3] /= len; wn[i * 3 + 1] /= len; wn[i * 3 + 2] /= len; }
      else wn[i * 3 + 2] = 1;
    }
    const normAttr = geom.getAttribute('normal');
    const nOut = normAttr ? normAttr.array : null;
    for (let i = 0; i < map.length; i++) {
      const vi = map[i] * 3;
      out[i * 3] = live[vi]; out[i * 3 + 1] = live[vi + 1]; out[i * 3 + 2] = live[vi + 2];
      if (nOut) { nOut[i * 3] = wn[vi]; nOut[i * 3 + 1] = wn[vi + 1]; nOut[i * 3 + 2] = wn[vi + 2]; }
    }
    posAttr.needsUpdate = true;
    if (normAttr) normAttr.needsUpdate = true;
  }

  // Sync boundary outline positions
  const outAttr = rec.outlineLine.geometry.getAttribute('position');
  const bp = rec.boundaryPairs;
  const oArr = outAttr.array;
  for (let k = 0; k < bp.length; k++) {
    const vi = bp[k] * 3;
    oArr[k * 3] = live[vi];
    oArr[k * 3 + 1] = live[vi + 1];
    oArr[k * 3 + 2] = live[vi + 2];
  }
  outAttr.needsUpdate = true;
}

// B4: Update geometry + recompute BoundingBox & BoundingSphere + update anchored buttons!
function updateMorphAndExplode() {
  const t = morphFactor;
  const inv = 1 - t;
  const exDist = explodeFactor * Math.max(0.28, garmentSize.length() * 0.42);
  for (const rec of pieceRecords) {
    const live = rec.liveWeldedPos;
    const a3 = rec.weldedWorld3d;
    const a2 = rec.weldedFlat2d;
    for (let i = 0; i < live.length; i++) {
      live[i] = a2[i] * inv + a3[i] * t;
    }
    syncPieceOutlineAndRender(rec);
    rec.mesh.geometry.computeBoundingBox();
    rec.mesh.geometry.computeBoundingSphere();
    rec.outlineLine.geometry.computeBoundingSphere();
    rec.mesh.position.copy(rec.explodeDir).multiplyScalar(exDist);
  }
  updateButtonTransforms();
  requestRender();
}

const _tmpAvHit = new Float32Array(6);

// G1 + B4: Real dt, seam-welded cloth dynamics, local-piece accurate poke, and avatar collision clamping
function stepWindPlay(nowSec) {
  if (!windPlayOn || !pieceRecords.length) return;
  const dt = prevWindSec > 0 ? Math.min(0.033, Math.max(0.004, nowSec - prevWindSec)) : 0.016;
  prevWindSec = nowSec;

  const amp = windStrength * 0.042;
  const dampPow = Math.pow(0.88, dt / 0.016);
  const springK = 22.0;
  const t = morphFactor;
  const inv = 1 - t;

  for (let p = pokeImpulses.length - 1; p >= 0; p--) {
    pokeImpulses[p].life -= dt;
    if (pokeImpulses[p].life <= 0) pokeImpulses.splice(p, 1);
  }

  for (const rec of pieceRecords) {
    const base3 = rec.weldedWorld3d;
    const base2 = rec.weldedFlat2d;
    const disp = rec.dispBuf;
    const vel = rec.velBuf;
    const mob = rec.weldedMobility;
    const ex = rec.mesh.position;
    const nV = mob.length;

    for (let i = 0; i < nV; i++) {
      const i3 = i * 3;
      const bx = base2[i3] * inv + base3[i3] * t;
      const by = base2[i3 + 1] * inv + base3[i3 + 1] * t;
      const bz = base2[i3 + 2] * inv + base3[i3 + 2] * t;
      const w = mob[i];

      const phase = nowSec * 3.1 + bx * 5.2 - by * 4.4 + bz * 3.0;
      const gust = (0.65 + 0.35 * Math.sin(nowSec * 1.15)) * amp * w;
      let targetDx = Math.sin(phase) * gust * 0.9 + gust * 0.45;
      let targetDy = Math.cos(phase * 1.3) * gust * 0.28;
      let targetDz = Math.cos(phase * 0.9 + 0.7) * gust * 1.15;

      // B4: Compare in garmentGroup space (bx + ex) so pokes match exact hit point even when Explode > 0%
      const wx = bx + ex.x;
      const wy = by + ex.y;
      const wz = bz + ex.z;
      for (let p = 0; p < pokeImpulses.length; p++) {
        const pk = pokeImpulses[p];
        const dx = wx - pk.x;
        const dy = wy - pk.y;
        const dz = wz - pk.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < 0.045) {
          const falloff = Math.exp(-d2 / 0.012) * (pk.life / pk.maxLife) * Math.max(0.3, w);
          targetDx += pk.nx * 0.095 * falloff;
          targetDy += pk.ny * 0.095 * falloff;
          targetDz += pk.nz * 0.095 * falloff;
        }
      }

      vel[i3] = (vel[i3] + (targetDx - disp[i3]) * springK * dt) * dampPow;
      vel[i3 + 1] = (vel[i3 + 1] + (targetDy - disp[i3 + 1]) * springK * dt) * dampPow;
      vel[i3 + 2] = (vel[i3 + 2] + (targetDz - disp[i3 + 2]) * springK * dt) * dampPow;

      disp[i3] += vel[i3] * dt * 8.0;
      disp[i3 + 1] += vel[i3 + 1] * dt * 8.0;
      disp[i3 + 2] += vel[i3 + 2] * dt * 8.0;
    }
  }

  // G1: Enforce welded seam displacement agreement across adjacent pieces (when Explode == 0)
  if (explodeFactor < 0.001) {
    for (let c = 0; c < seamClusters.length; c++) {
      const members = seamClusters[c];
      let sx = 0, sy = 0, sz = 0;
      for (let k = 0; k < members.length; k++) {
        const m = members[k];
        const d = pieceRecords[m.p].dispBuf;
        sx += d[m.v * 3]; sy += d[m.v * 3 + 1]; sz += d[m.v * 3 + 2];
      }
      const invM = 1 / members.length;
      sx *= invM; sy *= invM; sz *= invM;
      for (let k = 0; k < members.length; k++) {
        const m = members[k];
        const d = pieceRecords[m.p].dispBuf;
        d[m.v * 3] = sx; d[m.v * 3 + 1] = sy; d[m.v * 3 + 2] = sz;
      }
    }
  }

  // Write live positions (+ optional avatar collision clamping when avatar is visible and morph == 100%)
  const clampAvatar = avatarGroup.visible && avatarBodySpatial && morphFactor > 0.99 && explodeFactor < 0.001;
  for (const rec of pieceRecords) {
    const live = rec.liveWeldedPos;
    const base3 = rec.weldedWorld3d;
    const base2 = rec.weldedFlat2d;
    const disp = rec.dispBuf;
    const nV = rec.weldedMobility.length;
    for (let i = 0; i < nV; i++) {
      const i3 = i * 3;
      let lx = base2[i3] * inv + base3[i3] * t + disp[i3];
      let ly = base2[i3 + 1] * inv + base3[i3 + 1] * t + disp[i3 + 1];
      let lz = base2[i3 + 2] * inv + base3[i3 + 2] * t + disp[i3 + 2];
      if (clampAvatar) {
        const sd = querySignedAvatarDistance(avatarBodySpatial, lx, ly, lz, _tmpAvHit);
        if (sd < 0.002) {
          lx = _tmpAvHit[0] + _tmpAvHit[3] * 0.002;
          ly = _tmpAvHit[1] + _tmpAvHit[4] * 0.002;
          lz = _tmpAvHit[2] + _tmpAvHit[5] * 0.002;
        }
      }
      live[i3] = lx; live[i3 + 1] = ly; live[i3 + 2] = lz;
    }
    syncPieceOutlineAndRender(rec);
  }
  updateButtonTransforms();
}

function renderColorways(meta) {
  selColorway.innerHTML = '';
  const cws = meta?.colorways || [];
  if (cws.length <= 1) {
    if (isLightGallery && colorwayWrap) {
      colorwayWrap.classList.add('hidden');
    } else if (colorwayWrap) {
      colorwayWrap.style.opacity = '0.5';
    }
    const opt = document.createElement('option');
    opt.value = '0';
    opt.textContent = cws[0]?.name || '默认';
    selColorway.appendChild(opt);
    selColorway.disabled = true;
    return;
  }
  if (colorwayWrap) {
    colorwayWrap.classList.remove('hidden');
    colorwayWrap.style.opacity = '1';
  }
  selColorway.disabled = false;
  cws.forEach((cw, i) => {
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = cw.name;
    if (i === meta.activeColorway) opt.selected = true;
    selColorway.appendChild(opt);
  });
}

// B5: Update both material AND per-colorway piece fabricMatrix UVs
function applyColorway(idx) {
  if (!currentMeta || !currentMeta.colorways || !currentMeta.colorways[idx]) return;
  const cw = currentMeta.colorways[idx];
  const uvMats = cw.pieceFabricMatrices || {};
  for (const rec of pieceRecords) {
    const override = cw.fabrics[rec.meta.fabricId];
    if (override) {
      disposeMaterialAndClones(rec.pbrMat);
      rec.pbrMat = makeFabricMaterial(currentFileId, override, false);
    }
    const newMat = uvMats[String(rec.meta.id)];
    if (newMat) {
      const uvMmAll = computeMmUVArray(rec.rawUvCopy, Math.floor(rec.rawUvCopy.length / 3), newMat);
      const uvAttr = rec.mesh.geometry.getAttribute('uv');
      if (uvAttr) {
        if (!rec.triUvCopy) {
          uvAttr.array.set(uvMmAll.subarray(0, uvAttr.array.length));
        } else {
          for (let i = 0; i < rec.triUvCopy.length; i++) {
            const ui = rec.triUvCopy[i];
            uvAttr.array[i * 2] = uvMmAll[ui * 2] || 0;
            uvAttr.array[i * 2 + 1] = uvMmAll[ui * 2 + 1] || 0;
          }
        }
        uvAttr.needsUpdate = true;
      }
    }
  }
  applyShadeMode();
}

function renderPieceList() {
  pieceCountEl.textContent = String(pieceRecords.length);
  pieceListEl.innerHTML = '';
  for (const rec of pieceRecords) {
    const row = document.createElement('div');
    row.className = 'piece-item' + (rec.idx === selectedPieceIdx ? ' selected' : '') + (rec.mesh.visible ? '' : ' muted-piece');
    const hexStr = '#' + rec.swatchHex.toString(16).padStart(6, '0');
    const safeName = escapeHtml(isLightGallery ? rec.meta.name.replace(/_0$/, '').replace(/_/g, ' ') : rec.meta.name);
    const trisHtml = isLightGallery ? '' : `<span class="piece-tris">${rec.meta.nf}</span>`;
    row.innerHTML = `
      <span class="piece-swatch" style="background:${hexStr}"></span>
      <span class="piece-name" title="${safeName}">${safeName}</span>
      ${trisHtml}
      <button class="piece-eye" type="button" title="${isLightGallery ? '显示或隐藏裁片' : 'Toggle visibility'}">${rec.mesh.visible ? '◉' : '○'}</button>
    `;
    row.addEventListener('click', (e) => {
      if (e.target.classList.contains('piece-eye')) {
        rec.mesh.visible = !rec.mesh.visible;
        updateButtonTransforms();
        renderPieceList();
        requestRender();
        return;
      }
      selectPiece(rec.idx);
    });
    pieceListEl.appendChild(row);
  }
}

function selectPiece(idx) {
  selectedPieceIdx = idx;
  applyShadeMode();
  renderPieceList();
  if (idx < 0 || !pieceRecords[idx]) {
    selectedPanelEl.classList.add('hidden');
    return;
  }
  const rec = pieceRecords[idx];
  const sim = rec.meta.sim || {};
  const ph = rec.fab?.physics || {};
  selectedPanelEl.classList.remove('hidden');
  if (isLightGallery) {
    const cleanName = escapeHtml(rec.meta.name.replace(/_0$/, '').replace(/_/g, ' '));
    const dimStr = rec.sizeCm.map((n) => n.toFixed(1)).join(' × ');
    selectedInfoEl.innerHTML = `
      <div class="sel-piece-name">${cleanName}</div>
      <div class="sel-piece-dim">${dimStr} cm</div>
    `;
    return;
  }
  selectedInfoEl.innerHTML = `
    <div class="kv"><span class="k">Name</span><span class="v">${escapeHtml(rec.meta.name)}</span></div>
    <div class="kv"><span class="k">Fabric</span><span class="v">${escapeHtml(rec.meta.fabricName)}</span></div>
    <div class="kv"><span class="k">Mesh</span><span class="v">${rec.meta.nv} verts · ${rec.meta.nf} tris</span></div>
    <div class="kv"><span class="k">Bounds</span><span class="v">${rec.sizeCm.map((n) => n.toFixed(1)).join(' × ')} cm</span></div>
    <div class="kv"><span class="k">Piece Strain</span><span class="v">${rec.meanAbsStrainPct.toFixed(2)}% avg · ${rec.maxStrainPct.toFixed(1)}% max</span></div>
    <div class="kv"><span class="k">Layer · GSM · Bend</span><span class="v">L${sim.collisionLayer ?? 0} · ${ph.weightGsm ? Math.round(ph.weightGsm) + 'g' : '—'} · ${ph.bendingWarp ? Math.round(ph.bendingWarp) : '—'}</span></div>
  `;
}

function focusCameraOnBox(box, preset = 'front') {
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);
  const vFovRad = (camera.fov * Math.PI) / 180;
  const tanHalfV = Math.tan(vFovRad * 0.5);
  const aspect = Math.max(0.35, camera.aspect || 1);
  const tanHalfH = tanHalfV * aspect;
  const isWideLight = isLightGallery && aspect >= 1.15;
  const pad = isWideLight ? 1.56 : isLightGallery ? 1.34 : 1.45;
  const horizSpan = preset === 'left' || preset === 'right' ? Math.max(size.z, 0.35) : Math.max(size.x, 0.35);
  const vertSpan = Math.max(size.y, 0.35);
  const maxDim = Math.max(size.x, size.y, size.z, 0.35);
  const distV = (vertSpan / (2 * tanHalfV)) * pad;
  const distH = (horizSpan / (2 * tanHalfH)) * (isWideLight ? 1.62 : isLightGallery ? 1.18 : pad);
  const dist = Math.max(distV, distH, (maxDim / (2 * tanHalfV)) * (isWideLight ? 1.46 : 1.15));

  const targetY = isWideLight ? center.y - size.y * 0.06 : center.y;
  controls.target.set(center.x, targetY, center.z);
  if (preset === 'front') camera.position.set(center.x, targetY + maxDim * 0.04, center.z + dist);
  else if (preset === 'back') camera.position.set(center.x, targetY + maxDim * 0.04, center.z - dist);
  else if (preset === 'left') camera.position.set(center.x + dist, targetY + maxDim * 0.04, center.z);
  else if (preset === 'right') camera.position.set(center.x - dist, targetY + maxDim * 0.04, center.z);
  else camera.position.set(center.x + dist * 0.4, targetY + maxDim * 0.12, center.z + dist * 0.92);
  controls.update();
  requestRender();
}

function getActiveBoundingBox() {
  const box = new THREE.Box3();
  for (const rec of pieceRecords) {
    if (rec.mesh.visible) box.expandByObject(rec.mesh);
  }
  if (box.isEmpty()) {
    garmentGroup.traverse((o) => {
      if (o.isMesh && o.visible) box.expandByObject(o);
    });
  }
  if (box.isEmpty()) box.setFromCenterAndSize(new THREE.Vector3(0, 0.9, 0), new THREE.Vector3(0.6, 0.8, 0.4));
  return box;
}

// G4 + B7: Opaque matte avatar with polygonOffset, accessories support, and async token guard
async function loadAvatarData(showVisually = true, silent = false) {
  if (!currentFileId || !currentMeta?.hasAvatar) return false;
  if (avatarLoadedForId === currentFileId) {
    if (showVisually) {
      avatarGroup.visible = true;
      btnAvatar.classList.add('active');
      requestRender();
    }
    return true;
  }
  const token = activeLoadToken;
  const reqFileId = currentFileId;
  if (!silent) showToast(isLightGallery ? '正在加载人台…' : 'Lazy-loading avatar mesh…');
  try {
    const res = await fetch(`/api/avatar.bin?id=${encodeURIComponent(reqFileId)}&accessories=1`);
    if (!res.ok) throw new Error('Avatar load failed');
    const ab = await res.arrayBuffer();
    if (token !== activeLoadToken || reqFileId !== currentFileId) return false;

    const { meta, bodyOffset } = unpackHeaderAndBody(ab);
    clearAvatar();

    const bodyMat = new THREE.MeshStandardMaterial({
      color: isLightGallery ? 0x737985 : 0x6b7486,
      roughness: isLightGallery ? 0.74 : 0.74,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: 1.5,
      polygonOffsetUnits: 2.0,
    });
    const hairMat = new THREE.MeshStandardMaterial({
      color: 0x262a34,
      roughness: 0.85,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: 1.5,
      polygonOffsetUnits: 2.0,
    });
    const shoeMat = new THREE.MeshStandardMaterial({
      color: 0x1c2028,
      roughness: 0.45,
      metalness: 0.15,
    });

    const m4 = new THREE.Matrix4();
    const v = new THREE.Vector3();
    let bodyPos = null;
    let bodyTri = null;

    for (const m of meta.meshes) {
      const rawPos = new Float32Array(ab, bodyOffset + m.buffers.pos.offset, m.buffers.pos.length / 4);
      const tri = new Uint32Array(ab, bodyOffset + m.buffers.tri.offset, m.buffers.tri.length / 4);
      m4.fromArray(m.matrix);
      const pos = new Float32Array(rawPos.length);
      for (let i = 0; i < rawPos.length / 3; i++) {
        v.set(rawPos[i * 3], rawPos[i * 3 + 1], rawPos[i * 3 + 2]).applyMatrix4(m4).multiplyScalar(MM_TO_M);
        pos[i * 3] = v.x;
        pos[i * 3 + 1] = v.y;
        pos[i * 3 + 2] = v.z;
      }
      const triCopy = new Uint32Array(tri);
      if (m.type === 0 && !bodyPos) {
        bodyPos = pos;
        bodyTri = triCopy;
      }

      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geom.setIndex(new THREE.BufferAttribute(triCopy, 1));
      geom.computeVertexNormals();
      const mat = m.type === 1 ? hairMat.clone() : m.type === 2 ? shoeMat.clone() : bodyMat.clone();
      const mesh = new THREE.Mesh(geom, mat);
      mesh.receiveShadow = true;
      avatarGroup.add(mesh);
    }
    bodyMat.dispose();
    hairMat.dispose();
    shoeMat.dispose();

    if (bodyPos && bodyTri) {
      avatarBodySpatial = buildAvatarTriangleGrid(bodyPos, bodyTri, 0.03);
    }
    avatarLoadedForId = reqFileId;
    avatarGroup.visible = showVisually;
    btnAvatar.classList.toggle('active', showVisually);
    requestRender();
    if (!silent) {
      if (isLightGallery) hideToast();
      else showToast(`Avatar loaded (${meta.parseMs} ms)`, 1600);
    }
    if (mRss) refreshServerStats();
    return true;
  } catch (err) {
    if (!silent) showToast((isLightGallery ? '人台加载失败: ' : 'Avatar error: ') + err.message, 3000);
    return false;
  }
}

async function toggleAvatar() {
  if (!currentFileId || !currentMeta?.hasAvatar) return;
  if (avatarLoadedForId === currentFileId) {
    avatarGroup.visible = !avatarGroup.visible;
    btnAvatar.classList.toggle('active', avatarGroup.visible);
    requestRender();
    return;
  }
  await loadAvatarData(true);
}

async function setShadeMode(mode) {
  if (mode === 'airgap' || mode === 'pressure') {
    const ok = await ensureAirGapComputed();
    if (!ok) return;
  }
  shadeMode = mode;
  document.querySelectorAll('[data-shade]').forEach((b) => b.classList.toggle('active', b.dataset.shade === mode));
  window.dispatchEvent(new CustomEvent('s3d:shadechange', { detail: { mode } }));
  applyShadeMode();
}

function getDiagnosticMetrics() {
  return {
    strainP95Pct: garmentDiag.p95StrainRatioPct ?? 100,
    strainMaxPct: garmentDiag.maxStrainRatioPct ?? 100,
    stressP95Kpa: garmentDiag.stressP95Kpa ?? 0,
    stressMaxKpa: garmentDiag.stressMaxKpa ?? 0,
    pressureP95Kpa: garmentDiag.pressureP95Kpa ?? 0,
    pressureMaxKpa: garmentDiag.pressureMaxKpa ?? 0,
    wrinkleP95Deg: garmentDiag.wrinkleP95Deg ?? garmentDiag.meanCurvDeg ?? 0,
    fitTightPct: garmentDiag.fitTightPct ?? 0,
    fitCantWearPct: garmentDiag.fitCantWearPct ?? 0,
    airGapMinMm: garmentDiag.airGapMinMm ?? 0,
  };
}

function recomputeLiveDiagnostics(poseCtx) {
  if (!pieceRecords.length) return;
  if (!poseCtx) {
    garmentDiag.airGapComputed = false;
    garmentDiag.pressureComputed = false;
  }
  const caps = poseCtx?.capsules || [];
  const { fitTight, fitCantWear, pressureMax } = FIT_MAP_CONFIG;
  const allStrainRatio = [];
  const allStressKpa = [];
  const allPress = [];
  const allCurvDeg = [];
  const allGapMm = [];
  let fitTightVerts = 0, fitCantWearVerts = 0, totalVerts = 0;
  let tightCount = 0, penCount = 0, contactCount = 0;
  const tmpN = [0, 0, 1];
  const hit = new Float32Array(6);

  for (const rec of pieceRecords) {
    const posArr = poseCtx ? rec.liveWeldedPos : rec.weldedWorld3d;
    if (!posArr || !rec.raw2dMmCopy || !rec.triPosCopy) continue;
    const diag = computeWeldedPieceDiagnostics(
      posArr,
      rec.raw2dMmCopy,
      rec.triPosCopy,
      rec.shrinkWeft,
      rec.shrinkWarp,
      rec.fab?.physics || {}
    );
    rec.strainPct = diag.strainPct;
    rec.stressKpa = diag.stressKpa;
    rec.fitPct = diag.fitPct;
    rec.curvRad = diag.curvRad;
    rec.nodalForceInt = diag.nodalForceInt;
    rec.dualArea = diag.dualArea;
    rec.strainColors = expandWeldedToRender(diag.strainColors, 3, rec.triPosMap);
    rec.stressColors = expandWeldedToRender(diag.stressColors, 3, rec.triPosMap);
    rec.wrinkleColors = expandWeldedToRender(diag.wrinkleColors, 3, rec.triPosMap);

    const nv = posArr.length / 3;
    const gapColors = new Float32Array(nv * 3);
    const pressColors = new Float32Array(nv * 3);
    const fitColors = new Float32Array(nv * 3);
    const rawPress = new Float32Array(nv);
    const fInt = diag.nodalForceInt;
    const dualA = diag.dualArea;

    for (let i = 0; i < nv; i++) {
      let dmm = 12.0;
      let nx = 0, ny = 0, nz = 1;
      if (poseCtx && rec.__pvsLiveAvGapM && Number.isFinite(rec.__pvsLiveAvGapM[i])) {
        dmm = rec.__pvsLiveAvGapM[i] * 1000.0;
        nx = rec.__pvsLiveAvNorm[i * 3];
        ny = rec.__pvsLiveAvNorm[i * 3 + 1];
        nz = rec.__pvsLiveAvNorm[i * 3 + 2];
      } else if (caps.length) {
        const b0 = rec.__pvsSkinIdx ? rec.__pvsSkinIdx[i * 4] : -1;
        dmm = queryPosedCapsulesDistance(caps, posArr[i * 3], posArr[i * 3 + 1], posArr[i * 3 + 2], tmpN, b0) * 1000.0;
        nx = tmpN[0]; ny = tmpN[1]; nz = tmpN[2];
      } else if (avatarBodySpatial) {
        dmm = querySignedAvatarDistance(avatarBodySpatial, posArr[i * 3], posArr[i * 3 + 1], posArr[i * 3 + 2], hit) * 1000.0;
        nx = hit[3]; ny = hit[4]; nz = hit[5];
      }
      allGapMm.push(dmm);
      if (dmm < -0.5) penCount++;
      if (dmm < 4.0) tightCount++;

      let cw = 0.0;
      if (dmm <= 4.8) cw = 1.0;
      else if (dmm < 6.8) cw = (6.8 - dmm) / 2.0;
      let pKpa = 0.0;
      if (cw > 0.0 && dualA[i] > 1e-9) {
        const fnInward = -(fInt[i * 3] * nx + fInt[i * 3 + 1] * ny + fInt[i * 3 + 2] * nz);
        pKpa = Math.max(0.0, fnInward / (dualA[i] * 1000.0)) * cw;
        if (pKpa < 0.05 && diag.stressKpa[i] > 4.0 && dmm < 5.5) {
          pKpa = Math.min(pressureMax * 1.2, (diag.stressKpa[i] * 0.045) * cw);
        }
      }
      if (dmm < -1.5 && diag.stressKpa[i] > 12.0) {
        const tScale = Math.min(1.0, diag.stressKpa[i] / 40.0);
        pKpa = Math.max(pKpa, Math.min(pressureMax, (-dmm - 1.5) * 0.45 * tScale));
      }
      rawPress[i] = pKpa;

      if (dmm < -3.0 && diag.stressKpa[i] > 20.0 && rec.fitPct[i] < fitCantWear) {
        rec.fitPct[i] = fitCantWear + Math.min(20.0, (-dmm - 3.0) * 5.0);
      }

      allStrainRatio.push(rec.strainPct[i]);
      allStressKpa.push(rec.stressKpa[i]);
      if (!rec.isBoundary[i]) allCurvDeg.push((rec.curvRad[i] * 180) / Math.PI);
      totalVerts++;
      if (rec.fitPct[i] >= fitCantWear) fitCantWearVerts++;
      else if (rec.fitPct[i] >= fitTight) fitTightVerts++;
    }

    const smoothP = smoothVertexScalar(rawPress, rec.adjOffsets, rec.adjList, 2);
    rec.pressureKpa = smoothP;
    for (let i = 0; i < nv; i++) {
      const pk = smoothP[i];
      allPress.push(pk);
      if (pk >= 0.05) contactCount++;
      const dmm = allGapMm[allGapMm.length - nv + i];
      if (dmm < -0.5) {
        gapColors[i * 3] = 0.93; gapColors[i * 3 + 1] = 0.28; gapColors[i * 3 + 2] = 0.60;
      } else {
        const gc = sampleRamp(Math.max(0, dmm) / 50.0, AIRGAP_STOPS);
        gapColors[i * 3] = gc[0]; gapColors[i * 3 + 1] = gc[1]; gapColors[i * 3 + 2] = gc[2];
      }
      const pc = colorForPressureKpa(pk, pressureMax);
      pressColors[i * 3] = pc[0]; pressColors[i * 3 + 1] = pc[1]; pressColors[i * 3 + 2] = pc[2];
      const fc = colorForFitPct(rec.fitPct[i], fitTight, fitCantWear);
      fitColors[i * 3] = fc[0]; fitColors[i * 3 + 1] = fc[1]; fitColors[i * 3 + 2] = fc[2];
    }

    rec.airgapColors = expandWeldedToRender(gapColors, 3, rec.triPosMap);
    rec.pressureColors = expandWeldedToRender(pressColors, 3, rec.triPosMap);
    rec.fitColors = expandWeldedToRender(fitColors, 3, rec.triPosMap);
  }

  allStrainRatio.sort((a, b) => a - b);
  allStressKpa.sort((a, b) => a - b);
  allPress.sort((a, b) => a - b);
  allCurvDeg.sort((a, b) => a - b);
  allGapMm.sort((a, b) => a - b);

  const nS = allStrainRatio.length || 1;
  const nC = allCurvDeg.length || 1;
  const nG = allGapMm.length || 1;
  const nP = allPress.length || 1;

  garmentDiag.p95StrainRatioPct = allStrainRatio[Math.min(nS - 1, Math.floor(nS * 0.95))] || 100;
  garmentDiag.maxStrainRatioPct = allStrainRatio[nS - 1] || 100;
  garmentDiag.stressMedianKpa = allStressKpa[Math.floor(nS * 0.5)] || 0;
  garmentDiag.stressP95Kpa = allStressKpa[Math.min(nS - 1, Math.floor(nS * 0.95))] || 0;
  garmentDiag.stressMaxKpa = allStressKpa[nS - 1] || 0;
  garmentDiag.wrinkleP95Deg = allCurvDeg[Math.min(nC - 1, Math.floor(nC * 0.95))] || 0;
  garmentDiag.meanCurvDeg = allCurvDeg.reduce((a, b) => a + b, 0) / nC;
  garmentDiag.fitTightPct = (fitTightVerts / Math.max(1, totalVerts)) * 100;
  garmentDiag.fitCantWearPct = (fitCantWearVerts / Math.max(1, totalVerts)) * 100;
  garmentDiag.airGapComputed = true;
  garmentDiag.airGapMinMm = allGapMm[0] || 0;
  garmentDiag.airGapMedianMm = allGapMm[Math.floor(nG * 0.5)] || 0;
  garmentDiag.airGapP95Mm = allGapMm[Math.min(nG - 1, Math.floor(nG * 0.95))] || 0;
  garmentDiag.airGapTightPct = (tightCount / nG) * 100;
  garmentDiag.airGapPenPct = (penCount / nG) * 100;
  garmentDiag.pressureComputed = true;
  garmentDiag.pressureP95Kpa = allPress[Math.min(nP - 1, Math.floor(nP * 0.95))] || 0;
  garmentDiag.pressureMaxKpa = allPress[nP - 1] || 0;
  garmentDiag.pressureContactPct = (contactCount / Math.max(1, totalVerts)) * 100;

  if (DIAG_MODES.has(shadeMode)) {
    applyShadeMode();
  }
}

function renderNow() {
  controls.update();
  renderer.render(scene, camera);
}

function getSceneContext() {
  return {
    renderer,
    scene,
    camera,
    controls,
    garmentGroup,
    avatarGroup,
    buttonsGroup,
    pieceRecords,
    seamClusters,
    garmentCenter,
    garmentSize,
    getGarmentTitle: () => currentMeta?.garmentName || currentMeta?.fileName || 'Style3D_garment',
    getShadeMode: () => shadeMode,
    setShadeMode: (m) => setShadeMode(m),
    setShadeModeSync: (m) => {
      shadeMode = m;
      applyShadeMode(true);
    },
    setCameraPreset: (p) => focusCameraOnBox(getActiveBoundingBox(), p),
    ensureAvatarLoaded: (show) => loadAvatarData(show),
    syncPieceGeometry: (rec) => syncPieceOutlineAndRender(rec),
    syncButtons: () => updateButtonTransforms(),
    recomputeLiveDiagnostics: (poseCtx) => recomputeLiveDiagnostics(poseCtx),
    renderNow: () => renderNow(),
    renderDirect: () => {
      renderer.render(scene, camera);
    },
    setRecordingMode: (active) => {
      recordingLock = Boolean(active);
      if (!active) {
        onResize();
        requestRender();
      }
    },
    restoreViewportSize: () => onResize(),
    requestRender: () => requestRender(),
    getDiagnosticMetrics: () => getDiagnosticMetrics(),
    onPoseActiveChange: (active) => {
      poseActive = Boolean(active);
      if (active) {
        if (windPlayOn) btnWind.click();
        if (morphFactor < 0.99) window.__S3D_VIEWER__.setMorph(100);
        if (explodeFactor > 0.001) window.__S3D_VIEWER__.setExplode(0);
        if (autoSpin) btnSpin.click();
      }
      requestRender();
    },
    getFloorGrid: () => grid,
  };
}

async function refreshS3dDimensions(fileId, token) {
  const sec = document.getElementById('s3d-dimensions-section');
  const host = document.getElementById('s3d-dimensions-body');
  if (!sec || !host) return;
  if (!fileId) {
    sec.classList.add('hidden');
    host.innerHTML = '';
    return;
  }
  try {
    const res = await fetch(`/api/dimensions?id=${encodeURIComponent(fileId)}`);
    if (!res.ok || token !== activeLoadToken) return;
    const dims = await res.json();
    if (token !== activeLoadToken) return;
    if (!dims || !dims.available) {
      sec.classList.add('hidden');
      host.innerHTML = '';
      return;
    }
    sec.classList.remove('hidden');
    renderDimensionsPanel(host, dims, {
      layout: 'compact',
      theme: 'dark',
      boxed: false,
      showHeader: true,
    });
  } catch (_) {}
}

async function loadById(fileId) {
  const token = ++activeLoadToken;
  showToast(isLightGallery ? '正在加载成衣…' : 'Parsing .sproj natively…');
  try {
    const res = await fetch(`/api/garment.bin?id=${encodeURIComponent(fileId)}`);
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(err.error || 'Failed to load .sproj');
    }
    const ab = await res.arrayBuffer();
    if (token !== activeLoadToken) return;
    await loadSprojBundle(fileId, ab, token);
    refreshS3dDimensions(fileId, token);
    if (token === activeLoadToken) hideToast();
  } catch (err) {
    if (token === activeLoadToken) showToast((isLightGallery ? '加载失败: ' : 'Error: ') + err.message, 4000);
  }
}

async function loadLocalFile(file) {
  const token = ++activeLoadToken;
  const low = file.name.toLowerCase();
  if (low.endsWith('.sproj')) {
    showToast(`Parsing ${file.name}…`);
    try {
      const res = await fetch(`/api/upload?name=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: file,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: res.statusText }));
        throw new Error(err.error || 'Upload parse failed');
      }
      const fid = res.headers.get('X-File-Id') || 'upload';
      const ab = await res.arrayBuffer();
      if (token !== activeLoadToken) return;
      await loadSprojBundle(fid, ab, token);
      refreshS3dDimensions(fid, token);
      await refreshFileList(fid);
      if (token === activeLoadToken) hideToast();
    } catch (err) {
      if (token === activeLoadToken) showToast('Error: ' + err.message, 4000);
    }
    return;
  }

  const url = URL.createObjectURL(file);
  showToast(`Loading ${file.name}…`);
  try {
    clearGarment();
    clearAvatar();
    currentFileId = null;
    currentMeta = null;
    refreshS3dDimensions(null, token);
    if (simBadgeEl) simBadgeEl.classList.add('hidden');
    legendCardEl.classList.add('hidden');
    if (physStatusTagEl) physStatusTagEl.textContent = 'EXTERNAL';
    if (physicsSummaryEl) physicsSummaryEl.innerHTML = '<div class="kv"><span class="k">Source</span><span class="v">External 3D mesh</span></div>';
    renderColorways(null);

    let obj;
    if (low.endsWith('.glb') || low.endsWith('.gltf')) {
      const gltf = await new GLTFLoader().loadAsync(url);
      obj = gltf.scene;
    } else if (low.endsWith('.obj')) {
      obj = await new OBJLoader().loadAsync(url);
    } else {
      throw new Error('Supported formats: .sproj, .glb, .gltf, .obj');
    }
    if (token !== activeLoadToken) return;
    let tris = 0;
    obj.traverse((c) => {
      if (c.isMesh) {
        c.castShadow = true;
        c.receiveShadow = true;
        if (c.material) c.material.side = THREE.DoubleSide;
        const idx = c.geometry.getIndex();
        tris += idx ? idx.count / 3 : (c.geometry.getAttribute('position')?.count || 0) / 3;
      }
    });
    garmentGroup.add(obj);
    const box = new THREE.Box3().setFromObject(obj);
    floorGroup.position.y = Math.min(0, box.min.y - 0.005);
    focusCameraOnBox(box, 'front');
    if (garmentTitleEl) garmentTitleEl.textContent = file.name;
    if (garmentMetaEl) garmentMetaEl.textContent = isLightGallery ? '本地 3D 文件' : 'Direct browser mesh';
    if (mTris) mTris.innerHTML = `Tris <strong>${Math.round(tris).toLocaleString()}</strong>`;
    if (mParse) mParse.innerHTML = `Load <strong>client</strong>`;
    pieceCountEl.textContent = '0';
    pieceListEl.innerHTML = isLightGallery ? '' : '<div style="color:var(--muted);font-size:11px;padding:6px;">Loaded non-.sproj 3D mesh</div>';
    btnAvatar.disabled = true;
    hideToast();
    requestRender();
    if (postureStudio) postureStudio.onGarmentChanged();
  } catch (err) {
    if (token === activeLoadToken) showToast('Error: ' + err.message, 4000);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function refreshFileList(selectId = null) {
  const res = await fetch('/api/files');
  const data = await res.json();
  fileSelect.innerHTML = '';
  if (!data.files.length) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = isLightGallery ? '拖入成衣文件开始预览' : 'Drop a .sproj file to begin…';
    fileSelect.appendChild(opt);
  } else {
    for (const f of data.files) {
      const opt = document.createElement('option');
      opt.value = f.id;
      if (isLightGallery) {
        opt.textContent = String(f.name || '').replace(/^\[(Style3D|CLO3D)\]\s*/i, '').replace(/_/g, ' ');
      } else {
        const mb = (f.sizeBytes / (1024 * 1024)).toFixed(1);
        opt.textContent = `${f.name} (${mb} MB)`;
      }
      if (selectId && f.id === selectId) opt.selected = true;
      fileSelect.appendChild(opt);
    }
  }
  if (data.rssMb && mRss) mRss.innerHTML = `Server <strong>${data.rssMb} MB</strong>`;
  return data.files;
}

async function refreshServerStats() {
  if (!mRss) return;
  try {
    const res = await fetch('/api/stats');
    const data = await res.json();
    mRss.innerHTML = `Server <strong>${data.rssMb} MB</strong>`;
  } catch {}
}

function setLightingPreset(preset) {
  if (preset === 'contrast') {
    keyLight.intensity = isLightGallery ? 1.85 : 2.25;
    keyLight.color.setHex(0xffffff);
    keyLight.position.set(2.8, 3.2, 1.4);
    fillLight.intensity = isLightGallery ? 0.18 : 0.25;
    rimLight.intensity = isLightGallery ? 0.95 : 1.35;
    hemiLight.intensity = isLightGallery ? 0.22 : 0.3;
  } else if (preset === 'warm') {
    keyLight.intensity = isLightGallery ? 1.45 : 1.65;
    keyLight.color.setHex(0xffebd2);
    keyLight.position.set(2.0, 3.4, 2.6);
    fillLight.intensity = isLightGallery ? 0.36 : 0.55;
    rimLight.intensity = isLightGallery ? 0.55 : 0.7;
    hemiLight.intensity = isLightGallery ? 0.34 : 0.55;
  } else {
    keyLight.intensity = isLightGallery ? 1.38 : 1.55;
    keyLight.color.setHex(0xfffaf2);
    keyLight.position.set(2.2, 3.6, 2.8);
    fillLight.intensity = isLightGallery ? 0.34 : 0.65;
    rimLight.intensity = isLightGallery ? 0.66 : 0.85;
    hemiLight.intensity = isLightGallery ? 0.34 : 0.55;
  }
  requestRender();
}

// B2: Clean GLB export (no COLOR_0 pollution, no selection emissive, no spin offset, no wireframe/outlines)
function exportGLB() {
  if (!garmentGroup.children.length) return;
  showToast('Exporting compact .glb…');

  const isDiag = DIAG_MODES.has(shadeMode);
  const prevRotY = garmentGroup.rotation.y;
  const savedPieces = [];

  garmentGroup.rotation.y = 0;
  for (const rec of pieceRecords) {
    const geom = rec.mesh.geometry;
    const mat = rec.mesh.material;
    const prevCol = geom.getAttribute('color') || null;
    savedPieces.push({
      rec,
      wireVis: rec.wireMesh.visible,
      outVis: rec.outlineLine.visible,
      emissiveHex: mat?.emissive ? mat.emissive.getHex() : 0,
      emissiveInt: mat?.emissive ? mat.emissiveIntensity : 0,
      prevCol,
    });
    rec.wireMesh.visible = false;
    rec.outlineLine.visible = false;
    if (mat?.emissive) {
      mat.emissive.setHex(0x000000);
      mat.emissiveIntensity = 0;
    }

    if (!isDiag) {
      if (prevCol) geom.deleteAttribute('color');
    } else if (prevCol) {
      // Convert sRGB diagnostic ramp to linear space for glTF COLOR_0 compliance
      const lin = new Float32Array(prevCol.array.length);
      const tmpC = new THREE.Color();
      for (let i = 0; i < lin.length; i += 3) {
        tmpC.setRGB(prevCol.array[i], prevCol.array[i + 1], prevCol.array[i + 2], THREE.SRGBColorSpace);
        lin[i] = tmpC.r; lin[i + 1] = tmpC.g; lin[i + 2] = tmpC.b;
      }
      geom.setAttribute('color', new THREE.BufferAttribute(lin, 3));
    }
  }

  const restoreState = () => {
    garmentGroup.rotation.y = prevRotY;
    for (const s of savedPieces) {
      s.rec.wireMesh.visible = s.wireVis;
      s.rec.outlineLine.visible = s.outVis;
      if (s.rec.mesh.material?.emissive) {
        s.rec.mesh.material.emissive.setHex(s.emissiveHex);
        s.rec.mesh.material.emissiveIntensity = s.emissiveInt;
      }
      if (s.prevCol) s.rec.mesh.geometry.setAttribute('color', s.prevCol);
      else s.rec.mesh.geometry.deleteAttribute('color');
    }
  };

  const exporter = new GLTFExporter();
  exporter.parse(
    garmentGroup,
    (glb) => {
      restoreState();
      const blob = new Blob([glb], { type: 'model/gltf-binary' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      const base = (currentMeta?.garmentName || 'garment').replace(/[^\w\u4e00-\u9fa5-]+/g, '_');
      a.download = `${base}.glb`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      showToast(isLightGallery ? `已导出 ${base}.glb` : `Exported ${base}.glb (${(blob.size / 1024).toFixed(0)} KB)`, 2400);
    },
    (err) => {
      restoreState();
      showToast('Export failed: ' + err.message, 3000);
    },
    { binary: true }
  );
}

// Raycast click-to-select piece + accurate garmentGroup-space poke during Wind Play
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let downPos = { x: 0, y: 0 };

canvas.addEventListener('pointerdown', (e) => {
  downPos = { x: e.clientX, y: e.clientY };
});
canvas.addEventListener('pointerup', (e) => {
  if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 4) return;
  const rect = canvas.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const targets = pieceRecords.filter((r) => r.mesh.visible).map((r) => r.mesh);
  const hits = raycaster.intersectObjects(targets, false);
  if (hits.length) {
    const hit = hits[0];
    if (windPlayOn) {
      const dir = raycaster.ray.direction.clone().normalize();
      const gPt = garmentGroup.worldToLocal(hit.point.clone());
      // Transform ray direction into garmentGroup space (respecting garmentGroup.rotation.y)
      const invQ = garmentGroup.quaternion.clone().invert();
      dir.applyQuaternion(invQ);
      pokeImpulses.push({ x: gPt.x, y: gPt.y, z: gPt.z, nx: dir.x, ny: dir.y, nz: dir.z, life: 0.75, maxLife: 0.75 });
    }
    selectPiece(hit.object.userData.pieceIdx);
  } else {
    selectPiece(-1);
  }
});

// UI Wiring
fileSelect.addEventListener('change', () => {
  if (fileSelect.value) loadById(fileSelect.value);
});
document.getElementById('btn-open-file').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
  if (fileInput.files?.[0]) loadLocalFile(fileInput.files[0]);
  fileInput.value = '';
});

const btnLoadPath = document.getElementById('btn-load-path');
if (btnLoadPath && pathInput) {
  btnLoadPath.addEventListener('click', async () => {
    const p = pathInput.value.trim();
    if (!p) return;
    showToast(isLightGallery ? '正在打开…' : 'Opening path…');
    const res = await fetch('/api/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: p }),
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Cannot open path', 3500);
      return;
    }
    await refreshFileList(data.id);
    await loadById(data.id);
  });
  pathInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') btnLoadPath.click();
  });
}

document.querySelectorAll('[data-shade]').forEach((btn) => {
  btn.addEventListener('click', () => setShadeMode(btn.dataset.shade));
});

btnWire.addEventListener('click', () => {
  wireframeOn = !wireframeOn;
  btnWire.classList.toggle('active', wireframeOn);
  applyShadeMode();
});
btnOutline.addEventListener('click', () => {
  outlinesOn = !outlinesOn;
  btnOutline.classList.toggle('active', outlinesOn);
  applyShadeMode();
});
btnAvatar.addEventListener('click', toggleAvatar);
btnWind.addEventListener('click', () => {
  windPlayOn = !windPlayOn;
  btnWind.classList.toggle('active', windPlayOn);
  prevWindSec = 0;
  for (const rec of pieceRecords) {
    rec.mesh.frustumCulled = !windPlayOn;
    rec.outlineLine.frustumCulled = !windPlayOn;
  }
  if (!windPlayOn) {
    for (const rec of pieceRecords) {
      rec.velBuf.fill(0);
      rec.dispBuf.fill(0);
    }
    updateMorphAndExplode();
  } else {
    showToast(isLightGallery ? '微风已开启，点击衣面可拨动' : 'Wind Play ON — click cloth to poke!', 2000);
    requestRender();
  }
});
btnSpin.addEventListener('click', () => {
  autoSpin = !autoSpin;
  btnSpin.classList.toggle('active', autoSpin);
  requestRender();
});

document.querySelectorAll('[data-cam]').forEach((btn) => {
  btn.addEventListener('click', () => {
    focusCameraOnBox(getActiveBoundingBox(), btn.dataset.cam);
  });
});

slMorph.addEventListener('input', () => {
  morphFactor = Number(slMorph.value) / 100;
  valMorph.textContent = `${slMorph.value}%`;
  updateMorphAndExplode();
  window.dispatchEvent(new CustomEvent('s3d:morphchange', { detail: { pct: Number(slMorph.value) } }));
});
slExplode.addEventListener('input', () => {
  explodeFactor = Number(slExplode.value) / 100;
  valExplode.textContent = `${slExplode.value}%`;
  updateMorphAndExplode();
});
slWind.addEventListener('input', () => {
  windStrength = Number(slWind.value) / 100;
  valWind.textContent = `${slWind.value}%`;
  if (!windPlayOn && windStrength > 0) {
    btnWind.click();
  }
});

selLight.addEventListener('change', () => setLightingPreset(selLight.value));
selColorway.addEventListener('change', () => applyColorway(Number(selColorway.value)));
document.getElementById('btn-export-glb').addEventListener('click', exportGLB);

document.getElementById('btn-solo-piece').addEventListener('click', () => {
  if (selectedPieceIdx < 0) return;
  for (const r of pieceRecords) r.mesh.visible = r.idx === selectedPieceIdx;
  updateButtonTransforms();
  renderPieceList();
  requestRender();
});
document.getElementById('btn-focus-piece').addEventListener('click', () => {
  if (selectedPieceIdx < 0) return;
  const box = new THREE.Box3().setFromObject(pieceRecords[selectedPieceIdx].mesh);
  focusCameraOnBox(box, 'front');
});
document.getElementById('btn-clear-sel').addEventListener('click', () => selectPiece(-1));
document.getElementById('btn-show-all').addEventListener('click', () => {
  for (const r of pieceRecords) r.mesh.visible = true;
  updateButtonTransforms();
  renderPieceList();
  requestRender();
});

window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  const k = e.key.toLowerCase();
  if (k === '1') focusCameraOnBox(getActiveBoundingBox(), 'front');
  else if (k === '2') focusCameraOnBox(getActiveBoundingBox(), 'back');
  else if (k === '3') focusCameraOnBox(getActiveBoundingBox(), 'left');
  else if (k === '4') focusCameraOnBox(getActiveBoundingBox(), 'right');
  else if (k === 'r') focusCameraOnBox(getActiveBoundingBox(), 'reset');
  else if (k === 'w') btnWire.click();
  else if (k === 'o') btnOutline.click();
  else if (k === 'a') toggleAvatar();
  else if (k === 's') setShadeMode('strain');
  else if (k === 'k') setShadeMode('wrinkle');
  else if (k === 'g') setShadeMode('airgap');
  else if (k === 'p') btnWind.click();
  else if (e.key === ' ') { e.preventDefault(); btnSpin.click(); }
});

let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  dropOverlay.classList.remove('hidden');
});
window.addEventListener('dragleave', (e) => {
  e.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropOverlay.classList.add('hidden');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropOverlay.classList.add('hidden');
  const f = e.dataTransfer?.files?.[0];
  if (f) loadLocalFile(f);
});

let rafId = null;
let needsRender = true;
let controlsDragging = false;
let frames = 0;
let lastFpsTime = performance.now();

function requestRender() {
  if (recordingLock) return;
  needsRender = true;
  if (document.hidden) return;
  if (rafId === null) {
    rafId = requestAnimationFrame(animate);
  }
}

function onResize() {
  const wrap = document.getElementById('viewport-wrap');
  const w = canvas.clientWidth || wrap.clientWidth || window.innerWidth;
  const h = canvas.clientHeight || wrap.clientHeight || window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
  requestRender();
}
window.addEventListener('resize', onResize);
if (typeof ResizeObserver !== 'undefined') {
  const ro = new ResizeObserver(() => onResize());
  ro.observe(canvas);
  const wrapEl = document.getElementById('viewport-wrap');
  if (wrapEl) ro.observe(wrapEl);
}
onResize();

controls.addEventListener('start', () => {
  controlsDragging = true;
  requestRender();
});
controls.addEventListener('end', () => {
  controlsDragging = false;
  requestRender();
});
controls.addEventListener('change', () => requestRender());
canvas.addEventListener('wheel', () => requestRender(), { passive: true });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    prevWindSec = 0;
  } else {
    requestRender();
  }
});

function animate() {
  rafId = null;
  if (document.hidden || recordingLock) return;
  needsRender = false;
  const nowSec = performance.now() * 0.001;
  if (windPlayOn && !poseActive) stepWindPlay(nowSec);
  if (autoSpin && !poseActive) {
    garmentGroup.rotation.y += 0.008;
    avatarGroup.rotation.y = garmentGroup.rotation.y;
  }
  const controlsMoved = Boolean(controls.update());
  renderer.render(scene, camera);

  if (mFps) {
    frames++;
    const now = performance.now();
    if (now - lastFpsTime >= 600) {
      const fps = Math.round((frames * 1000) / (now - lastFpsTime));
      mFps.innerHTML = `FPS <strong>${fps}</strong>`;
      frames = 0;
      lastFpsTime = now;
    }
  }

  if (windPlayOn || autoSpin || poseActive || controlsDragging || controlsMoved || needsRender) {
    // controls.update() can emit a change and queue the next frame.
    requestRender();
  }
}
requestRender();

// Mount shared 10-Posture Kinematics & Video Recording Studio
const pvsMountEl = document.getElementById('posture-studio-mount');
if (pvsMountEl) {
  const isUnified = Boolean(document.getElementById('active-engine-badge') || document.body.dataset.viewer === 'unified');
  postureStudio = new PostureVideoStudio({
    mountEl: pvsMountEl,
    viewportWrapEl: document.getElementById('viewport-wrap'),
    theme: isLightGallery ? 'light' : 'dark',
    floating: true,
    engineName: isUnified ? 'Unified' : 'Style3D',
    adapter: { getSceneContext },
  });
}

(async function init() {
  try {
    const files = await refreshFileList();
    if (files.length > 0) {
      await loadById(files[0].id);
    }
  } catch (err) {
    showToast('Init error: ' + err.message, 4000);
  }
})();
