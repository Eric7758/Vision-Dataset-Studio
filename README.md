# Vision Dataset Studio · Automotive Edition (v3.0)

面向**汽车设计领域**（外观造型、内饰座舱、CMF 材质、局部细节、草图转效果图与改型对比）的极简、高效、非破坏性视觉数据集项目管理、智能配对与光学精标工作台。

产品与工程设计文档见 `docs/design/`：
- [01_PRD.md](docs/design/01_PRD.md) — 产品需求文档与双轨数据模型（含 v2.5 / v3.0 增补）
- [02_DESIGN_SYSTEM.md](docs/design/02_DESIGN_SYSTEM.md) — Studio Dark / Light 视觉、Contact Sheet 与光学规范
- [03_ARCHITECTURE.md](docs/design/03_ARCHITECTURE.md) — 统一 FastAPI 架构、Git 全保真版本快照、双分支配对与零构建前端

---

## 核心功能

### 六大工作模式（单页无刷新）
1. **项目库（Project Hub，`H`）**
   - 集中管理车型数据集项目：**2×2 Contact Sheet** 封面预览、车型代号（`vehicle_code`）、任务类型、目标模型、`trigger_word` 与标签筛选
   - 四维健康度进度条（通过 / 标注 / 属性 / 配对）+ `READY` 训练就绪度角标
   - 完整 **Git 版本时间线与 Diff 检查器**（支持条目级增删改与 `annotation_changed` 标记、里程碑标签重命名、从任意提交派生分支、全保真回滚含 `annotations` 与 `focal_crop`）
   - 顶栏常驻 **`提交版本*`（`⌘⇧S`）** 脏状态提示，一键提交里程碑版本
2. **整理（Gallery & Triage，`G`）**
   - 左侧可折叠分面筛选：评审状态 + 领域 / 设计阶段 / 视角 / 车型 / 光影 / 子目录实时计数
   - 缩略图灯箱（`S/M/L` 密度切换）、悬浮快捷 `✓ 通过 / ✕ 剔除`、**卡片草图透视微切换**、`CROP` 标记、`+ 导入图像`、`Shift` 连选、`⌘A` 全选、双击进入精标
   - 底部批量操作栏：批量审核（Undo/Redo）、赋属性、合成 Caption（自动预填项目 `trigger_word`）、**批量规范命名**与批量改词均内置 **Before → After 实时 Diff 预览**
3. **配对（Pairing Studio，`M`）**
   - **零文件名依赖双分支自动配对**：`32×20` 移位 Sobel 边缘 NCC + 无极性 HOG + **水平镜像双分支检测** + 匈牙利全局最优二分图匹配
   - **动态置信度阈值滑块（50%–90%）**、SVG 贝塞尔连线防重叠药丸（支持 **`⇄ 水平镜像`** 标记）与键盘 `↑/↓/Enter` 极速核验
   - 右侧三模式对齐核验：**叠影 / 卷帘 / 闪烁**，含 Top-3 备选结果、自动镜像翻转与位移补偿勾选
   - **已配对错配巡检**：自动标记低分或镜像错位，支持 **`一键镜像校正`** / **`应用偏移对齐`** 原位修复或拆解重配
4. **标注（Optical Annotate Workbench，`D`）**
   - 左栏胶片队列内置 **2px 三色评审进度条**与 **`全部 / 未审 / 缺标`** 快速过滤，配合工具栏 **`自动下张`** 极速连审
   - 中央光学画布：单图 / 卷帘 / 叠影 (`O`) / 并排 / 多图；**3× 光学放大镜 (`L`)**、**Alias 斑马线 (`Z`)**、**暗部提亮 (+1.5EV)**、**比例参考线 (`R`)**、**非破坏性配对裁切框 (`C`)**
   - 右栏：**360° 影棚转台视角罗盘**、**CMF 漆面色卡与物理画质遥测**、属性效率工具条（**`沿用上张 Alt+V` / `复制 ⇧C` / `粘贴 ⇧V` / `自定义预设`**）
   - Caption 精标区：**CLIP Token 预算条（`~N/77`）**、**Caption-Attribute 图文一致性 Linter**（触发词缺失、视角冲突、重复短语一键 Undo 修复）、语义着色短语芯片（点击置顶第 1 位）
5. **洞察（Dataset Audit，`A`）**
   - **0–100 数据集训练就绪度评分环**、**360° 视角极坐标雷达与盲区检测**、分布条形图、**64-bit dHash 去重聚类**与模糊预警
