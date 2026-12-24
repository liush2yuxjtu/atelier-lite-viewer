<div align="center">

<p>
  <strong>English</strong> ·
  <a href="docs/i18n/README.zh-CN.md">简体中文</a> ·
  <a href="docs/i18n/README.ja.md">日本語</a> ·
  <a href="docs/i18n/README.ko.md">한국어</a> ·
  <a href="docs/i18n/README.fr.md">Français</a>
</p>

# Atelier Lite Viewer

### 768 KB, Zero-Dependency 3D Garment, Fit-Map & 2D DXF Viewer

Inspect **CLO 3D** & **Style3D** garments in any browser — with **10 Fit Maps**, **pixel-locked Compare**, **2D DXF Seam-Walk editing**, **10-posture try-on**, **single-file offline HTML**, and **AI `$red-zone-off` reports**.

<p>
  <a href="https://liush2yuxjtu.github.io/atelier-lite-viewer/"><img src="https://img.shields.io/badge/LIVE_DEMO-Play_in_Browser-111318?style=for-the-badge&logo=webgl&logoColor=white" alt="Live Playable Demo" /></a>
  <a href="https://liush2yuxjtu.github.io/atelier-lite-viewer/media/atelier-lite-viewer-demo.mp4"><img src="https://img.shields.io/badge/VIDEO-1440×900_MP4-1A56DB?style=for-the-badge&logo=youtube&logoColor=white" alt="Watch 1440x900 MP4" /></a>
  <a href="https://github.com/liush2yuxjtu/atelier-lite-viewer/releases/tag/v2026.12.24.1048"><img src="https://img.shields.io/badge/WHEEL-768_KB_·_0_Deps-10B981?style=for-the-badge&logo=python&logoColor=white" alt="768 KB Zero-Dep Wheel" /></a>
  <a href="skills/atelier-lite-viewer/SKILL.md"><img src="https://img.shields.io/badge/AGENT-SKILL.md-7C3AED?style=for-the-badge" alt="Agent Skill" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/LICENSE-MIT-F59E0B?style=for-the-badge" alt="MIT License" /></a>
</p>

```bash
pip install git+https://github.com/liush2yuxjtu/atelier-lite-viewer.git && lite-viewer ./rev1 ./rev2
```

<a href="https://liush2yuxjtu.github.io/atelier-lite-viewer/">
  <img src="docs/media/atelier-lite-viewer-preview.gif" alt="Atelier Lite Viewer — 3D Silk Gown, Fit Maps, 10-Posture Try-On & 2D DXF Editor" width="100%" />
</a>

| `768 KB` Wheel | `0` Python Deps | `10` Physics Maps | `5` Compare Modes | `15` Plugins | `0.000` Sync Drift |
| :---: | :---: | :---: | :---: | :---: | :---: |

</div>

---

## Pixel-Locked Compare Studio (`/compare`)

| Synchronized 3D Fit Maps + Live Δ Scorecard | Pixel-Aligned Split-Curtain Wipe (`A ◄► B`) |
| :---: | :---: |
| ![Synchronized Dual-Mannequin Fit Maps and Live Delta Scorecard](docs/media/05-compare-side-fit.png) | ![Pixel-Aligned Split-Curtain 3D Comparison](docs/media/06-compare-split-curtain.png) |

<p align="center">
  <strong>1:1 Physical-Scale 2D Pattern Overlay Diff (Cobalt A vs. Crimson B · Synced Pan & Zoom)</strong><br />
  <img src="docs/media/07-compare-2d-overlay.png" alt="1:1 Physical-Scale 2D DXF Pattern Overlay Diff" width="100%" />
</p>

- **Bi-Directional Camera Lock (`L`)** — Orbit either mannequin with smooth damping; the partner mirrors around its aligned anchor with `0.000` drift.
- **5 Views in 1 Click** — Side-by-Side · Split-Curtain Wipe · Spacebar Blink A/B · 2D Synced · 2D Cobalt/Crimson Overlay Diff.
- **Linked 3D Probe & Δ Pill** — Hover any seam to inspect both garments together with live Red-Zone %, Stress, and Strain deltas.
- **1-Click PNG Export (`E`)** — Export crisp labeled side-by-side or split-curtain comparison PNGs straight from WebGL.

---

## One Studio: 3D PBR · 10 Fit Maps · 10 Postures · 2D DXF Editor

| 1. 3D Silk PBR Stage & Reference | 2. CLO 3D 10-Channel Fit & Physics Maps |
| :---: | :---: |
| ![3D Silk Gown Hero Stage](docs/media/01-hero-3d-silk.png) | ![CLO3D Fit Map Diagnostics](docs/media/02-fit-map-diagnostics.png) |
| **3. Real-Time 10-Posture Try-On** | **4. Curved 2D DXF Seam-Walk & 1 cm Allowance** |
| ![10-Posture Kinematic Try-On](docs/media/03-10posture-motion.png) | ![Curved 2D DXF Seam-Walk Editor](docs/media/04-dxf-seam-walk-editor.png) |

