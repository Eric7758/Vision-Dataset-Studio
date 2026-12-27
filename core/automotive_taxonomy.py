"""汽车设计领域双语分类体系、结构化标注、Caption 编译与 AI 提取解析。

纯粹的领域逻辑模块，不依赖 Web 框架或文件系统。
"""

from __future__ import annotations

import json
import re
from typing import Any

VALID_STATUSES: tuple[str, ...] = ("pending", "approved", "rejected")

AUTOMOTIVE_TAXONOMY: dict[str, dict[str, Any]] = {
    "domain": {
        "label_zh": "领域",
        "label_en": "Domain",
        "multi": False,
        "options": [
            {"id": "exterior", "zh": "外观", "en": "Exterior", "prompt_en": "automotive exterior design", "prompt_zh": "汽车外观造型"},
            {"id": "interior", "zh": "内饰", "en": "Interior", "prompt_en": "automotive interior design", "prompt_zh": "汽车内饰座舱"},
            {"id": "detail", "zh": "局部细节", "en": "Detail", "prompt_en": "automotive design detail close-up", "prompt_zh": "汽车设计局部细节"},
            {"id": "cmf", "zh": "CMF 材质", "en": "CMF", "prompt_en": "automotive CMF color material finish study", "prompt_zh": "汽车 CMF 色彩材质工艺"},
        ],
    },
    "stage": {
        "label_zh": "设计阶段",
        "label_en": "Stage",
        "multi": False,
        "options": [
            {"id": "sketch", "zh": "手绘草图", "en": "Sketch", "prompt_en": "hand-drawn industrial design sketch", "prompt_zh": "手绘设计草图"},
            {"id": "render", "zh": "效果图", "en": "Render", "prompt_en": "photorealistic studio design render", "prompt_zh": "影棚级设计效果图"},
            {"id": "clay", "zh": "油泥模型", "en": "Clay Model", "prompt_en": "1:1 automotive design clay model", "prompt_zh": "1:1 造型油泥模型"},
            {"id": "cad_3d", "zh": "3D / CAS", "en": "3D / CAS", "prompt_en": "3D CAS surface model visualization", "prompt_zh": "3D CAS 曲面模型"},
            {"id": "photo", "zh": "实车摄影", "en": "Photo", "prompt_en": "studio automotive photography", "prompt_zh": "实车影棚摄影"},
            {"id": "modification", "zh": "改型对比", "en": "Facelift", "prompt_en": "facelift modification comparison", "prompt_zh": "改型对比方案"},
        ],
    },
    "viewpoint": {
        "label_zh": "视角",
        "label_en": "Viewpoint",
        "multi": False,
        "options": [
            {"id": "front", "zh": "正前", "en": "Front", "prompt_en": "front elevation view", "prompt_zh": "正前视图"},
            {"id": "front_34", "zh": "前 45°", "en": "Front 3/4", "prompt_en": "front three-quarter view", "prompt_zh": "前 45° 视角"},
            {"id": "side", "zh": "正侧", "en": "Side Profile", "prompt_en": "orthogonal side profile view", "prompt_zh": "正侧视图"},
            {"id": "rear_34", "zh": "后 45°", "en": "Rear 3/4", "prompt_en": "rear three-quarter view", "prompt_zh": "后 45° 视角"},
            {"id": "rear", "zh": "正后", "en": "Rear", "prompt_en": "rear elevation view", "prompt_zh": "正后视图"},
            {"id": "top", "zh": "俯视", "en": "Top", "prompt_en": "top-down plan view", "prompt_zh": "俯视图"},
            {"id": "cockpit", "zh": "座舱全景", "en": "Cockpit", "prompt_en": "wide cockpit interior view", "prompt_zh": "座舱全景视角"},
            {"id": "dashboard", "zh": "中控仪表", "en": "Dashboard", "prompt_en": "dashboard and center console view", "prompt_zh": "中控仪表台视角"},
            {"id": "wheel", "zh": "轮毂", "en": "Wheel", "prompt_en": "wheel and arch close-up view", "prompt_zh": "轮毂与轮眉特写"},
            {"id": "headlamp", "zh": "灯组", "en": "Lighting", "prompt_en": "headlamp signature close-up", "prompt_zh": "灯组造型特写"},
            {"id": "detail_closeup", "zh": "细节特写", "en": "Close-up", "prompt_en": "macro detail close-up", "prompt_zh": "局部微距特写"},
        ],
    },
    "body_type": {
        "label_zh": "车型",
        "label_en": "Body Type",
        "multi": False,
        "options": [
            {"id": "sedan", "zh": "轿车", "en": "Sedan", "prompt_en": "electric sedan", "prompt_zh": "轿车"},
            {"id": "coupe", "zh": "轿跑", "en": "Coupe", "prompt_en": "fastback coupe", "prompt_zh": "溜背轿跑"},
            {"id": "suv", "zh": "SUV", "en": "SUV", "prompt_en": "SUV", "prompt_zh": "SUV"},
            {"id": "wagon", "zh": "猎装", "en": "Shooting Brake", "prompt_en": "shooting brake wagon", "prompt_zh": "猎装车"},
            {"id": "mpv", "zh": "MPV", "en": "MPV", "prompt_en": "luxury MPV", "prompt_zh": "MPV"},
            {"id": "offroad", "zh": "硬派越野", "en": "Off-roader", "prompt_en": "boxy off-road vehicle", "prompt_zh": "硬派越野车"},
            {"id": "supercar", "zh": "超跑", "en": "Supercar", "prompt_en": "electric supercar", "prompt_zh": "超级跑车"},
            {"id": "pickup", "zh": "皮卡", "en": "Pickup", "prompt_en": "pickup truck", "prompt_zh": "皮卡"},
            {"id": "hatchback", "zh": "两厢", "en": "Hatchback", "prompt_en": "compact hatchback", "prompt_zh": "两厢车"},
            {"id": "concept", "zh": "概念车", "en": "Concept", "prompt_en": "futuristic concept car", "prompt_zh": "概念车"},
        ],
    },
    "lighting": {
        "label_zh": "光影",
        "label_en": "Lighting",
        "multi": False,
        "options": [
            {"id": "studio_soft", "zh": "棚拍柔光", "en": "Studio Soft", "prompt_en": "soft diffused studio lighting", "prompt_zh": "影棚柔和顶光"},
            {"id": "studio_rim", "zh": "棚拍轮廓光", "en": "Studio Rim", "prompt_en": "crisp rim lighting tracing the body lines", "prompt_zh": "勾勒型面的影棚轮廓光"},
            {"id": "studio_dark", "zh": "暗棚光影", "en": "Dark Studio", "prompt_en": "dark matte obsidian studio backdrop", "prompt_zh": "暗色调无影棚光影"},
            {"id": "daylight", "zh": "自然日光", "en": "Daylight", "prompt_en": "clean natural daylight", "prompt_zh": "自然日光"},
            {"id": "golden_hour", "zh": "黄金时刻", "en": "Golden Hour", "prompt_en": "warm golden hour sunlight", "prompt_zh": "黄昏暖光"},
            {"id": "overcast", "zh": "阴天漫射", "en": "Overcast", "prompt_en": "even overcast diffused light", "prompt_zh": "阴天均匀漫射光"},
            {"id": "night_urban", "zh": "都市夜景", "en": "Urban Night", "prompt_en": "urban night reflections", "prompt_zh": "都市夜景反射"},
            {"id": "outdoor_track", "zh": "户外赛道", "en": "Track", "prompt_en": "outdoor test track setting", "prompt_zh": "户外赛道环境"},
        ],
    },
    "style_tags": {
        "label_zh": "造型风格",
        "label_en": "Style",
        "multi": True,
        "options": [
            {"id": "minimalist", "zh": "极简纯净", "en": "Minimalist", "prompt_en": "minimalist clean surfacing", "prompt_zh": "极简纯净型面"},
            {"id": "sporty", "zh": "运动激进", "en": "Sporty", "prompt_en": "sporty aggressive stance", "prompt_zh": "运动低趴姿态"},
            {"id": "luxury", "zh": "行政豪华", "en": "Luxury", "prompt_en": "refined luxury proportions", "prompt_zh": "行政豪华比例"},
            {"id": "cyber_mech", "zh": "机甲赛博", "en": "Cyber", "prompt_en": "sharp cyber-mechanical geometry", "prompt_zh": "锐利机甲几何"},
            {"id": "retro_futuristic", "zh": "复古未来", "en": "Retro-Futuristic", "prompt_en": "retro-futuristic design language", "prompt_zh": "复古未来设计语言"},
            {"id": "rugged", "zh": "硬朗机能", "en": "Rugged", "prompt_en": "rugged functional volumes", "prompt_zh": "硬朗机能体块"},
            {"id": "aerodynamic", "zh": "低风阻流线", "en": "Aerodynamic", "prompt_en": "sleek aerodynamic silhouette", "prompt_zh": "低风阻流线轮廓"},
        ],
    },
    "cmf_features": {
        "label_zh": "CMF 与特征",
        "label_en": "CMF & Features",
        "multi": True,
        "options": [
            {"id": "metallic_paint", "zh": "金属漆", "en": "Metallic Paint", "prompt_en": "deep metallic paint", "prompt_zh": "深邃金属漆"},
            {"id": "matte_finish", "zh": "哑光漆", "en": "Matte Finish", "prompt_en": "matte satin finish", "prompt_zh": "哑光缎面漆"},
            {"id": "two_tone", "zh": "双拼车身", "en": "Two-tone", "prompt_en": "two-tone body paint", "prompt_zh": "双拼车身配色"},
            {"id": "lightbar", "zh": "贯穿灯带", "en": "Lightbar", "prompt_en": "full-width LED lightbar", "prompt_zh": "贯穿式 LED 灯带"},
            {"id": "flush_handles", "zh": "隐藏门把手", "en": "Flush Handles", "prompt_en": "flush door handles", "prompt_zh": "隐藏式门把手"},
            {"id": "fastback_roof", "zh": "溜背造型", "en": "Fastback Roof", "prompt_en": "sloping fastback roofline", "prompt_zh": "溜背车顶曲线"},
            {"id": "widebody", "zh": "宽体轮眉", "en": "Widebody", "prompt_en": "muscular widebody haunches", "prompt_zh": "宽体肌肉感轮眉"},
            {"id": "frameless_doors", "zh": "无框车门", "en": "Frameless Doors", "prompt_en": "frameless doors", "prompt_zh": "无框车门"},
            {"id": "aero_kit", "zh": "碳纤空力", "en": "Aero Kit", "prompt_en": "carbon fiber aerodynamic elements", "prompt_zh": "碳纤维空气动力学套件"},
            {"id": "floating_roof", "zh": "悬浮车顶", "en": "Floating Roof", "prompt_en": "floating black roof", "prompt_zh": "悬浮式黑色车顶"},
            {"id": "split_headlamp", "zh": "分体大灯", "en": "Split Lamps", "prompt_en": "split headlamp architecture", "prompt_zh": "分体式大灯"},
            {"id": "panoramic_glass", "zh": "全景天幕", "en": "Panoramic Glass", "prompt_en": "panoramic glass roof", "prompt_zh": "全景玻璃天幕"},
            {"id": "nappa_leather", "zh": "真皮内饰", "en": "Nappa Leather", "prompt_en": "warm Nappa leather upholstery", "prompt_zh": "Nappa 真皮内饰"},
            {"id": "alcantara", "zh": "翻毛皮", "en": "Alcantara", "prompt_en": "Alcantara trim", "prompt_zh": "Alcantara 翻毛皮"},
            {"id": "ambient_light", "zh": "氛围灯", "en": "Ambient Light", "prompt_en": "subtle hidden ambient lighting", "prompt_zh": "隐藏式氛围灯"},
            {"id": "clay_tape", "zh": "油泥胶带线", "en": "Clay Tape", "prompt_en": "black styling tape character lines", "prompt_zh": "黑色造型胶带特征线"},
        ],
    },
}

