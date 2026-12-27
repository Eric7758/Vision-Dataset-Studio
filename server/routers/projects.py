"""项目管理端点。"""
from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, Depends
from fastapi.responses import Response
from pydantic import BaseModel

from core.dataset_paths import cleanup_tmp, is_relative_to
from core.dataset_projects import ProjectStore
from core.dataset_workspace import DatasetWorkspace
from server.dependencies import (
    get_active_project_id,
    get_project_store,
    get_workspace,
    set_active_project,
)

router = APIRouter()


class ProjectSaveRequest(BaseModel):
    name: str = ""
    overwrite_id: str = ""
    control_count: int | None = None
    ui_state: dict = {}
    commit_message: str = ""
    profile: dict | None = None
    tags: list[str] | None = None


class ProjectCreateRequest(BaseModel):
    name: str = ""
    control_count: int | None = None
    ui_state: dict = {}
    profile: dict | None = None
    tags: list[str] = []


class ProjectProfileRequest(BaseModel):
    id: str = ""
    name: str | None = None
    tags: list[str] | None = None
    profile: dict = {}


class ProjectOpenRequest(BaseModel):
    id: str = ""


class ProjectRenameRequest(BaseModel):
    id: str = ""
    name: str = ""
    tags: list[str] = []


class ProjectTagsRequest(BaseModel):
    tags: list[str] = []


class ProjectTagRenameRequest(BaseModel):
    old: str = ""
    name: str = ""


class ProjectDeleteRequest(BaseModel):
    id: str = ""


class ProjectUiStateRequest(BaseModel):
    id: str = ""
    ui_state: dict = {}


class ProjectVersionRequest(BaseModel):
    id: str = ""
    commit: str = ""


class ProjectVersionForkRequest(BaseModel):
    id: str = ""
    commit: str = ""
    name: str = ""


class ProjectVersionRenameRequest(BaseModel):
    id: str = ""
    commit: str = ""
    name: str = ""


class TmpCleanupRequest(BaseModel):
    max_age_hours: int = 48


def _restore_workspace_annotations(ws: DatasetWorkspace, workspace_info: dict) -> dict:
    """将项目快照中保存的结构化标注（含 focal_crop）完整恢复到当前内存工作区。"""
    items = workspace_info.get("items", []) if isinstance(workspace_info.get("items"), list) else []
    saved_annotations = workspace_info.get("annotations", {}) if isinstance(workspace_info.get("annotations"), dict) else {}
    if not saved_annotations and items:
        saved_annotations = {
            str(it.get("name", "")): {
                "status": it.get("status", "pending"),
                "rating": it.get("rating", 0),
                "automotive": it.get("automotive", {}),
                "focal_crop": it.get("focal_crop"),
            }
            for it in items
            if isinstance(it, dict) and it.get("name") and ("status" in it or "automotive" in it or "focal_crop" in it)
        }
    if saved_annotations:
        changed = False
        for ann_name, ann_val in saved_annotations.items():
            if ann_name in ws.file_names and isinstance(ann_val, dict):
                crop_arg = ann_val.get("focal_crop") if "focal_crop" in ann_val else ...
                ws.save_annotation(
                    ann_name,
                    status=ann_val.get("status"),
                    rating=ann_val.get("rating"),
                    automotive=ann_val.get("automotive"),
                    focal_crop=crop_arg,
                    merge=False,
                    persist=False,
                )
                changed = True
        if changed:
            ws._save_workspace_state()
    return ws.get_workspace_summary()


@router.get("/projects")
def list_projects(store: ProjectStore = Depends(get_project_store)):
    return {"ok": True, "projects": store.list_projects()}


@router.get("/projects/tags")
def list_project_tags(store: ProjectStore = Depends(get_project_store)):
    return {"ok": True, "tags": store.list_project_tags()}


@router.post("/projects/tags")
def save_project_tags(req: ProjectTagsRequest, store: ProjectStore = Depends(get_project_store)):
    return {"ok": True, "tags": store.save_project_tags(req.tags)}


@router.post("/projects/tags/rename")
def rename_project_tag(req: ProjectTagRenameRequest, store: ProjectStore = Depends(get_project_store)):
    return {"ok": True, "tags": store.rename_project_tag(req.old, req.name)}


@router.get("/projects/detail")
def project_detail(id: str = "", store: ProjectStore = Depends(get_project_store)):
    return {"ok": True, **store.get_project(id)}


