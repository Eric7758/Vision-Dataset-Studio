"""汽车设计 CMF 漆面色卡提取与物理画质遥测（纯 Python + Pillow，零重依赖）。"""

from __future__ import annotations

import math
import threading
from collections import OrderedDict
from pathlib import Path
from typing import Any, Optional

from PIL import Image, ImageFilter, ImageOps, ImageStat

from core.pair_matcher import compare_signatures, extract_structural_signature

_TEL_CACHE_MAX = 1024
_TEL_LOCK = threading.RLock()
_TEL_CACHE: OrderedDict[tuple[str, int, int], dict[str, Any]] = OrderedDict()

# 汽车设计常用 CMF 标准色名映射表（RGB）
_AUTO_CMF_SWATCHES: list[tuple[tuple[int, int, int], str, str, str]] = [
    ((18, 20, 24), "Obsidian Black", "黑曜石黑", "deep obsidian black finish"),
    ((56, 60, 68), "Graphite Grey", "石墨深灰", "graphite dark grey finish"),
    ((118, 124, 132), "Titanium Grey", "钛金属灰", "titanium grey metallic paint"),
    ((188, 193, 200), "Liquid Silver", "液态银", "liquid silver metallic paint"),
    ((234, 236, 238), "Ceramic White", "陶瓷白", "ceramic pearl white paint"),
    ((150, 96, 74), "Terracotta Clay", "油泥棕", "terracotta automotive clay finish"),
    ((188, 174, 152), "Warm Stone", "暖石米", "warm stone-beige finish"),
    ((166, 152, 128), "Sand Matte", "暖沙哑光", "warm sand matte satin finish"),
    ((32, 62, 118), "Deep Cobalt", "深钴蓝", "deep cobalt blue metallic paint"),
    ((74, 108, 146), "Slate Blue", "冰川灰蓝", "muted slate blue metallic paint"),
    ((148, 36, 36), "Carmine Red", "绯红金属漆", "deep carmine red metallic paint"),
    ((42, 78, 64), "Racing Green", "英伦墨绿", "dark British racing green paint"),
    ((184, 148, 92), "Champagne Bronze", "香槟古铜", "warm champagne bronze trim"),
]


def _closest_cmf_name(rgb: tuple[int, int, int]) -> tuple[str, str, str]:
    r, g, b = rgb
    best = _AUTO_CMF_SWATCHES[0]
    best_d = float("inf")
    for ref, en, zh, prompt_en in _AUTO_CMF_SWATCHES:
        dr = r - ref[0]
        dg = g - ref[1]
        db = b - ref[2]
        # Perceptually weighted RGB distance
        d = 2.0 * dr * dr + 4.0 * dg * dg + 3.0 * db * db
        if d < best_d:
            best_d = d
            best = (ref, en, zh, prompt_en)
    return best[1], best[2], best[3]


