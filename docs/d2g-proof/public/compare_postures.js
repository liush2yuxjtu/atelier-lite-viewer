import { loadPosturePack, PostureVideoStudio } from '../shared/posture_video_studio.js';

const PREVIEW_FRAME_MS = 1000 / 24;

export class ComparePostures {
  constructor({ panes, reframe }) {
    this.panes = panes;
    this.reframe = reframe;
    this.studios = new Map();
    this.items = new Map();
    this.pack = null;
    this.timeline = null;
    this.time = 0;
    this.request = 0;
    this.raf = null;
    this.binding = false;
    this.error = '';

    this.root = document.getElementById('compare-postures');
    this.controls = this.root.querySelector('fieldset');
    this.status = document.getElementById('compare-pose-status');
    this.sourceLink = document.getElementById('compare-pose-source');
    this.pose = document.getElementById('compare-pose');
    this.playButton = document.getElementById('compare-pose-play');
    this.scrub = document.getElementById('compare-pose-time');
    this.clock = document.getElementById('compare-pose-clock');
    this.speed = document.getElementById('compare-pose-speed');
    this.autoCamera = document.getElementById('compare-pose-camera');
    this.cloth = document.getElementById('compare-pose-cloth');

    this.pose.addEventListener('change', () => this.select(this.pose.value));
    this.playButton.addEventListener('click', () => {
      if (!this.timeline) this.select('01', { play: true });
      else if (this.raf === null) this.play();
      else this.pause();
    });
    document.getElementById('compare-pose-cycle').addEventListener('click', () => {
      this.select('01', { play: true, cycle: true });
    });
    this.scrub.addEventListener('input', () => {
      this.pause();
      this.time = Number(this.scrub.value) * this.timeline.totalSec / 1000;
      this.renderFrame();
    });
    this.autoCamera.addEventListener('change', () => {
      if (this.autoCamera.checked) this.reframe();
    });
    this.cloth.addEventListener('change', () => {
      if (this.timeline) this.renderFrame();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.pause();
    });

    loadPosturePack().then((pack) => {
      this.pack = pack;
      for (const pose of pack.postures) {
        this.pose.add(new Option(pose.id + ' ' + pose.labelZh, pose.id));
      }
      this.refresh();
    }).catch(() => {
      this.error = '无法读取十姿势。请刷新本页。';
      this.refresh();
    });
  }

  refresh() {
    const bothReady = this.panes.every((pane) => pane.fitState === 'ready');
    const hasAvatars = bothReady && this.panes.every((pane) => pane.engine.currentMeta?.hasAvatar);
    const recordsReady = this.panes.every((pane) => pane.previewBase !== undefined);
    const needsBase = recordsReady && this.panes.some((pane) => pane.previewBase !== pane.item?.id);
    this.controls.disabled = !this.pack || !hasAvatars || !recordsReady || needsBase || this.binding;
    this.scrub.disabled = !this.timeline;
    this.sourceLink.hidden = true;
    let status = this.error;
    if (!status && !this.pack) status = '正在读取十姿势…';
    if (!status && this.binding) status = '正在准备两侧姿势…';
    if (!status && !bothReady) status = '载入两侧 3D 试穿后可对比十姿势。';
    if (!status && !hasAvatars) status = '十姿势对比需要两侧人台。';
    if (!status && !recordsReady) status = '正在读取本版姿势来源…';
    if (!status && needsBase) {
      status = '当前有原生动作导出。十姿势预览需要对应的站姿版。';
      const [left, right] = this.panes.map((pane) => pane.previewBase);
      if (left !== right && [left, right].every((id) => {
        const disk = this.items.get(id)?.disk;
        return disk?.has_obj && disk.has_avatar;
      })) {
        this.sourceLink.href = '/compare?' + new URLSearchParams({ left, right });
        this.sourceLink.hidden = false;
      }
    }
    this.status.textContent = status || '01–10 为实时姿势预览。所有图层按网格估算。';
  }

  setVisible(visible) {
    this.root.hidden = !visible;
    if (!visible) this.pause();
  }