@router.get("/projects/thumbnail")
def project_thumbnail(id: str = "", store: ProjectStore = Depends(get_project_store)):
    detail = store.get_project(id)
    project_dir = Path(detail["path"]).resolve()
    thumb = str(detail["project"].get("thumbnail", "") or "")
    if not thumb:
        raise FileNotFoundError("Project has no thumbnail.")
    path = (project_dir / thumb).resolve()
    if not is_relative_to(path, project_dir) or not path.is_file():
        raise FileNotFoundError("Project thumbnail not found.")
    return Response(content=path.read_bytes(), media_type="image/png")


@router.get("/projects/preview")
def project_preview(id: str = "", index: int = 0, store: ProjectStore = Depends(get_project_store)):
    from server.thumbnails import get_or_render_thumbnail

    detail = store.get_project(id)
    project_dir = Path(detail["path"]).resolve()
    thumbs = detail["project"].get("preview_thumbs")
    rel = ""
    if isinstance(thumbs, list) and thumbs:
        safe_idx = max(0, min(len(thumbs) - 1, int(index or 0)))
        rel = str(thumbs[safe_idx] or "")
    if not rel:
        rel = str(detail["project"].get("thumbnail", "") or "")
    if not rel:
        raise FileNotFoundError("Project has no preview thumbnail.")
    path = (project_dir / rel).resolve()
    if not is_relative_to(path, project_dir) or not path.is_file():
        raise FileNotFoundError("Project preview not found.")
    payload, media_type = get_or_render_thumbnail(path, width=320, height=200)
    return Response(content=payload, media_type=media_type, headers={"Cache-Control": "public, max-age=300"})


@router.post("/projects/save")
def save_project(req: ProjectSaveRequest, ws: DatasetWorkspace = Depends(get_workspace), store: ProjectStore = Depends(get_project_store)):
    result = store.save_project(
        name=req.name,
        workspace=ws,
        overwrite_id=req.overwrite_id,
        control_count=req.control_count,
        ui_state=req.ui_state,
        commit_message=req.commit_message,
        profile=req.profile,
        tags=req.tags,
    )
    workspace_info = result.get("workspace", {}) if isinstance(result.get("workspace"), dict) else {}
    dirs = workspace_info.get("dirs", {}) if isinstance(workspace_info.get("dirs"), dict) else {}
    settings = workspace_info.get("settings", {}) if isinstance(workspace_info.get("settings"), dict) else {}
    summary = ws.open_dirs(
        control1_dir=dirs.get("control1") or "",
        control2_dir=dirs.get("control2") or "",
        control3_dir=dirs.get("control3") or "",
        result_dir=dirs.get("result") or "",
        control_count=settings.get("control_count", result.get("project", {}).get("control_count", 1)),
        ignore_tokens=settings.get("ignore_tokens", []),
        load_state=False,
    )
    items = workspace_info.get("items", []) if isinstance(workspace_info.get("items"), list) else []
    aliases = {
        str(item.get("name", "") or ""): str(item.get("source_name", "") or "")
        for item in items if isinstance(item, dict) and item.get("name") and item.get("source_name")
    }
    if aliases:
        ws.apply_name_aliases(aliases)
    summary = _restore_workspace_annotations(ws, workspace_info)
    result["workspace"] = summary
    set_active_project(result.get("project", {}).get("id", ""))
    return {"ok": True, **result}


@router.post("/projects/create")
def create_project(req: ProjectCreateRequest, store: ProjectStore = Depends(get_project_store)):
    result = store.create_project(
        name=req.name,
        control_count=req.control_count,
        ui_state=req.ui_state,
        profile=req.profile,
        tags=req.tags,
    )
    return {"ok": True, **result}


@router.post("/projects/profile")
def update_project_profile(req: ProjectProfileRequest, store: ProjectStore = Depends(get_project_store)):
    project = store.update_project_profile(
        req.id,
        req.profile,
        name=req.name,
        tags=req.tags,
    )
    return {"ok": True, "project": project}


@router.post("/projects/open")
def open_project(req: ProjectOpenRequest, ws: DatasetWorkspace = Depends(get_workspace), store: ProjectStore = Depends(get_project_store)):
    detail = store.get_project(req.id)
    workspace_info = detail.get("workspace", {})
    dirs = workspace_info.get("dirs", {}) if isinstance(workspace_info.get("dirs"), dict) else {}
    settings = workspace_info.get("settings", {}) if isinstance(workspace_info.get("settings"), dict) else {}
    ws.open_dirs(
        control1_dir=dirs.get("control1") or "",
        control2_dir=dirs.get("control2") or "",
        control3_dir=dirs.get("control3") or "",
        result_dir=dirs.get("result") or "",
        control_count=settings.get("control_count", detail.get("project", {}).get("control_count", 1)),
        ignore_tokens=settings.get("ignore_tokens", []),
        load_state=False,
    )
    items = workspace_info.get("items", []) if isinstance(workspace_info.get("items"), list) else []
    aliases = {
        str(item.get("name", "") or ""): str(item.get("source_name", "") or "")
        for item in items if isinstance(item, dict) and item.get("name") and item.get("source_name")
    }
    if aliases:
        ws.apply_name_aliases(aliases)
    summary = _restore_workspace_annotations(ws, workspace_info)
    set_active_project(detail.get("project", {}).get("id", req.id))
    return {
        "ok": True,
        "workspace": summary,
        "project": detail.get("project", {}),
        "ui_state": workspace_info.get("ui_state", {}) if isinstance(workspace_info.get("ui_state"), dict) else {},
    }