SINGLE_FIELDS: tuple[str, ...] = ("domain", "stage", "viewpoint", "body_type", "lighting")
MULTI_FIELDS: tuple[str, ...] = ("style_tags", "cmf_features")

_OPTION_INDEX: dict[str, dict[str, dict[str, str]]] = {
    field: {opt["id"]: opt for opt in cfg["options"]}
    for field, cfg in AUTOMOTIVE_TAXONOMY.items()
}


def get_taxonomy_payload() -> dict[str, Any]:
    """返回可序列化给前端的分类体系与状态定义。"""
    return {
        "statuses": list(VALID_STATUSES),
        "single_fields": list(SINGLE_FIELDS),
        "multi_fields": list(MULTI_FIELDS),
        "taxonomy": AUTOMOTIVE_TAXONOMY,
    }


def default_automotive_data() -> dict[str, Any]:
    return {
        "domain": "",
        "stage": "",
        "viewpoint": "",
        "body_type": "",
        "lighting": "",
        "style_tags": [],
        "cmf_features": [],
        "notes": "",
    }


def normalize_focal_crop(raw: Any) -> dict[str, float] | None:
    """规范化非破坏性焦点裁切框 {x, y, w, h}（归一化至 [0, 1]）。空值或无效返回 None。"""
    if not isinstance(raw, dict) or not raw:
        return None
    try:
        x = float(raw.get("x", 0.0))
        y = float(raw.get("y", 0.0))
        w = float(raw.get("w", 1.0))
        h = float(raw.get("h", 1.0))
    except (TypeError, ValueError):
        return None
    if any(not (0.0 <= v <= 1.0) for v in (x, y, w, h)):
        return None
    x = max(0.0, min(0.95, x))
    y = max(0.0, min(0.95, y))
    w = max(0.05, min(1.0 - x, w))
    h = max(0.05, min(1.0 - y, h))
    # Full frame crop is effectively no crop
    if x <= 0.002 and y <= 0.002 and w >= 0.996 and h >= 0.996:
        return None
    return {"x": round(x, 4), "y": round(y, 4), "w": round(w, 4), "h": round(h, 4)}