---

## Why Switch?

| Capability | **Atelier Lite Viewer** | **CLO 3D / CLO-SET** | **Style3D** | **VStitcher** | **Generic 3D Viewers** |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Footprint** | **768 KB · 0 deps** | 4–12 GB / SaaS | 5–10 GB / SaaS | 4–8 GB / SaaS | Web only |
| **Offline Single-File HTML (`file://`)** | **Yes (3D + 10 Maps + 2D DXF)** | No | No | No | Mesh only |
| **Multi-Engine (CLO 3D + Style3D)** | **Yes (Unified)** | CLO only | Style3D only | Browzwear only | `.glb`/`.obj` |
| **Locked Compare (Curtain / Blink / 2D Diff)** | **Yes (`0.000` drift)** | Manual | Manual | Limited | No |
| **10 Fit/Physics Maps + 2D Seam-Walk** | **Yes (Browser)** | Desktop only | Desktop only | Desktop only | No |
| **AI Agent `$red-zone-off` JSON + `SKILL.md`** | **Yes (Built-in)** | No | No | No | No |
| **License & Privacy** | **MIT · 100% Local** | Paid / Cloud | Paid / Cloud | Enterprise | Freemium |

---

## Quickstart

```bash
# 1. Install latest (Python CLI + Web Studio) or TypeScript SDK
pip install git+https://github.com/liush2yuxjtu/atelier-lite-viewer.git
# pnpm add github:liush2yuxjtu/atelier-lite-viewer

# 2. Launch unified viewer + /compare studio
lite-viewer ./garment_v1 ./garment_v2

# 3. Bake one offline playable HTML file (zero server required)
python3 -m lite_viewer.engines.bake_standalone_html --garment ./garment_v1 --profile lite --out ./demo.html
```

---

## Expanded Resources & Agent Context (Folded)

<details>
<summary><strong>🤖 Agent Context Pack — Complete Architecture, CLI, HTTP API, <code>$red-zone-off</code> Schema, 15 Plugins & SDK (For AI Agents & Developers)</strong></summary>

### 1. Canonical Ground Truth (Machine-Readable Summary)

```json
{
  "name": "atelier-lite-viewer",
  "repo": "https://github.com/liush2yuxjtu/atelier-lite-viewer",
  "live_demo": "https://liush2yuxjtu.github.io/atelier-lite-viewer/",
  "version_scheme": "vYYYY.MM.DD.HHMM (Asia/Shanghai landing timestamp)",
  "license": "MIT",
  "python_dependencies": 0,
  "wheel_size_kb": 768,
  "supported_inputs": ["CLO 3D dir (.obj/.mtl/.zprj/.dxf)", "Style3D (.sproj + Draco)", "LV3D / WASM cloth"],
  "default_preset": "full",
  "presets": ["base", "minimal", "atelier-gate", "full"],
  "plugin_count": 15,
  "skill_path": "skills/atelier-lite-viewer/SKILL.md",
  "browser_globals": {
    "ax_report": "window.__LITE_VIEWER_AX__",
    "compare_studio": "window.__COMPARE_STUDIO__",
    "posture_studio": "window.__POSTURE_STUDIO__"
  }
}
```

### 2. Install Agent Skill (`SKILL.md`)

```bash
mkdir -p .agents/skills/atelier-lite-viewer
curl -fsSL https://raw.githubusercontent.com/liush2yuxjtu/atelier-lite-viewer/main/skills/atelier-lite-viewer/SKILL.md \
  -o .agents/skills/atelier-lite-viewer/SKILL.md
```

### 3. CLI Reference (`lite-viewer`)

```bash
lite-viewer --list-plugins                                          # Print full plugin_manifest.json
lite-viewer --garment ./clo_dir --sproj ./sample.sproj              # Mixed CLO3D + Style3D session
lite-viewer --run-root ./batch_run --host 127.0.0.1 --port 8790     # Multi-garment dataset root
lite-viewer --preset base --garment ./clo_dir                       # Pure base stage (0 optional plugins)
lite-viewer --preset atelier-gate --garment ./clo_dir               # Embedded Atelier Gate partial subset
lite-viewer --plugins fit-maps,compare,dxf-editor ./v1 ./v2         # Explicit comma-separated plugin list
lite-viewer --disable-plugin compare --video-speed fast ./clo_dir   # Disable specific plugin + fast MP4
lite-viewer --garment ./clo_dir --ax-report --out ./ax.json         # Emit display-phase $red-zone-off JSON
lite-viewer --garment ./clo_dir --make --out ./make_ax.json         # Emit make-phase $red-zone-off JSON
```

