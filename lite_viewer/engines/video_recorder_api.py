#!/usr/bin/env python3
"""
Shared local video recording & FFmpeg CFR H.264 MP4 encoding backend for:
  - CLO3D Lite Viewer (`tools/clo3d-dataset-viewer/server.py`)
  - Style3D Lite Viewer (`tools/style3d-lite-viewer/server.py`)
  - Unified Garment Lite Viewer (`tools/garment-lite-viewer/server.py`)

Pure Python stdlib + `ffmpeg` / `ffprobe` CLI (zero third-party Python packages).
Provides:
  - `/shared/<file>` static asset serving (allowlisted files under `tools/shared/`)
  - `/api/video/capabilities` (GET)
  - `/api/video/list` (GET)
  - `/api/video/download?id=<videoId>` (GET, supports HTTP Range / 206 Partial Content)
  - `/api/video/start` (POST) — starts locked-CFR image2pipe FFmpeg libx264 session
  - `/api/video/frame?session=<id>` (POST) — appends JPEG/PNG frame directly to stdin pipe
  - `/api/video/finish?session=<id>` (POST) — closes pipe, verifies with ffprobe, returns MP4 URL
  - `/api/video/abort?session=<id>` (POST) — cancels & cleans up an active session
  - `/api/video/transcode` (POST) — transcodes browser MediaRecorder WebM to H.264 MP4
"""

from __future__ import annotations

import atexit
import hashlib
import json
import mimetypes
import os
import re
import secrets
import shutil
import subprocess
import tempfile
import threading
import time
import urllib.parse
from http import HTTPStatus
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

SHARED_DIR = Path(__file__).resolve().parent.parent / "web" / "shared"

ALLOWED_SHARED_FILES = {
    "posture_video_studio.js": "application/javascript; charset=utf-8",
    "posture_video_studio.css": "text/css; charset=utf-8",
    "ten_postures_pack.json": "application/json; charset=utf-8",
    "dimensions_panel.js": "application/javascript; charset=utf-8",
    "dimensions_panel.css": "text/css; charset=utf-8",
    "reference_photos.js": "application/javascript; charset=utf-8",
    "reference_photos.css": "text/css; charset=utf-8",
}

_ID_RE = re.compile(r"^[a-f0-9]{16,32}$")
_SAFE_NAME_RE = re.compile(r"[^A-Za-z0-9._\-\u4e00-\u9fff]+")

MAX_ACTIVE_SESSIONS = 4
MAX_STORED_VIDEOS = 24
MAX_FRAMES_PER_SESSION = 3600
MAX_FRAME_BYTES = 5 * 1024 * 1024  # 5 MB per JPEG/PNG frame
MAX_BATCH_BYTES = 24 * 1024 * 1024  # 24 MB per batched frame upload
MAX_TRANSCODE_BYTES = 250 * 1024 * 1024  # 250 MB raw WebM upload

_SPEED_PRESET_MAP = {
    "fast": ("superfast", "21"),
    "balanced": ("veryfast", "19"),
    "cinema": ("fast", "18"),
}


def _find_binary(name: str) -> Optional[str]:
    found = shutil.which(name)
    if found:
        return found
    for cand in (f"/opt/homebrew/bin/{name}", f"/usr/local/bin/{name}", f"/usr/bin/{name}"):
        if os.path.isfile(cand) and os.access(cand, os.X_OK):
            return cand
    return None


def _sanitize_filename(name: str, default_stem: str = "garment_10_postures") -> str:
    stem = _SAFE_NAME_RE.sub("_", (name or "").strip()).strip("._")
    if not stem:
        stem = default_stem
    if stem.lower().endswith(".mp4"):
        stem = stem[:-4]
    return f"{stem[:96]}.mp4"


def _is_loopback_hostname(host: str) -> bool:
    h = (host or "").strip().lower()
    if h.startswith("[") and h.endswith("]"):
        h = h[1:-1]
    return h in ("127.0.0.1", "localhost", "::1")


def check_local_origin(headers: Any) -> bool:
    """Reject cross-origin requests; allow same-origin loopback or non-Origin local requests."""
    origin = (headers.get("Origin") or "").strip()
    if not origin:
        return True
    host_hdr = (headers.get("Host") or "").strip()
    try:
        parsed = urllib.parse.urlparse(origin)
    except Exception:
        return False
    if parsed.scheme not in ("http", "https"):
        return False
    if not parsed.hostname or not _is_loopback_hostname(parsed.hostname):
        return False
    if host_hdr:
        # Exact Origin netloc == Host match (prevents cross-port localhost CSRF)
        if parsed.netloc.lower() != host_hdr.lower():
            return False
    return True


