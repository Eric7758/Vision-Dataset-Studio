# 03 · 系统架构与重构方案（Architecture）

## 1. 架构目标

1. **单一服务真相**：合并原有 `ThreadingHTTPServer` 与 `FastAPI` 双实现为**统一 FastAPI + Uvicorn 后端**，消除全局单例分裂与路由漂移。
2. **领域模型内聚**：将汽车设计分类体系、双语 Caption 编译、本地规则推测、AI 结构化提取、dHash 去重与分布审计全部沉淀为纯 Python 核心模块，与 Web 框架解耦，易于单元测试。
3. **100% 向后兼容**：保留 `core/dataset_workspace.py`、`core/dataset_projects.py`、`core/dataset_exporter.py` 的既有公共接口与返回值契约，确保已有项目数据与回归测试平滑衔接。
4. **零构建极简前端**：原生 ES Module + 模块化 Vanilla CSS，无需 Node 编译或 Vite 打包，直接由 FastAPI 静态路由托管，`./start.sh` / `python3 web_server.py` 开箱即用。

## 2. 总体架构图

```text
┌───────────────────────────────────────────────────────────────────┐
│               Browser (Zero-Build ES Modules + Vanilla CSS)       │
│  Topbar │ Statusbar │ Gallery │ Workbench │ Audit │ Pipeline      │
│  Drawers: Workspace/Projects (⌘O) · AI Engines (⌘I) · Palette (⌘K)│
└─────────────────────────────┬─────────────────────────────────────┘
                              │ HTTP /api/v1/* + WebSocket /api/v1/ws
┌─────────────────────────────▼─────────────────────────────────────┐
│                     Unified FastAPI + Uvicorn                     │
│  server/app.py (static + SPA + error handlers + /api/* 404 guard) │
│  server/web_server.py (CLI entry + _render_thumbnail_bytes compat)│
│  server/thumbnails.py (LRU cache + EXIF transpose + alpha-safe)   │
│  routers: workspace · items · batch · automotive · ai · caption   │
│           projects · image_process · export                       │
└─────────────────────────────┬─────────────────────────────────────┘
                              │
┌─────────────────────────────▼─────────────────────────────────────┐
│                      Core Domain Layer (core/)                    │
│  automotive_taxonomy.py  (schema / compile / infer / AI extract)  │
│  dataset_audit.py        (dHash dedup / facets / caption health)  │
│  sample_dataset.py       (bundled automotive demo loader)         │
│  dataset_workspace.py    (facade over state/scanner/items/batch)  │
│  dataset_projects.py     (versioned snapshots incl. annotations)  │
│  dataset_exporter.py     (paired / jsonl / manifest + trigger)    │
│  dataset_image_processor.py · prompt_templates.py                 │
└───────────────────────────────────────────────────────────────────┘
```

## 3. 核心数据流与持久化

- **工作区状态（非破坏性）**：`WorkspaceState` 新增 `annotations: dict[str, dict]`，持久化在 `datasets/workspaces/<workspace_key>.json` 的 `"annotations"` 字段下；读取旧版本 JSON 时自动回退为空字典，零迁移报错。
- **条目标识同步**：在 `rename_item`、`clone_item`、`apply_name_aliases`、`delete_item`、`move_item_to_folder`、`batch_rename_items`、`trash_item_files` 中同步迁移/克隆/清理 `annotations` 键。
- **项目版本快照**：`ProjectStore.save_project` 将 `status`、`rating`、`automotive` 同步写入 `workspace.json` 的 `items` 与 `annotations` 字段，`open_project` 时完整恢复至工作区内存与界面。
- **实时任务状态**：后端保留 WebSocket `/api/v1/ws/ai` 状态广播（兼容轮询回退 `/api/v1/ai/status`），批量标注、预处理、导出进度统一推送到顶栏进度条与对应面板。

## 4. 关键 API 契约（增量新增）

所有端点同时挂载于 `/api/v1` 与 `/api`。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/automotive/taxonomy` | 返回汽车设计双语分类体系定义与合法状态列表 |
| `GET` | `/automotive/audit` | 返回数据集健康总览、分布占比、Caption 问题列表 |
| `GET` | `/automotive/duplicates` | 执行 dHash 感知哈希去重聚类，参数 `threshold` |
| `POST` | `/automotive/item/annotate` | 保存单条评审状态、星级与结构化汽车属性 |
| `POST` | `/automotive/item/compile-caption` | 从结构化属性合成 EN/CN Caption（可选写回） |
| `POST` | `/automotive/item/ai-extract` | 调用当前 AI 后端提取 JSON 结构化属性与 Caption |
| `POST` | `/automotive/batch/annotate` | 批量更新状态/评分/汽车属性（支持列表合并或覆盖） |
| `POST` | `/automotive/batch/compile-caption` | 批量从结构化属性合成 Caption |
| `POST` | `/automotive/batch/infer` | 批量基于本地中英文规则从文件名与文本推测属性 |
| `POST` | `/automotive/workspace/restore-excluded` | 恢复从导出集中排除的条目 |
| `POST` | `/automotive/workspace/load-demo` | 加载内置汽车设计示例集（`samples/automotive_demo`） |
| `POST` | `/item/swap-images` | 交换两个条目的指定角色图片 |

## 5. 前端目录结构

```text
frontend/
├── index.html                  # 极简语义壳层
├── app.js                      # 入口装配、全局事件与快捷键路由
├── styles.css                  # 模块化 CSS @import 入口
├── assets/
│   ├── favicon.png
│   ├── tai-logo.png
│   └── fonts/harmonyos-sans-sc/
└── src/
    ├── styles/
    │   ├── tokens.css          # Studio Dark & Light 变量与字体
    │   ├── base.css            # Reset、滚动条、原语控件
    │   ├── layout.css          # 顶栏、底栏、主区、抽屉框架
    │   ├── components.css      # Modal、Command Palette、Toast、Popover
    │   ├── gallery.css         # 整理模式（灯箱/分面/批量栏）
    │   ├── workbench.css       # 标注模式（胶片/画布/卷帘/精标栏）
    │   ├── audit.css           # 洞察模式（指标/分布条/去重卡）
    │   └── pipeline.css        # 交付模式（预处理/导出/日志）
    ├── api/client.js           # 统一 REST + WS 客户端
    ├── state/store.js          # 集中式响应式状态容器
    ├── components/
    │   ├── icons.js            # 统一 1.5px 线性 SVG 图标库
    │   ├── toast.js
    │   ├── modal.js
    │   ├── topbar.js
    │   ├── statusbar.js
    │   ├── commandPalette.js
    │   ├── workspaceDrawer.js
    │   └── aiDrawer.js
    └── views/
        ├── galleryView.js
        ├── workbenchView.js
        ├── auditView.js
        └── pipelineView.js
