"""汽车设计核心领域单元测试：分类体系、Caption 编译、规则推测、AI JSON 解析、dHash 去重与导出扩展。"""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from PIL import Image, ImageEnhance

from core import dataset_workspace as dw
from core.automotive_taxonomy import (
    compile_automotive_caption,
    infer_automotive_metadata,
    normalize_item_annotation,
    parse_automotive_ai_response,
)
from core.dataset_audit import build_dataset_audit, compute_dhash, find_near_duplicates, hamming_distance
from core.dataset_exporter import export_dataset
from core.sample_dataset import load_demo_workspace


class AutomotiveTaxonomyTests(unittest.TestCase):
    def test_normalize_filters_invalid_values(self):
        ann = normalize_item_annotation({
            "status": "INVALID",
            "rating": 99,
            "automotive": {
                "domain": "exterior",
                "viewpoint": "unknown_view",
                "style_tags": ["minimalist", "bad_tag", "minimalist"],
                "cmf_features": ["lightbar", "flush_handles"],
            },
        })
        self.assertEqual(ann["status"], "pending")
        self.assertEqual(ann["rating"], 5)
        self.assertEqual(ann["automotive"]["domain"], "exterior")
        self.assertEqual(ann["automotive"]["viewpoint"], "")
        self.assertEqual(ann["automotive"]["style_tags"], ["minimalist"])

    def test_compile_caption_en_zh_tag_and_edit_pair(self):
        ann = {
            "status": "approved",
            "rating": 5,
            "automotive": {
                "domain": "exterior",
                "stage": "render",
                "viewpoint": "front_34",
                "body_type": "coupe",
                "lighting": "studio_rim",
                "style_tags": ["minimalist"],
                "cmf_features": ["lightbar", "flush_handles"],
                "notes": "silver metallic body",
            },
        }
        en = compile_automotive_caption(ann, lang="en", trigger_word="vds_ev", mode="natural")
        self.assertTrue(en.startswith("vds_ev, "))
        self.assertIn("fastback coupe", en)
        self.assertIn("front three-quarter view", en)

        zh = compile_automotive_caption(ann, lang="zh", mode="natural")
        self.assertIn("溜背轿跑", zh)
        self.assertIn("前 45°", zh)

        tag = compile_automotive_caption(ann, lang="en", mode="tag")
        self.assertIn("Coupe", tag)
        self.assertIn("Lightbar", tag)

        pair = compile_automotive_caption(ann, lang="en", mode="edit_pair", has_controls=True)
        self.assertIn("Transform the control sketch", pair)

    def test_infer_metadata_bilingual(self):
        meta_en = infer_automotive_metadata("ev_suv_side_profile.png", "matte titanium grey floating black roof")
        self.assertEqual(meta_en["body_type"], "suv")
        self.assertEqual(meta_en["viewpoint"], "side")
        self.assertIn("matte_finish", meta_en["cmf_features"])
        self.assertIn("floating_roof", meta_en["cmf_features"])

        meta_zh = infer_automotive_metadata("concept_01", "1:1 油泥模型，前45度视角，黑色特征线胶带")
        self.assertEqual(meta_zh["stage"], "clay")
        self.assertEqual(meta_zh["viewpoint"], "front_34")
        self.assertIn("clay_tape", meta_zh["cmf_features"])

    def test_parse_ai_response_with_fences_and_fallback(self):
        raw = """```json
        {
          "domain": "interior",
          "stage": "render",
          "viewpoint": "cockpit",
          "body_type": "sedan",
          "style_tags": ["luxury"],
          "cmf_features": ["nappa_leather", "ambient_light"],
          "caption": "Warm beige luxury EV cockpit."
        }
        ```"""
        parsed = parse_automotive_ai_response(raw)
        self.assertTrue(parsed["parsed"])
        self.assertEqual(parsed["automotive"]["domain"], "interior")
        self.assertEqual(parsed["caption"], "Warm beige luxury EV cockpit.")

        fallback = parse_automotive_ai_response("Just a plain text caption.")
        self.assertFalse(fallback["parsed"])
        self.assertEqual(fallback["caption"], "Just a plain text caption.")


class AutomotiveWorkspaceAndAuditTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self._orig_state_dir = dw.WORKSPACE_STATE_DIR
        dw.WORKSPACE_STATE_DIR = Path(self._tmp.name) / "ws_state"

    def tearDown(self):
        dw.WORKSPACE_STATE_DIR = self._orig_state_dir
        self._tmp.cleanup()

    def _create_sample_dir(self) -> tuple[Path, Path]:
        base = Path(self._tmp.name) / "ds"
        res = base / "result"
        ctrl = base / "control1"
        res.mkdir(parents=True)
        ctrl.mkdir(parents=True)
        # Create a patterned image so dHash is non-trivial
        img_a = Image.new("RGB", (128, 80), (20, 20, 20))
        for x in range(128):
            for y in range(80):
                img_a.putpixel((x, y), ((x * 2) % 256, (y * 3) % 256, ((x + y) * 2) % 256))
        img_a.save(res / "coupe_front34.png")
        img_a.save(ctrl / "coupe_front34.png")
        (res / "coupe_front34.txt").write_text("minimalist silver coupe front 3/4 view", encoding="utf-8")

        img_dup = ImageEnhance.Brightness(img_a).enhance(1.05)
        img_dup.save(res / "coupe_front34_dup.png")
        img_dup.save(ctrl / "coupe_front34_dup.png")

        img_b = Image.new("RGB", (128, 80), (240, 240, 240))
        for x in range(128):
            for y in range(80):
                val = 255 - ((x * 4) % 256) if y < 40 else (y * 2) % 256
                img_b.putpixel((x, y), (val, 40, 200))
        img_b.save(res / "suv_side_profile.png")
        img_b.save(ctrl / "suv_side_profile.png")
        return ctrl, res

    def test_annotation_persistence_rename_clone_and_restore(self):
        ctrl, res = self._create_sample_dir()
        ws = dw.DatasetWorkspace()
        ws.open_dirs(control1_dir=str(ctrl), result_dir=str(res), control_count=1)
        ws.save_annotation(
            "coupe_front34",
            status="approved",
            rating=5,
            automotive={"domain": "exterior", "viewpoint": "front_34", "body_type": "coupe"},
        )
        # Rename keeps annotation
        renamed = ws.rename_item("coupe_front34", "coupe_main")
        self.assertEqual(renamed["item"]["status"], "approved")
        self.assertEqual(renamed["item"]["automotive"]["body_type"], "coupe")

        # Clone duplicates annotation
        cloned = ws.clone_item("coupe_main")
        self.assertEqual(cloned["item"]["status"], "approved")
        self.assertEqual(cloned["item"]["rating"], 5)

        # Exclude & restore
        ws.delete_item("suv_side_profile")
        self.assertNotIn("suv_side_profile", ws.file_names)
        restored = ws.restore_excluded()
        self.assertEqual(restored["restored"], 1)
        self.assertIn("suv_side_profile", ws.file_names)

        # State persists across reopen
        ws2 = dw.DatasetWorkspace()
        ws2.open_dirs(control1_dir=str(ctrl), result_dir=str(res), control_count=1)
        self.assertEqual(ws2.get_annotation("coupe_main")["status"], "approved")

    def test_dhash_dedup_and_audit(self):
        ctrl, res = self._create_sample_dir()
        ws = dw.DatasetWorkspace()
        ws.open_dirs(control1_dir=str(ctrl), result_dir=str(res), control_count=1)
        ws.batch_infer_annotations([], overwrite=False)
        ws.save_annotation("coupe_front34", status="approved", rating=5)

        h1 = compute_dhash(res / "coupe_front34.png")
        h2 = compute_dhash(res / "coupe_front34_dup.png")
        self.assertIsNotNone(h1)
        self.assertLessEqual(hamming_distance(h1, h2), 6)

        clusters = find_near_duplicates(ws, threshold=6)
        self.assertEqual(len(clusters), 1)
        self.assertEqual(clusters[0]["suggested_keep"], "coupe_front34")

        report = build_dataset_audit(ws, include_duplicates=True, duplicate_threshold=6)
        self.assertEqual(report["summary"]["total"], 3)
        self.assertEqual(report["summary"]["approved"], 1)
        self.assertEqual(len(report["duplicates"]), 1)

    def test_batch_compile_and_jsonl_approved_export(self):
        ctrl, res = self._create_sample_dir()
        ws = dw.DatasetWorkspace()
        ws.open_dirs(control1_dir=str(ctrl), result_dir=str(res), control_count=1)
        ws.batch_infer_annotations([], overwrite=False)
        ws.save_annotation("coupe_front34", status="approved", rating=5)
        ws.save_annotation("suv_side_profile", status="rejected")
        comp = ws.batch_compile_captions(["coupe_front34", "suv_side_profile"], lang="en", overwrite_mode="overwrite")
        self.assertEqual(comp["changed"], 2)

        out_dir = Path(self._tmp.name) / "exports"
        result = export_dataset(
            items=ws.get_export_items(),
            output_format="folder",
            output_dir=str(out_dir),
            project_name="auto_test",
            process_images=False,
            export_style="jsonl",
            trigger_word="vds_ev",
            status_filter="approved",
        )
        self.assertEqual(result["exported"], 1)
        meta_path = Path(result["path"]) / "metadata.jsonl"
        self.assertTrue(meta_path.is_file())
        lines = meta_path.read_text(encoding="utf-8").strip().splitlines()
        self.assertEqual(len(lines), 1)
        row = json.loads(lines[0])
        self.assertTrue(row["text"].startswith("vds_ev, "))
        self.assertEqual(row["status"], "approved")

        # manifest_only fast export
        res_manifest = export_dataset(
            items=ws.get_export_items(),
            output_format="folder",
            output_dir=str(out_dir),
            project_name="auto_manifest",
            export_style="manifest_only",
            status_filter="all",
        )
        self.assertEqual(res_manifest["exported"], 3)
        self.assertTrue((Path(res_manifest["path"]) / "annotations.jsonl").is_file())

    def test_bundled_demo_workspace_loads_with_duplicate_pair(self):
        ws = dw.DatasetWorkspace()
        summary = load_demo_workspace(ws)
        self.assertEqual(summary["counts"]["all"], 13)
        self.assertEqual(summary["counts"]["approved"], 4)
        self.assertEqual(summary["counts"]["orphan_controls"], 3)
        self.assertEqual(summary["counts"]["orphan_results"], 3)
        clusters = find_near_duplicates(ws, threshold=6)
        self.assertGreaterEqual(len(clusters), 1)


if __name__ == "__main__":
    unittest.main()
