<div align="center">

# Atelier Lite Viewer

### Open-Source, 768 KB, Zero-Dependency 3D Garment & Pattern Viewer for CLO 3D, Style3D, DXF CAD & AI Agents

**One browser-ready, CLI-ready, Base + Plugins viewer that replaces 10 GB desktop installs for inspecting 3D garments, 10 Fit/Physics Maps, 2D DXF Seam-Walk editing, 10-posture video try-on, offline single-file HTML sharing, and automated CLO3D `red-zone-off` AI bug reports.**

[![Live Playable Demo](https://img.shields.io/badge/LIVE_DEMO-Play_in_Browser-111318?style=for-the-badge&logo=webgl&logoColor=white)](https://liush2yuxjtu.github.io/atelier-lite-viewer/)
[![Release](https://img.shields.io/badge/Release-v2026.12.24.1048-2563EB?style=for-the-badge)](https://github.com/liush2yuxjtu/atelier-lite-viewer/releases/tag/v2026.12.24.1048)
[![Python Wheel](https://img.shields.io/badge/Python_Wheel-768_KB_·_0_Deps-10B981?style=for-the-badge&logo=python&logoColor=white)](https://github.com/liush2yuxjtu/atelier-lite-viewer/releases/download/v2026.12.24.1048/atelier_lite_viewer-2026.12.24.1048-py3-none-any.whl)
[![MIT License](https://img.shields.io/badge/License-MIT-F59E0B?style=for-the-badge)](LICENSE)

[**Try the Live Interactive 3D Demo (No Install, Zero Server) →**](https://liush2yuxjtu.github.io/atelier-lite-viewer/) · [**Watch Full 1440×900 ZoomCut Walkthrough MP4 →**](https://liush2yuxjtu.github.io/atelier-lite-viewer/media/atelier-lite-viewer-demo.mp4)

<br />

<a href="https://liush2yuxjtu.github.io/atelier-lite-viewer/">
  <img src="docs/media/atelier-lite-viewer-preview.gif" alt="Atelier Lite Viewer — Interactive 3D Silk Gown, Fit Maps, 10-Posture Try-On & 2D DXF Editor Walkthrough" width="100%" />
</a>

</div>

---

## Visual Walkthrough & Live Snapshots

| 1. 3D Silk PBR Stage & 2D Reference | 2. CLO 3D Fit / Stress / Strain / Pressure Maps |
| :---: | :---: |
| ![3D Silk Gown Hero Stage](docs/media/01-hero-3d-silk.png) | ![CLO3D Fit Map Diagnostics](docs/media/02-fit-map-diagnostics.png) |
| **3. Real-Time 10-Posture Kinematic Try-On** | **4. Fused 2D DXF Seam-Walk & 1cm Allowance Editor** |
| ![10-Posture Kinematic Try-On](docs/media/03-10posture-motion.png) | ![Fused 2D DXF Pattern2DEngine Editor](docs/media/04-dxf-seam-walk-editor.png) |

<details>
<summary>6-Frame ZoomCut Walkthrough Storyboard & Full MP4 Link</summary>

![Atelier Lite Viewer 6-Frame ZoomCut Storyboard](docs/media/atelier-lite-viewer-demo-filmstrip.png)

- **Full CFR 30fps H.264 MP4 (`1440×900`, zero-flicker verified)**: [Download / Stream `atelier-lite-viewer-demo.mp4`](https://liush2yuxjtu.github.io/atelier-lite-viewer/media/atelier-lite-viewer-demo.mp4)
- **Live Interactive Demo (GitHub Pages)**: [https://liush2yuxjtu.github.io/atelier-lite-viewer/](https://liush2yuxjtu.github.io/atelier-lite-viewer/)

</details>

---

## Why Designers, Pattern Makers & AI Engineers Switch to Atelier Lite Viewer

Reviewing a 3D garment today usually forces a painful choice: wait 60 seconds for a 10 GB commercial CAD suite (CLO 3D, Style3D, VStitcher) just to rotate a sample, upload proprietary styles to a paid SaaS cloud viewer, or send static screenshots that hide fit tightness, flipped normals, and seam mismatches.

**Atelier Lite Viewer** solves all three in **one 768 KB Python wheel + TypeScript SDK**:

1. **Zero-Server Offline Playable HTML (`--bake`)** — Bake any CLO3D garment (3D mesh + avatar + silk/PBR textures + 10 Fit/Physics Maps + 2D AAMA DXF blueprint + `$red-zone-off` AX report) into **one single `.html` file** that opens directly over `file://`, WeChat, Slack, or GitHub Pages.
2. **ONE Unified Multi-Engine Viewer** — Load **CLO 3D** (`.obj`/`.mtl`/`.zprj`/`.dxf`), **Style3D** (`.sproj` with Draco decoding), and **LV3D/WASM** meshes in a single viewer.
3. **Built-in 2D DXF Viewer + Append-Only Editor** — Switch from 2D CAD Blueprint (role filters, SVG/PNG/DXF export, one-click ET CAD open) to interactive **Seam Walk**, **Ghost Overlay Align**, **Edge Offset**, **Seam Allowance**, **Ruler**, **Threaded Annotations**, and **Undo/Redo** — without mutating master pattern geometry.
4. **First-Class AX (Agent Experience) — `$red-zone-off` Bug Reports** — Every `make`, `bake`, and `display` automatically runs the official 6-stage CLO3D verification workflow (Sewing Length `> 3 mm`, Particle Distance, Fit/Stress/Strain/Pressure red zones, Clipping/Flipped Normals, POM Ease, Pose QA) and outputs machine-actionable JSON (`/api/ax-report`, CLI `--ax-report`, and `window.__LITE_VIEWER_AX__`).
5. **Fast 10-Posture Video Try-On** — Real-time 17-joint Dual-Quaternion Skinning across 10 canonical runway/functional postures with batched `/api/video/frames_batch` CFR H.264 MP4 recording (`fast`, `balanced`, `cinema`).
6. **Modular Base + Plugins Architecture** — Inherit from `BaseLiteViewer` (Python) or `BaseLiteViewerStage` (TypeScript). Standalone CLI ships with the **`full`** preset (15 plugins) by default; embedded web apps like **Atelier Gate** load the lightweight **`atelier-gate`** partial preset; developers toggle any plugin via CLI args or URL params.

---

## Comparison: Atelier Lite Viewer vs. Other 3D Fashion Viewers

| Capability | **Atelier Lite Viewer (Open Source)** | **CLO 3D Desktop / CLO-SET** | **Style3D Studio / Cloud** | **Browzwear VStitcher / Stylezone** | **Generic 3D Viewers (Sketchfab / model-viewer)** |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Install Footprint** | **768 KB wheel (0 third-party Python deps)** | 4–12 GB desktop / SaaS account | 5–10 GB desktop / SaaS account | 4–8 GB desktop / SaaS account | Web embed only |
| **Offline Single-File HTML (`file://`)** | **Yes (Full 3D + 10 Maps + 2D DXF)** | No (cloud link or desktop) | No (cloud link or desktop) | No (cloud link or desktop) | Partial (3D mesh only) |
| **Multi-Engine (CLO 3D + Style3D `.sproj`)** | **Yes (ONE unified viewer)** | CLO 3D only | Style3D only | Browzwear only | `.glb` / `.obj` only |
| **10 Fit & Physics Maps (Fit, Stress, Strain, Pressure, Air-Gap, Wrinkle)** | **Yes (browser WebGL + point probe)** | Yes (desktop) / limited web | Yes (desktop) | Yes (desktop) | No |
| **2D AAMA/ASTM DXF Blueprint + Seam-Walk Editor** | **Yes (Seam Walk, Ghost Align, Edge Offset, Annotations)** | Desktop CAD only | Desktop CAD only | Desktop CAD only | No |
| **AI Agent AX Bug Report (`$red-zone-off` JSON)** | **Yes (auto on `make` / `bake` / `display`)** | No | No | No | No |
| **10-Posture Dynamic Try-On & Fast CFR MP4 Video** | **Yes (17-joint DQS + batched FFmpeg)** | Heavy desktop animation render | Desktop animation render | Desktop animation render | Static / manual rig |
| **Base + Plugins Architecture & Parent Class SDK** | **Yes (Python + TypeScript, 3 presets, 15 plugins)** | Closed monolith | Closed monolith | Closed monolith | JS viewer only |
| **Data Privacy & Local-First Execution** | **100% local loopback or offline HTML** | Cloud upload for sharing | Cloud upload for sharing | Cloud upload for sharing | Cloud upload |
| **License & Cost** | **MIT Open Source (Free)** | Commercial subscription | Commercial subscription | Commercial enterprise | Freemium / paid |

---

## Architecture: Base + Plugins Inheritance

```mermaid
flowchart LR
  Base["BaseLiteViewer (Python) / BaseLiteViewerStage (TypeScript)"]
  Base --> P1["Preset: base (0 optional plugins)"]
  Base --> P2["Preset: atelier-gate (5 partial plugins)"]
  Base --> P3["Preset: full (Default · all 15 plugins)"]

  P2 --> AG["Atelier Gate Web Workbench (WASM Cloth + Mia LV3D + AX Red-Zone)"]
  P3 --> CLI["Standalone CLI: lite-viewer (CLO3D + Style3D + DXF Editor + Video)"]
  P3 --> Bake["Offline Single-File HTML (GitHub Pages / file://)"]
```

| Preset | Target Use Case | Enabled Plugins |
| :--- | :--- | :--- |
| `base` / `minimal` | Lean 3D mesh & camera stage only | `[]` |
| `atelier-gate` | Embedded partial Lite Viewer for web workbenches | `wasm-cloth-stage`, `mia-garment-stage`, `trackpad-mobile-gestures`, `dimensions`, `ax-red-zone-report` |
| `full` *(default)* | Full standalone fashion QA, DXF & video studio | `fit-maps`, `ax-red-zone-report`, `dxf-editor`, `posture-video`, `dimensions`, `sewing-pairs`, `compare`, `review-workbench`, `offline-bake`, `fabric-lab`, `et-cad`, `style3d-engine`, `trackpad-mobile-gestures` |

---

## 30-Second Quickstart

### 1. Install (Zero Third-Party Dependencies)

```bash
# Option A: Install directly from the latest release wheel (fastest, 768 KB)
pip install https://github.com/liush2yuxjtu/atelier-lite-viewer/releases/download/v2026.12.24.1048/atelier_lite_viewer-2026.12.24.1048-py3-none-any.whl

# Option B: Install directly from GitHub main
pip install git+https://github.com/liush2yuxjtu/atelier-lite-viewer.git

# Option C: TypeScript / Browser SDK (for Atelier Gate & web apps)
pnpm add github:liush2yuxjtu/atelier-lite-viewer
```

### 2. Run Any Preset or Custom Plugin Set

```bash
# List all presets and 15 plugins
lite-viewer --list-plugins

# Open CLO3D + Style3D garments together in ONE unified viewer (full plugins)
lite-viewer --garment ./my-clo-garment --sproj ./my-style3d.sproj

# Run pure Base Lite Viewer (zero optional plugins)
lite-viewer --preset base --garment ./my-clo-garment

# Run Atelier Gate partial plugin subset
lite-viewer --preset atelier-gate --garment ./my-clo-garment

# Pick exact plugins or disable specific ones via CLI args
lite-viewer --plugins fit-maps,ax-red-zone-report,dxf-editor --garment ./my-clo-garment
lite-viewer --disable-plugin compare --video-speed fast --garment ./my-clo-garment

# Emit structured 6-stage CLO3D `$red-zone-off` AX error report (JSON)
lite-viewer --garment ./my-clo-garment --ax-report
```

### 3. Extend via Parent Class Inheritance

```python
from lite_viewer import BaseLiteViewer, LiteViewerPlugin, resolve_plugin_config

class FactoryTolerancePlugin(LiteViewerPlugin):
    plugin_id = "factory-tolerance"
    title = "Factory Spec Guard"

    def on_display(self, context):
        return {"garment_id": context["garment_id"], "status": "checked"}

viewer = BaseLiteViewer(plugin_config=resolve_plugin_config("base"))
viewer.register_plugin(FactoryTolerancePlugin())
```

```ts
import {
  BaseLiteViewerStage,
  evaluateAtelierGateRedZoneReport,
  resolveAtelierGatePlugins,
} from "@atelier/lite-viewer/atelier-gate";

const cfg = resolveAtelierGatePlugins({ preset: "atelier-gate" });
```

---

## Use with AI Coding & Fashion Agents (Agent Skill Included)

This repository ships a ready-to-use Agent Skill at [`skills/atelier-lite-viewer/SKILL.md`](skills/atelier-lite-viewer/SKILL.md). Copy or symlink it into your agent's `.agents/skills/` directory so Claude Code, Codex, Antigravity, or T3 Code agents automatically know how to launch `lite-viewer`, configure Base vs. Plugin presets, parse `$red-zone-off` AX JSON bug reports, and bake offline HTML deliverables.

---

## Frequently Asked Questions (FAQ)

### How do I view a CLO 3D or Style3D `.sproj` garment in a browser without installing desktop CAD software?
Install `atelier-lite-viewer` (`pip install git+https://github.com/liush2yuxjtu/atelier-lite-viewer.git`) and run `lite-viewer --garment <clo_dir>` or `lite-viewer --sproj <file.sproj>`. It starts a zero-dependency local server with WebGL 3D rendering, PBR silk/fabric shading, and 10 Fit/Physics Maps in under 1 second.

### How can I share a 3D garment and its 2D DXF pattern as one offline file?
Bake the garment into a self-contained single-file HTML viewer (`--profile lite` or `--profile full`). The output file runs completely offline over `file://` or static hosts like GitHub Pages — see our [Live Playable Demo (`docs/index.html`)](https://liush2yuxjtu.github.io/atelier-lite-viewer/).

### How can an AI agent automatically detect CLO 3D fit red zones, flipped normals, or sewing mismatches?
Run `lite-viewer --garment <dir> --ax-report` or fetch `GET /api/ax-report` (or read `window.__LITE_VIEWER_AX__` inside baked HTML). The `ax-red-zone-report` plugin returns a deterministic `lite-viewer.ax.red-zone-off.v1` JSON report mapping every red zone to a concrete CLO 3D repair action.

### Can I embed only a few plugins inside my own React / Next.js web app?
Yes. Install `@atelier/lite-viewer` and pass `{ preset: "atelier-gate" }` or `{ plugins: ["wasm-cloth-stage", "dimensions", "ax-red-zone-report"] }` into `BaseLiteViewerStage`. Developers can also override active plugins at runtime via `?lv_preset=...&lv_plugins=...`.

---

## Changelog & Versioning

Atelier Lite Viewer uses **Beijing time (`Asia/Shanghai`) landing timestamps** as version numbers (`vYYYY.MM.DD.HHMM`). See [CHANGELOG.md](CHANGELOG.md) for the complete version history.

## License

[MIT](LICENSE)