def _probe_video(ffprobe_bin: Optional[str], path: Path) -> Dict[str, Any]:
    if not ffprobe_bin or not path.is_file():
        return {}
    try:
        res = subprocess.run(
            [
                ffprobe_bin,
                "-v",
                "error",
                "-select_streams",
                "v:0",
                "-show_entries",
                "stream=codec_name,pix_fmt,width,height,r_frame_rate,avg_frame_rate,nb_frames,duration",
                "-show_entries",
                "format=duration,size",
                "-of",
                "json",
                str(path),
            ],
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        if res.returncode != 0:
            return {}
        data = json.loads(res.stdout or "{}")
        stream = (data.get("streams") or [{}])[0]
        fmt = data.get("format") or {}
        dur = float(fmt.get("duration") or stream.get("duration") or 0.0)
        nb_frames_raw = stream.get("nb_frames")
        nb_frames = int(nb_frames_raw) if str(nb_frames_raw or "").isdigit() else 0
        return {
            "codec": stream.get("codec_name") or "",
            "pixFmt": stream.get("pix_fmt") or "",
            "width": int(stream.get("width") or 0),
            "height": int(stream.get("height") or 0),
            "rFrameRate": stream.get("r_frame_rate") or "",
            "avgFrameRate": stream.get("avg_frame_rate") or "",
            "durationSec": round(dur, 3),
            "nbFrames": nb_frames,
        }
    except Exception:
        return {}


class _EncodingSession:
    def __init__(
        self,
        session_id: str,
        out_path: Path,
        filename: str,
        width: int,
        height: int,
        fps: int,
        mode: str,
        garment_name: str,
        engine: str,
        proc: subprocess.Popen[bytes],
        stderr_path: Path,
        chapters: List[Dict[str, Any]],
    ) -> None:
        self.session_id = session_id
        self.out_path = out_path
        self.filename = filename
        self.width = width
        self.height = height
        self.fps = fps
        self.mode = mode
        self.garment_name = garment_name
        self.engine = engine
        self.proc = proc
        self.stderr_path = stderr_path
        self.chapters = chapters
        self.frame_count = 0
        self.created_at = time.time()
        self.lock = threading.Lock()
        self.closed = False


class VideoRecorderHub:
    """Thread-safe local FFmpeg video recording hub shared across viewer servers."""

    def __init__(self) -> None:
        self.ffmpeg_bin = _find_binary("ffmpeg")
        self.ffprobe_bin = _find_binary("ffprobe")
        self._root = Path(tempfile.mkdtemp(prefix="garment_lite_video_"))
        self._lock = threading.Lock()
        self._sessions: Dict[str, _EncodingSession] = {}
        self._videos: Dict[str, Dict[str, Any]] = {}
        self._video_order: List[str] = []
        atexit.register(self.cleanup)

    def cleanup(self) -> None:
        with self._lock:
            sessions = list(self._sessions.values())
            self._sessions.clear()
        for sess in sessions:
            self._kill_session(sess)
        shutil.rmtree(self._root, ignore_errors=True)

    @staticmethod
    def _kill_session(sess: _EncodingSession) -> None:
        with sess.lock:
            if sess.closed:
                return
            sess.closed = True
            try:
                if sess.proc.stdin and not sess.proc.stdin.closed:
                    sess.proc.stdin.close()
            except Exception:
                pass
            try:
                if sess.proc.poll() is None:
                    sess.proc.terminate()
                    sess.proc.wait(timeout=3)
            except Exception:
                try:
                    sess.proc.kill()
                except Exception:
                    pass

    def capabilities(self) -> Dict[str, Any]:
        return {
            "ok": True,
            "ffmpeg": bool(self.ffmpeg_bin),
            "ffprobe": bool(self.ffprobe_bin),
            "codecs": ["libx264"] if self.ffmpeg_bin else [],
            "maxFrames": MAX_FRAMES_PER_SESSION,
            "maxActiveSessions": MAX_ACTIVE_SESSIONS,
            "modes": ["five_map_board", "showcase_3d", "live_stage"],
            "batchedUpload": True,
            "speedPresets": ["fast", "balanced", "cinema"],
        }

    def _evict_old_videos_locked(self) -> None:
        while len(self._video_order) > MAX_STORED_VIDEOS:
            old_id = self._video_order.pop(0)
            info = self._videos.pop(old_id, None)
            if info:
                try:
                    Path(info["path"]).unlink(missing_ok=True)
                except Exception:
                    pass

    def start_session(self, payload: Dict[str, Any]) -> Tuple[int, Dict[str, Any]]:
        if not self.ffmpeg_bin:
            return int(HTTPStatus.SERVICE_UNAVAILABLE), {
                "ok": False,
                "error": "ffmpeg not found on local host; use browser MediaRecorder fallback.",
            }
        width = max(320, min(2560, int(payload.get("width") or 1600)))
        height = max(240, min(1440, int(payload.get("height") or 900)))
        width -= width % 2
        height -= height % 2
        fps = max(10, min(60, int(payload.get("fps") or 24)))
        mode = str(payload.get("mode") or "five_map_board")[:48]
        garment_name = str(payload.get("garmentName") or "garment")[:96]
        engine = str(payload.get("engine") or "lite")[:32]
        filename = _sanitize_filename(str(payload.get("filename") or f"{garment_name}_{mode}.mp4"))
        chapters = payload.get("chapters") if isinstance(payload.get("chapters"), list) else []
        img_codec = "png" if str(payload.get("frameFormat") or "jpeg").lower() == "png" else "mjpeg"
        speed_preset = str(payload.get("speedPreset") or "fast").strip().lower()
        x264_preset, x264_crf = _SPEED_PRESET_MAP.get(speed_preset, _SPEED_PRESET_MAP["fast"])
        exact_size = bool(payload.get("exactSize", True))
        vf_chain = (
            "format=yuv420p"
            if exact_size and speed_preset == "fast"
            else f"scale={width}:{height}:flags=lanczos:out_color_matrix=bt709:out_range=tv,format=yuv420p"
        )

        with self._lock:
            # Prune stale (> 15 min) sessions
            now = time.time()
            stale = [sid for sid, s in self._sessions.items() if now - s.created_at > 900]
            for sid in stale:
                self._kill_session(self._sessions.pop(sid))
            if len(self._sessions) >= MAX_ACTIVE_SESSIONS:
                return int(HTTPStatus.TOO_MANY_REQUESTS), {
                    "ok": False,
                    "error": f"Too many active encoding sessions ({MAX_ACTIVE_SESSIONS}).",
                }
            session_id = secrets.token_hex(12)
            out_path = self._root / f"vid_{session_id}.mp4"
            stderr_path = self._root / f"vid_{session_id}.stderr.log"

            cmd = [
                self.ffmpeg_bin,
                "-nostdin",
                "-v",
                "error",
                "-y",
                "-f",
                "image2pipe",
                "-vcodec",
                img_codec,
                "-framerate",
                str(fps),
                "-i",
                "-",
                "-an",
                "-vf",
                vf_chain,
                "-c:v",
                "libx264",
                "-threads",
                "3",
                "-preset",
                x264_preset,
                "-crf",
                x264_crf,
                "-pix_fmt",
                "yuv420p",
                "-color_range",
                "tv",
                "-colorspace",
                "bt709",
                "-color_primaries",
                "bt709",
                "-color_trc",
                "bt709",
                "-fps_mode",
                "cfr",
                "-movflags",
                "+faststart",
                str(out_path),
            ]
            err_fh = open(stderr_path, "wb")
            try:
                proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=err_fh)
            except Exception as exc:
                err_fh.close()
                return int(HTTPStatus.INTERNAL_SERVER_ERROR), {"ok": False, "error": f"ffmpeg spawn failed: {exc}"}
            err_fh.close()

            sess = _EncodingSession(
                session_id=session_id,
                out_path=out_path,
                filename=filename,
                width=width,
                height=height,
                fps=fps,
                mode=mode,
                garment_name=garment_name,
                engine=engine,
                proc=proc,
                stderr_path=stderr_path,
                chapters=chapters,
            )
            self._sessions[session_id] = sess

        return int(HTTPStatus.OK), {
            "ok": True,
            "sessionId": session_id,
            "width": width,
            "height": height,
            "fps": fps,
            "filename": filename,
        }

    def push_frame(self, session_id: str, frame_bytes: bytes) -> Tuple[int, Dict[str, Any]]:
        if not _ID_RE.match(session_id or ""):
            return int(HTTPStatus.BAD_REQUEST), {"ok": False, "error": "Invalid session id."}
        if not frame_bytes or len(frame_bytes) > MAX_FRAME_BYTES:
            return int(HTTPStatus.BAD_REQUEST), {"ok": False, "error": "Frame empty or exceeds 5 MB limit."}
        is_jpeg = frame_bytes[:2] == b"\xff\xd8"
        is_png = frame_bytes[:8] == b"\x89PNG\r\n\x1a\n"
        if not (is_jpeg or is_png):
            return int(HTTPStatus.BAD_REQUEST), {"ok": False, "error": "Frame must be valid JPEG or PNG."}

        with self._lock:
            sess = self._sessions.get(session_id)
        if not sess:
            return int(HTTPStatus.NOT_FOUND), {"ok": False, "error": "Encoding session not found."}

        with sess.lock:
            if sess.closed or sess.proc.poll() is not None:
                return int(HTTPStatus.GONE), {"ok": False, "error": "Encoding session already closed."}
            if sess.frame_count >= MAX_FRAMES_PER_SESSION:
                return int(HTTPStatus.REQUEST_ENTITY_TOO_LARGE), {"ok": False, "error": "Frame limit reached."}
            try:
                assert sess.proc.stdin is not None
                sess.proc.stdin.write(frame_bytes)
                sess.frame_count += 1
                idx = sess.frame_count
            except Exception as exc:
                return int(HTTPStatus.INTERNAL_SERVER_ERROR), {"ok": False, "error": f"Frame pipe write error: {exc}"}

        return int(HTTPStatus.OK), {"ok": True, "frameIndex": idx}

    def push_frames_batch(self, session_id: str, batch_bytes: bytes) -> Tuple[int, Dict[str, Any]]:
        """Accept length-prefixed packed frames ([u32be len][frame bytes]...) in one HTTP POST."""
        if not _ID_RE.match(session_id or ""):
            return int(HTTPStatus.BAD_REQUEST), {"ok": False, "error": "Invalid session id."}
        if not batch_bytes or len(batch_bytes) > MAX_BATCH_BYTES:
            return int(HTTPStatus.BAD_REQUEST), {"ok": False, "error": "Batch empty or exceeds 24 MB limit."}

        frames: List[bytes] = []
        off = 0
        total = len(batch_bytes)
        while off + 4 <= total:
            flen = int.from_bytes(batch_bytes[off : off + 4], "big")
            off += 4
            if flen <= 0 or flen > MAX_FRAME_BYTES or off + flen > total:
                return int(HTTPStatus.BAD_REQUEST), {"ok": False, "error": "Malformed frame length in batch."}
            chunk = batch_bytes[off : off + flen]
            off += flen
            if not (chunk[:2] == b"\xff\xd8" or chunk[:8] == b"\x89PNG\r\n\x1a\n"):
                return int(HTTPStatus.BAD_REQUEST), {"ok": False, "error": "Batch contains non-JPEG/PNG frame."}
            frames.append(chunk)
        if not frames or off != total:
            return int(HTTPStatus.BAD_REQUEST), {"ok": False, "error": "Batch framing mismatch."}

        with self._lock:
            sess = self._sessions.get(session_id)
        if not sess:
            return int(HTTPStatus.NOT_FOUND), {"ok": False, "error": "Encoding session not found."}

        with sess.lock:
            if sess.closed or sess.proc.poll() is not None:
                return int(HTTPStatus.GONE), {"ok": False, "error": "Encoding session already closed."}
            if sess.frame_count + len(frames) > MAX_FRAMES_PER_SESSION:
                return int(HTTPStatus.REQUEST_ENTITY_TOO_LARGE), {"ok": False, "error": "Frame limit reached."}
            try:
                assert sess.proc.stdin is not None
                sess.proc.stdin.write(b"".join(frames))
                sess.frame_count += len(frames)
                idx = sess.frame_count
            except Exception as exc:
                return int(HTTPStatus.INTERNAL_SERVER_ERROR), {"ok": False, "error": f"Batch pipe write error: {exc}"}

        return int(HTTPStatus.OK), {"ok": True, "framesAccepted": len(frames), "frameIndex": idx}

    def finish_session(self, session_id: str, payload: Dict[str, Any]) -> Tuple[int, Dict[str, Any]]:
        if not _ID_RE.match(session_id or ""):
            return int(HTTPStatus.BAD_REQUEST), {"ok": False, "error": "Invalid session id."}
        with self._lock:
            sess = self._sessions.pop(session_id, None)
        if not sess:
            return int(HTTPStatus.NOT_FOUND), {"ok": False, "error": "Encoding session not found."}

        rc = -1
        with sess.lock:
            sess.closed = True
            try:
                if sess.proc.stdin and not sess.proc.stdin.closed:
                    sess.proc.stdin.flush()
                    sess.proc.stdin.close()
            except Exception:
                pass
            try:
                rc = sess.proc.wait(timeout=60)
            except subprocess.TimeoutExpired:
                sess.proc.kill()
                sess.proc.wait(timeout=5)
                rc = -9

        stderr_txt = ""
        try:
            if sess.stderr_path.is_file():
                stderr_txt = sess.stderr_path.read_text(encoding="utf-8", errors="ignore")[:800]
                sess.stderr_path.unlink(missing_ok=True)
        except Exception:
            pass

        if rc != 0 or not sess.out_path.is_file() or sess.out_path.stat().st_size < 1024:
            sess.out_path.unlink(missing_ok=True)
            return int(HTTPStatus.INTERNAL_SERVER_ERROR), {
                "ok": False,
                "error": f"FFmpeg failed (rc={rc}, frames={sess.frame_count}): {stderr_txt.strip() or 'no output'}",
            }

        probe = _probe_video(self.ffprobe_bin, sess.out_path)
        size_bytes = sess.out_path.stat().st_size
        sha = hashlib.sha256(sess.out_path.read_bytes()).hexdigest()[:16]
        chapters = payload.get("chapters") if isinstance(payload.get("chapters"), list) else sess.chapters
        metrics = payload.get("metrics") if isinstance(payload.get("metrics"), dict) else {}

        video_id = session_id
        record = {
            "videoId": video_id,
            "path": str(sess.out_path),
            "filename": sess.filename,
            "downloadUrl": f"/api/video/download?id={video_id}",
            "sizeBytes": size_bytes,
            "frames": probe.get("nbFrames") or sess.frame_count,
            "inputFrames": sess.frame_count,
            "fps": sess.fps,
            "width": probe.get("width") or sess.width,
            "height": probe.get("height") or sess.height,
            "durationSec": probe.get("durationSec") or round(sess.frame_count / max(1, sess.fps), 3),
            "codec": probe.get("codec") or "h264",
            "pixFmt": probe.get("pixFmt") or "yuv420p",
            "sha256": sha,
            "mode": sess.mode,
            "garmentName": sess.garment_name,
            "engine": sess.engine,
            "chapters": chapters,
            "metrics": metrics,
            "createdAt": time.time(),
        }
        with self._lock:
            self._videos[video_id] = record
            self._video_order.append(video_id)
            self._evict_old_videos_locked()

        resp = {k: v for k, v in record.items() if k != "path"}
        resp["ok"] = True
        return int(HTTPStatus.OK), resp

    def abort_session(self, session_id: str) -> Tuple[int, Dict[str, Any]]:
        if not _ID_RE.match(session_id or ""):
            return int(HTTPStatus.BAD_REQUEST), {"ok": False, "error": "Invalid session id."}
        with self._lock:
            sess = self._sessions.pop(session_id, None)
        if sess:
            self._kill_session(sess)
            sess.out_path.unlink(missing_ok=True)
            sess.stderr_path.unlink(missing_ok=True)
        return int(HTTPStatus.OK), {"ok": True, "aborted": bool(sess)}

    def transcode_upload(
        self,
        raw_bytes: bytes,
        *,
        filename: str = "garment_stage_capture.mp4",
        fps: int = 30,
        mode: str = "live_stage",
        garment_name: str = "garment",
        engine: str = "lite",
    ) -> Tuple[int, Dict[str, Any]]:
        if not self.ffmpeg_bin:
            return int(HTTPStatus.SERVICE_UNAVAILABLE), {
                "ok": False,
                "error": "ffmpeg not found on local host.",
            }
        if not raw_bytes or len(raw_bytes) > MAX_TRANSCODE_BYTES:
            return int(HTTPStatus.BAD_REQUEST), {"ok": False, "error": "Upload empty or exceeds 250 MB."}

        video_id = secrets.token_hex(12)
        in_path = self._root / f"raw_{video_id}.webm"
        out_path = self._root / f"vid_{video_id}.mp4"
        safe_name = _sanitize_filename(filename, default_stem="garment_capture")
        fps_clamped = max(12, min(60, int(fps or 30)))

        try:
            in_path.write_bytes(raw_bytes)
            cmd = [
                self.ffmpeg_bin,
                "-nostdin",
                "-v",
                "error",
                "-y",
                "-i",
                str(in_path),
                "-an",
                "-vf",
                "scale=trunc(iw/2)*2:trunc(ih/2)*2:out_color_matrix=bt709:out_range=tv,format=yuv420p",
                "-r",
                str(fps_clamped),
                "-c:v",
                "libx264",
                "-threads",
                "3",
                "-preset",
                "fast",
                "-crf",
                "19",
                "-pix_fmt",
                "yuv420p",
                "-color_range",
                "tv",
                "-colorspace",
                "bt709",
                "-color_primaries",
                "bt709",
                "-color_trc",
                "bt709",
                "-fps_mode",
                "cfr",
                "-movflags",
                "+faststart",
                str(out_path),
            ]
            res = subprocess.run(cmd, capture_output=True, text=True, timeout=120, check=False)
        finally:
            in_path.unlink(missing_ok=True)

        if res.returncode != 0 or not out_path.is_file() or out_path.stat().st_size < 1024:
            out_path.unlink(missing_ok=True)
            return int(HTTPStatus.INTERNAL_SERVER_ERROR), {
                "ok": False,
                "error": f"FFmpeg transcode failed: {(res.stderr or '')[:500]}",
            }

        probe = _probe_video(self.ffprobe_bin, out_path)
        size_bytes = out_path.stat().st_size
        sha = hashlib.sha256(out_path.read_bytes()).hexdigest()[:16]
        record = {
            "videoId": video_id,
            "path": str(out_path),
            "filename": safe_name,
            "downloadUrl": f"/api/video/download?id={video_id}",
            "sizeBytes": size_bytes,
            "frames": probe.get("nbFrames") or 0,
            "fps": fps_clamped,
            "width": probe.get("width") or 0,
            "height": probe.get("height") or 0,
            "durationSec": probe.get("durationSec") or 0.0,
            "codec": probe.get("codec") or "h264",
            "pixFmt": probe.get("pixFmt") or "yuv420p",
            "sha256": sha,
            "mode": mode,
            "garmentName": garment_name,
            "engine": engine,
            "chapters": [],
            "metrics": {},
            "createdAt": time.time(),
        }
        with self._lock:
            self._videos[video_id] = record
            self._video_order.append(video_id)
            self._evict_old_videos_locked()

        resp = {k: v for k, v in record.items() if k != "path"}
        resp["ok"] = True
        return int(HTTPStatus.OK), resp

    def list_videos(self) -> List[Dict[str, Any]]:
        with self._lock:
            return [
                {k: v for k, v in self._videos[vid].items() if k != "path"}
                for vid in reversed(self._video_order)
                if vid in self._videos
            ]

    def get_video_record(self, video_id: str) -> Optional[Dict[str, Any]]:
        if not _ID_RE.match(video_id or ""):
            return None
        with self._lock:
            rec = self._videos.get(video_id)
            return dict(rec) if rec else None


