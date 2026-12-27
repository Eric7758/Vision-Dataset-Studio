# Vision Dataset Studio · Automotive Edition

面向**汽车设计领域**（外观造型、内饰座舱、CMF 材质、局部细节、草图转效果图与改型对比）的极简、高效、非破坏性视觉数据集标注、整理与质检工作台。

产品与工程设计文档见 `docs/design/`：
- [01_PRD.md](docs/design/01_PRD.md) — 产品需求文档与双轨数据模型
- [02_DESIGN_SYSTEM.md](docs/design/02_DESIGN_SYSTEM.md) — Studio Dark / Light 视觉与交互规范
- [03_ARCHITECTURE.md](docs/design/03_ARCHITECTURE.md) — 统一 FastAPI 架构与零构建前端方案

---

## 核心功能

### 四大工作模式（单页无刷新）
1. **整理（Gallery & Triage，`G`）**
   - 左侧可折叠分面筛选：评审状态（已通过/待审/已剔除/缺标注/分辨率异常）+ 领域 / 设计阶段 / 视角 / 车型 / 光影 / 子目录实时计数
   - 缩略图灯箱（`S/M/L` 密度切换）、悬浮快捷 `✓ 通过 / ✕ 剔除`、`Shift` 连选、`⌘A` 全选、双击进入精标
   - 仅在选中条目时浮现底部批量操作栏：批量审核、赋属性、合成 Caption、本地推测、短语增删改、批量 AI 标注
2. **标注（Annotate Workbench，`D`）**
   - 左栏胶片队列 + 中央影棚画布（**单图 / 卷帘对比 / 并排 / 多图**，支持滚轮缩放平移与按住 `Space` 瞬时对比控制图）
   - 右栏汽车设计双轨精标：单选/多选结构化属性芯片、设计备注、一键 **合成 EN / 合成中文 / 改型指令**、**本地推测 / AI JSON 识别**
   - 防丢焦点自动保存 Caption 编辑器、短语芯片、全局高频词库浮层、翻译与可自定义快捷短语
3. **洞察（Dataset Audit，`A`）**
   - 完备度 KPI（总数、通过率、Caption 覆盖率、结构化率、缺失与分辨率异常）
   - 视角 / 设计阶段 / 车型 / 宽高比分布均衡条形图（点击条形即跳转筛选）
   - **64-bit dHash 近似重复图像聚类**，支持可调阈值扫描与“保留建议主图，剔除其余”
   - Caption 质量体检（缺失、过短、重复文本组、高频短语）
4. **交付（Pipeline & Export，`E`）**
   - 非破坏性 Lanczos 缩放裁切工作集与批量控制图尺寸对齐
   - 导出格式：`Paired 目录`（ai-toolkit / Kohya）、`JSONL + 图像`（Diffusers / VLM）、`仅结构化清单`
   - 支持导出范围筛选（全部 / 仅已通过 / 已通过+待审）及 Trigger Word 自动去重注入

### 全局工具
- **工作区与项目抽屉（`⌘O`）**：支持加载 0–3 路控制图目录、目录浏览、追加合并、恢复排除项、项目版本快照与回滚，以及一键 **体验汽车设计示例集**（内置 7 对 1280×720 汽车设计样本，位于 `samples/automotive_demo/`）。
- **AI 引擎与模板抽屉（`⌘I`）**：支持 OpenAI 兼容 API、Ollama 与本地 Qwen3.5 三通道，内置 5 个汽车设计 Prompt 模板。
- **命令面板（`⌘K`）** 与 **快捷键速查（`?`）**，支持 **Studio Dark（默认）/ Studio Light** 中性色准影棚双主题。

---

## 快速启动

```bash
# 安装基础依赖（可选：./install.sh --with-qwen）
./install.sh

# 启动统一 Web 服务（默认 http://127.0.0.1:8100）
./start.sh
```

或直接使用已安装依赖的 Python 环境：

```bash
python3 web_server.py --host 127.0.0.1 --port 8100
```

打开浏览器访问 `http://127.0.0.1:8100`，点击 **「体验汽车设计示例集」** 即可完整体验卷帘对比、属性标注、dHash 去重与导出流程。

---

## 常用快捷键

| 快捷键 | 功能 |
| --- | --- |
| `G` / `D` / `A` / `E` | 切换 整理 / 标注 / 洞察 / 交付 |
| `←` / `→` 或 `J` / `K` | 上一张 / 下一张 |
| `P` / `X` / `U` | 通过 / 剔除 / 重置待审 |
| `1` – `5` | 评分 1–5 星 |
| `Space`（按住） | 瞬时对比控制图 1 |
| `0` | 重置缩放 |
| `[` / `]` | 折叠左侧栏 / 右侧精标栏 |
| `⌘O` / `⌘I` / `⌘K` | 工作区抽屉 / AI 抽屉 / 命令面板 |
| `⌘S` / `⌘Enter` | 保存 Caption / AI 标注当前 |
| `?` / `Esc` | 快捷键速查 / 关闭浮层或停止任务 |

---

## 架构概览

```text
core/
  automotive_taxonomy.py   # 汽车设计双语分类、Caption 编译、规则推测与 AI JSON 解析
  dataset_audit.py         # 数据集分布审计与 64-bit dHash 感知去重聚类
  sample_dataset.py        # 内置汽车设计示例集加载器
  dataset_workspace.py     # 工作区门面（含 annotations 非破坏性持久化与同步）
  dataset_projects.py      # 版本化项目快照（保存/恢复结构化标注）
  dataset_exporter.py      # Paired / JSONL / Manifest 导出 + Trigger Word + 状态筛选
  dataset_image_processor.py · prompt_templates.py
server/
  app.py                   # 统一 FastAPI 主应用（API + WS + 静态资源托管）
  web_server.py            # Uvicorn CLI 启动入口
  thumbnails.py            # 线程安全 LRU 缩略图缓存（EXIF 校正 + Alpha 保留）
  routers/                 # workspace / items / batch / automotive / ai / projects / export ...
frontend/                  # 零构建原生 ES Module + 模块化 Vanilla CSS（离线本地字体）
samples/automotive_demo/   # 7 对汽车设计结果图与对齐草图控制图
```

---

## 测试与校验

```bash
python3 -m unittest discover -s tests -p "test_*.py" -v
ruff check core server captioning tests
find frontend -name '*.js' -exec node --check {} +
```
