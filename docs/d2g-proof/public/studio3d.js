import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { GLTFExporter } from '../vendor/GLTFExporter.js';

const MM_TO_M = 0.001;

const PIECE_PALETTE = [
  0x3b82f6, 0xef6c63, 0x2ea873, 0xe89a3c, 0x8b6cf6,
  0x18a3ad, 0xe05fa2, 0x6ca83b, 0xf07a3e, 0x527bf2,
  0xc969a8, 0x2b95d6, 0xd4a438, 0x3da89c, 0x9b72e8,
];

const CLO_SPECTRUM_STOPS = [
  [0.0,    0.3176, 0.6039, 1.0000],
  [1 / 7,  0.1529, 0.8902, 1.0000],
  [2 / 7,  0.1529, 1.0000, 0.7765],
  [3 / 7,  0.2235, 1.0000, 0.1529],
  [4 / 7,  1.0000, 1.0000, 0.0000],
  [5 / 7,  1.0000, 0.6000, 0.0000],
  [6 / 7,  1.0000, 0.3647, 0.0000],
  [1.0,    0.9647, 0.0000, 0.0000],
];

const WRINKLE_STOPS = [
  [0.0, 0.80, 0.84, 0.90],
  [0.2, 0.08, 0.68, 0.65],
  [0.52, 0.96, 0.62, 0.04],
  [1.0, 0.94, 0.24, 0.36],
];

const AIRGAP_STOPS = [
  [0.0, 0.94, 0.27, 0.27],
  [0.16, 0.96, 0.62, 0.04],
  [0.42, 0.13, 0.77, 0.37],
  [0.75, 0.22, 0.74, 0.97],
  [1.0, 0.39, 0.40, 0.95],
];

const NEUTRAL_TRIM_RGB = [0.58, 0.61, 0.67];
const NEUTRAL_FIT_RGB = [0.92, 0.93, 0.96];
const NEUTRAL_PRESSURE_RGB = [0.88, 0.90, 0.94];
const DIAG_MODES = new Set(['fit', 'pressure', 'stress', 'strain', 'wrinkle', 'airgap']);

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
  let tight = 80.0;
  let cantWear = 100.0;
  if (Array.isArray(ranges)) {
    for (const r of ranges) {
      const name = String(r?.qsNameUTF8 || r?.qsName || '').toLowerCase();
      const v = Number(r?.value);
      if (!Number.isFinite(v)) continue;
      if (name.includes('tight')) tight = v;
      else if (name.includes('wear')) cantWear = v;
    }
  }
  if (cantWear <= tight) { tight = 80.0; cantWear = 100.0; }
  return [tight, cantWear];
}

function colorForFitPct(fitPct, tightThr = 80.0, cantWearThr = 100.0) {
  if (fitPct >= cantWearThr) return [0.9647, 0.0, 0.0]; // Can't Wear: Red
  if (fitPct >= tightThr) {
    const t = (fitPct - tightThr) / Math.max(1e-6, cantWearThr - tightThr);
    // Yellow (#ffff00) -> Orange (#ff7800) approaching Can't Wear
    return [1.0, 1.0 - 0.53 * t, 0.0];
  }
  if (fitPct >= tightThr - 18.0) {
    // Subtle transition from clean neutral ivory into soft butter-yellow near 80%
    const t = (fitPct - (tightThr - 18.0)) / 18.0;
    const s = t * t * 0.35;
    return [
      NEUTRAL_FIT_RGB[0] + (1.0 - NEUTRAL_FIT_RGB[0]) * s,
      NEUTRAL_FIT_RGB[1] + (0.95 - NEUTRAL_FIT_RGB[1]) * s,
      NEUTRAL_FIT_RGB[2] + (0.55 - NEUTRAL_FIT_RGB[2]) * s,
    ];
  }
  return NEUTRAL_FIT_RGB;
}

function colorForPressureKpa(pKpa, maxKpa = 5.0) {
  if (pKpa <= 0.025) return NEUTRAL_PRESSURE_RGB;
  const t = Math.max(0, Math.min(1, pKpa / Math.max(0.5, maxKpa)));
  const c = sampleRamp(t, CLO_SPECTRUM_STOPS);
  if (pKpa < 0.22) {
    const blend = (pKpa - 0.025) / 0.195;
    return [
      NEUTRAL_PRESSURE_RGB[0] + (c[0] - NEUTRAL_PRESSURE_RGB[0]) * blend,
      NEUTRAL_PRESSURE_RGB[1] + (c[1] - NEUTRAL_PRESSURE_RGB[1]) * blend,
      NEUTRAL_PRESSURE_RGB[2] + (c[2] - NEUTRAL_PRESSURE_RGB[2]) * blend,
    ];
  }
  return c;
}

function smoothVertexScalar(vals, adjOffsets, adjList, passes = 1) {
  const nv = vals.length;
  let src = vals;
  let dst = new Float32Array(nv);
  for (let p = 0; p < passes; p++) {
    for (let i = 0; i < nv; i++) {
      const s0 = adjOffsets[i], s1 = adjOffsets[i + 1];
      if (s1 <= s0) {
        dst[i] = src[i];
        continue;
      }
      let sum = 0;
      for (let k = s0; k < s1; k++) sum += src[adjList[k]];
      dst[i] = 0.52 * src[i] + 0.48 * (sum / (s1 - s0));
    }
    const tmp = src;
    src = dst;
    dst = tmp;
  }
  return src;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatPieceLabel(name, idx) {
  const raw = String(name || '');
  const m = raw.match(/^Piece_0*(\d+)$/i);
  if (m) return `裁片 ${m[1].padStart(2, '0')}`;
  return raw || `裁片 ${String(idx + 1).padStart(2, '0')}`;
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

function computeWeldedPieceDiagnostics(world3d, raw2dMm, triPos, shrinkWeft, shrinkWarp, fabPhysics, fmConfig, isTrim = false) {
  const nv = world3d.length / 3;
  const nf = triPos.length / 3;
  const sWeft = (shrinkWeft > 0.1 ? shrinkWeft : 1.0) * MM_TO_M;
  const sWarp = (shrinkWarp > 0.1 ? shrinkWarp : 1.0) * MM_TO_M;

  // Real CLO3D fabric anisotropic stiffness (g/s^2 -> continuum N/m via * 0.5e-3,
  // empirically calibrated against 11 live CLO3D 2026.1 garments: 8 built-in + 3 production)
  // plus CLO3D nonlinear exponential stiffening (`fexpSuK`/`fexpSvK` when > 0.5, e.g. stiff woven canvas).
  const kWeftClo = Math.max(2000.0, Number(fabPhysics?.stretchWeft || 20000.0));
  const kWarpClo = Math.max(2000.0, Number(fabPhysics?.stretchWarp || 25000.0));
  const expWeft = Math.max(0.0, Number(fabPhysics?.expWeft || 0.0));
  const expWarp = Math.max(0.0, Number(fabPhysics?.expWarp || 0.0));
  const hasExpStiff = expWeft > 0.5 || expWarp > 0.5;
  const kuNm = kWeftClo * 0.0005;
  const kvNm = kWarpClo * 0.0005;
  const khNm = Math.max(0.5, Number(fabPhysics?.shearing || 8500.0) * 0.0005);
  const thkM = Math.max(0.00015, Number(fabPhysics?.thicknessMm || 0.5) * 0.001);
  // Exact CLO3D FitMap wearable stretch limits per grain direction (bStrainBasedFitmap = true)
  const weftStrainLimitPct = cloGetStrainLimitPct(kWeftClo);
  const warpStrainLimitPct = cloGetStrainLimitPct(kWarpClo);
  const wearableStrainMaxPct = cloGetStrainLimitPct(0.5 * (kWeftClo + kWarpClo));

  const triNormals = new Float32Array(nf * 3);
  const vertNormals = new Float32Array(nv * 3);
  const edgeMap = new Map();

  // FEM area-weighted accumulators for Strain (%), Stress (kPa), Nodal Internal Force (N), Dual Area (m^2)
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

    // 2D->3D Constant-Strain Triangle (CST) FEM membrane mechanics
    if (!isTrim) {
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

        // Deformation gradient columns F = [wu, wv]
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

        // Max principal stretch (CLO Strain Map distortion rate: 1.0 = 100%)
        const tr = cuu + cvv;
        const disc = Math.sqrt(Math.max(0.0, (cuu - cvv) * (cuu - cvv) + 4.0 * cuv * cuv));
        const lam1 = Math.sqrt(Math.max(1e-8, 0.5 * (tr + disc)));

        // Tension-only membrane constitutive law with CLO3D nonlinear exponential stiffening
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
        const nodes = [
          [a, gau, gav],
          [b, gbu, gbv],
          [c, gcu, gcv],
        ];
        for (let k = 0; k < 3; k++) {
          const idxV = nodes[k][0];
          const gu = nodes[k][1];
          const gv = nodes[k][2];
          areaSum[idxV] += wArea;
          strainRatioSum[idxV] += lam1 * wArea;
          weftStrainSum[idxV] += epsU * wArea;
          warpStrainSum[idxV] += epsV * wArea;
          stressKpaSum[idxV] += sigKpa * wArea;
          if (hasExpStiff) {
            kWeftEffSum[idxV] += kWeftClo * multU * wArea;
            kWarpEffSum[idxV] += kWarpClo * multV * wArea;
          }
          nodalForceInt[idxV * 3]     -= area2d * (pux * gu + pvx * gv);
          nodalForceInt[idxV * 3 + 1] -= area2d * (puy * gu + pvy * gv);
          nodalForceInt[idxV * 3 + 2] -= area2d * (puz * gu + pvz * gv);
        }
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

  const dihedralSum = new Float32Array(nv);
  const dihedralCnt = new Uint16Array(nv);
  const isBoundary = new Uint8Array(nv);
  const boundaryPairs = [];
  const adjInterior = new Map();
  const deg = new Uint16Array(nv);

  for (const entry of edgeMap.values()) {
    const u = entry[0], v = entry[1], t0 = entry[2], t1 = entry[3];
    deg[u]++; deg[v]++;
    if (t1 === -1) {
      isBoundary[u] = 1;
      isBoundary[v] = 1;
      boundaryPairs.push(u, v);
    } else {
      const dot =
        triNormals[t0 * 3] * triNormals[t1 * 3] +
        triNormals[t0 * 3 + 1] * triNormals[t1 * 3 + 1] +
        triNormals[t0 * 3 + 2] * triNormals[t1 * 3 + 2];
      const theta = Math.acos(Math.max(-1, Math.min(1, dot)));
      dihedralSum[u] += theta; dihedralCnt[u]++;
      dihedralSum[v] += theta; dihedralCnt[v]++;
    }
  }

  // CSR adjacency for CLO-style pressure/stress smoothing (`bPressureSmoothing: true`)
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

  let strainPct = new Float32Array(nv);
  let weftStrainPct = new Float32Array(nv);
  let warpStrainPct = new Float32Array(nv);
  let stressKpa = new Float32Array(nv);
  const curvRad = new Float32Array(nv);

  for (let i = 0; i < nv; i++) {
    if (!isTrim && areaSum[i] > 1e-10) {
      const invA = 1.0 / areaSum[i];
      strainPct[i] = Math.max(70.0, Math.min(200.0, (strainRatioSum[i] * invA) * 100.0));
      weftStrainPct[i] = Math.max(-50.0, Math.min(100.0, (weftStrainSum[i] * invA) * 100.0));
      warpStrainPct[i] = Math.max(-50.0, Math.min(100.0, (warpStrainSum[i] * invA) * 100.0));
      stressKpa[i] = Math.max(0.0, Math.min(300.0, stressKpaSum[i] * invA));
    } else {
      strainPct[i] = 100.0;
      weftStrainPct[i] = 0.0;
      warpStrainPct[i] = 0.0;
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

  if (!isTrim) {
    strainPct = smoothVertexScalar(strainPct, adjOffsets, adjList, 1);
    weftStrainPct = smoothVertexScalar(weftStrainPct, adjOffsets, adjList, 1);
    warpStrainPct = smoothVertexScalar(warpStrainPct, adjOffsets, adjList, 1);
    stressKpa = smoothVertexScalar(stressKpa, adjOffsets, adjList, 1);
  }

  const strainVals = new Float32Array(nv); // signed excess (strainPct - 100) / 100 for compatibility
  const fitPct = new Float32Array(nv);
  const strainColors = new Float32Array(nv * 3);
  const stressColors = new Float32Array(nv * 3);
  const fitColors = new Float32Array(nv * 3);
  const wrinkleColors = new Float32Array(nv * 3);

  const strainMin = fmConfig.strainMin;
  const strainSpan = Math.max(1.0, fmConfig.strainMax - fmConfig.strainMin);
  const stressMin = fmConfig.stressMin;
  const stressSpan = Math.max(1.0, fmConfig.stressMax - fmConfig.stressMin);
  const fitTight = fmConfig.fitTight;
  const fitCantWear = fmConfig.fitCantWear;
  const wearStrainExcess = Math.max(10.0, wearableStrainMaxPct - 100.0);
  const weftLimitExcess = Math.max(10.0, weftStrainLimitPct - 100.0);
  const warpLimitExcess = Math.max(10.0, warpStrainLimitPct - 100.0);
  const MAX_FOLD_RAD = (45 * Math.PI) / 180;

  for (let i = 0; i < nv; i++) {
    strainVals[i] = (strainPct[i] - 100.0) / 100.0;
    if (isTrim) {
      for (let c = 0; c < 3; c++) {
        strainColors[i * 3 + c] = NEUTRAL_TRIM_RGB[c];
        stressColors[i * 3 + c] = NEUTRAL_TRIM_RGB[c];
        fitColors[i * 3 + c] = NEUTRAL_TRIM_RGB[c];
        wrinkleColors[i * 3 + c] = NEUTRAL_TRIM_RGB[c];
      }
      fitPct[i] = 0;
      continue;
    }

    // Exact CLO3D Fit Map % (bStrainBasedFitmap = true in libCloScene.dylib 0x2c00a60):
    // 100% * max_dir( max(0, strain_dir) / (GetStrainLimit(k_dir_eff) - 100%) )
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

    const stc = sampleRamp((strainPct[i] - strainMin) / strainSpan, CLO_SPECTRUM_STOPS);
    strainColors[i * 3] = stc[0]; strainColors[i * 3 + 1] = stc[1]; strainColors[i * 3 + 2] = stc[2];

    const src = sampleRamp((stressKpa[i] - stressMin) / stressSpan, CLO_SPECTRUM_STOPS);
    stressColors[i * 3] = src[0]; stressColors[i * 3 + 1] = src[1]; stressColors[i * 3 + 2] = src[2];

    const fc = colorForFitPct(fitPct[i], fitTight, fitCantWear);
    fitColors[i * 3] = fc[0]; fitColors[i * 3 + 1] = fc[1]; fitColors[i * 3 + 2] = fc[2];

    const wc = sampleRamp(curvRad[i] / MAX_FOLD_RAD, WRINKLE_STOPS);
    wrinkleColors[i * 3] = wc[0]; wrinkleColors[i * 3 + 1] = wc[1]; wrinkleColors[i * 3 + 2] = wc[2];
  }

  return {
    vertNormals,
    strainVals,
    strainPct,
    weftStrainPct,
    warpStrainPct,
    stressKpa,
    fitPct,
    curvRad,
    nodalForceInt,
    dualArea: areaSum,
    adjOffsets,
    adjList,
    wearableStrainMaxPct,
    isBoundary,
    boundaryPairs: new Uint32Array(boundaryPairs),
    strainColors,
    stressColors,
    fitColors,
    wrinkleColors,
  };
}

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
          if (!bucket) { bucket = []; grid.set(key, bucket); }
          bucket.push(t);
        }
      }
    }
  }
  return { grid, cellSize, invCell, positions, indices, triNormals };
}

