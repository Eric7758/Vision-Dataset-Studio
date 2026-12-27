"""统一 FastAPI HTTP 服务集成测试。

通过 uvicorn 在临时随机端口启动真实 `server.app:app`，使用标准库 http.client 验证
静态资源、工作区、条目 CRUD、汽车设计专属接口与错误处理（无 httpx2 额外依赖）。
"""

from __future__ import annotations

import http.client
import json
import socket
import tempfile
import threading
import time
import unittest
from pathlib import Path

import uvicorn
from PIL import Image

from core.dataset_paths import ensure_dataset_dirs
from server.app import app


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


class WebServerRoutesTests(unittest.TestCase):
    server: uvicorn.Server
    port: int

    @classmethod
    def setUpClass(cls) -> None:
        ensure_dataset_dirs()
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
        cls.server.should_exit = True
        cls._thread.join(timeout=5.0)

    def _get(self, path: str) -> tuple[int, bytes]:
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            conn.request("GET", path)
            resp = conn.getresponse()
            return resp.status, resp.read()
        finally:
            conn.close()

    def _get_json(self, path: str) -> tuple[int, dict]:
        status, body = self._get(path)
        return status, json.loads(body.decode("utf-8"))

    def _post_json(self, path: str, payload: dict) -> tuple[int, dict]:
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            conn.request("POST", path, body=data, headers={"Content-Type": "application/json"})
            resp = conn.getresponse()
            return resp.status, json.loads(resp.read().decode("utf-8"))
        finally:
            conn.close()

    @staticmethod
    def _make_dataset(tmpdir: str, count: int = 2) -> str:
        result_dir = Path(tmpdir) / "result"
        result_dir.mkdir(parents=True)
        for i in range(count):
            Image.new("RGB", (64, 48), (10 * i + 20, 40, 80)).save(result_dir / f"item_{i}.png")
            (result_dir / f"item_{i}.txt").write_text(f"caption {i}", encoding="utf-8")
        return str(result_dir)

    def _open_workspace(self, result_dir: str, control_count: int = 0) -> dict:
        status, data = self._post_json(
            "/api/workspace/open",
            {"control1_dir": "", "control2_dir": "", "control3_dir": "", "result_dir": result_dir, "control_count": control_count},
        )
        self.assertEqual(status, 200, f"workspace open failed: {data}")
        self.assertTrue(data["ok"])
        return data["workspace"]

    # ---------- 静态资源 ----------
    def test_home_page_returns_html(self) -> None:
        status, body = self._get("/")
        self.assertEqual(status, 200)
        self.assertIn(b"<html", body.lower())

    def test_app_js_served(self) -> None:
        status, body = self._get("/app.js")
        self.assertEqual(status, 200)
        self.assertGreater(len(body), 0)

    def test_styles_css_served(self) -> None:
        status, _ = self._get("/styles.css")
        self.assertEqual(status, 200)

    def test_static_module_and_traversal_blocked(self) -> None:
        status, body = self._get("/src/state/store.js")
        self.assertEqual(status, 200)
        self.assertIn(b"export const state", body)
        bad_status, _ = self._get("/src/../../core/dataset_workspace.py")
        self.assertEqual(bad_status, 404)

    # ---------- 无依赖 GET 端点 ----------
    def test_ai_status_returns_all_service_snapshots(self) -> None:
        status, data = self._get_json("/api/ai/status")
        self.assertEqual(status, 200)
        self.assertTrue(data["ok"])
        for key in ("service", "api_service", "ollama_service", "batch", "image_process", "export"):
            self.assertIn(key, data)

    def test_prompt_templates_returns_list(self) -> None:
        status, data = self._get_json("/api/prompt-templates")
        self.assertEqual(status, 200)
        self.assertTrue(data["ok"])
        self.assertIsInstance(data["templates"], list)
        self.assertGreaterEqual(len(data["templates"]), 4)

    def test_ai_options_returns_defaults(self) -> None:
        status, data = self._get_json("/api/ai/options")
        self.assertEqual(status, 200)
        self.assertTrue(data["ok"])
        self.assertEqual(data["default_local_model"], "qwen3.5-4b")
        self.assertIn("default_ollama_url", data)

    def test_workspace_summary_when_empty(self) -> None:
        status, data = self._get_json("/api/workspace")
        self.assertEqual(status, 200)
        self.assertTrue(data["ok"])
        self.assertIn("workspace", data)

    def test_export_status(self) -> None:
        status, data = self._get_json("/api/export/status")
        self.assertEqual(status, 200)
        self.assertTrue(data["ok"])

    def test_image_process_status(self) -> None:
        status, data = self._get_json("/api/images/process/status")
        self.assertEqual(status, 200)
        self.assertTrue(data["ok"])

    # ---------- 错误处理 ----------
    def test_unknown_route_returns_404(self) -> None:
        status, data = self._get_json("/api/nonexistent-endpoint")
        self.assertEqual(status, 404)
        self.assertFalse(data["ok"])
        self.assertIn("error", data)

    def test_item_get_missing_name_returns_400(self) -> None:
        status, data = self._get_json("/api/item")
        self.assertEqual(status, 400)
        self.assertFalse(data["ok"])

    def test_item_get_nonexistent_returns_404(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            self._open_workspace(self._make_dataset(tmp, count=1))
            status, _ = self._get_json("/api/item?name=does_not_exist")
            self.assertEqual(status, 404)

    # ---------- 工作区与汽车设计流程 ----------
    def test_workspace_open_returns_summary(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ws = self._open_workspace(self._make_dataset(tmp, count=3))
            self.assertEqual(ws["counts"]["all"], 3)

    def test_workspace_rescan_preserves_items(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            self._open_workspace(self._make_dataset(tmp, count=2))
            status, data = self._post_json("/api/workspace/rescan", {})
            self.assertEqual(status, 200)
            self.assertEqual(data["workspace"]["counts"]["all"], 2)

    def test_workspace_merge_appends_items(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            d1 = self._make_dataset(str(Path(tmp) / "a"), count=1)
            d2 = self._make_dataset(str(Path(tmp) / "b"), count=2)
            self._open_workspace(d1)
            status, data = self._post_json("/api/workspace/merge", {"result_dir": d2})
            self.assertEqual(status, 200)
            self.assertEqual(data["merged"], 2)
            self.assertEqual(data["workspace"]["counts"]["all"], 3)

    def test_items_list_after_open(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            self._open_workspace(self._make_dataset(tmp, count=2))
            status, data = self._get_json("/api/items")
            self.assertEqual(status, 200)
            self.assertEqual(len(data["items"]), 2)
            self.assertIn("facets", data)

    def test_item_get_returns_detail(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            self._open_workspace(self._make_dataset(tmp, count=1))
            status, data = self._get_json("/api/item?name=item_0")
            self.assertEqual(status, 200)
            self.assertEqual(data["item"]["text"], "caption 0")
            self.assertIn("automotive", data["item"])

    def test_item_save_text_persists_and_clears(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            self._open_workspace(self._make_dataset(tmp, count=1))
            status, data = self._post_json("/api/item/save", {"name": "item_0", "text": "updated caption"})
            self.assertEqual(status, 200)
            self.assertEqual(data["item"]["text"], "updated caption")
            status2, data2 = self._post_json("/api/item/save", {"name": "item_0", "text": ""})
            self.assertEqual(status2, 200)
            self.assertEqual(data2["item"]["text"], "")

    def test_items_filter_missing_txt(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            d = self._make_dataset(tmp, count=2)
            (Path(d) / "item_1.txt").unlink()
            self._open_workspace(d)
            status, data = self._get_json("/api/items?filter=no_txt")
            self.assertEqual(status, 200)
            self.assertEqual(len(data["items"]), 1)
            self.assertEqual(data["items"][0]["name"], "item_1")

    def test_image_missing_returns_404(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            self._open_workspace(self._make_dataset(tmp, count=1))
            status, _ = self._get("/api/image?role=result&name=nonexistent")
            self.assertEqual(status, 404)


if __name__ == "__main__":
    unittest.main()