**Offline Baker CLI (`lite_viewer.engines.bake_standalone_html`)**:
- `--garment <dir>` (repeatable) or `--run-root <dir>`
- `--profile lite` (compact, omits raw ZPRJ/OBJ downloads) | `--profile full` (includes downloads) | `--profile review --spu <id> --max-bytes <N>`
- `--zip [out.zip]` with `--golden-dxf <path>` and `--design-artifact <path>` for pattern-expert handoff packages.

### 4. HTTP & REST API Contract

| Method & Route | Purpose | Notes |
| :--- | :--- | :--- |
| `GET /` · `GET /garment/<spu>` · `GET /designer/<spu>` | Unified 3D/2D viewer entry | Injects plugin bootstrap & `window.__LITE_VIEWER_AX__` |
| `GET /compare?left=<id>&right=<id>&layout=<mode>` | Synchronized Compare Studio | `layout`: `side` \| `curtain` \| `blink` \| `pattern` \| `pattern-overlay`; HTTP 403 if `compare` plugin disabled |
| `GET /api/health` | Server health, version, active preset & enabled plugins | Pure JSON |
| `GET /api/state` · `GET /api/garments` | Garment catalog (`items`, `quarantined_items`, disk capabilities) | Used by `/` and `/compare` |
| `GET /api/plugins` | Full manifest + active runtime preset/plugin flags | Runtime override via `?lv_preset=...&lv_plugins=...` |
| `GET /api/ax-report?phase=make\|bake\|display&garment_id=<id>` | Deterministic `$red-zone-off` AX JSON report | Schema `lite-viewer.ax.red-zone-off.v1` |
| `GET /api/garment.bin?id=<id>` · `GET /api/avatar.bin?id=<id>` | Binary `style3d-sproj-lite-v3` garment & avatar bundles | Cached in-memory per garment dir |
| `GET /api/dxf/svg?id=<id>&compact=1` · `GET /api/dxf/json?id=<id>` | 2D AAMA/ASTM DXF SVG (`data-px-per-mm`) & curve JSON (`outer_rings`, `grainlines`) | Drives both 2D compare & `Pattern2DEngine` |
| `GET /api/dxf/editor/state` · `POST /api/dxf/editor/<action>` | Append-only DXF editor state & ops | Non-destructive overlays |
| `GET /api/video/capabilities` · `POST /api/video/start\|frame\|frames_batch\|finish\|abort` | Locked-CFR H.264 MP4 recording pipeline | Presets: `fast`, `balanced`, `cinema` |
| `GET /files/<scope>/<spu>/<filename>` · `GET /api/tex?id=<id>&name=<tex>` | Safe sandboxed asset & texture serving | Path-traversal guarded |

### 5. AX `$red-zone-off` JSON Contract (`lite-viewer.ax.red-zone-off.v1`)

Emitted automatically on `make`, `bake`, and `display` across the 6 official CLO 3D QA stages (`sewing-length`, `simulation-accuracy`, `fit-maps`, `collision-normals`, `pom-dimensions`, `pose-qa`):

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

### 6. Architecture, Presets & Complete 15-Plugin Registry

```mermaid
flowchart LR
  Base["BaseLiteViewer (Python) / BaseLiteViewerStage (TypeScript)"]
  Base --> P1["base / minimal (0 plugins)"]
  Base --> P2["atelier-gate (5 partial plugins)"]
  Base --> P3["full (default · 13 standalone plugins)"]
  P2 --> AG["Atelier Gate Web Workbench"]
  P3 --> CLI["CLI: lite-viewer (/ + /compare + DXF + Video)"]
  P3 --> Bake["Single-File Offline HTML + Handoff ZIP"]
```

