"""跨模态视觉结构智能配对与错配巡检引擎（纯 Python + Pillow，零重依赖）。

针对汽车设计领域「线稿 / 草图 ↔ 影棚效果图」跨模态亮度反相、水平镜像与文件名混乱痛点：
- 极性无关无符号 HOG 方向直方图（theta % pi，确保白底黑线与黑棚亮车特征一致）
- 32×20 Sobel 边缘幅值图平移搜索 NCC（max_shift=3，同时输出配对位移量）
- 原图与水平镜像双分支特征（零额外 I/O 自动识别左右翻转草图）
- 画幅比例与分词相似度融合
- 标准匈牙利算法（Kuhn-Munkres）全局最优 1 对 1 二分匹配
"""

from __future__ import annotations

import math
import re
import threading
from collections import OrderedDict
from pathlib import Path
from typing import Any, Optional

from PIL import Image, ImageFilter, ImageOps

_SIG_CACHE_MAX = 2048
_SIG_LOCK = threading.RLock()
_SIG_CACHE: OrderedDict[tuple[str, int, int], Optional[dict[str, Any]]] = OrderedDict()

_SIG_W, _SIG_H = 48, 32
_EDGE_W, _EDGE_H = 32, 20
_GRID_X, _GRID_Y = 6, 4
_ORIENT_BINS = 8


def _l2_normalize(vec: list[float], *, zero_mean: bool = False) -> list[float]:
    if not vec:
        return []
    if zero_mean:
        mean = sum(vec) / len(vec)
        vec = [v - mean for v in vec]
    norm = math.sqrt(sum(v * v for v in vec))
    if norm <= 1e-8:
        return [0.0] * len(vec)
    inv = 1.0 / norm
    return [v * inv for v in vec]


def _compute_features(gray: Image.Image) -> tuple[list[float], list[float]]:
    """从灰度图计算归一化 Sobel 边缘幅值图（32×20）与无符号 HOG（6×4×8）。"""
    px = list(gray.get_flattened_data()) if hasattr(gray, "get_flattened_data") else list(gray.getdata())
    edge_map = [0.0] * (_EDGE_W * _EDGE_H)
    edge_cnt = [0] * (_EDGE_W * _EDGE_H)
    hog = [0.0] * (_GRID_X * _GRID_Y * _ORIENT_BINS)

    cell_w = _SIG_W / _GRID_X
    cell_h = _SIG_H / _GRID_Y
    step_x = _SIG_W / _EDGE_W
    step_y = _SIG_H / _EDGE_H
    inv_pi = 1.0 / math.pi

    for y in range(1, _SIG_H - 1):
        row_prev = (y - 1) * _SIG_W
        row_curr = y * _SIG_W
        row_next = (y + 1) * _SIG_W
        ey = min(_EDGE_H - 1, int(y / step_y))
        gy_cell = min(_GRID_Y - 1, int(y / cell_h))
        for x in range(1, _SIG_W - 1):
            gx = (
                (px[row_prev + x + 1] + 2 * px[row_curr + x + 1] + px[row_next + x + 1])
                - (px[row_prev + x - 1] + 2 * px[row_curr + x - 1] + px[row_next + x - 1])
            )
            gy = (
                (px[row_next + x - 1] + 2 * px[row_next + x] + px[row_next + x + 1])
                - (px[row_prev + x - 1] + 2 * px[row_prev + x] + px[row_prev + x + 1])
            )
            mag = math.hypot(gx, gy)
            ex = min(_EDGE_W - 1, int(x / step_x))
            e_idx = ey * _EDGE_W + ex
            edge_map[e_idx] += mag
            edge_cnt[e_idx] += 1

            if mag > 8.0:
                # Unsigned orientation (theta % pi) => polarity invariant for sketch vs render
                angle = math.atan2(gy, gx)
                if angle < 0.0:
                    angle += math.pi
                bin_f = angle * inv_pi * _ORIENT_BINS
                b0 = int(bin_f) % _ORIENT_BINS
                b1 = (b0 + 1) % _ORIENT_BINS
                frac = bin_f - int(bin_f)
                gx_cell = min(_GRID_X - 1, int(x / cell_w))
                base = (gy_cell * _GRID_X + gx_cell) * _ORIENT_BINS
                hog[base + b0] += mag * (1.0 - frac)
                hog[base + b1] += mag * frac

    for i in range(len(edge_map)):
        if edge_cnt[i] > 0:
            edge_map[i] /= edge_cnt[i]

    edge_map_c = [math.sqrt(max(0.0, v)) for v in edge_map]
    hog_c = [math.sqrt(max(0.0, v)) for v in hog]
    return _l2_normalize(edge_map_c, zero_mean=True), _l2_normalize(hog_c, zero_mean=False)