_GLOBAL_HUB: Optional[VideoRecorderHub] = None
_HUB_LOCK = threading.Lock()


def get_video_hub() -> VideoRecorderHub:
    global _GLOBAL_HUB
    with _HUB_LOCK:
        if _GLOBAL_HUB is None:
            _GLOBAL_HUB = VideoRecorderHub()
        return _GLOBAL_HUB


def _write_json(handler: Any, payload: Dict[str, Any], status: int = 200) -> None:
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("X-Content-Type-Options", "nosniff")
    handler.end_headers()
    if getattr(handler, "command", "GET") != "HEAD":
        handler.wfile.write(body)


def _send_mp4_with_range(handler: Any, path: Path, filename: str, force_download: bool = False) -> None:
    total = path.stat().st_size
    range_hdr = (handler.headers.get("Range") or "").strip()
    start = 0
    end = total - 1
    status = HTTPStatus.OK

    if range_hdr.startswith("bytes="):
        spec = range_hdr[len("bytes=") :].split(",")[0].strip()
        if "-" in spec:
            a, b = spec.split("-", 1)
            try:
                if a:
                    start = max(0, int(a))
                    end = min(total - 1, int(b)) if b else total - 1
                elif b:
                    suffix = max(1, int(b))
                    start = max(0, total - suffix)
                    end = total - 1
                if start <= end < total:
                    status = HTTPStatus.PARTIAL_CONTENT
                else:
                    handler.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
                    handler.send_header("Content-Range", f"bytes */{total}")
                    handler.end_headers()
                    return
            except ValueError:
                start, end = 0, total - 1
                status = HTTPStatus.OK

    length = end - start + 1
    disp = "attachment" if force_download else "inline"
    ascii_name = re.sub(r"[^A-Za-z0-9._\-]", "_", filename)
    utf8_name = urllib.parse.quote(filename)

    handler.send_response(int(status))
    handler.send_header("Content-Type", "video/mp4")
    handler.send_header("Accept-Ranges", "bytes")
    handler.send_header("Content-Length", str(length))
    if status == HTTPStatus.PARTIAL_CONTENT:
        handler.send_header("Content-Range", f"bytes {start}-{end}/{total}")
    handler.send_header("Content-Disposition", f'{disp}; filename="{ascii_name}"; filename*=UTF-8\'\'{utf8_name}')
    handler.send_header("Cache-Control", "private, max-age=300")
    handler.send_header("X-Content-Type-Options", "nosniff")
    handler.end_headers()

    if getattr(handler, "command", "GET") == "HEAD":
        return

    with open(path, "rb") as fh:
        fh.seek(start)
        remaining = length
        while remaining > 0:
            chunk = fh.read(min(65536, remaining))
            if not chunk:
                break
            handler.wfile.write(chunk)
            remaining -= len(chunk)


