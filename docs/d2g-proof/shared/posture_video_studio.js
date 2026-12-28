/**
 * Shared 10-Posture Anatomical Kinematics + Cloth Relaxation + Video Recording Studio
 * Works across:
 *   - CLO3D Lite Viewer (`tools/clo3d-dataset-viewer/`)
 *   - Style3D Lite Viewer (`tools/style3d-lite-viewer/`)
 *   - Unified Garment Lite Viewer (`tools/garment-lite-viewer/`)
 *   - Baked standalone offline HTML (graceful MediaRecorder fallback)
 *
 * Canonical 10 postures come directly from `ten_postures_pack.json`
 * (extracted from Style3D V4 Female_M40 + `design-cloth-motion-4x10` `.sanim` clips).
 */

import * as THREE from 'three';

const JOINT_COUNT = 17;
// Joint indices matching tools/shared/ten_postures_pack.json
const J_ROOT = 0;
const J_PELVIS = 1;
const J_SPINE = 2;
const J_SPINE2 = 3;
const J_CHEST = 4;
const J_NECK = 5;
const J_HEAD = 6;
const J_SHOULDER_L = 7;
const J_ELBOW_L = 8;
const J_SHOULDER_R = 9;
const J_ELBOW_R = 10;
const J_HIP_L = 11;
const J_KNEE_L = 12;
const J_ANKLE_L = 13;
const J_HIP_R = 14;
const J_KNEE_R = 15;
const J_ANKLE_R = 16;

const PARENT_IDX = [-1, 0, 0, 2, 3, 4, 5, 4, 7, 4, 9, 1, 11, 12, 1, 14, 15];

const SHORT_LABELS = {
  '01': '站立',
  '02': '直走',
  '03': 'T台',
  '04': '转身',
  '05': '前伸',
  '06': '侧举',
  '07': '举顶',
  '08': '坐起',
  '09': '抬腿',
  '10': '转体',
};

const BOARD_RAMPS = {
  stress: ['#519aff', '#27e3ff', '#27ffc6', '#39ff27', '#ffff00', '#ff9900', '#ff5d00', '#f60000'],
  strain: ['#519aff', '#27e3ff', '#27ffc6', '#39ff27', '#ffff00', '#ff9900', '#ff5d00', '#f60000'],
  pressure: ['#dfe3eb', '#519aff', '#27e3ff', '#39ff27', '#ffff00', '#ff7800', '#f60000'],
  wrinkle: ['#ccd6e6', '#14ada6', '#f59e0b', '#f03d5c'],
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0, edge1, x) {
  const denom = edge1 - edge0;
  if (Math.abs(denom) < 1e-6) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / denom, 0, 1);
  return t * t * (3 - 2 * t);
}

// C2-continuous Quintic smootherstep (zero velocity & zero acceleration at endpoints)
function smootherstep(edge0, edge1, x) {
  const denom = edge1 - edge0;
  if (Math.abs(denom) < 1e-6) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / denom, 0, 1);
  return t * t * t * (t * (6 * t - 15) + 10);
}

