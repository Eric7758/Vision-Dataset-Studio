import { escapeHtml, state } from "../state/store.js";
import { icons } from "./icons.js";
import { openModal } from "./modal.js";

export function openShortcutsModal() {
  const rows = [
    ["G", "切换至「整理」灯箱"],
    ["D", "切换至「标注」工作台"],
    ["A", "切换至「洞察」质检"],
    ["E", "切换至「交付」导出"],
    ["← / → 或 J / K", "上一张 / 下一张"],
    ["P", "审核通过当前条目"],
    ["X", "剔除当前条目"],
    ["U", "重置为待审"],
    ["1 – 5", "设置 1–5 星评分"],
    ["Space（按住）", "瞬时对比控制图 1"],
    ["0", "画布适应窗口"],
    ["[ / ]", "折叠左侧栏 / 右侧精标栏"],
    ["⌘O / Ctrl+O", "打开工作区与项目"],
    ["⌘I / Ctrl+I", "打开 AI 引擎与模板"],
    ["⌘K / Ctrl+K", "打开命令面板"],
    ["⌘S / Ctrl+S", "立即保存 Caption"],
    ["⌘Enter / Ctrl+Enter", "AI 标注当前条目"],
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
    { group: "导航", label: "整理（灯箱与分面筛选）", key: "G", run: () => actions.setMode("gallery") },
    { group: "导航", label: "标注（精标与卷帘对比）", key: "D", run: () => actions.setMode("workbench") },
    { group: "导航", label: "洞察（分布均衡与 dHash 去重）", key: "A", run: () => actions.setMode("audit") },
    { group: "导航", label: "交付（预处理与训练集导出）", key: "E", run: () => actions.setMode("pipeline") },
    { group: "工作区", label: "打开项目与本地目录抽屉", key: "⌘O", run: () => actions.openWorkspaceDrawer("dirs") },
    { group: "工作区", label: "查看历史项目与版本快照", key: "", run: () => actions.openWorkspaceDrawer("projects") },
    { group: "工作区", label: "体验汽车设计示例集（7 对草图/效果图）", key: "", run: () => actions.loadDemo() },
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
