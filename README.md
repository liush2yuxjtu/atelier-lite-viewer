<div align="center">

# Atelier Lite Viewer

### The 768 KB, Zero-Dependency 3D Garment, Fit-Map & 2D DXF Viewer Built for Fashion Teams and AI Agents

Inspect **CLO 3D** and **Style3D** garments in any browser — with **10 Fit/Physics Maps**, **pixel-locked multi-mannequin comparison**, **2D DXF Seam-Walk editing**, **10-posture video try-on**, **offline single-file HTML baking**, and **automated `$red-zone-off` AI bug reports**.

<p>
  <a href="https://liush2yuxjtu.github.io/atelier-lite-viewer/"><img src="https://img.shields.io/badge/LIVE_DEMO-Play_in_Browser-111318?style=for-the-badge&logo=webgl&logoColor=white" alt="Live Playable Demo" /></a>
  <a href="https://liush2yuxjtu.github.io/atelier-lite-viewer/media/atelier-lite-viewer-demo.mp4"><img src="https://img.shields.io/badge/WATCH_VIDEO-1440×900_MP4-1A56DB?style=for-the-badge&logo=youtube&logoColor=white" alt="Watch 1440x900 MP4 Walkthrough" /></a>
  <a href="https://github.com/liush2yuxjtu/atelier-lite-viewer/releases/tag/v2026.12.24.1048"><img src="https://img.shields.io/badge/WHEEL-768_KB_·_0_Deps-10B981?style=for-the-badge&logo=python&logoColor=white" alt="768 KB Zero-Dep Wheel" /></a>
  <a href="skills/atelier-lite-viewer/SKILL.md"><img src="https://img.shields.io/badge/AGENT_SKILL-SKILL.md-7C3AED?style=for-the-badge" alt="Agent Skill Included" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/LICENSE-MIT-F59E0B?style=for-the-badge" alt="MIT License" /></a>
</p>

```bash
pip install git+https://github.com/liush2yuxjtu/atelier-lite-viewer.git && lite-viewer ./garment_v1 ./garment_v2
```