  useManualCamera() {
    this.autoCamera.checked = false;
  }

  studioFor(engine) {
    if (!this.studios.has(engine)) {
      this.studios.set(engine, new PostureVideoStudio({
        pack: this.pack,
        headless: true,
        adapter: {
          getSceneContext: () => ({
            ...engine.getSceneContext(),
            ensureAvatarLoaded: () => engine.loadAvatarData(engine.wantAvatar),
          }),
        },
      }));
    }
    return this.studios.get(engine);
  }

  forget(engine) {
    this.studios.get(engine)?.onGarmentChanged();
  }

  reset() {
    this.pause();
    this.request++;
    this.binding = false;
    if (this.pack) this.error = '';
    if (this.timeline) {
      for (const pane of this.panes) {
        this.studios.get(pane.engine)?.resetPreview();
        pane.probe.classList.add('hidden');
        pane.root.dataset.posture = '00';
        delete pane.root.dataset.postureTime;
      }
      if (this.autoCamera.checked) this.reframe();
    }
    this.timeline = null;
    this.time = 0;
    this.pose.value = '00';
    this.scrub.value = '0';
    this.clock.textContent = '0.00 s';
    this.refresh();
  }

  async select(id, { play = false, cycle = false } = {}) {
    if (id === '00') {
      this.reset();
      return;
    }
    const pose = this.pack?.postures.find((item) => item.id === id);
    if (this.controls.disabled || !pose) return;
    this.pause();
    const request = ++this.request;
    this.binding = true;
    this.error = '';
    this.refresh();
    const studios = this.panes.map((pane) => this.studioFor(pane.engine));
    const bound = await Promise.all(studios.map((studio) => studio.preparePreview())).catch(() => []);
    if (request !== this.request) return;
    this.binding = false;
    if (this.root.hidden) {
      this.pose.value = this.panes[0].root.dataset.posture || '00';
      this.refresh();
      return;
    }
    if (bound.length !== studios.length || !bound.every(Boolean)) {
      this.reset();
      this.error = '无法为两侧人台绑定十姿势。请检查站姿导出。';
      this.refresh();
      return;
    }
    this.timeline = cycle ? studios[0].defaultTimeline
      : studios[0].buildTimeline([pose], { secPerPosture: pose.durationSec });
    this.time = play ? 0 : pose.peakNorm * this.timeline.totalSec;
    this.renderFrame();
    this.refresh();
    if (play) this.play();
  }

  renderFrame() {
    const first = this.studios.get(this.panes[0].engine);
    const frame = first.evaluateTimeline(this.timeline, this.time);
    for (const pane of this.panes) {
      const studio = this.studios.get(pane.engine);
      studio.clothPhysicsOn = this.cloth.checked;
      studio.applyPreviewFrame(frame, { applyCamera: false, silent: true });
      pane.engine.requestRender();
      pane.probe.classList.add('hidden');
      pane.root.dataset.posture = frame.activePosture.id;
      pane.root.dataset.postureTime = String(frame.t);
    }
    if (this.autoCamera.checked) this.reframe();
    if (this.pose.value !== frame.activePosture.id) this.pose.value = frame.activePosture.id;
    this.scrub.value = String(Math.round(frame.totalNorm * 1000));
    this.clock.textContent = frame.t.toFixed(2) + ' s';
  }

  play() {
    if (document.hidden || this.root.hidden || this.raf !== null) return;
    this.playButton.textContent = '暂停';
    this.lastFrame = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  tick = (now) => {
    if (document.hidden || this.root.hidden) {
      this.pause();
      return;
    }
    const elapsed = now - this.lastFrame;
    if (elapsed >= PREVIEW_FRAME_MS) {
      this.lastFrame = now;
      this.time = (this.time + elapsed * Number(this.speed.value) / 1000) % this.timeline.totalSec;
      this.renderFrame();
    }
    this.raf = requestAnimationFrame(this.tick);
  };

  pause() {
    if (this.raf !== null) cancelAnimationFrame(this.raf);
    this.raf = null;
    this.playButton.textContent = '播放';
  }
}
