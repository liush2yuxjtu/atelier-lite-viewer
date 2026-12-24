"""Atelier Lite Viewer — Base + Plugins 3D Garment & Pattern Viewer."""

from lite_viewer.base import (
    BaseLiteViewer,
    KNOWN_PLUGIN_IDS,
    LiteViewerPlugin,
    MANIFEST,
    PRESETS,
    PluginConfig,
    VIEWER_VERSION,
    add_plugin_cli_args,
    plugin_config_from_args,
    resolve_plugin_config,
)
from lite_viewer.server import UnifiedLiteViewer

__version__ = VIEWER_VERSION.lstrip("v")

__all__ = [
    "BaseLiteViewer",
    "KNOWN_PLUGIN_IDS",
    "LiteViewerPlugin",
    "MANIFEST",
    "PRESETS",
    "PluginConfig",
    "UnifiedLiteViewer",
    "VIEWER_VERSION",
    "__version__",
    "add_plugin_cli_args",
    "plugin_config_from_args",
    "resolve_plugin_config",
]
