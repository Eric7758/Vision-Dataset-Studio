import { state } from "../state/store.js";

function modeHints() {
  if (state.mode === "workbench") {
    return `
      <span class="hint-item"><kbd class="kbd">J</kbd><kbd class="kbd">K</kbd> 切图</span>
      <span class="hint-item"><kbd class="kbd">P</kbd> 通过</span>
      <span class="hint-item"><kbd class="kbd">X</kbd> 剔除</span>
      <span class="hint-item hint-item-extra"><kbd class="kbd">Space</kbd> 对比草图</span>
      <span class="hint-item hint-item-extra"><kbd class="kbd">[</kbd><kbd class="kbd">]</kbd> 折叠栏</span>
    `;
  }
  if (state.mode === "gallery") {
    return `
      <span class="hint-item"><kbd class="kbd">Shift</kbd> 连选</span>
      <span class="hint-item"><kbd class="kbd">双击</kbd> 精标</span>
      <span class="hint-item hint-item-extra"><kbd class="kbd">⌘A</kbd> 全选</span>
    `;
  }
  return `<span class="hint-item"><kbd class="kbd">G</kbd> 整理 <kbd class="kbd">D</kbd> 标注 <kbd class="kbd">A</kbd> 洞察 <kbd class="kbd">E</kbd> 交付</span>`;
}

export function renderStatusbar() {
  const host = document.querySelector("#statusbar");
  if (!host) return;
  const c = state.workspace?.counts || {};
  const filtered = state.stats?.filtered ?? state.items.length;

  host.innerHTML = `
    <div class="statusbar-group">
      <span class="stat-item">总数 <strong>${c.all || 0}</strong></span>
      <span class="stat-item">当前筛出 <strong>${filtered}</strong></span>
      <span class="stat-item"><span class="status-dot approved"></span>通过 <strong>${c.approved || 0}</strong></span>
      <span class="stat-item"><span class="status-dot pending"></span>待审 <strong>${c.pending || 0}</strong></span>
      <span class="stat-item"><span class="status-dot rejected"></span>剔除 <strong>${c.rejected || 0}</strong></span>
      <span class="stat-item hint-item-extra">已标 <strong>${c.txt || 0}/${c.all || 0}</strong></span>
      ${c.excluded > 0 ? `<span class="stat-item">已排除 <strong>${c.excluded}</strong></span>` : ""}
    </div>
    <div class="statusbar-group">
      ${modeHints()}
      <span class="hint-item"><kbd class="kbd">⌘K</kbd> 命令</span>
      <span class="hint-item"><kbd class="kbd">?</kbd> 快捷键</span>
    </div>
  `;
}
