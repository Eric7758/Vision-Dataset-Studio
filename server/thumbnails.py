"""线程安全 LRU 缩略图缓存与渲染工具（保留 PNG Alpha，自动校正 EXIF 旋转）。"""

from __future__ import annotations

import io
import threading
from collections import OrderedDict
from pathlib import Path
from typing import Optional

from PIL import Image, ImageOps

THUMB_CACHE_MAX_ITEMS = 512
THUMB_CACHE_MIME = "image/png"

_CACHE_LOCK = threading.RLock()
_CACHE: OrderedDict[tuple[str, int, int, int, str], bytes] = OrderedDict()
_RENDER_SEMAPHORE = threading.BoundedSemaphore(4)


def thumbnail_cache_key(path: Path, width: int, height: int, cache_buster: str = "") -> tuple[str, int, int, int, str]:
    stat = path.stat()
    return (str(path), int(stat.st_mtime_ns), int(width), int(height), str(cache_buster or ""))


def get_cached_thumbnail(key: tuple[str, int, int, int, str]) -> Optional[bytes]:
    with _CACHE_LOCK:
        data = _CACHE.get(key)
        if data is None:
            return None
        _CACHE.move_to_end(key)
        return data


def store_cached_thumbnail(key: tuple[str, int, int, int, str], data: bytes) -> None:
    with _CACHE_LOCK:
        _CACHE[key] = data
        _CACHE.move_to_end(key)
        while len(_CACHE) > THUMB_CACHE_MAX_ITEMS:
            _CACHE.popitem(last=False)


def render_thumbnail_bytes(path: Path, width: int, height: int) -> bytes:
    """渲染缩略图字节，保留 PNG Alpha 透明通道并自动校正 EXIF 方向。"""
    w, h = max(int(width or 320), 32), max(int(height or 220), 32)
    with Image.open(path) as image:
        transposed = ImageOps.exif_transpose(image)
        if transposed.mode not in {"RGB", "RGBA"}:
            has_alpha = "A" in transposed.getbands() or "transparency" in transposed.info
            transposed = transposed.convert("RGBA" if has_alpha else "RGB")
        transposed.thumbnail((w, h))
        buf = io.BytesIO()
        if transposed.mode == "RGBA":
            transposed.save(buf, format="PNG", optimize=True)
        else:
            transposed.save(buf, format="JPEG", quality=82, optimize=True)
        return buf.getvalue()


def get_or_render_thumbnail(path: Path, width: int, height: int, cache_buster: str = "") -> tuple[bytes, str]:
    w, h = max(int(width or 320), 32), max(int(height or 220), 32)
    key = thumbnail_cache_key(path, w, h, cache_buster)
    cached = get_cached_thumbnail(key)
    if cached is not None:
        mime = THUMB_CACHE_MIME if cached.startswith(b"\x89PNG\r\n\x1a\n") else "image/jpeg"
        return cached, mime

    with _RENDER_SEMAPHORE:
        cached = get_cached_thumbnail(key)
        if cached is not None:
            mime = THUMB_CACHE_MIME if cached.startswith(b"\x89PNG\r\n\x1a\n") else "image/jpeg"
            return cached, mime
        data = render_thumbnail_bytes(path, w, h)
    store_cached_thumbnail(key, data)
    mime = THUMB_CACHE_MIME if data.startswith(b"\x89PNG\r\n\x1a\n") else "image/jpeg"
    return data, mime