def extract_structural_signature(path: Path) -> Optional[dict[str, Any]]:
    """提取图像的极性无关结构签名（含水平镜像特征，带线程安全 LRU 缓存）。"""
    try:
        st = path.stat()
    except OSError:
        return None
    cache_key = (str(path), int(st.st_mtime_ns), int(st.st_size))
    with _SIG_LOCK:
        if cache_key in _SIG_CACHE:
            _SIG_CACHE.move_to_end(cache_key)
            return _SIG_CACHE[cache_key]

    try:
        with Image.open(path) as img:
            transposed = ImageOps.exif_transpose(img)
            orig_w, orig_h = transposed.size
            if orig_w <= 0 or orig_h <= 0:
                return None
            gray = transposed.convert("L").resize((_SIG_W, _SIG_H), Image.Resampling.BILINEAR)
            gray = gray.filter(ImageFilter.GaussianBlur(radius=0.6))
            edge_norm, hog_norm = _compute_features(gray)
            edge_mir, hog_mir = _compute_features(ImageOps.mirror(gray))

        sig: Optional[dict[str, Any]] = {
            "width": orig_w,
            "height": orig_h,
            "aspect": orig_w / orig_h,
            "edge_map": edge_norm,
            "hog_grid": hog_norm,
            "edge_map_mirror": edge_mir,
            "hog_grid_mirror": hog_mir,
        }
    except Exception:
        sig = None

    with _SIG_LOCK:
        _SIG_CACHE[cache_key] = sig
        _SIG_CACHE.move_to_end(cache_key)
        while len(_SIG_CACHE) > _SIG_CACHE_MAX:
            _SIG_CACHE.popitem(last=False)
    return sig


def _cosine(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b))


def _edge_shift_ncc(ea: list[float], eb: list[float], max_shift: int = 3) -> tuple[float, int, int]:
    """在 32×20 边缘图上搜索小范围平移，返回峰值 NCC 与 (dx, dy)。"""
    best = -1.0
    best_dx, best_dy = 0, 0
    for dy in range(-max_shift, max_shift + 1):
        y0 = max(0, dy)
        y1 = min(_EDGE_H, _EDGE_H + dy)
        for dx in range(-max_shift, max_shift + 1):
            x0 = max(0, dx)
            x1 = min(_EDGE_W, _EDGE_W + dx)
            dot = 0.0
            na = 0.0
            nb = 0.0
            for y in range(y0, y1):
                ra = y * _EDGE_W
                rb = (y - dy) * _EDGE_W
                for x in range(x0, x1):
                    va = ea[ra + x]
                    vb = eb[rb + (x - dx)]
                    dot += va * vb
                    na += va * va
                    nb += vb * vb
            denom = math.sqrt(na * nb)
            if denom > 1e-8:
                score = dot / denom
                if score > best:
                    best = score
                    best_dx, best_dy = dx, dy
    return max(0.0, best), best_dx, best_dy


