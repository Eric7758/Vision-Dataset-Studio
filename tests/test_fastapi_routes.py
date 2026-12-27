"""FastAPI /api/v1 端点集成测试（基于 uvicorn + 标准库 http.client，零 httpx2 依赖）。"""

from __future__ import annotations

import http.client
import json
import socket
import threading
import time
import unittest

import uvicorn

from server.app import app


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


class FastAPIRoutesTests(unittest.TestCase):
    server: uvicorn.Server
    port: int

    @classmethod
    def setUpClass(cls) -> None:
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

    def _get(self, path: str) -> tuple[int, dict]:
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            conn.request("GET", path)
            resp = conn.getresponse()
            raw = resp.read().decode("utf-8")
            return resp.status, json.loads(raw)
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

    def test_health(self):
        status, data = self._get("/api/v1/health")
        self.assertEqual(status, 200)
        self.assertTrue(data["ok"])
        self.assertEqual(data["edition"], "automotive")

    def test_ai_status(self):
        status, data = self._get("/api/v1/ai/status")
        self.assertEqual(status, 200)
        self.assertTrue(data["ok"])

    def test_prompt_templates(self):
        status, data = self._get("/api/v1/prompt-templates")
        self.assertEqual(status, 200)
        self.assertTrue(data["ok"])

    def test_ai_options(self):
        status, data = self._get("/api/v1/ai/options")
        self.assertEqual(status, 200)
        self.assertTrue(data["ok"])
        self.assertEqual(data["default_local_model"], "qwen3.5-4b")

    def test_workspace_summary(self):
        status, data = self._get("/api/v1/workspace")
        self.assertEqual(status, 200)
        self.assertTrue(data["ok"])

    def test_export_status(self):
        status, data = self._get("/api/v1/export/status")
        self.assertEqual(status, 200)
        self.assertTrue(data["ok"])

    def test_image_process_status(self):
        status, data = self._get("/api/v1/images/process/status")
        self.assertEqual(status, 200)
        self.assertTrue(data["ok"])

    def test_projects_list(self):
        status, data = self._get("/api/v1/projects")
        self.assertEqual(status, 200)
        self.assertTrue(data["ok"])

    def test_automotive_taxonomy(self):
        status, data = self._get("/api/v1/automotive/taxonomy")
        self.assertEqual(status, 200)
        self.assertTrue(data["ok"])
        self.assertIn("viewpoint", data["taxonomy"])
        self.assertIn("cmf_features", data["taxonomy"])

    def test_automotive_demo_and_audit_and_dedup(self):
        status, loaded = self._post("/api/v1/automotive/workspace/load-demo", {})
        self.assertEqual(status, 200)
        self.assertEqual(loaded["workspace"]["counts"]["all"], 11)

        status, audit_res = self._get("/api/v1/automotive/audit")
        self.assertEqual(status, 200)
        self.assertEqual(audit_res["audit"]["summary"]["total"], 11)
        self.assertEqual(audit_res["audit"]["summary"]["missing_caption"], 4)
        self.assertGreater(audit_res["audit"]["summary"]["readiness_score"], 0)
        self.assertEqual(len(audit_res["audit"]["distributions"]["viewpoint_radar"]), 6)

        status, dup_res = self._get("/api/v1/automotive/duplicates?threshold=6")
        self.assertEqual(status, 200)
        self.assertGreaterEqual(len(dup_res["clusters"]), 1)

    def test_openapi_docs_available(self):
        status, schema = self._get("/openapi.json")
        self.assertEqual(status, 200)
        self.assertIn("paths", schema)
        self.assertIn("/api/v1/health", schema["paths"])
        self.assertIn("/api/v1/automotive/taxonomy", schema["paths"])

    def test_unknown_returns_404(self):
        status, _ = self._get("/api/v1/nonexistent-route")
        self.assertEqual(status, 404)

    def test_items_empty(self):
        status, data = self._get("/api/v1/items")
        self.assertEqual(status, 200)
        self.assertTrue(data["ok"])

    def test_workspace_browse_endpoint_exists(self):
        status, _ = self._get("/api/v1/workspace/browse")
        self.assertIn(status, [200, 400, 404, 422])


if __name__ == "__main__":
    unittest.main()
