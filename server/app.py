"""Vision Dataset Studio · 统一 FastAPI 主应用。

提供完整 REST API (/api/v1 & /api 兼容前缀)、WebSocket 实时状态推送与零构建前端静态资源托管。
"""

from __future__ import annotations

import asyncio
import mimetypes
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

from core.dataset_paths import cleanup_tmp, ensure_dataset_dirs, is_relative_to
from server.routers import ai, automotive, batch, caption, export, image_process, items, projects, workspace

BASE_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = BASE_DIR / "frontend"
LAUNCHER_UI_DIR = BASE_DIR / "launcher" / "ui"

# Ensure consistent MIME types across platforms
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("font/ttf", ".ttf")
mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("image/svg+xml", ".svg")


@asynccontextmanager
async def _lifespan(app: FastAPI):
    ensure_dataset_dirs()
    cleanup_tmp()
    from server.routers.ai import _broadcast_snapshots

    task = asyncio.create_task(_broadcast_snapshots())
    try:
        yield
    finally:
        task.cancel()


app = FastAPI(
    title="Vision Dataset Studio · Automotive API",
    description="面向汽车设计领域的极简高效视觉数据集标注、整理与质检工作台",
    version="2.0.0",
    lifespan=_lifespan,
)


@app.exception_handler(FileNotFoundError)
async def file_not_found_handler(request: Request, exc: FileNotFoundError):
    return JSONResponse(status_code=404, content={"ok": False, "error": str(exc), "error_code": "not_found"})


@app.exception_handler(KeyError)
async def key_error_handler(request: Request, exc: KeyError):
    name = exc.args[0] if exc.args else ""
    return JSONResponse(status_code=404, content={"ok": False, "error": f"Item not found: {name}", "error_code": "not_found"})


@app.exception_handler(FileExistsError)
async def file_exists_handler(request: Request, exc: FileExistsError):
    return JSONResponse(status_code=409, content={"ok": False, "error": str(exc), "error_code": "already_exists"})


@app.exception_handler(ValueError)
async def value_error_handler(request: Request, exc: ValueError):
    return JSONResponse(status_code=400, content={"ok": False, "error": str(exc), "error_code": "invalid_request"})


@app.exception_handler(RuntimeError)
async def runtime_error_handler(request: Request, exc: RuntimeError):
    return JSONResponse(status_code=400, content={"ok": False, "error": str(exc), "error_code": "runtime_error"})


app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

for api_prefix in ("/api/v1", "/api"):
    app.include_router(workspace.router, prefix=api_prefix)
    app.include_router(items.router, prefix=api_prefix)
    app.include_router(batch.router, prefix=api_prefix)
    app.include_router(automotive.router, prefix=api_prefix)
    app.include_router(export.router, prefix=api_prefix)
    app.include_router(image_process.router, prefix=api_prefix)
    app.include_router(projects.router, prefix=api_prefix)
    app.include_router(ai.router, prefix=api_prefix)
    app.include_router(caption.router, prefix=api_prefix)


@app.get("/api/v1/health")
async def health():
    return {"ok": True, "status": "healthy", "edition": "automotive", "version": "2.0.0"}


@app.get("/api/health")
async def legacy_health():
    return {"ok": True, "status": "healthy", "edition": "automotive", "version": "2.0.0"}


@app.api_route("/api/{rest:path}", methods=["GET", "POST", "PUT", "DELETE", "PATCH"])
async def api_not_found(rest: str):
    return JSONResponse(
        status_code=404,
        content={"ok": False, "error": f"Unknown API route: /api/{rest}", "error_code": "not_found"},
    )


def _safe_file_response(base: Path, rel_path: str):
    target = (base / rel_path).resolve()
    if not is_relative_to(target, base.resolve()) or not target.is_file():
        return JSONResponse(status_code=404, content={"ok": False, "error": "File not found."})
    media_type, _ = mimetypes.guess_type(str(target))
    headers = {"Cache-Control": "no-cache"} if target.suffix in {".html", ".js", ".css"} else {"Cache-Control": "public, max-age=86400"}
    return FileResponse(path=target, media_type=media_type or "application/octet-stream", headers=headers)


@app.get("/")
@app.get("/index.html")
async def serve_index():
    return _safe_file_response(FRONTEND_DIR, "index.html")


@app.get("/app.js")
async def serve_app_js():
    return _safe_file_response(FRONTEND_DIR, "app.js")


@app.get("/styles.css")
async def serve_styles_css():
    return _safe_file_response(FRONTEND_DIR, "styles.css")


@app.get("/favicon.ico")
async def serve_favicon():
    return _safe_file_response(FRONTEND_DIR, "assets/favicon.png")


@app.get("/src/{file_path:path}")
async def serve_src(file_path: str):
    return _safe_file_response(FRONTEND_DIR / "src", file_path)


@app.get("/assets/{file_path:path}")
async def serve_assets(file_path: str):
    return _safe_file_response(FRONTEND_DIR / "assets", file_path)


@app.get("/launcher/{file_path:path}")
async def serve_launcher_ui(file_path: str):
    return _safe_file_response(LAUNCHER_UI_DIR, file_path)
