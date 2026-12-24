#!/usr/bin/env python3
"""Core Lite Viewer plugins inheriting cleanly from `LiteViewerPlugin`."""

from __future__ import annotations

from lite_viewer.base import LiteViewerPlugin


class FitMapsPlugin(LiteViewerPlugin):
    plugin_id = "fit-maps"
    title = "10-Channel Fit & Physics Maps"
    category = "3d-diagnostics"


class DimensionsPlugin(LiteViewerPlugin):
    plugin_id = "dimensions"
    title = "Avatar & Garment POM Dimensions"
    category = "measurements"


class SewingPairsPlugin(LiteViewerPlugin):
    plugin_id = "sewing-pairs"
    title = "Native Sewing Pairs & Printable Toile Sheet"
    category = "2d-cad"


class ComparePlugin(LiteViewerPlugin):
    plugin_id = "compare"
    title = "Side-by-Side Pattern & 10-Posture Comparison"
    category = "review"


class ReviewWorkbenchPlugin(LiteViewerPlugin):
    plugin_id = "review-workbench"
    title = "Multi-Revision Review Workbench"
    category = "review"


class OfflineBakePlugin(LiteViewerPlugin):
    plugin_id = "offline-bake"
    title = "Offline Standalone HTML & Handoff ZIP Baker"
    category = "delivery"


class FabricLabPlugin(LiteViewerPlugin):
    plugin_id = "fabric-lab"
    title = "Embedded Fabric Physics Lab"
    category = "3d-diagnostics"


class EtCadPlugin(LiteViewerPlugin):
    plugin_id = "et-cad"
    title = "One-Click Boat ET CAD Bridge"
    category = "2d-cad"


class Style3DEnginePlugin(LiteViewerPlugin):
    plugin_id = "style3d-engine"
    title = "Style3D .sproj Engine Adapter"
    category = "engine"


class WasmClothStagePlugin(LiteViewerPlugin):
    plugin_id = "wasm-cloth-stage"
    title = "Browser WASM Cloth Swatch Stage"
    category = "atelier-gate"


class MiaGarmentStagePlugin(LiteViewerPlugin):
    plugin_id = "mia-garment-stage"
    title = "CLO3D Mia Lightweight LV3D Garment Stage"
    category = "atelier-gate"


class TrackpadMobileGesturesPlugin(LiteViewerPlugin):
    plugin_id = "trackpad-mobile-gestures"
    title = "Trackpad Pan/Pinch & Mobile Multi-Touch"
    category = "interaction"
