# Atelier Lite Viewer

**ONE unique, zero-dependency, Base + Plugins 3D Garment & Pattern Lite Viewer** uniting CLO3D, Style3D (`.sproj`), LV3D/WASM stages, fused 2D DXF Viewer & Editor, official CLO3D `$red-zone-off` AX diagnostic reports, and accelerated 10-posture video try-on.

- **Current Version**: `v2026.12.24.1048` (timestamp version — see [CHANGELOG.md](CHANGELOG.md))
- **Python runtime**: Pure Python 3.9+ stdlib (`dependencies = []`, zero third-party packages)
- **Browser / TS SDK**: ES Modules + TypeScript parent stage class (`BaseLiteViewerStage`)

## Install & Distribute

### Python CLI & Library (`pip`)

```bash
pip install git+https://github.com/liush2yuxjtu/atelier-lite-viewer.git
```

### Browser / TypeScript SDK (`npm` / `pnpm`, e.g. Atelier Gate)

```bash
pnpm add github:liush2yuxjtu/atelier-lite-viewer
```

## Quick Start (Base + Plugins)

Standalone `lite-viewer` enables the **`full`** plugin preset by default. Developers configure plugins via input args:

```bash
# 1. Inspect all presets and 15 built-in plugins
lite-viewer --list-plugins

# 2. Full standalone Lite Viewer (CLO3D + Style3D fused in ONE server)
lite-viewer --garment /path/to/clo3d_dir --sproj /path/to/garment.sproj

# 3. Pure Base Lite Viewer (zero optional plugins)
lite-viewer --preset base --garment /path/to/clo3d_dir

# 4. Atelier Gate partial-plugin preset
lite-viewer --preset atelier-gate --garment /path/to/clo3d_dir

# 5. Custom plugin selection / disable specific plugins
lite-viewer --plugins fit-maps,ax-red-zone-report,dxf-editor --garment /path/to/clo3d_dir
lite-viewer --disable-plugin compare --video-speed fast --garment /path/to/clo3d_dir

# 6. AX Red-Zone-Off 6-stage bug report (make / display / bake)
lite-viewer --garment /path/to/clo3d_dir --ax-report
```

## Parent Class Inheritance & Extension

### Python

```python
from lite_viewer import BaseLiteViewer, LiteViewerPlugin, resolve_plugin_config

class CustomQcPlugin(LiteViewerPlugin):
    plugin_id = "custom-qc"
    title = "Custom QC"

    def on_display(self, context):
        return {"ok": True, "garment_id": context["garment_id"]}

viewer = BaseLiteViewer(plugin_config=resolve_plugin_config("base"))
viewer.register_plugin(CustomQcPlugin())
```

### TypeScript (`@atelier/lite-viewer/atelier-gate`)

```ts
import {
  BaseLiteViewerStage,
  evaluateAtelierGateRedZoneReport,
  resolveAtelierGatePlugins,
} from "@atelier/lite-viewer/atelier-gate";

const cfg = resolveAtelierGatePlugins({ preset: "atelier-gate" });
```

## Presets & Built-in Plugins

| Preset | Purpose | Enabled Plugins |
| --- | --- | --- |
| `base` / `minimal` | Lean 3D Base Viewer only | `[]` |
| `atelier-gate` | Partial Lite Viewer for Atelier Gate | `wasm-cloth-stage`, `mia-garment-stage`, `trackpad-mobile-gestures`, `dimensions`, `ax-red-zone-report` |
| `full` (default) | Complete standalone Lite Viewer | `fit-maps`, `ax-red-zone-report`, `dxf-editor`, `posture-video`, `dimensions`, `sewing-pairs`, `compare`, `review-workbench`, `offline-bake`, `fabric-lab`, `et-cad`, `style3d-engine`, `trackpad-mobile-gestures` |

## Key Capabilities

- **AX Red-Zone-Off Report (`ax-red-zone-report`)**: Emits `lite-viewer.ax.red-zone-off.v1` JSON covering all 6 official CLO3D verification stages (`stage_1_2d_sewing` through `stage_6_pose_render`) on `make`, `bake`, and `display` (`/api/ax-report`, CLI `--ax-report`, and `window.__LITE_VIEWER_AX__`).
- **Fused DXF Viewer & Editor (`dxf-editor`)**: Combines AAMA/ASTM DXF Blueprint viewing & export with `Pattern2DEngine` Seam Walk, Ghost Align, Edge Offset, Seam Allowance, Ruler, Append-Only Annotations, and Undo/Redo.
- **Fast 10-Posture Video Try-On (`posture-video`)**: Supports `fast` (default), `balanced`, and `cinema` presets with batched `/api/video/frames_batch` binary uploads and CFR H.264 `yuv420p` MP4 encoding.
