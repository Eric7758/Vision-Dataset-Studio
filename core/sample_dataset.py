"""内置汽车设计示例数据集加载器（开箱即用演示与验收）。"""

from __future__ import annotations

from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DEMO_DIR = BASE_DIR / "samples" / "automotive_demo"

DEMO_ANNOTATIONS: dict[str, dict] = {
    "01_ev_coupe_front34": {
        "status": "approved",
        "rating": 5,
        "automotive": {
            "domain": "exterior",
            "stage": "render",
            "viewpoint": "front_34",
            "body_type": "coupe",
            "lighting": "studio_rim",
            "style_tags": ["minimalist", "aerodynamic"],
            "cmf_features": ["metallic_paint", "lightbar", "flush_handles", "fastback_roof"],
            "notes": "liquid silver paint on dark matte turntable",
        },
    },
    "02_suv_side_profile": {
        "status": "approved",
        "rating": 5,
        "automotive": {
            "domain": "exterior",
            "stage": "render",
            "viewpoint": "side",
            "body_type": "suv",
            "lighting": "studio_soft",
            "style_tags": ["minimalist", "luxury"],
            "cmf_features": ["matte_finish", "floating_roof", "flush_handles"],
            "notes": "matte titanium grey body against light cyclorama",
        },
    },
    "03_shooting_brake_rear34": {
        "status": "approved",
        "rating": 4,
        "automotive": {
            "domain": "exterior",
            "stage": "photo",
            "viewpoint": "rear_34",
            "body_type": "wagon",
            "lighting": "studio_dark",
            "style_tags": ["sporty", "aerodynamic"],
            "cmf_features": ["metallic_paint", "widebody", "lightbar", "aero_kit"],
            "notes": "deep obsidian metallic with OLED rear signature",
        },
    },
    "04_clay_model_studio": {
        "status": "approved",
        "rating": 4,
        "automotive": {
            "domain": "exterior",
            "stage": "clay",
            "viewpoint": "front_34",
            "body_type": "coupe",
            "lighting": "studio_soft",
            "style_tags": ["sporty"],
            "cmf_features": ["clay_tape"],
            "notes": "1:1 terracotta styling clay model with milled aero wheels",
        },
    },
    "05_ev_cockpit_interior": {
        "status": "pending",
        "rating": 4,
        "automotive": {
            "domain": "interior",
            "stage": "render",
            "viewpoint": "cockpit",
            "body_type": "sedan",
            "lighting": "studio_soft",
            "style_tags": ["minimalist", "luxury"],
            "cmf_features": ["nappa_leather", "panoramic_glass", "ambient_light"],
            "notes": "warm stone-beige cabin with brushed aluminum console",
        },
    },
    "06_headlamp_wheel_detail": {
        "status": "pending",
        "rating": 3,
        "automotive": {
            "domain": "detail",
            "stage": "photo",
            "viewpoint": "headlamp",
            "body_type": "supercar",
            "lighting": "studio_rim",
            "style_tags": ["sporty", "aerodynamic"],
            "cmf_features": ["metallic_paint", "aero_kit"],
            "notes": "ceramic pearl white matrix LED headlamp and forged wheel",
        },
    },
    "07_ev_coupe_front34_dup": {
        "status": "pending",
        "rating": 0,
        "automotive": {
            "domain": "exterior",
            "stage": "render",
            "viewpoint": "front_34",
            "body_type": "coupe",
            "lighting": "studio_rim",
            "style_tags": ["minimalist", "aerodynamic"],
            "cmf_features": ["metallic_paint", "lightbar", "flush_handles"],
            "notes": "near-duplicate exposure variant for dedup verification",
        },
    },
}


def load_demo_workspace(workspace) -> dict:
    """加载内置汽车设计示例数据集并注入初始结构化标注。"""
    control1_dir = DEMO_DIR / "control1"
    result_dir = DEMO_DIR / "result"
    if not result_dir.is_dir():
        raise FileNotFoundError(f"Demo dataset not found: {result_dir}")

    summary = workspace.open_dirs(
        control1_dir=str(control1_dir) if control1_dir.is_dir() else "",
        control2_dir="",
        control3_dir="",
        result_dir=str(result_dir),
        control_count=1 if control1_dir.is_dir() else 0,
        ignore_tokens=[],
        load_state=False,
    )
    with workspace._lock:
        for name, ann in DEMO_ANNOTATIONS.items():
            if name in workspace.file_names:
                workspace.save_annotation(
                    name,
                    status=ann.get("status"),
                    rating=ann.get("rating"),
                    automotive=ann.get("automotive"),
                    merge=False,
                    persist=False,
                )
        workspace._save_workspace_state()
        summary = workspace.get_workspace_summary()
    return summary