def _name_similarity(name_a: str, name_b: str) -> float:
    stem_a = Path(str(name_a or "").replace("\\", "/")).stem.lower()
    stem_b = Path(str(name_b or "").replace("\\", "/")).stem.lower()
    if not stem_a or not stem_b:
        return 0.0
    if stem_a == stem_b:
        return 1.0
    ignore = {"control", "control1", "control2", "control3", "ctrl", "ctrl1", "result", "output", "final", "raw", "sketch", "render", "edited", "mirror", "flip"}
    toks_a = {t for t in re.split(r"[^0-9a-z\u4e00-\u9fff]+", stem_a) if t and t not in ignore}
    toks_b = {t for t in re.split(r"[^0-9a-z\u4e00-\u9fff]+", stem_b) if t and t not in ignore}
    if not toks_a or not toks_b:
        return 0.0
    inter = len(toks_a & toks_b)
    union = len(toks_a | toks_b)
    jaccard = inter / union if union else 0.0
    nums_a = re.findall(r"\d+", stem_a)
    nums_b = re.findall(r"\d+", stem_b)
    num_bonus = 0.25 if (nums_a and nums_b and int(nums_a[-1]) == int(nums_b[-1])) else 0.0
    return min(1.0, jaccard + num_bonus)


def _score_pair_branch(
    hog_a: list[float],
    edge_a: list[float],
    sig_b: dict[str, Any],
    aspect_sim: float,
    name_sim: float,
) -> dict[str, Any]:
    hog_sim = max(0.0, min(1.0, _cosine(hog_a, sig_b["hog_grid"])))
    edge_ncc, dx, dy = _edge_shift_ncc(edge_a, sig_b["edge_map"], max_shift=3)
    if name_sim > 0.0:
        score_01 = 0.44 * hog_sim + 0.34 * edge_ncc + 0.12 * aspect_sim + 0.10 * name_sim
    else:
        score_01 = 0.50 * hog_sim + 0.36 * edge_ncc + 0.14 * aspect_sim
    score = round(max(0.0, min(1.0, score_01)) * 100.0, 1)
    dx_pct = round((dx / _EDGE_W) * 100.0, 1)
    dy_pct = round((dy / _EDGE_H) * 100.0, 1)
    shift_norm = round(math.hypot(dx_pct, dy_pct), 1)
    return {
        "score": score,
        "hog": round(hog_sim * 100.0, 1),
        "edge": round(edge_ncc * 100.0, 1),
        "aspect": round(aspect_sim * 100.0, 1),
        "name": round(name_sim * 100.0, 1),
        "shift": [dx_pct, dy_pct],
        "shift_pct": shift_norm,
    }


def compare_signatures(
    sig_a: dict[str, Any],
    sig_b: dict[str, Any],
    name_a: str = "",
    name_b: str = "",
) -> dict[str, Any]:
    """计算两张图跨模态结构对齐相似度（自动评估正常与水平镜像双分支）与偏移量。"""
    ar_a, ar_b = sig_a["aspect"], sig_b["aspect"]
    aspect_sim = min(ar_a / ar_b, ar_b / ar_a) if (ar_a > 0 and ar_b > 0) else 0.0
    name_sim = _name_similarity(name_a, name_b)

    normal = _score_pair_branch(sig_a["hog_grid"], sig_a["edge_map"], sig_b, aspect_sim, name_sim)
    normal_score = normal["score"]

    if "hog_grid_mirror" in sig_a and "edge_map_mirror" in sig_a:
        mirrored = _score_pair_branch(sig_a["hog_grid_mirror"], sig_a["edge_map_mirror"], sig_b, aspect_sim, name_sim)
        if mirrored["score"] > normal_score + 6.0 and mirrored["score"] >= 52.0:
            mirrored["flipped"] = True
            mirrored["normal_score"] = normal_score
            return mirrored

    normal["flipped"] = False
    normal["normal_score"] = normal_score
    return normal


