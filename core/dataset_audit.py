"""数据集健康审计与 64-bit dHash 感知去重聚类模块。"""

from __future__ import annotations

import threading
from collections import Counter, OrderedDict, defaultdict
from pathlib import Path
from typing import Any, Optional

from PIL import Image, ImageOps

from core.automotive_taxonomy import AUTOMOTIVE_TAXONOMY, SINGLE_FIELDS
from core.caption_text_utils import parse_caption_segments

_DHASH_CACHE_MAX = 2048
_DHASH_LOCK = threading.RLock()
_DHASH_CACHE: OrderedDict[tuple[str, int, int], Optional[int]] = OrderedDict()


def compute_dhash(path: Path) -> Optional[int]:
    """计算 64-bit difference hash (dHash)。带线程安全 LRU 缓存。"""
    try:
        stat = path.stat()
    except OSError:
        return None
    cache_key = (str(path), int(stat.st_mtime_ns), int(stat.st_size))
    with _DHASH_LOCK:
        if cache_key in _DHASH_CACHE:
            _DHASH_CACHE.move_to_end(cache_key)
            return _DHASH_CACHE[cache_key]

    try:
        with Image.open(path) as img:
            gray = ImageOps.exif_transpose(img).convert("L").resize((9, 8), Image.Resampling.BILINEAR)
            pixels = list(gray.get_flattened_data()) if hasattr(gray, "get_flattened_data") else list(gray.getdata())
        bits = 0
        for row in range(8):
            offset = row * 9
            for col in range(8):
                bits = (bits << 1) | (1 if pixels[offset + col] < pixels[offset + col + 1] else 0)
        digest: Optional[int] = bits
    except Exception:
        digest = None

    with _DHASH_LOCK:
        _DHASH_CACHE[cache_key] = digest
        _DHASH_CACHE.move_to_end(cache_key)
        while len(_DHASH_CACHE) > _DHASH_CACHE_MAX:
            _DHASH_CACHE.popitem(last=False)
    return digest


def hamming_distance(a: int, b: int) -> int:
    return (a ^ b).bit_count()


def _aspect_bucket(size: Optional[tuple[int, int]]) -> str:
    if not size or size[0] <= 0 or size[1] <= 0:
        return "unknown"
    ratio = size[0] / size[1]
    if ratio >= 1.65:
        return "16:9 / 宽幅"
    if ratio >= 1.42:
        return "3:2 / 横版"
    if ratio >= 1.22:
        return "4:3 / 标准"
    if ratio >= 0.88:
        return "1:1 / 方形"
    if ratio >= 0.65:
        return "3:4 / 竖版"
    return "9:16 / 长竖"


def _resolution_tier(size: Optional[tuple[int, int]]) -> str:
    if not size or size[0] <= 0 or size[1] <= 0:
        return "unknown"
    mp = (size[0] * size[1]) / 1_000_000.0
    if mp >= 3.5:
        return "≥4MP 超清"
    if mp >= 1.8:
        return "2–3.5MP 高清"
    if mp >= 0.8:
        return "0.8–1.8MP 标准"
    return "<0.8MP 偏小"


def _word_count(text: str) -> int:
    cleaned = str(text or "").strip()
    if not cleaned:
        return 0
    # CJK-aware approximate token/word count
    cjk_chars = sum(1 for ch in cleaned if "\u4e00" <= ch <= "\u9fff")
    ascii_words = len([tok for tok in cleaned.split() if any(c.isalnum() for c in tok)])
    if cjk_chars > ascii_words:
        return max(1, round(cjk_chars / 2) + ascii_words)
    return max(ascii_words, 1)