6. **交付（Pipeline & Export，`E`）**
   - 打开项目后自动预填导出名与 `trigger_word`，支持非破坏性 Lanczos 缩放裁切（同步应用 `focal_crop`）与 `Paired` / `JSONL` / `Manifest` 导出

### 全局工具
- **Undo / Redo（`⌘Z` / `⇧⌘Z`）**、**工作区抽屉（`⌘O`）**、**AI 引擎与模板抽屉（`⌘I`）**、**命令面板（`⌘K`）**、**快捷键速查（`?`）** 与 **Studio Dark / Light** 双主题。
- 内置 **体验汽车设计示例集**（13 项，自动复制至独立会话目录不污染仓库源文件：7 对已对齐样本 + **3 组零文件名重叠孤儿对，其中 1 组为水平镜像草图**）。

---

## 快速启动

```bash
./install.sh
./start.sh
```

或直接使用当前 Python 环境：

```bash
python3 web_server.py --host 127.0.0.1 --port 8100
```

打开浏览器访问 `http://127.0.0.1:8100`，点击 **「体验汽车设计示例集」** 即可体验双分支镜像自动配对、光学叠影与斑马线检测、图文 Linter、CLIP 预算条以及 Contact Sheet 项目中心与 Git Diff 时间线。

---

## 常用快捷键

| 快捷键 | 功能 |
| --- | --- |
| `H` / `G` / `M` / `D` / `A` / `E` | 切换 项目库 / 整理 / 配对 / 标注 / 洞察 / 交付 |
| `⌘⇧S` | 提交项目新版本 / 归档当前工作区 |
| `O` / `Z` / `L` / `R` / `C` | 工作台：叠影 / 斑马线 / 3×放大镜 / 比例线 / 裁切框 |
| `Alt+V` / `⇧C` / `⇧V` | 工作台：沿用上张非视角属性 / 复制 / 粘贴属性 |
| `↑` / `↓` / `Enter` | 配对台：切换配对 / 确认配对 |
| `⌘Z` / `⇧⌘Z` | 撤销 / 重做最近操作 |
| `←` / `→` 或 `J` / `K` | 上一张 / 下一张 |
| `P` / `X` / `U` | 通过 / 剔除 / 重置待审 |
| `1` – `5` | 评分 1–5 星 |
| `Space`（按住） | 瞬时对比控制图 1 |
| `0` / `[` / `]` | 重置缩放 / 折叠左栏 / 折叠右栏 |
| `⌘O` / `⌘I` / `⌘K` | 工作区抽屉 / AI 抽屉 / 命令面板 |
| `⌘S` / `⌘Enter` | 保存 Caption / AI 标注当前 |
| `?` / `Esc` | 快捷键速查 / 关闭浮层或停止任务 |

---

## 架构概览

```text
core/
  automotive_taxonomy.py   # 双语分类、focal_crop 归一化、Caption 编译、推测与 AI 解析
  pair_matcher.py          # 双分支镜像 HOG + 32×20 移位 Sobel NCC + 匈牙利匹配与错配巡检
  image_telemetry.py       # CMF 漆面色卡 salience 提取、物理锐度/曝光遥测与单图就绪度
  dataset_audit.py         # 数据集就绪度评分、360° 视角雷达盲区与 64-bit dHash 去重聚类
  dataset_projects.py      # 全保真 Git 版本库（state/annotations.json、档案、Diff、Preview）
  sample_dataset.py        # 独立会话副本示例集加载器（13 项，含 3 组孤儿对含镜像草图）
  dataset_workspace.py     # 工作区门面（含 link/transform/unlink 与 focal_crop 持久化）
  dataset_exporter.py      # Paired / JSONL / Manifest 导出（同步执行 focal_crop）
server/
  app.py                   # 统一 FastAPI 主应用（API + WS + 静态托管）
  routers/projects.py      # /projects/{save,open,profile,preview,versions/diff,rollback}
  routers/automotive.py    # 分类 / 审计 / 去重 / 配对 suggest·audit·apply·transform·unlink
frontend/                  # 零构建原生 ES Module + 模块化 Vanilla CSS（离线本地字体）
  src/components/          # captionLinter · turntableCompass · opticalCanvas · topbar ...
  src/views/               # projectsView · galleryView · pairingView · workbenchView · auditView · pipelineView
samples/automotive_demo/   # 7 对已配对 + 3 对无关文件名孤儿草图/渲染图（含 1 对镜像）
```

---

## 测试与校验

```bash
python3 -m unittest discover -s tests -p "test_*.py" -v
ruff check core server captioning tests
find frontend -name '*.js' -exec node --check {} +
```