const _tmpClosest = new Float32Array(3);
const _queryStampBuf = { stamp: 1, seen: null };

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

function expandWeldedToRender(weldedArr, stride, triPosMap) {
  if (!triPosMap) return weldedArr;
  const out = new Float32Array(triPosMap.length * stride);
  for (let i = 0; i < triPosMap.length; i++) {
    const vi = triPosMap[i];
    for (let k = 0; k < stride; k++) out[i * stride + k] = weldedArr[vi * stride + k];
  }
  return out;
}

function unpackHeaderAndBody(arrayBuffer) {
  const dv = new DataView(arrayBuffer);
  const headerLen = dv.getUint32(0, true);
  const metaStr = new TextDecoder('utf-8').decode(new Uint8Array(arrayBuffer, 4, headerLen));
  return { meta: JSON.parse(metaStr), bodyOffset: 4 + headerLen };
}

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

export class Studio3DEngine {
  constructor(els) {
    this.els = els;
    this.request = els.request || ((...args) => fetch(...args));
    this.canvas = els.canvas;
    this.wrap = els.wrap;
    this.dracoModule = null;
    this.activeLoadToken = 0;
    this.currentFileId = null;
    this.currentMeta = null;
    this.avatarLoadedForId = null;
    this.avatarBodySpatial = null;
    this.wantAvatar = true;
    this.shadeMode = 'textured';
    this.wireframeOn = false;
    this.outlinesOn = false;
    this.autoSpin = false;
    this.windPlayOn = false;
    this.windStrength = 0.35;
    this.prevWindSec = 0;
    this.morphFactor = 1.0;
    this.explodeFactor = 0.0;
    this.selectedPieceIdx = -1;
    this.garmentCenter = new THREE.Vector3(0, 0.9, 0);
    this.garmentSize = new THREE.Vector3(0.6, 0.8, 0.4);
    this.garmentMinY = 0;
    this.garmentMaxY = 1.5;

    this.pieceRecords = [];
    this.buttonRecords = [];
    this.zipperPatchRecords = [];
    this.zipperHwRecords = [];
    this.seamClusters = [];
    this.pokeImpulses = [];
    this.textureCache = new Map();
    this.textureLoader = new THREE.TextureLoader();

    this.fitMapConfig = {
      stressMin: 0.0,
      stressMax: 100.0,
      strainMin: 100.0,
      strainMax: 120.0,
      fitTight: 80.0,
      fitCantWear: 100.0,
      pressureMin: 0.0,
      pressureMax: 5.0,
    };

    this.garmentDiag = {
      isSimulated: false,
      physicsSource: 'heuristic_fallback',
      clothPieceCount: 0,
      trimPieceCount: 0,
      meanAbsStrainPct: 0,
      meanStrainRatioPct: 100,
      p95StrainPct: 0,
      p95StrainRatioPct: 100,
      maxStrainPct: 0,
      maxStrainRatioPct: 100,
      weftP95Pct: 0,
      warpP95Pct: 0,
      tensionPct: 0,
      stressMedianKpa: 0,
      stressP95Kpa: 0,
      stressMaxKpa: 0,
      stressHighPct: 0,
      fitTightPct: 0,
      fitCantWearPct: 0,
      meanCurvDeg: 0,
      sharpFoldPct: 0,
      airGapComputed: false,
      airGapMinMm: 0,
      airGapMedianMm: 0,
      airGapP95Mm: 0,
      airGapTightPct: 0,
      airGapPenPct: 0,
      pressureComputed: false,
      pressureMedianKpa: 0,
      pressureP95Kpa: 0,
      pressureMaxKpa: 0,
      pressureContactPct: 0,
    };

    this._lastProbeTs = 0;

    this._initScene();
    this._bindInteractions();
    if (!els.comparison) this._exposeDebugHandle();
  }

  _initScene() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'default',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.96;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(34, 1, 0.02, 40);
    this.camera.position.set(0.18, 1.22, 1.95);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.075;
    this.controls.target.set(0, 1.1, 0);
    this.controls.minDistance = 0.2;
    this.controls.maxDistance = 10;

    this.scene.environment = this._buildStudioEnv();

