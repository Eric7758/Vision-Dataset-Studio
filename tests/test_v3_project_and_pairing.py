"""v3.0 端到端单元测试：项目管理全保真快照/Diff、档案管理、双分支镜像配对与原位校正。"""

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

from core.dataset_projects import ProjectStore
from core.dataset_workspace import DatasetWorkspace
from core.pair_matcher import audit_existing_pairs, suggest_orphan_pairs
from core.sample_dataset import DEMO_DIR
from server import dependencies as deps
from server.app import app


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class TestV3ProjectStoreAndMirrorPairing(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="vds_v3_unit_"))
        self.ctrl = self.tmp / "control1"
        self.res = self.tmp / "result"
        shutil.copytree(DEMO_DIR / "control1", self.ctrl)
        shutil.copytree(DEMO_DIR / "result", self.res)
        self.store = ProjectStore(projects_dir=self.tmp / "projects")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_project_store_annotations_crop_profile_diff_and_rollback(self):
        ws = DatasetWorkspace()
        ws.open_dirs(control1_dir=str(self.ctrl), result_dir=str(self.res), control_count=1, load_state=False)

        crop = {"x": 0.12, "y": 0.08, "w": 0.76, "h": 0.82}
        ws.save_annotation(
            "01_ev_coupe_front34",
            status="approved",
            rating=5,
            automotive={"domain": "exterior", "stage": "render", "viewpoint": "front_34", "body_type": "coupe"},
            focal_crop=crop,
        )

        saved = self.store.save_project(
            name="EV GT Master",
            workspace=ws,
            control_count=1,
            profile={"vehicle_code": "EV-2026-GT", "task_type": "sketch_to_render", "target_model": "flux_kontext", "trigger_word": "vds_gt"},
        )
        pid = saved["project"]["id"]
        v1_hash = saved["version"]["hash"]
        self.assertTrue(saved["version"]["committed"])
        self.assertTrue(saved["project"].get("preview_thumbs"))

        # Check list_projects metadata enrichment
        listed = self.store.list_projects()
        self.assertEqual(len(listed), 1)
        row = listed[0]
        self.assertEqual(row["profile"]["vehicle_code"], "EV-2026-GT")
        self.assertEqual(row["profile"]["trigger_word"], "vds_gt")
        self.assertIn("readiness_score", row["stats"])
        self.assertGreaterEqual(len(row["preview_thumbs"]), 1)

        # No-op save should not commit a duplicate version
        noop = self.store.save_project(name="EV GT Master", workspace=ws, overwrite_id=pid, control_count=1)
        self.assertFalse(noop["version"]["committed"])

        # Update annotation and focal_crop, commit v2 with milestone label
        crop_v2 = {"x": 0.2, "y": 0.1, "w": 0.6, "h": 0.7}
        ws.save_annotation("01_ev_coupe_front34", status="rejected", rating=2, focal_crop=crop_v2)
        saved_v2 = self.store.save_project(
            name="EV GT Master",
            workspace=ws,
            overwrite_id=pid,
            control_count=1,
            commit_message="Adjust coupe focal crop",
        )
        v2_hash = saved_v2["version"]["hash"]
        self.assertTrue(saved_v2["version"]["committed"])
        self.assertNotEqual(v1_hash, v2_hash)

        diff = self.store.get_version_diff(pid, v2_hash)
        self.assertIn("01_ev_coupe_front34", diff["modified"])
        self.assertIn("01_ev_coupe_front34", diff["annotation_changed"])

        versions = self.store.list_versions(pid)["versions"]
        v2_entry = next(v for v in versions if v["hash"] == v2_hash)
        self.assertEqual(v2_entry["custom_label"], "Adjust coupe focal crop")

        # Update profile/tags in-place without forcing new image commit
        updated_meta = self.store.update_project_profile(
            pid,
            {"vehicle_code": "EV-2026-GTX", "trigger_word": "vds_gtx"},
            name="EV GT Master",
            tags=["外饰", "旗舰"],
        )
        self.assertEqual(updated_meta["profile"]["vehicle_code"], "EV-2026-GTX")
        self.assertEqual(updated_meta["tags"], ["外饰", "旗舰"])

        # Rollback to v1 restores original annotation & focal_crop
        rolled = self.store.rollback_to_version(pid, v1_hash)
        anns_v1 = rolled["workspace"].get("annotations", {})
        self.assertEqual(anns_v1["01_ev_coupe_front34"]["status"], "approved")
        self.assertEqual(anns_v1["01_ev_coupe_front34"]["focal_crop"], crop)

    def test_mirror_flip_detection_and_link_unmirror(self):
        ws = DatasetWorkspace()
        ws.open_dirs(control1_dir=str(self.ctrl), result_dir=str(self.res), control_count=1, load_state=False)

        sug = suggest_orphan_pairs(ws, role="control1", min_score=35.0)
        self.assertEqual(sug["flipped_count"], 1)
        s_map = {s["control_name"]: s for s in sug["suggestions"]}
        gamma = s_map["raw_sketch_mirror_304"]
        self.assertEqual(gamma["result_name"], "studio_final_gamma")
        self.assertTrue(gamma["flipped"])
        self.assertEqual(gamma["tier"], "high")
        self.assertTrue(len(gamma["alternatives"]) >= 1)

        # Link WITHOUT flip -> audit should flag suspected mismatch / flipped
        ws.link_control_to_result("raw_sketch_mirror_304", "studio_final_gamma", role="control1", flip_horizontal=False)
        aud_before = audit_existing_pairs(ws, role="control1")
        row_before = next(r for r in aud_before["pairs"] if r["name"] == "studio_final_gamma")
        self.assertTrue(row_before["flipped"])
        self.assertTrue(row_before["suspected_mismatch"])

        # In-place transform un-mirrors control1 -> audit becomes clean
        ws.transform_control_image("studio_final_gamma", role="control1", flip_horizontal=True)
        aud_after = audit_existing_pairs(ws, role="control1")
        row_after = next(r for r in aud_after["pairs"] if r["name"] == "studio_final_gamma")
        self.assertFalse(row_after["flipped"])
        self.assertFalse(row_after["suspected_mismatch"])