def handle_shared_and_video_get(handler: Any, path: str, qs: Dict[str, List[str]]) -> bool:
    """
    Handle GET requests for `/shared/*` and `/api/video/*`.
    Returns True if handled, False otherwise.
    """
    if path.startswith("/shared/"):
        rel = path[len("/shared/") :].lstrip("/")
        if rel not in ALLOWED_SHARED_FILES:
            _write_json(handler, {"ok": False, "error": "Shared asset not found."}, int(HTTPStatus.NOT_FOUND))
            return True
        target = SHARED_DIR / rel
        if not target.is_file():
            _write_json(handler, {"ok": False, "error": "Shared asset missing on disk."}, int(HTTPStatus.NOT_FOUND))
            return True
        data = target.read_bytes()
        handler.send_response(int(HTTPStatus.OK))
        handler.send_header("Content-Type", ALLOWED_SHARED_FILES[rel])
        handler.send_header("Content-Length", str(len(data)))
        handler.send_header("Cache-Control", "no-cache")
        handler.send_header("X-Content-Type-Options", "nosniff")
        handler.end_headers()
        if getattr(handler, "command", "GET") != "HEAD":
            handler.wfile.write(data)
        return True

    if path == "/api/clo-map-reference-bands":
        bands_path = SHARED_DIR.parents[1] / "mcp" / "clo_map_reference_bands.json"
        if not bands_path.is_file():
            _write_json(handler, {"ok": False, "error": "CLO3D reference bands JSON not found."}, int(HTTPStatus.NOT_FOUND))
            return True
        try:
            payload = json.loads(bands_path.read_text(encoding="utf-8"))
        except Exception as exc:
            _write_json(handler, {"ok": False, "error": f"Failed to parse reference bands: {exc}"}, int(HTTPStatus.INTERNAL_SERVER_ERROR))
            return True
        _write_json(handler, payload, int(HTTPStatus.OK))
        return True

    if path == "/api/video/capabilities":
        _write_json(handler, get_video_hub().capabilities(), int(HTTPStatus.OK))
        return True

    if path == "/api/video/list":
        _write_json(handler, {"ok": True, "videos": get_video_hub().list_videos()}, int(HTTPStatus.OK))
        return True

    if path == "/api/video/download":
        vid = (qs.get("id") or [""])[0]
        rec = get_video_hub().get_video_record(vid)
        if not rec or not Path(rec["path"]).is_file():
            _write_json(handler, {"ok": False, "error": "Video not found."}, int(HTTPStatus.NOT_FOUND))
            return True
        force_dl = (qs.get("download") or ["0"])[0] == "1"
        _send_mp4_with_range(handler, Path(rec["path"]), rec["filename"], force_download=force_dl)
        return True

    return False


