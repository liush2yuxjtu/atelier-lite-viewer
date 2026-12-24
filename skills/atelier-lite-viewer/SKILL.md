---
name: atelier-lite-viewer
description: >-
  Install, launch, extend, and automate Atelier Lite Viewer — the standalone
  Base + Plugins 3D garment viewer for CLO 3D, Style3D (.sproj), fused 2D DXF
  Seam-Walk editing, 10-posture fast video try-on, offline single-file HTML
  baking, and automated 6-stage CLO 3D `$red-zone-off` AX diagnostic bug
  reports. Use whenever an agent needs to inspect, compare, bake, record, or QA
  a 3D garment or integrate partial Lite Viewer plugins into a web app like
  Atelier Gate.
---

# Atelier Lite Viewer (`atelier-lite-viewer`)

Operate **Atelier Lite Viewer** (`https://github.com/liush2yuxjtu/atelier-lite-viewer`), the single zero-dependency Base + Plugins viewer that unites CLO 3D, Style3D (`.sproj`), fused 2D DXF Blueprint + `Pattern2DEngine` editing, accelerated 10-posture video try-on, offline HTML baking, and automated `$red-zone-off` AX bug reports.

## 1. Install (Zero Third-Party Python Dependencies)

```bash
# Python CLI + library (768 KB wheel, Python 3.9+)
pip install git+https://github.com/liush2yuxjtu/atelier-lite-viewer.git

# Or direct wheel from GitHub Release
pip install https://github.com/liush2yuxjtu/atelier-lite-viewer/releases/download/v2026.12.24.1048/atelier_lite_viewer-2026.12.24.1048-py3-none-any.whl

# Browser / TypeScript SDK (Atelier Gate & web apps)
pnpm add github:liush2yuxjtu/atelier-lite-viewer
```

## 2. Choose Preset & Configure Plugins via Input Args

Always pick the right preset for the target surface:

- **`--preset full`** *(default for standalone viewing)*: enables all 15 plugins (`fit-maps`, `ax-red-zone-report`, `dxf-editor`, `posture-video`, `dimensions`, `sewing-pairs`, `compare`, `review-workbench`, `offline-bake`, `fabric-lab`, `et-cad`, `style3d-engine`, `trackpad-mobile-gestures`).
- **`--preset base`** / **`--preset minimal`**: lean 3D stage + multi-engine loader + camera only (0 optional plugins).
- **`--preset atelier-gate`**: partial 5-plugin subset (`wasm-cloth-stage`, `mia-garment-stage`, `trackpad-mobile-gestures`, `dimensions`, `ax-red-zone-report`).
- **Fine-grained overrides**: `--plugins a,b,c`, `--enable-plugin x`, `--disable-plugin y`, `--video-speed fast|balanced|cinema`, `--list-plugins`.

```bash
# Inspect all presets & plugins
lite-viewer --list-plugins

# Launch unified viewer for BOTH CLO3D and Style3D in one server
lite-viewer --host 127.0.0.1 --port 0 --garment ./my-clo-dir --sproj ./my-garment.sproj

# Launch minimal base viewer with only AX red-zone report enabled
lite-viewer --preset base --enable-plugin ax-red-zone-report --garment ./my-clo-dir
```

## 3. Run AX `$red-zone-off` Diagnostic Bug Reports (`make` / `bake` / `display`)

Every `make`, `bake`, and `display` emits a deterministic `lite-viewer.ax.red-zone-off.v1` JSON report covering all 6 official CLO 3D Help Center stages:

1. `stage_1_2d_sewing` (sewing length diff `> 3 mm`, 2D pattern checks)
2. `stage_2_sim_fabric` (`Particle Distance <= 5 mm`, accurate simulation mode)
3. `stage_3_fit_maps` (`Fit >= 100%` red / `>= 80%` tight, `Strain >= 120%`, `Stress >= 80 kPa`, `Pressure >= 12 kPa`)
4. `stage_4_collision_normals` (body clipping, mesh self-intersection, flipped backface normals)
5. `stage_5_measurements` (Avatar vs Garment POM & negative ease)
6. `stage_6_pose_render` (10-posture motion & render QA)

```bash
# CLI display-phase AX report
lite-viewer --garment ./my-clo-dir --ax-report

# CLI make-phase AX report
lite-viewer --garment ./my-clo-dir --make --out ax_report.json

# Live HTTP endpoint while server is running
curl -s http://127.0.0.1:<port>/api/ax-report | jq '{verdict, red_zone_count, red_zones}'
```

When `verdict == "RED_ZONE_FAIL"`, iterate over `red_zones[]` and apply each item's `clo_fix_action` (e.g., `Pattern > Flip Normal`, `Main Menu > Sewing > Check Sewing Length`, let out tight seam, or lower `Particle Distance <= 5mm`). Never treat `UNVERIFIED` stages as passed.

## 4. Use Fused 2D DXF Viewer & Append-Only Editor (`dxf-editor`)

- In the 2D pattern section, switch between **CAD 蓝图** (role filters, layer toggles, SVG/2x PNG/DXF export, one-click ET CAD bridge) and **走线编辑** (`Pattern2DEngine`: Seam Walk, Ghost Overlay Align, Edge Offset, Seam Allowance, Ruler, Threaded Annotations, Undo/Redo).
- Master pattern geometry is strictly append-only and never overwritten.
- Programmatic endpoints: `GET /api/dxf/editor/state?id=<id>`, `POST /api/dxf/editor/annotate`, `/reply`, `/toggle`, `/undo`, `/redo`.

## 5. Fast 10-Posture Video Try-On (`posture-video`)

- Defaults to `--video-speed fast` (`20 fps`, JPEG `0.84`, batched `/api/video/frames_batch` binary upload, FFmpeg `superfast` CFR H.264 `yuv420p`).
- Pass `--video-speed balanced` or `--video-speed cinema` for higher bitrate/resolution masters.
- Check local FFmpeg readiness via `GET /api/video/capabilities` (`batchedUpload: true`).

## 6. Bake Playable Offline Single-File HTML

- Embeds 3D WebGL stage, avatar, silk/PBR textures, 10 Fit/Physics Maps, 2D DXF Blueprint, and `window.__LITE_VIEWER_AX__` into one zero-server HTML file runnable over `file://` or GitHub Pages.
- Live reference demo: `https://liush2yuxjtu.github.io/atelier-lite-viewer/`.

## 7. Extend via Parent Class Inheritance

- **Python**: Subclass `BaseLiteViewer` and `LiteViewerPlugin` from `lite_viewer`.
- **TypeScript / Atelier Gate**: Subclass `BaseLiteViewerStage<TScene>` from `@atelier/lite-viewer/atelier-gate` and pass `LiteViewerPluginInput` (`{ preset: "atelier-gate" }` or custom `plugins`). Runtime URL overrides `?lv_preset=...&lv_plugins=...&lv_disable=...` are supported automatically.