def default_item_annotation() -> dict[str, Any]:
    return {
        "status": "pending",
        "rating": 0,
        "focal_crop": None,
        "automotive": default_automotive_data(),
    }


def normalize_status(value: Any, fallback: str = "pending") -> str:
    s = str(value or "").strip().lower()
    if s in VALID_STATUSES:
        return s
    return fallback


def normalize_rating(value: Any, fallback: int = 0) -> int:
    try:
        r = int(value)
    except (TypeError, ValueError):
        return fallback
    return max(0, min(5, r))


def _normalize_single_field(field: str, value: Any) -> str:
    raw = str(value or "").strip().lower()
    return raw if raw in _OPTION_INDEX[field] else ""


def _normalize_multi_field(field: str, value: Any) -> list[str]:
    if not isinstance(value, (list, tuple, set)):
        if isinstance(value, str) and value.strip():
            value = [part.strip() for part in re.split(r"[,，;\s]+", value) if part.strip()]
        else:
            return []
    valid = _OPTION_INDEX[field]
    result: list[str] = []
    seen: set[str] = set()
    for item in value:
        key = str(item or "").strip().lower()
        if key in valid and key not in seen:
            result.append(key)
            seen.add(key)
    return result


def normalize_item_annotation(
    raw: dict[str, Any] | None,
    existing: dict[str, Any] | None = None,
    *,
    merge: bool = True,
    merge_lists: bool = False,
) -> dict[str, Any]:
    """规范化并可选合并单条结构化标注。"""
    base = default_item_annotation()
    if merge and isinstance(existing, dict):
        base["status"] = normalize_status(existing.get("status"), "pending")
        base["rating"] = normalize_rating(existing.get("rating"), 0)
        base["focal_crop"] = normalize_focal_crop(existing.get("focal_crop"))
        ex_auto = existing.get("automotive") if isinstance(existing.get("automotive"), dict) else {}
        for f in SINGLE_FIELDS:
            base["automotive"][f] = _normalize_single_field(f, ex_auto.get(f))
        for f in MULTI_FIELDS:
            base["automotive"][f] = _normalize_multi_field(f, ex_auto.get(f))
        base["automotive"]["notes"] = str(ex_auto.get("notes") or "").strip()[:500]

    if not isinstance(raw, dict):
        return base

    if "status" in raw and raw["status"] is not None:
        base["status"] = normalize_status(raw["status"], base["status"])
    if "rating" in raw and raw["rating"] is not None:
        base["rating"] = normalize_rating(raw["rating"], base["rating"])
    if "focal_crop" in raw:
        base["focal_crop"] = normalize_focal_crop(raw["focal_crop"])

    auto_in = raw.get("automotive") if isinstance(raw.get("automotive"), dict) else None
    if auto_in is None and any(k in raw for k in (*SINGLE_FIELDS, *MULTI_FIELDS, "notes")):
        auto_in = raw

    if isinstance(auto_in, dict):
        for f in SINGLE_FIELDS:
            if f in auto_in and auto_in[f] is not None:
                val = str(auto_in[f]).strip()
                base["automotive"][f] = "" if not val else _normalize_single_field(f, val)
        for f in MULTI_FIELDS:
            if f in auto_in and auto_in[f] is not None:
                incoming = _normalize_multi_field(f, auto_in[f])
                if merge_lists:
                    merged = list(base["automotive"][f])
                    seen = set(merged)
                    for key in incoming:
                        if key not in seen:
                            merged.append(key)
                            seen.add(key)
                    base["automotive"][f] = merged
                else:
                    base["automotive"][f] = incoming
        if "notes" in auto_in and auto_in["notes"] is not None:
            base["automotive"]["notes"] = str(auto_in["notes"]).strip()[:500]

    return base