@router.post("/projects/rename")
def rename_project(req: ProjectRenameRequest, store: ProjectStore = Depends(get_project_store)):
    old_id = req.id
    project = store.rename_project(old_id, req.name, req.tags)
    if get_active_project_id() == old_id:
        set_active_project(project.get("id", old_id))
    return {"ok": True, "project": project}


@router.post("/projects/fork")
def fork_project(req: ProjectRenameRequest, store: ProjectStore = Depends(get_project_store)):
    result = store.fork_project(req.id, req.name)
    return {"ok": True, **result}


@router.get("/projects/versions")
def project_versions(id: str = "", store: ProjectStore = Depends(get_project_store)):
    return {"ok": True, **store.list_versions(id)}


@router.get("/projects/versions/diff")
def project_version_diff(id: str = "", commit: str = "", store: ProjectStore = Depends(get_project_store)):
    return {"ok": True, **store.get_version_diff(id, commit)}


@router.post("/projects/versions/rollback")
def rollback_project_version(req: ProjectVersionRequest, ws: DatasetWorkspace = Depends(get_workspace), store: ProjectStore = Depends(get_project_store)):
    result = store.rollback_to_version(req.id, req.commit)
    workspace_info = result.get("workspace", {}) if isinstance(result.get("workspace"), dict) else {}
    dirs = workspace_info.get("dirs", {}) if isinstance(workspace_info.get("dirs"), dict) else {}
    settings = workspace_info.get("settings", {}) if isinstance(workspace_info.get("settings"), dict) else {}
    ws.open_dirs(
        control1_dir=dirs.get("control1") or "",
        control2_dir=dirs.get("control2") or "",
        control3_dir=dirs.get("control3") or "",
        result_dir=dirs.get("result") or "",
        control_count=settings.get("control_count", result.get("project", {}).get("control_count", 1)),
        ignore_tokens=settings.get("ignore_tokens", []),
        load_state=False,
    )
    items = workspace_info.get("items", []) if isinstance(workspace_info.get("items"), list) else []
    aliases = {
        str(item.get("name", "") or ""): str(item.get("source_name", "") or "")
        for item in items if isinstance(item, dict) and item.get("name") and item.get("source_name")
    }
    if aliases:
        ws.apply_name_aliases(aliases)
    summary = _restore_workspace_annotations(ws, workspace_info)
    set_active_project(result.get("project", {}).get("id", req.id))
    result["workspace"] = summary
    return {"ok": True, **result}


@router.post("/projects/versions/fork")
def fork_project_version(req: ProjectVersionForkRequest, store: ProjectStore = Depends(get_project_store)):
    result = store.fork_project_version(req.id, req.commit, req.name)
    return {"ok": True, **result}


@router.post("/projects/versions/rename")
def rename_project_version(req: ProjectVersionRenameRequest, store: ProjectStore = Depends(get_project_store)):
    result = store.rename_version(req.id, req.commit, req.name)
    return {"ok": True, **result}


@router.post("/projects/ui-state")
def update_ui_state(req: ProjectUiStateRequest, store: ProjectStore = Depends(get_project_store)):
    result = store.update_ui_state(req.id, req.ui_state)
    return {"ok": True, **result}


@router.post("/projects/delete")
def delete_project(req: ProjectDeleteRequest, store: ProjectStore = Depends(get_project_store)):
    deleted_id = req.id
    result = store.delete_project(deleted_id)
    if get_active_project_id() == deleted_id:
        set_active_project("")
    return {"ok": True, **result}


@router.post("/tmp/cleanup")
def tmp_cleanup(req: TmpCleanupRequest):
    result = cleanup_tmp(max_age_hours=req.max_age_hours)
    return {"ok": True, "cleanup": result}


@router.post("/trash/cleanup")
def trash_cleanup(store: ProjectStore = Depends(get_project_store)):
    result = store.cleanup_trash()
    return {"ok": True, "cleanup": result}