```

## 6. 性能与安全设计

- **缩略图缓存**：服务端内存 LRU（最多 512 项），键包含 `(path, mtime_ns, width, height)`，保留 PNG Alpha 并自动校正 EXIF 旋转。
- **输入防丢焦点**：Caption 编辑器与搜索输入采用局部 DOM 更新 + 防抖自动保存（450ms），输入期间绝不重建编辑区节点。
- **路径穿越防护**：所有静态文件路由与项目资源路由通过 `is_relative_to()` 严格校验绝对解析路径。
- **XSS 防护**：前端所有动态文件名、标签、Caption 与日志输出统一通过 `escapeHtml` 渲染。
- **路由兜底顺序**：`/api/v1` 和 `/api` 路由先挂载，紧接 `/api/{rest:path}` JSON 404 兜底，最后挂载前端静态路由。

## 7. v2.5 扩展模块与端点

- **纯 Python 跨模态配对 (`core/pair_matcher.py`)**：无极性 HOG（`6×4×8=192` 维）+ 移位 Sobel 边缘 NCC（`24×16`，`dx/dy ∈ [-2..2]`）+ 动态零文件名权重 + Kuhn-Munkres 全局最优二分图匹配 (`hungarian_max_weight`)。
- **CMF 漆面色卡与画质遥测 (`core/image_telemetry.py`)**：中央主体区域（`18–82% x`, `30–80% y`）12 色中位切分 + 饱和度显著性加权，映射至汽车 CMF 漆面色名与 `prompt_en`；计算锐度、对比度、高光/暗部裁切占比与单图就绪度（带 `(path, mtime_ns, size)` LRU 缓存）。
- **非破坏性配对裁切 (`focal_crop`)**：归一化 `{x, y, w, h}` 持久化于工作区 `annotations`，在 `dataset_exporter.export_dataset` 与 `dataset_image_processor`（缩放与批处理）中同步裁切 `result` 与 `control*`，并记录至 `manifest.json`。
- **示例集会话隔离 (`core/sample_dataset.py`)**：加载内置示例集时自动复制至 `TMP_DIR/automotive_demo_session`，确保演示配对/编辑不污染仓库源文件。
- **新增 API 路由（`/api/v1/automotive/*` 与 `/api/automotive/*`）**：
  - `GET /pairing/suggest?role=control1&min_score=35`
  - `GET /pairing/audit?role=control1`
  - `POST /pairing/apply` · `POST /pairing/unlink`
  - `GET /item/telemetry?name=...`
  - `POST /item/annotate` 新增 `focal_crop` 与 `focal_crop_set` 字段
- **新增前端模块**：`components/turntableCompass.js`、`components/opticalCanvas.js`、`views/pairingView.js`、`styles/pairing.css` 以及 `store.js` 轻量级 Undo/Redo 栈。

## 8. v3.0 扩展架构与端点

- **全保真项目版本库 (`core/dataset_projects.py`)**：
  - `save_project` 将排序确定性（不含时间戳）的 `state/annotations.json` 纳入 Git 提交，保障无变更保存 `committed == False` 与精确的条目变更摘要契约。
  - 新增 `profile`（`vehicle_code`, `task_type`, `target_model`, `trigger_word`, `notes`）、`preview_thumbs[:4]` 与 `stats`（含 `readiness_score`）。
  - 新增 `update_project_profile`（原地更新档案/名称/标签，不触发冗余提交）与 `get_version_diff`（返回 `added`/`modified`/`deleted`/`annotation_changed`）。
  - `server/routers/projects.py` 通过 `_restore_workspace_annotations` 在 `save`、`open` 与 `rollback` 时完整恢复 `status`/`rating`/`automotive`/`focal_crop`。
- **新增项目端点**：`POST /projects/profile`、`GET /projects/preview?id=...&index=...`、`GET /projects/versions/diff?id=...&commit=...`。
- **双分支镜像配对与原位校正 (`core/pair_matcher.py` & `core/workspace_batch.py`)**：
  - 边缘图提升至 `32×20`（`max_shift=3`），并计算 `ImageOps.mirror` 分支指纹；当 `mirror_score > normal_score + 6.0 and mirror_score >= 52.0` 时标记 `flipped=True`。
  - 修复 Pillow 14 `Image.getdata()` 弃用警告，统一采用 `get_flattened_data()` 回退。
  - `POST /automotive/pairing/apply` 支持 `flip_horizontal`、`align_shift`、`dx_pct`、`dy_pct`；新增 `POST /automotive/pairing/transform` 原位翻转/平移已配对控制图。
- **新增前端模块**：`styles/projects.css`、`components/captionLinter.js`、`views/projectsView.js`。
