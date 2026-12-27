"""导出相关端点。"""
from __future__ import annotations

from urllib.parse import quote

from fastapi import APIRouter, Depends
from fastapi.responses import Response
from pydantic import BaseModel

from core.dataset_exporter import export_dataset
from core.dataset_workspace import DatasetWorkspace
from server.dependencies import get_export_manager, get_workspace
from server.export_jobs import ExportManager

router = APIRouter()


class ExportStartRequest(BaseModel):
    names: list[str] | None = None
    format: str = "zip"
    output_dir: str = ""
    project_name: str = ""
    target_megapixels: float = 4.0
    multiple: int = 16
    process_images: bool = True
    include_controls: bool = True
    preserve_subfolders: bool = False
    export_style: str = "paired"
    trigger_word: str = ""
    status_filter: str = "all"


def _content_disposition(filename: str) -> str:
    fallback = (filename or "dataset.zip").encode("ascii", "ignore").decode("ascii").strip() or "dataset.zip"
    encoded = quote(filename or fallback)
    return f'attachment; filename="{fallback}"; filename*=UTF-8\'\'{encoded}'


@router.get("/export/status")
def export_status(mgr: ExportManager = Depends(get_export_manager)):
    return {"ok": True, "export": mgr.snapshot()}


@router.get("/export/download")
def export_download(mgr: ExportManager = Depends(get_export_manager)):
    path = mgr.download_path()
    return Response(
        content=path.read_bytes(),
        media_type="application/zip",
        headers={"Content-Disposition": _content_disposition(path.name)},
    )


@router.post("/export/start")
def export_start(req: ExportStartRequest, mgr: ExportManager = Depends(get_export_manager)):
    mgr.start(options={
        "names": req.names,
        "format": req.format,
        "output_dir": req.output_dir,
        "project_name": req.project_name,
        "target_megapixels": req.target_megapixels,
        "multiple": req.multiple,
        "process_images": req.process_images,
        "include_controls": req.include_controls,
        "preserve_subfolders": req.preserve_subfolders,
        "export_style": req.export_style,
        "trigger_word": req.trigger_word,
        "status_filter": req.status_filter,
    })
    return {"ok": True, "export": mgr.snapshot()}


@router.post("/export/stop")
def export_stop(mgr: ExportManager = Depends(get_export_manager)):
    mgr.stop()
    return {"ok": True, "export": mgr.snapshot()}


@router.post("/export/dataset")
def export_dataset_sync(req: ExportStartRequest, ws: DatasetWorkspace = Depends(get_workspace)):
    result = export_dataset(
        items=ws.get_export_items(req.names),
        output_format=req.format,
        output_dir=req.output_dir,
        project_name=req.project_name,
        target_megapixels=req.target_megapixels,
        multiple=req.multiple,
        process_images=req.process_images,
        include_controls=req.include_controls,
        control_count=ws.control_count,
        preserve_subfolders=req.preserve_subfolders,
        export_style=req.export_style,
        trigger_word=req.trigger_word,
        status_filter=req.status_filter,
    )
    if result["format"] == "zip":
        return Response(
            content=result["bytes"],
            media_type="application/zip",
            headers={"Content-Disposition": _content_disposition(result.get("filename", "dataset.zip"))},
        )
    return {"ok": True, "export": result}
