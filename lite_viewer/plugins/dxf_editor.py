#!/usr/bin/env python3
"""
Fused DXF Viewer & Append-Only Pattern Editor Plugin (`dxf-editor`).

Fuses:
  1. Interactive AAMA/ASTM DXF Blueprint Viewer (`dxf_cad_viewer.js`: role filters,
     layers, SVG/PNG/DXF export, ET CAD open)
  2. This week's `Pattern2DEngine` (`pattern2d_editor.js` from `et-clo-autoseam-studio`:
     Seam Walk, Ghost Overlay Align, Edge Offset Popover, Seam Allowance, Ruler,
     Append-Only Annotations, Threaded Replies, and Undo/Redo).
"""

from __future__ import annotations

import json
import secrets
from datetime import datetime, timezone, timedelta
from typing import Any, Dict, List, Optional, Tuple

from lite_viewer.base import BaseLiteViewer, LiteViewerPlugin

BJ_TZ = timezone(timedelta(hours=8))


class AppendOnlyPatternStore:
    """In-memory append-only annotation & edit store (master pattern geometry stays immutable)."""

    def __init__(self) -> None:
        self._items_by_garment: Dict[str, List[Dict[str, Any]]] = {}
        self._undone_by_garment: Dict[str, List[Dict[str, Any]]] = {}

    def list_items(self, garment_id: str) -> List[Dict[str, Any]]:
        return list(self._items_by_garment.get(garment_id, []))

    def append(self, garment_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        item = {
            "id": str(payload.get("id") or f"ann_{secrets.token_hex(4)}"),
            "pieceId": str(payload.get("pieceId") or ""),
            "pieceLabel": str(payload.get("pieceLabel") or ""),
            "tag": str(payload.get("tag") or "放量"),
            "kind": str(payload.get("kind") or "note"),
            "text": str(payload.get("text") or ""),
            "offsetCm": payload.get("offsetCm"),
            "segIdx": payload.get("segIdx"),
            "local": payload.get("local"),
            "resolved": bool(payload.get("resolved", False)),
            "visible": bool(payload.get("visible", True)),
            "replies": list(payload.get("replies") or []),
            "createdAt": datetime.now(BJ_TZ).isoformat(timespec="seconds"),
        }
        self._items_by_garment.setdefault(garment_id, []).append(item)
        self._undone_by_garment.setdefault(garment_id, []).clear()
        return item

    def reply(self, garment_id: str, item_id: str, text: str, author: str = "打版师") -> Optional[Dict[str, Any]]:
        for item in self._items_by_garment.get(garment_id, []):
            if item["id"] == item_id:
                item["replies"].append(
                    {
                        "author": author,
                        "text": text,
                        "createdAt": datetime.now(BJ_TZ).isoformat(timespec="seconds"),
                    }
                )
                return item
        return None

    def toggle(self, garment_id: str, item_id: str, field: str, value: bool) -> Optional[Dict[str, Any]]:
        if field not in ("resolved", "visible"):
            return None
        for item in self._items_by_garment.get(garment_id, []):
            if item["id"] == item_id:
                item[field] = bool(value)
                return item
        return None

    def undo(self, garment_id: str) -> Optional[Dict[str, Any]]:
        items = self._items_by_garment.get(garment_id, [])
        if not items:
            return None
        popped = items.pop()
        self._undone_by_garment.setdefault(garment_id, []).append(popped)
        return popped

    def redo(self, garment_id: str) -> Optional[Dict[str, Any]]:
        stack = self._undone_by_garment.get(garment_id, [])
        if not stack:
            return None
        restored = stack.pop()
        self._items_by_garment.setdefault(garment_id, []).append(restored)
        return restored


class DxfEditorPlugin(LiteViewerPlugin):
    """Fused 2D DXF Viewer & Append-Only Pattern2DEngine Editor plugin."""

    plugin_id = "dxf-editor"
    title = "Fused 2D DXF/ET Viewer & Append-Only Editor"
    category = "2d-cad"

    def __init__(self, options: Optional[Dict[str, Any]] = None) -> None:
        super().__init__(options)
        self.store = AppendOnlyPatternStore()

    def client_descriptor(self) -> Dict[str, Any]:
        desc = super().client_descriptor()
        desc["features"] = [
            "blueprint_layers",
            "seam_walk",
            "ghost_align",
            "edge_offset_editor",
            "seam_allowance",
            "ruler_measure",
            "append_only_annotations",
            "undo_redo",
            "export_svg_png_dxf",
        ]
        return desc

    def handle_get(
        self, path: str, query: Dict[str, List[str]], viewer: BaseLiteViewer
    ) -> Optional[Tuple[int, Dict[str, Any]]]:
        if path == "/api/dxf/editor/state":
            gid = (query.get("id") or ["default"])[0]
            return 200, {
                "ok": True,
                "garment_id": gid,
                "append_only": True,
                "items": self.store.list_items(gid),
            }
        return None

    def handle_post(
        self,
        path: str,
        query: Dict[str, List[str]],
        body: bytes,
        headers: Dict[str, str],
        viewer: BaseLiteViewer,
    ) -> Optional[Tuple[int, Dict[str, Any]]]:
        if not path.startswith("/api/dxf/editor/"):
            return None
        try:
            payload = json.loads(body.decode("utf-8")) if body else {}
        except Exception:
            return 400, {"ok": False, "error": "Invalid JSON body."}
        gid = str(payload.get("garmentId") or (query.get("id") or ["default"])[0])
        action = path.rsplit("/", 1)[-1]
        if action == "annotate":
            item = self.store.append(gid, payload)
            return 200, {"ok": True, "item": item, "items": self.store.list_items(gid)}
        if action == "reply":
            updated = self.store.reply(
                gid,
                str(payload.get("itemId") or ""),
                str(payload.get("text") or ""),
                str(payload.get("author") or "打版师"),
            )
            if not updated:
                return 404, {"ok": False, "error": "Annotation not found."}
            return 200, {"ok": True, "item": updated, "items": self.store.list_items(gid)}
        if action == "toggle":
            updated = self.store.toggle(
                gid,
                str(payload.get("itemId") or ""),
                str(payload.get("field") or ""),
                bool(payload.get("value")),
            )
            if not updated:
                return 404, {"ok": False, "error": "Annotation or field invalid."}
            return 200, {"ok": True, "item": updated, "items": self.store.list_items(gid)}
        if action == "undo":
            popped = self.store.undo(gid)
            return 200, {"ok": True, "undone": popped, "items": self.store.list_items(gid)}
        if action == "redo":
            restored = self.store.redo(gid)
            return 200, {"ok": True, "redone": restored, "items": self.store.list_items(gid)}
        return 404, {"ok": False, "error": f"Unknown editor action: {action}"}
