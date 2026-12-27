# Vision Dataset Studio · Automotive Edition (v2.5)

面向**汽车设计领域**（外观造型、内饰座舱、CMF 材质、局部细节、草图转效果图与改型对比）的极简、高效、非破坏性视觉数据集标注、智能配对与光学质检工作台。

产品与工程设计文档见 `docs/design/`：
- [01_PRD.md](docs/design/01_PRD.md) — 产品需求文档与双轨数据模型（含 v2.5 智能配对与光学评审）
- [02_DESIGN_SYSTEM.md](docs/design/02_DESIGN_SYSTEM.md) — Studio Dark / Light 视觉与光学工具规范
- [03_ARCHITECTURE.md](docs/design/03_ARCHITECTURE.md) — 统一 FastAPI 架构、纯 Python 跨模态算法与零构建前端

---

## 核心功能

### 五大工作模式（单页无刷新）
1. **整理（Gallery & Triage，`G`）**
   - 左侧可折叠分面筛选：评审状态 + 领域 / 设计阶段 / 视角 / 车型 / 光影 / 子目录实时计数
   - 缩略图灯箱（`S/M/L` 密度切换）、悬浮快捷 `✓ 通过 / ✕ 剔除`、**卡片右下角草图透视微切换**、`CROP` 标记、`Shift` 连选、`⌘A` 全选、双击进入精标
   - 底部批量操作栏：批量审核（**支持 Undo/Redo**）、赋属性、合成 Caption 与批量改词均内置 **Before → After 实时 Diff 预览**
2. **配对（Pairing Studio，`M`）**
   - **零文件名依赖智能自动配对**：纯 Python/Pillow 无极性 HOG 轮廓方向直方图 + 移位 Sobel 边缘 NCC + 画幅比 + 匈牙利算法全局最优二分图匹配
   - 三栏动态 **SVG 贝塞尔连线**（按置信度着色并悬浮百分比药丸）、一键应用高置信度配对（≥75%）、支持左+右手动连线
   - 右侧 **实时青色 Sobel 轮廓叠影核验**、四维得分拆解与平移偏移提示
   - **已配对错配巡检**子视图：按对齐度升序暴露疑似错配，支持一键拆解为孤儿重配
3. **标注（Optical Annotate Workbench，`D`）**
   - 胶片队列 + 中央光学画布：**单图 / 卷帘 / 叠影 (`O`) / 并排 / 多图**
   - 光学评审工具条：**3× 实时光学放大镜 (`L`)**、**Alias 风格等照度斑马线 (`Z`)**、**暗部提亮 (+1.5EV)**、**比例参考线 (`R`)**、**非破坏性交互式配对裁切框 (`C`)**（导出与预处理同步裁切控制图与效果图）
   - 叠影模式支持青/琥珀/白轮廓色、透明度滑块与 **边缘差异热力图**
   - 右栏：**360° 影棚转台视角罗盘**、**CMF 漆面色卡与物理画质遥测**（点击色卡即追加英文漆面词至 Caption）、双语结构化属性、一键合成 EN/中文/改型指令、本地推测 / AI JSON 识别与防丢焦点自动保存
4. **洞察（Dataset Audit，`A`）**
   - **0–100 数据集训练就绪度评分环**、平均锐度与模糊预警
   - **360° 视角极坐标雷达与盲区检测**（自动以琥珀虚线标记 0 样本视角，点击跳转筛选）
   - 阶段 / 车型 / 宽高比分布条形图 + **64-bit dHash 近似重复图像聚类** + 模糊预警与 Caption 体检
5. **交付（Pipeline & Export，`E`）**
   - 非破坏性 Lanczos 缩放裁切（自动应用 `focal_crop`）与控制图尺寸对齐
   - 导出格式：`Paired 目录`、`JSONL + 图像`、`仅结构化清单`（Manifest 记录 `focal_crop`）

### 全局工具
- **Undo / Redo（`⌘Z` / `⇧⌘Z`）**：覆盖单条与批量状态审核、评分、属性切换、裁切框与 Caption 合成/短语追加。
- **工作区与项目抽屉（`⌘O`）**：支持 0–3 路控制图目录、项目快照与回滚，以及一键 **体验汽车设计示例集**（自动复制至独立会话目录，内置 11 项：7 组配对样本 + **2 组零文件名重叠的孤儿草图/渲染图**，不污染仓库源文件）。
- **AI 引擎与模板抽屉（`⌘I`）**、**命令面板（`⌘K`）**、**快捷键速查（`?`）** 与 **Studio Dark / Light** 双主题。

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

打开浏览器访问 `http://127.0.0.1:8100`，点击 **「体验汽车设计示例集」** 即可体验孤儿图零文件名自动配对、光学叠影与斑马线检测、CMF 色卡与 360° 盲区雷达。

---

## 常用快捷键

| 快捷键 | 功能 |
| --- | --- |
| `G` / `M` / `D` / `A` / `E` | 切换 整理 / 配对 / 标注 / 洞察 / 交付 |
| `O` / `Z` / `L` / `R` / `C` | 工作台：叠影 / 斑马线 / 3×放大镜 / 比例线 / 裁切框 |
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
  pair_matcher.py          # 无极性 HOG + 移位 Sobel NCC + 匈牙利全局最优自动配对与错配巡检
  image_telemetry.py       # CMF 漆面色卡 salience 提取、物理锐度/曝光遥测与单图就绪度
  dataset_audit.py         # 数据集就绪度评分、360° 视角雷达盲区与 64-bit dHash 去重聚类
  sample_dataset.py        # 独立会话副本示例集加载器（含 2 组无重叠文件名孤儿对）
  dataset_workspace.py     # 工作区门面（含 link/unlink 配对提交与 focal_crop 持久化）
  dataset_exporter.py      # Paired / JSONL / Manifest 导出（同步执行 focal_crop）
  dataset_image_processor.py · dataset_projects.py · prompt_templates.py
server/
  app.py                   # 统一 FastAPI 主应用（API + WS + 静态托管）
  routers/automotive.py    # 分类 / 审计 / 去重 / 配对 suggest·audit·apply·unlink / telemetry
frontend/                  # 零构建原生 ES Module + 模块化 Vanilla CSS（离线本地字体）
  src/components/          # turntableCompass.js · opticalCanvas.js · topbar · commandPalette ...
  src/views/               # galleryView · pairingView · workbenchView · auditView · pipelineView
samples/automotive_demo/   # 7 对已配对 + 2 对无关文件名孤儿草图/渲染图示例集
```

---

## 测试与校验

```bash
python3 -m unittest discover -s tests -p "test_*.py" -v
ruff check core server captioning tests
find frontend -name '*.js' -exec node --check {} +
```