def find_near_duplicates(workspace, *, threshold: int = 6) -> list[dict[str, Any]]:
    """通过 dHash + 并查集检测工作区内的近似重复图像聚类。"""
    threshold = max(0, min(20, int(threshold)))
    entries: list[tuple[str, int, Optional[tuple[int, int]], dict]] = []
    with workspace._lock:
        names = list(workspace.file_names)
        for name in names:
            path = workspace.files.get("result", {}).get(name) or workspace.files.get("control1", {}).get(name)
            if not path or not path.exists():
                continue
            digest = compute_dhash(path)
            if digest is None:
                continue
            size = workspace._get_image_size("result", name) or workspace._get_image_size("control1", name)
            ann = workspace._get_annotation(name)
            entries.append((name, digest, size, ann))

    n = len(entries)
    if n < 2:
        return []

    parent = list(range(n))

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a: int, b: int) -> None:
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    pair_dist: dict[tuple[int, int], int] = {}
    for i in range(n):
        hi = entries[i][1]
        for j in range(i + 1, n):
            dist = hamming_distance(hi, entries[j][1])
            if dist <= threshold:
                union(i, j)
                pair_dist[(i, j)] = dist

    groups_idx: dict[int, list[int]] = defaultdict(list)
    for i in range(n):
        groups_idx[find(i)].append(i)

    clusters: list[dict[str, Any]] = []
    status_rank = {"approved": 3, "pending": 2, "rejected": 1}

    for indices in groups_idx.values():
        if len(indices) < 2:
            continue
        # Score members to suggest which image to keep
        def member_score(idx: int) -> tuple:
            name, _, size, ann = entries[idx]
            has_cap = 1 if workspace._has_caption(name) else 0
            pixels = (size[0] * size[1]) if size else 0
            return (status_rank.get(ann.get("status", "pending"), 0), ann.get("rating", 0), has_cap, pixels, -idx)

        anchor_idx = max(indices, key=member_score)
        anchor_hash = entries[anchor_idx][1]
        members = []
        for idx in sorted(indices, key=lambda k: (k != anchor_idx, hamming_distance(anchor_hash, entries[k][1]), entries[k][0])):
            name, digest, size, ann = entries[idx]
            dist = 0 if idx == anchor_idx else hamming_distance(anchor_hash, digest)
            sim = round((64 - dist) / 64 * 100, 1)
            members.append({
                "name": name,
                "status": ann.get("status", "pending"),
                "rating": ann.get("rating", 0),
                "has_caption": workspace._has_caption(name),
                "resolution": list(size) if size else None,
                "distance": dist,
                "similarity": sim,
                "suggested_keep": idx == anchor_idx,
            })
        clusters.append({
            "id": f"dup-{len(clusters) + 1}",
            "size": len(members),
            "suggested_keep": entries[anchor_idx][0],
            "min_distance": min((m["distance"] for m in members if not m["suggested_keep"]), default=0),
            "members": members,
        })

    clusters.sort(key=lambda c: (c["min_distance"], -c["size"], c["suggested_keep"]))
    return clusters


def _format_distribution(counter: Counter, field: str, total: int) -> list[dict[str, Any]]:
    cfg = AUTOMOTIVE_TAXONOMY.get(field)
    rows: list[dict[str, Any]] = []
    if cfg:
        for opt in cfg["options"]:
            count = counter.get(opt["id"], 0)
            if count > 0:
                rows.append({
                    "id": opt["id"],
                    "label_zh": opt["zh"],
                    "label_en": opt["en"],
                    "count": count,
                    "ratio": round(count / total, 4) if total else 0,
                })
        unset = counter.get("", 0)
        rows.sort(key=lambda r: (-r["count"], r["id"]))
        if unset > 0:
            rows.append({"id": "__unset__", "label_zh": "未分类", "label_en": "Unset", "count": unset, "ratio": round(unset / total, 4) if total else 0})
    else:
        for key, count in counter.most_common():
            rows.append({
                "id": key,
                "label_zh": key,
                "label_en": key,
                "count": count,
                "ratio": round(count / total, 4) if total else 0,
            })
    return rows


