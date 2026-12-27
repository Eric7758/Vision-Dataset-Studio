import { escapeHtml, state } from "../state/store.js";
import { icons } from "./icons.js";
import { openModal } from "./modal.js";

export function openShortcutsModal() {
  const rows = [
    ["H", "切换至「项目库」项目中心"],
    ["G", "切换至「整理」灯箱"],
    ["M", "切换至「配对」视觉工作台"],
    ["D", "切换至「标注」精标工作台"],
    ["A", "切换至「洞察」质检"],
    ["E", "切换至「交付」导出"],
    ["⌘⇧S", "提交项目新版本（Git Commit）"],
    ["O / Z / L", "叠影 / 斑马线 / 3× 光学放大镜"],
    ["R / C", "比例参考线 / 非破坏性裁切框"],
    ["Alt+V", "工作台：沿用上一张非视角属性"],
    ["⇧C / ⇧V", "工作台：复制 / 粘贴汽车设计属性"],
    ["↑ / ↓ / Enter", "配对台：切换配对 / 确认配对"],
    ["← / → 或 J / K", "上一张 / 下一张"],
    ["P / X / U", "通过 / 剔除 / 待审"],
    ["1 – 5", "设置 1–5 星评分"],
    ["Space（按住）", "瞬时对比控制图 1"],
    ["⌘Z / ⇧⌘Z", "撤销 / 重做最近操作"],
    ["0", "画布适应窗口"],
    ["[ / ]", "折叠左侧栏 / 右侧精标栏"],
    ["⌘O / ⌘I / ⌘K", "工作区 / AI 引擎 / 命令面板"],
    ["⌘S / ⌘Enter", "立即保存 / AI 标注当前"],
    ["Esc", "关闭浮层 / 停止任务"],
  ];
  openModal({
    title: "键盘快捷键",
    showCancel: false,
    wide: true,
    bodyHtml: `
      <div class="shortcut-grid">
        ${rows.map(([k, desc]) => `
          <div class="shortcut-row">
            <span>${escapeHtml(desc)}</span>
            <kbd class="kbd">${escapeHtml(k)}</kbd>
          </div>
        `).join("")}
      </div>
    `,
  });
}

