"""Vision Dataset Studio 统一 Web 服务启动入口。

所有路由与静态资源统一由 FastAPI (`server.app:app`) 承载，通过 Uvicorn 启动。
保留 `_render_thumbnail_bytes` 等兼容导出供既有测试直接引用。
"""

from __future__ import annotations

import argparse
import socket
import sys
import threading
import time
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parent
BASE_DIR = SERVER_DIR.parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

from core.dataset_paths import cleanup_tmp, ensure_dataset_dirs
from server.app import app
from server.dependencies import CAPTION_CLIENT
from server.thumbnails import render_thumbnail_bytes as _render_thumbnail_bytes

__all__ = ["app", "main", "_render_thumbnail_bytes"]


def _tmp_cleanup_loop(interval_seconds: int = 24 * 60 * 60) -> None:
    while True:
        time.sleep(interval_seconds)
        try:
            cleanup_tmp()
        except Exception:
            pass


def _get_bind_urls(host: str, port: int) -> list[str]:
    urls = [f"http://127.0.0.1:{port}"]
    if host in {"0.0.0.0", "::"}:
        try:
            hostname = socket.gethostname()
            local_ip = socket.gethostbyname(hostname)
            if local_ip and not local_ip.startswith("127."):
                urls.append(f"http://{local_ip}:{port}")
        except Exception:
            pass
    elif host not in {"127.0.0.1", "localhost"}:
        urls.append(f"http://{host}:{port}")
    return urls


def main() -> None:
    import uvicorn

    parser = argparse.ArgumentParser(description="Vision Dataset Studio · Automotive Web GUI")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8100)
    args = parser.parse_args()

    ensure_dataset_dirs()
    cleanup_tmp()
    threading.Thread(target=_tmp_cleanup_loop, daemon=True).start()

    urls = _get_bind_urls(args.host, args.port)
    print("Vision Dataset Studio (Automotive Edition) is running.")
    for url in urls:
        print(f"  {url}")
    print("Press Ctrl+C to stop.")
    try:
        uvicorn.run(app, host=args.host, port=args.port, log_level="warning")
    except KeyboardInterrupt:
        pass
    finally:
        try:
            CAPTION_CLIENT.stop()
        except Exception:
            pass


if __name__ == "__main__":
    main()