[**Play the Live Offline 3D Demo →**](https://liush2yuxjtu.github.io/atelier-lite-viewer/) · [**Watch Full 30fps MP4 →**](https://liush2yuxjtu.github.io/atelier-lite-viewer/media/atelier-lite-viewer-demo.mp4) · [**Read Changelog →**](CHANGELOG.md) · [**Load Agent Skill →**](skills/atelier-lite-viewer/SKILL.md)

<br />

<a href="https://liush2yuxjtu.github.io/atelier-lite-viewer/">
  <img src="docs/media/atelier-lite-viewer-preview.gif" alt="Atelier Lite Viewer — Live 3D Silk Gown, CLO3D Fit Maps, 10-Posture Kinematic Try-On & Curved 2D DXF Editor" width="100%" />
</a>

| `768 KB` Wheel | `0` Python Deps | `10` Physics Maps | `5` Synced Compare Modes | `15` Modular Plugins | `0.000` Camera Sync Drift |
| :---: | :---: | :---: | :---: | :---: | :---: |

</div>

---

## Why Teams & AI Agents Switch to Atelier Lite Viewer

Reviewing a 3D garment usually forces a bad trade-off: launch a **10 GB commercial CAD suite** just to spin a sample, upload confidential collections to a **paid SaaS cloud viewer**, or trade **flat screenshots** that hide red-zone tightness, flipped normals, and 2 mm seam mismatches.

**Atelier Lite Viewer** replaces that entire loop with **one open-source, local-first, Base + Plugins studio** that boots in under 1 second and bakes into a single offline `.html` file you can send over WeChat, Slack, email, or GitHub Pages.

---

## Flagship Spotlight: Pixel-Locked Multi-Mannequin Compare (`/compare`)

Pass two or more garment folders (`lite-viewer ./v1 ./v2`) and open `/compare` — or compare variants directly inside baked offline HTMLs. Every viewport runs on the shared **`SyncedCompareRig`** engine:

- **0.000-Drift Bi-Directional Camera Lock (`L`)** — Orbit, pan, or zoom either mannequin with smooth master damping; the partner follows frame-for-frame around its aligned anchor center, even if raw world origins or avatar heights differ.
- **Pixel-Aligned Split-Curtain Wipe (`卷帘`)** — Overlap two locked 3D mannequins pixel-for-pixel and drag the vertical divider (`0%–100%`) to spot millimeter collar, shoulder, sleeve, and hem shifts instantly.
- **Zero-Saccade Blink A/B (`闪切`)** — Press `Space` to flip instantaneously between Revision A and Revision B at the exact same camera coordinates.
- **Linked 3D Hover Probe & Live Δ Scorecard** — Hover any seam or fabric zone in Fit/Stress/Strain/Pressure/Air-Gap/Wrinkle mode to raycast both garments simultaneously, paired with a live `A → B` delta pill (Red-Zone %, P95 Stress kPa, P95 Strain %, piece count).
- **1:1 Physical-Scale 2D Overlay Diff (`2D 叠图`)** — Superpose Pattern A (cobalt) and Pattern B (crimson) at identical `mm` scale (`data-px-per-mm`) with synchronized wheel zoom, drag pan, and opacity crossfade.
- **1-Click Composite PNG Export (`E`)** — Export a crisp labeled Side-by-Side or Split-Curtain PNG straight from the live WebGL canvases.

| Synchronized 3D Fit Maps + Live Δ Scorecard | Pixel-Aligned Split-Curtain Wipe (`A ◄► B`) |
| :---: | :---: |
| ![Synchronized Dual-Mannequin Fit Maps and Quantitative Delta Scorecard](docs/media/05-compare-side-fit.png) | ![Pixel-Aligned Split-Curtain 3D Comparison](docs/media/06-compare-split-curtain.png) |

<p align="center">
  <strong>1:1 Physical-Scale 2D Pattern Overlay Diff (Synchronized Pan & Zoom · Cobalt A vs. Crimson B)</strong><br />
  <img src="docs/media/07-compare-2d-overlay.png" alt="1:1 Physical Scale 2D DXF Pattern Overlay Diff in Cobalt and Crimson" width="100%" />
</p>

---

## Complete Visual Tour: One Studio for 3D, Physics, Motion & 2D CAD

| 1. 3D Silk PBR Stage & Reference View | 2. 10-Channel CLO 3D Fit / Stress / Strain / Pressure Maps |
| :---: | :---: |
| ![3D Silk Gown Hero Stage](docs/media/01-hero-3d-silk.png) | ![CLO3D Fit Map Diagnostics](docs/media/02-fit-map-diagnostics.png) |
| **3. Real-Time 10-Posture Kinematic Try-On** | **4. Fused Curved 2D DXF Seam-Walk & 1 cm Allowance Editor** |
| ![10-Posture Kinematic Try-On](docs/media/03-10posture-motion.png) | ![Fused Curved 2D DXF Pattern2DEngine Editor](docs/media/04-dxf-seam-walk-editor.png) |

<details>
<summary><strong>6-Frame ZoomCut Walkthrough Storyboard & Full 1440×900 MP4</strong></summary>

<br />

![Atelier Lite Viewer 6-Frame ZoomCut Storyboard](docs/media/atelier-lite-viewer-demo-filmstrip.png)

- **Full CFR 30fps H.264 MP4 (`1440×900`, zero-flicker verified)**: [Stream / Download `atelier-lite-viewer-demo.mp4`](https://liush2yuxjtu.github.io/atelier-lite-viewer/media/atelier-lite-viewer-demo.mp4)
- **Live Interactive Offline Demo (GitHub Pages)**: [https://liush2yuxjtu.github.io/atelier-lite-viewer/](https://liush2yuxjtu.github.io/atelier-lite-viewer/)

</details>

---

## 10-Second Workflows by Role

<table>
<tr>
<td width="50%" valign="top">

### Pattern Makers & Tech Designers
Compare before/after revisions with locked cameras, 10 Fit Maps, and 1:1 2D DXF overlay diff:
```bash
lite-viewer ./rev1_dir ./rev2_dir
# Open http://127.0.0.1:8790/compare
```

</td>
<td width="50%" valign="top">

### Fashion Designers & Merchandisers
Bake any garment into **one self-contained offline `.html` file** (works over `file://`, WeChat, Slack, or GitHub Pages):
```bash
python3 -m lite_viewer.engines.bake_standalone_html \
  --garment ./my_gown --profile lite --out ./gown_demo.html
```

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Frontend & Workbench Engineers
Embed only the plugins your app needs (like **Atelier Gate**) via `BaseLiteViewerStage` or CLI presets:
```bash
pnpm add github:liush2yuxjtu/atelier-lite-viewer
lite-viewer --preset atelier-gate ./my_gown
```

</td>
<td width="50%" valign="top">

### AI Fashion & QA Agents (AX)
Run automated 6-stage CLO 3D `$red-zone-off` verification and get structured repair actions in JSON:
```bash
lite-viewer --garment ./my_gown --ax-report
# Also exposed at GET /api/ax-report & window.__LITE_VIEWER_AX__
```

</td>
</tr>
</table>

---

## First-Class AX (Agent Experience): `$red-zone-off` Bug Reports & Agent Skill

Traditional 3D viewers only render pixels for human eyes. **Atelier Lite Viewer** treats AI agents as first-class citizens across `make`, `bake`, and `display` phases by running the official 6-stage CLO 3D `$red-zone-off` diagnostic checklist and emitting deterministic JSON:

```json
{
  "schema": "lite-viewer.ax.red-zone-off.v1",
  "phase": "display",
  "garment_id": "Nocturne-Silk-Gown",
  "verdict": "WARN",
  "red_zones": [
    {
      "stage": "fit-maps",
      "severity": "warn",
      "metric": "fit_cant_wear_pct",
      "value": 0.5,
      "clo_fix_action": "Add +6 mm side-seam ease at high-bust and re-simulate at 5 mm Particle Distance."
    }
  ]
}
```

### Drop-In Agent Skill (`SKILL.md`)

Copy or symlink [`skills/atelier-lite-viewer/SKILL.md`](skills/atelier-lite-viewer/SKILL.md) into your `.agents/skills/` folder so **Claude Code**, **Codex**, **Antigravity**, **Cursor**, and **T3 Code** agents automatically know how to launch `lite-viewer`, toggle presets, inspect `/compare`, parse `$red-zone-off` diagnostics, and bake offline HTML deliverables:

```bash
mkdir -p .agents/skills/atelier-lite-viewer
curl -fsSL https://raw.githubusercontent.com/liush2yuxjtu/atelier-lite-viewer/main/skills/atelier-lite-viewer/SKILL.md \
  -o .agents/skills/atelier-lite-viewer/SKILL.md
```

---

## Comparison: Atelier Lite Viewer vs. Other 3D Fashion Viewers

| Capability | **Atelier Lite Viewer (Open Source)** | **CLO 3D Desktop / CLO-SET** | **Style3D Studio / Cloud** | **Browzwear VStitcher / Stylezone** | **Generic 3D Viewers (Sketchfab / model-viewer)** |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Install Footprint** | **768 KB wheel (0 Python deps)** | 4–12 GB desktop / SaaS | 5–10 GB desktop / SaaS | 4–8 GB desktop / SaaS | Web embed only |
| **Offline Single-File HTML (`file://`)** | **Yes (3D + 10 Maps + Curved 2D DXF)** | No | No | No | Partial (mesh only) |
| **Multi-Engine (CLO 3D + Style3D `.sproj`)** | **Yes (ONE unified viewer)** | CLO 3D only | Style3D only | Browzwear only | `.glb` / `.obj` only |
| **Locked Multi-Mannequin Compare (Side / Curtain / Blink / 2D Diff)** | **Yes (`0.000` drift + live Δ scorecard)** | Limited / manual | Limited / manual | Limited | No |
| **10 Fit & Physics Maps (Fit, Stress, Strain, Pressure, Air-Gap, Wrinkle)** | **Yes (WebGL + linked 3D point probe)** | Desktop / limited web | Desktop | Desktop | No |
| **Curved 2D AAMA/ASTM DXF Blueprint + Seam-Walk Editor** | **Yes (Seam Walk, Ghost Align, 1 cm Allowance)** | Desktop CAD only | Desktop CAD only | Desktop CAD only | No |
| **AI Agent AX Bug Report (`$red-zone-off` JSON + `SKILL.md`)** | **Yes (auto on `make` / `bake` / `display`)** | No | No | No | No |
| **10-Posture Dynamic Try-On & Fast CFR MP4 Recording** | **Yes (17-joint DQS + batched FFmpeg)** | Heavy desktop render | Desktop render | Desktop render | Static / manual rig |
| **Base + Plugins SDK (`BaseLiteViewer` / `BaseLiteViewerStage`)** | **Yes (Python + TS · 3 presets · 15 plugins)** | Closed monolith | Closed monolith | Closed monolith | JS viewer only |
| **Privacy & Execution** | **100% local-first or offline HTML** | Cloud upload | Cloud upload | Cloud upload | Cloud upload |
| **License & Cost** | **MIT Open Source (Free)** | Commercial paid | Commercial paid | Commercial enterprise | Freemium / paid |

---

## Modular Architecture: Base + 15 Plugins

```mermaid
flowchart LR
  Base["BaseLiteViewer (Python) / BaseLiteViewerStage (TypeScript)"]
  Base --> P1["Preset: base (0 optional plugins)"]
  Base --> P2["Preset: atelier-gate (5 partial plugins)"]
  Base --> P3["Preset: full (Default · 13 standalone plugins)"]

  P2 --> AG["Atelier Gate Web Workbench (WASM Cloth · Mia LV3D · POM · AX Red-Zone)"]
  P3 --> CLI["Unified CLI: lite-viewer (CLO 3D · Style3D · /compare · DXF Editor · 10-Posture Video)"]
  P3 --> Bake["Single-File Offline HTML (GitHub Pages · file:// · Handoff ZIP)"]
```

| Preset | Target Use Case | Enabled Plugins |
| :--- | :--- | :--- |
| `base` / `minimal` | Lean 3D mesh & camera stage only | `[]` |
| `atelier-gate` | Embedded partial Lite Viewer for web workbenches | `wasm-cloth-stage`, `mia-garment-stage`, `trackpad-mobile-gestures`, `dimensions`, `ax-red-zone-report` |
| `full` *(default)* | Complete standalone fashion QA, Compare, DXF & Video studio | `fit-maps`, `ax-red-zone-report`, `dxf-editor`, `posture-video`, `dimensions`, `sewing-pairs`, `compare`, `review-workbench`, `offline-bake`, `fabric-lab`, `et-cad`, `style3d-engine`, `trackpad-mobile-gestures` |

### Extend via Parent Class Inheritance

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

## Reference (Expandable)

<details>
<summary><strong>Installation Options & CLI Arguments</strong></summary>

```bash
# Latest main (recommended — includes 100x Synced Compare Studio)
pip install git+https://github.com/liush2yuxjtu/atelier-lite-viewer.git

# Prebuilt 768 KB wheel (zero third-party Python dependencies)
pip install https://github.com/liush2yuxjtu/atelier-lite-viewer/releases/download/v2026.12.24.1048/atelier_lite_viewer-2026.12.24.1048-py3-none-any.whl

# TypeScript / Browser SDK (for React / Next.js / Atelier Gate)
pnpm add github:liush2yuxjtu/atelier-lite-viewer

# Common CLI invocations
lite-viewer --list-plugins
lite-viewer ./garment_a ./garment_b                                 # Open / and /compare together
lite-viewer --garment ./clo_dir --sproj ./style3d_sample.sproj      # Unified CLO3D + Style3D session
lite-viewer --preset base --garment ./clo_dir                       # Base viewer only
lite-viewer --preset atelier-gate --garment ./clo_dir               # Embedded partial preset
lite-viewer --plugins fit-maps,compare,dxf-editor ./clo_a ./clo_b   # Explicit plugin selection
lite-viewer --disable-plugin compare --video-speed fast ./clo_dir   # Disable a plugin + fast MP4 encode
lite-viewer --garment ./clo_dir --ax-report --out ./ax_report.json  # Export $red-zone-off AX report
```

</details>

<details>
<summary><strong>All 15 Plugins Directory (<code>plugin_manifest.json</code>)</strong></summary>

| Plugin ID | Category | Targets | Description |
| :--- | :--- | :--- | :--- |
| `fit-maps` | `3d-diagnostics` | Python, Browser | 10-channel Fit, Pressure, Stress, Strain, Air-Gap, Wrinkle, Textured, Clay, Pieces & Normals + point probe |
| `ax-red-zone-report` | `ax` | Python, Browser, Atelier Gate | Official 6-stage CLO3D `$red-zone-off` structured bug report on `make` / `bake` / `display` |
| `compare` | `review` | Python, Browser | Synchronized multi-mannequin 3D/2D compare (`/compare` + inline `#section-ab-compare`) with Side-by-Side, Split-Curtain, Blink A/B, 2D Overlay Diff & PNG export |
| `dxf-editor` | `2d-cad` | Python, Browser | Fused curved AAMA/ASTM DXF blueprint viewer + `Pattern2DEngine` Seam Walk, Ghost Align, Edge Offset, 1 cm Allowance, Ruler & Annotations |
| `posture-video` | `motion-video` | Python, Browser | 17-joint DQS 10-posture kinematic try-on + batched CFR H.264 MP4 recording (`fast` / `balanced` / `cinema`) |
| `dimensions` | `measurements` | Python, Browser, Atelier Gate | Avatar vs. garment POM dimensions with M40 size-chart ease deltas |
| `sewing-pairs` | `2d-cad` | Python, Browser | Native `.zprj` sewing group readback, 3D seam overlay & printable toile pairing sheet |
| `review-workbench` | `review` | Python, Browser | Multi-revision Designer / Patternmaker sign-off workbench (`/review`) with SQLite + SHA-256 receipts |
| `offline-bake` | `delivery` | Python | Single-file `--full` / `--lite` / `--profile review` offline HTML baker + `--zip` handoff bundler |
| `fabric-lab` | `3d-diagnostics` | Python, Browser | Embedded WASM fabric drape and hand-feel calibration lab (`/fabric-lab/`) |
| `et-cad` | `2d-cad` | Python, Browser | One-click Boat Wine ET CAD bridge via `etdxf://` |
| `style3d-engine` | `engine` | Python, Browser | Native Style3D `.sproj` parser and Draco mesh loader inside the unified Lite Viewer |
| `wasm-cloth-stage` | `atelier-gate` | Atelier Gate, Browser | Zero-backend browser WASM cloth physics swatch stage |
| `mia-garment-stage` | `atelier-gate` | Atelier Gate, Browser | Zero-backend CLO 3D Mia lightweight LV3D garment & POM ribbon stage |
| `trackpad-mobile-gestures` | `interaction` | Browser, Atelier Gate | Separates Mac trackpad pan vs. pinch zoom and enables mobile multi-touch zoom |

</details>

<details>
<summary><strong>Keyboard Shortcuts & HTTP API Endpoints</strong></summary>

### Compare Studio (`/compare`) Shortcuts
| Key | Action | Key | Action |
| :---: | :--- | :---: | :--- |
| `1`–`5` | Front / Back / Left / Right / 3/4 synced camera | `L` | Lock / Unlock dual-mannequin camera sync |
| `Space` | Blink toggle `A ↔ B` (in Blink mode) | `X` | Swap Left / Right garments |
| `R` | Reframe both mannequins to union bounds | `E` | Export composite comparison PNG |
| `M` / `F` / `C` / `T` / `S` / `G` / `K` | Textured / Fit / Pressure / Stress / Strain / Air-Gap / Wrinkle | `A` / `O` / `W` | Toggle Avatar / Seam Outlines / Wireframe |

### Core HTTP Endpoints
- `GET /` — Unified 3D Garment & 2D DXF Viewer
- `GET /compare?left=<id>&right=<id>&layout=side|curtain|blink|pattern|pattern-overlay` — Synchronized Compare Studio
- `GET /api/health` · `GET /api/state` · `GET /api/garments` · `GET /api/plugins`
- `GET /api/garment.bin?id=<id>` · `GET /api/avatar.bin?id=<id>` · `GET /api/dxf/svg?id=<id>`
- `GET /api/ax-report?phase=display` — Structured `$red-zone-off` JSON diagnostics

</details>

---

## Frequently Asked Questions (FAQ)

### How do I view CLO 3D or Style3D `.sproj` garments in a browser without desktop CAD software?
Install `atelier-lite-viewer` (`pip install git+https://github.com/liush2yuxjtu/atelier-lite-viewer.git`) and run `lite-viewer --garment <clo_dir>` or `lite-viewer --sproj <file.sproj>`. It launches a zero-dependency local server with PBR silk/fabric rendering, 10 Fit/Physics Maps, and 2D DXF viewing in under 1 second.

### How do I compare two 3D garment revisions with synchronized cameras and split-curtain wipe?
Run `lite-viewer ./rev1 ./rev2` and open `http://127.0.0.1:8790/compare`. Both mannequins lock to an aligned anchor camera with `0.000` drift by default, supporting Side-by-Side Fit Maps, pixel-aligned Split-Curtain Wipe (`卷帘`), Spacebar Blink A/B (`闪切`), 1:1 2D Cobalt/Crimson Overlay Diff (`2D 叠图`), and 1-click PNG export.

### How can I share a 3D garment and curved 2D DXF pattern as one offline file?
Bake the garment with `bake_standalone_html.py` (`--profile lite` or `--profile full`). The resulting single `.html` file embeds the 3D mesh, avatar, PBR textures, 10 Fit Maps, inline `Pattern2DEngine` curved DXF editor, and `$red-zone-off` report with zero server required — try the [Live GitHub Pages Demo](https://liush2yuxjtu.github.io/atelier-lite-viewer/).

### How can an AI agent automatically detect CLO 3D fit red zones, flipped normals, or seam mismatches?
Run `lite-viewer --garment <dir> --ax-report`, query `GET /api/ax-report`, or read `window.__LITE_VIEWER_AX__` inside baked HTML. The `ax-red-zone-report` plugin outputs a deterministic `lite-viewer.ax.red-zone-off.v1` JSON report mapping every red zone to a concrete CLO 3D repair action.

### Can I embed only a few Lite Viewer plugins inside my own React or Next.js app?
Yes. Install `@atelier/lite-viewer` and pass `{ preset: "atelier-gate" }` or `{ plugins: ["wasm-cloth-stage", "dimensions", "ax-red-zone-report"] }` into `BaseLiteViewerStage`. You can also toggle plugins at runtime via `?lv_preset=...&lv_plugins=...`.

---

## Versioning, Changelog & License

Atelier Lite Viewer uses **Beijing time (`Asia/Shanghai`) landing timestamps** (`vYYYY.MM.DD.HHMM`) as version numbers. See [CHANGELOG.md](CHANGELOG.md) for verified per-commit UX, DX, and AX release notes.

Released under the [MIT License](LICENSE).
