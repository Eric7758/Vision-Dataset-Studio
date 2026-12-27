from __future__ import annotations

import json
import math
import re
import shutil
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Optional

from PIL import Image, ImageOps

from core.dataset_paths import DATASETS_DIR, EXPORTS_DIR, resolve_user_path
from core.dataset_workspace import CONTROL_ROLES

APP_STATE_DIR = DATASETS_DIR

__all__ = [
    "ExportCancelled",
    "export_dataset",
    "clean_name",
    "unique_name",
    "clean_relative_export_name",
    "unique_export_name",
    "target_size_for",
    "resample_lanczos",
    "resize_center_crop",
    "write_processed_image",
    "copy_original_image",
    "active_control_roles",
    "role_folder_name",
    "role_folder",
    "image_target_path",
    "resolve_output_parent",
    "build_export_root",
]


class ExportCancelled(RuntimeError):
    pass


def clean_name(value: str, fallback: str = "untitled") -> str:
    name = re.sub(r"[\\/:*?\"<>|]+", "_", value or fallback).strip()
    name = re.sub(r"\s+", " ", name).strip(" .")
    return name or fallback


def unique_name(name: str, used: set[str]) -> str:
    base = clean_name(Path(name).stem)
    if base not in used:
        used.add(base)
        return base
    index = 2
    while True:
        candidate = f"{base}_{index}"
        if candidate not in used:
            used.add(candidate)
            return candidate
        index += 1


def clean_relative_export_name(value: str, fallback: str = "untitled") -> str:
    raw = str(value or "").strip().replace("\\", "/")
    parts = [clean_name(part, fallback if index == 0 else "folder") for index, part in enumerate(raw.split("/")) if part.strip()]
    if not parts:
        parts = [clean_name(fallback)]
    return "/".join(parts)


def unique_export_name(name: str, used: set[str], *, preserve_subfolders: bool) -> str:
    if not preserve_subfolders:
        return unique_name(name, used)

    clean_name = clean_relative_export_name(name)
    path = Path(clean_name)
    parent = path.parent.as_posix()
    base = path.name
    candidate = base if parent in {"", "."} else f"{parent}/{base}"
    if candidate not in used:
        used.add(candidate)
        return candidate

    index = 2
    while True:
        next_base = f"{base}_{index}"
        candidate = next_base if parent in {"", "."} else f"{parent}/{next_base}"
        if candidate not in used:
            used.add(candidate)
            return candidate
        index += 1


def target_size_for(source_size: tuple[int, int], target_pixels: int, multiple: int) -> tuple[int, int]:
    width, height = source_size
    if width <= 0 or height <= 0:
        raise ValueError("Invalid image size.")
    multiple = max(1, int(multiple or 1))
    target_pixels = max(1, int(target_pixels or 1_000_000))
    aspect = width / height
    raw_width = math.sqrt(target_pixels * aspect)
    raw_height = raw_width / aspect
    target_width = max(multiple, int(round(raw_width / multiple)) * multiple)
    target_height = max(multiple, int(round(raw_height / multiple)) * multiple)
    while target_width * target_height > target_pixels and (target_width > multiple or target_height > multiple):
        if target_width / target_height > aspect and target_width > multiple:
            target_width -= multiple
        elif target_height > multiple:
            target_height -= multiple
        else:
            target_width -= multiple
    return target_width, target_height


def resample_lanczos() -> int:
    try:
        return Image.Resampling.LANCZOS
    except AttributeError:
        return Image.LANCZOS