// Gentle C1 motion time-warp so posture starts/ends softly while preserving steady mid-motion pace
function smoothMotionEase(u) {
  const x = clamp(u, 0, 1);
  const s = x * x * (3 - 2 * x);
  return 0.80 * x + 0.20 * s;
}

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (
    (2 * p1) +
    (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
}

// Zero-phase smoothed keyframe cache (eliminates high-frequency mocap ankle jitter without reducing pose amplitude)
function getSmoothedPostureFrames(posture) {
  if (posture.__pvsSmoothFrames) return posture.__pvsSmoothFrames;
  const raw = posture.frames || [];
  const n = raw.length;
  if (n < 3) {
    posture.__pvsSmoothFrames = raw;
    return raw;
  }
  let cur = raw.map((f) => ({
    sf: f.sf,
    r: [f.r[0], f.r[1], f.r[2]],
    q: Array.from(f.q),
  }));
  const passes = (posture.id === '02' || posture.id === '03' || posture.id === '04') ? 2 : 1;
  for (let pass = 0; pass < passes; pass++) {
    const next = cur.map((f) => ({ sf: f.sf, r: [f.r[0], f.r[1], f.r[2]], q: f.q.slice() }));
    for (let i = 1; i < n - 1; i++) {
      const f0 = cur[i - 1], f1 = cur[i], f2 = cur[i + 1];
      for (let k = 0; k < 3; k++) {
        next[i].r[k] = 0.22 * f0.r[k] + 0.56 * f1.r[k] + 0.22 * f2.r[k];
      }
      for (let j = 0; j < JOINT_COUNT; j++) {
        const o = j * 4;
        const x1 = f1.q[o], y1 = f1.q[o + 1], z1 = f1.q[o + 2], w1 = f1.q[o + 3];
        const s0 = (f0.q[o] * x1 + f0.q[o + 1] * y1 + f0.q[o + 2] * z1 + f0.q[o + 3] * w1) < 0 ? -0.22 : 0.22;
        const s2 = (f2.q[o] * x1 + f2.q[o + 1] * y1 + f2.q[o + 2] * z1 + f2.q[o + 3] * w1) < 0 ? -0.22 : 0.22;
        const rx = s0 * f0.q[o] + 0.56 * x1 + s2 * f2.q[o];
        const ry = s0 * f0.q[o + 1] + 0.56 * y1 + s2 * f2.q[o + 1];
        const rz = s0 * f0.q[o + 2] + 0.56 * z1 + s2 * f2.q[o + 2];
        const rw = s0 * f0.q[o + 3] + 0.56 * w1 + s2 * f2.q[o + 3];
        const inv = 1 / (Math.hypot(rx, ry, rz, rw) || 1);
        next[i].q[o] = rx * inv;
        next[i].q[o + 1] = ry * inv;
        next[i].q[o + 2] = rz * inv;
        next[i].q[o + 3] = rw * inv;
      }
    }
    cur = next;
  }
  posture.__pvsSmoothFrames = cur;
  return cur;
}

function escHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtBytes(n) {
  if (!n || n <= 0) return '—';
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.round(n / 1024)} KB`;
}

// Fast pure quaternion math (x, y, z, w)
function quatMul(ax, ay, az, aw, bx, by, bz, bw, out, off = 0) {
  out[off] = aw * bx + ax * bw + ay * bz - az * by;
  out[off + 1] = aw * by - ax * bz + ay * bw + az * bx;
  out[off + 2] = aw * bz + ax * by - ay * bx + az * bw;
  out[off + 3] = aw * bw - ax * bx - ay * by - az * bz;
}

function quatSlerp(ax, ay, az, aw, bx, by, bz, bw, t, out, off = 0) {
  let dot = ax * bx + ay * by + az * bz + aw * bw;
  if (dot < 0) {
    bx = -bx; by = -by; bz = -bz; bw = -bw;
    dot = -dot;
  }
  let s0, s1;
  if (dot > 0.9995) {
    s0 = 1 - t;
    s1 = t;
  } else {
    const theta = Math.acos(clamp(dot, -1, 1));
    const sinT = Math.sin(theta);
    s0 = Math.sin((1 - t) * theta) / sinT;
    s1 = Math.sin(t * theta) / sinT;
  }
  let rx = s0 * ax + s1 * bx;
  let ry = s0 * ay + s1 * by;
  let rz = s0 * az + s1 * bz;
  let rw = s0 * aw + s1 * bw;
  const inv = 1 / (Math.hypot(rx, ry, rz, rw) || 1);
  out[off] = rx * inv;
  out[off + 1] = ry * inv;
  out[off + 2] = rz * inv;
  out[off + 3] = rw * inv;
}

function quatRotVec(qx, qy, qz, qw, vx, vy, vz, out, off = 0) {
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  out[off] = vx + qw * tx + (qy * tz - qz * ty);
  out[off + 1] = vy + qw * ty + (qz * tx - qx * tz);
  out[off + 2] = vz + qw * tz + (qx * ty - qy * tx);
}

function quatFromZ(rad) {
  const h = rad * 0.5;
  return [0, 0, Math.sin(h), Math.cos(h)];
}

function distToSegment(px, py, pz, ax, ay, az, bx, by, bz) {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const len2 = abx * abx + aby * aby + abz * abz;
  let t = 0;
  if (len2 > 1e-10) {
    t = clamp(((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / len2, 0, 1);
  }
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  const cz = az + abz * t;
  return {
    dist: Math.hypot(px - cx, py - cy, pz - cz),
    t,
    cx, cy, cz,
  };
}

/**
 * Calibrate a 17-joint anatomical bind skeleton directly from the loaded avatar
 * (or garment fallback) so both CLO3D Mia (~40° A-pose) and Style3D Female (~29° A-pose)
 * retarget to all 10 Style3D V4 motions accurately.
 */
class AutoHumanoidRig {
  constructor(pack) {
    this.pack = pack;
    this.H = 1.72;
    this.minY = 0;
    this.cx = 0;
    this.cz = 0;
    this.bindArmAngleL = pack.refArmAngleRad?.L ?? 0.13;
    this.bindArmAngleR = pack.refArmAngleRad?.R ?? 0.13;
    this.bindPos = new Float32Array(JOINT_COUNT * 3);
    this.posePos = new Float32Array(JOINT_COUNT * 3);
    this.poseQuat = new Float32Array(JOINT_COUNT * 4);
    this.dqReal = new Float32Array(JOINT_COUNT * 4);
    this.dqDual = new Float32Array(JOINT_COUNT * 4);
    this.capsules = []; // Posed collision capsules [{a:[x,y,z], b:[x,y,z], r, bone}]
    this.capsuleSpec = [];
    this.calibrated = false;
    // Cached primary avatar body mesh + bind-space spatial hash for exact skin-weight transfer & collision push-out
    this._avBodyMesh = null;
    this._avRestPos = null;
    this._avRestNorm = null;
    this._avSkinIdx = null;
    this._avSkinW = null;
    this._avArmW = null;
    this._avBindGrid = null;
  }

  calibrate(avatarMeshes, pieceRecords) {
    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    let bodyPos = null;

    if (avatarMeshes && avatarMeshes.length) {
      // Prefer largest body mesh (first child or largest vertex count)
      let bestCount = 0;
      for (const m of avatarMeshes) {
        const arr = m.userData.__pvsRestPos || m.geometry?.getAttribute('position')?.array;
        if (!arr) continue;
        if (arr.length > bestCount) {
          bestCount = arr.length;
          bodyPos = arr;
        }
        for (let i = 0; i < arr.length; i += 3) {
          const x = arr[i], y = arr[i + 1], z = arr[i + 2];
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
          if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
        }
      }
    }

    const hasAvatarGeom = Number.isFinite(minY) && (maxY - minY) > 0.8;
    let H, cx, cz;
    if (hasAvatarGeom) {
      H = maxY - minY;
      cx = 0.5 * (minX + maxX);
      // Estimate torso Z center from chest/waist slice
      let zSum = 0, zCnt = 0;
      const yLo = minY + 0.56 * H;
      const yHi = minY + 0.78 * H;
      const xLim = 0.12 * H;
      if (bodyPos) {
        for (let i = 0; i < bodyPos.length; i += 3) {
          const x = bodyPos[i], y = bodyPos[i + 1], z = bodyPos[i + 2];
          if (y >= yLo && y <= yHi && Math.abs(x - cx) <= xLim) {
            zSum += z;
            zCnt++;
          }
        }
      }
      cz = zCnt > 20 ? zSum / zCnt : 0.5 * (minZ + maxZ);
    } else {
      // Infer anatomical height & floor from garment bounds alone
      let gMinX = Infinity, gMaxX = -Infinity, gMinY = Infinity, gMaxY = -Infinity, gMinZ = Infinity, gMaxZ = -Infinity;
      for (const rec of (pieceRecords || [])) {
        const arr = rec.weldedWorld3d;
        if (!arr) continue;
        for (let i = 0; i < arr.length; i += 3) {
          const x = arr[i], y = arr[i + 1], z = arr[i + 2];
          if (x < gMinX) gMinX = x; if (x > gMaxX) gMaxX = x;
          if (y < gMinY) gMinY = y; if (y > gMaxY) gMaxY = y;
          if (z < gMinZ) gMinZ = z; if (z > gMaxZ) gMaxZ = z;
        }
      }
      // Typical top sits with collar around 0.85H
      H = Number.isFinite(gMaxY) && gMaxY > 1.0 ? gMaxY / 0.86 : 1.72;
      minY = 0;
      cx = Number.isFinite(gMinX) ? 0.5 * (gMinX + gMaxX) : 0;
      cz = Number.isFinite(gMinZ) ? 0.5 * (gMinZ + gMaxZ) : 0;
      bodyPos = null;
    }

    this.H = H;
    this.minY = minY;
    this.cx = cx;
    this.cz = cz;

    const joints = this.pack.joints;
    for (let j = 0; j < JOINT_COUNT; j++) {
      const rn = joints[j].restNorm;
      this.bindPos[j * 3] = cx + rn[0] * H;
      this.bindPos[j * 3 + 1] = minY + rn[1] * H;
      this.bindPos[j * 3 + 2] = cz + rn[2] * H;
    }

    // Refine shoulder joint Z directly from actual avatar outer shoulder slice (0.785H..0.815H)
    if (bodyPos) {
      const yShLo = minY + 0.785 * H;
      const yShHi = minY + 0.815 * H;
      const xShGate = 0.085 * H;
      let zSumL = 0, zCntL = 0, zSumR = 0, zCntR = 0;
      for (let i = 0; i < bodyPos.length; i += 3) {
        const x = bodyPos[i], y = bodyPos[i + 1], z = bodyPos[i + 2];
        if (y < yShLo || y > yShHi) continue;
        if (x - cx > xShGate) { zSumL += z; zCntL++; }
        else if (cx - x > xShGate) { zSumR += z; zCntR++; }
      }
      const maxDz = 0.025 * H;
      if (zCntL >= 16) {
        const baseZ = this.bindPos[J_SHOULDER_L * 3 + 2];
        this.bindPos[J_SHOULDER_L * 3 + 2] = clamp(zSumL / zCntL, baseZ - maxDz, baseZ + maxDz);
      }
      if (zCntR >= 16) {
        const baseZ = this.bindPos[J_SHOULDER_R * 3 + 2];
        this.bindPos[J_SHOULDER_R * 3 + 2] = clamp(zSumR / zCntR, baseZ - maxDz, baseZ + maxDz);
      }
    }

    // Auto-detect exact bind-pose arm abduction angle L/R from avatar body or garment sleeves
    const shLx = this.bindPos[J_SHOULDER_L * 3];
    const shLy = this.bindPos[J_SHOULDER_L * 3 + 1];
    const shRx = this.bindPos[J_SHOULDER_R * 3];
    const shRy = this.bindPos[J_SHOULDER_R * 3 + 1];

    const measureArmAngle = (posArrays, side) => {
      // Sample slices at 0.72H, 0.66H, 0.60H, 0.54H for arm centerline
      const fracs = [0.73, 0.67, 0.61, 0.55];
      const shX = side > 0 ? shLx : shRx;
      const shY = side > 0 ? shLy : shRy;
      let sumAng = 0, wSum = 0;
      let sumArmZ = 0, zArmCnt = 0;
      for (const f of fracs) {
        const yTarget = minY + f * H;
        const band = 0.022 * H;
        let xSum = 0, zSum = 0, cnt = 0;
        const xGate = 0.145 * H;
        for (const arr of posArrays) {
          for (let i = 0; i < arr.length; i += 3) {
            const x = arr[i], y = arr[i + 1], z = arr[i + 2];
            if (Math.abs(y - yTarget) > band) continue;
            const dxSide = (x - cx) * side;
            if (dxSide > xGate) {
              xSum += dxSide;
              zSum += z;
              cnt++;
            }
          }
        }
        if (cnt >= 12) {
          const avgAbsX = xSum / cnt;
          const dx = avgAbsX - Math.abs(shX - cx);
          const dy = shY - yTarget;
          if (dy > 0.05 && dx > 0) {
            const ang = Math.atan2(dx, dy);
            const wt = Math.min(1, cnt / 60);
            sumAng += ang * wt;
            wSum += wt;
            sumArmZ += zSum / cnt;
            zArmCnt++;
          }
        }
      }
      return {
        angle: wSum > 0.2 ? clamp(sumAng / wSum, 0.08, 1.38) : 0.56,
        armZ: zArmCnt > 0 ? sumArmZ / zArmCnt : null,
      };
    };

    const probeArrays = [];
    if (bodyPos) probeArrays.push(bodyPos);
    else {
      for (const rec of (pieceRecords || [])) {
        if (rec.weldedWorld3d) probeArrays.push(rec.weldedWorld3d);
      }
    }

    const resL = measureArmAngle(probeArrays, +1);
    const resR = measureArmAngle(probeArrays, -1);
    const symAvg = 0.5 * (resL.angle + resR.angle);
    this.bindArmAngleL = Math.abs(resL.angle - resR.angle) < 0.18 ? symAvg : resL.angle;
    this.bindArmAngleR = Math.abs(resL.angle - resR.angle) < 0.18 ? symAvg : resR.angle;

    // Update bind elbow positions to lie directly along the detected A-pose arm axis
    const refArmL = this.pack.refArmAngleRad?.L ?? 0.13;
    const refArmR = this.pack.refArmAngleRad?.R ?? 0.13;
    const deltaBindL = this.bindArmAngleL - refArmL;
    const deltaBindR = this.bindArmAngleR - refArmR;

    const qOutL = quatFromZ(+deltaBindL);
    const qOutR = quatFromZ(-deltaBindR);
    const tmp = [0, 0, 0];

    // Rotate rest elbow_L around shoulder_L by +deltaBindL
    const eL_off = [
      this.bindPos[J_ELBOW_L * 3] - this.bindPos[J_SHOULDER_L * 3],
      this.bindPos[J_ELBOW_L * 3 + 1] - this.bindPos[J_SHOULDER_L * 3 + 1],
      this.bindPos[J_ELBOW_L * 3 + 2] - this.bindPos[J_SHOULDER_L * 3 + 2],
    ];
    quatRotVec(qOutL[0], qOutL[1], qOutL[2], qOutL[3], eL_off[0], eL_off[1], eL_off[2], tmp, 0);
    this.bindPos[J_ELBOW_L * 3] = this.bindPos[J_SHOULDER_L * 3] + tmp[0];
    this.bindPos[J_ELBOW_L * 3 + 1] = this.bindPos[J_SHOULDER_L * 3 + 1] + tmp[1];
    this.bindPos[J_ELBOW_L * 3 + 2] = resL.armZ !== null ? resL.armZ : (this.bindPos[J_SHOULDER_L * 3 + 2] + tmp[2]);

    const eR_off = [
      this.bindPos[J_ELBOW_R * 3] - this.bindPos[J_SHOULDER_R * 3],
      this.bindPos[J_ELBOW_R * 3 + 1] - this.bindPos[J_SHOULDER_R * 3 + 1],
      this.bindPos[J_ELBOW_R * 3 + 2] - this.bindPos[J_SHOULDER_R * 3 + 2],
    ];
    quatRotVec(qOutR[0], qOutR[1], qOutR[2], qOutR[3], eR_off[0], eR_off[1], eR_off[2], tmp, 0);
    this.bindPos[J_ELBOW_R * 3] = this.bindPos[J_SHOULDER_R * 3] + tmp[0];
    this.bindPos[J_ELBOW_R * 3 + 1] = this.bindPos[J_SHOULDER_R * 3 + 1] + tmp[1];
    this.bindPos[J_ELBOW_R * 3 + 2] = resR.armZ !== null ? resR.armZ : (this.bindPos[J_SHOULDER_R * 3 + 2] + tmp[2]);

    // Store bind->ref alignment quaternions for arm retargeting
    this.qBindToRefL = quatFromZ(-deltaBindL);
    this.qBindToRefR = quatFromZ(+deltaBindR);

    // Precompute hand & toe virtual tip offsets (bind space) for capsule weights & collision
    this.wristLen = 0.165 * H;
    this.handTipOffsetL = [
      Math.sin(this.bindArmAngleL) * this.wristLen * 1.25,
      -Math.cos(this.bindArmAngleL) * this.wristLen * 1.25,
      0.015 * H,
    ];
    this.handTipOffsetR = [
      -Math.sin(this.bindArmAngleR) * this.wristLen * 1.25,
      -Math.cos(this.bindArmAngleR) * this.wristLen * 1.25,
      0.015 * H,
    ];

    // Define exact anatomical inner collision capsules (respecting real torso depth, deltoids & limb radii)
    this.capsuleSpec = [
      { a: J_PELVIS, b: J_SPINE, r: 0.056 * H, name: 'pelvis' },
      { a: J_SPINE, b: J_SPINE2, r: 0.050 * H, name: 'waist' },
      { a: J_SPINE2, b: J_CHEST, r: 0.058 * H, name: 'chest' },
      { a: J_CHEST, b: J_NECK, r: 0.044 * H, name: 'upper_chest' },
      { a: J_SHOULDER_L, b: J_SHOULDER_L, r: 0.036 * H, name: 'shoulder_L' },
      { a: J_SHOULDER_R, b: J_SHOULDER_R, r: 0.036 * H, name: 'shoulder_R' },
      { a: J_SHOULDER_L, b: J_ELBOW_L, r: 0.028 * H, name: 'arm_L' },
      { a: J_ELBOW_L, tip: this.handTipOffsetL, r: 0.020 * H, name: 'forearm_L' },
      { a: J_SHOULDER_R, b: J_ELBOW_R, r: 0.028 * H, name: 'arm_R' },
      { a: J_ELBOW_R, tip: this.handTipOffsetR, r: 0.020 * H, name: 'forearm_R' },
      { a: J_HIP_L, b: J_KNEE_L, r: 0.043 * H, name: 'thigh_L' },
      { a: J_KNEE_L, b: J_ANKLE_L, r: 0.027 * H, name: 'shin_L' },
      { a: J_HIP_R, b: J_KNEE_R, r: 0.043 * H, name: 'thigh_R' },
      { a: J_KNEE_R, b: J_ANKLE_R, r: 0.027 * H, name: 'shin_R' },
    ];

    this.calibrated = true;
    return {
      H,
      bindArmDegL: +(this.bindArmAngleL * 180 / Math.PI).toFixed(1),
      bindArmDegR: +(this.bindArmAngleR * 180 / Math.PI).toFixed(1),
    };
  }

  /**
   * Classify a garment pattern piece into anatomical region hint ('arm_l', 'arm_r', 'torso', 'auto')
   * using geometry + optional piece name, preventing sleeve-underside <-> ribcage weight bleeding.
   */
  _classifyPieceHint(rec) {
    const pos = rec.weldedWorld3d;
    const nv = pos ? pos.length / 3 : 0;
    if (!nv) return 'auto';
    const H = this.H;
    const cx = this.cx;
    const minY = this.minY;
    const shAbsX = Math.abs(this.bindPos[J_SHOULDER_L * 3] - cx);
    let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
    let sumX = 0, sumY = 0;
    for (let i = 0; i < nv; i++) {
      const x = pos[i * 3], y = pos[i * 3 + 1];
      if (x < xMin) xMin = x;
      if (x > xMax) xMax = x;
      if (y < yMin) yMin = y;
      if (y > yMax) yMax = y;
      sumX += x; sumY += y;
    }
    const meanX = sumX / nv;
    const meanY = sumY / nv;
    const name = String(rec.meta?.name || rec.labelZh || '').toLowerCase();
    // Match sleeve/cuff names BEFORE front/back so two-piece sleeves (Sleeve_Front_L, 左袖后片) stay 'arm_l'/'arm_r',
    // while excluding armhole gussets/facings (袖窿/armhole) so they blend smoothly as 'auto'.
    const looksArmholeGusset = /(armhole|gusset|袖窿|插角)/i.test(name);
    const looksSleeveByName = !looksArmholeGusset && (
      /(sleeve|cuff|bicep|forearm|袖片|袖口|袖克夫|左袖|右袖|袖)/i.test(name) || /\barm\b/i.test(name)
    );
    const looksStrictlyTorsoByName = /(bodice|chest|collar|neck|placket|yoke|pocket|waist|hem|lapel|领|门襟|口袋|腰|育克|下摆)/i.test(name);
    const looksTorsoByName = !looksSleeveByName && !looksArmholeGusset && (
      looksStrictlyTorsoByName || /(front|back|前片|后片)/i.test(name)
    );

    const entirelyLeft = xMin > cx + 0.025 * H;
    const entirelyRight = xMax < cx - 0.025 * H;
    const extendsPastShoulder = Math.max(Math.abs(xMin - cx), Math.abs(xMax - cx)) > shAbsX + 0.045 * H;
    const inUpperBody = meanY > minY + 0.44 * H && yMax > minY + 0.56 * H;

    if (looksArmholeGusset) return 'auto';
    if ((looksSleeveByName && !looksStrictlyTorsoByName) || (extendsPastShoulder && inUpperBody && !looksTorsoByName)) {
      if (entirelyLeft || meanX > cx + shAbsX * 0.65) return 'arm_l';
      if (entirelyRight || meanX < cx - shAbsX * 0.65) return 'arm_r';
    }
    if (looksTorsoByName || (!extendsPastShoulder && yMax > minY + 0.50 * H && xMin < cx + 0.06 * H && xMax > cx - 0.06 * H)) {
      return 'torso';
    }
    return 'auto';
  }

  /**
   * Compute top-4 anatomical skin weights for any mesh (avatar or garment piece).
   * Applies strict anatomical region gating (arms vs torso, left leg vs right leg)
   * so raising arms never pulls the waist and lowering arms never pinches the hips.
   */
  computeSkinWeights(posArr, adjOffsets = null, adjList = null, smoothPasses = 0, pieceHint = 'auto') {
    const nv = posArr.length / 3;
    const H = this.H;
    const bp = this.bindPos;
    const cx = this.cx;
    const minY = this.minY;

    // Build bone segments in bind space
    const segs = new Array(JOINT_COUNT);
    const getP = (j) => [bp[j * 3], bp[j * 3 + 1], bp[j * 3 + 2]];
    const pPelvis = getP(J_PELVIS);
    const pSpine = getP(J_SPINE);
    const pSpine2 = getP(J_SPINE2);
    const pChest = getP(J_CHEST);
    const pNeck = getP(J_NECK);
    const pHead = getP(J_HEAD);
    const pHeadTop = [pHead[0], minY + H, pHead[2]];
    const pShL = getP(J_SHOULDER_L);
    const pElL = getP(J_ELBOW_L);
    const pHdL = [pElL[0] + this.handTipOffsetL[0], pElL[1] + this.handTipOffsetL[1], pElL[2] + this.handTipOffsetL[2]];
    const pShR = getP(J_SHOULDER_R);
    const pElR = getP(J_ELBOW_R);
    const pHdR = [pElR[0] + this.handTipOffsetR[0], pElR[1] + this.handTipOffsetR[1], pElR[2] + this.handTipOffsetR[2]];
    const pHipL = getP(J_HIP_L);
    const pKneeL = getP(J_KNEE_L);
    const pAnkL = getP(J_ANKLE_L);
    const pToeL = [pAnkL[0] + 0.012 * H, minY, pAnkL[2] + 0.075 * H];
    const pHipR = getP(J_HIP_R);
    const pKneeR = getP(J_KNEE_R);
    const pAnkR = getP(J_ANKLE_R);
    const pToeR = [pAnkR[0] - 0.012 * H, minY, pAnkR[2] + 0.075 * H];

    segs[J_ROOT] = null;
    segs[J_PELVIS] = [[pPelvis[0], pPelvis[1] - 0.03 * H, pPelvis[2]], pSpine];
    segs[J_SPINE] = [pSpine, pSpine2];
    segs[J_SPINE2] = [pSpine2, pChest];
    segs[J_CHEST] = [pChest, [pNeck[0], pNeck[1] - 0.02 * H, pNeck[2]]];
    segs[J_NECK] = [[pNeck[0], pNeck[1] - 0.02 * H, pNeck[2]], pHead];
    segs[J_HEAD] = [pHead, pHeadTop];
    segs[J_SHOULDER_L] = [pShL, pElL];
    segs[J_ELBOW_L] = [pElL, pHdL];
    segs[J_SHOULDER_R] = [pShR, pElR];
    segs[J_ELBOW_R] = [pElR, pHdR];
    segs[J_HIP_L] = [pHipL, pKneeL];
    segs[J_KNEE_L] = [pKneeL, pAnkL];
    segs[J_ANKLE_L] = [pAnkL, pToeL];
    segs[J_HIP_R] = [pHipR, pKneeR];
    segs[J_KNEE_R] = [pKneeR, pAnkR];
    segs[J_ANKLE_R] = [pAnkR, pToeR];

    // Arm axis unit vectors for clean shoulder/armpit separation
    const uArmL = [pElL[0] - pShL[0], pElL[1] - pShL[1], pElL[2] - pShL[2]];
    const lenArmL = Math.hypot(...uArmL) || 1;
    uArmL[0] /= lenArmL; uArmL[1] /= lenArmL; uArmL[2] /= lenArmL;

    const uArmR = [pElR[0] - pShR[0], pElR[1] - pShR[1], pElR[2] - pShR[2]];
    const lenArmR = Math.hypot(...uArmR) || 1;
    uArmR[0] /= lenArmR; uArmR[1] /= lenArmR; uArmR[2] /= lenArmR;

    const fullW = smoothPasses > 0 ? new Float32Array(nv * JOINT_COUNT) : null;
    const outIdx = new Uint8Array(nv * 4);
    const outW = new Float32Array(nv * 4);
    const wBuf = new Float32Array(JOINT_COUNT);

    const sigmaTorso = 0.068 * H;
    const sigmaLimb = 0.048 * H;
    const hipY = pHipL[1];
    const crotchY = hipY - 0.035 * H;
    const shAbsX = Math.abs(pShL[0] - cx);
    const armpitY = pShL[1] - 0.095 * H;

    for (let i = 0; i < nv; i++) {
      const px = posArr[i * 3];
      const py = posArr[i * 3 + 1];
      const pz = posArr[i * 3 + 2];
      wBuf.fill(0);

      // Compute side-specific arm projection
      const dxL = px - pShL[0], dyL = py - pShL[1], dzL = pz - pShL[2];
      const projL = dxL * uArmL[0] + dyL * uArmL[1] + dzL * uArmL[2];
      const dArmL = Math.min(
        distToSegment(px, py, pz, pShL[0], pShL[1], pShL[2], pElL[0], pElL[1], pElL[2]).dist,
        distToSegment(px, py, pz, pElL[0], pElL[1], pElL[2], pHdL[0], pHdL[1], pHdL[2]).dist
      );

      const dxR = px - pShR[0], dyR = py - pShR[1], dzR = pz - pShR[2];
      const projR = dxR * uArmR[0] + dyR * uArmR[1] + dzR * uArmR[2];
      const dArmR = Math.min(
        distToSegment(px, py, pz, pShR[0], pShR[1], pShR[2], pElR[0], pElR[1], pElR[2]).dist,
        distToSegment(px, py, pz, pElR[0], pElR[1], pElR[2], pHdR[0], pHdR[1], pHdR[2]).dist
      );

      const absX = Math.abs(px - cx);
      // Determine arm membership probability smoothly across the armhole crease.
      // Compute the unified anatomical shoulder/deltoid field FIRST so avatar, shoulder yokes,
      // and sleeve caps share the exact same smooth chest<->shoulder blend (zero 0-vs-1 cliff!).
      const isLeftSide = px >= cx;
      let autoArmL = 0;
      let autoArmR = 0;
      if (py > minY + 0.36 * H && py < pNeck[1] + 0.05 * H) {
        const dTorsoSurf = Math.max(0.005, Math.hypot((px - cx) / 1.12, (pz - this.cz) / 0.85) - shAbsX * 0.76);
        // Broad C-infinity shoulder/deltoid transition above the armpit, tighter laterally below the axilla so side-ribs never flare outward
        const aboveAxilla = smoothstep(pShL[1] - 0.052 * H, pShL[1] - 0.010 * H, py);
        const latLo = shAbsX - (0.008 + 0.032 * aboveAxilla) * H;
        const latHi = shAbsX + (0.022 + 0.026 * aboveAxilla) * H;
        const lateralGate = smoothstep(latLo, latHi, absX);
        if (isLeftSide) {
          const alongGate = smoothstep(-0.052 * H, 0.042 * H, projL);
          const rayRatio = smoothstep(0.028 * H, -0.024 * H, dArmL - dTorsoSurf);
          autoArmL = lateralGate * alongGate * Math.max(rayRatio, smoothstep(0.115 * H, 0.045 * H, dArmL));
        } else {
          const alongGate = smoothstep(-0.052 * H, 0.042 * H, projR);
          const rayRatio = smoothstep(0.028 * H, -0.024 * H, dArmR - dTorsoSurf);
          autoArmR = lateralGate * alongGate * Math.max(rayRatio, smoothstep(0.115 * H, 0.045 * H, dArmR));
        }
      }

      let armMaskL = 0;
      let armMaskR = 0;
      if (pieceHint === 'arm_l') {
        // Dedicated left sleeve: match avatar deltoid smoothly above shoulder, ramp slightly sooner below shoulder so underarm sleeve lifts cleanly with bicep
        const belowSh = smoothstep(pShL[1] - 0.015 * H, pShL[1] - 0.055 * H, py);
        const downArm = smoothstep((0.055 - 0.015 * belowSh) * H, (0.115 - 0.022 * belowSh) * H, projL);
        armMaskL = autoArmL * (1.0 - downArm) + downArm;
        armMaskR = 0;
      } else if (pieceHint === 'arm_r') {
        const belowSh = smoothstep(pShR[1] - 0.015 * H, pShR[1] - 0.055 * H, py);
        const downArm = smoothstep((0.055 - 0.015 * belowSh) * H, (0.115 - 0.022 * belowSh) * H, projR);
        armMaskR = autoArmR * (1.0 - downArm) + downArm;
        armMaskL = 0;
      } else if (pieceHint === 'torso') {
        // Dedicated torso piece: keep side-chest & waist strictly torso below the armpit crease,
        // while allowing upper shoulder yokes / outer deltoid caps to follow the avatar deltoid smoothly
        const shoulderCapGate = smoothstep(pShL[1] - 0.046 * H, pShL[1] - 0.006 * H, py);
        armMaskL = shoulderCapGate * autoArmL;
        armMaskR = shoulderCapGate * autoArmR;
      } else {
        armMaskL = autoArmL;
        armMaskR = autoArmR;
      }

      const armMask = Math.max(armMaskL, armMaskR);
      const torsoLegMask = 1.0 - smoothstep(0.18, 0.90, armMask);

      // Leg vs Pelvis gating
      const legGateL = py < hipY + 0.04 * H ? smoothstep(-0.015 * H, 0.020 * H, px - cx) : 0;
      const legGateR = py < hipY + 0.04 * H ? smoothstep(-0.015 * H, 0.020 * H, cx - px) : 0;
      const torsoAboveCrotch = smoothstep(crotchY - 0.04 * H, crotchY + 0.04 * H, py);

      for (let b = 1; b < JOINT_COUNT; b++) {
        const seg = segs[b];
        if (!seg) continue;
        let gate = 1.0;
        let sigma = sigmaTorso;
        if (b === J_SHOULDER_L || b === J_ELBOW_L) {
          gate = armMaskL;
          sigma = sigmaLimb;
        } else if (b === J_SHOULDER_R || b === J_ELBOW_R) {
          gate = armMaskR;
          sigma = sigmaLimb;
        } else if (b === J_HIP_L || b === J_KNEE_L || b === J_ANKLE_L) {
          gate = legGateL * torsoLegMask;
          sigma = sigmaLimb;
        } else if (b === J_HIP_R || b === J_KNEE_R || b === J_ANKLE_R) {
          gate = legGateR * torsoLegMask;
          sigma = sigmaLimb;
        } else if (b === J_NECK || b === J_HEAD) {
          gate = smoothstep(pChest[1] + 0.02 * H, pNeck[1] - 0.01 * H, py) * torsoLegMask;
          sigma = 0.052 * H;
        } else {
          // Pelvis / Spine / Spine2 / Chest
          gate = torsoLegMask * torsoAboveCrotch;
          sigma = sigmaTorso;
        }
        if (gate <= 1e-4) continue;
        const { dist } = distToSegment(px, py, pz, seg[0][0], seg[0][1], seg[0][2], seg[1][0], seg[1][1], seg[1][2]);
        const val = gate * Math.exp(-(dist * dist) / (2 * sigma * sigma));
        wBuf[b] = val;
      }

      // Normalize wBuf (fallback to nearest torso/leg bone if zero)
      let sum = 0;
      for (let b = 1; b < JOINT_COUNT; b++) sum += wBuf[b];
      if (sum < 1e-8) {
        if (py < crotchY) wBuf[px >= cx ? J_HIP_L : J_HIP_R] = 1;
        else if (py < pSpine2[1]) wBuf[J_SPINE] = 1;
        else if (py < pNeck[1]) wBuf[J_CHEST] = 1;
        else wBuf[J_HEAD] = 1;
        sum = 1;
      }
      const invSum = 1 / sum;
      if (fullW) {
        const base = i * JOINT_COUNT;
        for (let b = 0; b < JOINT_COUNT; b++) fullW[base + b] = wBuf[b] * invSum;
      } else {
        this._packTop4(wBuf, invSum, outIdx, outW, i);
      }
    }

    if (fullW) {
      if (adjOffsets && adjList) {
        let src = fullW;
        let dst = new Float32Array(nv * JOINT_COUNT);
        for (let p = 0; p < smoothPasses; p++) {
          for (let i = 0; i < nv; i++) {
            const s0 = adjOffsets[i], s1 = adjOffsets[i + 1];
            const base = i * JOINT_COUNT;
            if (s1 <= s0) {
              for (let b = 0; b < JOINT_COUNT; b++) dst[base + b] = src[base + b];
              continue;
            }
            const invDeg = 1 / (s1 - s0);
            for (let b = 0; b < JOINT_COUNT; b++) {
              let acc = 0;
              for (let k = s0; k < s1; k++) acc += src[adjList[k] * JOINT_COUNT + b];
              dst[base + b] = 0.56 * src[base + b] + 0.44 * acc * invDeg;
            }
          }
          const tmp = src;
          src = dst;
          dst = tmp;
        }
        return { fullW: src, outIdx, outW };
      }
      return { fullW, outIdx, outW };
    }
    return { fullW: null, outIdx, outW };
  }

  _packTop4(wSrc, scale, outIdx, outW, vertIndex, srcOff = 0) {
    let i0 = 1, i1 = 0, i2 = 0, i3 = 0;
    let w0 = -1, w1 = -1, w2 = -1, w3 = -1;
    for (let b = 1; b < JOINT_COUNT; b++) {
      const w = wSrc[srcOff + b] * scale;
      if (w > w0) {
        w3 = w2; i3 = i2; w2 = w1; i2 = i1; w1 = w0; i1 = i0; w0 = w; i0 = b;
      } else if (w > w1) {
        w3 = w2; i3 = i2; w2 = w1; i2 = i1; w1 = w; i1 = b;
      } else if (w > w2) {
        w3 = w2; i3 = i2; w2 = w; i2 = b;
      } else if (w > w3) {
        w3 = w; i3 = b;
      }
    }
    if (w0 < 0) { w0 = 1; i0 = J_CHEST; }
    w1 = Math.max(0, w1); w2 = Math.max(0, w2); w3 = Math.max(0, w3);
    const s = w0 + w1 + w2 + w3 || 1;
    const o = vertIndex * 4;
    outIdx[o] = i0; outIdx[o + 1] = i1; outIdx[o + 2] = i2; outIdx[o + 3] = i3;
    outW[o] = w0 / s; outW[o + 1] = w1 / s; outW[o + 2] = w2 / s; outW[o + 3] = w3 / s;
  }

  /**
   * Bind all garment pieces with avatar-matched surface weight transfer + seam-cluster averaging
   * so shoulders, armholes, and stitched seams stay smooth, volume-preserving, and penetration-free
   * under extreme postures (05 ReachForward, 06 SideRaise, 07 Overhead, 08 SitStand, 10 Twist).
   */
  bindGarmentPieces(pieceRecords, seamClusters) {
    const rawList = [];
    for (const rec of pieceRecords) {
      const hint = this._classifyPieceHint(rec);
      rec.__pvsPieceHint = hint;
      const skin = this.computeSkinWeights(rec.weldedWorld3d, rec.adjOffsets, rec.adjList, 4, hint);
      rawList.push(skin);
    }

    // Average weights across welded seam clusters (3 passes) then smooth inside each piece
    // using the C-infinity analytical field (no Voronoi armpit discontinuity!)
    const smoothPieceWeights = (passes, selfW) => {
      const nbrW = 1 - selfW;
      for (let p = 0; p < pieceRecords.length; p++) {
        const rec = pieceRecords[p];
        const fw = rawList[p]?.fullW;
        if (!fw || !rec.adjOffsets || !rec.adjList) continue;
        const nv = rec.weldedWorld3d.length / 3;
        const dst = new Float32Array(fw.length);
        for (let pass = 0; pass < passes; pass++) {
          for (let i = 0; i < nv; i++) {
            const s0 = rec.adjOffsets[i], s1 = rec.adjOffsets[i + 1];
            const base = i * JOINT_COUNT;
            if (s1 <= s0 || (rec.isBoundary && rec.isBoundary[i])) {
              for (let b = 0; b < JOINT_COUNT; b++) dst[base + b] = fw[base + b];
              continue;
            }
            const invDeg = 1 / (s1 - s0);
            for (let b = 0; b < JOINT_COUNT; b++) {
              let accV = 0;
              for (let k = s0; k < s1; k++) accV += fw[rec.adjList[k] * JOINT_COUNT + b];
              dst[base + b] = selfW * fw[base + b] + nbrW * accV * invDeg;
            }
          }
          fw.set(dst);
        }
      }
    };

    if (seamClusters && seamClusters.length) {
      const acc = new Float32Array(JOINT_COUNT);
      for (let pass = 0; pass < 3; pass++) {
        for (let c = 0; c < seamClusters.length; c++) {
          const members = seamClusters[c];
          if (!members || members.length < 2) continue;
          acc.fill(0);
          let cnt = 0;
          for (let k = 0; k < members.length; k++) {
            const m = members[k];
            const fw = rawList[m.p]?.fullW;
            if (!fw) continue;
            const base = m.v * JOINT_COUNT;
            for (let b = 0; b < JOINT_COUNT; b++) acc[b] += fw[base + b];
            cnt++;
          }
          if (cnt < 2) continue;
          const inv = 1 / cnt;
          for (let k = 0; k < members.length; k++) {
            const m = members[k];
            const fw = rawList[m.p]?.fullW;
            if (!fw) continue;
            const base = m.v * JOINT_COUNT;
            for (let b = 0; b < JOINT_COUNT; b++) fw[base + b] = acc[b] * inv;
          }
        }
      }
      smoothPieceWeights(4, 0.58);
    }

    // Bind rest-pose avatar surface collision anchors AFTER final garment weights are known so
    // each garment vertex only pairs with an avatar vertex sharing compatible arm/torso membership
    this._bindAvatarSurfaceAnchors(pieceRecords, rawList);

    for (let p = 0; p < pieceRecords.length; p++) {
      const rec = pieceRecords[p];
      const nv = rec.weldedWorld3d.length / 3;
      const { fullW, outIdx, outW } = rawList[p];
      if (fullW) {
        for (let i = 0; i < nv; i++) {
          this._packTop4(fullW, 1.0, outIdx, outW, i, i * JOINT_COUNT);
        }
      }
      rec.__pvsSkinIdx = outIdx;
      rec.__pvsSkinW = outW;
      // Precompute 1-ring rest edge list for cloth relaxation
      if (rec.adjOffsets && rec.adjList && !rec.__pvsEdges) {
        const edges = [];
        const restLengths = [];
        const w3 = rec.weldedWorld3d;
        for (let i = 0; i < nv; i++) {
          const s0 = rec.adjOffsets[i], s1 = rec.adjOffsets[i + 1];
          for (let k = s0; k < s1; k++) {
            const j = rec.adjList[k];
            if (j <= i) continue;
            edges.push(i, j);
            restLengths.push(Math.hypot(
              w3[j * 3] - w3[i * 3],
              w3[j * 3 + 1] - w3[i * 3 + 1],
              w3[j * 3 + 2] - w3[i * 3 + 2]
            ));
          }
        }
        rec.__pvsEdges = new Uint32Array(edges);
        rec.__pvsEdgeRest = new Float32Array(restLengths);
      }
    }

    // Calibrate collision capsule radii against rest avatar/garment envelope
    this._calibrateCapsulesToGarment(pieceRecords);
  }

  /**
   * Cache one rest-bound, weight-compatible avatar surface anchor per close garment vertex
   * for O(N) (<0.4 ms) real-time posed-avatar surface clearance push-out (zero Voronoi crease jumps).
   */
  _bindAvatarSurfaceAnchors(pieceRecords, rawList) {
    const grid = this._avBindGrid;
    const avPos = this._avRestPos;
    const avNorm = this._avRestNorm;
    const avArmW = this._avArmW;
    if (!grid || !avPos || !avArmW) return;

    const H = this.H;
    const invCell = grid.inv;
    const buckets = grid.map;
    const maxSearchR = 0.036 * H;
    const maxSearchR2 = maxSearchR * maxSearchR;

    for (let p = 0; p < pieceRecords.length; p++) {
      const rec = pieceRecords[p];
      const w3 = rec.weldedWorld3d;
      if (!w3) continue;
      const nv = w3.length / 3;
      const fw = rawList[p]?.fullW || null;

      const anchors = new Int32Array(nv * 3);
      anchors.fill(-1);
      const restGap = new Float32Array(nv);
      restGap.fill(0.012);
      rec.__pvsAvAnchors = anchors;
      rec.__pvsAvRestGap = restGap;
      rec.__pvsLiveAvGapM = new Float32Array(nv);
      rec.__pvsLiveAvGapM.fill(Number.NaN);
      rec.__pvsLiveAvNorm = new Float32Array(nv * 3);

      for (let i = 0; i < nv; i++) {
        const px = w3[i * 3], py = w3[i * 3 + 1], pz = w3[i * 3 + 2];
        let gArmL = 0, gArmR = 0;
        if (fw) {
          const base = i * JOINT_COUNT;
          gArmL = fw[base + J_SHOULDER_L] + fw[base + J_ELBOW_L];
          gArmR = fw[base + J_SHOULDER_R] + fw[base + J_ELBOW_R];
        }

        const gx = Math.floor(px * invCell);
        const gy = Math.floor(py * invCell);
        const gz = Math.floor(pz * invCell);

        let bestD2 = maxSearchR2;
        let bestA = -1;

        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            for (let dz = -1; dz <= 1; dz++) {
              const bucket = buckets.get(`${gx + dx},${gy + dy},${gz + dz}`);
              if (!bucket) continue;
              for (let m = 0; m < bucket.length; m++) {
                const a = bucket[m];
                // Enforce matching arm-vs-torso membership so garment vertex & avatar anchor always stay on the same side of the armpit
                if (fw) {
                  if (Math.abs(gArmL - avArmW[a * 2]) > 0.36) continue;
                  if (Math.abs(gArmR - avArmW[a * 2 + 1]) > 0.36) continue;
                }
                const ddx = px - avPos[a * 3];
                const ddy = py - avPos[a * 3 + 1];
                const ddz = pz - avPos[a * 3 + 2];
                const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
                if (d2 < bestD2) {
                  bestD2 = d2;
                  bestA = a;
                }
              }
            }
          }
        }

        if (bestA < 0) continue;
        const rg = avNorm
          ? ((px - avPos[bestA * 3]) * avNorm[bestA * 3] +
             (py - avPos[bestA * 3 + 1]) * avNorm[bestA * 3 + 1] +
             (pz - avPos[bestA * 3 + 2]) * avNorm[bestA * 3 + 2])
          : Math.sqrt(bestD2);
        if (rg > -0.005) {
          anchors[i * 3] = bestA;
          restGap[i] = rg;
        }
      }
    }
  }

  _calibrateCapsulesToGarment(pieceRecords) {
    if (!this.capsuleSpec || !this.capsuleSpec.length) return;
    const bp = this.bindPos;
    const H = this.H;
    for (const cs of this.capsuleSpec) {
      const ax = bp[cs.a * 3], ay = bp[cs.a * 3 + 1], az = bp[cs.a * 3 + 2];
      let bx, by, bz;
      if (cs.b !== undefined) {
        bx = bp[cs.b * 3]; by = bp[cs.b * 3 + 1]; bz = bp[cs.b * 3 + 2];
      } else {
        bx = ax + cs.tip[0]; by = ay + cs.tip[1]; bz = az + cs.tip[2];
      }
      const abx = bx - ax, aby = by - ay, abz = bz - az;
      const abLen2 = abx * abx + aby * aby + abz * abz;
      const isSphere = abLen2 < 1e-8;
      const nearDists = [];
      const searchR = cs.r * 1.45;
      for (const rec of pieceRecords) {
        if (rec.isTrim) continue;
        const w3 = rec.weldedWorld3d;
        if (!w3) continue;
        const nv = w3.length / 3;
        const step = nv > 2000 ? 3 : 1;
        for (let i = 0; i < nv; i += step) {
          const px = w3[i * 3], py = w3[i * 3 + 1], pz = w3[i * 3 + 2];
          let d;
          if (isSphere) {
            d = Math.hypot(px - ax, py - ay, pz - az);
          } else {
            const t = ((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / abLen2;
            if (t < 0.05 || t > 0.95) continue;
            const cx = ax + abx * t, cy = ay + aby * t, cz = az + abz * t;
            d = Math.hypot(px - cx, py - cy, pz - cz);
          }
          if (d < searchR) nearDists.push(d);
        }
      }
      if (nearDists.length >= 12) {
        nearDists.sort((a, b) => a - b);
        const d01 = nearDists[Math.floor(nearDists.length * 0.01)];
        const shrink = (cs.name === 'shoulder_L' || cs.name === 'shoulder_R') ? 0.002 : 0.004;
        cs.r = Math.min(cs.r, Math.max(0.012 * H, d01 - shrink));
      }
    }
  }

  bindAvatarMeshes(avatarMeshes) {
    let bestBody = null;
    let bestCount = 0;
    for (const mesh of avatarMeshes) {
      const posAttr = mesh.geometry?.getAttribute('position');
      const normAttr = mesh.geometry?.getAttribute('normal');
      if (!posAttr) continue;
      if (!mesh.userData.__pvsRestPos) {
        mesh.userData.__pvsRestPos = new Float32Array(posAttr.array);
      }
      if (normAttr && !mesh.userData.__pvsRestNorm) {
        mesh.userData.__pvsRestNorm = new Float32Array(normAttr.array);
      }
      const skin = this.computeSkinWeights(mesh.userData.__pvsRestPos, null, null, 0);
      mesh.userData.__pvsSkinIdx = skin.outIdx;
      mesh.userData.__pvsSkinW = skin.outW;
      mesh.frustumCulled = false;
      if (mesh.userData.__pvsRestPos.length > bestCount) {
        bestCount = mesh.userData.__pvsRestPos.length;
        bestBody = mesh;
      }
    }

    // Build spatially-thinned bind-space hash grid on primary avatar body mesh for fast weight transfer & push-out
    this._avBodyMesh = bestBody;
    this._avRestPos = bestBody?.userData?.__pvsRestPos || null;
    this._avRestNorm = bestBody?.userData?.__pvsRestNorm || null;
    this._avSkinIdx = bestBody?.userData?.__pvsSkinIdx || null;
    this._avSkinW = bestBody?.userData?.__pvsSkinW || null;
    this._avArmW = null;
    this._avBindGrid = null;

    if (this._avRestPos && this._avSkinIdx && this._avSkinW) {
      const rp = this._avRestPos;
      const si = this._avSkinIdx;
      const sw = this._avSkinW;
      const nv = rp.length / 3;
      const armW = new Float32Array(nv * 2);
      const cell = Math.max(0.024, 0.022 * this.H);
      const inv = 1 / cell;
      const dedupInv = 1 / Math.max(0.0045, 0.0035 * this.H);
      const seenVoxels = new Set();
      const map = new Map();

      for (let i = 0; i < nv; i++) {
        let wl = 0, wr = 0;
        const o4 = i * 4;
        for (let k = 0; k < 4; k++) {
          const b = si[o4 + k];
          const w = sw[o4 + k];
          if (b === J_SHOULDER_L || b === J_ELBOW_L) wl += w;
          else if (b === J_SHOULDER_R || b === J_ELBOW_R) wr += w;
        }
        armW[i * 2] = wl;
        armW[i * 2 + 1] = wr;

        const x = rp[i * 3], y = rp[i * 3 + 1], z = rp[i * 3 + 2];
        const vk = `${Math.floor(x * dedupInv)},${Math.floor(y * dedupInv)},${Math.floor(z * dedupInv)}`;
        if (seenVoxels.has(vk)) continue;
        seenVoxels.add(vk);

        const ck = `${Math.floor(x * inv)},${Math.floor(y * inv)},${Math.floor(z * inv)}`;
        let b = map.get(ck);
        if (!b) { b = []; map.set(ck, b); }
        b.push(i);
      }
      this._avArmW = armW;
      this._avBindGrid = { cell, inv, map };
    }
  }

  /**
   * Pure deterministic sampling of smoothed root & 17 joint quaternions for posture at u in [0, 1].
   */
  _sampleRawPose(posture, u, outRoot, outQuats) {
    const frames = getSmoothedPostureFrames(posture);
    const n = frames.length;
    const fPos = clamp(u, 0, 1) * (n - 1);
    const i1 = Math.min(n - 1, Math.floor(fPos));
    const i2 = Math.min(n - 1, i1 + 1);
    const i0 = Math.max(0, i1 - 1);
    const i3 = Math.min(n - 1, i2 + 1);
    const alpha = fPos - i1;
    const f0 = frames[i0], f1 = frames[i1], f2 = frames[i2], f3 = frames[i3];

    // Smooth Catmull-Rom root interpolation (eliminates linear corner pops)
    outRoot[0] = catmullRom(f0.r[0], f1.r[0], f2.r[0], f3.r[0], alpha);
    outRoot[1] = catmullRom(f0.r[1], f1.r[1], f2.r[1], f3.r[1], alpha);
    outRoot[2] = catmullRom(f0.r[2], f1.r[2], f2.r[2], f3.r[2], alpha);

    // Smooth cubic-blended SLERP on quaternions
    const sAlpha = 0.75 * alpha + 0.25 * (alpha * alpha * (3 - 2 * alpha));
    for (let j = 0; j < JOINT_COUNT; j++) {
      const qOff = j * 4;
      quatSlerp(
        f1.q[qOff], f1.q[qOff + 1], f1.q[qOff + 2], f1.q[qOff + 3],
        f2.q[qOff], f2.q[qOff + 1], f2.q[qOff + 2], f2.q[qOff + 3],
        sAlpha, outQuats, qOff
      );
    }
    return Math.round(f1.sf + (f2.sf - f1.sf) * alpha);
  }

  /**
   * Pure function f(t): evaluate exact 17-bone Dual Quaternions blending postureA(uA) -> postureB(uB) by blendAlpha in [0, 1].
   */
  evaluatePoseBlend(postureA, uA, postureB, uB, blendAlpha = 0) {
    if (!this._tmpRootA) {
      this._tmpRootA = new Float32Array(3);
      this._tmpRootB = new Float32Array(3);
      this._tmpQuatsA = new Float32Array(JOINT_COUNT * 4);
      this._tmpQuatsB = new Float32Array(JOINT_COUNT * 4);
      this._tmpQuatBlend = new Float32Array(4);
    }
    const sfA = this._sampleRawPose(postureA, uA, this._tmpRootA, this._tmpQuatsA);
    let sf = sfA;
    const wB = clamp(blendAlpha || 0, 0, 1);
    const hasBlend = wB > 1e-5 && postureB && postureB !== postureA;
    if (hasBlend) {
      const sfB = this._sampleRawPose(postureB, uB, this._tmpRootB, this._tmpQuatsB);
      sf = wB < 0.5 ? sfA : sfB;
    }

    const H = this.H;
    const bp = this.bindPos;
    const pp = this.posePos;
    const pq = this.poseQuat;

    const rdx = (hasBlend ? (this._tmpRootA[0] + (this._tmpRootB[0] - this._tmpRootA[0]) * wB) : this._tmpRootA[0]) * H;
    const rdy = (hasBlend ? (this._tmpRootA[1] + (this._tmpRootB[1] - this._tmpRootA[1]) * wB) : this._tmpRootA[1]) * H;
    const rdz = (hasBlend ? (this._tmpRootA[2] + (this._tmpRootB[2] - this._tmpRootA[2]) * wB) : this._tmpRootA[2]) * H;

    const qInterp = this._tmpQuatBlend;
    const qArmL = this.qBindToRefL;
    const qArmR = this.qBindToRefR;

    for (let j = 0; j < JOINT_COUNT; j++) {
      const qOff = j * 4;
      if (hasBlend) {
        quatSlerp(
          this._tmpQuatsA[qOff], this._tmpQuatsA[qOff + 1], this._tmpQuatsA[qOff + 2], this._tmpQuatsA[qOff + 3],
          this._tmpQuatsB[qOff], this._tmpQuatsB[qOff + 1], this._tmpQuatsB[qOff + 2], this._tmpQuatsB[qOff + 3],
          wB, qInterp, 0
        );
      } else {
        qInterp[0] = this._tmpQuatsA[qOff];
        qInterp[1] = this._tmpQuatsA[qOff + 1];
        qInterp[2] = this._tmpQuatsA[qOff + 2];
        qInterp[3] = this._tmpQuatsA[qOff + 3];
      }

      if (j === J_SHOULDER_L || j === J_ELBOW_L) {
        quatMul(qInterp[0], qInterp[1], qInterp[2], qInterp[3], qArmL[0], qArmL[1], qArmL[2], qArmL[3], pq, qOff);
      } else if (j === J_SHOULDER_R || j === J_ELBOW_R) {
        quatMul(qInterp[0], qInterp[1], qInterp[2], qInterp[3], qArmR[0], qArmR[1], qArmR[2], qArmR[3], pq, qOff);
      } else {
        pq[qOff] = qInterp[0];
        pq[qOff + 1] = qInterp[1];
        pq[qOff + 2] = qInterp[2];
        pq[qOff + 3] = qInterp[3];
      }
    }

    // Forward kinematics for 17 bone world positions
    pp[0] = bp[0] + rdx;
    pp[1] = bp[1] + rdy;
    pp[2] = bp[2] + rdz;
    const tmp = [0, 0, 0];
    for (let j = 1; j < JOINT_COUNT; j++) {
      const par = PARENT_IDX[j];
      const rx = bp[j * 3] - bp[par * 3];
      const ry = bp[j * 3 + 1] - bp[par * 3 + 1];
      const rz = bp[j * 3 + 2] - bp[par * 3 + 2];
      const pOff = par * 4;
      quatRotVec(pq[pOff], pq[pOff + 1], pq[pOff + 2], pq[pOff + 3], rx, ry, rz, tmp, 0);
      pp[j * 3] = pp[par * 3] + tmp[0];
      pp[j * 3 + 1] = pp[par * 3 + 1] + tmp[1];
      pp[j * 3 + 2] = pp[par * 3 + 2] + tmp[2];
    }

    // C-infinity smooth softplus ground foot clamping (zero vertical pop/kink!)
    const minFootY = Math.min(pp[J_ANKLE_L * 3 + 1], pp[J_ANKLE_R * 3 + 1]);
    const restFootY = Math.min(bp[J_ANKLE_L * 3 + 1], bp[J_ANKLE_R * 3 + 1]);
    const floorTarget = restFootY - 0.014 * H;
    const deficit = floorTarget - minFootY;
    if (deficit > -0.04 * H) {
      const eps = 0.008 * H;
      const z = deficit / eps;
      const liftY = z > 18 ? deficit : eps * Math.log(1 + Math.exp(z));
      if (liftY > 1e-6) {
        for (let j = 0; j < JOINT_COUNT; j++) pp[j * 3 + 1] += liftY;
      }
    }

    // Build Dual Quaternions (qr, qd) for all 17 bones
    const dqR = this.dqReal;
    const dqD = this.dqDual;
    for (let j = 0; j < JOINT_COUNT; j++) {
      const qOff = j * 4;
      const qx = pq[qOff], qy = pq[qOff + 1], qz = pq[qOff + 2], qw = pq[qOff + 3];
      quatRotVec(qx, qy, qz, qw, bp[j * 3], bp[j * 3 + 1], bp[j * 3 + 2], tmp, 0);
      const tx = pp[j * 3] - tmp[0];
      const ty = pp[j * 3 + 1] - tmp[1];
      const tz = pp[j * 3 + 2] - tmp[2];

      dqR[qOff] = qx; dqR[qOff + 1] = qy; dqR[qOff + 2] = qz; dqR[qOff + 3] = qw;
      dqD[qOff] = 0.5 * (tx * qw + ty * qz - tz * qy);
      dqD[qOff + 1] = 0.5 * (-tx * qz + ty * qw + tz * qx);
      dqD[qOff + 2] = 0.5 * (tx * qy - ty * qx + tz * qw);
      dqD[qOff + 3] = 0.5 * (-tx * qx - ty * qy - tz * qz);
    }

    // Update posed anatomical collision capsules
    this.capsules.length = 0;
    for (const cs of this.capsuleSpec) {
      const ax = pp[cs.a * 3], ay = pp[cs.a * 3 + 1], az = pp[cs.a * 3 + 2];
      let bx, by, bz;
      if (cs.b !== undefined) {
        bx = pp[cs.b * 3]; by = pp[cs.b * 3 + 1]; bz = pp[cs.b * 3 + 2];
      } else {
        const qOff = cs.a * 4;
        quatRotVec(pq[qOff], pq[qOff + 1], pq[qOff + 2], pq[qOff + 3], cs.tip[0], cs.tip[1], cs.tip[2], tmp, 0);
        bx = ax + tmp[0]; by = ay + tmp[1]; bz = az + tmp[2];
      }
      this.capsules.push({ ax, ay, az, bx, by, bz, r: cs.r, name: cs.name });
    }

    return {
      sourceFrame: sf,
      rootDelta: [pp[J_ROOT * 3] - bp[J_ROOT * 3], pp[J_ROOT * 3 + 1] - bp[J_ROOT * 3 + 1], pp[J_ROOT * 3 + 2] - bp[J_ROOT * 3 + 2]],
      pelvisDeltaY: pp[J_PELVIS * 3 + 1] - bp[J_PELVIS * 3 + 1],
      capsules: this.capsules,
    };
  }

  /**
   * Evaluate exact 17-bone Dual Quaternions for a single posture at normalized time `u in [0, 1]`.
   */
  evaluatePose(posture, u) {
    return this.evaluatePoseBlend(posture, u, posture, u, 0);
  }

  /**
   * Apply Dual-Quaternion Skinning (DQS) with concave underarm bulge suppression
   * (smooth DQS -> LBS chord blend exclusively on below-shoulder arm+torso blend vertices)
   * so overhead arm raises preserve plump deltoid caps without circular underarm drooping fins.
   */
  skinBuffer(restPos, skinIdx, skinW, outPos, restNorm = null, outNorm = null) {
    const nv = restPos.length / 3;
    const dqR = this.dqReal;
    const dqD = this.dqDual;
    const bp = this.bindPos;
    const pp = this.posePos;
    const pq = this.poseQuat;
    const H = this.H;
    const shY = 0.5 * (bp[J_SHOULDER_L * 3 + 1] + bp[J_SHOULDER_R * 3 + 1]);
    const axillaCutY = shY - 0.012 * H;
    const axillaFullY = shY - 0.048 * H;

    for (let i = 0; i < nv; i++) {
      const o4 = i * 4;
      const b0 = skinIdx[o4] * 4;
      const w0 = skinW[o4];
      const r0x = dqR[b0], r0y = dqR[b0 + 1], r0z = dqR[b0 + 2], r0w = dqR[b0 + 3];

      let rx = r0x * w0, ry = r0y * w0, rz = r0z * w0, rw = r0w * w0;
      let dx = dqD[b0] * w0, dy = dqD[b0 + 1] * w0, dz = dqD[b0 + 2] * w0, dw = dqD[b0 + 3] * w0;

      for (let k = 1; k < 4; k++) {
        const wk = skinW[o4 + k];
        if (wk <= 1e-5) continue;
        const bk = skinIdx[o4 + k] * 4;
        const qx = dqR[bk], qy = dqR[bk + 1], qz = dqR[bk + 2], qw = dqR[bk + 3];
        const sign = (r0x * qx + r0y * qy + r0z * qz + r0w * qw) < 0 ? -wk : wk;
        rx += qx * sign; ry += qy * sign; rz += qz * sign; rw += qw * sign;
        dx += dqD[bk] * sign; dy += dqD[bk + 1] * sign; dz += dqD[bk + 2] * sign; dw += dqD[bk + 3] * sign;
      }

      const invLen = 1 / (Math.hypot(rx, ry, rz, rw) || 1);
      rx *= invLen; ry *= invLen; rz *= invLen; rw *= invLen;
      dx *= invLen; dy *= invLen; dz *= invLen; dw *= invLen;

      // Translation T = 2 * Qd * conj(Qr)
      const tx = 2 * (-dw * rx + dx * rw - dy * rz + dz * ry);
      const ty = 2 * (-dw * ry + dx * rz + dy * rw - dz * rx);
      const tz = 2 * (-dw * rz - dx * ry + dy * rx + dz * rw);

      const i3 = i * 3;
      const vx = restPos[i3], vy = restPos[i3 + 1], vz = restPos[i3 + 2];
      // Rotate v by Qr
      const cx = 2 * (ry * vz - rz * vy);
      const cy = 2 * (rz * vx - rx * vz);
      const cz = 2 * (rx * vy - ry * vx);
      let ox = vx + rw * cx + (ry * cz - rz * cy) + tx;
      let oy = vy + rw * cy + (rz * cx - rx * cz) + ty;
      let oz = vz + rw * cz + (rx * cy - ry * cx) + tz;

      // Suppress circular DQS joint-bulging specifically on the concave underarm crease (arm + torso blend below shoulder)
      if (vy < axillaCutY) {
        let wArm = 0, wTorso = 0;
        for (let k = 0; k < 4; k++) {
          const wk = skinW[o4 + k];
          if (wk <= 1e-5) continue;
          const bj = skinIdx[o4 + k];
          if (bj === J_SHOULDER_L || bj === J_ELBOW_L || bj === J_SHOULDER_R || bj === J_ELBOW_R) wArm += wk;
          else if (bj === J_PELVIS || bj === J_SPINE || bj === J_SPINE2 || bj === J_CHEST) wTorso += wk;
        }
        const pair = 4 * wArm * wTorso;
        if (pair > 1e-4) {
          const lbsMix = smoothstep(axillaCutY, axillaFullY, vy) * smoothstep(0.04, 0.35, pair);
          if (lbsMix > 1e-4) {
            let lx = 0, ly = 0, lz = 0, wsum = 0;
            for (let k = 0; k < 4; k++) {
              const wk = skinW[o4 + k];
              if (wk <= 1e-5) continue;
              const bj = skinIdx[o4 + k];
              const b3 = bj * 3;
              const b4 = bj * 4;
              const rvx = vx - bp[b3], rvy = vy - bp[b3 + 1], rvz = vz - bp[b3 + 2];
              const qx = pq[b4], qy = pq[b4 + 1], qz = pq[b4 + 2], qw = pq[b4 + 3];
              const lcx = 2 * (qy * rvz - qz * rvy);
              const lcy = 2 * (qz * rvx - qx * rvz);
              const lcz = 2 * (qx * rvy - qy * rvx);
              lx += wk * (pp[b3] + rvx + qw * lcx + (qy * lcz - qz * lcy));
              ly += wk * (pp[b3 + 1] + rvy + qw * lcy + (qz * lcx - qx * lcz));
              lz += wk * (pp[b3 + 2] + rvz + qw * lcz + (qx * lcy - qy * lcx));
              wsum += wk;
            }
            if (wsum > 1e-5) {
              const invW = 1 / wsum;
              ox += (lx * invW - ox) * lbsMix;
              oy += (ly * invW - oy) * lbsMix;
              oz += (lz * invW - oz) * lbsMix;
            }
          }
        }
      }

      outPos[i3] = ox;
      outPos[i3 + 1] = oy;
      outPos[i3 + 2] = oz;

      if (restNorm && outNorm) {
        const nx = restNorm[i3], ny = restNorm[i3 + 1], nz = restNorm[i3 + 2];
        const ncx = 2 * (ry * nz - rz * ny);
        const ncy = 2 * (rz * nx - rx * nz);
        const ncz = 2 * (rx * ny - ry * nx);
        outNorm[i3] = nx + rw * ncx + (ry * ncz - rz * ncy);
        outNorm[i3 + 1] = ny + rw * ncy + (rz * ncx - rx * ncz);
        outNorm[i3 + 2] = nz + rw * ncz + (rx * ncy - ry * ncx);
      }
    }
  }

  /**
   * Fast O(N) (<0.4 ms) smooth posed-avatar surface clearance projection (pure deterministic f(t)).
   * Uses the single exact rest-bound avatar surface anchor per garment vertex with C1 tangential falloff
   * so cloth stays cleanly outside posed shoulders/deltoids/arms with ZERO jagged spikes.
   */
  _pushOutFromPosedAvatar(pieceRecords, applyPush = true, strength = 1.0) {
    const body = this._avBodyMesh;
    if (!body) return;
    const avPos = body.geometry?.getAttribute('position')?.array;
    const avNorm = body.geometry?.getAttribute('normal')?.array;
    if (!avPos || !avNorm) return;

    const H = this.H;
    const tanSoft = 0.014 * H;
    const tanHard = 0.030 * H;
    const tanHard2 = tanHard * tanHard;
    const maxPush = 0.018;

    for (let p = 0; p < pieceRecords.length; p++) {
      const rec = pieceRecords[p];
      const live = rec.liveWeldedPos;
      const anchors = rec.__pvsAvAnchors;
      const restGap = rec.__pvsAvRestGap;
      const liveGap = rec.__pvsLiveAvGapM;
      const liveNorm = rec.__pvsLiveAvNorm;
      if (!live || !anchors || !restGap) continue;

      const nv = live.length / 3;
      const isTrim = Boolean(rec.isTrim);

      for (let i = 0; i < nv; i++) {
        const o3 = i * 3;
        const a0 = anchors[o3];
        if (a0 < 0) {
          if (liveGap) liveGap[i] = Number.NaN;
          continue;
        }
        const a3 = a0 * 3;
        let nx = avNorm[a3], ny = avNorm[a3 + 1], nz = avNorm[a3 + 2];
        const nLen = Math.hypot(nx, ny, nz);
        if (nLen < 1e-6) {
          if (liveGap) liveGap[i] = Number.NaN;
          continue;
        }
        const invN = 1 / nLen;
        nx *= invN; ny *= invN; nz *= invN;

        let x = live[o3], y = live[o3 + 1], z = live[o3 + 2];
        const dx = x - avPos[a3];
        const dy = y - avPos[a3 + 1];
        const dz = z - avPos[a3 + 2];
        let sd = dx * nx + dy * ny + dz * nz;
        const d2 = dx * dx + dy * dy + dz * dz;
        const tan2 = Math.max(0, d2 - sd * sd);

        // Only engage when garment vertex still sits over its local avatar patch (prevents cross-crease spikes)
        if (tan2 >= tanHard2 || sd < -0.028) {
          if (liveGap) liveGap[i] = Number.NaN;
          continue;
        }

        const tw = 1.0 - smoothstep(tanSoft, tanHard, Math.sqrt(tan2));
        const rg = restGap[i];
        const minClear = isTrim
          ? clamp(Math.max(0.0040, rg * 0.85), 0.0040, 0.0072)
          : clamp(Math.min(Math.max(0.0026, rg * 0.82), 0.0045), 0.0026, 0.0045);

        if (applyPush && sd < minClear) {
          const rawNeed = (minClear - sd) * tw * strength;
          const delta = maxPush * Math.tanh(rawNeed / maxPush);
          if (delta > 1e-6) {
            x += nx * delta;
            y += ny * delta;
            z += nz * delta;
            live[o3] = x; live[o3 + 1] = y; live[o3 + 2] = z;
            sd += delta;
          }
        }

        if (liveGap && liveNorm) {
          liveGap[i] = sd;
          liveNorm[o3] = nx;
          liveNorm[o3 + 1] = ny;
          liveNorm[o3 + 2] = nz;
        }
      }
    }
  }

  sampleLiveAvatarClearance(pieceRecords) {
    this._pushOutFromPosedAvatar(pieceRecords, false, 0.0);
  }

  /**
   * Pure deterministic C1-smooth cloth relaxation f(livePos, t, swayStrength) — zero state drift, zero threshold flicker.
   */
  relaxClothPieces(pieceRecords, seamClusters, timeSec, swayStrength = 0) {
    const caps = this.capsules;
    const swayAmp = 0.0038 * clamp(swayStrength, 0, 1);

    // Snapshot pre-relaxation DQS positions so seam clusters average ONLY relaxation deltas (never collapsing layered offsets!)
    for (const rec of pieceRecords) {
      const live = rec.liveWeldedPos;
      if (!rec.__pvsDqsSnap || rec.__pvsDqsSnap.length !== live.length) {
        rec.__pvsDqsSnap = new Float32Array(live.length);
      }
      rec.__pvsDqsSnap.set(live);
    }

    for (const rec of pieceRecords) {
      const live = rec.liveWeldedPos;
      const mob = rec.weldedMobility;
      const nv = live.length / 3;

      // 1. Deterministic gravity drape & smooth dynamic-walk sway (0 on static stand -> zero micro-flicker!)
      if (mob) {
        for (let i = 0; i < nv; i++) {
          const w = mob[i];
          if (w <= 0.15) continue;
          const i3 = i * 3;
          live[i3 + 1] -= 0.0016 * w * w;
          if (swayAmp > 1e-6) {
            const ph = timeSec * 4.2 + live[i3] * 5.0 - live[i3 + 1] * 3.2;
            live[i3] += Math.sin(ph) * swayAmp * w * 0.42;
            live[i3 + 2] += Math.cos(ph * 0.85) * swayAmp * w;
          }
        }
      }

      // 2. Bone-matched C-infinity smooth posed-body capsule collision push-out (includes shoulder deltoid spheres)
      if (caps.length) {
        const margin = 0.0020;
        const maxPush = 0.012;
        const skinIdx = rec.__pvsSkinIdx;
        for (let i = 0; i < nv; i++) {
          const i3 = i * 3;
          const b0 = skinIdx ? skinIdx[i * 4] : -1;
          let x = live[i3], y = live[i3 + 1], z = live[i3 + 2];
          for (let c = 0; c < caps.length; c++) {
            const cap = caps[c];
            if (!capsuleMatchesBone(cap.name, b0)) continue;
            const rMin = cap.r + margin;
            if (y < Math.min(cap.ay, cap.by) - rMin || y > Math.max(cap.ay, cap.by) + rMin) continue;
            if (x < Math.min(cap.ax, cap.bx) - rMin || x > Math.max(cap.ax, cap.bx) + rMin) continue;
            const res = distToSegment(x, y, z, cap.ax, cap.ay, cap.az, cap.bx, cap.by, cap.bz);
            if (res.dist < rMin && res.dist > 1e-6) {
              const pen = rMin - res.dist;
              const delta = maxPush * Math.tanh((pen * 0.55) / maxPush);
              const push = delta / res.dist;
              x += (x - res.cx) * push;
              y += (y - res.cy) * push;
              z += (z - res.cz) * push;
            }
          }
          live[i3] = x; live[i3 + 1] = y; live[i3 + 2] = z;
        }
      }
    }

    const syncSeamDeltas = () => {
      if (!seamClusters || !seamClusters.length) return;
      for (let c = 0; c < seamClusters.length; c++) {
        const members = seamClusters[c];
        if (!members || members.length < 2) continue;
        let dx = 0, dy = 0, dz = 0;
        for (let k = 0; k < members.length; k++) {
          const m = members[k];
          const rec = pieceRecords[m.p];
          const lv = rec.liveWeldedPos;
          const sn = rec.__pvsDqsSnap;
          dx += lv[m.v * 3] - sn[m.v * 3];
          dy += lv[m.v * 3 + 1] - sn[m.v * 3 + 1];
          dz += lv[m.v * 3 + 2] - sn[m.v * 3 + 2];
        }
        const inv = 1 / members.length;
        dx *= inv; dy *= inv; dz *= inv;
        for (let k = 0; k < members.length; k++) {
          const m = members[k];
          const rec = pieceRecords[m.p];
          const lv = rec.liveWeldedPos;
          const sn = rec.__pvsDqsSnap;
          lv[m.v * 3] = sn[m.v * 3] + dx;
          lv[m.v * 3 + 1] = sn[m.v * 3 + 1] + dy;
          lv[m.v * 3 + 2] = sn[m.v * 3 + 2] + dz;
        }
      }
    };

    // 3. Interleaved XPBD-style posed-avatar clearance + C1-smooth Jacobi edge relaxation (3 passes)
    // Keeping avatar push INSIDE the Jacobi loop spreads clearance smoothly across neighboring edges -> zero spikes!
    const pushStrengths = [0.65, 0.85, 1.0];
    for (let iter = 0; iter < 3; iter++) {
      this._pushOutFromPosedAvatar(pieceRecords, true, pushStrengths[iter]);
      const stiff = iter === 2 ? 0.45 : 0.55;
      for (const rec of pieceRecords) {
        const live = rec.liveWeldedPos;
        const nv = live.length / 3;
        const edges = rec.__pvsEdges;
        const restLen = rec.__pvsEdgeRest;
        if (!edges || !restLen || rec.isTrim) continue;
        if (!rec.__pvsCorr || rec.__pvsCorr.length !== live.length) {
          rec.__pvsCorr = new Float32Array(live.length);
          rec.__pvsCnt = new Uint16Array(nv);
        }
        const corr = rec.__pvsCorr;
        const cnt = rec.__pvsCnt;
        corr.fill(0);
        cnt.fill(0);
        const nE = restLen.length;
        for (let e = 0; e < nE; e++) {
          const a = edges[e * 2];
          const b = edges[e * 2 + 1];
          const a3 = a * 3, b3 = b * 3;
          const dx = live[b3] - live[a3];
          const dy = live[b3 + 1] - live[a3 + 1];
          const dz = live[b3 + 2] - live[a3 + 2];
          const d = Math.hypot(dx, dy, dz);
          if (d < 1e-6) continue;
          const rl = restLen[e];
          const diff = d - rl;
          const dead = rl * 0.008;
          const excess = diff > dead ? (diff - dead) : (diff < -dead ? (diff + dead) : 0);
          if (excess === 0) continue;
          const f = (excess / d) * 0.5 * stiff;
          const ox = dx * f, oy = dy * f, oz = dz * f;
          corr[a3] += ox; corr[a3 + 1] += oy; corr[a3 + 2] += oz;
          corr[b3] -= ox; corr[b3 + 1] -= oy; corr[b3 + 2] -= oz;
          cnt[a]++; cnt[b]++;
        }
        for (let i = 0; i < nv; i++) {
          const c = cnt[i];
          if (!c) continue;
          const inv = 1 / c;
          const i3 = i * 3;
          live[i3] += corr[i3] * inv;
          live[i3 + 1] += corr[i3 + 1] * inv;
          live[i3 + 2] += corr[i3 + 2] * inv;
        }
      }
      syncSeamDeltas();
    }

    // 4. Final gentle clearance polish + live gap update (preserves smooth surface while guaranteeing zero skin poke-through)
    this._pushOutFromPosedAvatar(pieceRecords, true, 0.90);
    syncSeamDeltas();
    this._pushOutFromPosedAvatar(pieceRecords, false, 0.0);
  }
}

function capsuleMatchesBone(capName, b0) {
  if (b0 < 0 || b0 === undefined) return true;
  if (b0 === J_SHOULDER_L) return capName === 'arm_L' || capName === 'forearm_L' || capName === 'shoulder_L' || capName === 'upper_chest' || capName === 'chest';
  if (b0 === J_ELBOW_L) return capName === 'arm_L' || capName === 'forearm_L';
  if (b0 === J_SHOULDER_R) return capName === 'arm_R' || capName === 'forearm_R' || capName === 'shoulder_R' || capName === 'upper_chest' || capName === 'chest';
  if (b0 === J_ELBOW_R) return capName === 'arm_R' || capName === 'forearm_R';
  if (b0 === J_HIP_L || b0 === J_KNEE_L || b0 === J_ANKLE_L) return capName === 'thigh_L' || capName === 'shin_L' || capName === 'pelvis';
  if (b0 === J_HIP_R || b0 === J_KNEE_R || b0 === J_ANKLE_R) return capName === 'thigh_R' || capName === 'shin_R' || capName === 'pelvis';
  if (b0 === J_CHEST || b0 === J_NECK) return capName === 'chest' || capName === 'upper_chest' || capName === 'shoulder_L' || capName === 'shoulder_R' || capName === 'waist';
  return capName === 'pelvis' || capName === 'waist' || capName === 'chest' || capName === 'upper_chest';
}

/**
 * Signed distance query from a 3D point to the current posed anatomical capsules (meters).
 * Used for real-time Air-Gap & Pressure refresh during animated postures.
 */
export function queryPosedCapsulesDistance(capsules, px, py, pz, outNormal, primaryBone = -1) {
  let bestSd = Infinity;
  let bnx = 0, bny = 0, bnz = 1;
  for (let c = 0; c < capsules.length; c++) {
    const cap = capsules[c];
    if (!capsuleMatchesBone(cap.name, primaryBone)) continue;
    const res = distToSegment(px, py, pz, cap.ax, cap.ay, cap.az, cap.bx, cap.by, cap.bz);
    const sd = res.dist - cap.r;
    if (sd < bestSd) {
      bestSd = sd;
      const inv = 1 / (res.dist || 1);
      bnx = (px - res.cx) * inv;
      bny = (py - res.cy) * inv;
      bnz = (pz - res.cz) * inv;
    }
  }
  if (outNormal) {
    outNormal[0] = bnx; outNormal[1] = bny; outNormal[2] = bnz;
  }
  return Number.isFinite(bestSd) ? bestSd : 0.03;
}

/**
 * Main 10-Posture + Video Recording Studio controller mounted into any Lite Viewer.
 */
export async function loadPosturePack(packUrl = '../shared/ten_postures_pack.json') {
  if (typeof window !== 'undefined' && window.__TEN_POSTURES_PACK__) {
    return window.__TEN_POSTURES_PACK__;
  }
  const url = typeof window !== 'undefined' && typeof window.__CLO_ASSET_URL__ === 'function'
    ? window.__CLO_ASSET_URL__(packUrl)
    : packUrl;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${packUrl}: ${res.status}`);
  return res.json();
}