def handle_video_post(handler: Any, path: str, qs: Dict[str, List[str]]) -> bool:
    """
    Handle POST requests for `/api/video/*`.
    Enforces exact loopback Origin == Host guard. Returns True if handled.
    """
    if not path.startswith("/api/video/"):
        return False

    if not check_local_origin(handler.headers):
        _write_json(handler, {"ok": False, "error": "Forbidden cross-origin request."}, int(HTTPStatus.FORBIDDEN))
        return True

    try:
        clen = int(handler.headers.get("Content-Length") or "0")
    except ValueError:
        _write_json(handler, {"ok": False, "error": "Invalid Content-Length."}, int(HTTPStatus.BAD_REQUEST))
        return True

    hub = get_video_hub()

    if path == "/api/video/start":
        if clen < 0 or clen > 2 * 1024 * 1024:
            _write_json(handler, {"ok": False, "error": "Payload too large."}, int(HTTPStatus.REQUEST_ENTITY_TOO_LARGE))
            return True
        raw = handler.rfile.read(clen) if clen > 0 else b"{}"
        try:
            payload = json.loads(raw.decode("utf-8"))
        except Exception:
            _write_json(handler, {"ok": False, "error": "Invalid JSON body."}, int(HTTPStatus.BAD_REQUEST))
            return True
        status, resp = hub.start_session(payload if isinstance(payload, dict) else {})
        _write_json(handler, resp, status)
        return True

    if path == "/api/video/frame":
        sid = (qs.get("session") or [""])[0]
        if clen <= 0 or clen > MAX_FRAME_BYTES:
            _write_json(handler, {"ok": False, "error": "Frame size invalid or > 5 MB."}, int(HTTPStatus.REQUEST_ENTITY_TOO_LARGE))
            return True
        raw = handler.rfile.read(clen)
        status, resp = hub.push_frame(sid, raw)
        _write_json(handler, resp, status)
        return True

    if path == "/api/video/frames_batch":
        sid = (qs.get("session") or [""])[0]
        if clen <= 0 or clen > MAX_BATCH_BYTES:
            _write_json(handler, {"ok": False, "error": "Batch size invalid or > 24 MB."}, int(HTTPStatus.REQUEST_ENTITY_TOO_LARGE))
            return True
        raw = handler.rfile.read(clen)
        status, resp = hub.push_frames_batch(sid, raw)
        _write_json(handler, resp, status)
        return True

    if path == "/api/video/finish":
        sid = (qs.get("session") or [""])[0]
        if clen < 0 or clen > 4 * 1024 * 1024:
            _write_json(handler, {"ok": False, "error": "Payload too large."}, int(HTTPStatus.REQUEST_ENTITY_TOO_LARGE))
            return True
        raw = handler.rfile.read(clen) if clen > 0 else b"{}"
        try:
            payload = json.loads(raw.decode("utf-8")) if raw.strip() else {}
        except Exception:
            payload = {}
        status, resp = hub.finish_session(sid, payload if isinstance(payload, dict) else {})
        _write_json(handler, resp, status)
        return True

    if path == "/api/video/abort":
        sid = (qs.get("session") or [""])[0]
        if clen > 0 and clen <= 65536:
            handler.rfile.read(clen)
        status, resp = hub.abort_session(sid)
        _write_json(handler, resp, status)
        return True

    if path == "/api/video/transcode":
        if clen <= 0 or clen > MAX_TRANSCODE_BYTES:
            _write_json(handler, {"ok": False, "error": "Upload size invalid or > 250 MB."}, int(HTTPStatus.REQUEST_ENTITY_TOO_LARGE))
            return True
        raw = handler.rfile.read(clen)
        fname = (qs.get("filename") or ["garment_stage_capture.mp4"])[0]
        fps_str = (qs.get("fps") or ["30"])[0]
        fps = int(fps_str) if fps_str.isdigit() else 30
        mode = (qs.get("mode") or ["live_stage"])[0]
        gname = (qs.get("garment") or ["garment"])[0]
        eng = (qs.get("engine") or ["lite"])[0]
        status, resp = hub.transcode_upload(raw, filename=fname, fps=fps, mode=mode, garment_name=gname, engine=eng)
        _write_json(handler, resp, status)
        return True

    _write_json(handler, {"ok": False, "error": f"Unknown video endpoint: {path}"}, int(HTTPStatus.NOT_FOUND))
    return True
