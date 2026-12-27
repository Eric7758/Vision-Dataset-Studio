"""v2.5 智能视觉配对、CMF 漆面色卡遥测、非破坏性 focal_crop 与新 HTTP 端点测试。"""

from __future__ import annotations

import http.client
import json
import shutil
import socket
import tempfile
import threading
import time
import unittest
from pathlib import Path

import uvicorn
from PIL import Image, ImageDraw

from core import dataset_workspace as dw
from core.dataset_exporter import export_dataset
from core.dataset_image_processor import process_workspace_images
from core.image_telemetry import analyze_image_quality, build_item_telemetry, extract_cmf_palette
from core.pair_matcher import audit_existing_pairs, hungarian_max_weight, suggest_orphan_pairs
from core.sample_dataset import DEMO_DIR
from server.app import app


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


class PairingAndTelemetryTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self._orig_state_dir = dw.WORKSPACE_STATE_DIR
        dw.WORKSPACE_STATE_DIR = Path(self._tmp.name) / "ws_state"

    def tearDown(self):
        dw.WORKSPACE_STATE_DIR = self._orig_state_dir
        self._tmp.cleanup()

    def _copy_demo(self) -> tuple[Path, Path]:
        dest = Path(self._tmp.name) / "demo_copy"
        shutil.copytree(DEMO_DIR, dest)
        return dest / "control1", dest / "result"

    def test_hungarian_max_weight_non_square_and_global_optimum(self):
        # Classic greedy trap: greedy picks (0,0)=10 + (1,1)=1 => 11; Hungarian picks (0,1)+(1,0) => 18
        trap = [[10.0, 9.0], [9.0, 1.0]]
        res = hungarian_max_weight(trap)
        self.assertEqual(len(res), 2)
        self.assertAlmostEqual(sum(w for _, _, w in res), 18.0)

        # Non-square 2x3
        m23 = [[4.0, 8.0, 3.0], [9.0, 2.0, 5.0]]
        r23 = hungarian_max_weight(m23)
        self.assertEqual(len(r23), 2)
        self.assertAlmostEqual(sum(w for _, _, w in r23), 17.0)

        # Non-square 3x2
        m32 = [[1.0, 5.0], [9.0, 2.0], [3.0, 8.0]]
        r32 = hungarian_max_weight(m32)
        self.assertEqual(len(r32), 2)
        self.assertAlmostEqual(sum(w for _, _, w in r32), 17.0)

    def test_demo_orphan_auto_pairing_zero_name_overlap(self):
        ctrl, res = self._copy_demo()
        ws = dw.DatasetWorkspace()
        ws.open_dirs(control1_dir=str(ctrl), result_dir=str(res), control_count=1, load_state=False)

        result = suggest_orphan_pairs(ws, role="control1", min_score=35.0)
        self.assertEqual(result["high_confidence_count"], 3)
        self.assertEqual(result["flipped_count"], 1)
        mapping = {s["control_name"]: s for s in result["suggestions"]}
        self.assertIn("raw_sketch_902", mapping)
        self.assertIn("raw_sketch_715", mapping)
        self.assertIn("raw_sketch_mirror_304", mapping)
        self.assertEqual(mapping["raw_sketch_902"]["result_name"], "studio_final_alpha")
        self.assertEqual(mapping["raw_sketch_715"]["result_name"], "studio_final_beta")
        self.assertEqual(mapping["raw_sketch_mirror_304"]["result_name"], "studio_final_gamma")
        self.assertTrue(mapping["raw_sketch_mirror_304"]["flipped"])
        self.assertGreaterEqual(mapping["raw_sketch_902"]["score"], 75.0)
        self.assertGreaterEqual(mapping["raw_sketch_715"]["score"], 75.0)
        self.assertGreaterEqual(mapping["raw_sketch_mirror_304"]["score"], 75.0)
        self.assertEqual(mapping["raw_sketch_902"]["tier"], "high")
        self.assertEqual(mapping["raw_sketch_715"]["tier"], "high")
        self.assertEqual(mapping["raw_sketch_mirror_304"]["tier"], "high")

    def test_audit_existing_pairs_and_link_unlink_roundtrip(self):
        ctrl, res = self._copy_demo()
        ws = dw.DatasetWorkspace()
        ws.open_dirs(control1_dir=str(ctrl), result_dir=str(res), control_count=1, load_state=False)

        aud = audit_existing_pairs(ws, role="control1")
        self.assertEqual(aud["total_pairs"], 7)
        self.assertEqual(aud["suspected_mispairs"], 0)

        before_orphans = ws.get_workspace_summary()["counts"]["orphan_controls"]
        self.assertEqual(before_orphans, 3)

        linked = ws.link_control_to_result("raw_sketch_902", "studio_final_alpha", role="control1")
        self.assertEqual(linked["linked"]["result_name"], "studio_final_alpha")
        after_link = ws.get_workspace_summary()["counts"]
        self.assertEqual(after_link["orphan_controls"], 2)
        item = ws.get_item("studio_final_alpha")
        self.assertTrue(item["exists"]["control1"])
        self.assertTrue(item["exists"]["result"])

        ws.unlink_control_role("studio_final_alpha", role="control1")
        after_unlink = ws.get_workspace_summary()["counts"]
        self.assertEqual(after_unlink["orphan_controls"], 3)
        self.assertFalse(ws.get_item("studio_final_alpha")["exists"]["control1"])

    def test_cmf_palette_and_image_telemetry(self):
        ctrl, res = self._copy_demo()
        ws = dw.DatasetWorkspace()
        ws.open_dirs(control1_dir=str(ctrl), result_dir=str(res), control_count=1, load_state=False)

        pal_alpha = extract_cmf_palette(res / "studio_final_alpha.jpg", count=5)
        self.assertTrue(pal_alpha)
        self.assertTrue(all(sw["hex"].startswith("#") and sw["prompt_en"] for sw in pal_alpha))
        alpha_names = {sw["name_en"] for sw in pal_alpha}
        self.assertTrue(bool(alpha_names & {"Deep Cobalt", "Slate Blue"}), f"Unexpected palette: {pal_alpha}")

        q_beta = analyze_image_quality(res / "studio_final_beta.jpg")
        self.assertGreaterEqual(q_beta["sharpness"], 10)
        self.assertLessEqual(q_beta["sharpness"], 100)

        tel = build_item_telemetry(ws, "01_ev_coupe_front34")
        self.assertTrue(tel["palette"])
        self.assertIsNotNone(tel["alignment"])
        self.assertGreaterEqual(tel["readiness_score"], 0)
        self.assertLessEqual(tel["readiness_score"], 100)

    def test_focal_crop_identical_on_export_and_batch_processor(self):
        base = Path(self._tmp.name) / "crop_ds"
        res_dir = base / "result"
        ctrl_dir = base / "control1"
        res_dir.mkdir(parents=True)
        ctrl_dir.mkdir(parents=True)

        # Create 320x200 image with bright red center band vs dark blue border
        img_r = Image.new("RGB", (320, 200), (15, 30, 120))
        ImageDraw.Draw(img_r).rectangle([80, 50, 240, 150], fill=(210, 40, 35))
        img_r.save(res_dir / "hero_crop.png")

        img_c = Image.new("RGB", (320, 200), (240, 240, 240))
        ImageDraw.Draw(img_c).rectangle([80, 50, 240, 150], fill=(20, 20, 20))
        img_c.save(ctrl_dir / "hero_crop.png")

        ws = dw.DatasetWorkspace()
        ws.open_dirs(control1_dir=str(ctrl_dir), result_dir=str(res_dir), control_count=1, load_state=False)
        crop = {"x": 0.25, "y": 0.25, "w": 0.5, "h": 0.5}
        ws.save_annotation("hero_crop", status="approved", focal_crop=crop)

        out_dir = Path(self._tmp.name) / "exports"
        exp = export_dataset(
            items=ws.get_export_items(),
            output_format="folder",
            output_dir=str(out_dir),
            project_name="crop_exp",
            process_images=False,
            export_style="jsonl",
            status_filter="approved",
        )
        self.assertEqual(exp["exported"], 1)
        exp_root = Path(exp["path"])
        manifest = json.loads((exp_root / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["items"][0]["focal_crop"], crop)
        r_out = exp_root / manifest["items"][0]["files"]["result"]
        c_out = exp_root / manifest["items"][0]["files"]["control1"]
        with Image.open(r_out) as ri, Image.open(c_out) as ci:
            self.assertEqual(ri.size, ci.size)
            # Center pixel must be inside the cropped red/black region
            rr, rg, rb = ri.getpixel((ri.width // 2, ri.height // 2))
            self.assertGreater(rr, 150)
            self.assertLess(rb, 80)

        proc_dir = Path(self._tmp.name) / "proc"
        proc = process_workspace_images(
            items=ws.get_export_items(),
            output_dir=str(proc_dir),
            project_name="crop_proc",
            target_megapixels=1.0,
            multiple=16,
            include_controls=True,
            control_count=1,
        )
        self.assertEqual(proc["processed"], 1)
        proc_root = Path(proc["path"])
        p_manifest = json.loads((proc_root / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(p_manifest["items"][0]["focal_crop"], crop)
        pr_out = proc_root / p_manifest["items"][0]["files"]["result"]
        pc_out = proc_root / p_manifest["items"][0]["files"]["control1"]
        with Image.open(pr_out) as pri, Image.open(pc_out) as pci:
            self.assertEqual(pri.size, pci.size)


class V25HttpRoutesTests(unittest.TestCase):
    server: uvicorn.Server
    port: int
    _tmp: tempfile.TemporaryDirectory

    @classmethod
    def setUpClass(cls) -> None:
        from server.dependencies import WORKSPACE

        cls._tmp = tempfile.TemporaryDirectory()
        demo_copy = Path(cls._tmp.name) / "demo"
        shutil.copytree(DEMO_DIR, demo_copy)
        WORKSPACE.open_dirs(
            control1_dir=str(demo_copy / "control1"),
            control2_dir="",
            control3_dir="",
            result_dir=str(demo_copy / "result"),
            control_count=1,
            load_state=False,
        )
        cls.port = _free_port()
        config = uvicorn.Config(app, host="127.0.0.1", port=cls.port, log_level="error", lifespan="off")
        cls.server = uvicorn.Server(config)
        cls._thread = threading.Thread(target=cls.server.run, daemon=True)
        cls._thread.start()
        deadline = time.time() + 5.0
        while not cls.server.started and time.time() < deadline:
            time.sleep(0.02)

    @classmethod
    def tearDownClass(cls) -> None:
        from server.dependencies import WORKSPACE

        WORKSPACE.open_dirs(control1_dir="", control2_dir="", control3_dir="", result_dir="", control_count=1, load_state=False)
        cls.server.should_exit = True
        cls._thread.join(timeout=5.0)
        cls._tmp.cleanup()

    def _get(self, path: str) -> tuple[int, dict]:
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            conn.request("GET", path)
            resp = conn.getresponse()
            return resp.status, json.loads(resp.read().decode("utf-8"))
        finally:
            conn.close()

    def _post(self, path: str, body: dict) -> tuple[int, dict]:
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            conn.request("POST", path, body=json.dumps(body).encode("utf-8"), headers={"Content-Type": "application/json"})
            resp = conn.getresponse()
            return resp.status, json.loads(resp.read().decode("utf-8"))
        finally:
            conn.close()

    def test_v25_http_endpoints(self):
        st, sug = self._get("/api/v1/automotive/pairing/suggest?role=control1&min_score=35")
        self.assertEqual(st, 200)
        self.assertEqual(sug["high_confidence_count"], 3)
        self.assertEqual(sug["flipped_count"], 1)

        st, aud = self._get("/api/v1/automotive/pairing/audit?role=control1")
        self.assertEqual(st, 200)
        self.assertEqual(aud["total_pairs"], 7)

        st, tel = self._get("/api/v1/automotive/item/telemetry?name=01_ev_coupe_front34")
        self.assertEqual(st, 200)
        self.assertTrue(tel["telemetry"]["palette"])

        crop = {"x": 0.1, "y": 0.15, "w": 0.8, "h": 0.7}
        st, ann = self._post("/api/v1/automotive/item/annotate", {
            "name": "01_ev_coupe_front34",
            "focal_crop": crop,
            "focal_crop_set": True,
        })
        self.assertEqual(st, 200)
        self.assertEqual(ann["item"]["focal_crop"], crop)

        st, clr = self._post("/api/v1/automotive/item/annotate", {
            "name": "01_ev_coupe_front34",
            "focal_crop": None,
            "focal_crop_set": True,
        })
        self.assertEqual(st, 200)
        self.assertIsNone(clr["item"]["focal_crop"])

        st, app_res = self._post("/api/v1/automotive/pairing/apply", {
            "pairs": [{"control_name": "raw_sketch_902", "result_name": "studio_final_alpha", "role": "control1"}],
        })
        self.assertEqual(st, 200)
        self.assertEqual(len(app_res["applied"]), 1)
        self.assertEqual(app_res["workspace"]["counts"]["orphan_controls"], 2)

        st, unl_res = self._post("/api/v1/automotive/pairing/unlink", {
            "name": "studio_final_alpha",
            "role": "control1",
        })
        self.assertEqual(st, 200)
        self.assertEqual(unl_res["workspace"]["counts"]["orphan_controls"], 3)


if __name__ == "__main__":
    unittest.main()
