(() => {
  const byId = (id) => document.getElementById(id);
  const config = JSON.parse(byId('review-bundle').textContent);
  const utf8 = new TextDecoder();
  const bytes = (encoded) => Uint8Array.from(atob(encoded), (ch) => ch.charCodeAt(0));
  async function inflate(encoded) {
    const stream = new Blob([bytes(encoded)]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).arrayBuffer();
  }

  // Expand the review codec into the normal Studio3D binary format.
  function meshBundle(buffer, meta, group) {
    const packed = new Uint8Array(buffer);
    const isAvatar = group === 'meshes';
    let cursor = 0;
    const readInt = () => {
      let value = 0;
      let multiplier = 1;
      while (cursor < packed.length && multiplier < 2 ** 42) {
        const byte = packed[cursor++];
        value += (byte & 127) * multiplier;
        if (byte < 128) return value % 2 ? -(value + 1) / 2 : value / 2;
        multiplier *= 128;
      }
      throw new Error('网格数据损坏');
    };

    let offset = 0;
    const arrays = [];
    const add = (array) => {
      const region = { offset, length: array.byteLength };
      offset += array.byteLength;
      arrays.push(new Uint8Array(array.buffer));
      return region;
    };
    const parts = meta[group].map((part) => {
      const last = Array(isAvatar ? 3 : 5).fill(0);
      const position = new Float32Array(part.nv * 3);
      const rest = isAvatar ? null : new Float32Array(part.nv * 3);
      for (let i = 0; i < part.nv; i++) {
        for (let axis = 0; axis < last.length; axis++) last[axis] += readInt();
        position.set([last[0] / 8, last[1] / 8, last[2] / 8], i * 3);
        if (rest) rest.set([last[3] / 8, last[4] / 8, 0], i * 3);
      }
      const index = new Uint32Array(part.nf * 3);
      let a = 0;
      for (let i = 0; i < index.length; i += 3) {
        a += readInt();
        const b = a + readInt();
        const c = a + readInt();
        if (Math.min(a, b, c) < 0 || Math.max(a, b, c) >= part.nv) throw new Error('网格索引无效');
        index.set([a, b, c], i);
      }
      const buffers = isAvatar
        ? { pos: add(position), tri: add(index) }
        : { pc3d: add(position), pos2d: add(rest), uv: add(new Float32Array(rest.length)), triPos: add(index) };
      return { ...part, buffers };
    });
    if (cursor !== packed.length) throw new Error('网格长度不符');

    const header = new TextEncoder().encode(JSON.stringify({ ...meta, [group]: parts }));
    const headerLength = Math.ceil(header.length / 4) * 4;
    const out = new Uint8Array(4 + headerLength + offset);
    new DataView(out.buffer).setUint32(0, headerLength, true);
    out.fill(32, 4, 4 + headerLength);
    out.set(header, 4);
    offset = 4 + headerLength;
    for (const array of arrays) {
      out.set(array, offset);
      offset += array.length;
    }
    return out.buffer;
  }

  const fromMemory = {
    '/api/garment.bin': async () => {
      const [cloth, header] = await Promise.all([inflate(config.cloth), inflate(config.garment)]);
      return meshBundle(cloth, JSON.parse(utf8.decode(header)), 'pieces');
    },
    '/api/avatar.bin': async () => meshBundle(await inflate(config.avatar), { meshes: config.bodies }, 'meshes'),
    '/api/dxf/json': () => inflate(config.cad),
  };
  const routeCache = new Map();
  async function request(path) {
    const url = new URL(path, 'https://clo-review.invalid');
    const load = fromMemory[url.pathname];
    if (!load || url.searchParams.get('id') !== config.id) return new Response(null, { status: 404 });
    if (!routeCache.has(url.pathname)) routeCache.set(url.pathname, load());
    return new Response(await routeCache.get(url.pathname));
  }

  const moduleUrl = (source) => URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  const linkImport = (source, specifier, url) => source.replaceAll(`'${specifier}'`, `'${url}'`);
  const readCode = async (key) => utf8.decode(await inflate(config.viewer[key]));

  function showImages() {
    const dialog = byId('review-image');
    const viewer = dialog.querySelector('img');
    const gallery = byId('review-photos');
    byId('review-close-image').addEventListener('click', () => dialog.close());
    const labels = { design: '设计图', render: '成衣渲染' };
    const urls = config.imageBlobs.map(({ b64, mime }) => URL.createObjectURL(new Blob([bytes(b64)], { type: mime })));
    for (const item of config.images) {
      const label = item.group === 'reference' ? item.label : `${labels[item.group]} · ${item.label}`;
      const url = urls[item.image];
      const card = document.createElement('button');
      const image = new Image();
      const caption = document.createElement('span');
      card.type = 'button';
      image.src = url;
      image.alt = '';
      image.loading = 'lazy';
      caption.textContent = label;
      card.append(image, caption);
      gallery.append(card);
      card.addEventListener('click', () => {
        viewer.src = url;
        viewer.alt = label;
        byId('review-image-caption').textContent = label;
        dialog.showModal();
      });
    }
    if (!config.images.length) gallery.textContent = '本款没有可用图片。';
  }

  async function showCad() {
    if (!config.cad) {
      byId('pattern-sheet').textContent = '本款没有可用的 DXF 版片。';
      return;
    }
    const { DxfCadViewer, bindEtOpen } = await import(moduleUrl(await readCode('cad')));
    await new DxfCadViewer(byId('pattern-sheet'), { request }).load(config.id);
    if (config.dxf) {
      const link = byId('review-dxf');
      link.href = URL.createObjectURL(new Blob([await inflate(config.dxf)], { type: 'application/dxf' }));
      link.download = config.dxfName;
      link.hidden = false;
      const etButton = byId('review-open-et');
      bindEtOpen(etButton, byId('review-et-status'), { bakedPattern: 'review' });
      etButton.hidden = false;
    }
  }

  async function showModel() {
    const [three, orbit, gltf, studio] = await Promise.all(
      ['three', 'orbit', 'gltf', 'studio'].map(readCode)
    );
    const threeUrl = moduleUrl(three);
    const linkThree = (source) => linkImport(source, 'three', threeUrl);
    let source = linkThree(studio);
    source = linkImport(source, '/vendor/OrbitControls.js', moduleUrl(linkThree(orbit)));
    source = linkImport(source, '/vendor/GLTFExporter.js', moduleUrl(linkThree(gltf)));
    const { Studio3DEngine } = await import(moduleUrl(source));
    const engine = new Studio3DEngine({
      request,
      canvas: byId('viewport'), wrap: byId('viewport-wrap'), toast: byId('status-toast'),
      probeBadge: config.hasRest ? byId('probe-badge') : null,
      legendCard: byId('legend-card'), legendTitle: byId('legend-title'),
      legendBar: byId('legend-bar'), legendTicks: byId('legend-ticks'), legendStats: byId('legend-stats'),
      btnAvatar: byId('btn-avatar'), btnUnfold: byId('btn-unfold'), btnWire: byId('btn-wire'),
      btnOutline: byId('btn-outline'), slExplode: byId('sl-explode'), btnExportGlb: byId('btn-export-glb'),
    });
    await engine.loadById(config.id);
    if (!engine.pieceRecords.length) throw new Error('3D 成衣未载入');

    const availability = {
      fit: config.hasRest, strain: config.hasRest, stress: config.hasRest,
      airgap: Boolean(engine.avatarBodySpatial), pressure: config.hasRest && Boolean(engine.avatarBodySpatial),
    };
    for (const [mode, available] of Object.entries(availability)) {
      const button = document.querySelector(`[data-shade-mode="${mode}"]`);
      button.disabled = !available;
      if (!available) button.title = '源文件缺少计算所需数据';
    }
    byId('review-modes').disabled = false;
    byId('review-view-controls').disabled = false;
    byId('review-status').textContent = '拖动旋转 · 滚轮或双指缩放';
    byId('review-status').dataset.state = 'ready';
  }

  async function showDimensions() {
    if (!config.dimensions || !config.dimensions.available || !config.viewer?.dim) return;
    const { renderDimensionsPanel } = await import(moduleUrl(await readCode('dim')));
    const host = byId('dimensions-panel');
    const sec = byId('dimensions');
    if (!host || !sec) return;
    renderDimensionsPanel(host, config.dimensions, {
      layout: 'wide', theme: 'light', boxed: true, showHeader: true,
    });
    sec.hidden = false;
    const navDim = byId('review-nav-dim');
    if (navDim) navDim.hidden = false;
  }

  async function boot() {
    const metaParts = [config.category, config.project, config.dimensions?.short_avatar_badge].filter(Boolean);
    byId('review-project').textContent = metaParts.join(' · ');
    const meshNote = `轻量网格 ${config.garmentFaces.toLocaleString()} 面 · 源网格 ${config.sourceFaces.toLocaleString()} 面`;
    byId('review-mesh-note').textContent = `${meshNote} · 材质预览使用布色`;
    showImages();
    byId('viewer-style').textContent = await readCode('css');
    await Promise.all([
      showDimensions().catch(() => {}),
      showCad().catch((error) => {
        byId('pattern-sheet').textContent = `DXF 版片载入失败。 ${error.message}`;
      }),
      showModel().catch((error) => {
        byId('review-status').textContent = `3D 无法显示。可继续查看 2D 版片和图片。 ${error.message}`;
      }),
    ]);
  }
  boot().catch((error) => {
    byId('review-status').textContent = `此浏览器无法解压离线模型。 ${error.message}`;
    byId('pattern-sheet').textContent = '此浏览器无法解压离线版片。';
  });
})();