| Plugin ID | Category | Targets | Role |
| :--- | :--- | :--- | :--- |
| `fit-maps` | `3d-diagnostics` | Python, Browser | 10-channel Fit, Pressure, Stress, Strain, Air-Gap, Wrinkle, Textured, Clay, Pieces, Normals + probe |
| `ax-red-zone-report` | `ax` | Python, Browser, Atelier Gate | 6-stage CLO 3D `$red-zone-off` structured JSON bug report on `make`/`bake`/`display` |
| `compare` | `review` | Python, Browser | `SyncedCompareRig` dual/multi-mannequin compare (`/compare` + inline `#section-ab-compare`) |
| `dxf-editor` | `2d-cad` | Python, Browser | Curved `outer_rings` DXF blueprint + `Pattern2DEngine` Seam Walk, Ghost Align, Edge Offset, 1 cm Allowance |
| `posture-video` | `motion-video` | Python, Browser | 17-joint DQS 10-posture kinematic try-on + batched CFR H.264 MP4 recorder |
| `dimensions` | `measurements` | Python, Browser, Atelier Gate | Avatar vs. garment POM dimensions + M40 ease delta |
| `sewing-pairs` | `2d-cad` | Python, Browser | Native `.zprj` sewing groups, 3D seam overlay & printable toile sheet |
| `review-workbench` | `review` | Python, Browser | Multi-revision Designer/Patternmaker sign-off (`/review`, SQLite + SHA-256 receipts) |
| `offline-bake` | `delivery` | Python | Single-file offline HTML baker (`--full`/`--lite`/`--profile review`) + `--zip` handoff |
| `fabric-lab` | `3d-diagnostics` | Python, Browser | Embedded WASM fabric drape & hand-feel lab (`/fabric-lab/`) |
| `et-cad` | `2d-cad` | Python, Browser | One-click Boat Wine ET CAD bridge (`etdxf://`) |
| `style3d-engine` | `engine` | Python, Browser | Native Style3D `.sproj` parser & Draco mesh loader |
| `wasm-cloth-stage` | `atelier-gate` | Atelier Gate, Browser | Zero-backend browser WASM cloth swatch stage |
| `mia-garment-stage` | `atelier-gate` | Atelier Gate, Browser | Zero-backend CLO 3D Mia LV3D garment & POM stage |
| `trackpad-mobile-gestures` | `interaction` | Browser, Atelier Gate | Mac trackpad pan/pinch separation + mobile multi-touch zoom |

### 7. Parent Class Inheritance (Python & TypeScript SDK)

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

### 8. Compare Studio Automation & Keyboard Shortcuts

- **Programmatic Handle (`window.__COMPARE_STUDIO__`)**: `.rig`, `.panes`, `.getLayout()`, `.setLayout(mode)`, `.setCurtainRatio(0..1)`, `.setBlinkSide('left'|'right')`, `.framePair()`, `.getDelta()`, `.getCameras()`.
- **Camera Sync Invariants**: Master keeps `enableDamping = true`; followers mirror instantaneously around per-mannequin `getAnchorCenter()` with zeroed `_sphericalDelta`/`_panOffset`/`_scale` inertia (`0.000` verified sync error on initial load, left drag, right drag, and unlock→re-lock).
- **Shortcuts**: `1`–`5` Front/Back/Left/Right/3/4 · `L` Lock/Unlock · `Space` Blink A↔B · `X` Swap · `R` Reframe · `E` Export PNG · `M/F/C/T/S/G/K` Maps · `A/O/W` Avatar/Seamlines/Wireframe.

</details>

<details>
<summary><strong>🎬 6-Frame ZoomCut Walkthrough Storyboard & Full 1440×900 MP4</strong></summary>

<br />

![Atelier Lite Viewer 6-Frame ZoomCut Storyboard](docs/media/atelier-lite-viewer-demo-filmstrip.png)

- **Full CFR 30fps H.264 MP4 (`1440×900`, zero-flicker verified)**: [Stream / Download `atelier-lite-viewer-demo.mp4`](https://liush2yuxjtu.github.io/atelier-lite-viewer/media/atelier-lite-viewer-demo.mp4)
- **Live Playable Demo**: [https://liush2yuxjtu.github.io/atelier-lite-viewer/](https://liush2yuxjtu.github.io/atelier-lite-viewer/)

</details>

<details>
<summary><strong>❓ Frequently Asked Questions (FAQ)</strong></summary>

- **View CLO 3D or Style3D `.sproj` in a browser without desktop CAD?** Run `pip install git+https://github.com/liush2yuxjtu/atelier-lite-viewer.git` then `lite-viewer --garment <clo_dir>` or `lite-viewer --sproj <file.sproj>`.
- **Compare two 3D garments with locked cameras & split-curtain wipe?** Run `lite-viewer ./rev1 ./rev2` and open `http://127.0.0.1:8790/compare`. Both mannequins sync with `0.000` drift across Side-by-Side, Split-Curtain, Blink A/B, and 1:1 2D Overlay Diff.
- **Share a 3D garment + curved 2D DXF pattern as one offline file?** Bake with `bake_standalone_html.py --profile lite`. The output `.html` runs offline over `file://` or GitHub Pages.
- **Auto-detect CLO 3D fit red zones from an AI agent?** Run `lite-viewer --garment <dir> --ax-report`, query `GET /api/ax-report`, or read `window.__LITE_VIEWER_AX__`.
- **Embed a partial subset in React / Next.js?** Install `@atelier/lite-viewer` and pass `{ preset: "atelier-gate" }` into `BaseLiteViewerStage`.

</details>

---

<div align="center">
  <sub>Versioned by Beijing time (<code>Asia/Shanghai</code>) landing timestamps — <a href="CHANGELOG.md">CHANGELOG.md</a> · <a href="LICENSE">MIT License</a></sub>
</div>
