"""汽车设计领域专属 API 端点。"""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel

from captioning.api_caption_client import APICaptionClient
from captioning.caption_client import CaptionServiceClient
from captioning.ollama_caption_client import OllamaCaptionClient
from config.settings import DEFAULT_LOCAL_MODEL, DEFAULT_OLLAMA_URL
from core.automotive_taxonomy import (
    build_automotive_extract_prompt,
    get_taxonomy_payload,
    parse_automotive_ai_response,
)
from core.dataset_audit import build_dataset_audit, find_near_duplicates
from core.dataset_workspace import DatasetWorkspace
from core.sample_dataset import load_demo_workspace
from server.caption_workflow import caption_with_backend, collect_item_images
from server.dependencies import (
    get_api_caption_client,
    get_caption_client,
    get_image_process_manager,
    get_ollama_caption_client,
    get_workspace,
    touch_active_project_content,
)
from server.image_process_jobs import ImageProcessManager

router = APIRouter(prefix="/automotive")


class ItemAnnotateRequest(BaseModel):
    name: str = ""
    status: Optional[str] = None
    rating: Optional[int] = None
    automotive: Optional[dict] = None
    merge: bool = True
    merge_lists: bool = False


class ItemCompileCaptionRequest(BaseModel):
    name: str = ""
    lang: str = "en"
    trigger_word: str = ""
    mode: str = "natural"
    save: bool = True


class ItemAiExtractRequest(BaseModel):
    name: str = ""
    backend: str = "local"
    model: str = DEFAULT_LOCAL_MODEL
    lang: str = "en"
    max_tokens: int = 512
    thinking: bool = False
    api_base_url: str = ""
    api_key: str = ""
    ollama_base_url: str = DEFAULT_OLLAMA_URL
    save_caption: bool = True


class BatchAnnotateRequest(BaseModel):
    names: list[str] = []
    status: Optional[str] = None
    rating: Optional[int] = None
    automotive: Optional[dict] = None
    merge_lists: bool = True


class BatchCompileCaptionRequest(BaseModel):
    names: list[str] = []
    lang: str = "en"
    trigger_word: str = ""
    mode: str = "natural"
    overwrite_mode: str = "skip"


class BatchInferRequest(BaseModel):
    names: list[str] = []
    overwrite: bool = False


class RestoreExcludedRequest(BaseModel):
    names: list[str] | None = None


@router.get("/taxonomy")
def get_taxonomy():
    return {"ok": True, **get_taxonomy_payload()}


@router.get("/audit")
def get_audit(
    include_duplicates: bool = Query(False),
    threshold: int = Query(6, ge=0, le=20),
    ws: DatasetWorkspace = Depends(get_workspace),
):
    report = build_dataset_audit(
        ws,
        include_duplicates=include_duplicates,
        duplicate_threshold=threshold,
    )
    return {"ok": True, "audit": report}


@router.get("/duplicates")
def get_duplicates(
    threshold: int = Query(6, ge=0, le=20),
    ws: DatasetWorkspace = Depends(get_workspace),
):
    clusters = find_near_duplicates(ws, threshold=threshold)
    return {"ok": True, "threshold": threshold, "clusters": clusters}


@router.post("/item/annotate")
def annotate_item(req: ItemAnnotateRequest, ws: DatasetWorkspace = Depends(get_workspace)):
    if not req.name:
        raise ValueError("Missing item name.")
    item = ws.save_annotation(
        req.name,
        status=req.status,
        rating=req.rating,
        automotive=req.automotive,
        merge=req.merge,
        merge_lists=req.merge_lists,
    )
    touch_active_project_content()
    return {"ok": True, "item": item, "workspace": ws.get_workspace_summary()}


@router.post("/item/compile-caption")
def compile_caption(req: ItemCompileCaptionRequest, ws: DatasetWorkspace = Depends(get_workspace)):
    if not req.name:
        raise ValueError("Missing item name.")
    result = ws.compile_item_caption(
        req.name,
        lang=req.lang,
        trigger_word=req.trigger_word,
        mode=req.mode,
        save=req.save,
    )
    if req.save:
        touch_active_project_content()
    return {"ok": True, **result, "workspace": ws.get_workspace_summary()}


@router.post("/item/ai-extract")
def ai_extract(
    req: ItemAiExtractRequest,
    ws: DatasetWorkspace = Depends(get_workspace),
    local: CaptionServiceClient = Depends(get_caption_client),
    api: APICaptionClient = Depends(get_api_caption_client),
    ollama: OllamaCaptionClient = Depends(get_ollama_caption_client),
):
    if not req.name:
        raise ValueError("Missing item name.")
    item = ws.get_item(req.name)
    image_paths = collect_item_images(item, control_count=ws.control_count)
    if not image_paths:
        raise ValueError("No image found for this item.")

    has_controls = len(image_paths) > 1
    prompt = build_automotive_extract_prompt(has_controls=has_controls, lang=req.lang)
    raw = caption_with_backend(
        backend=req.backend,
        image_paths=image_paths,
        image_name=req.name,
        model=req.model,
        mode="natural",
        prompt=prompt,
        max_tokens=req.max_tokens,
        thinking=req.thinking,
        api_base_url=req.api_base_url,
        api_key=req.api_key,
        ollama_base_url=req.ollama_base_url,
        local_client=local,
        api_client=api,
        ollama_client=ollama,
    )
    parsed = parse_automotive_ai_response(raw)
    updated = ws.save_annotation(req.name, automotive=parsed["automotive"], merge=True, merge_lists=False)
    if req.save_caption and parsed.get("caption"):
        updated = ws.save_text(req.name, parsed["caption"])
    touch_active_project_content()
    return {
        "ok": True,
        "parsed": parsed["parsed"],
        "extracted": parsed["automotive"],
        "caption": parsed["caption"],
        "raw": raw,
        "item": updated,
        "workspace": ws.get_workspace_summary(),
    }


@router.post("/batch/annotate")
def batch_annotate(req: BatchAnnotateRequest, ws: DatasetWorkspace = Depends(get_workspace)):
    result = ws.batch_update_annotations(
        req.names,
        status=req.status,
        rating=req.rating,
        automotive=req.automotive,
        merge_lists=req.merge_lists,
    )
    touch_active_project_content()
    return {"ok": True, **result}


@router.post("/batch/compile-caption")
def batch_compile(req: BatchCompileCaptionRequest, ws: DatasetWorkspace = Depends(get_workspace)):
    result = ws.batch_compile_captions(
        req.names,
        lang=req.lang,
        trigger_word=req.trigger_word,
        mode=req.mode,
        overwrite_mode=req.overwrite_mode,
    )
    touch_active_project_content()
    return {"ok": True, **result}


@router.post("/batch/infer")
def batch_infer(req: BatchInferRequest, ws: DatasetWorkspace = Depends(get_workspace)):
    result = ws.batch_infer_annotations(req.names, overwrite=req.overwrite)
    touch_active_project_content()
    return {"ok": True, **result}


@router.post("/workspace/restore-excluded")
def restore_excluded(req: RestoreExcludedRequest, ws: DatasetWorkspace = Depends(get_workspace)):
    result = ws.restore_excluded(req.names)
    return {"ok": True, **result}


@router.post("/workspace/load-demo")
def load_demo(
    ws: DatasetWorkspace = Depends(get_workspace),
    img_mgr: ImageProcessManager = Depends(get_image_process_manager),
):
    summary = load_demo_workspace(ws)
    img_mgr.reset_if_idle()
    return {"ok": True, "workspace": summary}