def resize_center_crop(
    image: Image.Image,
    target_size: tuple[int, int],
    focal_crop: Optional[dict] = None,
) -> Image.Image:
    image = ImageOps.exif_transpose(image)
    if image.mode not in {"RGB", "RGBA"}:
        image = image.convert("RGB")
    if isinstance(focal_crop, dict) and focal_crop:
        iw, ih = image.size
        cx = max(0, min(iw - 1, int(round(float(focal_crop.get("x", 0.0)) * iw))))
        cy = max(0, min(ih - 1, int(round(float(focal_crop.get("y", 0.0)) * ih))))
        cw = max(1, min(iw - cx, int(round(float(focal_crop.get("w", 1.0)) * iw))))
        ch = max(1, min(ih - cy, int(round(float(focal_crop.get("h", 1.0)) * ih))))
        image = image.crop((cx, cy, cx + cw, cy + ch))
    target_width, target_height = target_size
    width, height = image.size
    scale = max(target_width / width, target_height / height)
    resized_size = (max(target_width, math.ceil(width * scale)), max(target_height, math.ceil(height * scale)))
    resized = image.resize(resized_size, resample_lanczos())
    left = max(0, (resized.width - target_width) // 2)
    top = max(0, (resized.height - target_height) // 2)
    return resized.crop((left, top, left + target_width, top + target_height))


def write_processed_image(
    source: Path,
    target: Path,
    target_size: tuple[int, int],
    focal_crop: Optional[dict] = None,
):
    target.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(source) as image:
        processed = resize_center_crop(image, target_size, focal_crop=focal_crop)
        if processed.mode == "RGBA":
            processed.save(target, format="PNG", optimize=True)
        else:
            processed.convert("RGB").save(target, format="PNG", optimize=True)


def copy_original_image(source: Path, target: Path):
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, target)


def active_control_roles(control_count: int) -> tuple[str, ...]:
    count = max(1, min(3, int(control_count or 1)))
    return CONTROL_ROLES[:count]


def role_folder_name(export_prefix: str, role: str) -> str:
    return f"{export_prefix}_{role}"


def role_folder(root: Path, export_prefix: str, role: str) -> Path:
    return root / role_folder_name(export_prefix, role)


def image_target_path(
    root: Path,
    export_prefix: str,
    export_name: str,
    source: Path,
    *,
    process_images: bool,
    role: str,
) -> Path:
    ext = ".png" if process_images else source.suffix.lower() or ".png"
    folder = role_folder(root, export_prefix, role)
    parts = [part for part in str(export_name or "").replace("\\", "/").split("/") if part]
    if not parts:
        parts = ["untitled"]
    return folder.joinpath(*parts).with_suffix(ext)


def resolve_output_parent(value: str) -> Path:
    if (value or "").strip():
        return resolve_user_path(value)
    return EXPORTS_DIR


def build_export_root(output_parent: Path, export_name: str) -> Path:
    root = output_parent / export_name
    if not root.exists():
        return root
    index = 2
    while True:
        candidate = output_parent / f"{export_name}_{index}"
        if not candidate.exists():
            return candidate
        index += 1


def _inject_trigger(caption: str, trigger_word: str) -> str:
    trigger = str(trigger_word or "").strip()
    text = str(caption or "").strip()
    if not trigger:
        return text
    if not text:
        return trigger
    if text.lower().startswith(trigger.lower()):
        return text
    return f"{trigger}, {text}"


def export_dataset(
    *,
    items: list[dict],
    output_format: str = "zip",
    output_dir: str = "",
    project_name: str = "",
    target_megapixels: float = 4.0,
    multiple: int = 16,
    process_images: bool = True,
    include_controls: bool = True,
    control_count: int = 1,
    preserve_subfolders: bool = False,
    export_style: str = "paired",
    trigger_word: str = "",
    status_filter: str = "all",
    progress_callback=None,
    should_stop=None,
    include_bytes: bool = True,
) -> dict:
    output_format = "folder" if output_format == "folder" else "zip"
    export_style = str(export_style or "paired").strip().lower()
    if export_style not in {"paired", "jsonl", "manifest_only"}:
        export_style = "paired"
    status_filter = str(status_filter or "all").strip().lower()
    if status_filter not in {"all", "approved", "approved_and_pending"}:
        status_filter = "all"

    target_megapixels = max(1.0, min(4.0, float(target_megapixels or 4.0)))
    target_pixels = int(target_megapixels * 1_000_000)
    multiple = max(1, int(multiple or 16))
    if multiple not in {16, 32, 64}:
        raise ValueError("Size multiple must be 16, 32, or 64.")

    timestamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    clean_project_name = clean_name(project_name, "dataset")
    export_prefix = f"{timestamp}_{clean_project_name}"
    export_name = export_prefix
    output_parent = resolve_output_parent(output_dir)
    output_parent.mkdir(parents=True, exist_ok=True)
    export_root = build_export_root(output_parent, export_name)
    export_root.mkdir(parents=True, exist_ok=True)

    control_roles = active_control_roles(control_count) if (include_controls and export_style != "manifest_only") else ()
    if export_style == "paired":
        for role in (*control_roles, "result"):
            role_folder(export_root, export_prefix, role).mkdir(parents=True, exist_ok=True)
    elif export_style == "jsonl":
        (export_root / "images").mkdir(parents=True, exist_ok=True)
        if control_roles:
            (export_root / "controls").mkdir(parents=True, exist_ok=True)

    used_names: set[str] = set()
    exported = 0
    skipped: list[dict] = []
    manifest_items: list[dict] = []
    jsonl_lines: list[str] = []
    done_steps = 0
    total_steps = 1

    def _status_allowed(item: dict) -> bool:
        if status_filter == "all":
            return True
        st = str(item.get("status") or "pending").lower()
        if status_filter == "approved":
            return st == "approved"
        return st in {"approved", "pending"}

    planned_items: list[tuple[dict, Optional[Path], tuple[tuple[str, Path], ...]]] = []
    for item in items:
        if not _status_allowed(item):
            continue
        paths = item.get("paths", {})
        source_value = paths.get("result", "")
        source = Path(source_value) if source_value else None
        if export_style != "manifest_only" and (not source or not source.exists()):
            continue
        role_sources: list[tuple[str, Path]] = []
        if include_controls and export_style != "manifest_only":
            for role in control_roles:
                value = paths.get(role, "")
                role_source = Path(value) if value else None
                if role_source and role_source.exists():
                    role_sources.append((role, role_source))
        planned_items.append((item, source, tuple(role_sources)))
        total_steps += 1 if export_style == "manifest_only" else (2 + len(role_sources))
    if output_format == "zip":
        total_steps *= 2

    def stopped() -> bool:
        return bool(should_stop and should_stop())

    def report(current: str = "", message: str = ""):
        if progress_callback:
            progress_callback({
                "total": total_steps,
                "done": done_steps,
                "processed": exported,
                "skipped": len(skipped),
                "current": current,
                "message": message,
            })

    def step(current: str = "", message: str = ""):
        nonlocal done_steps
        if stopped():
            raise ExportCancelled("Export cancelled.")
        done_steps += 1
        report(current, message)

    report(message="Export started.")

    try:
        planned_ids = {id(p[0]) for p in planned_items}
        for item in items:
            if stopped():
                raise ExportCancelled("Export cancelled.")
            if id(item) not in planned_ids:
                reason = "filtered by status" if not _status_allowed(item) else "no result image"
                skipped.append({"name": item.get("name", ""), "reason": reason})

        for item, source, role_sources in planned_items:
            if stopped():
                raise ExportCancelled("Export cancelled.")

            raw_stem = str(item.get("name") or (source.stem if source else "untitled"))
            export_name_for_item = unique_export_name(
                raw_stem,
                used_names,
                preserve_subfolders=preserve_subfolders,
            )
            caption_text = _inject_trigger(str(item.get("text") or ""), trigger_word)
            item_status = str(item.get("status") or "pending")
            item_rating = int(item.get("rating") or 0)
            item_auto = item.get("automotive") if isinstance(item.get("automotive"), dict) else {}
            item_crop = item.get("focal_crop") if isinstance(item.get("focal_crop"), dict) else None
            effective_process = bool(process_images or item_crop)

            target_size: Optional[tuple[int, int]] = None
            exported_roles: dict[str, str] = {}
            caption_rel = ""

            if export_style == "manifest_only":
                exported += 1
                entry = {
                    "name": item.get("name", ""),
                    "export_name": export_name_for_item,
                    "status": item_status,
                    "rating": item_rating,
                    "focal_crop": item_crop,
                    "automotive": item_auto,
                    "text": caption_text,
                    "resolution": item.get("resolution"),
                }
                manifest_items.append(entry)
                jsonl_lines.append(json.dumps(entry, ensure_ascii=False))
                step(export_name_for_item, f"Indexed manifest item: {export_name_for_item}")
                continue

            assert source is not None
            if effective_process:
                with Image.open(source) as image:
                    if process_images:
                        target_size = target_size_for(image.size, target_pixels, multiple)
                    elif item_crop:
                        iw, ih = image.size
                        target_size = (
                            max(1, int(round(float(item_crop.get("w", 1.0)) * iw))),
                            max(1, int(round(float(item_crop.get("h", 1.0)) * ih))),
                        )

            if export_style == "jsonl":
                ext = ".png" if effective_process else (source.suffix.lower() or ".png")
                parts = [p for p in export_name_for_item.replace("\\", "/").split("/") if p] or ["untitled"]
                image_target = (export_root / "images").joinpath(*parts).with_suffix(ext)
                if effective_process and target_size:
                    write_processed_image(source, image_target, target_size, focal_crop=item_crop)
                else:
                    copy_original_image(source, image_target)
                rel_img = str(image_target.relative_to(export_root)).replace("\\", "/")
                exported_roles["result"] = rel_img
                step(str(image_target), f"Exported image: {export_name_for_item}")

                controls_map: dict[str, str] = {}
                for role, role_source in role_sources:
                    if stopped():
                        raise ExportCancelled("Export cancelled.")
                    r_ext = ".png" if effective_process else (role_source.suffix.lower() or ".png")
                    r_target = (export_root / "controls" / role).joinpath(*parts).with_suffix(r_ext)
                    if effective_process and target_size:
                        write_processed_image(role_source, r_target, target_size, focal_crop=item_crop)
                    else:
                        copy_original_image(role_source, r_target)
                    rel_role = str(r_target.relative_to(export_root)).replace("\\", "/")
                    exported_roles[role] = rel_role
                    controls_map[role] = rel_role
                    step(str(r_target), f"Exported {role}: {export_name_for_item}")

                jsonl_entry = {
                    "file_name": rel_img,
                    "text": caption_text,
                    "status": item_status,
                    "rating": item_rating,
                    "focal_crop": item_crop,
                    "automotive": item_auto,
                    "controls": controls_map,
                }
                jsonl_lines.append(json.dumps(jsonl_entry, ensure_ascii=False))
                step(export_name_for_item, f"Indexed JSONL caption: {export_name_for_item}")
            else:
                if effective_process and target_size:
                    image_target = image_target_path(export_root, export_prefix, export_name_for_item, source, process_images=True, role="result")
                    write_processed_image(source, image_target, target_size, focal_crop=item_crop)
                else:
                    image_target = image_target_path(export_root, export_prefix, export_name_for_item, source, process_images=False, role="result")
                    copy_original_image(source, image_target)
                step(str(image_target), f"Exported result image: {export_name_for_item}")

                text_target = role_folder(export_root, export_prefix, "result").joinpath(
                    *[part for part in export_name_for_item.split("/") if part]
                ).with_suffix(".txt")
                text_target.parent.mkdir(parents=True, exist_ok=True)
                text_target.write_text(caption_text, encoding="utf-8")
                caption_rel = str(text_target.relative_to(export_root))
                step(str(text_target), f"Exported caption: {export_name_for_item}")

                exported_roles = {"result": str(image_target.relative_to(export_root))}
                if include_controls:
                    for role, role_source in role_sources:
                        if stopped():
                            raise ExportCancelled("Export cancelled.")
                        role_target = image_target_path(
                            export_root,
                            export_prefix,
                            export_name_for_item,
                            role_source,
                            process_images=effective_process,
                            role=role,
                        )
                        if effective_process and target_size:
                            write_processed_image(role_source, role_target, target_size, focal_crop=item_crop)
                        else:
                            copy_original_image(role_source, role_target)
                        exported_roles[role] = str(role_target.relative_to(export_root))
                        step(str(role_target), f"Exported {role}: {export_name_for_item}")

            exported += 1
            manifest_items.append(
                {
                    "name": item.get("name", ""),
                    "export_name": export_name_for_item,
                    "caption_source": item.get("caption_source", ""),
                    "status": item_status,
                    "rating": item_rating,
                    "focal_crop": item_crop,
                    "automotive": item_auto,
                    "files": exported_roles,
                    "caption": caption_rel,
                    "target_size": list(target_size) if target_size else None,
                }
            )

        if export_style == "jsonl":
            (export_root / "metadata.jsonl").write_text("\n".join(jsonl_lines) + ("\n" if jsonl_lines else ""), encoding="utf-8")
        elif export_style == "manifest_only":
            (export_root / "annotations.jsonl").write_text("\n".join(jsonl_lines) + ("\n" if jsonl_lines else ""), encoding="utf-8")

        manifest = {
            "created_at": datetime.now().isoformat(timespec="seconds"),
            "project_name": clean_project_name,
            "export_prefix": export_prefix,
            "exported": exported,
            "skipped": skipped,
            "options": {
                "format": output_format,
                "export_style": export_style,
                "trigger_word": trigger_word,
                "status_filter": status_filter,
                "process_images": process_images,
                "target_megapixels": target_megapixels,
                "multiple": multiple,
                "include_controls": include_controls,
                "control_count": control_count,
                "preserve_subfolders": preserve_subfolders,
            },
            "items": manifest_items,
        }
        (export_root / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
        step(str(export_root / "manifest.json"), "Exported manifest.")

        if output_format == "folder":
            return {
                "format": "folder",
                "export_style": export_style,
                "path": str(export_root),
                "exported": exported,
                "skipped": skipped,
            }

        zip_path = export_root.with_suffix(".zip")
        zip_files = [path for path in export_root.rglob("*") if path.is_file()]
        report(message="Creating ZIP archive.")
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for directory in sorted((path for path in export_root.rglob("*") if path.is_dir()), key=lambda path: str(path)):
                archive.write(directory, directory.relative_to(export_root))
            for file in sorted(zip_files):
                if stopped():
                    raise ExportCancelled("Export cancelled.")
                archive.write(file, file.relative_to(export_root))
                step(str(file), f"Added to ZIP: {file.name}")
        return {
            "format": "zip",
            "export_style": export_style,
            "path": str(zip_path),
            "filename": zip_path.name,
            **({"bytes": zip_path.read_bytes()} if include_bytes else {}),
            "exported": exported,
            "skipped": skipped,
        }
    except ExportCancelled:
        shutil.rmtree(export_root, ignore_errors=True)
        try:
            export_root.with_suffix(".zip").unlink(missing_ok=True)
        except Exception:
            pass
        raise

# Backward-compatible aliases (阶段 1: 原私有函数名保留以兼容既有导入)
_clean_name = clean_name
_unique_name = unique_name
_clean_relative_export_name = clean_relative_export_name
_unique_export_name = unique_export_name
_target_size_for = target_size_for
_resample_lanczos = resample_lanczos
_resize_center_crop = resize_center_crop
_write_processed_image = write_processed_image
_copy_original_image = copy_original_image
_active_control_roles = active_control_roles
_role_folder_name = role_folder_name
_role_folder = role_folder
_image_target_path = image_target_path
_resolve_output_parent = resolve_output_parent
_build_export_root = build_export_root