export class PostureVideoStudio {
  constructor(opts) {
    this.mountEl = opts.mountEl;
    this.viewportWrapEl = opts.viewportWrapEl;
    this.theme = opts.theme || 'light';
    this.floating = Boolean(opts.floating);
    this.headless = Boolean(opts.headless);
    this.engineName = opts.engineName || 'CLO3D';
    this.adapter = opts.adapter;
    this.packUrl = opts.packUrl || '../shared/ten_postures_pack.json';

    this.pack = opts.pack || null;
    this.rig = null;
    this.rigBoundForKey = null;

    this.activePostureId = '00'; // '00' = original untouched rest pose
    this.playing = false;
    this.cycleAll = false;
    this.clothPhysicsOn = true;
    this.autoCameraOn = true;
    this.speed = 1.0;
    this.normTime = 0.0;
    this.timelineSec = 0.0;
    this.defaultTimeline = null;
    this.cameraProfile = null;
    this._controlsBound = false;
    this.lastRafMs = 0;
    this.rafId = null;
    this.frameCounter = 0;

    // Video recording state
    this.serverCaps = { ffmpeg: false, ffprobe: false };
    this.isRecording = false;
    this.abortRequested = false;
    this.liveMediaRecorder = null;
    this.liveRecordedChunks = [];
    this.liveRecCanvas = null;
    this.liveRecCtx = null;
    this.liveRecRaf = null;
    this.liveRecStartMs = 0;
    this.lastVideoResult = null;
    this.lastTelemetry = null;

    this.els = {};
    if (this.headless && this.pack) {
      this.rig = new AutoHumanoidRig(this.pack);
      this.defaultTimeline = this.buildTimeline(this.pack.postures || [], { secPerPosture: 2.2 });
      this._initPromise = Promise.resolve(true);
    } else {
      this._initPromise = this._init();
      document.addEventListener('visibilitychange', this._syncPlaybackFrame);
    }

    // Expose programmatic API for Playwright / CLI video recording & $verify
    if (!this.headless) window.__POSTURE_STUDIO__ = {
      ready: () => this._initPromise,
      getState: () => ({
        ready: Boolean(this.pack),
        postureCount: this.pack?.postures?.length || 0,
        activePostureId: this.activePostureId,
        playing: this.playing,
        cycleAll: this.cycleAll,
        autoCameraOn: this.autoCameraOn,
        normTime: this.normTime,
        timelineSec: this.timelineSec,
        totalDurationSec: this.defaultTimeline?.totalSec || 0,
        garmentZone: this.cameraProfile?.garmentZone || 'full_body',
        isRecording: this.isRecording,
        serverCaps: this.serverCaps,
        lastTelemetry: this.lastTelemetry,
        lastVideoResult: this.lastVideoResult,
      }),
      listPostures: () => (this.pack?.postures || []).map((p) => ({
        id: p.id, code: p.code, labelZh: p.labelZh, labelEn: p.labelEn, focusZh: p.focusZh, durationSec: p.durationSec,
      })),
      getTimelineInfo: () => this.getTimelineInfo(),
      evalAtTime: (t, opts) => this.evalAtTime(t, opts),
      selectPosture: (id, opts) => this.selectPosture(id, opts),
      seekNormalized: (u) => this.seekNormalized(u),
      setPlaying: (v) => this.setPlaying(v),
      setAutoCamera: (v) => this.setAutoCamera(v),
      recordTenPostures: (opts) => this.recordTenPosturesVideo(opts),
      startLiveRecording: () => this.startLiveStageRecording(),
      stopLiveRecording: () => this.stopLiveStageRecording(),
      setEngineName: (name) => { if (name) this.engineName = String(name); },
    };
  }

