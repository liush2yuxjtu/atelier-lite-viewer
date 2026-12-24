#!/usr/bin/env python3
"""
Unified Lite Viewer Parent Class (`BaseLiteViewer`) & Plugin Architecture (`LiteViewerPlugin`).
"""

from __future__ import annotations

import abc
import argparse
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence, Set, Tuple

PKG_DIR = Path(__file__).resolve().parent
MANIFEST_PATH = PKG_DIR / "plugin_manifest.json"


def load_plugin_manifest() -> Dict[str, Any]:
    return json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))


MANIFEST = load_plugin_manifest()
VIEWER_VERSION: str = str(MANIFEST.get("viewer_version") or "v2026.12.24.1048")
PRESETS: Dict[str, List[str]] = {
    k: list(v) for k, v in (MANIFEST.get("presets") or {}).items()
}
KNOWN_PLUGIN_IDS: Set[str] = {
    str(item["id"]) for item in (MANIFEST.get("plugins") or []) if item.get("id")
}


@dataclass(frozen=True)
class PluginConfig:
    """Resolved developer plugin configuration passed via CLI args or API."""

    preset: str = "full"
    enabled: Tuple[str, ...] = field(default_factory=tuple)
    disabled: Tuple[str, ...] = field(default_factory=tuple)
    options: Dict[str, Any] = field(default_factory=dict)

    def is_enabled(self, plugin_id: str) -> bool:
        return plugin_id in self.enabled

    def to_dict(self) -> Dict[str, Any]:
        return {
            "viewer_version": VIEWER_VERSION,
            "preset": self.preset,
            "enabled_plugins": list(self.enabled),
            "disabled_plugins": list(self.disabled),
            "is_base_only": len(self.enabled) == 0,
            "options": dict(self.options),
        }


def resolve_plugin_config(
    preset: str = "full",
    plugins: Optional[Sequence[str]] = None,
    enable: Optional[Sequence[str]] = None,
    disable: Optional[Sequence[str]] = None,
    options: Optional[Dict[str, Any]] = None,
) -> PluginConfig:
    preset_key = (preset or "full").strip().lower()
    if plugins is not None and len(plugins) > 0:
        raw: List[str] = []
        for entry in plugins:
            for part in str(entry).split(","):
                tok = part.strip()
                if tok:
                    raw.append(tok)
        if len(raw) == 1 and raw[0].lower() in PRESETS:
            preset_key = raw[0].lower()
            selected = list(PRESETS[preset_key])
        else:
            preset_key = "custom"
            selected = raw
    else:
        if preset_key not in PRESETS:
            valid = ", ".join(sorted(PRESETS.keys()))
            raise ValueError(f"Unknown Lite Viewer preset '{preset}'. Valid presets: {valid}")
        selected = list(PRESETS[preset_key])

    for item in enable or ():
        for part in str(item).split(","):
            tok = part.strip()
            if tok and tok not in selected:
                selected.append(tok)

    disabled_list: List[str] = []
    for item in disable or ():
        for part in str(item).split(","):
            tok = part.strip()
            if tok:
                disabled_list.append(tok)

    unknown = [p for p in (*selected, *disabled_list) if p not in KNOWN_PLUGIN_IDS]
    if unknown:
        valid = ", ".join(sorted(KNOWN_PLUGIN_IDS))
        raise ValueError(f"Unknown Lite Viewer plugin(s): {', '.join(unknown)}. Known: {valid}")

    disabled_set = set(disabled_list)
    final_enabled = tuple(p for p in selected if p not in disabled_set)
    return PluginConfig(
        preset=preset_key,
        enabled=final_enabled,
        disabled=tuple(sorted(disabled_set)),
        options=dict(options or {}),
    )


def add_plugin_cli_args(parser: argparse.ArgumentParser, default_preset: str = "full") -> None:
    grp = parser.add_argument_group("Lite Viewer Base & Plugins")
    grp.add_argument(
        "--preset",
        choices=sorted(PRESETS.keys()),
        default=default_preset,
        help=f"Plugin preset (default: {default_preset}). Use 'base' for base-only or 'atelier-gate' for partial set.",
    )
    grp.add_argument(
        "--plugins",
        action="append",
        default=None,
        help="Explicit comma-separated plugin list (overrides --preset).",
    )
    grp.add_argument(
        "--enable-plugin",
        action="append",
        default=[],
        help="Enable an additional plugin on top of --preset.",
    )
    grp.add_argument(
        "--disable-plugin",
        action="append",
        default=[],
        help="Disable a specific plugin from --preset.",
    )
    grp.add_argument(
        "--list-plugins",
        action="store_true",
        help="Print available presets and plugins as JSON and exit.",
    )
    grp.add_argument(
        "--video-speed",
        choices=("fast", "balanced", "cinema"),
        default="fast",
        help="Default video try-on encoding speed preset (default: fast).",
    )


def plugin_config_from_args(args: argparse.Namespace) -> PluginConfig:
    return resolve_plugin_config(
        preset=getattr(args, "preset", "full"),
        plugins=getattr(args, "plugins", None),
        enable=getattr(args, "enable_plugin", None),
        disable=getattr(args, "disable_plugin", None),
        options={"video_speed": getattr(args, "video_speed", "fast")},
    )


