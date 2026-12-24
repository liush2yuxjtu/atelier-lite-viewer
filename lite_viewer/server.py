#!/usr/bin/env python3
"""
Standalone Distributable Lite Viewer Server (`lite_viewer.server`).

Zero dependency on external monorepos: serves all web assets, parsers, DXF editor,
fast batched video recorder, and `$red-zone-off` AX diagnostic reports directly from
the installed `lite_viewer` package.
"""

from __future__ import annotations

import argparse
import json
import mimetypes
import sys
import urllib.parse
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from lite_viewer.base import (
    BaseLiteViewer,
    MANIFEST,
    PluginConfig,
    add_plugin_cli_args,
    plugin_config_from_args,
)
from lite_viewer.plugins import BUILTIN_PLUGIN_FACTORIES

PKG_DIR = Path(__file__).resolve().parent
WEB_DIR = PKG_DIR / "web"
ENGINES_DIR = PKG_DIR / "engines"

if str(ENGINES_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINES_DIR))


class UnifiedLiteViewer(BaseLiteViewer):
    """ONE unique distributable Lite Viewer inheriting from `BaseLiteViewer`."""

    viewer_kind = "atelier-lite-viewer"

    def __init__(self, plugin_config: Optional[PluginConfig] = None) -> None:
        super().__init__(
            plugin_config=plugin_config,
            plugin_factories=BUILTIN_PLUGIN_FACTORIES,
        )
        self._video_hub = None
        if self.has_plugin("posture-video"):
            try:
                from lite_viewer.engines import video_recorder_api

                self._video_hub = video_recorder_api.get_video_hub()
            except Exception:
                self._video_hub = None
        self._sproj_cache: Dict[str, Dict[str, Any]] = {}
        self._clo_cache: Dict[str, Dict[str, Any]] = {}

    def add_garment_path(self, raw_path: str) -> Dict[str, Any]:
        p = Path(raw_path).expanduser().resolve()
        if p.is_file() and p.suffix.lower() == ".sproj":
            if not self.has_plugin("style3d-engine"):
                raise RuntimeError("Style3D .sproj input requires plugin 'style3d-engine' to be enabled.")
            return self.register_garment_source("style3d", p, garment_id=p.stem)
        if p.is_dir():
            return self.register_garment_source("clo3d", p, garment_id=p.name)
        return self.register_garment_source("lv3d", p, garment_id=p.stem)

    def load_sproj_bundle(self, path: Path) -> Tuple[bytes, Dict[str, Any]]:
        from lite_viewer.engines import sproj_parser

        key = str(path.resolve())
        if key not in self._sproj_cache:
            self._sproj_cache[key] = sproj_parser.parse_sproj(str(path))
        parsed = self._sproj_cache[key]
        return parsed.get("binary", b""), parsed.get("meta", {})

    def load_clo_bundle(self, garment_dir: Path) -> Tuple[bytes, Dict[str, Any]]:
        from lite_viewer.engines import clo_bundle_parser

        key = str(garment_dir.resolve())
        if key not in self._clo_cache:
            self._clo_cache[key] = clo_bundle_parser.build_clo_garment_bundle(garment_dir)
        bundle = self._clo_cache[key]
        return bundle.get("binary", b""), bundle.get("meta", {})

    def emit_ax_report(self, phase: str, garment_id: Optional[str] = None) -> Dict[str, Any]:
        src = None
        for item in self.garment_sources:
            if not garment_id or item["id"] == garment_id:
                src = item
                break
        gpath = Path(src["path"]) if src else None
        ctx = {
            "garment_id": src["id"] if src else (garment_id or "default"),
            "engine": src["engine"] if src else "clo3d",
            "garment_dir": str(gpath) if (gpath and gpath.is_dir()) else None,
            "enabled_plugins": list(self.plugin_config.enabled),
        }
        hook_results = self.run_lifecycle(phase, ctx)
        if "ax-red-zone-report" in hook_results:
            return hook_results["ax-red-zone-report"]
        return {
            "schema": "lite-viewer.ax.red-zone-off.v1",
            "viewer_version": self.version,
            "phase": phase,
            "garment_id": ctx["garment_id"],
            "verdict": "DISABLED",
            "agent_summary": "ax-red-zone-report plugin is disabled in current preset.",
            "enabled_plugins": list(self.plugin_config.enabled),
        }

    def list_garments_payload(self) -> Dict[str, Any]:
        return {
            "ok": True,
            "viewer": self.viewer_kind,
            "version": self.version,
            "preset": self.plugin_config.preset,
            "enabled_plugins": list(self.plugin_config.enabled),
            "garments": list(self.garment_sources),
        }