def _opt_text(field: str, opt_id: str, lang: str, *, for_prompt: bool = True) -> str:
    opt = _OPTION_INDEX.get(field, {}).get(opt_id)
    if not opt:
        return ""
    if for_prompt:
        return opt["prompt_zh"] if lang == "zh" else opt["prompt_en"]
    return opt["zh"] if lang == "zh" else opt["en"]


def compile_automotive_caption(
    annotation: dict[str, Any] | None,
    *,
    lang: str = "en",
    trigger_word: str = "",
    mode: str = "natural",
    has_controls: bool = False,
) -> str:
    """将汽车设计结构化属性编译为训练就绪的 Caption 或 Tag。"""
    norm = normalize_item_annotation(annotation, merge=False)
    auto = norm["automotive"]
    lang = "zh" if str(lang or "en").lower().startswith("zh") else "en"
    mode = str(mode or "natural").strip().lower()
    trigger = str(trigger_word or "").strip()

    domain = auto["domain"]
    stage = auto["stage"]
    viewpoint = auto["viewpoint"]
    body_type = auto["body_type"]
    lighting = auto["lighting"]
    styles = auto["style_tags"]
    features = auto["cmf_features"]
    notes = auto["notes"]

    if mode == "tag":
        parts: list[str] = []
        if trigger:
            parts.append(trigger)
        for field, val in (
            ("domain", domain),
            ("body_type", body_type),
            ("stage", stage),
            ("viewpoint", viewpoint),
            ("lighting", lighting),
        ):
            if val:
                parts.append(_opt_text(field, val, lang, for_prompt=False))
        for s in styles:
            parts.append(_opt_text("style_tags", s, lang, for_prompt=False))
        for f in features:
            parts.append(_opt_text("cmf_features", f, lang, for_prompt=False))
        if notes:
            parts.append(notes)
        sep = "，" if lang == "zh" else ", "
        return sep.join(p for p in parts if p)

    if mode == "edit_pair" or (mode == "auto" and has_controls):
        if lang == "zh":
            clauses: list[str] = []
            subj_parts = [p for p in (_opt_text("style_tags", s, "zh") for s in styles[:2]) if p]
            if body_type:
                subj_parts.append(_opt_text("body_type", body_type, "zh"))
            subj = "、".join(subj_parts) if subj_parts else "汽车造型"
            target_stage = _opt_text("stage", stage, "zh") if stage else "影棚级效果图"
            clauses.append(f"将控制图线稿转化为{subj}的{target_stage}")
            if viewpoint:
                clauses.append(f"保持{_opt_text('viewpoint', viewpoint, 'zh')}与车身比例结构")
            if features:
                feat_txt = "、".join(_opt_text("cmf_features", f, "zh") for f in features)
                clauses.append(f"呈现{feat_txt}")
            if lighting:
                clauses.append(f"采用{_opt_text('lighting', lighting, 'zh')}")
            if notes:
                clauses.append(notes)
            body = "，".join(clauses) + "。"
            return f"{trigger}，{body}" if trigger else body

        clauses_en: list[str] = []
        style_prefix = ", ".join(_opt_text("style_tags", s, "en") for s in styles[:2])
        target_stage_en = _opt_text("stage", stage, "en") if stage else "photorealistic studio render"
        body_en = _opt_text("body_type", body_type, "en") if body_type else "vehicle design"
        head = f"Transform the control sketch into a {target_stage_en} of a {body_en}"
        if style_prefix:
            head += f" with {style_prefix}"
        clauses_en.append(head)
        if viewpoint:
            clauses_en.append(f"preserving the {_opt_text('viewpoint', viewpoint, 'en')}")
        if features:
            clauses_en.append("featuring " + ", ".join(_opt_text("cmf_features", f, "en") for f in features))
        if lighting:
            clauses_en.append(f"under {_opt_text('lighting', lighting, 'en')}")
        if notes:
            clauses_en.append(notes.rstrip("."))
        result_en = ", ".join(clauses_en) + "."
        return f"{trigger}, {result_en}" if trigger else result_en

    # Default: natural language caption
    if lang == "zh":
        pieces: list[str] = []
        lead_items = []
        if styles:
            lead_items.extend(_opt_text("style_tags", s, "zh") for s in styles)
        if body_type:
            lead_items.append(_opt_text("body_type", body_type, "zh"))
        if domain and not (domain == "exterior" and body_type):
            lead_items.append(_opt_text("domain", domain, "zh"))
        if stage:
            lead_items.append(_opt_text("stage", stage, "zh"))
        if lead_items:
            pieces.append(" ".join(lead_items))
        if viewpoint:
            pieces.append(_opt_text("viewpoint", viewpoint, "zh"))
        if features:
            pieces.append("细节包含" + "、".join(_opt_text("cmf_features", f, "zh") for f in features))
        if lighting:
            pieces.append(_opt_text("lighting", lighting, "zh"))
        if notes:
            pieces.append(notes.rstrip("。"))
        body = "，".join(p for p in pieces if p)
        if not body:
            return trigger
        body += "。"
        return f"{trigger}，{body}" if trigger else body

    parts_en: list[str] = []
    if styles:
        lead = " ".join(_opt_text("style_tags", s, "en", for_prompt=False).lower() for s in styles[:2])
    else:
        lead = ""
    core_subject = _opt_text("body_type", body_type, "en") if body_type else (
        _opt_text("domain", domain, "en") if domain else ""
    )
    stage_phrase = _opt_text("stage", stage, "en")
    subject_tokens = [tok for tok in (lead, core_subject) if tok]
    if subject_tokens and stage_phrase:
        parts_en.append(f"{' '.join(subject_tokens)}, {stage_phrase}")
    elif subject_tokens:
        parts_en.append(" ".join(subject_tokens))
    elif stage_phrase:
        parts_en.append(stage_phrase)
    elif domain:
        parts_en.append(_opt_text("domain", domain, "en"))

    if viewpoint:
        parts_en.append(_opt_text("viewpoint", viewpoint, "en"))
    if features:
        parts_en.append(", ".join(_opt_text("cmf_features", f, "en") for f in features))
    if lighting:
        parts_en.append(_opt_text("lighting", lighting, "en"))
    if notes:
        parts_en.append(notes.rstrip("."))

    text = ", ".join(p for p in parts_en if p)
    if not text:
        return trigger
    if text and text[0].islower():
        text = text[0].upper() + text[1:]
    text += "."
    return f"{trigger}, {text}" if trigger else text