def hungarian_max_weight(matrix: list[list[float]]) -> list[tuple[int, int, float]]:
    """纯 Python Kuhn-Munkres（匈牙利算法）最大权二分匹配，支持任意矩形矩阵。"""
    n_rows = len(matrix)
    if n_rows == 0:
        return []
    n_cols = len(matrix[0])
    if n_cols == 0:
        return []

    transposed = False
    if n_rows > n_cols:
        transposed = True
        work = [[matrix[r][c] for r in range(n_rows)] for c in range(n_cols)]
        n, m = n_cols, n_rows
    else:
        work = [list(row) for row in matrix]
        n, m = n_rows, n_cols

    max_val = max((max(row) for row in work), default=0.0)
    u = [0.0] * (n + 1)
    v = [0.0] * (m + 1)
    p = [0] * (m + 1)
    way = [0] * (m + 1)

    for i in range(1, n + 1):
        p[0] = i
        j0 = 0
        minv = [float("inf")] * (m + 1)
        used = [False] * (m + 1)
        while True:
            used[j0] = True
            i0 = p[j0]
            delta = float("inf")
            j1 = 0
            for j in range(1, m + 1):
                if not used[j]:
                    cost = (max_val - work[i0 - 1][j - 1]) - u[i0] - v[j]
                    if cost < minv[j]:
                        minv[j] = cost
                        way[j] = j0
                    if minv[j] < delta:
                        delta = minv[j]
                        j1 = j
            for j in range(0, m + 1):
                if used[j]:
                    u[p[j]] += delta
                    v[j] -= delta
                else:
                    minv[j] -= delta
            j0 = j1
            if p[j0] == 0:
                break
        while True:
            j1 = way[j0]
            p[j0] = p[j1]
            j0 = j1
            if j0 == 0:
                break

    pairs: list[tuple[int, int, float]] = []
    for j in range(1, m + 1):
        if p[j] != 0:
            r, c = p[j] - 1, j - 1
            if transposed:
                pairs.append((c, r, matrix[c][r]))
            else:
                pairs.append((r, c, matrix[r][c]))
    pairs.sort(key=lambda item: -item[2])
    return pairs


def _tier_for_score(score: float) -> str:
    if score >= 75.0:
        return "high"
    if score >= 55.0:
        return "medium"
    return "low"


def suggest_orphan_pairs(
    workspace,
    *,
    role: str = "control1",
    min_score: float = 35.0,
) -> dict[str, Any]:
    """对工作区中的孤儿控制图与孤儿结果图执行全局最优视觉自动配对。"""
    if role not in ("control1", "control2", "control3"):
        role = "control1"

    with workspace._lock:
        names = list(workspace.file_names)
        orphan_controls_raw: list[dict[str, Any]] = []
        orphan_results_raw: list[dict[str, Any]] = []

        for name in names:
            c_path = workspace.files.get(role, {}).get(name)
            r_path = workspace.files.get("result", {}).get(name)
            if c_path and c_path.exists() and not (r_path and r_path.exists()):
                size = workspace._get_image_size(role, name)
                orphan_controls_raw.append({
                    "name": name,
                    "path": c_path,
                    "resolution": list(size) if size else None,
                })
            elif r_path and r_path.exists() and not (c_path and c_path.exists()):
                size = workspace._get_image_size("result", name)
                orphan_results_raw.append({
                    "name": name,
                    "path": r_path,
                    "resolution": list(size) if size else None,
                })

    c_sigs = [extract_structural_signature(c["path"]) for c in orphan_controls_raw]
    r_sigs = [extract_structural_signature(r["path"]) for r in orphan_results_raw]

    n_c = len(orphan_controls_raw)
    n_r = len(orphan_results_raw)
    matrix: list[list[float]] = []
    details: list[list[dict[str, Any]]] = []

    for i in range(n_c):
        row_w: list[float] = []
        row_d: list[dict[str, Any]] = []
        for j in range(n_r):
            if c_sigs[i] is None or r_sigs[j] is None:
                d = {
                    "score": 0.0,
                    "normal_score": 0.0,
                    "flipped": False,
                    "hog": 0.0,
                    "edge": 0.0,
                    "aspect": 0.0,
                    "name": 0.0,
                    "shift": [0.0, 0.0],
                    "shift_pct": 0.0,
                }
            else:
                d = compare_signatures(c_sigs[i], r_sigs[j], orphan_controls_raw[i]["name"], orphan_results_raw[j]["name"])
            row_w.append(d["score"])
            row_d.append(d)
        matrix.append(row_w)
        details.append(row_d)

    matched = hungarian_max_weight(matrix)
    suggestions: list[dict[str, Any]] = []
    for i, j, weight in matched:
        if weight < min_score:
            continue
        d = details[i][j]
        alts = []
        for jj in range(n_r):
            if jj == j:
                continue
            alts.append({
                "result_name": orphan_results_raw[jj]["name"],
                "score": details[i][jj]["score"],
                "flipped": bool(details[i][jj].get("flipped")),
                "shift": details[i][jj].get("shift", [0.0, 0.0]),
            })
        alts.sort(key=lambda a: -a["score"])
        suggestions.append({
            "role": role,
            "control_name": orphan_controls_raw[i]["name"],
            "result_name": orphan_results_raw[j]["name"],
            "score": d["score"],
            "normal_score": d.get("normal_score", d["score"]),
            "flipped": bool(d.get("flipped")),
            "tier": _tier_for_score(d["score"]),
            "breakdown": {
                "hog": d["hog"],
                "edge": d["edge"],
                "aspect": d["aspect"],
                "name": d["name"],
            },
            "shift": d["shift"],
            "shift_pct": d["shift_pct"],
            "alternatives": alts[:3],
        })

    suggestions.sort(key=lambda s: -s["score"])
    return {
        "role": role,
        "orphan_controls": [
            {"name": c["name"], "resolution": c["resolution"]}
            for c in orphan_controls_raw
        ],
        "orphan_results": [
            {"name": r["name"], "resolution": r["resolution"]}
            for r in orphan_results_raw
        ],
        "suggestions": suggestions,
        "high_confidence_count": sum(1 for s in suggestions if s["tier"] == "high"),
        "flipped_count": sum(1 for s in suggestions if s.get("flipped")),
    }