def _serve_static_file(handler: BaseHTTPRequestHandler, file_path: Path, inject_bootstrap: Optional[str] = None) -> bool:
    if not file_path.is_file():
        return False
    ctype, _ = mimetypes.guess_type(str(file_path))
    ctype = ctype or "application/octet-stream"
    if file_path.suffix == ".js":
        ctype = "application/javascript; charset=utf-8"
    elif file_path.suffix == ".css":
        ctype = "text/css; charset=utf-8"
    elif file_path.suffix == ".html":
        ctype = "text/html; charset=utf-8"
    data = file_path.read_bytes()
    if inject_bootstrap and file_path.suffix == ".html":
        txt = data.decode("utf-8", errors="replace")
        marker = "</head>"
        snippet = f"<script>{inject_bootstrap}</script>\n"
        txt = txt.replace(marker, snippet + marker, 1) if marker in txt else snippet + txt
        data = txt.encode("utf-8")
    handler.send_response(int(HTTPStatus.OK))
    handler.send_header("Content-Type", ctype)
    handler.send_header("Content-Length", str(len(data)))
    handler.send_header("Cache-Control", "no-store")
    handler.end_headers()
    handler.wfile.write(data)
    return True


def make_handler(viewer: UnifiedLiteViewer):
    from lite_viewer.engines import video_recorder_api

    class LiteViewerHTTPHandler(BaseHTTPRequestHandler):
        def log_message(self, fmt: str, *args: Any) -> None:
            return

        def _send_json(self, status: int, payload: Dict[str, Any]) -> None:
            raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            query = urllib.parse.parse_qs(parsed.query)

            if path == "/api/health":
                self._send_json(
                    200,
                    {
                        "ok": True,
                        "viewer": viewer.viewer_kind,
                        "version": viewer.version,
                        "preset": viewer.plugin_config.preset,
                        "enabled_plugins": list(viewer.plugin_config.enabled),
                        "garment_count": len(viewer.garment_sources),
                    },
                )
                return

            if path == "/api/garments":
                self._send_json(200, viewer.list_garments_payload())
                return

            plugin_resp = viewer.dispatch_plugin_get(path, query)
            if plugin_resp is not None:
                self._send_json(plugin_resp[0], plugin_resp[1])
                return

            if viewer._video_hub is not None and (path.startswith("/api/video/") or path.startswith("/shared/")):
                if video_recorder_api.handle_shared_and_video_get(self, path, query):
                    return

            if path.startswith("/lite-viewer/"):
                rel = path[len("/lite-viewer/"):].lstrip("/")
                if ".." not in rel and _serve_static_file(self, WEB_DIR / "core" / rel):
                    return

            if path.startswith("/vendor/"):
                rel = path[len("/vendor/"):].lstrip("/")
                if ".." not in rel and _serve_static_file(self, WEB_DIR / "vendor" / rel):
                    return

            if path.startswith("/public/"):
                rel = path[len("/public/"):].lstrip("/")
                if ".." not in rel:
                    if _serve_static_file(self, WEB_DIR / "clo" / rel):
                        return
                    if _serve_static_file(self, WEB_DIR / "unified" / rel):
                        return

            if path.startswith("/s3d-public/"):
                rel = path[len("/s3d-public/"):].lstrip("/")
                if ".." not in rel and _serve_static_file(self, WEB_DIR / "s3d" / rel):
                    return

            if path in ("/", "/index.html"):
                ax = viewer.emit_ax_report("display") if viewer.has_plugin("ax-red-zone-report") else None
                bootstrap = viewer.client_bootstrap_script(ax_report=ax)
                has_style3d = any(g["engine"] == "style3d" for g in viewer.garment_sources)
                entry_html = (WEB_DIR / "unified" / "index.html") if has_style3d else (WEB_DIR / "clo" / "index.html")
                if _serve_static_file(self, entry_html, inject_bootstrap=bootstrap):
                    return

            self._send_json(404, {"ok": False, "error": f"Not found: {path}"})

        def do_POST(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            query = urllib.parse.parse_qs(parsed.query)

            if viewer._video_hub is not None and path.startswith("/api/video/"):
                if video_recorder_api.handle_video_post(self, path, query):
                    return

            length = int(self.headers.get("Content-Length") or "0")
            body = self.rfile.read(max(0, length)) if length > 0 else b""
            headers_dict = {k: v for k, v in self.headers.items()}

            plugin_resp = viewer.dispatch_plugin_post(path, query, body, headers_dict)
            if plugin_resp is not None:
                self._send_json(plugin_resp[0], plugin_resp[1])
                return

            self._send_json(404, {"ok": False, "error": f"Not found: {path}"})

    return LiteViewerHTTPHandler


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Atelier Lite Viewer — Standalone Base + Plugins 3D Garment & Pattern Viewer."
    )
    parser.add_argument("paths", nargs="*", help="Garment directories (CLO3D) or .sproj files (Style3D).")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1).")
    parser.add_argument("--port", type=int, default=8790, help="Bind port (0 for ephemeral).")
    parser.add_argument("--garment", action="append", default=[], help="CLO3D garment directory (repeatable).")
    parser.add_argument("--sproj", action="append", default=[], help="Style3D .sproj file (repeatable).")
    parser.add_argument("--run-root", default=None, help="Multi-garment run root directory.")
    parser.add_argument("--ax-report", action="store_true", help="Emit $red-zone-off AX diagnostic JSON report and exit.")
    parser.add_argument("--make", action="store_true", help="Run make-phase AX diagnostic hooks and exit.")
    parser.add_argument("--out", default=None, help="Output file path for --ax-report.")
    add_plugin_cli_args(parser, default_preset="full")
    return parser


