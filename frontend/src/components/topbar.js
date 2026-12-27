import { activeAiModel, escapeHtml, state } from "../state/store.js";
import { icons } from "./icons.js";

function aiSummary() {
  const st = state.aiStatus || {};
  const batch = st.batch || {};
  const imgProc = st.image_process || {};
  const exp = st.export || {};
  if (batch.running) {
    return { busy: true, label: `AI ${batch.done || 0}/${batch.total || 0}`, pct: batch.total ? Math.round((batch.done / batch.total) * 100) : 0 };
  }
  if (imgProc.running) {
    return { busy: true, label: `预处理 ${imgProc.done || 0}/${imgProc.total || 0}`, pct: imgProc.progress_pct || 0 };
  }
  if (exp.running) {
    return { busy: true, label: `导出 ${exp.progress_pct || 0}%`, pct: exp.progress_pct || 0 };
  }
  return { busy: false, label: "", pct: 0 };
}

function backendLabel() {
  if (state.aiConfig.backend === "api") return "API";
  if (state.aiConfig.backend === "ollama") return "Ollama";
  return "Qwen";
}

function backendDotClass() {
  const st = state.aiStatus || {};
  if (state.aiConfig.backend === "local") {
    return st.service?.loaded ? "ready" : "idle";
  }
  if (state.aiConfig.backend === "api") {
    return state.aiConfig.apiKey && state.aiConfig.apiModel ? "ready" : "idle";
  }
  return state.aiConfig.ollamaModel ? "ready" : "idle";
}