class LiteViewerPlugin(abc.ABC):
    """Abstract base class for every Lite Viewer plugin."""

    plugin_id: str = ""
    title: str = ""
    category: str = "core"
    version: str = VIEWER_VERSION

    def __init__(self, options: Optional[Dict[str, Any]] = None) -> None:
        self.options: Dict[str, Any] = dict(options or {})

    def on_attach(self, viewer: "BaseLiteViewer") -> None:
        return None

    def on_make(self, context: Dict[str, Any]) -> Dict[str, Any]:
        return {}

    def on_bake(self, context: Dict[str, Any]) -> Dict[str, Any]:
        return {}

    def on_display(self, context: Dict[str, Any]) -> Dict[str, Any]:
        return {}

    def handle_get(
        self, path: str, query: Dict[str, List[str]], viewer: "BaseLiteViewer"
    ) -> Optional[Tuple[int, Dict[str, Any]]]:
        return None

    def handle_post(
        self,
        path: str,
        query: Dict[str, List[str]],
        body: bytes,
        headers: Dict[str, str],
        viewer: "BaseLiteViewer",
    ) -> Optional[Tuple[int, Dict[str, Any]]]:
        return None

    def client_descriptor(self) -> Dict[str, Any]:
        return {
            "id": self.plugin_id,
            "title": self.title,
            "category": self.category,
            "version": self.version,
            "options": self.options,
        }


class BaseLiteViewer:
    """Parent class for standalone and embedded Lite Viewers."""

    viewer_kind: str = "base"

    def __init__(
        self,
        plugin_config: Optional[PluginConfig] = None,
        plugin_factories: Optional[Dict[str, Callable[[Dict[str, Any]], LiteViewerPlugin]]] = None,
    ) -> None:
        self.version: str = VIEWER_VERSION
        self.plugin_config: PluginConfig = plugin_config or resolve_plugin_config("full")
        self._plugins: Dict[str, LiteViewerPlugin] = {}
        self.garment_sources: List[Dict[str, Any]] = []

        if plugin_factories:
            for pid in self.plugin_config.enabled:
                factory = plugin_factories.get(pid)
                if factory is not None:
                    self.register_plugin(factory(self.plugin_config.options))

    def register_plugin(self, plugin: LiteViewerPlugin) -> None:
        if not plugin.plugin_id:
            raise ValueError("Plugin must define a non-empty plugin_id")
        self._plugins[plugin.plugin_id] = plugin
        plugin.on_attach(self)

    def get_plugin(self, plugin_id: str) -> Optional[LiteViewerPlugin]:
        return self._plugins.get(plugin_id)

    def has_plugin(self, plugin_id: str) -> bool:
        return plugin_id in self._plugins

    def active_plugins(self) -> List[LiteViewerPlugin]:
        return list(self._plugins.values())

    def register_garment_source(self, engine: str, path: Path, garment_id: Optional[str] = None) -> Dict[str, Any]:
        entry = {
            "id": garment_id or path.stem,
            "engine": engine,
            "path": str(path.resolve()),
        }
        self.garment_sources.append(entry)
        return entry

    def run_lifecycle(self, phase: str, context: Dict[str, Any]) -> Dict[str, Any]:
        if phase not in ("make", "bake", "display"):
            raise ValueError(f"Unsupported lifecycle phase: {phase}")
        method_name = f"on_{phase}"
        results: Dict[str, Any] = {}
        for pid, plugin in self._plugins.items():
            fn = getattr(plugin, method_name, None)
            if callable(fn):
                out = fn(context)
                if out:
                    results[pid] = out
        return results

    def dispatch_plugin_get(self, path: str, query: Dict[str, List[str]]) -> Optional[Tuple[int, Dict[str, Any]]]:
        if path == "/api/plugins":
            return 200, self.plugins_payload()
        if path == "/api/version":
            return 200, {
                "ok": True,
                "viewer": self.viewer_kind,
                "version": self.version,
                "preset": self.plugin_config.preset,
                "enabled_plugins": list(self.plugin_config.enabled),
            }
        for plugin in self._plugins.values():
            resp = plugin.handle_get(path, query, self)
            if resp is not None:
                return resp
        return None

    def dispatch_plugin_post(
        self,
        path: str,
        query: Dict[str, List[str]],
        body: bytes,
        headers: Dict[str, str],
    ) -> Optional[Tuple[int, Dict[str, Any]]]:
        for plugin in self._plugins.values():
            resp = plugin.handle_post(path, query, body, headers, self)
            if resp is not None:
                return resp
        return None

    def plugins_payload(self) -> Dict[str, Any]:
        return {
            "ok": True,
            "viewer": self.viewer_kind,
            "version": self.version,
            "config": self.plugin_config.to_dict(),
            "plugins": [p.client_descriptor() for p in self._plugins.values()],
            "available_presets": PRESETS,
        }

    def client_bootstrap_script(self, ax_report: Optional[Dict[str, Any]] = None) -> str:
        cfg_json = json.dumps(self.plugins_payload(), ensure_ascii=False)
        ax_json = json.dumps(ax_report, ensure_ascii=False) if ax_report is not None else "null"
        return (
            f"window.__LITE_VIEWER_CONFIG__ = {cfg_json};\n"
            f"window.__LITE_VIEWER_AX__ = {ax_json};\n"
        )