def build_dataset_audit(
    workspace,
    *,
    include_duplicates: bool = False,
    duplicate_threshold: int = 6,
) -> dict[str, Any]:
    """生成汽车设计数据集完备度、分布均衡度与 Caption 质量审计报告。"""
    with workspace._lock:
        workspace._refresh_caption_search_cache()
        workspace._ensure_resolution_index()
        names = list(workspace.file_names)
        total = len(names)

        status_counter: Counter = Counter()
        dim_counters: dict[str, Counter] = {f: Counter() for f in SINGLE_FIELDS}
        aspect_counter: Counter = Counter()
        tier_counter: Counter = Counter()
        token_counter: Counter = Counter()
        caption_groups: dict[str, list[str]] = defaultdict(list)

        annotated_count = 0
        captioned_count = 0
        missing_caption_names: list[str] = []
        short_caption_names: list[str] = []
        missing_control_count = 0
        control_count = workspace.control_count

        for name in names:
            ann = workspace._get_annotation(name)
            auto = ann.get("automotive", {})
            status_counter[ann.get("status", "pending")] += 1

            has_any_auto = any(auto.get(f) for f in SINGLE_FIELDS) or bool(auto.get("style_tags")) or bool(auto.get("cmf_features"))
            if has_any_auto:
                annotated_count += 1

            for f in SINGLE_FIELDS:
                dim_counters[f][auto.get(f, "")] += 1

            size = workspace._get_image_size("result", name) or workspace._get_image_size("control1", name)
            aspect_counter[_aspect_bucket(size)] += 1
            tier_counter[_resolution_tier(size)] += 1

            if control_count >= 1 and name not in workspace.files["control1"]:
                missing_control_count += 1

            if workspace._has_caption(name):
                captioned_count += 1
                text = workspace.txt_content.get(name, "").strip()
                wc = _word_count(text)
                if wc < 5:
                    short_caption_names.append(name)
                norm_cap = " ".join(text.lower().split())
                if norm_cap:
                    caption_groups[norm_cap].append(name)
                for seg in parse_caption_segments(text):
                    if len(seg) <= 48:
                        token_counter[seg] += 1
            else:
                missing_caption_names.append(name)

        dup_caption_groups = [
            {"caption": cap[:140], "count": len(members), "names": members}
            for cap, members in caption_groups.items()
            if len(members) >= 2
        ]
        dup_caption_groups.sort(key=lambda g: -g["count"])

        res_mismatch_count = len(workspace._resolution_mismatch)
        excluded_count = len(workspace.excluded_names)

        # Compute physical sharpness check (cached) for readiness & blur alerts
        from core.image_telemetry import _cached_image_metrics
        blurry_names: list[str] = []
        sharp_scores: list[int] = []
        for name in names:
            p = workspace.files.get("result", {}).get(name) or workspace.files.get("control1", {}).get(name)
            if p and p.exists():
                q = _cached_image_metrics(p).get("quality", {})
                sh = int(q.get("sharpness", 0))
                sharp_scores.append(sh)
                if sh < 22:
                    blurry_names.append(name)

        # Full 6 exterior viewpoints for 360° polar radar (explicitly surface 0-count blind spots)
        radar_angles = ("front", "front_34", "side", "rear_34", "rear", "top")
        vp_cfg = AUTOMOTIVE_TAXONOMY.get("viewpoint", {}).get("options", [])
        vp_map = {opt["id"]: opt for opt in vp_cfg}
        viewpoint_radar = [
            {
                "id": vid,
                "label_zh": vp_map.get(vid, {}).get("zh", vid),
                "label_en": vp_map.get(vid, {}).get("en", vid),
                "count": dim_counters["viewpoint"].get(vid, 0),
            }
            for vid in radar_angles
        ]

        # Composite dataset readiness score (0..100)
        if total > 0:
            cap_ratio = captioned_count / total
            ann_ratio = annotated_count / total
            app_ratio = status_counter["approved"] / total
            clean_res = 1.0 - min(1.0, res_mismatch_count / total)
            clean_ctrl = 1.0 - min(1.0, missing_control_count / total)
            clean_blur = 1.0 - min(1.0, len(blurry_names) / total)
            readiness_score = int(round(
                cap_ratio * 28.0
                + ann_ratio * 22.0
                + app_ratio * 22.0
                + clean_res * 10.0
                + clean_ctrl * 10.0
                + clean_blur * 8.0
            ))
        else:
            readiness_score = 0

        payload: dict[str, Any] = {
            "summary": {
                "total": total,
                "approved": status_counter["approved"],
                "pending": status_counter["pending"],
                "rejected": status_counter["rejected"],
                "excluded": excluded_count,
                "captioned": captioned_count,
                "missing_caption": len(missing_caption_names),
                "annotated": annotated_count,
                "missing_control": missing_control_count,
                "resolution_mismatch": res_mismatch_count,
                "short_captions": len(short_caption_names),
                "duplicate_caption_groups": len(dup_caption_groups),
                "blurry_count": len(blurry_names),
                "avg_sharpness": round(sum(sharp_scores) / len(sharp_scores), 1) if sharp_scores else 0.0,
                "readiness_score": max(0, min(100, readiness_score)),
            },
            "distributions": {
                **{f: _format_distribution(dim_counters[f], f, total) for f in SINGLE_FIELDS},
                "viewpoint_radar": viewpoint_radar,
                "aspect_ratios": _format_distribution(aspect_counter, "aspect_ratios", total),
                "resolution_tiers": _format_distribution(tier_counter, "resolution_tiers", total),
            },
            "caption_issues": {
                "missing_names": missing_caption_names[:100],
                "short_names": short_caption_names[:100],
                "blurry_names": blurry_names[:50],
                "duplicate_caption_groups": dup_caption_groups[:30],
                "top_tokens": [
                    {"token": tok, "count": cnt}
                    for tok, cnt in token_counter.most_common(20)
                ],
            },
        }

    if include_duplicates:
        payload["duplicates"] = find_near_duplicates(workspace, threshold=duplicate_threshold)
    return payload