export function renderCommandPalette(actions) {
  const host = document.querySelector("#commandPaletteHost");
  if (!host) return;
  if (!state.paletteOpen) {
    host.innerHTML = "";
    return;
  }

  const commands = [
    { group: "导航", label: "项目库（Contact Sheet、档案与 Git 时间线）", key: "H", run: () => actions.setMode("projects") },
    { group: "导航", label: "整理（灯箱与分面筛选）", key: "G", run: () => actions.setMode("gallery") },
    { group: "导航", label: "配对（孤儿图双分支自动匹配与错配巡检）", key: "M", run: () => actions.setMode("pairing") },
    { group: "导航", label: "标注（精标、叠影、Linter 与光学检测）", key: "D", run: () => actions.setMode("workbench") },
    { group: "导航", label: "洞察（就绪度评分、360° 雷达与 dHash 去重）", key: "A", run: () => actions.setMode("audit") },
    { group: "导航", label: "交付（预处理与训练集导出）", key: "E", run: () => actions.setMode("pipeline") },
    { group: "项目与版本", label: "提交当前项目新版本 / 归档工作区", key: "⌘⇧S", run: () => actions.commitProjectVersion() },
    { group: "光学评审", label: "切换 Sobel 轮廓叠影模式", key: "O", run: () => actions.toggleOptical("overlay") },
    { group: "光学评审", label: "切换等照度斑马线（高光检测）", key: "Z", run: () => actions.toggleOptical("zebra") },
    { group: "光学评审", label: "切换 3× 光学放大镜", key: "L", run: () => actions.toggleOptical("loupe") },
    { group: "光学评审", label: "切换汽车比例参考线", key: "R", run: () => actions.toggleOptical("guides") },
    { group: "光学评审", label: "切换非破坏性配对裁切框", key: "C", run: () => actions.toggleOptical("cropMode") },
    { group: "编辑", label: "沿用上一张的非视角汽车属性", key: "Alt+V", run: () => actions.inheritPrevAutomotive() },
    { group: "编辑", label: "复制当前汽车设计属性", key: "⇧C", run: () => actions.copyCurrentAutomotive() },
    { group: "编辑", label: "粘贴汽车设计属性到当前条目", key: "⇧V", run: () => actions.pasteAutomotiveToCurrent() },
    { group: "编辑", label: "撤销最近操作", key: "⌘Z", run: () => actions.undo() },
    { group: "编辑", label: "重做操作", key: "⇧⌘Z", run: () => actions.redo() },
    { group: "工作区", label: "打开项目与本地目录抽屉", key: "⌘O", run: () => actions.openWorkspaceDrawer("dirs") },
    { group: "工作区", label: "查看历史项目与版本快照", key: "", run: () => actions.openWorkspaceDrawer("projects") },
    { group: "工作区", label: "体验汽车设计示例集（13 项，含 3 组孤儿含镜像草图）", key: "", run: () => actions.loadDemo() },
    { group: "工作区", label: "重扫当前工作区目录", key: "", run: () => actions.rescanWorkspace() },
    { group: "效率与 AI", label: "打开 AI 引擎与 Prompt 模板", key: "⌘I", run: () => actions.openAiDrawer() },
    { group: "效率与 AI", label: "AI 标注当前条目", key: "⌘↵", run: () => actions.captionCurrent() },
    { group: "效率与 AI", label: "AI 结构化识别当前汽车属性", key: "", run: () => actions.aiExtractCurrent() },
    { group: "效率与 AI", label: "全集本地规则推测汽车属性", key: "", run: () => actions.batchInferAll() },
    { group: "快捷筛选", label: "筛选：缺失标注（no_txt）", key: "", run: () => actions.quickFilter({ filter: "no_txt" }) },
    { group: "快捷筛选", label: "筛选：仅看已通过", key: "", run: () => actions.quickFilter({ filter: "approved" }) },
    { group: "快捷筛选", label: "筛选：分辨率异常", key: "", run: () => actions.quickFilter({ filter: "res_mismatch" }) },
    { group: "快捷筛选", label: "清除全部筛选", key: "", run: () => actions.resetFilters() },
    { group: "外观", label: `切换影棚主题（当前：${state.theme === "dark" ? "暗色" : "亮色"}）`, key: "", run: () => actions.toggleTheme() },
    { group: "帮助", label: "查看快捷键速查表", key: "?", run: () => openShortcutsModal() },
  ];

  let activeIdx = 0;
  let filtered = [...commands];

  const backdrop = document.createElement("div");
  backdrop.className = "palette-backdrop";
  backdrop.innerHTML = `
    <div class="palette-panel" role="dialog" aria-modal="true" aria-label="命令面板">
      <div class="palette-input-wrap">
        <span style="color:var(--text-muted)">${icons.search(15)}</span>
        <input class="palette-input" id="paletteSearchInput" placeholder="输入命令、视图或筛选关键词…" autocomplete="off" />
        <kbd class="kbd">ESC</kbd>
      </div>
      <div class="palette-list" id="paletteList"></div>
    </div>
  `;

  const close = () => {
    state.paletteOpen = false;
    host.innerHTML = "";
  };

  const renderList = () => {
    const listEl = backdrop.querySelector("#paletteList");
    if (!listEl) return;
    if (!filtered.length) {
      listEl.innerHTML = `<div style="padding:24px;text-align:center;color:var(--text-muted);font-size:12px">未找到匹配命令</div>`;
      return;
    }
    let lastGroup = "";
    listEl.innerHTML = filtered.map((cmd, idx) => {
      const header = cmd.group !== lastGroup ? `<div class="palette-group-label">${escapeHtml(cmd.group)}</div>` : "";
      lastGroup = cmd.group;
      return `${header}
        <button class="palette-item ${idx === activeIdx ? "active" : ""}" type="button" data-idx="${idx}">
          <span class="palette-item-left">${escapeHtml(cmd.label)}</span>
          ${cmd.key ? `<kbd class="kbd">${escapeHtml(cmd.key)}</kbd>` : ""}
        </button>
      `;
    }).join("");
    listEl.querySelectorAll(".palette-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cmd = filtered[Number(btn.dataset.idx)];
        close();
        if (cmd) cmd.run();
      });
    });
  };

  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });

  host.innerHTML = "";
  host.appendChild(backdrop);
  renderList();

  const input = backdrop.querySelector("#paletteSearchInput");
  if (input) {
    input.focus();
    input.addEventListener("input", () => {
      const q = input.value.trim().toLowerCase();
      filtered = q ? commands.filter((c) => c.label.toLowerCase().includes(q) || c.group.toLowerCase().includes(q)) : [...commands];
      activeIdx = 0;
      renderList();
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        activeIdx = Math.min(filtered.length - 1, activeIdx + 1);
        renderList();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        activeIdx = Math.max(0, activeIdx - 1);
        renderList();
      } else if (e.key === "Enter") {
        e.preventDefault();
        const cmd = filtered[activeIdx];
        close();
        if (cmd) cmd.run();
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    });
  }
}
