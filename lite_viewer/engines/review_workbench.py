"""Persistent role handoff for local CLO3D Lite Viewer review sessions."""

from __future__ import annotations

import base64
import binascii
import hashlib
import json
import re
import shutil
import sqlite3
import tempfile
import zipfile
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4


KEY = re.compile(r"[A-Za-z0-9_-]{3,32}")
IMAGE_TYPES = {".jpg", ".jpeg", ".png", ".webp"}
IMAGE_MIME = {".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}
EVIDENCE_TYPES = IMAGE_TYPES | {".json", ".html", ".md", ".txt", ".pdf", ".zip", ".mp4"}
VIEWER_TYPES = IMAGE_TYPES | {".obj", ".mtl", ".json"}
MEASURES = ("length", "bust", "waist", "shoulder", "sleeve")
ACTION_ROLES = {
    "submit": "patternmaker",
    "confirm_design": "designer",
    "receive": "patternmaker",
    "return": "patternmaker",
    "respond": "designer",
    "approve": "patternmaker",
}


class ReviewError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def required_text(value, field: str, max_length: int = 500) -> str:
    if not isinstance(value, str) or not 0 < len(value.strip()) <= max_length:
        raise ReviewError(f"请填写{field}。最多 {max_length} 字。")
    return value.strip()


def direct_child(root: Path, key: str) -> Path:
    if not KEY.fullmatch(key):
        raise ReviewError("找不到款式或验版包。", 404)
    path = root / key
    if not path.is_dir() or path.is_symlink():
        raise ReviewError("找不到款式或验版包。", 404)
    return path


def package_file(root: Path, name, suffixes: set[str]) -> Path:
    if not isinstance(name, str) or any(c in name for c in ("\\", "\0", ":")):
        raise ReviewError("验版包的文件路径无效。")
    if any(part in ("", ".", "..") for part in name.split("/")):
        raise ReviewError("验版包只能引用包内文件。")
    path = root / name
    if path.resolve() != path or path.suffix.lower() not in suffixes or not path.is_file():
        raise ReviewError(f"验版包缺少有效文件 {name}。")
    return path


def read_manifest(package: Path) -> dict:
    path = package_file(package, "review-package.json", {".json"})
    try:
        with path.open("rb") as fh:
            raw = fh.read(128 * 1024 + 1)
        if len(raw) > 128 * 1024:
            raise ValueError("manifest too large")
        data = json.loads(raw)
        if not isinstance(data, dict):
            raise ValueError("manifest must be an object")
        return data
    except (ValueError, OSError) as exc:
        raise ReviewError("验版包清单无效。") from exc


def image_suffix(data: bytes) -> str | None:
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if data.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return ".webp"
    return None


def snapshot_package(source: Path, target: Path, parent: int | None) -> dict:
    manifest = read_manifest(source)
    declared_parent = manifest.get("replaces")
    if declared_parent != parent or (declared_parent is not None and type(declared_parent) is not int):
        raise ReviewError("验版包对应的前版与当前版次不同。", 409)
    assets = {}
    copied = {}

    def copy(name, types: set[str]) -> tuple[Path, str, int, str | None]:
        src = package_file(source, name, types)
        if src in copied:
            return copied[src]
        dst = target / name
        dst.parent.mkdir(parents=True, exist_ok=True)
        digest = hashlib.sha256()
        with src.open("rb") as fh, dst.open("xb") as out:
            header = fh.read(16)
            if not header:
                raise ReviewError(f"验版包的文件为空 {name}。")
            mime = None
            if src.suffix.lower() in IMAGE_TYPES:
                mime = IMAGE_MIME.get(image_suffix(header))
                if mime is None:
                    raise ReviewError(f"图片格式无效 {name}。")
            digest.update(header)
            out.write(header)
            size = len(header)
            while chunk := fh.read(1024 * 1024):
                digest.update(chunk)
                out.write(chunk)
                size += len(chunk)
        result = (src, digest.hexdigest(), size, mime)
        copied[src] = result
        return result

    def asset(name, label: str, types: set[str], detail: bool = False) -> str:
        src, sha256, size, mime = copy(name, types)
        key = f"f{len(assets) + 1}"
        assets[key] = {
            "file": name, "name": src.name, "label": label,
            "image": mime is not None, "mime": mime, "detail": detail and mime is not None,
            "sha256": sha256, "bytes": size,
        }
        return key

    def items(entries, types: set[str], *, required: bool = False) -> list[str]:
        if not isinstance(entries, list) or (required and not entries):
            raise ReviewError("请在验版包清单中填写所需图像或证据。")
        if any(not isinstance(item, dict) for item in entries):
            raise ReviewError("验版包清单的图像或证据格式无效。")
        return [
            asset(item.get("file"), required_text(item.get("label"), "文件名称", 100), types, item.get("detail") is True)
            for item in entries
        ]

    project = asset(manifest.get("project"), "CLO3D 工程", {".zprj"})
    if not zipfile.is_zipfile(target / assets[project]["file"]):
        raise ReviewError("CLO3D 工程文件无效。")
    cad_dir = Path(assets[project]["file"]).parent
    dxf = None
    if manifest.get("dxf") is not None:
        dxf = asset(manifest["dxf"], "DXF 纸样", {".dxf"})
        if Path(assets[dxf]["file"]).parent != cad_dir:
            raise ReviewError("请把工程和 DXF 放在验版包的同一目录。")
        with (target / assets[dxf]["file"]).open("rb") as fh:
            start = fh.read(4096)
            fh.seek(max(0, assets[dxf]["bytes"] - 4096))
            end = fh.read().splitlines()
        if b"SECTION" not in start or not end or end[-1].strip() != b"EOF":
            raise ReviewError("DXF 纸样文件无效。")

    references = items(manifest.get("references"), IMAGE_TYPES, required=True)
    appearance = items(manifest.get("appearance"), IMAGE_TYPES, required=True)
    evidence = items(manifest.get("evidence"), EVIDENCE_TYPES, required=True)
    details = {}
    groups = manifest.get("details", [])
    if not isinstance(groups, list):
        raise ReviewError("局部候选图分组格式无效。")
    for group in groups:
        if not isinstance(group, dict):
            raise ReviewError("局部候选图分组格式无效。")
        key = group.get("id")
        if not isinstance(key, str) or not KEY.fullmatch(key) or key in details:
            raise ReviewError("局部候选图分组需要唯一的编号。")
        details[key] = {
            "label": required_text(group.get("label"), "局部名称", 100),
            "options": items(group.get("options"), IMAGE_TYPES, required=True),
        }
    viewer_assets = manifest.get("viewer_assets", [])
    if not isinstance(viewer_assets, list):
        raise ReviewError("展台文件清单格式无效。")
    for name in viewer_assets:
        path = package_file(source, name, VIEWER_TYPES)
        if not path.is_relative_to(source / cad_dir):
            raise ReviewError("请把展台文件放在工程目录内。")
        copy(name, VIEWER_TYPES)
    craft = manifest.get("craft", "")
    if not isinstance(craft, str) or len(craft) > 500:
        raise ReviewError("请将工艺说明写在 500 字内。")
    return {
        "label": required_text(manifest.get("label"), "款式名称", 100),
        "source": required_text(manifest.get("source"), "证据来源"), "craft": craft.strip(),
        "cad_dir": cad_dir.as_posix(), "assets": assets, "project": project, "dxf": dxf,
        "references": references, "appearance": appearance, "evidence": evidence, "details": details,
    }


def view_receipt(case: dict) -> dict:
    versions = []
    for version in case["versions"]:
        visible = {k: v for k, v in version.items() if k not in {"storage", "cad_dir", "assets"}}
        visible["assets"] = {
            key: {k: v for k, v in item.items() if k != "file"}
            for key, item in version["assets"].items()
        }
        versions.append(visible)
    return {**case, "versions": versions}


def empty_case(style: str, mode: str) -> dict:
    return {"style": style, "mode": mode, "serial": 0, "versions": [], "events": []}


def set_design(version: dict, data: dict) -> dict:
    main = data.get("main")
    selected = data.get("details")
    if main not in version["references"]:
        raise ReviewError("请从本版参考图中选择主图。")
    if not isinstance(selected, dict) or selected.keys() != version["details"].keys():
        raise ReviewError("请为每组局部选一张图。")
    if any(key not in version["details"][group]["options"] for group, key in selected.items()):
        raise ReviewError("请选择本版的局部候选图。")
    estimates = data.get("estimates", {})
    if not isinstance(estimates, dict) or estimates.keys() - set(MEASURES):
        raise ReviewError("成衣约数格式无效。")
    values = {}
    for key in MEASURES:
        val = estimates.get(key)
        if val is not None and (type(val) not in (int, float) or not 0 < val <= 1000):
            raise ReviewError("成衣约数须为有效的厘米数。")
        values[key] = val
    note = data.get("note", "")
    if not isinstance(note, str) or len(note) > 500:
        raise ReviewError("请将外观要求写在 500 字内。")
    return {"main": main, "details": selected, "estimates_cm": values, "confidence": "low", "note": note.strip()}


class ReviewWorkbench:
    def __init__(self, root: Path, test_mode: bool):
        self.root = root.resolve(strict=True)
        self.mode = "test" if test_mode else "self_reported"
        self.snapshots = self.root / ".snapshots"
        self.snapshots.mkdir(exist_ok=True)
        self.db = self.root / ".review.sqlite3"
        with self.connection() as conn:
            conn.execute("CREATE TABLE IF NOT EXISTS cases (style TEXT PRIMARY KEY, receipt TEXT NOT NULL)")

    @contextmanager
    def connection(self):
        conn = sqlite3.connect(self.db, timeout=20)
        try:
            with conn:
                yield conn
        finally:
            conn.close()

    def styles(self) -> list[str]:
        return sorted(
            folder.name for folder in self.root.iterdir()
            if KEY.fullmatch(folder.name) and folder.is_dir() and not folder.is_symlink()
            and (folder / "incoming").is_dir() and not (folder / "incoming").is_symlink()
        )

    def load(self, conn, style: str) -> dict:
        direct_child(self.root, style)
        row = conn.execute("SELECT receipt FROM cases WHERE style = ?", (style,)).fetchone()
        return json.loads(row[0]) if row else empty_case(style, self.mode)

    def available_packages(self, case: dict) -> list[dict]:
        style = case["style"]
        incoming = self.root / style / "incoming"
        if not incoming.is_dir() or incoming.is_symlink():
            return []
        used = {version["package"] for version in case["versions"]}
        parent = len(case["versions"]) or None
        packages = []
        for folder in sorted(incoming.iterdir()):
            if folder.name in used or not KEY.fullmatch(folder.name) or not folder.is_dir() or folder.is_symlink():
                continue
            try:
                manifest = read_manifest(folder)
                if manifest.get("replaces") == parent:
                    label = required_text(manifest.get("label"), "款式名称", 100)
                    packages.append({"id": folder.name, "label": label})
            except ReviewError:
                continue
        return packages

    def get(self, style: str) -> dict:
        with self.connection() as conn:
            case = self.load(conn, style)
        return {
            "receipt": view_receipt(case),
            "packages": self.available_packages(case),
            "writable": case["mode"] == self.mode,
        }

    def revision(self, style: str, number: int) -> dict:
        with self.connection() as conn:
            versions = self.load(conn, style)["versions"]
        if not 1 <= number <= len(versions):
            raise ReviewError("找不到所选版次。", 404)
        return versions[number - 1]

    def viewer_dir(self, key: str) -> Path | None:
        match = re.fullmatch(r"([A-Za-z0-9_-]{3,32})-v([1-9][0-9]{0,5})", key)
        if not match:
            return None
        try:
            version = self.revision(match[1], int(match[2]))
        except ReviewError:
            return None
        return self.snapshots / version["storage"] / version["cad_dir"]

    def asset(self, style: str, number: int, key: str) -> tuple[Path, dict]:
        version = self.revision(style, number)
        item = version["assets"].get(key)
        if item is None:
            raise ReviewError("找不到该版的文件。", 404)
        return self.snapshots / version["storage"] / item["file"], item

    def submit(self, case: dict, package: str, staging: Path) -> dict:
        versions = case["versions"]
        incoming = self.root / case["style"] / "incoming"
        if incoming.is_symlink():
            raise ReviewError("找不到验版包。", 404)
        source = direct_child(incoming, package)
        if any(version["package"] == package for version in versions):
            raise ReviewError("这个验版包已提交。", 409)
        parent = len(versions) or None
        result = snapshot_package(source, staging, parent)
        new = {
            **result, "number": len(versions) + 1, "parent": parent, "package": package,
            "storage": staging.name, "status": "design_pending", "design": None,
        }
        versions.append(new)
        return new

    def return_image(self, version: dict, data: dict) -> str:
        key = data.get("image")
        if isinstance(key, str) and version["assets"].get(key, {}).get("detail"):
            return key
        encoded = data.get("attachment")
        try:
            image = base64.b64decode(encoded, validate=True) if isinstance(encoded, str) else b""
        except (binascii.Error, ValueError) as exc:
            raise ReviewError("无法读取局部图。") from exc
        suffix = image_suffix(image)
        if not suffix or len(image) > 8 * 1024 * 1024:
            raise ReviewError("请提供一张局部图。支持 8 MB 内的 PNG、JPEG 或 WebP。")
        key = f"return-{uuid4().hex}"
        name = f"{key}{suffix}"
        path = self.snapshots / version["storage"] / name
        path.write_bytes(image)
        version["assets"][key] = {
            "file": name, "name": name, "label": "退回局部图", "image": True,
            "mime": IMAGE_MIME[suffix], "detail": True, "sha256": hashlib.sha256(image).hexdigest(), "bytes": len(image),
        }
        return key

    def record(self, style: str, data: dict) -> dict:
        action = data.get("action")
        if not isinstance(action, str) or action not in ACTION_ROLES or ACTION_ROLES[action] != data.get("role"):
            raise ReviewError("当前角色无法执行这个操作。", 403)
        if self.mode == "test":
            actor = "测试角色"
        else:
            actor = required_text(data.get("actor"), "操作者姓名", 60)
            if data.get("confirmed") is not True:
                raise ReviewError("请确认由你本人记录这个决定。")
        staging = None
        try:
            with self.connection() as conn:
                conn.execute("BEGIN IMMEDIATE")
                case = self.load(conn, style)
                version = case["versions"][-1] if case["versions"] else None
                number = version["number"] if version else None
                if case["mode"] != self.mode:
                    raise ReviewError("请用建立本款记录时的签认模式启动协作台。", 409)
                if (
                    type(data.get("serial")) is not int or data["serial"] != case["serial"]
                    or type(data.get("revision")) is not type(number) or data.get("revision") != number
                ):
                    raise ReviewError("版次记录已更新。请刷新后继续。", 409)
                if action == "submit":
                    if version and version["status"] != "response_saved":
                        raise ReviewError("请等设计师回复后提交复版。", 409)
                    note = required_text(data.get("note"), "复版说明") if version else ""
                    package = required_text(data.get("package"), "验版包编号", 32)
                    staging = Path(tempfile.mkdtemp(prefix="revision-", dir=self.snapshots))
                    version = self.submit(case, package, staging)
                    extra = {"note": note}
                else:
                    if version is None:
                        raise ReviewError("请先接入首版验版包。", 409)
                    extra = self.transition(version, action, data)
                case["serial"] += 1
                case["events"].append({
                    "id": case["serial"], "revision": version["number"], "action": action,
                    "role": ACTION_ROLES[action], "actor": actor, "mode": self.mode,
                    "at": datetime.now(timezone.utc).isoformat(timespec="seconds"), **extra,
                })
                conn.execute(
                    "INSERT INTO cases VALUES (?, ?) ON CONFLICT(style) DO UPDATE SET receipt = excluded.receipt",
                    (style, json.dumps(case, ensure_ascii=False)),
                )
        except Exception:
            if staging is not None:
                shutil.rmtree(staging)
            raise
        return {"receipt": view_receipt(case), "packages": self.available_packages(case), "writable": True}

    def transition(self, version: dict, action: str, data: dict) -> dict:
        before, after = {
            "confirm_design": ("design_pending", "pattern_pending"),
            "receive": ("pattern_pending", "pattern_review"),
            "return": ("pattern_review", "returned"),
            "respond": ("returned", "response_saved"),
            "approve": ("pattern_review", "approved"),
        }[action]
        if version["status"] != before:
            raise ReviewError("当前版次已流转。请刷新后继续。", 409)
        extra = {}
        if action == "confirm_design":
            version["design"] = set_design(version, data)
        elif action == "return":
            extra = {
                "region": required_text(data.get("region"), "外观部位", 100),
                "note": required_text(data.get("note"), "退回原因"),
                "image": self.return_image(version, data),
            }
        elif action == "respond":
            decision = data.get("decision")
            if decision not in ("keep", "change"):
                raise ReviewError("请选择要保留的外观或同意调整。")
            extra = {"decision": decision, "note": required_text(data.get("note"), "外观回复")}
        elif action == "approve":
            if not version["dxf"]:
                raise ReviewError("本版缺少 DXF 纸样。请退回后提交完整验版包。", 409)
            extra = {"note": required_text(data.get("note"), "验版意见")}
        version["status"] = after
        return extra
