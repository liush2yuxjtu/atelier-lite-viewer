"""Built-in Lite Viewer plugin registry."""

from __future__ import annotations

from typing import Any, Callable, Dict

from lite_viewer.base import LiteViewerPlugin
from lite_viewer.plugins.ax_red_zone import AxRedZoneReportPlugin
from lite_viewer.plugins.core_plugins import (
    ComparePlugin,
    DimensionsPlugin,
    EtCadPlugin,
    FabricLabPlugin,
    FitMapsPlugin,
    MiaGarmentStagePlugin,
    OfflineBakePlugin,
    ReviewWorkbenchPlugin,
    SewingPairsPlugin,
    Style3DEnginePlugin,
    TrackpadMobileGesturesPlugin,
    WasmClothStagePlugin,
)
from lite_viewer.plugins.dxf_editor import DxfEditorPlugin
from lite_viewer.plugins.posture_video import PostureVideoPlugin

BUILTIN_PLUGIN_FACTORIES: Dict[str, Callable[[Dict[str, Any]], LiteViewerPlugin]] = {
    "fit-maps": FitMapsPlugin,
    "ax-red-zone-report": AxRedZoneReportPlugin,
    "dxf-editor": DxfEditorPlugin,
    "posture-video": PostureVideoPlugin,
    "dimensions": DimensionsPlugin,
    "sewing-pairs": SewingPairsPlugin,
    "compare": ComparePlugin,
    "review-workbench": ReviewWorkbenchPlugin,
    "offline-bake": OfflineBakePlugin,
    "fabric-lab": FabricLabPlugin,
    "et-cad": EtCadPlugin,
    "style3d-engine": Style3DEnginePlugin,
    "wasm-cloth-stage": WasmClothStagePlugin,
    "mia-garment-stage": MiaGarmentStagePlugin,
    "trackpad-mobile-gestures": TrackpadMobileGesturesPlugin,
}