def main(argv: Optional[List[str]] = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    if args.list_plugins:
        print(json.dumps(MANIFEST, ensure_ascii=False, indent=2))
        return 0

    cfg = plugin_config_from_args(args)
    viewer = UnifiedLiteViewer(plugin_config=cfg)

    for g in args.garment:
        viewer.add_garment_path(g)
    for s in args.sproj:
        viewer.add_garment_path(s)
    for p in args.paths:
        viewer.add_garment_path(p)
    if args.run_root:
        rr = Path(args.run_root).expanduser().resolve()
        garments_sub = rr / "garments" if (rr / "garments").is_dir() else rr
        for child in sorted(garments_sub.iterdir()):
            if child.is_dir() and any(child.glob("*_garment.obj")):
                viewer.add_garment_path(str(child))

    if args.ax_report or args.make:
        phase = "make" if args.make else "display"
        reports = [viewer.emit_ax_report(phase, g["id"]) for g in viewer.garment_sources]
        if not reports:
            reports = [viewer.emit_ax_report(phase)]
        out_payload = reports[0] if len(reports) == 1 else {"ok": True, "reports": reports}
        text = json.dumps(out_payload, ensure_ascii=False, indent=2)
        if args.out:
            Path(args.out).write_text(text + "\n", encoding="utf-8")
        print(text)
        return 0

    server = ThreadingHTTPServer((args.host, args.port), make_handler(viewer))
    actual_port = server.server_address[1]
    print(
        json.dumps(
            {
                "ok": True,
                "viewer": viewer.viewer_kind,
                "version": viewer.version,
                "url": f"http://{args.host}:{actual_port}",
                "preset": cfg.preset,
                "enabled_plugins": list(cfg.enabled),
                "garments": len(viewer.garment_sources),
            },
            ensure_ascii=False,
        ),
        flush=True,
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
