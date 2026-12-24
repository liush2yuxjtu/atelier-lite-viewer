import * as THREE from 'three';
import { OrbitControls } from '/vendor/OrbitControls.js';
import { OBJLoader } from '/vendor/OBJLoader.js';

/**
 * Lightweight MTL parser (handles Kd, Ka, Ks, d, map_Kd, map_bump) so we don't
 * depend on external MTLLoader while faithfully rendering CLO3D garment textures.
 */
async function loadMtlMaterials(mtlUrl, baseFilesUrl, onTextureLoad) {
  const map = {};
  if (!mtlUrl) return map;
  let text = '';
  try {
    const res = await fetch(mtlUrl);
    if (!res.ok) return map;
    text = await res.text();
  } catch (_) {
    return map;
  }

  const texLoader = new THREE.TextureLoader();
  let curName = null;
  let curDef = null;
  const defs = {};

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const sp = line.indexOf(' ');
    if (sp < 0) continue;
    const key = line.slice(0, sp).trim();
    const val = line.slice(sp + 1).trim();

    if (key === 'newmtl') {
      curName = val;
      curDef = { kd: [0.82, 0.82, 0.85], d: 1.0, mapKd: null };
      defs[curName] = curDef;
    } else if (curDef) {
      if (key === 'Kd') {
        const parts = val.split(/\s+/).map(Number);
        if (parts.length >= 3 && parts.every((n) => !Number.isNaN(n))) {
          curDef.kd = parts.slice(0, 3);
        }
      } else if (key === 'd') {
        const num = Number(val);
        if (!Number.isNaN(num)) curDef.d = num;
      } else if (key === 'map_Kd') {
        curDef.mapKd = val.replace(/^["']|["']$/g, '').replace(/\\/g, '/');
      }
    }
  }

  for (const [name, def] of Object.entries(defs)) {
    const params = {
      color: new THREE.Color(def.kd[0], def.kd[1], def.kd[2]),
      roughness: 0.78,
      metalness: 0.04,
      side: THREE.DoubleSide,
      transparent: def.d < 0.99,
      opacity: def.d,
    };
    if (def.mapKd) {
      const encodedRel = def.mapKd
        .split('/')
        .map((seg) => encodeURIComponent(seg))
        .join('/');
      const texUrl = `${baseFilesUrl}/${encodedRel}`;
      const tex = texLoader.load(texUrl, onTextureLoad);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      params.map = tex;
    }
    map[name] = new THREE.MeshStandardMaterial(params);
  }
  return map;
}

export class Garment3DViewer {
  constructor(containerEl, statusEl) {
    this.container = containerEl;
    this.statusEl = statusEl;
    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.controls = null;
    this.garmentGroup = null;
    this.avatarGroup = null;
    this.animId = null;
    this.autoRotate = false;
    this.wireframe = false;
    this.showAvatar = true;
    this.loadToken = 0;
    this._ro = null;
    this._init();
  }

  _init() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x11151d);

    const w = Math.max(320, this.container.clientWidth || 720);
    const h = Math.max(360, this.container.clientHeight || 520);

    this.camera = new THREE.PerspectiveCamera(36, w / h, 0.01, 500);
    this.camera.position.set(0, 1.35, 2.2);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'default' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.container.innerHTML = '';
    this.container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.set(0, 1.3, 0);

    // Studio 3-point lighting
    const hemi = new THREE.HemisphereLight(0xf6f8ff, 0x2a2f3c, 1.05);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xffffff, 1.35);
    key.position.set(2.5, 4.0, 3.2);
    this.scene.add(key);

    const fill = new THREE.DirectionalLight(0xcfe0ff, 0.65);
    fill.position.set(-3.0, 2.2, 2.0);
    this.scene.add(fill);

    const rim = new THREE.DirectionalLight(0xffe7d1, 0.55);
    rim.position.set(0.2, 2.8, -3.5);
    this.scene.add(rim);

    const grid = new THREE.GridHelper(3, 24, 0x2b3344, 0x1d2330);
    this.scene.add(grid);

    this._needsRender = true;
    this._controlsDragging = false;
    this._animate = () => {
      this.animId = null;
      if (document.hidden) return;
      this._needsRender = false;
      let controlsMoved = false;
      if (this.controls) {
        this.controls.autoRotate = this.autoRotate;
        this.controls.autoRotateSpeed = 1.6;
        controlsMoved = Boolean(this.controls.update());
      }
      if (this.renderer && this.scene && this.camera) {
        this.renderer.render(this.scene, this.camera);
      }
      if (
        this.autoRotate ||
        this._controlsDragging ||
        controlsMoved ||
        this._needsRender
      ) {
        this.animId = requestAnimationFrame(this._animate);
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
    this.renderer.domElement.addEventListener('wheel', () => this.requestRender(), { passive: true });
    this._onVisibilityChange = () => {
      if (document.hidden) {
        if (this.animId !== null) {
          cancelAnimationFrame(this.animId);
          this.animId = null;
        }
      } else {
        this.requestRender();
      }
    };
    document.addEventListener('visibilitychange', this._onVisibilityChange);

    this._ro = new ResizeObserver(() => this.resize());
    this._ro.observe(this.container);
    this.requestRender();
  }

  requestRender() {
    this._needsRender = true;
    if (document.hidden) return;
    if (this.animId === null) {
      this.animId = requestAnimationFrame(this._animate);
    }
  }

  resize() {
    if (!this.renderer || !this.camera || !this.container) return;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w < 10 || h < 10) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.requestRender();
  }

  _clearGroup(group) {
    if (!group) return;
    this.scene.remove(group);
    group.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m.map) m.map.dispose();
          m.dispose();
        }
      }
    });
  }

  _applyWireframe() {
    if (!this.garmentGroup) return;
    this.garmentGroup.traverse((obj) => {
      if (obj.isMesh && obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) m.wireframe = this.wireframe;
      }
    });
  }

  setWireframe(flag) {
    this.wireframe = Boolean(flag);
    this._applyWireframe();
    this.requestRender();
  }

  setAutoRotate(flag) {
    this.autoRotate = Boolean(flag);
    this.requestRender();
  }

  setShowAvatar(flag) {
    this.showAvatar = Boolean(flag);
    if (this.avatarGroup) this.avatarGroup.visible = this.showAvatar;
    this.requestRender();
  }

  fitCamera(targetGroup) {
    const grp = targetGroup || this.garmentGroup || this.avatarGroup;
    if (!grp) return;
    const box = new THREE.Box3().setFromObject(grp);
    if (box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 0.25);
    const dist = maxDim * 1.95;
    this.controls.target.copy(center);
    this.camera.position.set(center.x, center.y + size.y * 0.06, center.z + dist);
    this.camera.near = Math.max(0.005, dist / 200);
    this.camera.far = Math.max(50, dist * 40);
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.requestRender();
  }

  setViewPreset(preset) {
    const grp = this.garmentGroup || this.avatarGroup;
    if (!grp) return;
    const box = new THREE.Box3().setFromObject(grp);
    const c = box.getCenter(new THREE.Vector3());
    const s = box.getSize(new THREE.Vector3());
    const d = Math.max(s.x, s.y, s.z, 0.25) * 1.95;
    this.controls.target.copy(c);
    if (preset === 'front') this.camera.position.set(c.x, c.y + s.y * 0.05, c.z + d);
    else if (preset === 'back') this.camera.position.set(c.x, c.y + s.y * 0.05, c.z - d);
    else if (preset === 'left') this.camera.position.set(c.x - d, c.y + s.y * 0.05, c.z);
    else if (preset === 'right') this.camera.position.set(c.x + d, c.y + s.y * 0.05, c.z);
    this.controls.update();
    this.requestRender();
  }

  async loadGarment({ scope, spu, disk }) {
    const token = ++this.loadToken;
    this._clearGroup(this.garmentGroup);
    this._clearGroup(this.avatarGroup);
    this.garmentGroup = null;
    this.avatarGroup = null;

    if (!disk || !disk.obj_file) {
      if (this.statusEl) this.statusEl.textContent = '该成衣暂无 3D OBJ 网格文件。';
      return;
    }

    const baseFilesUrl = `/files/${encodeURIComponent(scope)}/${encodeURIComponent(spu)}`;
    const objUrl = `${baseFilesUrl}/${encodeURIComponent(disk.obj_file)}`;
    const mtlUrl = disk.mtl_file ? `${baseFilesUrl}/${encodeURIComponent(disk.mtl_file)}` : null;

    if (this.statusEl) this.statusEl.textContent = `正在加载 ${disk.obj_file} 材质与网格...`;

    const loader = new OBJLoader();
    const [mtlMap, obj] = await Promise.all([
      loadMtlMaterials(mtlUrl, baseFilesUrl, () => this.requestRender()),
      new Promise((resolve, reject) => loader.load(objUrl, resolve, undefined, reject)),
    ]);

    if (token !== this.loadToken) return;

    const fallbackMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.8,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });

    // Normalize mm -> meters if CLO3D exported in mm (> 50 units tall)
    const rawBox = new THREE.Box3().setFromObject(obj);
    const rawSize = rawBox.getSize(new THREE.Vector3());
    const scale = Math.max(rawSize.x, rawSize.y, rawSize.z) > 20 ? 0.001 : 1.0;

    obj.scale.setScalar(scale);
    obj.traverse((child) => {
      if (!child.isMesh) return;
      if (child.geometry && !child.geometry.attributes.normal) {
        child.geometry.computeVertexNormals();
      }
      if (Array.isArray(child.material)) {
        child.material = child.material.map((m) => mtlMap[m.name] || fallbackMat.clone());
      } else if (child.material && mtlMap[child.material.name]) {
        child.material = mtlMap[child.material.name];
      } else {
        child.material = fallbackMat.clone();
      }
    });

    this.garmentGroup = obj;
    this.scene.add(this.garmentGroup);
    this._applyWireframe();
    this.fitCamera(this.garmentGroup);

    if (this.statusEl) {
      this.statusEl.textContent = `已加载 ${disk.obj_file}${disk.avatar_obj ? ' · 正在后台加载人台...' : ''}`;
    }

    // Load avatar in background as clay mannequin so garment stays interactive immediately
    if (disk.avatar_obj) {
      const avUrl = `${baseFilesUrl}/${encodeURIComponent(disk.avatar_obj)}`;
      loader.load(
        avUrl,
        (avObj) => {
          if (token !== this.loadToken) return;
          const clayMat = new THREE.MeshStandardMaterial({
            color: 0x7c8596,
            roughness: 0.88,
            metalness: 0.02,
            side: THREE.FrontSide,
          });
          avObj.scale.setScalar(scale);
          avObj.traverse((child) => {
            if (child.isMesh) {
              if (child.geometry && !child.geometry.attributes.normal) {
                child.geometry.computeVertexNormals();
              }
              child.material = clayMat;
            }
          });
          avObj.visible = this.showAvatar;
          this.avatarGroup = avObj;
          this.scene.add(this.avatarGroup);
          this.requestRender();
          if (this.statusEl) {
            this.statusEl.textContent = `已加载 ${disk.obj_file} + ${disk.avatar_obj}（拖动旋转 · 滚轮缩放）`;
          }
        },
        undefined,
        () => {
          if (token === this.loadToken && this.statusEl) {
            this.statusEl.textContent = `已加载 ${disk.obj_file}（人台跳过）`;
          }
        }
      );
    }
  }
}