def extract_cmf_palette(path: Path, count: int = 5) -> list[dict[str, Any]]:
    """提取车身主体区域的 CMF 代表色卡与汽车漆面色名（优先保留漆面主体色）。"""
    try:
        with Image.open(path) as img:
            rgb = ImageOps.exif_transpose(img).convert("RGB")
            w, h = rgb.size
            x0, x1 = int(w * 0.18), int(w * 0.82)
            y0, y1 = int(h * 0.30), int(h * 0.80)
            if x1 - x0 >= 16 and y1 - y0 >= 16:
                rgb = rgb.crop((x0, y0, x1, y1))
            rgb = rgb.resize((96, 64), Image.Resampling.BILINEAR)
            quant = rgb.quantize(colors=12, method=Image.Quantize.MEDIANCUT)
            pal = quant.getpalette() or []
            color_counts = quant.getcolors(maxcolors=256) or []
    except Exception:
        return []

    total = sum(cnt for cnt, _ in color_counts) or 1
    candidates: list[dict[str, Any]] = []
    for cnt, idx in color_counts:
        base = idx * 3
        if base + 2 >= len(pal):
            continue
        r, g, b = int(pal[base]), int(pal[base + 1]), int(pal[base + 2])
        share = cnt / total
        sat = max(r, g, b) - min(r, g, b)
        # Mildly prioritize chromatic vehicle paint over flat dark/light cyclorama backdrops
        salience = share * (1.0 + (sat / 110.0) * 1.8)
        candidates.append({"rgb": [r, g, b], "share": share, "salience": salience})

    candidates.sort(key=lambda c: -c["salience"])

    merged: list[dict[str, Any]] = []
    for cand in candidates:
        r, g, b = cand["rgb"]
        name_en, name_zh, prompt_en = _closest_cmf_name((r, g, b))
        too_close = False
        for prev in merged:
            pr, pg, pb = prev["rgb"]
            if prev["name_en"] == name_en or math.sqrt((r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2) < 26.0:
                prev["share"] = round(prev["share"] + cand["share"], 3)
                too_close = True
                break
        if too_close:
            continue
        merged.append({
            "hex": f"#{r:02X}{g:02X}{b:02X}",
            "rgb": [r, g, b],
            "share": round(cand["share"], 3),
            "name_en": name_en,
            "name_zh": name_zh,
            "prompt_en": prompt_en,
        })
        if len(merged) >= count:
            break

    s = sum(m["share"] for m in merged) or 1.0
    for m in merged:
        m["pct"] = max(1, round((m["share"] / s) * 100))
    merged.sort(key=lambda m: -m["pct"])
    return merged


def analyze_image_quality(path: Path) -> dict[str, Any]:
    """分析单图物理画质：锐度、对比度、曝光分布与裁切预警。"""
    try:
        with Image.open(path) as img:
            gray = ImageOps.exif_transpose(img).convert("L")
            gray.thumbnail((320, 200), Image.Resampling.BILINEAR)
            hist = gray.histogram()
            stat = ImageStat.Stat(gray)
            edges = gray.filter(ImageFilter.FIND_EDGES)
            edge_stat = ImageStat.Stat(edges)
    except Exception:
        return {
            "sharpness": 0,
            "contrast": 0,
            "mean_luma": 0,
            "shadow_clip_pct": 0.0,
            "highlight_clip_pct": 0.0,
            "exposure_label": "unknown",
        }

    total_px = sum(hist) or 1
    shadow_clip = sum(hist[:6]) / total_px * 100.0
    highlight_clip = sum(hist[250:]) / total_px * 100.0
    mean_luma = float(stat.mean[0])
    std_luma = float(stat.stddev[0])

    edge_mean = float(edge_stat.mean[0])
    edge_std = float(edge_stat.stddev[0])
    # Calibrated against automotive studio renders (20..65 typical edge response)
    sharpness = int(max(0, min(100, round((edge_mean * 1.4 + edge_std * 0.9) * 1.15))))
    contrast = int(max(0, min(100, round((std_luma / 68.0) * 100.0))))

    if highlight_clip > 18.0:
        label = "highlight_clip"
    elif shadow_clip > 45.0:
        label = "low_key"
    elif mean_luma < 42.0:
        label = "dark"
    elif mean_luma > 218.0:
        label = "bright"
    else:
        label = "balanced"

    return {
        "sharpness": sharpness,
        "contrast": contrast,
        "mean_luma": round(mean_luma, 1),
        "shadow_clip_pct": round(shadow_clip, 1),
        "highlight_clip_pct": round(highlight_clip, 1),
        "exposure_label": label,
    }


def _cached_image_metrics(path: Path) -> dict[str, Any]:
    try:
        st = path.stat()
    except OSError:
        return {"palette": [], "quality": analyze_image_quality(path)}
    key = (str(path), int(st.st_mtime_ns), int(st.st_size))
    with _TEL_LOCK:
        if key in _TEL_CACHE:
            _TEL_CACHE.move_to_end(key)
            return _TEL_CACHE[key]
    data = {
        "palette": extract_cmf_palette(path, count=5),
        "quality": analyze_image_quality(path),
    }
    with _TEL_LOCK:
        _TEL_CACHE[key] = data
        _TEL_CACHE.move_to_end(key)
        while len(_TEL_CACHE) > _TEL_CACHE_MAX:
            _TEL_CACHE.popitem(last=False)
    return data


def build_item_telemetry(workspace, name: str) -> dict[str, Any]:
    """聚合单条目的 CMF 色卡、画质遥测、跨模态配对对齐度与就绪度评分。"""
    with workspace._lock:
        if name not in workspace.file_names:
            raise KeyError(name)
        r_path: Optional[Path] = workspace.files.get("result", {}).get(name)
        c_path: Optional[Path] = workspace.files.get("control1", {}).get(name)
        has_txt = workspace._has_caption(name)
        ann = workspace._get_annotation(name)
        control_count = int(workspace.control_count or 0)

    primary = r_path if (r_path and r_path.exists()) else c_path
    metrics = _cached_image_metrics(primary) if (primary and primary.exists()) else {"palette": [], "quality": {}}

    alignment: Optional[dict[str, Any]] = None
    if r_path and r_path.exists() and c_path and c_path.exists():
        sig_c = extract_structural_signature(c_path)
        sig_r = extract_structural_signature(r_path)
        if sig_c and sig_r:
            alignment = compare_signatures(sig_c, sig_r, name, name)

    # Item readiness score (0..100)
    score = 0
    if ann.get("status") == "approved":
        score += 30
    elif ann.get("status") == "pending":
        score += 12
    if has_txt:
        score += 25
    auto = ann.get("automotive", {})
    filled_single = sum(1 for f in ("domain", "stage", "viewpoint", "body_type", "lighting") if auto.get(f))
    score += int(round((filled_single / 5.0) * 20))
    sharp = metrics["quality"].get("sharpness", 0)
    if sharp >= 35:
        score += 10
    elif sharp >= 18:
        score += 5
    if control_count == 0 or (alignment and alignment["score"] >= 55.0):
        score += 15
    elif alignment:
        score += 5

    return {
        "name": name,
        "palette": metrics["palette"],
        "quality": metrics["quality"],
        "alignment": alignment,
        "readiness_score": max(0, min(100, score)),
    }