# ----------------------------------------------------------------------
# 零成本本地关键词规则推测（中英双语）
# ----------------------------------------------------------------------
_INFER_RULES: dict[str, list[tuple[str, tuple[str, ...]]]] = {
    "domain": [
        ("interior", ("interior", "cockpit", "cabin", "dashboard", "seat", "steering", "console", "内饰", "座舱", "中控", "方向盘", "座椅")),
        ("detail", ("closeup", "close-up", "macro", "detail", "headlamp", "headlight", "taillight", "wheel", "rim", "grille", "特写", "细节", "大灯", "尾灯", "轮毂")),
        ("cmf", ("cmf", "swatch", "material", "texture", "trim", "finish", "材质", "色板", "漆面")),
        ("exterior", ("exterior", "coupe", "sedan", "suv", "wagon", "fastback", "profile", "clay", "外观", "轿跑", "轿车", "猎装", "油泥")),
    ],
    "stage": [
        ("clay", ("clay", "油泥", "tape line", "胶带")),
        ("sketch", ("sketch", "lineart", "line art", "drawing", "wireframe", "草图", "手绘", "线稿")),
        ("cad_3d", ("cad", "cas", "alias", "blender", "subd", "3d model", "曲面")),
        ("modification", ("facelift", "modify", "modification", "before", "after", "swap", "改型", "改款", "对比")),
        ("photo", ("photo", "photograph", "shot", "documentary", "实车", "拍摄", "摄影")),
        ("render", ("render", "rendering", "visualization", "cgi", "turntable", "效果图", "渲染")),
    ],
    "viewpoint": [
        ("front_34", ("front34", "front_34", "front 3/4", "front three-quarter", "front-three-quarter", "前45", "前 45", "前斜")),
        ("rear_34", ("rear34", "rear_34", "rear 3/4", "rear three-quarter", "rear-three-quarter", "后45", "后 45", "后斜")),
        ("side", ("side profile", "side_profile", "orthogonal side", "elevation", "side view", "正侧", "侧视")),
        ("cockpit", ("cockpit", "cabin", "interior wide", "座舱", "全景内饰")),
        ("dashboard", ("dashboard", "center console", "instrument", "中控", "仪表")),
        ("headlamp", ("headlamp", "headlight", "taillight", "oled", "灯组", "大灯", "尾灯")),
        ("wheel", ("wheel", "rim", "caliper", "tire", "轮毂", "轮胎")),
        ("detail_closeup", ("close-up", "closeup", "macro", "detail", "特写", "微距")),
        ("top", ("top-down", "top view", "aerial", "plan view", "俯视", "顶视")),
        ("rear", ("rear view", "tailgate", "back view", "正后", "车尾")),
        ("front", ("front view", "front elevation", "fascia", "正前", "车头", "前脸")),
    ],
    "body_type": [
        ("wagon", ("shooting brake", "shooting_brake", "wagon", "estate", "touring", "猎装", "旅行")),
        ("coupe", ("coupe", "fastback", "gt", "轿跑", "溜背")),
        ("suv", ("suv", "crossover", "越野suv")),
        ("supercar", ("supercar", "hypercar", "超跑", "跑车")),
        ("offroad", ("off-road", "offroad", "boxy", "4x4", "硬派越野")),
        ("mpv", ("mpv", "minivan", "van", "商务车")),
        ("pickup", ("pickup", "truck", "皮卡")),
        ("hatchback", ("hatchback", "hot hatch", "两厢")),
        ("concept", ("concept", "prototype", "概念车")),
        ("sedan", ("sedan", "saloon", "limousine", "轿车", "三厢")),
    ],
    "lighting": [
        ("studio_rim", ("rim light", "rim lighting", "轮廓光")),
        ("studio_dark", ("dark studio", "dark matte", "obsidian", "暗棚", "黑背景")),
        ("studio_soft", ("studio", "cyclorama", "overhead", "diffused", "soft light", "影棚", "柔光", "棚拍")),
        ("golden_hour", ("golden hour", "sunset", "dusk", "黄昏", "夕阳")),
        ("night_urban", ("night", "neon", "urban night", "夜景", "夜晚")),
        ("overcast", ("overcast", "cloudy", "阴天", "漫射")),
        ("outdoor_track", ("track", "circuit", "road", "赛道", "公路")),
        ("daylight", ("daylight", "sunlight", "outdoor", "日光", "自然光")),
    ],
    "style_tags": [
        ("minimalist", ("minimalist", "minimal", "clean", "uninterrupted", "serene", "极简", "纯净")),
        ("sporty", ("sporty", "aggressive", "muscular", "performance", "运动", "激进")),
        ("luxury", ("luxury", "flagship", "refined", "executive", "豪华", "旗舰")),
        ("cyber_mech", ("cyber", "mech", "mecha", "angular", "机甲", "赛博")),
        ("retro_futuristic", ("retro", "vintage", "heritage", "复古")),
        ("rugged", ("rugged", "boxy", "utilitarian", "tough", "硬朗", "机能")),
        ("aerodynamic", ("aerodynamic", "aero", "sleek", "streamlined", "低风阻", "流线")),
    ],
    "cmf_features": [
        ("metallic_paint", ("metallic", "金属漆")),
        ("matte_finish", ("matte", "satin finish", "哑光", "磨砂")),
        ("two_tone", ("two-tone", "two tone", "dual-tone", "双拼")),
        ("lightbar", ("lightbar", "light bar", "full-width led", "oled taillight", "贯穿灯", "灯带")),
        ("flush_handles", ("flush handle", "flush door handle", "隐藏门把手", "隐藏式门把手")),
        ("fastback_roof", ("fastback", "sloping roof", "溜背")),
        ("widebody", ("widebody", "haunches", "muscular rear", "宽体", "轮眉")),
        ("frameless_doors", ("frameless", "无框车门")),
        ("aero_kit", ("carbon fiber", "diffuser", "splitter", "air curtain", "碳纤维", "空力")),
        ("floating_roof", ("floating roof", "floating black roof", "悬浮车顶")),
        ("split_headlamp", ("split headlamp", "split headlight", "分体大灯")),
        ("panoramic_glass", ("panoramic", "glass roof", "全景天幕")),
        ("nappa_leather", ("nappa", "leather", "真皮")),
        ("alcantara", ("alcantara", "suede", "翻毛皮")),
        ("ambient_light", ("ambient light", "ambient lighting", "氛围灯")),
        ("clay_tape", ("styling tape", "black tape", "胶带线", "特征线胶带")),
    ],
}