  async _init() {
    await this._loadPackAndCaps();
    this._buildUI();
    this._bindEvents();
    return true;
  }

  async _loadPackAndCaps() {
    // Support baked offline standalone HTML injection (`window.__TEN_POSTURES_PACK__`)
    if (window.__TEN_POSTURES_PACK__) {
      this.pack = window.__TEN_POSTURES_PACK__;
    } else {
      const url = typeof window.__CLO_ASSET_URL__ === 'function'
        ? window.__CLO_ASSET_URL__(this.packUrl)
        : this.packUrl;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Failed to load ${this.packUrl}: ${res.status}`);
      this.pack = await res.json();
    }
    this.rig = new AutoHumanoidRig(this.pack);
    this.defaultTimeline = this.buildTimeline(this.pack.postures || [], { secPerPosture: 2.2 });

    if (!window.__CLO_BAKED__) {
      try {
        const res = await fetch('/api/video/capabilities');
        if (res.ok) this.serverCaps = await res.json();
      } catch {
        this.serverCaps = { ffmpeg: false, ffprobe: false };
      }
    }
  }

  _buildUI() {
    if (!this.mountEl) return;
    const postures = this.pack?.postures || [];
    const pillHtml = [
      `<button class="pvs-pill is-active" type="button" data-posture="00" title="恢复原始静态仿真姿势"><span class="pvs-pill-num">00</span>原始</button>`,
      ...postures.map((p) => {
        const short = SHORT_LABELS[p.id] || p.labelZh;
        return `<button class="pvs-pill" type="button" data-posture="${p.id}" title="${escHtml(p.id + ' ' + p.labelZh + ' · ' + p.focusZh)}"><span class="pvs-pill-num">${p.id}</span>${escHtml(short)}</button>`;
      }),
    ].join('');

    const collapseBtn = this.floating
      ? `<button class="pvs-btn pvs-collapse-btn" type="button" data-pvs-collapse title="展开或收起十姿势与录屏工具条">收起</button>`
      : '';

    this.mountEl.innerHTML = `
      <section class="pvs-bar ${this.floating ? 'pvs-floating' : ''}" data-theme="${this.theme}" aria-label="10 姿势动态试穿与视频录制">
        <div class="pvs-row pvs-row-top">
          <div class="pvs-title-wrap">
            <span class="pvs-badge">10 姿势 · 视频工坊</span>
            <span class="pvs-focus-tip" data-pvs-focus>选择 01–10 姿势实时检查活动松量与力学图，或一键录制五图/3D MP4 视频</span>
          </div>
          <div class="pvs-live-metrics" data-pvs-metrics>
            <span>姿势 <strong data-pvs-m-pose>00 原始静态</strong></span>
            <span>应变 <strong data-pvs-m-strain>—</strong></span>
            <span>应力 <strong data-pvs-m-stress>—</strong></span>
            <span>折角 <strong data-pvs-m-fold>—</strong></span>
            ${collapseBtn}
          </div>
        </div>
        <div class="pvs-body">
          <div class="pvs-pills" role="group" aria-label="10 项试穿姿势切换">${pillHtml}</div>
          <div class="pvs-row">
            <div class="pvs-transport">
              <button class="pvs-btn" type="button" data-pvs-play title="播放 / 暂停当前姿势动画">▶ 播放</button>
              <button class="pvs-btn" type="button" data-pvs-cycle title="依次连续循环播放全部 10 项姿势">连播 10 姿势</button>
              <input class="pvs-scrub" type="range" min="0" max="1000" value="0" data-pvs-scrub aria-label="姿势动作进度" />
              <span class="pvs-time" data-pvs-time>000 / 000 · 0.00s</span>
              <select class="pvs-select" data-pvs-speed aria-label="播放倍速" title="播放倍速">
                <option value="0.5">0.5×</option>
                <option value="1" selected>1.0×</option>
                <option value="1.5">1.5×</option>
              </select>
              <button class="pvs-btn is-active" type="button" data-pvs-autocam title="自动匹配最佳成衣机位并平滑跟随动作（手动拖拽视角时自动让出控制权）">自动机位</button>
              <button class="pvs-btn is-active" type="button" data-pvs-cloth title="开启或关闭布料物理松弛与碰撞防穿插">布料物理</button>
            </div>
            <div class="pvs-video-actions">
              <button class="pvs-btn pvs-btn-primary" type="button" data-pvs-rec-fivemap title="自动遍历 10 项姿势，同步渲染正/侧上身与应力/应变/压力/折角六宫格 1600×900 MP4">🎬 录十姿势五图 MP4</button>
              <button class="pvs-btn" type="button" data-pvs-rec-showcase title="自动遍历 10 项姿势，录制丝滑运镜 3D 巡演 MP4">🎥 录十姿势 3D 巡演</button>
              <button class="pvs-btn pvs-btn-rec" type="button" data-pvs-rec-live title="自由录制当前 3D 舞台交互画面为 MP4">● 录当前画面</button>
            </div>
          </div>
        </div>
      </section>
    `;

    const root = this.mountEl.querySelector('.pvs-bar');
    this.els = {
      root,
      focus: root.querySelector('[data-pvs-focus]'),
      mPose: root.querySelector('[data-pvs-m-pose]'),
      mStrain: root.querySelector('[data-pvs-m-strain]'),
      mStress: root.querySelector('[data-pvs-m-stress]'),
      mFold: root.querySelector('[data-pvs-m-fold]'),
      btnPlay: root.querySelector('[data-pvs-play]'),
      btnCycle: root.querySelector('[data-pvs-cycle]'),
      scrub: root.querySelector('[data-pvs-scrub]'),
      time: root.querySelector('[data-pvs-time]'),
      speed: root.querySelector('[data-pvs-speed]'),
      btnAutoCam: root.querySelector('[data-pvs-autocam]'),
      btnCloth: root.querySelector('[data-pvs-cloth]'),
      btnRecFiveMap: root.querySelector('[data-pvs-rec-fivemap]'),
      btnRecShowcase: root.querySelector('[data-pvs-rec-showcase]'),
      btnRecLive: root.querySelector('[data-pvs-rec-live]'),
      btnCollapse: root.querySelector('[data-pvs-collapse]'),
      pills: Array.from(root.querySelectorAll('.pvs-pill')),
    };

    // Recording HUD inside 3D viewport
    if (this.viewportWrapEl) {
      const hud = document.createElement('div');
      hud.className = 'pvs-rec-hud hidden';
      hud.innerHTML = `
        <span class="pvs-rec-dot"></span>
        <span data-pvs-rec-text>正在录制…</span>
        <div class="pvs-rec-progress"><span data-pvs-rec-bar></span></div>
        <button class="pvs-btn" type="button" data-pvs-rec-cancel style="padding:2px 8px;font-size:11px;background:rgba(255,255,255,0.12);color:#fff;border-color:rgba(255,255,255,0.2)">停止</button>
      `;
      this.viewportWrapEl.appendChild(hud);
      this.els.recHud = hud;
      this.els.recText = hud.querySelector('[data-pvs-rec-text]');
      this.els.recBar = hud.querySelector('[data-pvs-rec-bar]');
      this.els.recCancel = hud.querySelector('[data-pvs-rec-cancel]');
    }

    // Video Review & 10-Posture Chapter Modal
    const modal = document.createElement('div');
    modal.className = 'pvs-modal-backdrop hidden';
    modal.innerHTML = `
      <div class="pvs-modal" role="dialog" aria-modal="true" aria-label="视频回放与十姿势章节索引">
        <div class="pvs-modal-head">
          <div>
            <div class="pvs-modal-title" data-pvs-modal-title>十姿势诊断视频</div>
            <div class="pvs-modal-sub" data-pvs-modal-sub>—</div>
          </div>
          <button class="pvs-modal-btn" type="button" data-pvs-modal-close>关闭</button>
        </div>
        <div class="pvs-modal-body">
          <video class="pvs-video-el" controls playsinline preload="metadata" data-pvs-video></video>
          <div class="pvs-modal-actions">
            <div class="pvs-disclaimer" data-pvs-modal-note>
              说明：本视频基于 Lite Viewer 17 关节运动学与实时布料松弛预览录制，适用于快速版型/活动量巡检；正式放行仍以 CLO3D / Style3D 原生全量求解为准。
            </div>
            <div class="pvs-modal-btns">
              <a class="pvs-modal-btn is-primary" download data-pvs-dl-mp4>⬇ 下载视频</a>
              <button class="pvs-modal-btn" type="button" data-pvs-dl-json>⬇ 导出十姿势指标 JSON</button>
            </div>
          </div>
          <div data-pvs-chapters-wrap></div>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    this.els.modal = modal;
    this.els.modalTitle = modal.querySelector('[data-pvs-modal-title]');
    this.els.modalSub = modal.querySelector('[data-pvs-modal-sub]');
    this.els.modalClose = modal.querySelector('[data-pvs-modal-close]');
    this.els.modalVideo = modal.querySelector('[data-pvs-video]');
    this.els.modalDlMp4 = modal.querySelector('[data-pvs-dl-mp4]');
    this.els.modalDlJson = modal.querySelector('[data-pvs-dl-json]');
    this.els.modalChapters = modal.querySelector('[data-pvs-chapters-wrap]');
  }

  _bindEvents() {
    for (const pill of this.els.pills) {
      pill.addEventListener('click', () => {
        const pid = pill.dataset.posture;
        this.cycleAll = false;
        this.els.btnCycle?.classList.remove('is-active');
        this.selectPosture(pid, { autoplay: pid !== '00' });
      });
    }

    this.els.btnPlay?.addEventListener('click', async () => {
      if (this.activePostureId === '00') {
        await this.selectPosture('01', { autoplay: true });
      } else {
        this.setPlaying(!this.playing);
      }
    });

    this.els.btnCycle?.addEventListener('click', async () => {
      this.cycleAll = !this.cycleAll;
      this.els.btnCycle.classList.toggle('is-active', this.cycleAll);
      if (this.cycleAll) {
        const ok = await this._ensureRigBound();
        if (!ok) return;
        const ctx = this.adapter.getSceneContext();
        ctx?.onPoseActiveChange?.(true);
        const startIdx = this.activePostureId === '00'
          ? 0
          : Math.max(0, (this.pack?.postures || []).findIndex((p) => p.id === this.activePostureId));
        const seg = this.defaultTimeline?.segments?.[startIdx];
        this.timelineSec = seg ? seg.startSec : 0;
        this.activePostureId = seg ? seg.posture.id : '01';
        this.setAutoCamera(true);
        await this.evalAtTime(this.timelineSec, { recomputeDiag: true, applyCamera: this.autoCameraOn });
        this.setPlaying(true);
      }
    });

    this.els.scrub?.addEventListener('input', () => {
      const u = Number(this.els.scrub.value) / 1000;
      this.setPlaying(false);
      if (this.cycleAll && this.defaultTimeline) {
        const t = u * this.defaultTimeline.totalSec;
        this.evalAtTime(t, { recomputeDiag: true, applyCamera: this.autoCameraOn });
      } else if (this.activePostureId === '00') {
        this.selectPosture('01', { autoplay: false, startAt: u });
      } else {
        this.seekNormalized(u);
      }
    });

    this.els.speed?.addEventListener('change', () => {
      this.speed = Number(this.els.speed.value) || 1.0;
    });

    this.els.btnAutoCam?.addEventListener('click', () => {
      this.setAutoCamera(!this.autoCameraOn);
      if (this.autoCameraOn && this.activePostureId !== '00') {
        const ctx = this.adapter.getSceneContext();
        if (ctx && this.lastTimelineEval) {
          this._applyAutoCamera(ctx, this.lastTimelineEval, 'live', null);
          ctx.requestRender?.();
        }
      }
    });

    this.els.btnCloth?.addEventListener('click', () => {
      this.clothPhysicsOn = !this.clothPhysicsOn;
      this.els.btnCloth.classList.toggle('is-active', this.clothPhysicsOn);
      if (this.activePostureId !== '00') this._applyCurrentFrame(true);
    });

    this.els.btnCollapse?.addEventListener('click', () => {
      const collapsed = this.els.root.classList.toggle('is-collapsed');
      this.els.btnCollapse.textContent = collapsed ? '展开' : '收起';
    });

    this.els.btnRecFiveMap?.addEventListener('click', () => {
      this.recordTenPosturesVideo({ mode: 'five_map_board' });
    });

    this.els.btnRecShowcase?.addEventListener('click', () => {
      this.recordTenPosturesVideo({ mode: 'showcase_3d' });
    });

    this.els.btnRecLive?.addEventListener('click', () => {
      if (this.liveMediaRecorder) this.stopLiveStageRecording();
      else this.startLiveStageRecording();
    });

    this.els.recCancel?.addEventListener('click', () => {
      if (this.liveMediaRecorder) this.stopLiveStageRecording();
      else this.abortRequested = true;
    });

    this.els.modalClose?.addEventListener('click', () => this.closeModal());
    this.els.modal?.addEventListener('click', (e) => {
      if (e.target === this.els.modal) this.closeModal();
    });
    this.els.modalDlJson?.addEventListener('click', () => {
      if (!this.lastVideoResult) return;
      const blob = new Blob([JSON.stringify(this.lastVideoResult, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(this.lastVideoResult.filename || 'ten_postures').replace(/\.mp4$/i, '')}_metrics.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }

  onGarmentChanged() {
    this.setPlaying(false);
    this.cycleAll = false;
    this.els.btnCycle?.classList.remove('is-active');
    this.activePostureId = '00';
    this.rigBoundForKey = null;
    this.cameraProfile = null;
    this.lastTimelineEval = null;
    this.normTime = 0;
    this.timelineSec = 0;
    this._syncUI();
  }

  setAutoCamera(val) {
    this.autoCameraOn = Boolean(val);
    this.els.btnAutoCam?.classList.toggle('is-active', this.autoCameraOn);
  }

  /**
   * Build a pure mathematical continuous timeline f(t) across postures with
   * yaw-adaptive C2 smootherstep crossfades and natural proportional pacing.
   */
  buildTimeline(postureList, opts = {}) {
    const list = Array.isArray(postureList) && postureList.length ? postureList : (this.pack?.postures || []);
    const fps = opts.fps || 24;
    const explicitFrames = Boolean(opts.framesPerPosture);
    const secPerPosture = opts.secPerPosture
      ? Number(opts.secPerPosture)
      : (opts.framesPerPosture ? Math.max(0.25, Number(opts.framesPerPosture) / fps) : 2.0);
    const baseBlend = opts.blendSec !== undefined
      ? Number(opts.blendSec)
      : Math.min(0.42, secPerPosture * 0.24);

    // Proportional pacing gives high-motion runway/turn clips natural angular velocity while keeping static stand crisp
    const PACE_MULT = {
      '01': 0.78, '02': 1.15, '03': 1.45, '04': 1.35, '05': 1.00,
      '06': 1.00, '07': 1.08, '08': 1.12, '09': 0.90, '10': 1.00,
    };

    const rootYawDeg = (frame) => {
      if (!frame?.q || frame.q.length < 4) return 0;
      const [x, y, z, w] = frame.q;
      return (Math.atan2(2 * (w * y + x * z), 1 - 2 * (y * y + z * z)) * 180) / Math.PI;
    };

    const segments = [];
    let cursor = 0;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const mult = explicitFrames ? 1.0 : (PACE_MULT[p.id] || 1.0);
      const dur = secPerPosture * mult;
      segments.push({
        idx: i,
        posture: p,
        startSec: cursor,
        endSec: cursor + dur,
        durSec: dur,
        inHalfBlend: 0,
        outHalfBlend: 0,
      });
      cursor += dur;
    }

    // Compute symmetric yaw-adaptive C2 crossfade half-widths so 100°–180° turns (03->04, 04->05) glide smoothly
    for (let i = 0; i < segments.length - 1; i++) {
      const a = segments[i];
      const b = segments[i + 1];
      const fA = a.posture.frames?.[a.posture.frames.length - 1];
      const fB = b.posture.frames?.[0];
      let dYaw = Math.abs(rootYawDeg(fB) - rootYawDeg(fA)) % 360;
      if (dYaw > 180) dYaw = 360 - dYaw;
      const maxHalf = Math.min(a.durSec, b.durSec) * 0.44;
      const adaptiveBlend = explicitFrames
        ? baseBlend
        : Math.min(maxHalf * 2, baseBlend + (dYaw / 180) * 0.62);
      const half = Math.max(0, Math.min(maxHalf, adaptiveBlend * 0.5));
      a.outHalfBlend = half;
      b.inHalfBlend = half;
    }

    return {
      segments,
      totalSec: Math.max(0.001, cursor),
      secPerPosture,
      blendSec: baseBlend,
    };
  }

  /**
   * Pure deterministic timeline evaluation f(t) -> continuous pose blend + smooth dynamic sway weight.
   * Identical t ALWAYS returns identical output regardless of playback/scrub order.
   */
  evaluateTimeline(timeline, rawT) {
    const tl = timeline || this.defaultTimeline;
    const segs = tl.segments;
    const n = segs.length;
    const t = clamp(Number(rawT) || 0, 0, tl.totalSec);
    if (n === 0) return null;

    let idx = n - 1;
    for (let i = 0; i < n; i++) {
      if (t < segs[i].endSec || i === n - 1) {
        idx = i;
        break;
      }
    }
    const seg = segs[idx];
    const localU = clamp((t - seg.startSec) / Math.max(1e-6, seg.durSec), 0, 1);
    const easedU = smoothMotionEase(localU);

    // Yaw-adaptive C2 smootherstep crossfade across posture boundaries (centered on seg.endSec / seg.startSec)
    const outHalf = seg.outHalfBlend ?? (tl.blendSec * 0.5);
    const inHalf = seg.inHalfBlend ?? (tl.blendSec * 0.5);
    let postureA = seg.posture;
    let uA = easedU;
    let postureB = seg.posture;
    let uB = easedU;
    let blendAlpha = 0;

    if (n > 1) {
      const distToEnd = seg.endSec - t;
      const distToStart = t - seg.startSec;
      if (idx < n - 1 && outHalf > 1e-4 && distToEnd < outHalf) {
        // Outgoing half of crossfade: seg -> segs[idx+1] (blendAlpha 0 -> 0.5)
        const s = (outHalf - distToEnd) / (2 * outHalf); // [0 .. 0.5]
        blendAlpha = smootherstep(0, 1, s);
        postureA = seg.posture;
        uA = easedU;
        postureB = segs[idx + 1].posture;
        uB = 0;
      } else if (idx > 0 && inHalf > 1e-4 && distToStart < inHalf) {
        // Incoming half of crossfade: segs[idx-1] -> seg (blendAlpha 0.5 -> 1.0)
        const s = 0.5 + distToStart / (2 * inHalf); // [0.5 .. 1.0]
        blendAlpha = smootherstep(0, 1, s);
        postureA = segs[idx - 1].posture;
        uA = 1;
        postureB = seg.posture;
        uB = easedU;
      }
    }

    const swayFor = (pid) => (pid === '02' || pid === '03' || pid === '04') ? 1.0 : 0.0;
    const swayStrength = swayFor(postureA.id) * (1 - blendAlpha) + swayFor(postureB.id) * blendAlpha;

    return {
      t,
      totalSec: tl.totalSec,
      totalNorm: t / Math.max(1e-6, tl.totalSec),
      activeIdx: idx,
      activePosture: seg.posture,
      activeU: localU,
      easedU,
      postureA,
      uA,
      postureB,
      uB,
      blendAlpha,
      swayStrength,
      postureCount: n,
      segments: segs,
    };
  }

  getTimelineInfo() {
    const tl = this.defaultTimeline;
    if (!tl) return null;
    return {
      totalSec: tl.totalSec,
      secPerPosture: tl.secPerPosture,
      blendSec: tl.blendSec,
      garmentZone: this.cameraProfile?.garmentZone || 'full_body',
      segments: tl.segments.map((s) => ({
        id: s.posture.id,
        labelZh: s.posture.labelZh,
        startSec: +s.startSec.toFixed(3),
        endSec: +s.endSec.toFixed(3),
      })),
    };
  }

  /**
   * Automatically compute optimal garment-aware camera profile from real 3D cloth bounds.
   * Upper-body garments (jackets, tees, tops) frame heroically on upper body + arms instead of tiny full-body shots.
   */
  _buildAutoCameraProfile(pieceRecords) {
    const H = this.rig?.H || 1.72;
    const minY = this.rig?.minY ?? 0;
    const cx = this.rig?.cx ?? 0;
    const cz = this.rig?.cz ?? 0;

    let gMinX = Infinity, gMaxX = -Infinity;
    let gMinY = Infinity, gMaxY = -Infinity;
    let gMinZ = Infinity, gMaxZ = -Infinity;
    let count = 0;

    for (const rec of (pieceRecords || [])) {
      if (rec.isTrim || !rec.weldedWorld3d) continue;
      const arr = rec.weldedWorld3d;
      const nv = arr.length / 3;
      for (let i = 0; i < nv; i++) {
        const x = arr[i * 3], y = arr[i * 3 + 1], z = arr[i * 3 + 2];
        if (x < gMinX) gMinX = x;
        if (x > gMaxX) gMaxX = x;
        if (y < gMinY) gMinY = y;
        if (y > gMaxY) gMaxY = y;
        if (z < gMinZ) gMinZ = z;
        if (z > gMaxZ) gMaxZ = z;
        count++;
      }
    }
    if (!count || !Number.isFinite(gMinY)) {
      gMinY = minY + 0.35 * H; gMaxY = minY + 0.85 * H;
      gMinX = cx - 0.30 * H; gMaxX = cx + 0.30 * H;
      gMinZ = cz - 0.15 * H; gMaxZ = cz + 0.15 * H;
    }

    const gHeight = Math.max(0.25 * H, gMaxY - gMinY);
    const gWidth = Math.max(0.25 * H, gMaxX - gMinX);
    const gCenterY = 0.5 * (gMinY + gMaxY);
    const relMinY = (gMinY - minY) / H;
    const relMaxY = (gMaxY - minY) / H;

    let garmentZone = 'full_body';
    if (relMinY > 0.36 && relMaxY > 0.65) {
      garmentZone = 'upper_body';
    } else if (relMaxY < 0.68) {
      garmentZone = 'lower_body';
    }

    // Optimal hero target & vertical span tailored to garmentZone
    let boardTargetY, boardSpanY, showcaseTargetY, showcaseSpanY;
    if (garmentZone === 'upper_body') {
      // Five-map diagnostic board: crisp heroic upper-body + head + sleeves (garment fills ~58-65% of card!)
      boardTargetY = gCenterY + 0.025 * H;
      boardSpanY = Math.max(gHeight * 1.62, 0.56 * H);
      // Showcase 3D: editorial 3/4 fashion framing showing garment detail + natural pose context
      showcaseTargetY = gCenterY - 0.04 * H;
      showcaseSpanY = Math.max(gHeight * 2.15, 0.78 * H);
    } else if (garmentZone === 'lower_body') {
      boardTargetY = gCenterY;
      boardSpanY = Math.max(gHeight * 1.42, 0.62 * H);
      showcaseTargetY = gCenterY + 0.04 * H;
      showcaseSpanY = Math.max(gHeight * 1.65, 0.82 * H);
    } else {
      boardTargetY = minY + 0.52 * H;
      boardSpanY = 1.06 * H;
      showcaseTargetY = minY + 0.52 * H;
      showcaseSpanY = 1.08 * H;
    }

    return {
      garmentZone,
      H,
      minY,
      cx,
      cz,
      gMinY,
      gMaxY,
      gCenterY,
      gHeight,
      gWidth,
      boardTargetY,
      boardSpanY,
      showcaseTargetY,
      showcaseSpanY,
    };
  }

  /**
   * Pure deterministic analytical camera parameters for posture `p` at local progress `u in [0, 1]`.
   * Zero noisy per-frame bounding boxes -> rock-steady cinema framing!
   */
  _cameraSpecForPosture(posture, u, mode) {
    const prof = this.cameraProfile || {
      garmentZone: 'full_body', H: this.rig?.H || 1.72, minY: 0, cx: 0, cz: 0,
      boardTargetY: 0.90, boardSpanY: 1.75, showcaseTargetY: 0.90, showcaseSpanY: 1.80,
    };
    const H = prof.H;
    const pid = posture.id;
    const arch = Math.sin(clamp(u, 0, 1) * Math.PI); // Smooth 0 -> 1 -> 0 bell across posture peak

    let targetY = mode === 'five_map_board' ? prof.boardTargetY : prof.showcaseTargetY;
    let spanY = mode === 'five_map_board' ? prof.boardSpanY : prof.showcaseSpanY;
    let diagYawOffset = 0;
    let showcaseYaw = 0;
    let elevRatio = 0.04;
    let minHorizSpan = 0.52 * H;

    if (pid === '02' || pid === '03' || pid === '04') {
      showcaseYaw = pid === '04' ? 18 : 16;
      if (mode !== 'five_map_board' && prof.garmentZone === 'upper_body') {
        // Gently pull back in 3D showcase so runway stride legs are visible too
        spanY = Math.max(spanY, 0.94 * H);
        targetY = prof.minY + 0.53 * H;
      }
    } else if (pid === '05') {
      // Reach forward: mild zoom clearance for outstretched arms
      spanY *= 1.0 + 0.14 * arch;
      minHorizSpan = (0.52 + 0.24 * arch) * H;
      showcaseYaw = 28;
    } else if (pid === '06') {
      // Raise arms side (T-pose): smooth wide framing so full cuffs never clip
      spanY *= 1.0 + (prof.garmentZone === 'upper_body' ? 0.28 : 0.12) * arch;
      minHorizSpan = (0.52 + 0.56 * arch) * H;
      showcaseYaw = 0;
    } else if (pid === '07') {
      // Reach overhead: lift target smoothly + widen slightly so raised hands & garment stay 100% framed
      targetY += (prof.garmentZone === 'upper_body' ? 0.11 : 0.07) * H * arch;
      spanY *= 1.0 + (prof.garmentZone === 'upper_body' ? 0.34 : 0.16) * arch;
      minHorizSpan = (0.52 + 0.34 * arch) * H;
      showcaseYaw = 0;
    } else if (pid === '08') {
      // Sit & Stand: smooth 3/4 view + full leg clearance in showcase
      diagYawOffset = 24;
      showcaseYaw = 42;
      if (mode !== 'five_map_board' && prof.garmentZone === 'upper_body') {
        spanY = Math.max(spanY, 0.88 * H);
      }
      elevRatio = 0.06;
    } else if (pid === '09') {
      // Step Up: favor 3/4 view + leg context in showcase
      diagYawOffset = 22;
      showcaseYaw = 34;
      if (mode !== 'five_map_board' && prof.garmentZone === 'upper_body') {
        spanY = Math.max(spanY, 0.96 * H);
        targetY = prof.minY + 0.52 * H;
      }
    } else if (pid === '10') {
      // Torso Twist: crisp front-3/4 framing
      showcaseYaw = 10;
    }

    return { targetY, spanY, diagYawOffset, showcaseYaw, elevRatio, minHorizSpan };
  }

  /**
   * Compute pure analytical C2-smooth camera f(t) blending postureA -> postureB cleanly.
   */
  _computeCameraStateAt(tl, poseState, mode, panelSpec = null, aspectOverride = null) {
    const prof = this.cameraProfile;
    const H = prof?.H || this.rig?.H || 1.72;
    const a = this._cameraSpecForPosture(tl.postureA, tl.uA, mode);
    const b = this._cameraSpecForPosture(tl.postureB, tl.uB, mode);
    const w = tl.blendAlpha || 0;

    let targetY = a.targetY + (b.targetY - a.targetY) * w;
    const spanY = a.spanY + (b.spanY - a.spanY) * w;
    const diagYawOffset = a.diagYawOffset + (b.diagYawOffset - a.diagYawOffset) * w;
    const showcaseYaw = a.showcaseYaw + (b.showcaseYaw - a.showcaseYaw) * w;
    const elevRatio = a.elevRatio + (b.elevRatio - a.elevRatio) * w;
    const minHorizSpan = a.minHorizSpan + (b.minHorizSpan - a.minHorizSpan) * w;

    // Smoothly track pelvis vertical drop (critical for 08 SitStand) and root horizontal travel (02/03/04 Walk/Pivot)
    const rdx = poseState?.rootDelta?.[0] || 0;
    const rdz = poseState?.rootDelta?.[2] || 0;
    const pelvDy = poseState?.pelvisDeltaY || 0;

    const tx = (prof?.cx ?? 0) + rdx * 0.90;
    const ty = targetY + pelvDy * 0.88;
    const tz = (prof?.cz ?? 0) + rdz * 0.90;

    let yawDeg = 0;
    if (mode === 'five_map_board' && panelSpec) {
      yawDeg = panelSpec.key === 'front'
        ? 0
        : (panelSpec.key === 'side' ? 68 : panelSpec.yaw + diagYawOffset);
    } else if (mode === 'showcase_3d') {
      // Smooth continuous gentle orbit (pure function of t, zero jump at posture transitions!)
      const gentleOrbit = Math.sin(tl.t * 0.55) * 12;
      yawDeg = showcaseYaw + gentleOrbit;
    } else {
      // Interactive live auto-camera: clean front/3-4 hero framing
      yawDeg = showcaseYaw * 0.55;
    }

    const fovRad = ((this.adapter.getSceneContext()?.camera?.fov || 34) * Math.PI) / 180;
    const aspect = aspectOverride || Math.max(0.5, this.adapter.getSceneContext()?.camera?.aspect || 1.0);
    // Smooth continuous horizontal wide-arm clearance (C2 across posture transitions!)
    const horizSpanNeeded = Math.max(spanY * aspect, minHorizSpan);
    let effSpanY = Math.max(spanY, horizSpanNeeded / Math.max(0.6, aspect));
    // Live interactive stage has floating top/bottom toolbars; add vertical headroom so face & hem never overlap pills
    if (mode === 'live') {
      effSpanY *= 1.24;
    }
    const dist = (effSpanY * 0.56) / Math.tan(fovRad / 2);

    const yaw = (yawDeg * Math.PI) / 180;
    const camX = tx + Math.sin(yaw) * dist;
    const camY = ty + effSpanY * elevRatio;
    const camZ = tz + Math.cos(yaw) * dist;

    return {
      pos: [camX, camY, camZ],
      target: [tx, ty, tz],
      dist,
      yawDeg,
    };
  }

  /**
   * Apply camera position & target directly with ZERO OrbitControls damping drift.
   */
  _applyCameraExact(ctx, camState) {
    ctx.camera.position.set(camState.pos[0], camState.pos[1], camState.pos[2]);
    ctx.camera.up.set(0, 1, 0);
    ctx.camera.lookAt(camState.target[0], camState.target[1], camState.target[2]);
    ctx.camera.updateMatrixWorld(true);
    if (ctx.controls?.target) {
      ctx.controls.target.set(camState.target[0], camState.target[1], camState.target[2]);
    }
  }

  _applyAutoCamera(ctx, tl, mode, panelSpec = null, aspectOverride = null) {
    const camState = this._computeCameraStateAt(tl, this.lastPoseState, mode, panelSpec, aspectOverride);
    this._applyCameraExact(ctx, camState);
    return camState;
  }

  _getPostureById(id) {
    return (this.pack?.postures || []).find((p) => p.id === id) || null;
  }

  async _ensureRigBound() {
    const ctx = this.adapter.getSceneContext();
    if (!ctx || !ctx.pieceRecords || !ctx.pieceRecords.length) return false;

    // Auto-load avatar when entering posture mode so the model & garment move together
    if (ctx.ensureAvatarLoaded) {
      await ctx.ensureAvatarLoaded(true);
    }

    const avatarMeshes = [];
    if (ctx.avatarGroup) {
      ctx.avatarGroup.traverse((obj) => {
        if (obj.isMesh) avatarMeshes.push(obj);
      });
    }

    const bindKey = `${ctx.getGarmentTitle?.() || ''}:${ctx.pieceRecords.length}:${avatarMeshes.length}`;
    if (this.rigBoundForKey === bindKey && this.rig.calibrated) return true;

    this.rig.calibrate(avatarMeshes, ctx.pieceRecords);
    if (avatarMeshes.length) this.rig.bindAvatarMeshes(avatarMeshes);
    this.rig.bindGarmentPieces(ctx.pieceRecords, ctx.seamClusters);
    this.cameraProfile = this._buildAutoCameraProfile(ctx.pieceRecords);

    if (!this._controlsBound && ctx.controls?.addEventListener) {
      ctx.controls.addEventListener('start', () => {
        if (!this.isRecording && this.autoCameraOn) {
          this.setAutoCamera(false);
        }
      });
      this._controlsBound = true;
    }

    for (const rec of ctx.pieceRecords) {
      if (rec.mesh) rec.mesh.frustumCulled = false;
      if (rec.outlineLine) rec.outlineLine.frustumCulled = false;
    }

    this.rigBoundForKey = bindKey;
    return true;
  }

  _restoreRestPose() {
    const ctx = this.adapter.getSceneContext();
    if (!ctx) return;

    if (ctx.avatarGroup) {
      ctx.avatarGroup.traverse((obj) => {
        if (!obj.isMesh) return;
        const rp = obj.userData.__pvsRestPos;
        const rn = obj.userData.__pvsRestNorm;
        const pa = obj.geometry?.getAttribute('position');
        const na = obj.geometry?.getAttribute('normal');
        if (rp && pa && pa.array.length === rp.length) {
          pa.array.set(rp);
          pa.needsUpdate = true;
        }
        if (rn && na && na.array.length === rn.length) {
          na.array.set(rn);
          na.needsUpdate = true;
        }
      });
    }

    for (const rec of (ctx.pieceRecords || [])) {
      if (rec.liveWeldedPos && rec.weldedWorld3d) {
        rec.liveWeldedPos.set(rec.weldedWorld3d);
        ctx.syncPieceGeometry(rec);
      }
    }
    ctx.syncButtons?.();
    ctx.recomputeLiveDiagnostics?.(null);
    this.lastTelemetry = null;
    ctx.onPoseActiveChange?.(false);
    const grid = ctx.getFloorGrid?.();
    if (grid) grid.position.z = 0;
    ctx.requestRender();
  }

  async selectPosture(id, opts = {}) {
    await this._initPromise;
    const pid = String(id || '00').padStart(2, '0');
    const autoplay = opts.autoplay ?? false;

    if (pid === '00') {
      this.setPlaying(false);
      this.activePostureId = '00';
      this.normTime = 0;
      this._restoreRestPose();
      this._syncUI();
      return true;
    }

    const posture = this._getPostureById(pid);
    if (!posture) return false;

    const ok = await this._ensureRigBound();
    if (!ok) return false;

    const ctx = this.adapter.getSceneContext();
    ctx.onPoseActiveChange?.(true);

    this.activePostureId = pid;
    this.normTime = opts.startAt !== undefined
      ? clamp(opts.startAt, 0, 1)
      : (opts.normTime !== undefined ? clamp(opts.normTime, 0, 1) : (autoplay ? 0 : posture.peakNorm));
    if (opts.autoCamera !== false) this.setAutoCamera(true);
    this._applyCurrentFrame(true, this.autoCameraOn);
    this.setPlaying(autoplay);
    this._syncUI();
    return true;
  }

  seekNormalized(u) {
    if (this.activePostureId === '00') return;
    this.normTime = clamp(Number(u) || 0, 0, 1);
    this._applyCurrentFrame(true, this.autoCameraOn);
    this._syncUI();
  }

  async preparePreview() {
    await this._initPromise;
    return this._ensureRigBound();
  }

  applyPreviewFrame(tl, opts = {}) {
    if (!tl) return null;
    const ctx = this.adapter.getSceneContext();
    ctx?.onPoseActiveChange?.(true);
    this.timelineSec = tl.t;
    this.activePostureId = tl.activePosture.id;
    this.normTime = tl.activeU;
    this.lastTimelineEval = tl;
    const poseState = this._applyTimelineState(tl, opts.recomputeDiag !== false, opts.silent !== false);
    if (opts.applyCamera !== false && ctx) {
      this._applyAutoCamera(ctx, tl, opts.cameraMode || 'live', null, null);
    }
    return poseState;
  }

  resetPreview() {
    this.activePostureId = '00';
    this.normTime = 0;
    this.timelineSec = 0;
    this.lastTimelineEval = null;
    this._restoreRestPose();
  }

  /**
   * Pure deterministic f(t) evaluator across the continuous 10-posture timeline.
   * Identical `t` always produces identical pose, cloth vertices, diagnostics, and camera.
   */
  async evalAtTime(tSec, opts = {}) {
    await this._initPromise;
    const ok = await this._ensureRigBound();
    if (!ok) return null;
    const ctx = this.adapter.getSceneContext();
    const timeline = opts.timeline || this.defaultTimeline;
    const tl = this.evaluateTimeline(timeline, tSec);
    if (!tl) return null;

    ctx.onPoseActiveChange?.(true);
    this.timelineSec = tl.t;
    this.activePostureId = tl.activePosture.id;
    this.normTime = tl.activeU;
    this.lastTimelineEval = tl;

    const poseState = this._applyTimelineState(tl, opts.recomputeDiag !== false, opts.silent === true);
    let camState = null;
    if (opts.applyCamera !== false) {
      const camMode = opts.cameraMode || 'live';
      camState = this._applyAutoCamera(ctx, tl, camMode, opts.panelSpec || null, opts.aspectOverride || null);
    }
    if (!opts.silent) {
      this._syncUI();
      ctx.requestRender?.();
    }
    const firstPiece = ctx.pieceRecords?.[0]?.liveWeldedPos;
    const sampleVerts = firstPiece ? Array.from(firstPiece.subarray(0, Math.min(24, firstPiece.length))) : [];
    return {
      t: tl.t,
      totalSec: tl.totalSec,
      activePostureId: tl.activePosture.id,
      activeU: tl.activeU,
      blendAlpha: tl.blendAlpha,
      garmentZone: this.cameraProfile?.garmentZone || 'full_body',
      poseState,
      camera: camState,
      telemetry: this.lastTelemetry,
      sampleVerts,
    };
  }

  /**
   * Internal synchronous core of f(t): applies pose blend, cloth relaxation, geometry sync & live diagnostics.
   */
  _applyTimelineState(tl, recomputeDiag = true, silent = false) {
    const ctx = this.adapter.getSceneContext();
    if (!tl || !ctx || !this.rig?.calibrated) return null;

    const poseState = this.rig.evaluatePoseBlend(tl.postureA, tl.uA, tl.postureB, tl.uB, tl.blendAlpha);
    this.lastPoseState = poseState;

    // 1. Deform avatar meshes
    if (ctx.avatarGroup) {
      ctx.avatarGroup.traverse((obj) => {
        if (!obj.isMesh || !obj.userData.__pvsRestPos || !obj.userData.__pvsSkinIdx) return;
        const pa = obj.geometry.getAttribute('position');
        const na = obj.geometry.getAttribute('normal');
        this.rig.skinBuffer(
          obj.userData.__pvsRestPos,
          obj.userData.__pvsSkinIdx,
          obj.userData.__pvsSkinW,
          pa.array,
          obj.userData.__pvsRestNorm,
          na ? na.array : null
        );
        pa.needsUpdate = true;
        if (na) na.needsUpdate = true;
      });
    }

    // 2. Deform garment pieces via seam-locked DQS
    for (const rec of ctx.pieceRecords) {
      if (!rec.__pvsSkinIdx || !rec.weldedWorld3d || !rec.liveWeldedPos) continue;
      this.rig.skinBuffer(rec.weldedWorld3d, rec.__pvsSkinIdx, rec.__pvsSkinW, rec.liveWeldedPos);
    }

    // 3. Deterministic C1-smooth cloth relaxation f(livePos, t, swayStrength)
    if (this.clothPhysicsOn) {
      this.rig.relaxClothPieces(ctx.pieceRecords, ctx.seamClusters, tl.t, tl.swayStrength);
    } else {
      this.rig.sampleLiveAvatarClearance(ctx.pieceRecords);
    }

    // 4. Sync garment meshes, outlines & buttons
    for (const rec of ctx.pieceRecords) {
      ctx.syncPieceGeometry(rec);
    }
    ctx.syncButtons?.();

    // 5. Recompute live 5-map diagnostics on posed cloth
    if (recomputeDiag) {
      ctx.recomputeLiveDiagnostics?.({
        postureId: tl.activePosture.id,
        sourceFrame: poseState.sourceFrame,
        capsules: poseState.capsules,
      });
      this.lastTelemetry = ctx.getDiagnosticMetrics?.() || null;
      if (!silent) this._syncMetricReadout();
    }

    return poseState;
  }

  setPlaying(val) {
    const next = Boolean(val) && this.activePostureId !== '00';
    this.playing = next;
    if (this.els.btnPlay) {
      this.els.btnPlay.textContent = next ? '⏸ 暂停' : '▶ 播放';
      this.els.btnPlay.classList.toggle('is-active', next);
    }
    this._syncPlaybackFrame();
  }

  _syncPlaybackFrame = () => {
    if (this.playing && !document.hidden) {
      if (this.rafId === null) {
        this.lastRafMs = performance.now();
        this.rafId = requestAnimationFrame(this._tick);
      }
    } else if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  };

  _tick = () => {
    this.rafId = null;
    if (!this.playing || document.hidden) return;
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastRafMs) / 1000));
    this.lastRafMs = now;

    this.frameCounter++;
    const updateDiag = (this.frameCounter % 2 === 0);

    if (this.cycleAll && this.defaultTimeline) {
      // Smooth continuous f(t) playback across all 10 postures with C2 crossfades
      const prevId = this.activePostureId;
      this.timelineSec = (this.timelineSec + dt * this.speed) % this.defaultTimeline.totalSec;
      const tl = this.evaluateTimeline(this.defaultTimeline, this.timelineSec);
      if (tl) {
        this.activePostureId = tl.activePosture.id;
        this.normTime = tl.activeU;
        this.lastTimelineEval = tl;
        this._applyTimelineState(tl, updateDiag, false);
        const ctx = this.adapter.getSceneContext();
        if (this.autoCameraOn && ctx) {
          this._applyAutoCamera(ctx, tl, 'live', null);
        }
        ctx?.requestRender?.();
        if (prevId !== this.activePostureId) this._syncUI();
        else this._syncTimeReadout();
      }
      this.rafId = requestAnimationFrame(this._tick);
      return;
    }

    const posture = this._getPostureById(this.activePostureId);
    if (!posture) {
      this.setPlaying(false);
      return;
    }

    const dur = Math.max(1.4, posture.durationSec || 3.2);
    this.normTime = (this.normTime + (dt * this.speed) / dur) % 1.0;
    this._applyCurrentFrame(updateDiag, this.autoCameraOn);
    this._syncTimeReadout();
    this.rafId = requestAnimationFrame(this._tick);
  };

  _applyCurrentFrame(recomputeDiag = true, applyCam = false) {
    const posture = this._getPostureById(this.activePostureId);
    const ctx = this.adapter.getSceneContext();
    if (!posture || !ctx || !this.rig?.calibrated) return null;

    const u = smoothMotionEase(this.normTime);
    const tLocal = this.normTime * (posture.durationSec || 3.2);
    const isWalk = posture.id === '02' || posture.id === '03' || posture.id === '04';
    const tl = {
      t: tLocal,
      totalSec: posture.durationSec || 3.2,
      totalNorm: this.normTime,
      activeIdx: Math.max(0, (this.pack?.postures || []).findIndex((p) => p.id === posture.id)),
      activePosture: posture,
      activeU: this.normTime,
      easedU: u,
      postureA: posture,
      uA: u,
      postureB: posture,
      uB: u,
      blendAlpha: 0,
      swayStrength: isWalk ? 1.0 : 0.0,
      postureCount: (this.pack?.postures || []).length || 10,
    };
    this.lastTimelineEval = tl;
    const poseState = this._applyTimelineState(tl, recomputeDiag, false);
    if (applyCam) {
      this._applyAutoCamera(ctx, tl, 'live', null);
    }
    ctx.requestRender();
    return poseState;
  }

  _syncUI() {
    for (const pill of this.els.pills || []) {
      pill.classList.toggle('is-active', pill.dataset.posture === this.activePostureId);
    }
    const posture = this._getPostureById(this.activePostureId);
    if (this.els.focus) {
      this.els.focus.textContent = posture
        ? `${posture.id} ${posture.labelZh}（${posture.labelEn}）· ${posture.focusZh}`
        : '原始静态仿真姿势 · 点击 01–10 切换动态姿势，或一键录制十姿势视频';
    }
    if (this.els.mPose) {
      this.els.mPose.textContent = posture ? `${posture.id} ${posture.labelZh}` : '00 原始静态';
    }
    this._syncTimeReadout();
    this._syncMetricReadout();
  }

  _syncTimeReadout() {
    const posture = this._getPostureById(this.activePostureId);
    if (this.els.scrub) {
      if (this.cycleAll && this.defaultTimeline) {
        this.els.scrub.value = String(Math.round((this.timelineSec / Math.max(1e-6, this.defaultTimeline.totalSec)) * 1000));
      } else {
        this.els.scrub.value = String(Math.round(this.normTime * 1000));
      }
    }
    if (this.els.time) {
      if (!posture) {
        this.els.time.textContent = '静态基准';
      } else if (this.cycleAll && this.defaultTimeline) {
        this.els.time.textContent = `f(t) ${this.timelineSec.toFixed(2)}s / ${this.defaultTimeline.totalSec.toFixed(1)}s`;
      } else {
        const curF = Math.round(this.normTime * (posture.sourceFrames - 1));
        const sec = (this.normTime * (posture.durationSec || 3.5)).toFixed(2);
        this.els.time.textContent = `${String(curF).padStart(3, '0')} / ${String(posture.sourceFrames - 1).padStart(3, '0')} · ${sec}s`;
      }
    }
  }

  _syncMetricReadout() {
    const m = this.lastTelemetry;
    if (!m) {
      if (this.els.mStrain) this.els.mStrain.textContent = '—';
      if (this.els.mStress) this.els.mStress.textContent = '—';
      if (this.els.mFold) this.els.mFold.textContent = '—';
      return;
    }
    if (this.els.mStrain && Number.isFinite(m.strainP95Pct)) {
      this.els.mStrain.textContent = `${m.strainP95Pct.toFixed(1)}%`;
    }
    if (this.els.mStress && Number.isFinite(m.stressP95Kpa)) {
      this.els.mStress.textContent = `${m.stressP95Kpa.toFixed(1)} kPa`;
    }
    if (this.els.mFold && Number.isFinite(m.wrinkleP95Deg)) {
      this.els.mFold.textContent = `${m.wrinkleP95Deg.toFixed(1)}°`;
    }
  }

  _setRecHud(visible, text = '', pct = 0) {
    if (!this.els.recHud) return;
    this.els.recHud.classList.toggle('hidden', !visible);
    if (this.els.recText) this.els.recText.textContent = text;
    if (this.els.recBar) this.els.recBar.style.width = `${clamp(pct, 0, 100)}%`;
  }

  _setRecordButtonsDisabled(disabled) {
    if (this.els.btnRecFiveMap) this.els.btnRecFiveMap.disabled = disabled;
    if (this.els.btnRecShowcase) this.els.btnRecShowcase.disabled = disabled;
  }

  _drawLegendBar(ctx2d, colors, x, y, w, h) {
    const grad = ctx2d.createLinearGradient(x, y, x + w, y);
    const n = colors.length;
    for (let i = 0; i < n; i++) {
      grad.addColorStop(i / Math.max(1, n - 1), colors[i]);
    }
    ctx2d.fillStyle = grad;
    ctx2d.fillRect(x, y, w, h);
  }

  _drawRoundedRect(ctx2d, x, y, w, h, r) {
    ctx2d.beginPath();
    ctx2d.moveTo(x + r, y);
    ctx2d.arcTo(x + w, y, x + w, y + h, r);
    ctx2d.arcTo(x + w, y + h, x, y + h, r);
    ctx2d.arcTo(x, y + h, x, y, r);
    ctx2d.arcTo(x, y, x + w, y, r);
    ctx2d.closePath();
  }

  /**
   * Render one zero-flicker synchronous frame of the 1600x900 6-panel 5-map diagnostic board at exact time t.
   */
  _renderFiveMapBoardFrameSync(ctx, boardCtx, W, H, tl, poseState) {
    const glCanvas = ctx.renderer.domElement;
    const garmentName = ctx.getGarmentTitle?.() || '成衣样衣';
    const posture = tl.activePosture;
    const postureIdx = tl.activeIdx;
    const u = tl.activeU;

    // Dark studio canvas background
    boardCtx.fillStyle = '#0e141c';
    boardCtx.fillRect(0, 0, W, H);

    // Header bar
    boardCtx.fillStyle = '#182433';
    this._drawRoundedRect(boardCtx, 36, 20, 62, 46, 10);
    boardCtx.fill();
    boardCtx.fillStyle = '#38bdf8';
    boardCtx.font = '700 28px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    boardCtx.textAlign = 'center';
    boardCtx.fillText(posture.id, 67, 53);

    boardCtx.textAlign = 'left';
    boardCtx.fillStyle = '#f1f5f9';
    boardCtx.font = '700 32px "PingFang SC", "Noto Sans SC", -apple-system, sans-serif';
    boardCtx.fillText(posture.labelZh, 112, 52);

    boardCtx.fillStyle = '#8fa4bd';
    boardCtx.font = '500 17px "PingFang SC", "Noto Sans SC", -apple-system, sans-serif';
    boardCtx.fillText(`${posture.labelEn}  ·  ${posture.focusZh}`, 112, 82);

    // Top-right garment + continuous f(t) clock
    boardCtx.textAlign = 'right';
    boardCtx.fillStyle = '#7dd3fc';
    boardCtx.font = '600 20px ui-monospace, SFMono-Regular, Menlo, monospace';
    boardCtx.fillText(`f(t)  ${tl.t.toFixed(2)} s / ${tl.totalSec.toFixed(1)} s`, W - 38, 46);

    boardCtx.fillStyle = '#9db1c7';
    boardCtx.font = '500 16px "PingFang SC", "Noto Sans SC", -apple-system, sans-serif';
    boardCtx.fillText(`${garmentName}  ·  ${this.engineName} Lite Viewer`, W - 38, 76);

    // 6-panel definitions: Top row (Front Textured, Stress, Strain), Bottom row (Pressure, Wrinkle, Side Textured)
    const stressScaleLabel = this.engineName === 'CLO3D' ? '0–100 kPa' : '0–40 kPa';
    const zone = this.cameraProfile?.garmentZone;
    const frontTitle = zone === 'lower_body' ? '正面下装' : (zone === 'upper_body' ? '正面上身' : '正面全身');
    const sideTitle = zone === 'lower_body' ? '右侧下装' : (zone === 'upper_body' ? '右侧上身' : '右侧全身');
    const panels = [
      { key: 'front', title: frontTitle, mode: 'textured', yaw: 0, scale: '' },
      { key: 'stress', title: '面料应力', mode: 'stress', yaw: 14, scale: stressScaleLabel },
      { key: 'strain', title: '面料应变', mode: 'strain', yaw: 14, scale: '100–120%' },
      { key: 'pressure', title: '接触压力', mode: 'pressure', yaw: -14, scale: '0–5 kPa' },
      { key: 'wrinkle', title: '褶皱折角', mode: 'wrinkle', yaw: 14, scale: '0–45°+' },
      { key: 'side', title: sideTitle, mode: 'textured', yaw: 68, scale: '' },
    ];

    const cardW = 496;
    const cardH = 342;
    const gapX = 20;
    const gapY = 18;
    const startX = 36;
    const startY = 104;
    const imgW = cardW - 20;
    const imgH = cardH - 50;
    const panelAR = imgW / imgH;

    for (let idx = 0; idx < panels.length; idx++) {
      const p = panels[idx];
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      const x = startX + col * (cardW + gapX);
      const y = startY + row * (cardH + gapY);

      boardCtx.fillStyle = '#151e29';
      boardCtx.strokeStyle = '#29384a';
      boardCtx.lineWidth = 1.5;
      this._drawRoundedRect(boardCtx, x, y, cardW, cardH, 12);
      boardCtx.fill();
      boardCtx.stroke();

      // 100% synchronous mode switch + exact analytical camera f(t) + direct render (zero await, zero damping, zero flicker!)
      if (ctx.setShadeModeSync) ctx.setShadeModeSync(p.mode);
      const camState = this._computeCameraStateAt(tl, poseState, 'five_map_board', p, panelAR);
      this._applyCameraExact(ctx, camState);
      if (ctx.renderDirect) ctx.renderDirect();
      else ctx.renderer.render(ctx.scene, ctx.camera);

      // Draw exact-aspect supersampled WebGL snapshot cleanly into panel rect
      const imgX = x + 10;
      const imgY = y + 40;
      boardCtx.save();
      this._drawRoundedRect(boardCtx, imgX, imgY, imgW, imgH, 8);
      boardCtx.clip();
      boardCtx.drawImage(glCanvas, 0, 0, glCanvas.width, glCanvas.height, imgX, imgY, imgW, imgH);
      boardCtx.restore();

      // Panel title + legend bar
      boardCtx.textAlign = 'left';
      boardCtx.fillStyle = '#e8eff7';
      boardCtx.font = '600 18px "PingFang SC", "Noto Sans SC", -apple-system, sans-serif';
      boardCtx.fillText(p.title, x + 14, y + 27);

      if (p.scale && BOARD_RAMPS[p.key]) {
        this._drawLegendBar(boardCtx, BOARD_RAMPS[p.key], x + cardW - 210, y + 16, 108, 9);
        boardCtx.textAlign = 'right';
        boardCtx.fillStyle = '#a9bdd1';
        boardCtx.font = '500 13px ui-monospace, SFMono-Regular, Menlo, monospace';
        boardCtx.fillText(p.scale, x + cardW - 14, y + 25);
      }
    }

    // Bottom telemetry + continuous 10-posture progress bar
    const metrics = ctx.getDiagnosticMetrics?.() || {};
    const barY = 824;
    const segGap = 6;
    const totalW = W - 72;
    const segCount = Math.max(1, tl.postureCount || 10);
    const segW = (totalW - segGap * (segCount - 1)) / segCount;
    for (let k = 0; k < segCount; k++) {
      const sx = 36 + k * (segW + segGap);
      boardCtx.fillStyle = k < postureIdx ? '#34d399' : (k === postureIdx ? '#1e3a5f' : '#1d2734');
      this._drawRoundedRect(boardCtx, sx, barY, segW, 7, 3.5);
      boardCtx.fill();
      if (k === postureIdx) {
        boardCtx.fillStyle = '#38bdf8';
        this._drawRoundedRect(boardCtx, sx, barY, Math.max(6, segW * u), 7, 3.5);
        boardCtx.fill();
      }
    }

    const strainStr = Number.isFinite(metrics.strainP95Pct) ? `${metrics.strainP95Pct.toFixed(1)}%` : '—';
    const stressStr = Number.isFinite(metrics.stressP95Kpa) ? `${metrics.stressP95Kpa.toFixed(1)} kPa` : '—';
    const pressStr = Number.isFinite(metrics.pressureP95Kpa) ? `${metrics.pressureP95Kpa.toFixed(2)} kPa` : '—';
    const foldStr = Number.isFinite(metrics.wrinkleP95Deg) ? `${metrics.wrinkleP95Deg.toFixed(1)}°` : '—';
    const tightStr = Number.isFinite(metrics.fitTightPct) ? `${metrics.fitTightPct.toFixed(1)}%` : '—';

    boardCtx.textAlign = 'left';
    boardCtx.fillStyle = '#cde1f2';
    boardCtx.font = '600 17px "PingFang SC", "Noto Sans SC", ui-monospace, sans-serif';
    boardCtx.fillText(
      `应变 P95 ${strainStr}   ·   应力 P95 ${stressStr}   ·   接触压力 P95 ${pressStr}   ·   折角 P95 ${foldStr}   ·   偏紧区 ${tightStr}`,
      36,
      868
    );

    boardCtx.textAlign = 'right';
    boardCtx.fillStyle = '#7e93ab';
    boardCtx.font = '500 14px "PingFang SC", "Noto Sans SC", -apple-system, sans-serif';
    boardCtx.fillText('连续 f(t) 实时 10 姿势预览 · 非离线全量求解', W - 36, 868);

    return metrics;
  }

  /**
   * Render one zero-flicker synchronous frame of the 1280x720 Screen-Studio 3D Showcase Reel at exact time t.
   */
  _renderShowcaseFrameSync(ctx, boardCtx, W, H, tl, poseState) {
    const glCanvas = ctx.renderer.domElement;
    const garmentName = ctx.getGarmentTitle?.() || '成衣样衣';
    const posture = tl.activePosture;
    const postureIdx = tl.activeIdx;
    const u = tl.activeU;

    const bgGrad = boardCtx.createLinearGradient(0, 0, W, H);
    bgGrad.addColorStop(0, '#101723');
    bgGrad.addColorStop(1, '#1a2436');
    boardCtx.fillStyle = bgGrad;
    boardCtx.fillRect(0, 0, W, H);

    const padX = 28, padTop = 22, padBot = 74;
    const fw = W - padX * 2;
    const fh = H - padTop - padBot;
    const showcaseAR = fw / fh;

    const camState = this._computeCameraStateAt(tl, poseState, 'showcase_3d', null, showcaseAR);
    this._applyCameraExact(ctx, camState);
    if (ctx.renderDirect) ctx.renderDirect();
    else ctx.renderer.render(ctx.scene, ctx.camera);

    boardCtx.save();
    boardCtx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    boardCtx.shadowBlur = 24;
    boardCtx.fillStyle = '#101723';
    this._drawRoundedRect(boardCtx, padX, padTop, fw, fh, 16);
    boardCtx.fill();
    boardCtx.restore();

    boardCtx.save();
    this._drawRoundedRect(boardCtx, padX, padTop, fw, fh, 16);
    boardCtx.clip();
    boardCtx.drawImage(glCanvas, 0, 0, glCanvas.width, glCanvas.height, padX, padTop, fw, fh);
    boardCtx.restore();

    // Top-left Posture Overlay Pill
    boardCtx.fillStyle = 'rgba(13, 19, 29, 0.84)';
    this._drawRoundedRect(boardCtx, padX + 18, padTop + 18, 390, 68, 12);
    boardCtx.fill();
    boardCtx.strokeStyle = 'rgba(255,255,255,0.14)';
    boardCtx.lineWidth = 1;
    boardCtx.stroke();

    boardCtx.fillStyle = '#38bdf8';
    boardCtx.font = '700 24px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    boardCtx.textAlign = 'left';
    boardCtx.fillText(posture.id, padX + 34, padTop + 50);

    boardCtx.fillStyle = '#f8fafc';
    boardCtx.font = '700 22px "PingFang SC", "Noto Sans SC", sans-serif';
    boardCtx.fillText(posture.labelZh, padX + 76, padTop + 48);

    boardCtx.fillStyle = '#9bb0c9';
    boardCtx.font = '500 13px "PingFang SC", "Noto Sans SC", sans-serif';
    boardCtx.fillText(posture.focusZh.slice(0, 28), padX + 34, padTop + 73);

    // Top-right telemetry pill
    const metrics = ctx.getDiagnosticMetrics?.() || {};
    boardCtx.fillStyle = 'rgba(13, 19, 29, 0.84)';
    this._drawRoundedRect(boardCtx, padX + fw - 270, padTop + 18, 252, 56, 12);
    boardCtx.fill();
    boardCtx.textAlign = 'right';
    boardCtx.fillStyle = '#7dd3fc';
    boardCtx.font = '600 16px ui-monospace, SFMono-Regular, Menlo, monospace';
    boardCtx.fillText(`f(t) ${tl.t.toFixed(2)}s / ${tl.totalSec.toFixed(1)}s`, padX + fw - 32, padTop + 43);
    boardCtx.fillStyle = '#cbd5e1';
    boardCtx.font = '500 13px "PingFang SC", "Noto Sans SC", sans-serif';
    const strainStr = Number.isFinite(metrics.strainP95Pct) ? `应变P95 ${metrics.strainP95Pct.toFixed(1)}%` : '';
    const stressStr = Number.isFinite(metrics.stressP95Kpa) ? `应力P95 ${metrics.stressP95Kpa.toFixed(1)}kPa` : '';
    boardCtx.fillText([garmentName.slice(0, 14), strainStr, stressStr].filter(Boolean).join(' · '), padX + fw - 32, padTop + 64);

    // Bottom 10-posture chapter bar
    const barY = H - 48;
    const totalW = W - padX * 2;
    const segGap = 6;
    const segCount = Math.max(1, tl.postureCount || 10);
    const segW = (totalW - segGap * (segCount - 1)) / segCount;
    for (let k = 0; k < segCount; k++) {
      const sx = padX + k * (segW + segGap);
      boardCtx.fillStyle = k < postureIdx ? '#34d399' : (k === postureIdx ? '#1e3a5f' : '#253244');
      this._drawRoundedRect(boardCtx, sx, barY, segW, 6, 3);
      boardCtx.fill();
      if (k === postureIdx) {
        boardCtx.fillStyle = '#38bdf8';
        this._drawRoundedRect(boardCtx, sx, barY, Math.max(6, segW * u), 6, 3);
        boardCtx.fill();
      }
      const pItem = tl.segments?.[k]?.posture || this.pack.postures[k];
      if (pItem) {
        boardCtx.textAlign = 'center';
        boardCtx.fillStyle = k === postureIdx ? '#f8fafc' : '#7f93ac';
        boardCtx.font = k === postureIdx
          ? '600 12px "PingFang SC", "Noto Sans SC", sans-serif'
          : '500 11px "PingFang SC", "Noto Sans SC", sans-serif';
        boardCtx.fillText(`${pItem.id} ${SHORT_LABELS[pItem.id] || pItem.labelZh}`, sx + segW * 0.5, barY + 24);
      }
    }

    return metrics;
  }

  /**
   * Record all 10 postures as a pure deterministic function of time f(t), t = frameIdx / fps,
   * with C2 crossfades, garment-aware auto-camera, and zero flicker (locked rAF, zero damping, exact aspect).
   */
  async recordTenPosturesVideo(opts = {}) {
    await this._initPromise;
    if (this.isRecording) return null;

    const ok = await this._ensureRigBound();
    if (!ok) return null;

    const ctx = this.adapter.getSceneContext();
    const mode = opts.mode || 'five_map_board';
    const speedPreset = (opts.speedPreset || window.__LITE_VIEWER_CONFIG__?.config?.options?.video_speed || 'fast').toLowerCase();
    const speedTable = {
      fast: { fps: 20, secPerPosture: 1.4, jpegQuality: 0.84, batchSize: 10, panelScale: 0.75, diagStride: 2 },
      balanced: { fps: 24, secPerPosture: 1.6, jpegQuality: 0.88, batchSize: 8, panelScale: 0.88, diagStride: 1 },
      cinema: { fps: 24, secPerPosture: 2.0, jpegQuality: 0.94, batchSize: 6, panelScale: 1.0, diagStride: 1 },
    };
    const sp = speedTable[speedPreset] || speedTable.fast;
    const fps = opts.fps || sp.fps;
    const postureList = Array.isArray(opts.postureIds) && opts.postureIds.length
      ? this.pack.postures.filter((p) => opts.postureIds.includes(p.id))
      : this.pack.postures;

    // Fast/Balanced/Cinema deterministic f(t) timeline
    const timeline = this.buildTimeline(postureList, {
      fps,
      secPerPosture: opts.secPerPosture ? Number(opts.secPerPosture) : sp.secPerPosture,
      framesPerPosture: opts.framesPerPosture ? Number(opts.framesPerPosture) : undefined,
      blendSec: opts.blendSec !== undefined ? Number(opts.blendSec) : undefined,
    });
    const totalFrames = Math.max(1, Math.round(timeline.totalSec * fps));

    const W = mode === 'five_map_board' ? 1600 : 1280;
    const H = mode === 'five_map_board' ? 900 : 720;

    this.isRecording = true;
    this.abortRequested = false;
    this.setPlaying(false);
    this._setRecordButtonsDisabled(true);

    // Save scene, renderer, camera, damping, grid, background & posture state for clean restore
    const savedCamPos = ctx.camera.position.clone();
    const savedTarget = ctx.controls.target.clone();
    const savedDamping = ctx.controls.enableDamping;
    const savedShade = ctx.getShadeMode();
    const savedPosture = this.activePostureId;
    const savedNormTime = this.normTime;
    const savedBg = ctx.scene.background;
    const grid = ctx.getFloorGrid?.();
    const savedGridVis = grid ? grid.visible : true;
    const savedPixelRatio = ctx.renderer.getPixelRatio();

    const boardCanvas = document.createElement('canvas');
    boardCanvas.width = W;
    boardCanvas.height = H;
    const boardCtx = boardCanvas.getContext('2d');

    const garmentName = ctx.getGarmentTitle?.() || 'garment';
    const filename = `${garmentName}_${mode === 'five_map_board' ? '10postures_5maps' : '10postures_3d'}.mp4`;
    const useServerFfmpeg = Boolean(this.serverCaps?.ffmpeg) && !window.__CLO_BAKED__;

    let sessionId = null;
    let mediaRecorder = null;
    let mediaChunks = [];

    // Per-posture telemetry accumulators
    const chapterStats = timeline.segments.map((seg) => ({
      id: seg.posture.id,
      code: seg.posture.code,
      labelZh: seg.posture.labelZh,
      labelEn: seg.posture.labelEn,
      focusZh: seg.posture.focusZh,
      startSec: +seg.startSec.toFixed(3),
      frames: 0,
      peakStrainPct: 0,
      peakStressKpa: 0,
      peakPressureKpa: 0,
      p95FoldDeg: 0,
      fitTightPct: 0,
    }));

    try {
      ctx.onPoseActiveChange?.(true);

      // Lock background rAF + disable OrbitControls damping + hide moire floor grid + set crisp solid studio background
      ctx.setRecordingMode?.(true);
      ctx.controls.enableDamping = false;
      if (grid) grid.visible = false;
      ctx.scene.background = new THREE.Color(mode === 'five_map_board' ? 0x151e29 : 0x101723);

      // Pre-ensure pressure/airgap buffers are initialized before entering tight synchronous loop
      if (mode === 'five_map_board') {
        const initTl = this.evaluateTimeline(timeline, 0);
        this._applyTimelineState(initTl, true, true);
      }

      // Render WebGL at exact aspect ratio scaled by speedPreset (fast cuts 44% GPU fill while keeping crisp CFR output)
      const baseGlW = mode === 'five_map_board' ? 952 : 1224;
      const baseGlH = mode === 'five_map_board' ? 584 : 624;
      const glW = Math.max(320, Math.round((baseGlW * sp.panelScale) / 2) * 2);
      const glH = Math.max(240, Math.round((baseGlH * sp.panelScale) / 2) * 2);
      ctx.renderer.setPixelRatio(1);
      ctx.camera.aspect = glW / glH;
      ctx.camera.updateProjectionMatrix();
      ctx.renderer.setSize(glW, glH, false);

      const useBatchedUpload = Boolean(this.serverCaps?.batchedUpload);
      let pendingBatch = [];
      let inFlightUpload = Promise.resolve();

      const flushBatch = () => {
        if (!pendingBatch.length || !sessionId) return;
        const chunks = pendingBatch;
        pendingBatch = [];
        inFlightUpload = inFlightUpload.then(async () => {
          const totalBytes = chunks.reduce((acc, b) => acc + 4 + b.byteLength, 0);
          const packed = new Uint8Array(totalBytes);
          const dv = new DataView(packed.buffer);
          let off = 0;
          for (const buf of chunks) {
            dv.setUint32(off, buf.byteLength, false);
            off += 4;
            packed.set(new Uint8Array(buf), off);
            off += buf.byteLength;
          }
          const frRes = await fetch(`/api/video/frames_batch?session=${encodeURIComponent(sessionId)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: packed,
          });
          if (!frRes.ok) {
            const errBody = await frRes.text();
            throw new Error(`Batch upload failed: ${errBody}`);
          }
        });
      };

      if (useServerFfmpeg) {
        const res = await fetch('/api/video/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            width: W,
            height: H,
            fps,
            filename,
            mode,
            garmentName,
            engine: this.engineName,
            frameFormat: 'jpeg',
            speedPreset,
            exactSize: true,
          }),
        });
        const startJson = await res.json();
        if (!res.ok || !startJson.ok) throw new Error(startJson.error || 'Video session start failed');
        sessionId = startJson.sessionId;
      } else {
        const stream = boardCanvas.captureStream(fps);
        const mime = MediaRecorder.isTypeSupported('video/mp4;codecs=avc1')
          ? 'video/mp4;codecs=avc1'
          : MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
            ? 'video/webm;codecs=vp9'
            : 'video/webm';
        mediaRecorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000 });
        mediaRecorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) mediaChunks.push(ev.data);
        };
        mediaRecorder.start(200);
      }

      // Pure f(t) deterministic frame loop: frame[f] = render(f(f / fps))
      let frameIdx = 0;
      for (let f = 0; f < totalFrames; f++) {
        if (this.abortRequested) break;
        const t = f / fps;
        const tl = this.evaluateTimeline(timeline, t);
        this.timelineSec = t;
        this.activePostureId = tl.activePosture.id;
        this.normTime = tl.activeU;
        this.lastTimelineEval = tl;

        const needDiag = mode === 'five_map_board' || f === 0 || (f % sp.diagStride === 0);
        const poseState = this._applyTimelineState(tl, needDiag, true);
        const m = mode === 'five_map_board'
          ? this._renderFiveMapBoardFrameSync(ctx, boardCtx, W, H, tl, poseState)
          : this._renderShowcaseFrameSync(ctx, boardCtx, W, H, tl, poseState);

        const cs = chapterStats[tl.activeIdx];
        if (cs) {
          cs.frames++;
          if (m) {
            if (Number.isFinite(m.strainP95Pct)) cs.peakStrainPct = Math.max(cs.peakStrainPct, m.strainP95Pct);
            if (Number.isFinite(m.stressP95Kpa)) cs.peakStressKpa = Math.max(cs.peakStressKpa, m.stressP95Kpa);
            if (Number.isFinite(m.pressureP95Kpa)) cs.peakPressureKpa = Math.max(cs.peakPressureKpa, m.pressureP95Kpa);
            if (Number.isFinite(m.wrinkleP95Deg)) cs.p95FoldDeg = Math.max(cs.p95FoldDeg, m.wrinkleP95Deg);
            if (Number.isFinite(m.fitTightPct)) cs.fitTightPct = Math.max(cs.fitTightPct, m.fitTightPct);
          }
        }

        frameIdx++;
        if (f % 4 === 0 || f === totalFrames - 1) {
          const pct = (frameIdx / totalFrames) * 100;
          this._setRecHud(
            true,
            `f(t) 极速录制${mode === 'five_map_board' ? '五图' : '3D'} [${speedPreset}] · ${tl.activePosture.id} ${tl.activePosture.labelZh} (${frameIdx}/${totalFrames})`,
            pct
          );
        }

        if (useServerFfmpeg && sessionId) {
          const jpegBlob = await new Promise((resolve) => boardCanvas.toBlob(resolve, 'image/jpeg', sp.jpegQuality));
          if (useBatchedUpload) {
            pendingBatch.push(await jpegBlob.arrayBuffer());
            if (pendingBatch.length >= sp.batchSize) {
              await inFlightUpload;
              flushBatch();
            }
          } else {
            const frRes = await fetch(`/api/video/frame?session=${encodeURIComponent(sessionId)}`, {
              method: 'POST',
              headers: { 'Content-Type': 'image/jpeg' },
              body: jpegBlob,
            });
            if (!frRes.ok) {
              const errBody = await frRes.text();
              throw new Error(`Frame ${frameIdx} failed: ${errBody}`);
            }
          }
        } else {
          await new Promise((r) => setTimeout(r, Math.round(1000 / fps)));
        }
      }
      if (useServerFfmpeg && sessionId && useBatchedUpload) {
        flushBatch();
        await inFlightUpload;
      }

      const chapters = chapterStats.map((c) => ({
        ...c,
        peakStrainPct: +c.peakStrainPct.toFixed(1),
        peakStressKpa: +c.peakStressKpa.toFixed(1),
        peakPressureKpa: +c.peakPressureKpa.toFixed(2),
        p95FoldDeg: +c.p95FoldDeg.toFixed(1),
        fitTightPct: +c.fitTightPct.toFixed(1),
      }));
      const postureMetricsSummary = {};
      for (const c of chapters) postureMetricsSummary[c.id] = c;

      if (this.abortRequested) {
        if (sessionId) {
          await fetch(`/api/video/abort?session=${encodeURIComponent(sessionId)}`, { method: 'POST' }).catch(() => {});
        }
        if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
        return null;
      }

      this._setRecHud(true, '正在封装 H.264 MP4 并用 ffprobe 校验…', 99);

      let result = null;
      if (useServerFfmpeg && sessionId) {
        const finRes = await fetch(`/api/video/finish?session=${encodeURIComponent(sessionId)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chapters,
            metrics: {
              engine: this.engineName,
              garmentName,
              mode,
              garmentZone: this.cameraProfile?.garmentZone || 'full_body',
              timelineSec: +timeline.totalSec.toFixed(3),
              blendSec: +timeline.blendSec.toFixed(3),
              postureCount: chapters.length,
              postures: postureMetricsSummary,
            },
          }),
        });
        result = await finRes.json();
        if (!finRes.ok || !result.ok) throw new Error(result.error || 'Video finalize failed');
      } else if (mediaRecorder) {
        await new Promise((resolve) => {
          mediaRecorder.onstop = resolve;
          mediaRecorder.stop();
        });
        const ext = mediaRecorder.mimeType.includes('mp4') ? 'mp4' : 'webm';
        const blob = new Blob(mediaChunks, { type: mediaRecorder.mimeType || 'video/webm' });
        const blobUrl = URL.createObjectURL(blob);
        result = {
          ok: true,
          videoId: `offline_${Date.now()}`,
          filename: filename.replace(/\.mp4$/i, `.${ext}`),
          downloadUrl: blobUrl,
          sizeBytes: blob.size,
          frames: frameIdx,
          fps,
          width: W,
          height: H,
          durationSec: +(frameIdx / fps).toFixed(2),
          codec: ext === 'mp4' ? 'h264' : 'vp8/vp9',
          pixFmt: 'yuv420p',
          mode,
          garmentName,
          engine: this.engineName,
          chapters,
          metrics: { postures: postureMetricsSummary },
        };
      }

      this.lastVideoResult = result;
      if (opts.openModal !== false && result) {
        this._openVideoModal(result);
      }
      return result;
    } catch (err) {
      console.error('recordTenPosturesVideo error:', err);
      if (sessionId) {
        await fetch(`/api/video/abort?session=${encodeURIComponent(sessionId)}`, { method: 'POST' }).catch(() => {});
      }
      alert(`视频录制失败：${err.message}`);
      return null;
    } finally {
      // Restore renderer, background, floor grid, damping, camera, shade mode & posture cleanly
      ctx.scene.background = savedBg;
      if (grid) grid.visible = savedGridVis;
      ctx.renderer.setPixelRatio(savedPixelRatio);
      ctx.controls.enableDamping = savedDamping;
      ctx.setRecordingMode?.(false);
      ctx.restoreViewportSize?.();
      await ctx.setShadeMode(savedShade);
      ctx.camera.position.copy(savedCamPos);
      ctx.controls.target.copy(savedTarget);
      ctx.controls.update();
      if (savedPosture === '00') {
        this.activePostureId = '00';
        this.normTime = 0;
        this._restoreRestPose();
      } else {
        this.activePostureId = savedPosture;
        this.normTime = savedNormTime;
        this._applyCurrentFrame(true, false);
      }
      ctx.renderNow();
      this._syncUI();
      this._setRecHud(false);
      this._setRecordButtonsDisabled(false);
      this.isRecording = false;
    }
  }

  /**
   * Free-form live stage recording (Start / Stop).
   */
  async startLiveStageRecording() {
    await this._initPromise;
    if (this.isRecording || this.liveMediaRecorder) return false;
    const ctx = this.adapter.getSceneContext();
    if (!ctx?.renderer?.domElement) return false;

    const glCanvas = ctx.renderer.domElement;
    const w = Math.max(640, (glCanvas.width - (glCanvas.width % 2)));
    const h = Math.max(360, (glCanvas.height - (glCanvas.height % 2)));
    this.liveRecCanvas = document.createElement('canvas');
    this.liveRecCanvas.width = w;
    this.liveRecCanvas.height = h;
    this.liveRecCtx = this.liveRecCanvas.getContext('2d');

    const stream = this.liveRecCanvas.captureStream(30);
    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
      ? 'video/webm;codecs=vp9'
      : 'video/webm';
    this.liveRecordedChunks = [];
    this.liveMediaRecorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000 });
    this.liveMediaRecorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) this.liveRecordedChunks.push(ev.data);
    };

    this.isRecording = true;
    this.liveRecStartMs = performance.now();
    this._setRecordButtonsDisabled(true);
    if (this.els.btnRecLive) {
      this.els.btnRecLive.classList.add('is-recording');
      this.els.btnRecLive.textContent = '■ 停止并导出 MP4';
    }
    this.liveMediaRecorder.start(250);

    const pump = () => {
      if (!this.liveMediaRecorder || this.liveMediaRecorder.state !== 'recording') return;
      ctx.renderNow();
      this.liveRecCtx.drawImage(glCanvas, 0, 0, w, h);
      const elapsed = ((performance.now() - this.liveRecStartMs) / 1000).toFixed(1);
      const posture = this._getPostureById(this.activePostureId);
      const tag = posture ? `${posture.id} ${posture.labelZh}` : '00 原始静态';
      this._setRecHud(true, `自由录制中 · ${tag} · ${elapsed}s`, Math.min(100, (Number(elapsed) / 30) * 100));
      this.liveRecRaf = requestAnimationFrame(pump);
    };
    this.liveRecRaf = requestAnimationFrame(pump);
    return true;
  }

  async stopLiveStageRecording() {
    if (!this.liveMediaRecorder) return null;
    const rec = this.liveMediaRecorder;
    this.liveMediaRecorder = null;
    if (this.liveRecRaf) {
      cancelAnimationFrame(this.liveRecRaf);
      this.liveRecRaf = null;
    }

    await new Promise((resolve) => {
      rec.onstop = resolve;
      if (rec.state !== 'inactive') rec.stop();
      else resolve();
    });

    const elapsedSec = +((performance.now() - this.liveRecStartMs) / 1000).toFixed(2);
    const webmBlob = new Blob(this.liveRecordedChunks, { type: rec.mimeType || 'video/webm' });
    this.liveRecordedChunks = [];

    const ctx = this.adapter.getSceneContext();
    const garmentName = ctx?.getGarmentTitle?.() || 'garment';
    let result = null;

    try {
      if (this.serverCaps?.ffmpeg && !window.__CLO_BAKED__) {
        this._setRecHud(true, '正在将自由录屏转码为标准 H.264 MP4…', 95);
        const qs = new URLSearchParams({
          filename: `${garmentName}_live_stage.mp4`,
          fps: '30',
          mode: 'live_stage',
          garment: garmentName,
          engine: this.engineName,
        });
        const res = await fetch(`/api/video/transcode?${qs.toString()}`, {
          method: 'POST',
          headers: { 'Content-Type': 'video/webm' },
          body: webmBlob,
        });
        result = await res.json();
        if (!res.ok || !result.ok) throw new Error(result.error || 'Transcode failed');
      } else {
        const url = URL.createObjectURL(webmBlob);
        result = {
          ok: true,
          videoId: `live_${Date.now()}`,
          filename: `${garmentName}_live_stage.webm`,
          downloadUrl: url,
          sizeBytes: webmBlob.size,
          fps: 30,
          width: this.liveRecCanvas?.width || 1280,
          height: this.liveRecCanvas?.height || 720,
          durationSec: elapsedSec,
          codec: 'vp9',
          pixFmt: 'yuv420p',
          mode: 'live_stage',
          garmentName,
          engine: this.engineName,
          chapters: [],
        };
      }
      this.lastVideoResult = result;
      this._openVideoModal(result);
      return result;
    } catch (err) {
      console.error('stopLiveStageRecording error:', err);
      alert(`转码失败：${err.message}`);
      return null;
    } finally {
      if (this.els.btnRecLive) {
        this.els.btnRecLive.classList.remove('is-recording');
        this.els.btnRecLive.textContent = '● 录当前画面';
      }
      this._setRecHud(false);
      this._setRecordButtonsDisabled(false);
      this.isRecording = false;
    }
  }

  _openVideoModal(res) {
    if (!this.els.modal) return;
    const modeLabel = res.mode === 'five_map_board'
      ? '十姿势 × 五图同步诊断视频'
      : res.mode === 'showcase_3d'
        ? '十姿势 3D 连续巡演视频'
        : '当前视图自由录制视频';

    this.els.modalTitle.textContent = `${modeLabel} · ${res.garmentName || ''}`;
    this.els.modalSub.textContent = `${res.width || '—'}×${res.height || '—'} · ${res.durationSec || 0}s · ${res.fps || 24} fps · ${String(res.codec || 'h264').toUpperCase()} (${res.pixFmt || 'yuv420p'}) · ${fmtBytes(res.sizeBytes)}`;

    this.els.modalVideo.src = res.downloadUrl;
    this.els.modalVideo.load();

    const dlHref = res.downloadUrl.startsWith('/api/video/download')
      ? `${res.downloadUrl}&download=1`
      : res.downloadUrl;
    this.els.modalDlMp4.href = dlHref;
    this.els.modalDlMp4.download = res.filename || 'garment_10_postures.mp4';

    const chapters = Array.isArray(res.chapters) ? res.chapters : [];
    if (chapters.length) {
      const rows = chapters.map((c) => `
        <tr>
          <td><strong>${escHtml(c.id)} ${escHtml(c.labelZh)}</strong> <span style="color:#7e92ac">${escHtml(c.labelEn)}</span></td>
          <td><button class="pvs-seek-btn" type="button" data-pvs-seek="${c.startSec}">${c.startSec.toFixed(1)}s</button></td>
          <td>${c.peakStrainPct}%</td>
          <td>${c.peakStressKpa} kPa</td>
          <td>${c.peakPressureKpa} kPa</td>
          <td>${c.p95FoldDeg}°</td>
        </tr>
      `).join('');
      this.els.modalChapters.innerHTML = `
        <table class="pvs-chapter-table">
          <thead>
            <tr>
              <th>姿势章节</th>
              <th>点击跳转</th>
              <th>应变峰值</th>
              <th>应力峰值</th>
              <th>接触压力峰值</th>
              <th>折角 P95</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      `;
      this.els.modalChapters.querySelectorAll('[data-pvs-seek]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const sec = Number(btn.dataset.pvsSeek) || 0;
          this.els.modalVideo.currentTime = sec;
          this.els.modalVideo.play().catch(() => {});
        });
      });
    } else {
      this.els.modalChapters.innerHTML = '';
    }

    this.els.modal.classList.remove('hidden');
  }

  closeModal() {
    if (!this.els.modal) return;
    this.els.modalVideo?.pause();
    this.els.modal.classList.add('hidden');
  }
}