class TestV3FastApiRoutes(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="vds_v3_api_"))
        cls.orig_store = deps.PROJECT_STORE
        cls.orig_active = deps.get_active_project_id()
        deps.PROJECT_STORE = ProjectStore(projects_dir=cls.tmp / "projects")
        deps.set_active_project("")

        cls.port = _find_free_port()
        config = uvicorn.Config(app, host="127.0.0.1", port=cls.port, log_level="error", lifespan="off")
        cls.server = uvicorn.Server(config)
        cls.thread = threading.Thread(target=cls.server.run, daemon=True)
        cls.thread.start()
        deadline = time.time() + 10.0
        while not cls.server.started and time.time() < deadline:
            time.sleep(0.05)

    @classmethod
    def tearDownClass(cls):
        cls.server.should_exit = True
        cls.thread.join(timeout=5.0)
        deps.PROJECT_STORE = cls.orig_store
        deps.set_active_project(cls.orig_active)
        deps.WORKSPACE = DatasetWorkspace()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def _get_raw(self, path: str) -> tuple[int, bytes, str]:
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=15)
        try:
            conn.request("GET", path)
            resp = conn.getresponse()
            return resp.status, resp.read(), resp.getheader("Content-Type") or ""
        finally:
            conn.close()

    def _get(self, path: str) -> tuple[int, dict]:
        st, body, _ = self._get_raw(path)
        return st, json.loads(body.decode("utf-8"))

    def _post(self, path: str, body: dict) -> tuple[int, dict]:
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=15)
        try:
            conn.request("POST", path, body=json.dumps(body).encode("utf-8"), headers={"Content-Type": "application/json"})
            resp = conn.getresponse()
            return resp.status, json.loads(resp.read().decode("utf-8"))
        finally:
            conn.close()

    def test_v3_projects_and_pairing_transform_endpoints(self):
        st, loaded = self._post("/api/v1/automotive/workspace/load-demo", {})
        self.assertEqual(st, 200)
        self.assertEqual(loaded["workspace"]["counts"]["all"], 13)

        # Apply mirror pair with flip_horizontal=True -> should clean flipped flag
        st, app_res = self._post("/api/v1/automotive/pairing/apply", {
            "pairs": [{
                "control_name": "raw_sketch_mirror_304",
                "result_name": "studio_final_gamma",
                "role": "control1",
                "flip_horizontal": True,
            }],
        })
        self.assertEqual(st, 200)
        self.assertEqual(len(app_res["applied"]), 1)

        st, aud = self._get("/api/v1/automotive/pairing/audit?role=control1")
        self.assertEqual(st, 200)
        self.assertEqual(aud["flipped_pairs"], 0)

        # Flip it via /pairing/transform -> becomes flipped, then flip back -> clean
        st, _ = self._post("/api/v1/automotive/pairing/transform", {
            "name": "studio_final_gamma",
            "role": "control1",
            "flip_horizontal": True,
        })
        self.assertEqual(st, 200)
        st, aud2 = self._get("/api/v1/automotive/pairing/audit?role=control1")
        self.assertEqual(aud2["flipped_pairs"], 1)
        st, _ = self._post("/api/v1/automotive/pairing/transform", {
            "name": "studio_final_gamma",
            "role": "control1",
            "flip_horizontal": True,
        })
        self.assertEqual(st, 200)
        st, aud3 = self._get("/api/v1/automotive/pairing/audit?role=control1")
        self.assertEqual(aud3["flipped_pairs"], 0)

        # Save focal_crop + annotation, archive project
        crop = {"x": 0.1, "y": 0.1, "w": 0.8, "h": 0.8}
        st, _ = self._post("/api/v1/automotive/item/annotate", {
            "name": "01_ev_coupe_front34",
            "status": "approved",
            "rating": 5,
            "focal_crop": crop,
            "focal_crop_set": True,
        })
        self.assertEqual(st, 200)

        st, saved = self._post("/api/v1/projects/save", {
            "name": "V3 API Test",
            "control_count": 1,
            "profile": {"vehicle_code": "EV-API-01", "trigger_word": "vds_api"},
        })
        self.assertEqual(st, 200)
        pid = saved["project"]["id"]
        v1_hash = saved["version"]["hash"]

        # Preview image endpoint
        st, img_bytes, ctype = self._get_raw(f"/api/v1/projects/preview?id={pid}&index=0")
        self.assertEqual(st, 200)
        self.assertTrue(ctype.startswith("image/"))
        self.assertGreater(len(img_bytes), 100)

        # Profile endpoint
        st, prof = self._post("/api/v1/projects/profile", {
            "id": pid,
            "tags": ["测试", "GT"],
            "profile": {"vehicle_code": "EV-API-02"},
        })
        self.assertEqual(st, 200)
        self.assertEqual(prof["project"]["profile"]["vehicle_code"], "EV-API-02")

        # Edit, commit v2, inspect diff, rollback to v1
        st, _ = self._post("/api/v1/automotive/item/annotate", {
            "name": "01_ev_coupe_front34",
            "status": "rejected",
        })
        self.assertEqual(st, 200)
        st, saved2 = self._post("/api/v1/projects/save", {
            "name": "V3 API Test",
            "overwrite_id": pid,
            "commit_message": "Reject coupe",
        })
        self.assertEqual(st, 200)
        v2_hash = saved2["version"]["hash"]

        st, diff = self._get(f"/api/v1/projects/versions/diff?id={pid}&commit={v2_hash}")
        self.assertEqual(st, 200)
        self.assertIn("01_ev_coupe_front34", diff["annotation_changed"])

        st, rb = self._post("/api/v1/projects/versions/rollback", {"id": pid, "commit": v1_hash})
        self.assertEqual(st, 200)
        st, item_res = self._get("/api/v1/item?name=01_ev_coupe_front34")
        self.assertEqual(st, 200)
        self.assertEqual(item_res["item"]["status"], "approved")
        self.assertEqual(item_res["item"]["focal_crop"], crop)
        self.assertEqual(rb["project"]["id"], pid)


if __name__ == "__main__":
    unittest.main()