def infer_automotive_metadata(name: str, caption: str = "") -> dict[str, Any]:
    """零成本本地关键词推测：从文件名与 Caption 提取汽车设计结构化字段。"""
    blob = f"{name or ''} {caption or ''}".replace("_", " ").replace("-", " ").lower()
    raw_blob = f"{name or ''} {caption or ''}".lower()
    data = default_automotive_data()

    for field in SINGLE_FIELDS:
        for opt_id, keywords in _INFER_RULES.get(field, []):
            if any(kw in blob or kw in raw_blob for kw in keywords):
                data[field] = opt_id
                break

    for field in MULTI_FIELDS:
        found: list[str] = []
        for opt_id, keywords in _INFER_RULES.get(field, []):
            if any(kw in blob or kw in raw_blob for kw in keywords):
                found.append(opt_id)
        data[field] = found

    return data


# ----------------------------------------------------------------------
# AI 结构化属性提取 Prompt 与容错 JSON 解析
# ----------------------------------------------------------------------
def build_automotive_extract_prompt(*, has_controls: bool = False, lang: str = "en") -> str:
    schema_lines = []
    for field, cfg in AUTOMOTIVE_TAXONOMY.items():
        ids = ", ".join(opt["id"] for opt in cfg["options"])
        kind = "array" if cfg["multi"] else "string"
        schema_lines.append(f'  "{field}": ({kind}) one/subset of [{ids}]')
    lang_label = "Simplified Chinese" if str(lang).lower().startswith("zh") else "English"
    pair_note = (
        "The earlier image(s) are control/sketch inputs and the final image is the result render. "
        "Describe how the design resolves into the result while keeping structural consistency."
        if has_controls
        else "Analyze the single automotive design image carefully."
    )
    return (
        "You are a senior automotive design director and vision dataset curator.\n"
        f"{pair_note}\n"
        "Return ONLY one valid JSON object with NO markdown fences and NO extra prose:\n"
        "{\n"
        + ",\n".join(schema_lines) + ",\n"
        '  "notes": "(string) concise material/color/proportion detail not covered above",\n'
        f'  "caption": "(string) clean, accurate {lang_label} training caption (20-55 words), no buzzwords"\n'
        "}\n"
        "Use empty string \"\" or [] if an attribute is not clearly visible."
    )


def parse_automotive_ai_response(raw_text: str) -> dict[str, Any]:
    """容错解析 AI 返回的结构化 JSON，返回 {automotive, caption, raw_json}。"""
    text = str(raw_text or "").strip()
    if not text:
        return {"automotive": default_automotive_data(), "caption": "", "parsed": False}

    # Remove markdown code fences if present
    cleaned = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s*```$", "", cleaned)

    obj: dict[str, Any] | None = None
    try:
        loaded = json.loads(cleaned)
        if isinstance(loaded, dict):
            obj = loaded
    except Exception:
        match = re.search(r"\{[\s\S]*\}", cleaned)
        if match:
            try:
                loaded = json.loads(match.group(0))
                if isinstance(loaded, dict):
                    obj = loaded
            except Exception:
                obj = None

    if obj is None:
        return {"automotive": default_automotive_data(), "caption": text, "parsed": False}

    norm = normalize_item_annotation({"automotive": obj}, merge=False)
    caption = str(obj.get("caption") or "").strip()
    return {"automotive": norm["automotive"], "caption": caption, "parsed": True}
