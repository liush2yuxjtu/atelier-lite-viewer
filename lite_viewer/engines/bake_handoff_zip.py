#!/usr/bin/env python3
"""
Package a CLO3D garment (or batch) into a self-contained ZIP archive for handoff
to a human pattern expert (版师交付包).

Contents per handoff package:
  - Self-contained offline 3D simulation + 2D CAD interactive HTML (`<SPU>_simulation_3d.html` or `simulation_3d.html`)
  - Handoff CAD pattern DXF (`dxf/<SPU>_pattern.dxf`)
  - Input visual design artifacts (`design_inputs/...`: original ref front/back, numbered originals, sketches, confirmation cards, design spec)
  - Optional Golden Truth DXF (`golden_truth_dxf/<SPU>_golden_truth.dxf`) when present/discovered or passed via `--golden-dxf`
  - Human-readable `README.md` + deterministic SHA-256 `handoff_manifest.json`

Pure Python stdlib (zero third-party dependencies).
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import sys
import tempfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

APP_ROOT = Path(__file__).resolve().parent
REPO_ROOT = APP_ROOT.parents[1]
QSN_GT_DXF_DIR = REPO_ROOT / "artifacts" / "qsn-dataset-raw" / "dxf"

if str(APP_ROOT) not in sys.path:
    sys.path.insert(0, str(APP_ROOT))

import server as viewer_server  # noqa: E402
from bake_standalone_html import bake_standalone_html  # noqa: E402

DESIGN_DOC_NAMES = frozenset(
    {
        "design_confirmation_card.html",
        "design_confirmation_brief.md",
        "design_spec_summary.md",
        "design_spec.json",
    }
)
DESIGN_ARTIFACT_SUFFIXES = frozenset(
    {".jpg", ".jpeg", ".png", ".webp", ".gif", ".svg", ".pdf", ".md", ".html", ".json"}
)
PRECOMPRESSED_SUFFIXES = frozenset({".jpg", ".jpeg", ".png", ".webp", ".gif", ".zip", ".gz"})
GOLDEN_SUBDIR_NAMES = (
    "golden_truth_dxf",
    "ground_truth_dxf",
    "golden_dxf",
    "gt_dxf",
    "golden_truth",
    "ground_truth",
)
DESIGN_INPUT_SUBDIRS = ("inputs", "design_images", "design", "refs", "reference")
EXCLUDED_GARMENT_IMAGE_PREFIXES = (
    "render_",
    "comparison_",
    "pattern_2d",
    "dxf_sheet",
    "fv2_mia_",
    "hair_",
    "transparency_",
    "avatar",
)
EXCLUDED_PBR_TOKENS = ("_nrm", "_normal", "_rough", "_disp", "_mtl", "_metal", "_bump", "_alpha", "default colorway")


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def _sanitize_archive_segment(name: str, fallback: str = "handoff") -> str:
    cleaned = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', "_", (name or "").strip()).strip(". ")
    return cleaned or fallback


def _is_trusted_path(target: Path, local_roots: Sequence[Path]) -> bool:
    for root in local_roots:
        try:
            if target.is_relative_to(root):
                return True
        except (OSError, ValueError):
            continue
    return any(target.is_relative_to(root) for root in viewer_server.ALLOWED_REF_ROOTS)


def _candidate_spu_tokens(spu: str, garment_dir: Optional[Path]) -> List[str]:
    tokens: List[str] = []

    def _add(val: Any) -> None:
        if isinstance(val, str):
            s = val.strip()
            if s and s not in tokens:
                tokens.append(s)

    _add(spu)
    if garment_dir and garment_dir.is_dir():
        _add(garment_dir.name)
        for meta_name in ("case_manifest.json", "design_spec.json", "verification_report.json"):
            meta = viewer_server.read_json_safe(garment_dir / meta_name) or {}
            for key in ("spu", "sku", "source_spu", "benchmark_spu"):
                _add(meta.get(key))
    # Also consider canonical SPU prefix before hyphenated variant suffixes (e.g. YHZ1502D6ZYW-S, FUA1104J1YM-AI-first)
    for tok in list(tokens):
        if "-" in tok:
            head = tok.split("-", 1)[0].strip()
            if re.fullmatch(r"[A-Z0-9]{8,20}", head):
                _add(head)
    return tokens


def _parse_explicit_golden_specs(raw_specs: Optional[Sequence[str]]) -> Tuple[Dict[str, Path], List[Path], List[Path]]:
    """Parse `--golden-dxf` values into (spu_map, directories, single_files)."""
    by_spu: Dict[str, Path] = {}
    dirs: List[Path] = []
    files: List[Path] = []
    for raw in raw_specs or []:
        text = str(raw).strip()
        if not text:
            continue
        if "=" in text:
            prefix, rhs = text.split("=", 1)
            if prefix and re.fullmatch(r"[A-Za-z0-9_-]{2,60}", prefix.strip()) and not Path(text).exists():
                p = Path(rhs.strip()).expanduser().resolve()
                if not p.is_file():
                    raise FileNotFoundError(f"Explicit --golden-dxf file not found for {prefix.strip()}: {rhs.strip()}")
                if p.suffix.lower() != ".dxf":
                    raise ValueError(f"Explicit --golden-dxf must be a .dxf file: {p}")
                by_spu[prefix.strip().casefold()] = p
                continue
        p = Path(text).expanduser().resolve()
        if not p.exists():
            raise FileNotFoundError(f"Explicit --golden-dxf path not found: {text}")
        if p.is_dir():
            dirs.append(p)
        elif p.is_file():
            if p.suffix.lower() != ".dxf":
                raise ValueError(f"Explicit --golden-dxf must be a .dxf file or directory: {p}")
            files.append(p)
    return by_spu, dirs, files


def _find_dxf_in_dir(
    directory: Path,
    tokens: Sequence[str],
    *,
    handoff_resolved: Optional[Path],
    enforce_roots: Optional[Sequence[Path]] = None,
    match_any_dxf: bool = False,
) -> Optional[Path]:
    if not directory.is_dir():
        return None
    dir_root = directory.resolve()
    try:
        entries = sorted(directory.iterdir(), key=lambda p: p.name.casefold())
    except OSError:
        return None

    preferred_names: List[str] = []
    for tok in tokens:
        low = tok.casefold()
        preferred_names.extend(
            [
                f"{low}.dxf",
                f"{low}_golden_truth.dxf",
                f"{low}_ground_truth.dxf",
                f"{low}_golden.dxf",
                f"{low}_truth.dxf",
                f"{low}_gt.dxf",
            ]
        )
    pref_rank = {nm: idx for idx, nm in enumerate(preferred_names)}

    candidates: List[Tuple[int, str, Path]] = []
    for p in entries:
        if p.name.startswith("._") or p.suffix.lower() != ".dxf":
            continue
        is_exact = p.name.casefold() in pref_rank
        is_prefix = any(p.name.casefold().startswith(f"{tok.casefold()}_") or p.name.casefold().startswith(f"{tok.casefold()}-") for tok in tokens)
        if not (is_exact or is_prefix or match_any_dxf):
            continue
        if enforce_roots is not None:
            if not p.exists():
                raise RuntimeError(f"Handoff ZIP integrity gate failed: broken golden DXF symlink: {p}")
            resolved = p.resolve()
            if not _is_trusted_path(resolved, (*enforce_roots, dir_root)):
                raise RuntimeError(f"Handoff ZIP integrity gate failed: untrusted golden DXF symlink outside allowed roots: {p}")
        else:
            if not p.is_file():
                continue
            resolved = p.resolve()
        if resolved.suffix.lower() != ".dxf":
            continue
        if handoff_resolved is not None and resolved == handoff_resolved:
            continue
        rank = pref_rank.get(p.name.casefold(), 1000 if is_prefix else 2000)
        candidates.append((rank, p.name.casefold(), resolved))

    if not candidates:
        return None
    candidates.sort(key=lambda item: (item[0], item[1]))
    return candidates[0][2]


def _resolve_golden_truth_dxf(
    ctx: viewer_server.DatasetViewerServer,
    item: Dict[str, Any],
    garment_dir: Optional[Path],
    *,
    handoff_dxf_path: Optional[Path],
    explicit_by_spu: Dict[str, Path],
    explicit_dirs: Sequence[Path],
    explicit_files: Sequence[Path],
    single_garment: bool,
    auto_discover: bool,
) -> Optional[Tuple[Path, str]]:
    spu = item["spu"]
    tokens = _candidate_spu_tokens(spu, garment_dir)
    handoff_resolved = handoff_dxf_path.resolve() if handoff_dxf_path else None

    # 1. Explicit `--golden-dxf`
    for tok in tokens:
        hit = explicit_by_spu.get(tok.casefold())
        if hit and (handoff_resolved is None or hit.resolve() != handoff_resolved):
            return hit.resolve(), "explicit:--golden-dxf(spu)"
    for d in explicit_dirs:
        hit = _find_dxf_in_dir(d, tokens, handoff_resolved=handoff_resolved, enforce_roots=None, match_any_dxf=False)
        if hit:
            return hit, f"explicit:--golden-dxf(dir:{d.name})"
    if explicit_files:
        for f in explicit_files:
            if any(f.stem.casefold().startswith(tok.casefold()) for tok in tokens):
                if handoff_resolved is None or f.resolve() != handoff_resolved:
                    return f.resolve(), "explicit:--golden-dxf(file)"
        if single_garment:
            first = explicit_files[0].resolve()
            if handoff_resolved is None or first != handoff_resolved:
                return first, "explicit:--golden-dxf(file)"

    if not auto_discover:
        return None

    local_roots: List[Path] = [ctx.run_root.resolve()]
    if garment_dir and garment_dir.is_dir():
        local_roots.append(garment_dir.resolve())
        if garment_dir.parent.name == "garments":
            local_roots.append(garment_dir.parent.parent.resolve())

    # 2. Metadata-declared golden truth DXF
    meta_sources: List[Tuple[str, Dict[str, Any]]] = []
    if not ctx.is_standalone_mode:
        raw_item = ctx._refresh_item_map().get(spu)
        if isinstance(raw_item, dict):
            meta_sources.append(("batch_state.json", raw_item))
    if garment_dir and garment_dir.is_dir():
        for mname in ("case_manifest.json", "design_spec.json", "verification_report.json"):
            m = viewer_server.read_json_safe(garment_dir / mname)
            if isinstance(m, dict):
                meta_sources.append((mname, m))

    gt_keys = (
        "golden_truth_dxf",
        "ground_truth_dxf",
        "golden_dxf",
        "gt_dxf",
        "truth_dxf",
        "reference_dxf",
        "master_dxf",
    )
    for src_name, meta in meta_sources:
        raw_cands: List[Any] = [meta.get(k) for k in gt_keys]
        for nested_key in ("golden_truth", "ground_truth"):
            nested = meta.get(nested_key)
            if isinstance(nested, dict):
                raw_cands.append(nested.get("dxf") or nested.get("dxf_path") or nested.get("path"))
        for raw_val in raw_cands:
            if not isinstance(raw_val, str) or not raw_val.strip():
                continue
            cand = Path(raw_val.strip()).expanduser()
            if not cand.is_absolute():
                base = garment_dir if (garment_dir and src_name != "batch_state.json") else ctx.run_root
                cand = base / cand
            if not cand.exists():
                continue
            resolved = cand.resolve()
            if (
                resolved.is_file()
                and resolved.suffix.lower() == ".dxf"
                and _is_trusted_path(resolved, local_roots)
                and (handoff_resolved is None or resolved != handoff_resolved)
            ):
                return resolved, f"metadata:{src_name}"

    # 3. In-garment-dir golden truth DXF files & dedicated subdirs
    if garment_dir and garment_dir.is_dir():
        gdir_root = garment_dir.resolve()
        for entry in sorted(garment_dir.iterdir(), key=lambda p: p.name.casefold()):
            if entry.name.startswith("._") or entry.suffix.lower() != ".dxf":
                continue
            if not viewer_server._is_golden_truth_dxf_name(entry.name):
                continue
            if not entry.exists():
                raise RuntimeError(f"Handoff ZIP integrity gate failed: broken golden DXF symlink: {entry}")
            resolved = entry.resolve()
            if not _is_trusted_path(resolved, (gdir_root,)):
                raise RuntimeError(f"Handoff ZIP integrity gate failed: untrusted golden DXF symlink: {entry}")
            if resolved.is_file() and resolved.suffix.lower() == ".dxf" and (handoff_resolved is None or resolved != handoff_resolved):
                return resolved, "garment_dir"

        for sub in GOLDEN_SUBDIR_NAMES:
            subdir = garment_dir / sub
            if subdir.is_dir():
                hit = _find_dxf_in_dir(
                    subdir, tokens, handoff_resolved=handoff_resolved, enforce_roots=(gdir_root,), match_any_dxf=True
                )
                if hit:
                    return hit, f"garment_dir:{sub}"

    # 4. Run-root / sibling golden truth directories
    search_roots: List[Path] = [ctx.run_root.resolve()]
    if garment_dir and garment_dir.parent.name == "garments":
        sib = garment_dir.parent.parent.resolve()
        if sib not in search_roots:
            search_roots.append(sib)
    for root in search_roots:
        for sub in GOLDEN_SUBDIR_NAMES:
            subdir = root / sub
            if subdir.is_dir():
                hit = _find_dxf_in_dir(
                    subdir, tokens, handoff_resolved=handoff_resolved, enforce_roots=(root,), match_any_dxf=False
                )
                if hit:
                    return hit, f"run_root:{sub}"

    # 5. Repository QSN ground-truth DXF benchmark library (exact SPU token match)
    if QSN_GT_DXF_DIR.is_dir():
        hit = _find_dxf_in_dir(
            QSN_GT_DXF_DIR,
            tokens,
            handoff_resolved=handoff_resolved,
            enforce_roots=(QSN_GT_DXF_DIR.resolve(),),
            match_any_dxf=False,
        )
        if hit:
            return hit, "dataset:qsn-dataset-raw/dxf"

    return None


def _is_candidate_garment_design_file(path: Path, tokens: Sequence[str], has_confirmation_card: bool) -> bool:
    name = path.name
    low = name.casefold()
    ext = path.suffix.lower()
    if name.startswith(".") or name.startswith("._"):
        return False
    if low in DESIGN_DOC_NAMES:
        return True
    if ext == ".pdf":
        return True
    if ext not in viewer_server.REF_IMAGE_SUFFIXES and ext != ".svg":
        return False
    if any(low.startswith(pref) for pref in EXCLUDED_GARMENT_IMAGE_PREFIXES):
        return False
    if any(tok in low for tok in EXCLUDED_PBR_TOKENS):
        return False
    stem = path.stem.casefold()
    if stem in ("front", "back", "ref_front", "ref_back", "front_ref", "back_ref", "reference_front", "reference_back", "design_front", "design_back"):
        return True
    if any(stem.startswith(pref) for pref in ("ref_", "reference_", "design_", "flat_sketch", "sketch_", "tech_pack", "techpack")):
        return True
    if has_confirmation_card and stem.startswith("opt_"):
        return True
    for tok in tokens:
        tl = tok.casefold()
        if stem in (f"{tl}_front", f"{tl}_back") or stem.startswith(f"{tl}_图片") or stem.startswith(f"{tl}_背面图"):
            return True
    return False


def _collect_design_artifacts(
    ctx: viewer_server.DatasetViewerServer,
    item: Dict[str, Any],
    garment_dir: Optional[Path],
    *,
    explicit_artifacts: Sequence[Path],
    attach_explicit_here: bool,
) -> List[Dict[str, Any]]:
    """Collect deduplicated input visual design artifacts for one garment."""
    spu = item["spu"]
    tokens = _candidate_spu_tokens(spu, garment_dir)
    collected: List[Dict[str, Any]] = []
    seen_sha: set[str] = set()
    used_names: set[str] = set()

    def _alloc_name(desired: str) -> str:
        safe = _sanitize_archive_segment(desired, fallback="artifact")
        stem = Path(safe).stem
        ext = Path(safe).suffix
        cand = safe
        idx = 2
        while cand.casefold() in used_names:
            cand = f"{stem}_{idx}{ext}"
            idx += 1
        used_names.add(cand.casefold())
        return cand

    def _add(path: Path, *, role: str, preferred_name: Optional[str] = None) -> None:
        resolved = path.resolve()
        if not resolved.is_file():
            return
        digest = _sha256_file(resolved)
        if digest in seen_sha:
            return
        seen_sha.add(digest)
        archive_name = _alloc_name(preferred_name or resolved.name)
        collected.append(
            {
                "source_path": resolved,
                "archive_name": archive_name,
                "original_name": resolved.name,
                "role": role,
                "size_bytes": resolved.stat().st_size,
                "sha256": digest,
            }
        )

    # 1. Resolved reference front & back images
    for view in ("front", "back"):
        rp = ctx.resolve_ref_image(spu, view)
        if rp and rp.is_file():
            _add(rp, role=f"reference_{view}", preferred_name=f"{view}{rp.suffix.lower()}")

    # 2. Numbered original design images (`front-1`, `back-1`, ...)
    for view in item.get("design_image_ids") or []:
        rp = ctx.resolve_ref_image(spu, view)
        if rp and rp.is_file():
            _add(rp, role="design_original", preferred_name=f"{view}{rp.suffix.lower()}")

    # 3. Local garment directory design subdirs & input design files
    if garment_dir and garment_dir.is_dir():
        gdir_root = garment_dir.resolve()
        has_card = (garment_dir / "design_confirmation_card.html").is_file()
        for sub in DESIGN_INPUT_SUBDIRS:
            subdir = garment_dir / sub
            if not subdir.is_dir():
                continue
            try:
                sub_entries = sorted(subdir.iterdir(), key=lambda p: p.name.casefold())
            except OSError:
                continue
            for p in sub_entries:
                if p.name.startswith(".") or p.name.startswith("._"):
                    continue
                if p.suffix.lower() not in DESIGN_ARTIFACT_SUFFIXES:
                    continue
                if not p.exists():
                    raise RuntimeError(f"Handoff ZIP integrity gate failed: broken design artifact symlink: {p}")
                resolved = p.resolve()
                if not _is_trusted_path(resolved, (gdir_root,)):
                    raise RuntimeError(f"Handoff ZIP integrity gate failed: untrusted design artifact symlink: {p}")
                if resolved.is_file():
                    _add(resolved, role=f"design_input:{sub}")

        for p in sorted(garment_dir.iterdir(), key=lambda q: q.name.casefold()):
            if not _is_candidate_garment_design_file(p, tokens, has_card):
                continue
            if not p.exists():
                raise RuntimeError(f"Handoff ZIP integrity gate failed: broken design artifact symlink: {p}")
            resolved = p.resolve()
            if not _is_trusted_path(resolved, (gdir_root,)):
                raise RuntimeError(f"Handoff ZIP integrity gate failed: untrusted design artifact symlink: {p}")
            if resolved.is_file():
                role = "design_spec" if p.name.casefold() in DESIGN_DOC_NAMES else "design_input"
                _add(resolved, role=role)

    # 4. Explicit `--design-artifact` inputs (attached here in single-garment mode)
    if attach_explicit_here:
        for exp in explicit_artifacts:
            if exp.is_file():
                _add(exp, role="explicit_design_artifact")
            elif exp.is_dir():
                for child in sorted(exp.iterdir(), key=lambda q: q.name.casefold()):
                    if child.is_file() and not child.name.startswith(".") and child.suffix.lower() in DESIGN_ARTIFACT_SUFFIXES:
                        _add(child, role="explicit_design_artifact")

    return collected


def _check_broken_dxf_symlinks(garment_dir: Optional[Path]) -> None:
    if not garment_dir or not garment_dir.is_dir():
        return
    gdir_root = garment_dir.resolve()
    for p in sorted(garment_dir.iterdir(), key=lambda q: q.name):
        if p.name.startswith("._") or p.suffix.lower() != ".dxf":
            continue
        if p.is_symlink():
            if not p.exists():
                raise RuntimeError(f"Handoff ZIP integrity gate failed: broken DXF symlink: {p}")
            resolved = p.resolve()
            if not _is_trusted_path(resolved, (gdir_root,)):
                raise RuntimeError(f"Handoff ZIP integrity gate failed: untrusted DXF symlink outside allowed roots: {p}")


def _write_file_to_zip(zf: zipfile.ZipFile, src_path: Path, arcname: str) -> None:
    compress_type = (
        zipfile.ZIP_STORED
        if src_path.suffix.lower() in PRECOMPRESSED_SUFFIXES
        else zipfile.ZIP_DEFLATED
    )
    zf.write(src_path, arcname=arcname, compress_type=compress_type)


def _build_readme_md(manifest: Dict[str, Any]) -> str:
    garments = manifest["garments"]
    html_info = manifest["simulation_html"]
    lines = [
        f"# 版师纸样与 3D 模拟交付包 · {manifest['package_root']}",
        "",
        f"- 生成时间 (UTC): `{manifest['generated_at']}`",
        f"- 包含款数: `{len(garments)}`",
        f"- 离线 3D 模拟与 2D 纸样展台: `{html_info['archive_path']}`（浏览器直接双击打开，零服务器、零外网依赖）",
        "",
        "## 目录结构",
        "",
    ]
    if len(garments) == 1:
        g = garments[0]
        lines.append(f"- `{html_info['archive_path']}`: 交互式 3D 试衣模拟（含压力/应变/松量/褶皱云图与 2D 纸样蓝图）")
        if g["handoff_dxf"]:
            lines.append(f"- `{g['handoff_dxf']['archive_path']}`: 本次交付 CAD DXF 纸样（可直接导入 ET CAD / CLO3D / Gerber / Optitex）")
        if g["golden_truth_dxf"]:
            lines.append(f"- `{g['golden_truth_dxf']['archive_path']}`: Golden Truth 对照标准 DXF 纸样")
        lines.append(f"- `design_inputs/`: 原始设计输入视觉参考资料（共 {len(g['design_inputs'])} 项）")
    else:
        lines.append(f"- `{html_info['archive_path']}`: 全部款式的离线 3D 模拟与 2D 纸样统一展台")
        lines.append("- `garments/<款号>/dxf/`: 各款交付 CAD DXF 纸样")
        lines.append("- `garments/<款号>/golden_truth_dxf/`: 各款 Golden Truth 对照标准 DXF（若有）")
        lines.append("- `garments/<款号>/design_inputs/`: 各款设计输入视觉参考资料")
    lines.extend(
        [
            "- `handoff_manifest.json`: 完整文件清单与 SHA-256 校验摘要",
            "",
            "## 款式交付清单",
            "",
            "| 款号 (SPU) | 交付 DXF | Golden Truth DXF | 设计输入资料数 |",
            "| --- | --- | --- | ---: |",
        ]
    )
    for g in garments:
        hdxf = f"`{g['handoff_dxf']['filename']}`" if g["handoff_dxf"] else "无"
        gdxf = f"`{g['golden_truth_dxf']['filename']}`" if g["golden_truth_dxf"] else "无"
        lines.append(f"| `{g['spu']}` | {hdxf} | {gdxf} | {len(g['design_inputs'])} |")
    lines.append("")
    return "\n".join(lines)


def bake_handoff_zip(
    *,
    run_root: Optional[Path] = None,
    garment_paths: Optional[List[Path]] = None,
    out_zip: Path,
    title: str = "成衣工坊 · 3D 成衣与 CAD 纸样离线展台",
    ref_front: Optional[Path] = None,
    ref_back: Optional[Path] = None,
    avatar_path: Optional[Path] = None,
    golden_dxf_specs: Optional[Sequence[str]] = None,
    design_artifact_paths: Optional[Sequence[Path]] = None,
    auto_golden_dxf: bool = True,
    profile: str = "default",
    spu: Optional[str] = None,
    max_bytes: Optional[int] = None,
    include_raw_pattern_png: bool = True,
    max_image_dim: int = 1080,
    jpeg_quality: int = 84,
) -> Dict[str, Any]:
    """Build a human-pattern-expert handoff ZIP containing DXF, offline 3D HTML, design inputs, and optional golden truth DXF."""
    out_zip = out_zip.expanduser().resolve()
    if out_zip.exists() and out_zip.is_dir():
        raise ValueError(f"Output ZIP path is an existing directory: {out_zip}")

    explicit_by_spu, explicit_dirs, explicit_files = _parse_explicit_golden_specs(golden_dxf_specs)
    explicit_design_artifacts: List[Path] = []
    for raw_art in design_artifact_paths or []:
        ap = Path(raw_art).expanduser().resolve()
        if not ap.exists():
            raise FileNotFoundError(f"Explicit --design-artifact path not found: {raw_art}")
        explicit_design_artifacts.append(ap)

    effective_run_root = run_root or viewer_server.DEFAULT_RUN_ROOT
    ctx = viewer_server.DatasetViewerServer(
        run_root=effective_run_root,
        garment_paths=garment_paths,
        ref_front=ref_front,
        ref_back=ref_back,
        avatar_path=avatar_path,
    )
    state_payload = ctx.build_state(include_boat=False)
    items = list(state_payload.get("items") or [])
    if spu is not None:
        items = [it for it in items if it.get("spu") == spu]
        if not items:
            raise ValueError(f"SPU not found in dataset/garments: {spu}")
    if not items:
        raise RuntimeError("No garments found to package into handoff ZIP.")

    single_garment = len(items) == 1
    pkg_root = _sanitize_archive_segment(
        out_zip.stem if out_zip.suffix.lower() == ".zip" else out_zip.name,
        fallback=(items[0]["spu"] + "_handoff" if single_garment else "pattern_handoff"),
    )
    html_filename = f"{_sanitize_archive_segment(items[0]['spu'])}_simulation_3d.html" if single_garment else "simulation_3d.html"

    out_zip.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".clo-handoff-zip-", dir=out_zip.parent) as scratch_str:
        scratch = Path(scratch_str)
        staged_html = scratch / html_filename

        # 1. Bake self-contained offline 3D simulation HTML (runs full asset integrity gate)
        if profile == "review":
            from bake_review_html import REVIEW_MAX_BYTES, bake_review_html

            html_summary = bake_review_html(
                ctx,
                out_html=staged_html,
                title=title,
                spu=spu or (items[0]["spu"] if single_garment else None),
                max_bytes=REVIEW_MAX_BYTES if max_bytes is None else max_bytes,
                max_image_dim=max_image_dim,
                jpeg_quality=jpeg_quality,
            )
            html_profile_used = "review"
        else:
            include_source_files = profile == "full"
            eff_raw_pattern = include_raw_pattern_png and (profile != "lite")
            eff_max_dim = min(max_image_dim, 900) if profile == "lite" else max_image_dim
            eff_quality = min(jpeg_quality, 80) if profile == "lite" else jpeg_quality
            html_summary = bake_standalone_html(
                run_root=effective_run_root,
                garment_paths=garment_paths,
                out_html=staged_html,
                title=title,
                ref_front=ref_front,
                ref_back=ref_back,
                avatar_path=avatar_path,
                spu=spu,
                include_raw_pattern_png=eff_raw_pattern,
                include_source_files=include_source_files,
                max_image_dim=eff_max_dim,
                jpeg_quality=eff_quality,
            )
            html_profile_used = profile

        html_sha256 = _sha256_file(staged_html)
        html_size = staged_html.stat().st_size

        # 2. Collect per-garment DXF, optional golden truth DXF, and input visual design artifacts
        staged_zip = scratch / "handoff.zip"
        garment_manifests: List[Dict[str, Any]] = []
        handoff_dxf_count = 0
        golden_truth_dxf_count = 0
        design_artifact_count = 0
        missing_handoff_dxf: List[str] = []

        with zipfile.ZipFile(staged_zip, mode="w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
            html_arc = f"{pkg_root}/{html_filename}"
            _write_file_to_zip(zf, staged_html, html_arc)

            for it in items:
                g_spu = it["spu"]
                scope = it.get("scope") or "active"
                disk = it.get("disk") or {}
                gdir = ctx.resolve_garment_dir(scope, g_spu)
                _check_broken_dxf_symlinks(gdir)

                prefix = f"{pkg_root}" if single_garment else f"{pkg_root}/garments/{_sanitize_archive_segment(g_spu)}"

                # 2a. Handoff pattern DXF
                handoff_entry: Optional[Dict[str, Any]] = None
                handoff_dxf_path: Optional[Path] = None
                if disk.get("has_dxf") and disk.get("dxf_file"):
                    handoff_dxf_path = ctx.resolve_garment_file(scope, g_spu, disk["dxf_file"])
                    if handoff_dxf_path is None or not handoff_dxf_path.is_file():
                        raise RuntimeError(
                            f"Handoff ZIP integrity gate failed: {g_spu} DXF not resolvable: {disk['dxf_file']}"
                        )
                    dxf_name = _sanitize_archive_segment(disk["dxf_file"], fallback=f"{g_spu}_pattern.dxf")
                    dxf_arc = f"{prefix}/dxf/{dxf_name}"
                    _write_file_to_zip(zf, handoff_dxf_path, dxf_arc)
                    handoff_dxf_count += 1
                    handoff_entry = {
                        "filename": dxf_name,
                        "archive_path": dxf_arc,
                        "size_bytes": handoff_dxf_path.stat().st_size,
                        "sha256": _sha256_file(handoff_dxf_path),
                    }
                else:
                    missing_handoff_dxf.append(g_spu)

                # 2b. Optional Golden Truth DXF
                golden_entry: Optional[Dict[str, Any]] = None
                gt_found = _resolve_golden_truth_dxf(
                    ctx,
                    it,
                    gdir,
                    handoff_dxf_path=handoff_dxf_path,
                    explicit_by_spu=explicit_by_spu,
                    explicit_dirs=explicit_dirs,
                    explicit_files=explicit_files,
                    single_garment=single_garment,
                    auto_discover=auto_golden_dxf,
                )
                if gt_found is not None:
                    gt_path, gt_source = gt_found
                    if viewer_server._is_golden_truth_dxf_name(gt_path.name):
                        gt_name = _sanitize_archive_segment(gt_path.name, fallback=f"{g_spu}_golden_truth.dxf")
                    else:
                        gt_name = f"{_sanitize_archive_segment(g_spu)}_golden_truth.dxf"
                    gt_arc = f"{prefix}/golden_truth_dxf/{gt_name}"
                    _write_file_to_zip(zf, gt_path, gt_arc)
                    golden_truth_dxf_count += 1
                    golden_entry = {
                        "filename": gt_name,
                        "original_name": gt_path.name,
                        "source": gt_source,
                        "archive_path": gt_arc,
                        "size_bytes": gt_path.stat().st_size,
                        "sha256": _sha256_file(gt_path),
                    }

                # 2c. Input visual design artifacts
                design_items = _collect_design_artifacts(
                    ctx,
                    it,
                    gdir,
                    explicit_artifacts=explicit_design_artifacts,
                    attach_explicit_here=single_garment,
                )
                design_manifest_rows: List[Dict[str, Any]] = []
                for di in design_items:
                    di_arc = f"{prefix}/design_inputs/{di['archive_name']}"
                    _write_file_to_zip(zf, di["source_path"], di_arc)
                    design_artifact_count += 1
                    design_manifest_rows.append(
                        {
                            "filename": di["archive_name"],
                            "original_name": di["original_name"],
                            "role": di["role"],
                            "archive_path": di_arc,
                            "size_bytes": di["size_bytes"],
                            "sha256": di["sha256"],
                        }
                    )

                garment_manifests.append(
                    {
                        "spu": g_spu,
                        "category_zh": it.get("category_zh"),
                        "category_en": it.get("category_en"),
                        "verdict": it.get("verdict"),
                        "handoff_dxf": handoff_entry,
                        "golden_truth_dxf": golden_entry,
                        "design_inputs": design_manifest_rows,
                    }
                )

            # Shared explicit `--design-artifact` entries in multi-garment batch mode
            shared_design_rows: List[Dict[str, Any]] = []
            if not single_garment and explicit_design_artifacts:
                used_shared: set[str] = set()
                seen_shared_sha: set[str] = set()

                def _add_shared(src: Path) -> None:
                    nonlocal design_artifact_count
                    resolved = src.resolve()
                    if not resolved.is_file():
                        return
                    digest = _sha256_file(resolved)
                    if digest in seen_shared_sha:
                        return
                    seen_shared_sha.add(digest)
                    safe = _sanitize_archive_segment(resolved.name, fallback="artifact")
                    stem, ext = Path(safe).stem, Path(safe).suffix
                    cand = safe
                    idx = 2
                    while cand.casefold() in used_shared:
                        cand = f"{stem}_{idx}{ext}"
                        idx += 1
                    used_shared.add(cand.casefold())
                    arc = f"{pkg_root}/design_inputs/{cand}"
                    _write_file_to_zip(zf, resolved, arc)
                    design_artifact_count += 1
                    shared_design_rows.append(
                        {
                            "filename": cand,
                            "original_name": resolved.name,
                            "role": "explicit_design_artifact",
                            "archive_path": arc,
                            "size_bytes": resolved.stat().st_size,
                            "sha256": digest,
                        }
                    )

                for exp in explicit_design_artifacts:
                    if exp.is_file():
                        _add_shared(exp)
                    elif exp.is_dir():
                        for child in sorted(exp.iterdir(), key=lambda q: q.name.casefold()):
                            if child.is_file() and not child.name.startswith(".") and child.suffix.lower() in DESIGN_ARTIFACT_SUFFIXES:
                                _add_shared(child)

            manifest: Dict[str, Any] = {
                "format": "clo3d-pattern-expert-handoff-zip-v1",
                "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                "package_root": pkg_root,
                "garment_count": len(garment_manifests),
                "simulation_html": {
                    "filename": html_filename,
                    "archive_path": html_arc,
                    "profile": html_profile_used,
                    "size_bytes": html_size,
                    "sha256": html_sha256,
                },
                "counts": {
                    "garments": len(garment_manifests),
                    "handoff_dxfs": handoff_dxf_count,
                    "golden_truth_dxfs": golden_truth_dxf_count,
                    "design_inputs": design_artifact_count,
                },
                "missing_handoff_dxf": missing_handoff_dxf,
                "garments": garment_manifests,
                **({"shared_design_inputs": shared_design_rows} if shared_design_rows else {}),
            }

            manifest_bytes = json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8")
            zf.writestr(f"{pkg_root}/handoff_manifest.json", manifest_bytes, compress_type=zipfile.ZIP_DEFLATED)
            readme_bytes = _build_readme_md(manifest).encode("utf-8")
            zf.writestr(f"{pkg_root}/README.md", readme_bytes, compress_type=zipfile.ZIP_DEFLATED)

        zip_size = staged_zip.stat().st_size
        zip_sha256 = _sha256_file(staged_zip)
        os.replace(staged_zip, out_zip)

    return {
        "mode": "handoff_zip",
        "out_zip": str(out_zip),
        "size_bytes": zip_size,
        "size_mb": round(zip_size / (1024 * 1024), 2),
        "sha256": zip_sha256,
        "package_root": pkg_root,
        "garment_count": len(garment_manifests),
        "spus": [g["spu"] for g in garment_manifests],
        "simulation_html": manifest["simulation_html"],
        "handoff_dxfs": handoff_dxf_count,
        "golden_truth_dxfs": golden_truth_dxf_count,
        "golden_truth_spus": [g["spu"] for g in garment_manifests if g["golden_truth_dxf"] is not None],
        "design_inputs": design_artifact_count,
        "missing_handoff_dxf": missing_handoff_dxf,
        "html_bake_summary": html_summary,
    }
