#!/usr/bin/env python3
"""
Fast 10-Posture Video Try-On Plugin (`posture-video`).

Exposes speed presets (`fast`, `balanced`, `cinema`) and batched frame upload config
backed by `tools/shared/video_recorder_api.py` and `tools/shared/posture_video_studio.js`.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple

from lite_viewer.base import BaseLiteViewer, LiteViewerPlugin

VIDEO_SPEED_PRESETS: Dict[str, Dict[str, Any]] = {
    "fast": {
        "fps": 20,
        "secPerPosture": 1.2,
        "jpegQuality": 0.84,
        "batchSize": 10,
        "diagStride": 2,
        "panelScale": 0.72,
        "ffmpegPreset": "superfast",
        "crf": 21,
        "preferHardware": True,
    },
    "balanced": {
        "fps": 24,
        "secPerPosture": 1.6,
        "jpegQuality": 0.88,
        "batchSize": 8,
        "diagStride": 1,
        "panelScale": 0.85,
        "ffmpegPreset": "veryfast",
        "crf": 19,
        "preferHardware": True,
    },
    "cinema": {
        "fps": 24,
        "secPerPosture": 2.0,
        "jpegQuality": 0.94,
        "batchSize": 6,
        "diagStride": 1,
        "panelScale": 1.0,
        "ffmpegPreset": "fast",
        "crf": 18,
        "preferHardware": False,
    },
}


class PostureVideoPlugin(LiteViewerPlugin):
    plugin_id = "posture-video"
    title = "Fast 10-Posture Try-On & Video Studio"
    category = "motion-video"

    def default_speed(self) -> str:
        val = str(self.options.get("video_speed") or "fast").lower()
        return val if val in VIDEO_SPEED_PRESETS else "fast"

    def client_descriptor(self) -> Dict[str, Any]:
        desc = super().client_descriptor()
        desc["defaultSpeedPreset"] = self.default_speed()
        desc["speedPresets"] = VIDEO_SPEED_PRESETS
        desc["batchedUploadEndpoint"] = "/api/video/frames_batch"
        return desc

    def handle_get(
        self, path: str, query: Dict[str, List[str]], viewer: BaseLiteViewer
    ) -> Optional[Tuple[int, Dict[str, Any]]]:
        if path == "/api/video/presets":
            return 200, {
                "ok": True,
                "defaultSpeedPreset": self.default_speed(),
                "speedPresets": VIDEO_SPEED_PRESETS,
            }
        return None
