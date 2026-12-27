from __future__ import annotations

import json
import time
from pathlib import Path
from threading import RLock

DEFAULT_TEMPLATES = [
    {
        "id": "auto-exterior-en",
        "name": "汽车外观·单图精标 (EN)",
        "content": (
            "Write one concise English caption for this automotive exterior design image for model training. "
            "Specify body type, exact camera viewpoint, surfacing language, paint finish/CMF, headlamp/taillight signature, "
            "wheel design, and studio lighting. Avoid buzzwords. Keep it 25-55 words."
        ),
        "updated_at": "",
    },
    {
        "id": "auto-sketch-to-render-cn",
        "name": "汽车设计·草图转效果图变化 (CN)",
        "content": (
            "结合控制图草图与结果图，简洁描述线稿如何转化为最终影棚级效果图。"
            "保留车身比例与视角，突出型面光影、漆面材质、灯组细节与轮毂变化，中文输出。"
        ),
        "updated_at": "",
    },
    {
        "id": "auto-facelift-diff-cn",
        "name": "汽车改型·多图差异标注 (CN)",
        "content": (
            "对比所有控制图与结果图，仅描述前脸、灯组、腰线、尾灯、轮毂或漆面配色的可见差异，"
            "忽略未变化区域，极简精准，中文输出。"
        ),
        "updated_at": "",
    },
    {
        "id": "auto-interior-cmf-en",
        "name": "汽车内饰·座舱CMF描述 (EN)",
        "content": (
            "Describe this automotive interior cockpit in one clean English sentence. "
            "Focus on seating and dashboard layout, CMF materials (leather, brushed aluminum, Alcantara, wood), "
            "screen integration, ambient lighting, and overall color palette."
        ),
        "updated_at": "",
    },
    {
        "id": "auto-structured-json",
        "name": "汽车设计·结构化属性提取 (JSON)",
        "content": (
            "Return ONLY valid JSON with keys: domain, stage, viewpoint, body_type, lighting, "
            "style_tags (array), cmf_features (array), notes, and caption (20-50 words English). No markdown fences."
        ),
        "updated_at": "",
    },
]


class PromptTemplateStore:
    def __init__(self, path: Path):
        self.path = path
        self._lock = RLock()

    def load(self) -> list[dict]:
        with self._lock:
            if not self.path.exists():
                return list(DEFAULT_TEMPLATES)
            try:
                data = json.loads(self.path.read_text(encoding="utf-8"))
            except Exception:
                return list(DEFAULT_TEMPLATES)
            if not isinstance(data, list):
                return list(DEFAULT_TEMPLATES)
            items = [item for item in data if isinstance(item, dict) and item.get("name") and item.get("content")]
            return items or list(DEFAULT_TEMPLATES)

    def save_template(self, *, name: str, content: str) -> list[dict]:
        cleaned_name = (name or "").strip()
        cleaned_content = (content or "").strip()
        if not cleaned_name:
            raise ValueError("Template name is required.")
        if not cleaned_content:
            raise ValueError("Template content is required.")

        with self._lock:
            items = self.load()
            now = time.strftime("%Y-%m-%d %H:%M:%S")
            template_id = self._slugify(cleaned_name)
            existing = next((item for item in items if item.get("id") == template_id), None)
            if existing is None:
                items.append(
                    {
                        "id": template_id,
                        "name": cleaned_name,
                        "content": cleaned_content,
                        "updated_at": now,
                    }
                )
            else:
                existing["name"] = cleaned_name
                existing["content"] = cleaned_content
                existing["updated_at"] = now
            self.path.write_text(json.dumps(items, ensure_ascii=False, indent=2), encoding="utf-8")
            return items

    def delete_template(self, template_id: str) -> list[dict]:
        target_id = (template_id or "").strip()
        if not target_id:
            raise ValueError("Template id is required.")

        with self._lock:
            items = [item for item in self.load() if item.get("id") != target_id]
            self.path.write_text(json.dumps(items, ensure_ascii=False, indent=2), encoding="utf-8")
            return items

    def _slugify(self, text: str) -> str:
        slug = "".join(ch.lower() if ch.isalnum() else "-" for ch in text).strip("-")
        while "--" in slug:
            slug = slug.replace("--", "-")
        return slug or "template"