export function renderTopbar(actions) {
  const host = document.querySelector("#topbar");
  if (!host) return;
  const wsName = state.activeProjectName
    || (state.workspace?.dirs?.result ? state.workspace.dirs.result.split(/[\\/]/).filter(Boolean).pop() : "")
    || "未打开工作区";
  const count = state.workspace?.counts?.all ?? 0;
  const oc = state.workspace?.counts?.orphan_controls ?? 0;
  const or = state.workspace?.counts?.orphan_results ?? 0;
  const orphanPairable = oc > 0 && or > 0 ? Math.min(oc, or) : 0;
  const prog = aiSummary();
  const model = activeAiModel();
  const shortModel = model ? model.split("/").pop().slice(0, 16) : "未配置";
  const canUndo = state.undoStack.length > 0;
  const canRedo = state.redoStack.length > 0;

  host.innerHTML = `
    <div class="topbar-left">
      <button class="brand-mark" type="button" id="brandBtn" title="Vision Dataset Studio · 汽车设计工作台">
        <img src="/assets/favicon.png" alt="VDS">
        <span class="brand-mark-text">VDS Auto</span>
      </button>
      <span class="topbar-divider"></span>
      <button class="workspace-pill" type="button" id="openWorkspaceBtn" title="项目与工作区目录 (⌘O)">
        ${icons.folder(13)}
        <span class="workspace-pill-name">${escapeHtml(wsName)}</span>
        ${count > 0 ? `<span class="mono" style="color:var(--text-muted);font-size:10px">${count}</span>` : ""}
      </button>
      <button class="topbar-proj-btn ${state.mode === "projects" ? "active" : ""}" type="button" id="openProjectsHubBtn" title="汽车设计项目中心 (H)">
        ${icons.briefcase(13)}<span>项目库</span>
      </button>
    </div>

    <div class="topbar-center">
      <nav class="mode-nav" aria-label="主工作模式">
        <button class="mode-tab ${state.mode === "gallery" ? "active" : ""}" data-mode="gallery" type="button" title="整理与筛选 (G)">
          ${icons.grid(13)}<span>整理</span>
        </button>
        <button class="mode-tab ${state.mode === "pairing" ? "active" : ""}" data-mode="pairing" type="button" title="智能视觉配对 (M)">
          ${icons.link(13)}<span>配对</span>
          ${orphanPairable > 0 ? `<span class="mode-tab-badge" title="检测到 ${orphanPairable} 组待配对孤儿图">${orphanPairable}</span>` : ""}
        </button>
        <button class="mode-tab ${state.mode === "workbench" ? "active" : ""}" data-mode="workbench" type="button" title="精标工作台 (D)">
          ${icons.annotate(13)}<span>标注</span>
        </button>
        <button class="mode-tab ${state.mode === "audit" ? "active" : ""}" data-mode="audit" type="button" title="数据质检与去重 (A)">
          ${icons.audit(13)}<span>洞察</span>
        </button>
        <button class="mode-tab ${state.mode === "pipeline" ? "active" : ""}" data-mode="pipeline" type="button" title="预处理与导出 (E)">
          ${icons.export(13)}<span>交付</span>
        </button>
      </nav>
    </div>

    <div class="topbar-right">
      ${state.activeProjectId ? `
        <button class="btn btn-sm ${state.projectDirty ? "btn-primary" : ""}" type="button" id="topbarCommitBtn" title="提交项目新版本 (⌘⇧S)">
          ${icons.save(12)}<span>${state.projectDirty ? "提交版本*" : "提交版本"}</span>
        </button>
      ` : ""}
      <div class="topbar-undo-group">
        <button class="icon-btn" type="button" id="topbarUndoBtn" title="${canUndo ? `撤销：${escapeHtml(state.undoStack[state.undoStack.length - 1].label)} (⌘Z)` : "无可撤销操作 (⌘Z)"}" ${canUndo ? "" : "disabled"}>${icons.undo(13)}</button>
        <button class="icon-btn" type="button" id="topbarRedoBtn" title="${canRedo ? `重做：${escapeHtml(state.redoStack[state.redoStack.length - 1].label)} (⇧⌘Z)` : "无可重做操作 (⇧⌘Z)"}" ${canRedo ? "" : "disabled"}>${icons.redo(13)}</button>
      </div>
      ${prog.busy ? `
        <div class="topbar-progress" title="后台任务运行中">
          <span>${escapeHtml(prog.label)}</span>
          <div class="topbar-progress-track"><div class="topbar-progress-bar" style="width:${prog.pct}%"></div></div>
        </div>
        <button class="icon-btn danger" type="button" id="topbarStopBtn" title="停止任务 (Esc)">${icons.stop(13)}</button>
      ` : `
        <button class="ai-pill" type="button" id="openAiDrawerBtn" title="AI 标注引擎与模板 (⌘I)">
          <span class="status-dot ${backendDotClass()}"></span>
          <span>${backendLabel()} · ${escapeHtml(shortModel)}</span>
        </button>
        <button class="icon-btn" type="button" id="topbarCaptionBtn" title="AI 标注当前 (⌘Enter)" ${!state.currentName ? "disabled" : ""}>${icons.spark(14)}</button>
      `}
      <button class="icon-btn" type="button" id="openPaletteBtn" title="命令面板 (⌘K)">${icons.command(14)}</button>
      <button class="icon-btn" type="button" id="toggleThemeBtn" title="切换暗/亮影棚主题">${state.theme === "dark" ? icons.sun(14) : icons.moon(14)}</button>
    </div>
  `;

  host.querySelector("#brandBtn")?.addEventListener("click", () => actions.setMode("gallery"));
  host.querySelector("#openWorkspaceBtn")?.addEventListener("click", () => actions.openWorkspaceDrawer());
  host.querySelector("#openProjectsHubBtn")?.addEventListener("click", () => actions.setMode("projects"));
  host.querySelector("#topbarCommitBtn")?.addEventListener("click", () => actions.commitProjectVersion());
  host.querySelectorAll("[data-mode]").forEach((btn) => {
    btn.addEventListener("click", () => actions.setMode(btn.dataset.mode));
  });
  host.querySelector("#topbarUndoBtn")?.addEventListener("click", () => actions.undo());
  host.querySelector("#topbarRedoBtn")?.addEventListener("click", () => actions.redo());
  host.querySelector("#openAiDrawerBtn")?.addEventListener("click", () => actions.openAiDrawer());
  host.querySelector("#topbarCaptionBtn")?.addEventListener("click", () => actions.captionCurrent());
  host.querySelector("#topbarStopBtn")?.addEventListener("click", () => actions.stopActiveJob());
  host.querySelector("#openPaletteBtn")?.addEventListener("click", () => actions.openPalette());
  host.querySelector("#toggleThemeBtn")?.addEventListener("click", () => actions.toggleTheme());
}