    this.hemiLight = new THREE.HemisphereLight(0xf7f9ff, 0x7c8391, 0.36);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xfffaf2, 1.38);
    this.keyLight.position.set(2.2, 3.6, 2.9);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 0.5;
    this.keyLight.shadow.camera.far = 10;
    const d = 1.4;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0005;
    this.scene.add(this.keyLight);

    this.fillLight = new THREE.DirectionalLight(0xdde8ff, 0.52);
    this.fillLight.position.set(-2.6, 2.0, 1.8);
    this.scene.add(this.fillLight);

    this.rimLight = new THREE.DirectionalLight(0xeef4ff, 0.72);
    this.rimLight.position.set(-0.4, 2.6, -2.8);
    this.scene.add(this.rimLight);

    this.floorGroup = new THREE.Group();
    const grid = new THREE.GridHelper(2.8, 22, 0xc3c9d4, 0xd8dde6);
    grid.position.y = 0;
    this.floorGrid = grid;
    this.floorGroup.add(grid);

    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(4, 4),
      new THREE.ShadowMaterial({ opacity: 0.14 })
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.receiveShadow = true;
    this.floorGroup.add(shadowPlane);
    this.scene.add(this.floorGroup);

    this.garmentGroup = new THREE.Group();
    this.garmentGroup.name = 'Garment';
    this.scene.add(this.garmentGroup);

    this.buttonsGroup = new THREE.Group();
    this.buttonsGroup.name = 'Buttons';
    this.garmentGroup.add(this.buttonsGroup);

    this.avatarGroup = new THREE.Group();
    this.avatarGroup.name = 'Avatar';
    this.avatarGroup.visible = false;
    this.scene.add(this.avatarGroup);

    this._rafId = null;
    this._needsRender = true;
    this._controlsDragging = false;
    this._recordingLock = false;
    this._morphTransition = null;
    this._tick = (nowMs) => {
      this._rafId = null;
      if (document.hidden || this._recordingLock) return;
      this._needsRender = false;
      if (this._morphTransition) {
        const { startPct, targetPct, startMs } = this._morphTransition;
        const progress = Math.max(0, Math.min(1, (nowMs - startMs) / 360));
        const ease = 1 - Math.pow(1 - progress, 3);
        this.setMorph(Math.round(startPct + (targetPct - startPct) * ease));
        if (progress === 1) {
          this._morphTransition = null;
          if (targetPct === 0) this.setCamera('front');
        }
      }
      const nowSec = performance.now() * 0.001;
      if (this.windPlayOn) this._stepWindPlay(nowSec);
      if (this.autoSpin) {
        this.garmentGroup.rotation.y = this._spinStartAngle + (nowMs - this._spinStartMs) * 0.00042;
        this.avatarGroup.rotation.y = this.garmentGroup.rotation.y;
      }
      const controlsMoved = Boolean(this.controls.update());
      this.renderer.render(this.scene, this.camera);
      if (
        this.windPlayOn ||
        this.autoSpin ||
        controlsMoved ||
        this._needsRender
      ) {
        // controls.update() can emit a change and queue the next frame.
        this.requestRender();
      }
    };

    this.controls.addEventListener('start', () => {
      this._controlsDragging = true;
      this.requestRender();
    });
    this.controls.addEventListener('end', () => {
      this._controlsDragging = false;
      this.requestRender();
    });
    this.controls.addEventListener('change', () => this.requestRender());
    this.canvas.addEventListener('wheel', () => this.requestRender(), { passive: true });
    this._onVisibilityChange = () => {
      if (document.hidden) {
        if (this._rafId !== null) {
          cancelAnimationFrame(this._rafId);
          this._rafId = null;
        }
        this.prevWindSec = 0;
      } else {
        if (this.autoSpin) {
          this._spinStartAngle = this.garmentGroup.rotation.y;
          this._spinStartMs = performance.now();
        }
        this.requestRender();
      }
    };
    document.addEventListener('visibilitychange', this._onVisibilityChange);

    this._ro = new ResizeObserver(() => this.resize());
    this._ro.observe(this.wrap);
    this.resize();
    this.requestRender();
  }

  requestRender() {
    if (this._recordingLock) return;
    this._needsRender = true;
    if (document.hidden) return;
    if (this._rafId === null) {
      this._rafId = requestAnimationFrame(this._tick);
    }
  }

  _buildStudioEnv() {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x6d7482);
    const panels = [
      { pos: [0, 6, 0], rot: [Math.PI / 2, 0, 0], size: [8, 8], color: 0xffffff, intensity: 0.95 },
      { pos: [5, 2.6, 4], rot: [0, -Math.PI / 4, 0], size: [5, 5], color: 0xfff5e8, intensity: 1.15 },
      { pos: [-5, 2.2, 3], rot: [0, Math.PI / 4, 0], size: [5, 5], color: 0xdce8ff, intensity: 0.85 },
      { pos: [0, 1.8, -5], rot: [0, 0, 0], size: [6, 4], color: 0xe6eefc, intensity: 0.72 },
    ];
    for (const p of panels) {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(p.size[0], p.size[1]),
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(p.color).multiplyScalar(p.intensity),
          side: THREE.DoubleSide,
        })
      );
      m.position.set(...p.pos);
      m.rotation.set(...p.rot);
      envScene.add(m);
    }
    const rt = pmrem.fromScene(envScene, 0.04);
    pmrem.dispose();
    return rt.texture;
  }

  _exposeDebugHandle() {
    window.__S3D_VIEWER__ = {
      getStats: () => ({
        fileId: this.currentFileId,
        garmentName: this.currentMeta?.garmentName || null,
        pieceCount: this.pieceRecords.length,
        buttonCount: this.buttonRecords.length,
        shadeMode: this.shadeMode,
        outlinesOn: this.outlinesOn,
        windPlayOn: this.windPlayOn,
        morphFactor: this.morphFactor,
        explodeFactor: this.explodeFactor,
        avatarVisible: this.avatarGroup.visible,
        fitMapConfig: { ...this.fitMapConfig },
        diag: { ...this.garmentDiag },
      }),
      setShadeMode: (m) => this.setShadeMode(m),
      toggleAvatar: () => this.toggleAvatar(),
      setMorph: (pct) => this.setMorph(pct),
      setExplode: (pct) => this.setExplode(pct),
      setCamera: (preset) => this.setCamera(preset),
      loadById: (id) => this.loadById(id),
      requestRender: () => this.requestRender(),
    };
  }

  resize() {
    const w = this.wrap.clientWidth;
    const h = this.wrap.clientHeight;
    if (w < 10 || h < 10) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.requestRender();
  }

  showToast(msg, autoHideMs = 0) {
    const el = this.els.toast;
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(this._toastTimer);
    if (autoHideMs > 0) {
      this._toastTimer = setTimeout(() => el.classList.add('hidden'), autoHideMs);
    }
  }

  hideToast() {
    if (this.els.toast) this.els.toast.classList.add('hidden');
  }

  async _getDraco() {
    if (this.dracoModule) return this.dracoModule;
    const wasmRes = await this.request('../vendor/draco/draco_decoder.wasm');
    const wasmBinary = await wasmRes.arrayBuffer();
    this.dracoModule = await window.DracoDecoderModule({ wasmBinary });
    return this.dracoModule;
  }

  _decodeDracoPoints(draco, bytes) {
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
      throw new Error('Draco 解码失败');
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

  _getConfiguredTexture(fileId, texInfo, isSRGB) {
    if (!fileId || !texInfo?.name) return null;
    const useLuminance = isSRGB && texInfo.useLuminance;
    const key = `${fileId}::${texInfo.name}::${useLuminance ? 'luminance' : isSRGB ? 'srgb' : 'lin'}`;
    let base = this.textureCache.get(key);
    if (!base) {
      const rawUrl = `/api/tex?id=${encodeURIComponent(fileId)}&name=${encodeURIComponent(texInfo.name)}`;
      const url = typeof window.__CLO_ASSET_URL__ === 'function' ? window.__CLO_ASSET_URL__(rawUrl) : rawUrl;
      base = this.textureLoader.load(url, (texture) => {
        if (useLuminance) {
          const image = texture.image;
          const canvas = document.createElement('canvas');
          canvas.width = image.width;
          canvas.height = image.height;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(image, 0, 0);
          const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const rgba = pixels.data;
          for (let i = 0; i < rgba.length; i += 4) {
            const luma = 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
            rgba[i] = rgba[i + 1] = rgba[i + 2] = luma;
          }
          ctx.putImageData(pixels, 0, 0);
          texture.image = canvas;
          texture.needsUpdate = true;
        }
        this.requestRender();
      });
      base.wrapS = THREE.RepeatWrapping;
      base.wrapT = THREE.RepeatWrapping;
      base.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
      base.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      this.textureCache.set(key, base);
    }
    const tex = base.clone();
    tex.source = base.source;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    const w = texInfo.width > 0.001 ? texInfo.width : 100.0;
    const h = texInfo.height > 0.001 ? texInfo.height : 100.0;
    tex.center.set(0, 0);
    tex.offset.set(texInfo.offset?.[0] || 0, texInfo.offset?.[1] || 0);
    tex.repeat.set((texInfo.flipX ? -1 : 1) / w, (texInfo.flipY ? -1 : 1) / h);
    tex.rotation = ((texInfo.angle || 0) * Math.PI) / 180;
    tex.matrixAutoUpdate = true;
    tex.updateMatrix();
    tex.needsUpdate = true;
    return tex;
  }

  _disposeMat(mat) {
    if (!mat) return;
    if (Array.isArray(mat)) {
      for (const m of mat) this._disposeMat(m);
      return;
    }
    if (mat.map) mat.map.dispose();
    if (mat.normalMap) mat.normalMap.dispose();
    if (mat.alphaMap) mat.alphaMap.dispose();
    mat.dispose();
  }

  _makeFabricMaterial(fileId, fab, isHardware = false) {
    const c = fab?.color || [0.92, 0.92, 0.92, 1];
    const color = new THREE.Color(c[0], c[1], c[2]);
    const rawMetal = Math.min(1, Math.max(0.0, fab?.metalness ?? 0.0));
    const metalness = isHardware || rawMetal >= 0.45 ? rawMetal : rawMetal * 0.2;
    const params = {
      color,
      roughness: Math.min(1, Math.max(0.05, fab?.roughness ?? 0.8)),
      metalness,
      side: THREE.DoubleSide,
      transparent: (fab?.alpha ?? 1) < 0.98,
      opacity: fab?.alpha ?? 1,
    };
    const sheen = isHardware ? 0 : (fab?.sheen ?? 0);
    const mat = sheen > 0
      ? new THREE.MeshPhysicalMaterial({
        ...params,
        sheen,
        sheenColor: color.clone().lerp(new THREE.Color(0xffffff), 0.25),
        sheenRoughness: fab?.sheenRoughness ?? 0.55,
        envMapIntensity: 1.1,
      })
      : new THREE.MeshStandardMaterial(params);

    if (fileId && fab?.diffuse?.name) {
      mat.map = this._getConfiguredTexture(fileId, fab.diffuse, true);
      if (fab.diffuse.name.toLowerCase().includes('zipper')) {
        mat.alphaTest = 0.25;
      }
    }
    if (fileId && fab?.normal?.name) {
      mat.normalMap = this._getConfiguredTexture(fileId, fab.normal, false);
      const ns = fab.normalStrength ?? 0.7;
      mat.normalScale = new THREE.Vector2(ns * 0.65, ns * 0.65);
    }
    const alphaTex = fab?.alphaMap?.name ? fab.alphaMap : (fab?.opacityMap?.name ? fab.opacityMap : null);
    if (fileId && alphaTex) {
      mat.alphaMap = this._getConfiguredTexture(fileId, alphaTex, false);
      mat.transparent = true;
      mat.alphaTest = 0.12;
    }
    return mat;
  }

  clearGarment() {
    this._morphTransition = null;
    this.garmentGroup.traverse((obj) => {
      if (obj === this.garmentGroup || obj === this.buttonsGroup) return;
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) this._disposeMat(obj.material);
    });
    for (const rec of this.pieceRecords) {
      this._disposeMat(rec.pbrMat);
      this._disposeMat(rec.clayMat);
      this._disposeMat(rec.pieceMat);
      this._disposeMat(rec.diagMat);
      this._disposeMat(rec.normalMat);
    }
    this.garmentGroup.clear();
    this.buttonsGroup.clear();
    this.garmentGroup.add(this.buttonsGroup);
    this.garmentGroup.rotation.y = 0;

    for (const tex of this.textureCache.values()) tex.dispose();
    this.textureCache.clear();

    this.pieceRecords = [];
    this.buttonRecords = [];
    this.zipperPatchRecords = [];
    this.zipperHwRecords = [];
    this.seamClusters = [];
    this.pokeImpulses.length = 0;
    this.selectedPieceIdx = -1;
    if (this.els.selectedPanel) this.els.selectedPanel.classList.add('hidden');
    this.requestRender();
  }

  clearAvatar() {
    this.avatarGroup.traverse((obj) => {
      if (obj.isMesh) {
        obj.geometry.dispose();
        this._disposeMat(obj.material);
      }
    });
    this.avatarGroup.clear();
    this.avatarGroup.rotation.y = 0;
    this.avatarLoadedForId = null;
    this.avatarBodySpatial = null;
    this.avatarGroup.visible = false;
    if (this.els.btnAvatar) this.els.btnAvatar.classList.remove('active');
    this.requestRender();
  }

  async loadById(fileId) {
    const token = ++this.activeLoadToken;
    this.showToast('正在载入 3D 成衣…');
    try {
      const res = await this.request(`/api/garment.bin?id=${encodeURIComponent(fileId)}`);
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: res.statusText }));
        throw new Error(err.error || '加载失败');
      }
      const ab = await res.arrayBuffer();
      if (token !== this.activeLoadToken) return false;
      await this._loadBundle(fileId, ab, token);
      if (token === this.activeLoadToken) this.hideToast();
      return token === this.activeLoadToken && this.pieceRecords.length > 0;
    } catch (err) {
      if (token === this.activeLoadToken) this.showToast(`载入失败: ${err.message}`, 3200);
      return false;
    }
  }

  async _loadBundle(fileId, arrayBuffer, loadToken) {
    const { meta, bodyOffset } = unpackHeaderAndBody(arrayBuffer);
    const needsDraco = meta.pieces.some((piece) => piece.pcEncoding === 'draco');
    const draco = needsDraco ? await this._getDraco() : null;
    if (loadToken !== this.activeLoadToken) return;

    this.clearGarment();
    this.clearAvatar();
    this.currentFileId = fileId;
    this.currentMeta = meta;
    this.windPlayOn = false;
    if (this.els.btnWind) this.els.btnWind.classList.remove('active');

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
      const raw3d =
        p.pcEncoding === 'draco'
          ? this._decodeDracoPoints(draco, pcBytes)
          : new Float32Array(arrayBuffer, bodyOffset + b.pc3d.offset, b.pc3d.length / 4);

      const raw2dMm = new Float32Array(arrayBuffer, bodyOffset + b.pos2d.offset, b.pos2d.length / 4);
      const rawUv = new Float32Array(arrayBuffer, bodyOffset + b.uv.offset, b.uv.length / 4);
      const rawTriPos = new Uint32Array(arrayBuffer, bodyOffset + b.triPos.offset, b.triPos.length / 4);
      const triPos = new Uint32Array(rawTriPos);
      const triUv = b.triUv ? new Uint32Array(arrayBuffer, bodyOffset + b.triUv.offset, b.triUv.length / 4) : null;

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
    this.garmentCenter.copy(c3);
    box3D.getSize(this.garmentSize);
    this.garmentMinY = box3D.min.y;
    this.garmentMaxY = box3D.max.y;

    const fmSettings = meta.fitMapSettings || null;
    const [stressMin, stressMax] = readCloRangeBounds(fmSettings, 'stressmap', 0.0, 100.0);
    const [strainMin, strainMax] = readCloRangeBounds(fmSettings, 'strainmap', 100.0, 120.0);
    const [fitTight, fitCantWear] = readCloFitThresholds(fmSettings);
    const [pressureMin, pressureMax] = readCloRangeBounds(fmSettings, 'pressuremap', 0.0, 5.0);
    this.fitMapConfig = {
      stressMin,
      stressMax,
      strainMin,
      strainMax,
      fitTight,
      fitCantWear,
      pressureMin,
      pressureMax,
    };

    const allAbsStrain = [];
    const allStrainRatio = [];
    const allWeftStrain = [];
    const allWarpStrain = [];
    const allStressKpa = [];
    let tensionVerts = 0;
    let highStressVerts = 0;
    let fitTightVerts = 0;
    let fitCantWearVerts = 0;
    let totalClothVerts = 0;
    let clothPieceCount = 0;
    let trimPieceCount = 0;
    let curvSumInterior = 0;
    let interiorCountAll = 0;
    let sharpFoldVerts = 0;
    let curvedPieces = 0;
    const SHARP_FOLD_RAD = (20 * Math.PI) / 180;

    for (let idx = 0; idx < decodedPieces.length; idx++) {
      const { p, nv, world3d, flat2d, raw2dMm, rawUv, triPos, triUv, localZSpanMm } = decodedPieces[idx];
      const isTrim = Boolean(p.isTrim || (p.patternId === null && /material\d+|topstitch|zipper|button/i.test(String(p.fabricId || p.name || ''))));
      if (isTrim) trimPieceCount++;
      else {
        clothPieceCount++;
        if (localZSpanMm > 20 && p.pcEncoding !== 'rest2d') curvedPieces++;
      }

      for (let i = 0; i < nv; i++) {
        flat2d[i * 3] = flat2d[i * 3] - c2.x + c3.x;
        flat2d[i * 3 + 1] = flat2d[i * 3 + 1] - c2.y + c3.y;
        flat2d[i * 3 + 2] = c3.z;
      }

      const fab = meta.fabrics[p.fabricId] || {};
      const sim = p.sim || {};
      const diag = computeWeldedPieceDiagnostics(
        world3d,
        raw2dMm,
        triPos,
        sim.shrinkageWeft,
        sim.shrinkageWarp,
        fab.physics || {},
        this.fitMapConfig,
        isTrim
      );

      let pStrainAbsSum = 0, pStrainMax = 0, pStrainRatioMax = 100.0;
      let pStressSum = 0, pStressMax = 0, pFitMax = 0;
      if (!isTrim) {
        for (let i = 0; i < nv; i++) {
          const s = diag.strainVals[i];
          const sr = diag.strainPct[i];
          const sig = diag.stressKpa[i];
          const fp = diag.fitPct[i];
          const absS = Math.abs(s);
          allAbsStrain.push(absS);
          allStrainRatio.push(sr);
          allWeftStrain.push(Math.max(0, diag.weftStrainPct[i]));
          allWarpStrain.push(Math.max(0, diag.warpStrainPct[i]));
          allStressKpa.push(sig);
          pStrainAbsSum += absS;
          pStressSum += sig;
          if (absS > pStrainMax) pStrainMax = absS;
          if (sr > pStrainRatioMax) pStrainRatioMax = sr;
          if (sig > pStressMax) pStressMax = sig;
          if (fp > pFitMax) pFitMax = fp;
          if (s > 0.05) tensionVerts++;
          if (sig >= 25.0) highStressVerts++;
          if (fp >= fitCantWear) fitCantWearVerts++;
          else if (fp >= fitTight) fitTightVerts++;
          totalClothVerts++;
          if (!diag.isBoundary[i]) {
            curvSumInterior += diag.curvRad[i];
            interiorCountAll++;
            if (diag.curvRad[i] > SHARP_FOLD_RAD) sharpFoldVerts++;
          }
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

      geom.computeBoundingBox();
      geom.computeBoundingSphere();

      const pieceCenter = new THREE.Vector3();
      geom.boundingBox.getCenter(pieceCenter);
      const explodeDir = pieceCenter.clone().sub(c3);
      if (explodeDir.lengthSq() < 1e-6) explodeDir.set(0, 0, 1);
      else explodeDir.normalize();

      const swatchHex = PIECE_PALETTE[idx % PIECE_PALETTE.length];
      const pbrMat = this._makeFabricMaterial(fileId, fab, false);
      const clayMat = new THREE.MeshStandardMaterial({
        color: 0xe8e5e0,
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
        color: 0x1e293b,
        wireframe: true,
        transparent: true,
        opacity: 0.25,
        depthTest: true,
      });
      const wireMesh = new THREE.Mesh(geom, wireMat);
      wireMesh.visible = this.wireframeOn;
      mesh.add(wireMesh);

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
        new THREE.LineBasicMaterial({ color: 0x334155, transparent: true, opacity: 0.65 })
      );
      outlineLine.renderOrder = 2;
      mesh.add(outlineLine);

      this.garmentGroup.add(mesh);

      const pieceSize = new THREE.Vector3();
      geom.boundingBox.getSize(pieceSize);

      const weldedMobility = new Float32Array(nv);
      const ySpan = Math.max(0.15, this.garmentMaxY - this.garmentMinY);
      const phys = fab.physics || {};
      const stiffnessScale = Math.max(0.35, Math.min(1.4, 240 / Math.max(120, phys.weightGsm || 250)));
      for (let i = 0; i < nv; i++) {
        const hNorm = (this.garmentMaxY - world3d[i * 3 + 1]) / ySpan;
        const rDist = Math.hypot(world3d[i * 3] - c3.x, world3d[i * 3 + 2] - c3.z);
        weldedMobility[i] = Math.min(1, Math.pow(Math.max(0, hNorm), 1.35) + Math.max(0, rDist - 0.16) * 0.9) * stiffnessScale;
      }

      const rawLabel = formatPieceLabel(p.name, idx);
      this.pieceRecords.push({
        idx,
        meta: p,
        isTrim,
        labelZh: isTrim ? `明线/辅料 · ${rawLabel}` : rawLabel,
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
        weldedMobility,
        velBuf: new Float32Array(nv * 3),
        dispBuf: new Float32Array(nv * 3),
        strainPct: diag.strainPct,
        weftStrainPct: diag.weftStrainPct,
        warpStrainPct: diag.warpStrainPct,
        stressKpa: diag.stressKpa,
        fitPct: diag.fitPct,
        curvRad: diag.curvRad,
        nodalForceInt: diag.nodalForceInt,
        dualArea: diag.dualArea,
        adjOffsets: diag.adjOffsets,
        adjList: diag.adjList,
        airGapMm: null,
        pressureKpa: null,
        strainColors: renderStrainColors,
        stressColors: renderStressColors,
        fitColors: renderFitColors,
        wrinkleColors: renderWrinkleColors,
        airgapColors: null,
        pressureColors: null,
        meanAbsStrainPct: (pStrainAbsSum / Math.max(1, nv)) * 100,
        maxStrainPct: pStrainMax * 100,
        maxStrainRatioPct: pStrainRatioMax,
        meanStressKpa: pStressSum / Math.max(1, nv),
        maxStressKpa: pStressMax,
        maxFitPct: pFitMax,
        maxPressureKpa: 0,
        minAirGapMm: null,
        explodeDir,
        sizeCm: [pieceSize.x * 100, pieceSize.y * 100, pieceSize.z * 100],
        pbrMat,
        clayMat,
        pieceMat,
        diagMat,
        normalMat,
      });
    }

    this._buildSeamClusters();
    this.outlinesOn = !hasAnyDiffuseTex;
    if (this.els.btnOutline) this.els.btnOutline.classList.toggle('active', this.outlinesOn);

    allAbsStrain.sort((a, b) => a - b);
    allStrainRatio.sort((a, b) => a - b);
    allWeftStrain.sort((a, b) => a - b);
    allWarpStrain.sort((a, b) => a - b);
    allStressKpa.sort((a, b) => a - b);

    const nS = allAbsStrain.length || 1;
    const meanAbs = allAbsStrain.reduce((acc, v) => acc + v, 0) / nS;
    const meanRatio = allStrainRatio.reduce((acc, v) => acc + v, 0) / nS;
    const p95Idx = Math.min(nS - 1, Math.floor(nS * 0.95));
    const p50Idx = Math.min(nS - 1, Math.floor(nS * 0.50));

    this.garmentDiag = {
      isSimulated: curvedPieces >= Math.max(1, Math.floor(clothPieceCount * 0.5)) && (allAbsStrain[nS - 1] || 0) > 0.005,
      physicsSource: meta.physicsSource || 'heuristic_fallback',
      clothPieceCount,
      trimPieceCount,
      meanAbsStrainPct: meanAbs * 100,
      meanStrainRatioPct: meanRatio || 100.0,
      p95StrainPct: (allAbsStrain[p95Idx] || 0) * 100,
      p95StrainRatioPct: allStrainRatio[p95Idx] || 100.0,
      maxStrainPct: (allAbsStrain[nS - 1] || 0) * 100,
      maxStrainRatioPct: allStrainRatio[nS - 1] || 100.0,
      weftP95Pct: allWeftStrain[p95Idx] || 0,
      warpP95Pct: allWarpStrain[p95Idx] || 0,
      tensionPct: (tensionVerts / Math.max(1, totalClothVerts)) * 100,
      stressMedianKpa: allStressKpa[p50Idx] || 0,
      stressP95Kpa: allStressKpa[p95Idx] || 0,
      stressMaxKpa: allStressKpa[nS - 1] || 0,
      stressHighPct: (highStressVerts / Math.max(1, totalClothVerts)) * 100,
      fitTightPct: (fitTightVerts / Math.max(1, totalClothVerts)) * 100,
      fitCantWearPct: (fitCantWearVerts / Math.max(1, totalClothVerts)) * 100,
      meanCurvDeg: ((curvSumInterior / Math.max(1, interiorCountAll)) * 180) / Math.PI,
      sharpFoldPct: (sharpFoldVerts / Math.max(1, interiorCountAll)) * 100,
      airGapComputed: false,
      airGapMinMm: 0,
      airGapMedianMm: 0,
      airGapP95Mm: 0,
      airGapTightPct: 0,
      airGapPenPct: 0,
      pressureComputed: false,
      pressureMedianKpa: 0,
      pressureP95Kpa: 0,
      pressureMaxKpa: 0,
      pressureContactPct: 0,
    };

    this.floorGroup.position.y = Math.min(0, box3D.min.y - 0.005);

    this.morphFactor = 1.0;
    this.explodeFactor = 0.0;
    if (this.els.slMorph) this.els.slMorph.value = '100';
    if (this.els.valMorph) this.els.valMorph.textContent = '100%';
    if (this.els.slExplode) this.els.slExplode.value = '0';
    if (this.els.valExplode) this.els.valExplode.textContent = '0%';
    if (this.els.btnUnfold) this.els.btnUnfold.classList.remove('active');

    if (this.els.btnAvatar) {
      this.els.btnAvatar.disabled = !meta.hasAvatar;
    }

    if (this.shadeMode === 'airgap' || this.shadeMode === 'pressure' || this.shadeMode === 'fit') {
      await this._ensureAvatarContactComputed();
    }
    if (loadToken !== this.activeLoadToken) return;
    if (this.wantAvatar && meta.hasAvatar) {
      await this.loadAvatarData(true);
    }
    if (loadToken !== this.activeLoadToken) return;

    this._applyShadeMode();
    this._renderPhysicsSummary(meta);
    this._renderPieceList();
    this._renderColorways(meta);
    this.setCamera('front');
    if (typeof this.onGarmentLoaded === 'function') {
      this.onGarmentLoaded(fileId, meta);
    }
  }

  _buildSeamClusters() {
    const cellSize = 0.004;
    const inv = 1 / cellSize;
    const buckets = new Map();
    const nodes = [];

    for (let p = 0; p < this.pieceRecords.length; p++) {
      const rec = this.pieceRecords[p];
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

    const maxD2 = 0.0025 * 0.0025;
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
                const f2 = this.pieceRecords[ni.p].weldedFlat2d;
                if (!f2) continue;
                const d2d = (f2[ni.v * 3] - f2[nj.v * 3]) ** 2 + (f2[ni.v * 3 + 1] - f2[nj.v * 3 + 1]) ** 2;
                if (d2d < minSelfSeam2d2) continue;
              }
              const d2 = (ni.x - nj.x) ** 2 + (ni.y - nj.y) ** 2 + (ni.z - nj.z) ** 2;
              if (d2 <= maxD2) members.push(nj);
            }
          }
        }
      }
      if (members.length > 1) {
        const cid = clusters.length;
        let avgMob = 0;
        for (const m of members) {
          m.cluster = cid;
          avgMob += this.pieceRecords[m.p].weldedMobility[m.v];
        }
        avgMob /= members.length;
        for (const m of members) this.pieceRecords[m.p].weldedMobility[m.v] = avgMob;
        clusters.push(members);
      }
    }
    this.seamClusters = clusters;
  }

  async loadAvatarData(showVisually = true) {
    if (!this.currentFileId || !this.currentMeta?.hasAvatar) return false;
    if (this.avatarLoadedForId === this.currentFileId) {
      if (showVisually) {
        this.avatarGroup.visible = true;
        if (this.els.btnAvatar) this.els.btnAvatar.classList.add('active');
        this.requestRender();
      }
      return true;
    }
    const token = this.activeLoadToken;
    const reqFileId = this.currentFileId;
    try {
      const res = await this.request(`/api/avatar.bin?id=${encodeURIComponent(reqFileId)}&accessories=1`);
      if (!res.ok) throw new Error('人台加载失败');
      const ab = await res.arrayBuffer();
      if (token !== this.activeLoadToken || reqFileId !== this.currentFileId) return false;

      const { meta, bodyOffset } = unpackHeaderAndBody(ab);
      this.clearAvatar();

      // Sculptural warm sandstone studio dress-form so dark & light fabrics both pop with depth
      const bodyMat = new THREE.MeshStandardMaterial({
        color: 0xc2b8ad,
        roughness: 0.76,
        metalness: 0.02,
        polygonOffset: true,
        polygonOffsetFactor: 1.5,
        polygonOffsetUnits: 2.0,
      });
      const hairMat = new THREE.MeshStandardMaterial({
        color: 0x958c84,
        roughness: 0.86,
        metalness: 0.02,
        polygonOffset: true,
        polygonOffsetFactor: 1.5,
        polygonOffsetUnits: 2.0,
      });
      const shoeMat = new THREE.MeshStandardMaterial({
        color: 0xa59f99,
        roughness: 0.58,
        metalness: 0.06,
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
        this.avatarGroup.add(mesh);
      }
      bodyMat.dispose();
      hairMat.dispose();
      shoeMat.dispose();

      if (bodyPos && bodyTri) {
        this.avatarBodySpatial = buildAvatarTriangleGrid(bodyPos, bodyTri, 0.03);
      }
      this.avatarLoadedForId = reqFileId;
      this.avatarGroup.visible = showVisually;
      if (this.els.btnAvatar) this.els.btnAvatar.classList.toggle('active', showVisually);
      this.requestRender();
      return true;
    } catch (err) {
      this.showToast(`人台加载失败: ${err.message}`, 2400);
      return false;
    }
  }

  async toggleAvatar() {
    if (!this.currentFileId || !this.currentMeta?.hasAvatar) return;
    if (this.avatarLoadedForId === this.currentFileId) {
      this.avatarGroup.visible = !this.avatarGroup.visible;
      this.wantAvatar = this.avatarGroup.visible;
      if (this.els.btnAvatar) this.els.btnAvatar.classList.toggle('active', this.avatarGroup.visible);
      this.requestRender();
      return;
    }
    this.wantAvatar = true;
    await this.loadAvatarData(true);
  }

  async _ensureAvatarContactComputed() {
    if (this.garmentDiag.airGapComputed && this.garmentDiag.pressureComputed) return true;
    if (!this.currentFileId || !this.currentMeta?.hasAvatar) {
      this.showToast('当前款式未包含人台模型，无法计算接触压力与松量', 2400);
      return false;
    }
    const token = this.activeLoadToken;
    if (!this.avatarBodySpatial) {
      this.showToast('正在载入人台并计算接触压力与松量…');
      const ok = await this.loadAvatarData(this.wantAvatar);
      if (!ok || !this.avatarBodySpatial || token !== this.activeLoadToken) return false;
    }

    const allMm = [];
    const allPress = [];
    const contactPress = [];
    let tightCount = 0;
    let penCount = 0;
    let fitTightVerts = 0;
    let fitCantWearVerts = 0;
    let totalClothVerts = 0;
    const hitInfo = new Float32Array(6);
    const { fitTight, fitCantWear, pressureMax } = this.fitMapConfig;

    for (const rec of this.pieceRecords) {
      const nv = rec.weldedWorld3d.length / 3;
      const gapColors = new Float32Array(nv * 3);
      const pressColors = new Float32Array(nv * 3);
      const fitColors = new Float32Array(nv * 3);

      if (rec.isTrim) {
        for (let i = 0; i < nv; i++) {
          for (let c = 0; c < 3; c++) {
            gapColors[i * 3 + c] = NEUTRAL_TRIM_RGB[c];
            pressColors[i * 3 + c] = NEUTRAL_TRIM_RGB[c];
            fitColors[i * 3 + c] = NEUTRAL_TRIM_RGB[c];
          }
        }
        rec.airgapColors = expandWeldedToRender(gapColors, 3, rec.triPosMap);
        rec.pressureColors = expandWeldedToRender(pressColors, 3, rec.triPosMap);
        continue;
      }

      const gapArr = new Float32Array(nv);
      let rawPress = new Float32Array(nv);
      const fInt = rec.nodalForceInt;
      const dualA = rec.dualArea;
      let pMinGap = Infinity;

      for (let i = 0; i < nv; i++) {
        const signedM = querySignedAvatarDistance(
          this.avatarBodySpatial,
          rec.weldedWorld3d[i * 3],
          rec.weldedWorld3d[i * 3 + 1],
          rec.weldedWorld3d[i * 3 + 2],
          hitInfo
        );
        const dmm = signedM * 1000.0;
        gapArr[i] = dmm;
        if (dmm < pMinGap) pMinGap = dmm;
        allMm.push(dmm);
        if (dmm < -0.5) penCount++;
        if (dmm < 4.0) tightCount++;

        // CLO3D Skin Offset = 3.0 mm + garment thickness -> physical contact shell at <= 4.8 mm,
        // smooth falloff to zero at 6.8 mm (eliminates floating-cloth ghost pressure at 7-10 mm).
        let cw = 0.0;
        if (dmm <= 4.8) cw = 1.0;
        else if (dmm < 6.8) cw = (6.8 - dmm) / 2.0;

        let pKpa = 0.0;
        if (cw > 0.0 && dualA[i] > 1e-9) {
          const fnInward = -(fInt[i * 3] * hitInfo[3] + fInt[i * 3 + 1] * hitInfo[4] + fInt[i * 3 + 2] * hitInfo[5]);
          pKpa = Math.max(0.0, fnInward / (dualA[i] * 1000.0)) * cw;
        }
        // Tension-gated penetration safety floor: prevents zero-tension rib/knit mesh offsets from hallucinating 3-4 kPa spikes
        if (dmm < -1.5 && rec.stressKpa[i] > 12.0) {
          const tScale = Math.min(1.0, rec.stressKpa[i] / 40.0);
          pKpa = Math.max(pKpa, Math.min(pressureMax, (-dmm - 1.5) * 0.45 * tScale));
        }
        rawPress[i] = pKpa;

        if (dmm < -3.0 && rec.stressKpa[i] > 20.0 && rec.fitPct[i] < fitCantWear) {
          rec.fitPct[i] = fitCantWear + Math.min(20.0, (-dmm - 3.0) * 5.0);
        }
      }

      const smoothPress = smoothVertexScalar(rawPress, rec.adjOffsets, rec.adjList, 2);
      rec.airGapMm = gapArr;
      rec.pressureKpa = smoothPress;
      rec.minAirGapMm = Number.isFinite(pMinGap) ? pMinGap : null;

      let pMaxPress = 0;
      for (let i = 0; i < nv; i++) {
        const dmm = gapArr[i];
        const pk = smoothPress[i];
        const fp = rec.fitPct[i];
        if (pk > pMaxPress) pMaxPress = pk;
        allPress.push(pk);
        if (pk >= 0.05) contactPress.push(pk);
        totalClothVerts++;
        if (fp >= fitCantWear) fitCantWearVerts++;
        else if (fp >= fitTight) fitTightVerts++;

        if (dmm < -0.5) {
          gapColors[i * 3] = 0.93; gapColors[i * 3 + 1] = 0.28; gapColors[i * 3 + 2] = 0.60;
        } else {
          const gc = sampleRamp(Math.max(0, dmm) / 50.0, AIRGAP_STOPS);
          gapColors[i * 3] = gc[0]; gapColors[i * 3 + 1] = gc[1]; gapColors[i * 3 + 2] = gc[2];
        }

        const pc = colorForPressureKpa(pk, pressureMax);
        pressColors[i * 3] = pc[0]; pressColors[i * 3 + 1] = pc[1]; pressColors[i * 3 + 2] = pc[2];

        const fc = colorForFitPct(fp, fitTight, fitCantWear);
        fitColors[i * 3] = fc[0]; fitColors[i * 3 + 1] = fc[1]; fitColors[i * 3 + 2] = fc[2];
      }
      rec.maxPressureKpa = pMaxPress;
      rec.airgapColors = expandWeldedToRender(gapColors, 3, rec.triPosMap);
      rec.pressureColors = expandWeldedToRender(pressColors, 3, rec.triPosMap);
      rec.fitColors = expandWeldedToRender(fitColors, 3, rec.triPosMap);
    }

    allMm.sort((a, b) => a - b);
    allPress.sort((a, b) => a - b);
    contactPress.sort((a, b) => a - b);
    const n = allMm.length || 1;
    const nc = contactPress.length;

    this.garmentDiag.airGapComputed = true;
    this.garmentDiag.airGapMinMm = allMm[0] || 0;
    this.garmentDiag.airGapMedianMm = allMm[Math.floor(n * 0.5)] || 0;
    this.garmentDiag.airGapP95Mm = allMm[Math.floor(n * 0.95)] || 0;
    this.garmentDiag.airGapTightPct = (tightCount / n) * 100;
    this.garmentDiag.airGapPenPct = (penCount / n) * 100;

    this.garmentDiag.pressureComputed = true;
    this.garmentDiag.pressureMedianKpa = nc ? contactPress[Math.floor(nc * 0.5)] : 0;
    this.garmentDiag.pressureP95Kpa = nc ? contactPress[Math.min(nc - 1, Math.floor(nc * 0.95))] : 0;
    this.garmentDiag.pressureMaxKpa = allPress[allPress.length - 1] || 0;
    this.garmentDiag.pressureContactPct = (nc / Math.max(1, totalClothVerts)) * 100;

    this.garmentDiag.fitTightPct = (fitTightVerts / Math.max(1, totalClothVerts)) * 100;
    this.garmentDiag.fitCantWearPct = (fitCantWearVerts / Math.max(1, totalClothVerts)) * 100;

    this._renderPhysicsSummary(this.currentMeta || {});
    if (this.selectedPieceIdx >= 0) this.selectPiece(this.selectedPieceIdx);
    this.hideToast();
    return true;
  }

  async setShadeMode(mode) {
    if (mode === 'airgap' || mode === 'pressure') {
      const ok = await this._ensureAvatarContactComputed();
      if (!ok) {
        if (this.els.selShade) this.els.selShade.value = this.shadeMode;
        return false;
      }
    } else if (mode === 'fit' && this.currentMeta?.hasAvatar && !this.garmentDiag.airGapComputed) {
      await this._ensureAvatarContactComputed();
    }
    this.shadeMode = mode;
    if (this.els.selShade) this.els.selShade.value = mode;
    this._syncMapBarUI();
    this._applyShadeMode();
    return true;
  }

  renderNow() {
    if (document.hidden) return;
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  getDiagnosticMetrics() {
    const d = this.garmentDiag || {};
    return {
      strainMaxPct: Number.isFinite(d.p95StrainRatioPct) ? Math.max(d.p95StrainRatioPct, d.maxStrainRatioPct || 100) : 100,
      strainP95Pct: d.p95StrainRatioPct ?? 100,
      stressMaxKpa: d.stressMaxKpa ?? 0,
      stressP95Kpa: d.stressP95Kpa ?? 0,
      pressureMaxKpa: d.pressureMaxKpa ?? 0,
      pressureP95Kpa: d.pressureP95Kpa ?? 0,
      wrinkleP95Deg: d.wrinkleP95Deg ?? d.meanCurvDeg ?? 0,
      fitTightPct: d.fitTightPct ?? 0,
      fitCantWearPct: d.fitCantWearPct ?? 0,
      airGapMinMm: d.airGapMinMm ?? 0,
    };
  }

  recomputeLiveDiagnostics(poseCtx) {
    if (!this.pieceRecords.length) return;
    if (!poseCtx) {
      // Rest pose: recompute exact rest diagnostics cleanly
      this.garmentDiag.airGapComputed = false;
      this.garmentDiag.pressureComputed = false;
    }

    const caps = poseCtx?.capsules || [];
    const queryPosedCapsulesDistance = this.els.queryPosedCapsulesDistance;
    const { fitTight, fitCantWear, pressureMax } = this.fitMapConfig;
    const allStrainRatio = [];
    const allStressKpa = [];
    const allPress = [];
    const allCurvDeg = [];
    const allGapMm = [];
    let fitTightVerts = 0, fitCantWearVerts = 0, totalClothVerts = 0;
    let tightCount = 0, penCount = 0, contactCount = 0;
    const tmpN = [0, 0, 1];

    for (const rec of this.pieceRecords) {
      const posArr = poseCtx ? rec.liveWeldedPos : rec.weldedWorld3d;
      if (!posArr || !rec.raw2dMmCopy || !rec.triPosCopy) continue;
      const diag = computeWeldedPieceDiagnostics(
        posArr,
        rec.raw2dMmCopy,
        rec.triPosCopy,
        rec.shrinkWeft,
        rec.shrinkWarp,
        rec.fab?.physics || {},
        this.fitMapConfig,
        rec.isTrim
      );
      rec.strainPct = diag.strainPct;
      rec.weftStrainPct = diag.weftStrainPct;
      rec.warpStrainPct = diag.warpStrainPct;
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
      const gapArr = new Float32Array(nv);
      let rawPress = new Float32Array(nv);

      if (rec.isTrim) {
        for (let i = 0; i < nv; i++) {
          for (let c = 0; c < 3; c++) {
            gapColors[i * 3 + c] = NEUTRAL_TRIM_RGB[c];
            pressColors[i * 3 + c] = NEUTRAL_TRIM_RGB[c];
            fitColors[i * 3 + c] = NEUTRAL_TRIM_RGB[c];
          }
        }
      } else {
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
          } else if (caps.length && queryPosedCapsulesDistance) {
            const b0 = rec.__pvsSkinIdx ? rec.__pvsSkinIdx[i * 4] : -1;
            dmm = queryPosedCapsulesDistance(caps, posArr[i * 3], posArr[i * 3 + 1], posArr[i * 3 + 2], tmpN, b0) * 1000.0;
            nx = tmpN[0]; ny = tmpN[1]; nz = tmpN[2];
          } else if (this.avatarBodySpatial) {
            const hit = new Float32Array(6);
            dmm = querySignedAvatarDistance(this.avatarBodySpatial, posArr[i * 3], posArr[i * 3 + 1], posArr[i * 3 + 2], hit) * 1000.0;
            nx = hit[3]; ny = hit[4]; nz = hit[5];
          }
          gapArr[i] = dmm;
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
            // Membrane curvature pressure contribution on tight bent joints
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
          totalClothVerts++;
          if (rec.fitPct[i] >= fitCantWear) fitCantWearVerts++;
          else if (rec.fitPct[i] >= fitTight) fitTightVerts++;
        }

        const smoothP = smoothVertexScalar(rawPress, rec.adjOffsets, rec.adjList, 2);
        rec.airGapMm = gapArr;
        rec.pressureKpa = smoothP;
        for (let i = 0; i < nv; i++) {
          const dmm = gapArr[i];
          const pk = smoothP[i];
          allPress.push(pk);
          if (pk >= 0.05) contactCount++;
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
    const p95S = Math.min(nS - 1, Math.floor(nS * 0.95));
    const p95C = Math.min(nC - 1, Math.floor(nC * 0.95));
    const p95P = Math.min(nP - 1, Math.floor(nP * 0.95));

    this.garmentDiag.p95StrainRatioPct = allStrainRatio[p95S] || 100;
    this.garmentDiag.maxStrainRatioPct = allStrainRatio[nS - 1] || 100;
    this.garmentDiag.stressP95Kpa = allStressKpa[p95S] || 0;
    this.garmentDiag.stressMaxKpa = allStressKpa[nS - 1] || 0;
    this.garmentDiag.wrinkleP95Deg = allCurvDeg[p95C] || 0;
    this.garmentDiag.meanCurvDeg = allCurvDeg.reduce((a, b) => a + b, 0) / nC;
    this.garmentDiag.fitTightPct = (fitTightVerts / Math.max(1, totalClothVerts)) * 100;
    this.garmentDiag.fitCantWearPct = (fitCantWearVerts / Math.max(1, totalClothVerts)) * 100;
    this.garmentDiag.airGapComputed = true;
    this.garmentDiag.airGapMinMm = allGapMm[0] || 0;
    this.garmentDiag.airGapMedianMm = allGapMm[Math.floor(nG * 0.5)] || 0;
    this.garmentDiag.airGapTightPct = (tightCount / nG) * 100;
    this.garmentDiag.airGapPenPct = (penCount / nG) * 100;
    this.garmentDiag.pressureComputed = true;
    this.garmentDiag.pressureP95Kpa = allPress[p95P] || 0;
    this.garmentDiag.pressureMaxKpa = allPress[nP - 1] || 0;
    this.garmentDiag.pressureContactPct = (contactCount / Math.max(1, totalClothVerts)) * 100;

    if (DIAG_MODES.has(this.shadeMode)) {
      this._applyShadeMode();
    }
  }

  getSceneContext() {
    return {
      renderer: this.renderer,
      scene: this.scene,
      camera: this.camera,
      controls: this.controls,
      garmentGroup: this.garmentGroup,
      avatarGroup: this.avatarGroup,
      buttonsGroup: this.buttonsGroup,
      pieceRecords: this.pieceRecords,
      seamClusters: this.seamClusters,
      garmentCenter: this.garmentCenter,
      garmentSize: this.garmentSize,
      getGarmentTitle: () => this.currentMeta?.garmentName || this.currentFileId || 'CLO3D_garment',
      getShadeMode: () => this.shadeMode,
      setShadeMode: (m) => this.setShadeMode(m),
      setShadeModeSync: (m) => {
        this.shadeMode = m;
        this._applyShadeMode(true);
      },
      setCameraPreset: (p) => this.setCamera(p),
      ensureAvatarLoaded: (show) => this.loadAvatarData(show),
      syncPieceGeometry: (rec) => this._syncPieceOutlineAndRender(rec),
      syncButtons: () => {},
      recomputeLiveDiagnostics: (poseCtx) => this.recomputeLiveDiagnostics(poseCtx),
      renderNow: () => this.renderNow(),
      renderDirect: () => {
        if (!document.hidden) this.renderer.render(this.scene, this.camera);
      },
      setRecordingMode: (active) => {
        this._recordingLock = Boolean(active);
        if (active && this._rafId !== null) {
          cancelAnimationFrame(this._rafId);
          this._rafId = null;
        } else if (!active) {
          this.resize();
          this.requestRender();
        }
      },
      restoreViewportSize: () => this.resize(),
      requestRender: () => this.requestRender(),
      getDiagnosticMetrics: () => this.getDiagnosticMetrics(),
      onPoseActiveChange: (active) => {
        if (active) {
          if (this.windPlayOn) this.toggleWindPlay();
          if (this.morphFactor < 0.99) this.setMorph(100);
          if (this.explodeFactor > 0.001) this.setExplode(0);
          if (this.autoSpin) this.toggleSpin();
        }
      },
      getFloorGrid: () => this.floorGrid,
    };
  }

  _syncMapBarUI() {
    document.querySelectorAll('[data-shade-mode]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.shadeMode === this.shadeMode);
    });
  }

  _applyShadeMode(silent = false) {
    const isDiag = DIAG_MODES.has(this.shadeMode);
    for (let i = 0; i < this.pieceRecords.length; i++) {
      const rec = this.pieceRecords[i];
      const geom = rec.mesh.geometry;
      let mat = rec.pbrMat;
      if (this.shadeMode === 'clay') mat = rec.clayMat;
      else if (this.shadeMode === 'pieces') mat = rec.pieceMat;
      else if (this.shadeMode === 'normals') mat = rec.normalMat;
      else if (isDiag) {
        mat = rec.diagMat;
        let src = rec.strainColors;
        if (this.shadeMode === 'fit') src = rec.fitColors;
        else if (this.shadeMode === 'stress') src = rec.stressColors;
        else if (this.shadeMode === 'strain') src = rec.strainColors;
        else if (this.shadeMode === 'pressure') src = rec.pressureColors || rec.stressColors;
        else if (this.shadeMode === 'wrinkle') src = rec.wrinkleColors;
        else if (this.shadeMode === 'airgap') src = rec.airgapColors || rec.strainColors;
        const colAttr = geom.getAttribute('color');
        if (!colAttr || colAttr.array.length !== src.length) {
          geom.setAttribute('color', new THREE.BufferAttribute(new Float32Array(src), 3));
        } else {
          colAttr.array.set(src);
          colAttr.needsUpdate = true;
        }
      }

      if (!isDiag && geom.getAttribute('color')) {
        geom.deleteAttribute('color');
      }

      rec.mesh.material = mat;
      const isSel = i === this.selectedPieceIdx;
      if (mat.emissive) {
        if (isSel) {
          mat.emissive.setHex(0x1a56db);
          mat.emissiveIntensity = 0.42;
        } else {
          mat.emissive.setHex(0x000000);
          mat.emissiveIntensity = 0;
        }
      }
      rec.wireMesh.visible = this.wireframeOn || (isSel && this.shadeMode === 'normals');
      rec.wireMesh.material.color.setHex(isSel ? 0x1a56db : 0x1e293b);
      rec.wireMesh.material.opacity = isSel ? 0.55 : 0.24;
      rec.outlineLine.visible = this.outlinesOn && !this.wireframeOn;
    }
    if (!silent) {
      this._syncMapBarUI();
      this._updateLegendUI();
      if (!isDiag && this.els.probeBadge) {
        this.els.probeBadge.classList.add('hidden');
      }
      this.requestRender();
    }
  }

  _updateLegendUI() {
    const { legendCard, legendTitle, legendBar, legendTicks, legendStats } = this.els;
    if (!legendCard) return;
    const cloGrad = 'linear-gradient(90deg, #519aff 0%, #27e3ff 14%, #27ffc6 29%, #39ff27 43%, #ffff00 57%, #ff9900 71%, #ff5d00 86%, #f60000 100%)';
    const srcTag = this.garmentDiag.physicsSource === 'zprj_native' ? '· ZPRJ 原生刚度' : '· 估算刚度';

    if (this.shadeMode === 'fit') {
      const { fitTight, fitCantWear } = this.fitMapConfig;
      legendCard.classList.remove('hidden');
      legendTitle.textContent = `试身图 Fit Map (${srcTag.slice(2)})`;
      legendBar.style.background = 'linear-gradient(90deg, #edf0f5 0%, #edf0f5 60%, #facc15 65%, #ff9900 83%, #f60000 86%, #f60000 100%)';
      legendTicks.innerHTML = `<span>舒适 &lt;${fitTight.toFixed(0)}%</span><span>偏紧 ${fitTight.toFixed(0)}%</span><span>过紧 ${fitCantWear.toFixed(0)}%+</span>`;
      legendStats.textContent = `偏紧 ${this.garmentDiag.fitTightPct.toFixed(1)}% · 过紧 ${this.garmentDiag.fitCantWearPct.toFixed(1)}% · 悬停布面查看点测`;
    } else if (this.shadeMode === 'pressure' && this.garmentDiag.pressureComputed) {
      const pMax = this.fitMapConfig.pressureMax;
      legendCard.classList.remove('hidden');
      legendTitle.textContent = `试身接触压力图 Pressure (CLO3D 0–${pMax.toFixed(1)} kPa)`;
      legendBar.style.background = 'linear-gradient(90deg, #e2e8f0 0%, #519aff 10%, #27e3ff 24%, #27ffc6 38%, #39ff27 52%, #ffff00 66%, #ff9900 80%, #f60000 100%)';
      legendTicks.innerHTML = `<span>0</span><span>${(pMax * 0.25).toFixed(2)}</span><span>${(pMax * 0.5).toFixed(1)}</span><span>${(pMax * 0.75).toFixed(2)}</span><span>${pMax.toFixed(1)}+ kPa</span>`;
      legendStats.textContent = `接触区 ${this.garmentDiag.pressureContactPct.toFixed(1)}% · P95 ${this.garmentDiag.pressureP95Kpa.toFixed(2)} · 峰值 ${this.garmentDiag.pressureMaxKpa.toFixed(2)} kPa · 毛细血管参考 4.30 kPa`;
    } else if (this.shadeMode === 'stress') {
      const sMax = this.fitMapConfig.stressMax;
      legendCard.classList.remove('hidden');
      legendTitle.textContent = `面料应力图 Stress (kPa ${srcTag})`;
      legendBar.style.background = cloGrad;
      legendTicks.innerHTML = `<span>0</span><span>${(sMax * 0.25).toFixed(0)}</span><span>${(sMax * 0.5).toFixed(0)}</span><span>${(sMax * 0.75).toFixed(0)}</span><span>${sMax.toFixed(0)}+ kPa</span>`;
      legendStats.textContent = `中位 ${this.garmentDiag.stressMedianKpa.toFixed(1)} · P95 ${this.garmentDiag.stressP95Kpa.toFixed(1)} · 峰值 ${this.garmentDiag.stressMaxKpa.toFixed(1)} kPa`;
    } else if (this.shadeMode === 'strain') {
      const { strainMin, strainMax } = this.fitMapConfig;
      const span = strainMax - strainMin;
      legendCard.classList.remove('hidden');
      legendTitle.textContent = `面料应变图 Strain (${strainMin.toFixed(0)}%–${strainMax.toFixed(0)}%)`;
      legendBar.style.background = cloGrad;
      legendTicks.innerHTML = `<span>${strainMin.toFixed(0)}%</span><span>${(strainMin + span * 0.25).toFixed(0)}%</span><span>${(strainMin + span * 0.5).toFixed(0)}%</span><span>${(strainMin + span * 0.75).toFixed(0)}%</span><span>${strainMax.toFixed(0)}%+</span>`;
      legendStats.textContent = `P95 ${this.garmentDiag.p95StrainRatioPct.toFixed(1)}% · 纬+${this.garmentDiag.weftP95Pct.toFixed(1)}% / 经+${this.garmentDiag.warpP95Pct.toFixed(1)}%`;
    } else if (this.shadeMode === 'wrinkle') {
      legendCard.classList.remove('hidden');
      legendTitle.textContent = '褶皱折角分布 Wrinkle';
      legendBar.style.background = 'linear-gradient(90deg, #cbd5e1 0%, #14ada6 20%, #f59e0b 52%, #f43f5e 100%)';
      legendTicks.innerHTML = '<span>0°</span><span>9°</span><span>23°</span><span>45°+</span>';
      legendStats.textContent = `平均折角 ${this.garmentDiag.meanCurvDeg.toFixed(1)}° · 深褶占比 ${this.garmentDiag.sharpFoldPct.toFixed(1)}%`;
    } else if (this.shadeMode === 'airgap' && this.garmentDiag.airGapComputed) {
      legendCard.classList.remove('hidden');
      legendTitle.textContent = '人台贴合松量 Air-Gap (mm)';
      legendBar.style.background = 'linear-gradient(90deg, #ec4899 0%, #ef4444 8%, #f59e0b 22%, #22c55e 46%, #38bdf8 76%, #6366f1 100%)';
      legendTicks.innerHTML = '<span>&lt;0</span><span>2mm</span><span>10mm</span><span>25mm</span><span>50+</span>';
      legendStats.textContent = `最小 ${this.garmentDiag.airGapMinMm.toFixed(1)}mm · 中位 ${this.garmentDiag.airGapMedianMm.toFixed(1)}mm · 贴身 ${this.garmentDiag.airGapTightPct.toFixed(1)}%`;
    } else {
      legendCard.classList.add('hidden');
    }
  }

  _probeHit(hit) {
    if (!hit || !hit.face) return null;
    const idx = hit.object?.userData?.pieceIdx;
    const rec = this.pieceRecords[idx];
    if (!rec || rec.isTrim) return null;
    const rawV = hit.face.a;
    const vi = rec.triPosMap ? rec.triPosMap[rawV] : rawV;
    if (vi == null || vi < 0 || vi >= rec.strainPct.length) return null;
    const fitVal = rec.fitPct[vi] || 0;
    const fitLabel =
      fitVal >= this.fitMapConfig.fitCantWear
        ? '过紧/不可穿'
        : fitVal >= this.fitMapConfig.fitTight
        ? '偏紧'
        : '舒适';
    return {
      pieceIdx: idx,
      pieceLabel: rec.labelZh,
      fitPct: fitVal,
      fitLabel,
      stressKpa: rec.stressKpa[vi] || 0,
      strainPct: rec.strainPct[vi] || 100,
      weftPct: rec.weftStrainPct[vi] || 0,
      warpPct: rec.warpStrainPct[vi] || 0,
      pressureKpa: rec.pressureKpa ? rec.pressureKpa[vi] : null,
      airGapMm: rec.airGapMm ? rec.airGapMm[vi] : null,
      foldDeg: ((rec.curvRad[vi] || 0) * 180) / Math.PI,
    };
  }

  _renderProbeBadge(probe) {
    const el = this.els.probeBadge;
    if (!el) return;
    if (!probe || !DIAG_MODES.has(this.shadeMode)) {
      el.classList.add('hidden');
      return;
    }
    const parts = [`<strong>${escapeHtml(probe.pieceLabel)}</strong>`];
    if (this.shadeMode === 'fit') {
      parts.push(`试身 ${probe.fitPct.toFixed(0)}% (${probe.fitLabel})`);
      parts.push(`应力 ${probe.stressKpa.toFixed(1)} kPa`);
      parts.push(`应变 ${probe.strainPct.toFixed(1)}%`);
    } else if (this.shadeMode === 'pressure') {
      parts.push(`接触压力 ${probe.pressureKpa != null ? probe.pressureKpa.toFixed(2) : '-'} kPa`);
      parts.push(`松量 ${probe.airGapMm != null ? probe.airGapMm.toFixed(1) : '-'} mm`);
      parts.push(`应力 ${probe.stressKpa.toFixed(1)} kPa`);
    } else if (this.shadeMode === 'stress') {
      parts.push(`应力 ${probe.stressKpa.toFixed(1)} kPa`);
      parts.push(`应变 ${probe.strainPct.toFixed(1)}% (纬${probe.weftPct >= 0 ? '+' : ''}${probe.weftPct.toFixed(1)}% / 经${probe.warpPct >= 0 ? '+' : ''}${probe.warpPct.toFixed(1)}%)`);
    } else if (this.shadeMode === 'strain') {
      parts.push(`应变 ${probe.strainPct.toFixed(1)}%`);
      parts.push(`纬 ${probe.weftPct >= 0 ? '+' : ''}${probe.weftPct.toFixed(1)}% · 经 ${probe.warpPct >= 0 ? '+' : ''}${probe.warpPct.toFixed(1)}%`);
      parts.push(`应力 ${probe.stressKpa.toFixed(1)} kPa`);
    } else if (this.shadeMode === 'airgap') {
      parts.push(`松量 ${probe.airGapMm != null ? probe.airGapMm.toFixed(1) : '-'} mm`);
      parts.push(`压力 ${probe.pressureKpa != null ? probe.pressureKpa.toFixed(2) : '-'} kPa`);
    } else if (this.shadeMode === 'wrinkle') {
      parts.push(`折角 ${probe.foldDeg.toFixed(1)}°`);
      parts.push(`应力 ${probe.stressKpa.toFixed(1)} kPa`);
    }
    el.innerHTML = parts.join('<span class="probe-sep">·</span>');
    el.classList.remove('hidden');
  }

  _syncPieceOutlineAndRender(rec) {
    const geom = rec.mesh.geometry;
    const posAttr = geom.getAttribute('position');
    const live = rec.liveWeldedPos;
    if (!rec.triPosMap) {
      posAttr.array.set(live);
      posAttr.needsUpdate = true;
      geom.computeVertexNormals();
    } else {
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

  updateMorphAndExplode() {
    const t = this.morphFactor;
    const inv = 1 - t;
    const exDist = this.explodeFactor * Math.max(0.28, this.garmentSize.length() * 0.42);
    for (const rec of this.pieceRecords) {
      const live = rec.liveWeldedPos;
      const a3 = rec.weldedWorld3d;
      const a2 = rec.weldedFlat2d;
      for (let i = 0; i < live.length; i++) {
        live[i] = a2[i] * inv + a3[i] * t;
      }
      this._syncPieceOutlineAndRender(rec);
      rec.mesh.geometry.computeBoundingBox();
      rec.mesh.geometry.computeBoundingSphere();
      rec.outlineLine.geometry.computeBoundingSphere();
      rec.mesh.position.copy(rec.explodeDir).multiplyScalar(exDist);
    }
    this.requestRender();
  }

  setMorph(pct) {
    const clamped = Math.max(0, Math.min(100, Number(pct)));
    this.morphFactor = clamped / 100;
    if (this.els.slMorph) this.els.slMorph.value = String(clamped);
    if (this.els.valMorph) this.els.valMorph.textContent = `${clamped}%`;
    if (this.els.btnUnfold) this.els.btnUnfold.classList.toggle('active', clamped < 50);
    this.updateMorphAndExplode();
  }

  toggleUnfold2D() {
    const targetPct = this.morphFactor > 0.5 ? 0 : 100;
    const startPct = Math.round(this.morphFactor * 100);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      this._morphTransition = null;
      this.setMorph(targetPct);
      if (targetPct === 0) this.setCamera('front');
      return;
    }
    this._morphTransition = { startPct, targetPct, startMs: performance.now() };
    this.requestRender();
  }

  setExplode(pct) {
    const clamped = Math.max(0, Math.min(100, Number(pct)));
    this.explodeFactor = clamped / 100;
    if (this.els.slExplode) this.els.slExplode.value = String(clamped);
    if (this.els.valExplode) this.els.valExplode.textContent = `${clamped}%`;
    this.updateMorphAndExplode();
  }

  _stepWindPlay(nowSec) {
    if (!this.windPlayOn || !this.pieceRecords.length) return;
    const dt = this.prevWindSec > 0 ? Math.min(0.033, Math.max(0.004, nowSec - this.prevWindSec)) : 0.016;
    this.prevWindSec = nowSec;

    const amp = this.windStrength * 0.042;
    const dampPow = Math.pow(0.88, dt / 0.016);
    const springK = 22.0;
    const t = this.morphFactor;
    const inv = 1 - t;

    for (let p = this.pokeImpulses.length - 1; p >= 0; p--) {
      this.pokeImpulses[p].life -= dt;
      if (this.pokeImpulses[p].life <= 0) this.pokeImpulses.splice(p, 1);
    }

    for (const rec of this.pieceRecords) {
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

        const wx = bx + ex.x;
        const wy = by + ex.y;
        const wz = bz + ex.z;
        for (let p = 0; p < this.pokeImpulses.length; p++) {
          const pk = this.pokeImpulses[p];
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

    if (this.explodeFactor < 0.001) {
      for (let c = 0; c < this.seamClusters.length; c++) {
        const members = this.seamClusters[c];
        let sx = 0, sy = 0, sz = 0;
        for (let k = 0; k < members.length; k++) {
          const m = members[k];
          const d = this.pieceRecords[m.p].dispBuf;
          sx += d[m.v * 3]; sy += d[m.v * 3 + 1]; sz += d[m.v * 3 + 2];
        }
        const invM = 1 / members.length;
        sx *= invM; sy *= invM; sz *= invM;
        for (let k = 0; k < members.length; k++) {
          const m = members[k];
          const d = this.pieceRecords[m.p].dispBuf;
          d[m.v * 3] = sx; d[m.v * 3 + 1] = sy; d[m.v * 3 + 2] = sz;
        }
      }
    }

    const tmpAvHit = new Float32Array(6);
    const clampAvatar = this.avatarGroup.visible && this.avatarBodySpatial && this.morphFactor > 0.99 && this.explodeFactor < 0.001;
    for (const rec of this.pieceRecords) {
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
          const sd = querySignedAvatarDistance(this.avatarBodySpatial, lx, ly, lz, tmpAvHit);
          if (sd < 0.002) {
            lx = tmpAvHit[0] + tmpAvHit[3] * 0.002;
            ly = tmpAvHit[1] + tmpAvHit[4] * 0.002;
            lz = tmpAvHit[2] + tmpAvHit[5] * 0.002;
          }
        }
        live[i3] = lx; live[i3 + 1] = ly; live[i3 + 2] = lz;
      }
      this._syncPieceOutlineAndRender(rec);
    }
  }

  _renderPhysicsSummary(meta) {
    const el = this.els.physicsSummary;
    if (!el) return;
    const fabs = Object.values(meta?.fabrics || {});
    const primaryFab = fabs.find((f) => f?.physics?.source === 'zprj_native') || fabs[0] || {};
    const ph = primaryFab.physics || {};
    const p0Sim = meta?.pieces?.[0]?.sim || {};
    const simInfo = meta?.simInfo || {};
    const d = this.garmentDiag;
    const srcLabel = d.physicsSource === 'zprj_native' ? 'ZPRJ 原生刚度' : '默认估算刚度';
    const pressText = d.pressureComputed
      ? `P95 ${d.pressureP95Kpa.toFixed(2)} · 峰值 ${d.pressureMaxKpa.toFixed(2)} kPa`
      : '切换「压力图」实时计算';
    const stiffText =
      ph.stretchWeft || ph.stretchWarp
        ? `纬 ${(Number(ph.stretchWeft || 0) * 0.001).toFixed(1)} / 经 ${(Number(ph.stretchWarp || 0) * 0.001).toFixed(1)} N/m`
        : '-';

    el.innerHTML = `
      <div class="kv"><span>仿真与物理来源</span><strong>${d.isSimulated ? '立体垂坠' : '平面'} · ${srcLabel}</strong></div>
      <div class="kv"><span>试身评估 (偏紧/过紧)</span><strong>${d.fitTightPct.toFixed(1)}% / ${d.fitCantWearPct.toFixed(1)}%</strong></div>
      <div class="kv"><span>面料应力 (P95 / 峰值)</span><strong>${d.stressP95Kpa.toFixed(1)} / ${d.stressMaxKpa.toFixed(1)} kPa</strong></div>
      <div class="kv"><span>面料应变 (P95 / 峰值)</span><strong>${d.p95StrainRatioPct.toFixed(1)}% / ${d.maxStrainRatioPct.toFixed(1)}%</strong></div>
      <div class="kv"><span>人台接触压力</span><strong>${pressText}</strong></div>
      <div class="kv"><span>经纬拉伸刚度</span><strong>${stiffText}</strong></div>
      <div class="kv"><span>缝合线 · 粒子间距</span><strong>${simInfo.seamPairs || 0} 处 · ${p0Sim.particleDistanceMm || '-'} mm</strong></div>
      <div class="kv"><span>面料预设 · 克重/厚度</span><strong>${escapeHtml(ph.preset || '-')} · ${ph.weightGsm ? `${ph.weightGsm.toFixed(0)} g/m²` : '-'} / ${ph.thicknessMm ? `${ph.thicknessMm.toFixed(2)} mm` : '-'}</strong></div>
    `;
  }

  _renderColorways(meta) {
    const sel = this.els.selColorway;
    const wrap = this.els.colorwayWrap;
    if (!sel) return;
    sel.innerHTML = '';
    const cws = meta?.colorways || [];
    if (cws.length <= 1) {
      if (wrap) wrap.classList.add('is-muted');
      const opt = document.createElement('option');
      opt.value = '0';
      opt.textContent = cws[0]?.name && cws[0].name !== 'Default' ? cws[0].name : '默认配色';
      sel.appendChild(opt);
      sel.disabled = true;
      return;
    }
    if (wrap) wrap.classList.remove('is-muted');
    sel.disabled = false;
    cws.forEach((cw, i) => {
      const opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = cw.name === 'Default' ? '默认配色' : cw.name;
      if (i === meta.activeColorway) opt.selected = true;
      sel.appendChild(opt);
    });
  }

  applyColorway(idx) {
    const cw = this.currentMeta?.colorways?.[idx];
    if (!cw) return;
    const uvMats = cw.pieceFabricMatrices || {};
    for (const rec of this.pieceRecords) {
      const override = cw.fabrics?.[rec.meta.fabricId];
      if (override) {
        this._disposeMat(rec.pbrMat);
        rec.pbrMat = this._makeFabricMaterial(this.currentFileId, override, false);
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
    this._applyShadeMode();
  }

  _renderPieceList() {
    if (this.els.pieceCount) this.els.pieceCount.textContent = String(this.pieceRecords.length);
    const listEl = this.els.pieceList;
    if (!listEl) return;
    listEl.innerHTML = '';
    for (const rec of this.pieceRecords) {
      const row = document.createElement('div');
      row.className = 'piece-row' + (rec.idx === this.selectedPieceIdx ? ' is-selected' : '') + (rec.mesh.visible ? '' : ' is-hidden');
      const hexStr = '#' + rec.swatchHex.toString(16).padStart(6, '0');
      row.innerHTML = `
        <span class="piece-dot" style="background:${hexStr}"></span>
        <span class="piece-name" title="${escapeHtml(rec.meta.name)}">${escapeHtml(rec.labelZh)}</span>
        <span class="piece-tris">${rec.meta.nf.toLocaleString()} 面</span>
        <button class="piece-eye" type="button" title="显示或隐藏">${rec.mesh.visible ? '显' : '隐'}</button>
      `;
      row.addEventListener('click', (e) => {
        if (e.target.classList.contains('piece-eye')) {
          rec.mesh.visible = !rec.mesh.visible;
          this._renderPieceList();
          this.requestRender();
          return;
        }
        this.selectPiece(rec.idx);
      });
      listEl.appendChild(row);
    }
  }

  selectPiece(idx) {
    this.selectedPieceIdx = idx;
    this._applyShadeMode();
    this._renderPieceList();
    if (!this.els.selectedPanel || !this.els.selectedInfo) return;
    if (idx < 0 || !this.pieceRecords[idx]) {
      this.els.selectedPanel.classList.add('hidden');
      return;
    }
    const rec = this.pieceRecords[idx];
    this.els.selectedPanel.classList.remove('hidden');
    const pressLine = rec.pressureKpa
      ? `<div class="kv"><span>接触压力 / 最小松量</span><strong>${rec.maxPressureKpa.toFixed(2)} kPa · ${rec.minAirGapMm != null ? `${rec.minAirGapMm.toFixed(1)} mm` : '-'}</strong></div>`
      : '';
    this.els.selectedInfo.innerHTML = `
      <div class="kv"><span>裁片名称</span><strong>${escapeHtml(rec.labelZh)}</strong></div>
      <div class="kv"><span>尺寸范围</span><strong>${rec.sizeCm.map((n) => n.toFixed(1)).join(' × ')} cm</strong></div>
      <div class="kv"><span>网格面数</span><strong>${rec.meta.nf.toLocaleString()} 面</strong></div>
      <div class="kv"><span>应力 (均值 / 峰值)</span><strong>${rec.meanStressKpa.toFixed(1)} / ${rec.maxStressKpa.toFixed(1)} kPa</strong></div>
      <div class="kv"><span>应变峰值 · 试身峰值</span><strong>${rec.maxStrainRatioPct.toFixed(1)}% · ${rec.maxFitPct.toFixed(0)}%</strong></div>
      ${pressLine}
    `;
  }

  getActiveBoundingBox() {
    const box = new THREE.Box3();
    this.garmentGroup.updateWorldMatrix(true, false);
    for (const rec of this.pieceRecords) {
      if (rec.mesh.visible) box.expandByObject(rec.mesh);
    }
    if (this.avatarGroup.visible) {
      this.avatarGroup.updateWorldMatrix(true, false);
      this.avatarGroup.traverseVisible((obj) => {
        if (obj.isMesh) box.expandByObject(obj);
      });
    }
    if (box.isEmpty()) box.setFromCenterAndSize(new THREE.Vector3(0, 1.0, 0), new THREE.Vector3(0.6, 0.7, 0.4));
    return box;
  }

  getAnchorCenter() {
    const box = this.getActiveBoundingBox();
    return box.getCenter(new THREE.Vector3());
  }

  getCameraSnapshot(anchorCenter = null) {
    const anchor = anchorCenter || this.getAnchorCenter();
    return {
      offset: this.camera.position.clone().sub(anchor),
      targetOffset: this.controls.target.clone().sub(anchor),
      up: this.camera.up.clone(),
      zoom: this.camera.zoom,
      rotY: this.garmentGroup.rotation.y,
      worldPos: this.camera.position.clone(),
      worldTarget: this.controls.target.clone(),
    };
  }

  applyCameraSnapshot(snap, anchorCenter = null, { aligned = true } = {}) {
    if (!snap) return;
    if (aligned) {
      const anchor = anchorCenter || this.getAnchorCenter();
      this.camera.position.copy(anchor).add(snap.offset);
      this.controls.target.copy(anchor).add(snap.targetOffset);
    } else {
      this.camera.position.copy(snap.worldPos);
      this.controls.target.copy(snap.worldTarget);
    }
    if (snap.up) this.camera.up.copy(snap.up);
    if (Number.isFinite(snap.zoom) && this.camera.zoom !== snap.zoom) {
      this.camera.zoom = snap.zoom;
      this.camera.updateProjectionMatrix();
    }
    if (Number.isFinite(snap.rotY)) {
      this.garmentGroup.rotation.y = snap.rotY;
      this.avatarGroup.rotation.y = snap.rotY;
    }
    const prevDamp = this.controls.enableDamping;
    if (this.controls._sphericalDelta) this.controls._sphericalDelta.set(0, 0, 0);
    if (this.controls._panOffset) this.controls._panOffset.set(0, 0, 0);
    if (typeof this.controls._scale === 'number') this.controls._scale = 1;
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = prevDamp;
    this.requestRender();
  }

  probeAtNdc(ndcX, ndcY, { renderBadge = true } = {}) {
    if (!DIAG_MODES.has(this.shadeMode) || !this.pieceRecords.length) {
      if (renderBadge) this._renderProbeBadge(null);
      return null;
    }
    const raycaster = this._sharedProbeRaycaster || (this._sharedProbeRaycaster = new THREE.Raycaster());
    const pt = this._sharedProbePtr || (this._sharedProbePtr = new THREE.Vector2());
    pt.set(ndcX, ndcY);
    raycaster.setFromCamera(pt, this.camera);
    const targets = this.pieceRecords.filter((r) => r.mesh.visible && !r.isTrim).map((r) => r.mesh);
    const hits = raycaster.intersectObjects(targets, false);
    const probe = hits.length ? this._probeHit(hits[0]) : null;
    if (renderBadge) this._renderProbeBadge(probe);
    return probe;
  }

  focusCameraOnBox(box, preset = 'front', aspect = this.camera.aspect) {
    const center = box.getCenter(new THREE.Vector3());
    const direction = new THREE.Vector3(0, 0.02, 1);
    if (preset === 'back') direction.set(0, 0.02, -1);
    else if (preset === 'left') direction.set(1, 0.02, 0);
    else if (preset === 'right') direction.set(-1, 0.02, 0);
    else if (preset === 'three-quarter' || preset === '3/4') direction.set(0.54, 0.06, 0.84);
    else if (preset === 'top') direction.set(0, 0.94, 0.34);
    else if (preset !== 'front') direction.set(0.35, 0.04, 0.94);
    direction.normalize();

    const right = new THREE.Vector3().crossVectors(this.camera.up, direction).normalize();
    const up = new THREE.Vector3().crossVectors(direction, right);
    const tanVertical = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) / this.camera.zoom;
    const tanHorizontal = tanVertical * Math.max(0.1, aspect);
    const corner = new THREE.Vector3();
    let dist = 0.35;
    for (const x of [box.min.x, box.max.x]) {
      for (const y of [box.min.y, box.max.y]) {
        for (const z of [box.min.z, box.max.z]) {
          corner.set(x, y, z).sub(center);
          const horizontal = Math.abs(corner.dot(right)) / tanHorizontal;
          const vertical = Math.abs(corner.dot(up)) / tanVertical;
          // Frame subject generously at ~75–85% stage height.
          dist = Math.max(dist, corner.dot(direction) + Math.max(horizontal, vertical) * 1.18);
        }
      }
    }
    const prevDamp = this.controls.enableDamping;
    if (this.controls._sphericalDelta) this.controls._sphericalDelta.set(0, 0, 0);
    if (this.controls._panOffset) this.controls._panOffset.set(0, 0, 0);
    if (typeof this.controls._scale === 'number') this.controls._scale = 1;
    this.controls.enableDamping = false;
    this.controls.target.copy(center);
    this.camera.position.copy(center).addScaledVector(direction, dist);
    this.controls.update();
    this.controls.enableDamping = prevDamp;
    this.requestRender();
  }

  setCamera(preset) {
    this.focusCameraOnBox(this.getActiveBoundingBox(), preset);
  }

  setLightingPreset(preset) {
    if (preset === 'contrast') {
      this.keyLight.intensity = 2.3;
      this.keyLight.color.setHex(0xffffff);
      this.keyLight.position.set(2.8, 3.2, 1.4);
      this.fillLight.intensity = 0.35;
      this.rimLight.intensity = 1.4;
      this.hemiLight.intensity = 0.45;
    } else if (preset === 'warm') {
      this.keyLight.intensity = 1.75;
      this.keyLight.color.setHex(0xfff0dd);
      this.keyLight.position.set(2.0, 3.4, 2.6);
      this.fillLight.intensity = 0.75;
      this.rimLight.intensity = 0.85;
      this.hemiLight.intensity = 0.8;
    } else {
      this.keyLight.intensity = 1.38;
      this.keyLight.color.setHex(0xfffaf2);
      this.keyLight.position.set(2.2, 3.6, 2.9);
      this.fillLight.intensity = 0.52;
      this.rimLight.intensity = 0.72;
      this.hemiLight.intensity = 0.36;
    }
    this.requestRender();
  }

  toggleWindPlay() {
    this.windPlayOn = !this.windPlayOn;
    if (this.els.btnWind) this.els.btnWind.classList.toggle('active', this.windPlayOn);
    this.prevWindSec = 0;
    for (const rec of this.pieceRecords) {
      rec.mesh.frustumCulled = !this.windPlayOn;
      rec.outlineLine.frustumCulled = !this.windPlayOn;
    }
    if (!this.windPlayOn) {
      for (const rec of this.pieceRecords) {
        rec.velBuf.fill(0);
        rec.dispBuf.fill(0);
      }
      this.updateMorphAndExplode();
      this.hideToast();
    } else {
      this.showToast('微风模式已开启，点击布料可拨动', 2200);
      this.requestRender();
    }
  }

  toggleSpin() {
    this.setSpin(!this.autoSpin);
  }

  setSpin(active, start = performance.now()) {
    if (this.autoSpin === active) return;
    this.autoSpin = active;
    this._spinStartAngle = this.garmentGroup.rotation.y;
    this._spinStartMs = start;
    if (this.els.btnSpin) this.els.btnSpin.classList.toggle('active', this.autoSpin);
    this.requestRender();
  }

  toggleWireframe() {
    this.wireframeOn = !this.wireframeOn;
    if (this.els.btnWire) this.els.btnWire.classList.toggle('active', this.wireframeOn);
    this._applyShadeMode();
  }

  toggleOutlines() {
    this.outlinesOn = !this.outlinesOn;
    if (this.els.btnOutline) this.els.btnOutline.classList.toggle('active', this.outlinesOn);
    this._applyShadeMode();
  }

  exportGLB() {
    if (!this.garmentGroup.children.length) return;
    this.showToast('正在导出 GLB 模型…');

    const isDiag = DIAG_MODES.has(this.shadeMode);
    const prevRotY = this.garmentGroup.rotation.y;
    const savedPieces = [];

    this.garmentGroup.rotation.y = 0;
    for (const rec of this.pieceRecords) {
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
        const lin = new Float32Array(prevCol.array.length);
        const tmpC = new THREE.Color();
        for (let i = 0; i < lin.length; i += 3) {
          tmpC.setRGB(prevCol.array[i], prevCol.array[i + 1], prevCol.array[i + 2], THREE.SRGBColorSpace);
          lin[i] = tmpC.r; lin[i + 1] = tmpC.g; lin[i + 2] = tmpC.b;
        }
        geom.setAttribute('color', new THREE.BufferAttribute(lin, 3));
      }
    }

    const restore = () => {
      this.garmentGroup.rotation.y = prevRotY;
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
      this.requestRender();
    };

    const exporter = new GLTFExporter();
    exporter.parse(
      this.garmentGroup,
      (glb) => {
        restore();
        const blob = new Blob([glb], { type: 'model/gltf-binary' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        const base = (this.currentMeta?.garmentName || 'garment').replace(/[^\w\u4e00-\u9fa5-]+/g, '_');
        a.download = `${base}.glb`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        this.showToast(`已导出 ${base}.glb (${(blob.size / 1024).toFixed(0)} KB)`, 2400);
      },
      (err) => {
        restore();
        this.showToast(`导出失败: ${err.message}`, 3000);
      },
      { binary: true }
    );
  }

  _bindInteractions() {
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downPos = { x: 0, y: 0 };

    this.canvas.addEventListener('pointerdown', (e) => {
      downPos = { x: e.clientX, y: e.clientY };
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!DIAG_MODES.has(this.shadeMode) || this._controlsDragging || !this.pieceRecords.length) return;
      const now = performance.now();
      if (now - this._lastProbeTs < 45) return;
      this._lastProbeTs = now;
      const rect = this.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, this.camera);
      const targets = this.pieceRecords.filter((r) => r.mesh.visible && !r.isTrim).map((r) => r.mesh);
      const hits = raycaster.intersectObjects(targets, false);
      const probe = hits.length ? this._probeHit(hits[0]) : null;
      this._renderProbeBadge(probe);
      if (typeof this.els.onHoverNdc === 'function') {
        this.els.onHoverNdc({
          ndcX: pointer.x,
          ndcY: pointer.y,
          normX: (e.clientX - rect.left) / rect.width,
          normY: (e.clientY - rect.top) / rect.height,
          probe,
        });
      }
    });

    this.canvas.addEventListener('pointerleave', () => {
      this._renderProbeBadge(null);
      if (typeof this.els.onHoverNdc === 'function') this.els.onHoverNdc(null);
    });

    this.canvas.addEventListener('pointerup', (e) => {
      if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 4) return;
      const rect = this.canvas.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, this.camera);
      const targets = this.pieceRecords.filter((r) => r.mesh.visible).map((r) => r.mesh);
      const hits = raycaster.intersectObjects(targets, false);
      if (hits.length) {
        const hit = hits[0];
        if (this.windPlayOn) {
          const dir = raycaster.ray.direction.clone().normalize();
          const gPt = this.garmentGroup.worldToLocal(hit.point.clone());
          const invQ = this.garmentGroup.quaternion.clone().invert();
          dir.applyQuaternion(invQ);
          this.pokeImpulses.push({ x: gPt.x, y: gPt.y, z: gPt.z, nx: dir.x, ny: dir.y, nz: dir.z, life: 0.75, maxLife: 0.75 });
        }
        if (DIAG_MODES.has(this.shadeMode)) {
          this._renderProbeBadge(this._probeHit(hit));
        }
        this.selectPiece(hit.object.userData.pieceIdx);
      } else {
        this._renderProbeBadge(null);
        this.selectPiece(-1);
      }
    });

    const isIsolated = Boolean(this.els.comparison || this.els.isolated);
    if (this.els.selShade) {
      this.els.selShade.addEventListener('change', (e) => this.setShadeMode(e.target.value));
    }
    if (!isIsolated) {
      document.querySelectorAll('[data-shade-mode]').forEach((btn) => {
        btn.addEventListener('click', () => this.setShadeMode(btn.dataset.shadeMode));
      });
    }
    if (this.els.btnAvatar) this.els.btnAvatar.addEventListener('click', () => this.toggleAvatar());
    if (this.els.btnWind) this.els.btnWind.addEventListener('click', () => this.toggleWindPlay());
    if (this.els.btnSpin) this.els.btnSpin.addEventListener('click', () => this.toggleSpin());
    if (this.els.btnUnfold) this.els.btnUnfold.addEventListener('click', () => this.toggleUnfold2D());
    if (this.els.btnWire) this.els.btnWire.addEventListener('click', () => this.toggleWireframe());
    if (this.els.btnOutline) this.els.btnOutline.addEventListener('click', () => this.toggleOutlines());

    if (!isIsolated) {
      document.querySelectorAll('[data-cam]').forEach((btn) => {
        btn.addEventListener('click', () => this.setCamera(btn.dataset.cam));
      });
    }

    if (this.els.slMorph) {
      this.els.slMorph.addEventListener('input', (e) => this.setMorph(e.target.value));
    }
    if (this.els.slExplode) {
      this.els.slExplode.addEventListener('input', (e) => this.setExplode(e.target.value));
    }
    if (this.els.slWind) {
      this.els.slWind.addEventListener('input', (e) => {
        this.windStrength = Number(e.target.value) / 100;
        if (this.els.valWind) this.els.valWind.textContent = `${e.target.value}%`;
        if (!this.windPlayOn && this.windStrength > 0) this.toggleWindPlay();
      });
    }
    if (this.els.selLight) {
      this.els.selLight.addEventListener('change', (e) => this.setLightingPreset(e.target.value));
    }
    if (this.els.selColorway) {
      this.els.selColorway.addEventListener('change', (e) => this.applyColorway(Number(e.target.value)));
    }
    if (this.els.btnExportGlb) {
      this.els.btnExportGlb.addEventListener('click', () => this.exportGLB());
    }
    if (this.els.btnSoloPiece) {
      this.els.btnSoloPiece.addEventListener('click', () => {
        if (this.selectedPieceIdx < 0) return;
        for (const r of this.pieceRecords) r.mesh.visible = r.idx === this.selectedPieceIdx;
        this._renderPieceList();
        this.requestRender();
      });
    }
    if (this.els.btnFocusPiece) {
      this.els.btnFocusPiece.addEventListener('click', () => {
        if (this.selectedPieceIdx < 0) return;
        const box = new THREE.Box3().setFromObject(this.pieceRecords[this.selectedPieceIdx].mesh);
        this.focusCameraOnBox(box, 'front');
      });
    }
    if (this.els.btnClearSel) {
      this.els.btnClearSel.addEventListener('click', () => this.selectPiece(-1));
    }
    if (this.els.btnShowAll) {
      this.els.btnShowAll.addEventListener('click', () => {
        for (const r of this.pieceRecords) r.mesh.visible = true;
        this._renderPieceList();
        this.requestRender();
      });
    }
  }
}