def audit_existing_pairs(workspace, *, role: str = "control1") -> dict[str, Any]:
    """巡检已配对条目的跨模态结构对齐度，按得分升序暴露疑似错配、镜像翻转与偏移。"""
    if role not in ("control1", "control2", "control3"):
        role = "control1"

    paired_raw: list[tuple[str, Path, Path, Optional[tuple[int, int]], Optional[tuple[int, int]]]] = []
    with workspace._lock:
        for name in workspace.file_names:
            c_path = workspace.files.get(role, {}).get(name)
            r_path = workspace.files.get("result", {}).get(name)
            if c_path and c_path.exists() and r_path and r_path.exists():
                paired_raw.append((
                    name,
                    c_path,
                    r_path,
                    workspace._get_image_size(role, name),
                    workspace._get_image_size("result", name),
                ))

    rows: list[dict[str, Any]] = []
    for name, c_path, r_path, c_size, r_size in paired_raw:
        sig_c = extract_structural_signature(c_path)
        sig_r = extract_structural_signature(r_path)
        if sig_c is None or sig_r is None:
            continue
        d = compare_signatures(sig_c, sig_r, name, name)
        flipped = bool(d.get("flipped"))
        suspected = d["score"] < 52.0 or flipped
        rows.append({
            "name": name,
            "role": role,
            "score": d["score"],
            "normal_score": d.get("normal_score", d["score"]),
            "flipped": flipped,
            "tier": "mismatch" if suspected else _tier_for_score(d["score"]),
            "suspected_mismatch": suspected,
            "breakdown": {
                "hog": d["hog"],
                "edge": d["edge"],
                "aspect": d["aspect"],
            },
            "shift": d["shift"],
            "shift_pct": d["shift_pct"],
            "control_resolution": list(c_size) if c_size else None,
            "result_resolution": list(r_size) if r_size else None,
            "resolution_mismatch": bool(c_size and r_size and c_size != r_size),
        })

    rows.sort(key=lambda r: (0 if r["suspected_mismatch"] else 1, r["score"], r["name"]))
    avg_score = round(sum(r["score"] for r in rows) / len(rows), 1) if rows else 0.0
    return {
        "role": role,
        "total_pairs": len(rows),
        "suspected_mispairs": sum(1 for r in rows if r["suspected_mismatch"]),
        "flipped_pairs": sum(1 for r in rows if r.get("flipped")),
        "avg_score": avg_score,
        "pairs": rows,
    }
