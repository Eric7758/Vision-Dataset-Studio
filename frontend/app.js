import { apiGet, apiPost, connectAiStatusSocket, exportDownloadUrl } from "./src/api/client.js";
import { activeAiModel, setTheme, state } from "./src/state/store.js";
import { renderTopbar } from "./src/components/topbar.js";
import { renderStatusbar } from "./src/components/statusbar.js";
import { renderWorkspaceDrawer } from "./src/components/workspaceDrawer.js";
import { renderAiDrawer } from "./src/components/aiDrawer.js";
import { openShortcutsModal, renderCommandPalette } from "./src/components/commandPalette.js";
import { toast } from "./src/components/toast.js";
import { renderGalleryView } from "./src/views/galleryView.js";
import { cleanupPairingEffects, confirmActivePairing, refreshPairingData, renderPairingView, stepPairingSelection } from "./src/views/pairingView.js";
import { cleanupOpticalEffects, flushCaptionSave, renderWorkbenchView, updateCanvasStageOnly } from "./src/views/workbenchView.js";
import { renderAuditView } from "./src/views/auditView.js";
import { renderPipelineView } from "./src/views/pipelineView.js";
import { openArchiveProjectModal, renderProjectsView } from "./src/views/projectsView.js";

let fallbackPollTimer = 0;
let lastExportDoneSig = "";
let lastBatchDoneSig = "";

function mainHost() {
  return document.querySelector("#mainRegion");
}

function renderActiveView() {
  const host = mainHost();
  if (!host) return;
  if (state.mode === "projects") renderProjectsView(host, actions);
  else if (state.mode === "gallery") renderGalleryView(host, actions);
  else if (state.mode === "pairing") renderPairingView(host, actions);
  else if (state.mode === "workbench") renderWorkbenchView(host, actions);
  else if (state.mode === "audit") renderAuditView(host, actions);
  else if (state.mode === "pipeline") renderPipelineView(host, actions);
  renderTopbar(actions);
  renderStatusbar();
}

function handleAiSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object") return;
  const prevBusy = Boolean(
    state.aiStatus?.batch?.running ||
    state.aiStatus?.image_process?.running ||
    state.aiStatus?.export?.running
  );
  state.aiStatus = snapshot;
  const nowBusy = Boolean(
    snapshot.batch?.running ||
    snapshot.image_process?.running ||
    snapshot.export?.running
  );

  renderTopbar(actions);
  if (state.mode === "pipeline" && (nowBusy || prevBusy)) {
    renderPipelineView(mainHost(), actions);
  }

  // Notify export completion & auto-trigger download for ZIP
  const exp = snapshot.export || {};
  const expSig = `${exp.status}:${exp.result?.path || ""}`;
  if (exp.status === "done" && expSig !== lastExportDoneSig) {
    lastExportDoneSig = expSig;
    toast(`导出完成：${exp.exported || 0} 项`, "ok");
    if (exp.result?.format === "zip") {
      const a = document.createElement("a");
      a.href = exportDownloadUrl();
      a.download = exp.result.filename || "dataset.zip";
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
  }

  // Refresh items after batch caption completes
  const batch = snapshot.batch || {};
  const batchSig = `${batch.status}:${batch.done || 0}:${batch.success || 0}`;
  if (prevBusy && !batch.running && batch.status === "done" && batchSig !== lastBatchDoneSig) {
    lastBatchDoneSig = batchSig;
    toast(`批量标注完成：成功 ${batch.success || 0}，失败 ${batch.failed || 0}`, batch.failed ? "warn" : "ok");
    actions.refreshItems();
  }
}

const actions = {
  refreshTopbar() {
    renderTopbar(actions);
  },

  pushUndo(entry) {
    if (!entry || typeof entry.undo !== "function" || typeof entry.redo !== "function") return;
    state.undoStack.push(entry);
    if (state.undoStack.length > 40) state.undoStack.shift();
    state.redoStack = [];
    renderTopbar(actions);
  },

  async undo() {
    if (!state.undoStack.length) {
      toast("没有可撤销的操作", "info", 1200);
      return;
    }
    const entry = state.undoStack.pop();
    try {
      await entry.undo();
      state.redoStack.push(entry);
      toast(`已撤销：${entry.label}`, "ok", 1400);
      renderTopbar(actions);
    } catch (err) {
      toast(`撤销失败：${err.message}`, "error");
    }
  },

  async redo() {
    if (!state.redoStack.length) {
      toast("没有可重做的操作", "info", 1200);
      return;
    }
    const entry = state.redoStack.pop();
    try {
      await entry.redo();
      state.undoStack.push(entry);
      toast(`已重做：${entry.label}`, "ok", 1400);
      renderTopbar(actions);
    } catch (err) {
      toast(`重做失败：${err.message}`, "error");
    }
  },

  toggleOptical(flag) {
    if (state.mode !== "workbench") {
      state.mode = "workbench";
    }
    if (flag === "overlay") {
      state.viewMode = state.viewMode === "overlay" ? "curtain" : "overlay";
      state.zoom = 1;
      state.panX = 0;
      state.panY = 0;
    } else if (flag in state.optical) {
      state.optical[flag] = !state.optical[flag];
    }
    renderActiveView();
  },

  async loadTelemetry(name) {
    if (!name) {
      state.telemetry = null;
      return;
    }
    try {
      const res = await apiGet("/automotive/item/telemetry", { name });
      if (state.currentName === name) {
        state.telemetry = res.telemetry || null;
        if (state.mode === "workbench") {
          const telBox = document.querySelector("#wbTelemetryHost");
          if (telBox) {
            const ev = new CustomEvent("vds:telemetry-updated");
            window.dispatchEvent(ev);
          }
        }
      }
    } catch {
      if (state.currentName === name) state.telemetry = null;
    }
  },

  async setMode(nextMode) {
    if (!["projects", "gallery", "pairing", "workbench", "audit", "pipeline"].includes(nextMode)) return;
    if (state.mode === "workbench" && nextMode !== "workbench") {
      await flushCaptionSave();
      cleanupOpticalEffects();
    }
    if (state.mode === "pairing" && nextMode !== "pairing") {
      cleanupPairingEffects();
    }
    state.mode = nextMode;
    if (nextMode === "projects") {
      await actions.refreshProjects();
    }
    if (nextMode === "workbench" && !state.currentItem && state.items.length) {
      await actions.selectItem(state.currentName || state.items[0].name, { skipRender: true });
    }
    if (nextMode === "workbench" && state.currentName) {
      actions.loadTelemetry(state.currentName);
    }
    if (nextMode === "pairing") {
      await refreshPairingData(state.pairing.role);
    }
    if (nextMode === "audit") {
      await actions.refreshAudit(false);
    }
    renderActiveView();
  },

  async openProject(pid) {
    if (!pid) return;
    try {
      const data = await apiPost("/projects/open", { id: pid });
      state.activeProjectId = data.project?.id || pid;
      state.activeProjectName = data.project?.name || "";
      state.activeProjectProfile = data.project?.profile || null;
      state.projectDirty = false;
      state.workspace = data.workspace;
      state.pairing.loaded = false;
      state.pairing.suggest = null;
      state.pairing.audit = null;
      state.pairing.selectedKey = "";
      state.audit = null;
      state.duplicates = null;
      state.undoStack = [];
      state.redoStack = [];
      state.imageVersion += 1;
      if (state.mode === "projects") state.mode = "gallery";
      await actions.refreshItems();
      toast(`已打开项目：${state.activeProjectName}`, "ok");
    } catch (err) {
      toast(err.message, "error");
    }
  },

  async commitProjectVersion() {
    await flushCaptionSave();
    openArchiveProjectModal(actions, { overwrite: Boolean(state.activeProjectId) });
  },

  copyCurrentAutomotive() {
    const item = state.currentItem;
    if (!item?.automotive) {
      toast("当前条目暂无可复制的属性", "info", 1200);
      return;
    }
    state.copiedAutomotive = structuredClone(item.automotive);
    toast("已复制汽车设计属性", "ok", 1200);
    if (state.mode === "workbench") renderWorkbenchView(mainHost(), actions);
  },

  async pasteAutomotiveToCurrent() {
    if (!state.copiedAutomotive || !state.currentName) {
      toast("剪贴板中暂无已复制的汽车属性", "info", 1200);
      return;
    }
    await actions.updateItemAnnotation(
      state.currentName,
      { automotive: structuredClone(state.copiedAutomotive) },
      { undoLabel: "粘贴汽车属性" }
    );
    toast("已粘贴汽车设计属性", "ok", 1200);
  },

  async inheritPrevAutomotive() {
    if (!state.currentName || !state.items.length) return;
    const idx = state.items.findIndex((x) => x.name === state.currentName);
    if (idx <= 0) {
      toast("当前已是第一张，无上一张可沿用", "info", 1200);
      return;
    }
    const prev = state.items[idx - 1];
    const pa = prev?.automotive || {};
    const patch = {
      domain: pa.domain || "",
      stage: pa.stage || "",
      body_type: pa.body_type || "",
      lighting: pa.lighting || "",
      style_tags: Array.isArray(pa.style_tags) ? [...pa.style_tags] : [],
      cmf_features: Array.isArray(pa.cmf_features) ? [...pa.cmf_features] : [],
      notes: pa.notes || "",
    };
    await actions.updateItemAnnotation(
      state.currentName,
      { automotive: patch },
      { undoLabel: "沿用上一张非视角属性" }
    );
    toast(`已沿用「${prev.name.split("/").pop()}」的非视角属性`, "ok", 1400);
  },

  async refreshItems() {
    try {
      const params = {
        ...state.filters,
        detail: "0",
        global_segments: "1",
      };
      const data = await apiGet("/items", params);
      state.workspace = data.workspace || state.workspace;
      state.items = data.items || [];
      state.stats = data.stats || {};
      state.facets = data.facets || {};
      if (Array.isArray(data.global_segments) && data.global_segments.length) {
        state.globalSegments = data.global_segments;
      }
      // Keep selection pruned to visible items
      const visibleSet = new Set(state.items.map((x) => x.name));
      state.selection.forEach((name) => {
        if (!visibleSet.has(name)) state.selection.delete(name);
      });
      if (state.currentName && !visibleSet.has(state.currentName)) {
        state.currentName = state.items[0]?.name || "";
        state.currentItem = null;
      } else if (!state.currentName && state.items.length) {
        state.currentName = state.items[0].name;
      }
      if (state.mode === "workbench" && state.currentName) {
        await actions.selectItem(state.currentName, { force: true, skipRender: true });
      } else {
        state.currentItem = null;
      }
      renderActiveView();
    } catch (err) {
      toast(err.message, "error");
    }
  },

  async selectItem(name, { force = false, skipRender = false } = {}) {
    if (!name) return;
    if (!force && state.currentName === name && state.currentItem) return;
    if (state.currentName && state.currentName !== name) {
      await flushCaptionSave();
    }
    state.currentName = name;
    state.translatedText = "";
    state.telemetry = null;
    state.zoom = 1;
    state.panX = 0;
    state.panY = 0;
    try {
      const data = await apiGet("/item", { name });
      state.currentItem = data.item;
      state.captionDraft = data.item.text || "";
      state.captionSaved = state.captionDraft;
      state.saveState = "idle";
      if (state.mode === "workbench") {
        actions.loadTelemetry(name);
      }
    } catch (err) {
      toast(err.message, "error");
    }
    if (!skipRender) renderActiveView();
  },

  async stepItem(delta) {
    if (!state.items.length) return;
    const idx = state.items.findIndex((x) => x.name === state.currentName);
    const nextIdx = Math.max(0, Math.min(state.items.length - 1, (idx < 0 ? 0 : idx) + delta));
    const target = state.items[nextIdx];
    if (target) await actions.selectItem(target.name);
  },

  async openInWorkbench(name) {
    state.mode = "workbench";
    await actions.selectItem(name, { force: true, skipRender: true });
    renderActiveView();
  },

  async setItemStatus(name, status) {
    const curIdx = state.items.findIndex((x) => x.name === name);
    await actions.updateItemAnnotation(name, { status });
    if (state.mode === "workbench" && state.autoAdvance && (status === "approved" || status === "rejected") && state.items.length > 1) {
      let nextTarget = null;
      for (let i = curIdx + 1; i < state.items.length; i++) {
        if ((state.items[i].status || "pending") === "pending") {
          nextTarget = state.items[i];
          break;
        }
      }
      if (!nextTarget) {
        nextTarget = state.items.find((x) => x.name !== name && (x.status || "pending") === "pending") || null;
      }
      if (nextTarget) {
        await actions.selectItem(nextTarget.name);
      } else {
        await actions.stepItem(1);
      }
    }
  },

  async updateItemAnnotation(name, patch, { silentRerender = false, recordUndo = true, undoLabel = "" } = {}) {
    const prevRow = state.items.find((x) => x.name === name);
    const prevItem = state.currentName === name ? state.currentItem : prevRow;
    const prevSnapshot = prevItem ? {
      status: prevItem.status || "pending",
      rating: Number(prevItem.rating || 0),
      automotive: prevItem.automotive ? structuredClone(prevItem.automotive) : null,
      focal_crop: prevItem.focal_crop ? structuredClone(prevItem.focal_crop) : null,
    } : null;

    try {
      const res = await apiPost("/automotive/item/annotate", { name, ...patch });
      if (state.workspace && res.workspace) state.workspace = res.workspace;
      if (state.activeProjectId) state.projectDirty = true;
      const row = state.items.find((x) => x.name === name);
      if (row) {
        row.status = res.item.status;
        row.rating = res.item.rating;
        row.automotive = res.item.automotive;
        row.focal_crop = res.item.focal_crop || null;
      }
      if (state.currentName === name) {
        state.currentItem = res.item;
      }
      if (recordUndo && prevSnapshot && !silentRerender) {
        const undoPatch = {};
        const redoPatch = { ...patch };
        if (patch.status !== undefined) undoPatch.status = prevSnapshot.status;
        if (patch.rating !== undefined) undoPatch.rating = prevSnapshot.rating;
        if (patch.automotive !== undefined && prevSnapshot.automotive) {
          undoPatch.automotive = {};
          Object.keys(patch.automotive).forEach((k) => {
            undoPatch.automotive[k] = prevSnapshot.automotive[k];
          });
        }
        if (patch.focal_crop_set) {
          undoPatch.focal_crop = prevSnapshot.focal_crop;
          undoPatch.focal_crop_set = true;
        }
        const label = undoLabel || (
          patch.status !== undefined ? "审核状态" :
          patch.rating !== undefined ? "星级评分" :
          patch.focal_crop_set ? "配对裁切框" : "设计属性"
        );
        actions.pushUndo({
          label,
          undo: () => actions.updateItemAnnotation(name, undoPatch, { recordUndo: false }),
          redo: () => actions.updateItemAnnotation(name, redoPatch, { recordUndo: false }),
        });
      }
      if (!silentRerender) renderActiveView();
      else {
        renderTopbar(actions);
        renderStatusbar();
      }
    } catch (err) {
      toast(err.message, "error");
    }
  },

  async refreshAudit(includeDuplicates = false) {
    if (!state.workspace?.counts?.all) {
      state.audit = null;
      return;
    }
    try {
      const data = await apiGet("/automotive/audit", {
        include_duplicates: includeDuplicates ? "true" : "false",
        threshold: state.dupThreshold,
      });
      state.audit = data.audit;
      if (includeDuplicates && Array.isArray(data.audit?.duplicates)) {
        state.duplicates = data.audit.duplicates;
      }
      if (state.mode === "audit") renderAuditView(mainHost(), actions);
    } catch (err) {
      toast(err.message, "error");
    }
  },

  async loadDemo() {
    try {
      toast("正在载入汽车设计示例集…", "info", 1600);
      const data = await apiPost("/automotive/workspace/load-demo", {});
      state.workspace = data.workspace;
      state.activeProjectId = "";
      state.activeProjectName = "Automotive Demo";
      state.activeProjectProfile = null;
      state.projectDirty = false;
      state.duplicates = null;
      state.audit = null;
      state.pairing.loaded = false;
      state.pairing.suggest = null;
      state.pairing.audit = null;
      state.pairing.selectedKey = "";
      state.undoStack = [];
      state.redoStack = [];
      actions.resetFilters(true);
      await actions.refreshItems();
      const oc = data.workspace?.counts?.orphan_controls || 0;
      toast(oc > 0 ? `已载入示例集（含 ${oc} 组待自动配对孤儿图）` : "已载入汽车设计示例集", "ok");
    } catch (err) {
      toast(err.message, "error");
    }
  },

  async rescanWorkspace() {
    try {
      const data = await apiPost("/workspace/rescan", {});
      state.workspace = data.workspace;
      state.imageVersion += 1;
      state.pairing.loaded = false;
      await actions.refreshItems();
      toast("工作区已重扫", "ok");
    } catch (err) {
      toast(err.message, "error");
    }
  },

  async refreshProjects() {
    try {
      const data = await apiGet("/projects");
      state.projects = data.projects || [];
    } catch {
      state.projects = [];
    }
  },

  quickFilter(partial) {
    state.filters = {
      filter: "all",
      status: "",
      domain: "",
      stage: "",
      viewpoint: "",
      body_type: "",
      lighting: "",
      feature: "",
      folder: "",
      tag: "",
      search_mode: "all",
      match_mode: "contains",
      sort_by: state.filters.sort_by || "name",
      ...partial,
    };
    state.mode = "gallery";
    actions.refreshItems();
  },

  resetFilters(silent = false) {
    state.filters = {
      filter: "all",
      status: "",
      domain: "",
      stage: "",
      viewpoint: "",
      body_type: "",
      lighting: "",
      feature: "",
      folder: "",
      tag: "",
      search_mode: "all",
      match_mode: "contains",
      sort_by: "name",
    };
    if (!silent) actions.refreshItems();
  },

  async captionCurrent() {
    if (!state.currentName) return;
    const cfg = state.aiConfig;
    const model = activeAiModel();
    if (cfg.backend !== "local" && !model) {
      toast("请先在 AI 抽屉 (⌘I) 中配置模型", "warn");
      actions.openAiDrawer();
      return;
    }
    try {
      toast("正在调用 AI 生成 Caption…", "info", 2000);
      const res = await apiPost("/ai/caption", {
        name: state.currentName,
        backend: cfg.backend,
        model,
        mode: cfg.mode,
        prompt: cfg.prompt,
        overwrite_mode: cfg.overwriteMode,
        max_tokens: cfg.maxTokens,
        thinking: cfg.thinking,
        api_base_url: cfg.apiBaseUrl,
        api_key: cfg.apiKey,
        ollama_base_url: cfg.ollamaBaseUrl,
      });
      if (res.item) {
        state.currentItem = res.item;
        state.captionDraft = res.item.text || "";
        state.captionSaved = state.captionDraft;
        state.saveState = "saved";
      }
      toast(res.skipped ? "已按策略跳过已有标注" : "AI 标注完成并保存", "ok");
      renderActiveView();
    } catch (err) {
      toast(`AI 标注失败：${err.message}`, "error");
    }
  },

  async aiExtractCurrent() {
    if (!state.currentName) return;
    const cfg = state.aiConfig;
    const model = activeAiModel();
    if (cfg.backend !== "local" && !model) {
      toast("请先在 AI 抽屉 (⌘I) 中配置模型", "warn");
      actions.openAiDrawer();
      return;
    }
    try {
      toast("正在调用 AI 识别汽车设计属性…", "info", 2200);
      const res = await apiPost("/automotive/item/ai-extract", {
        name: state.currentName,
        backend: cfg.backend,
        model,
        lang: "en",
        max_tokens: cfg.maxTokens,
        thinking: cfg.thinking,
        api_base_url: cfg.apiBaseUrl,
        api_key: cfg.apiKey,
        ollama_base_url: cfg.ollamaBaseUrl,
        save_caption: true,
      });
      state.currentItem = res.item;
      state.captionDraft = res.item.text || "";
      state.captionSaved = state.captionDraft;
      state.saveState = "saved";
      toast(res.parsed ? "已提取结构化属性并更新 Caption" : "已写回文本（AI 未返回标准 JSON）", res.parsed ? "ok" : "warn");
      renderActiveView();
    } catch (err) {
      toast(`AI 识别失败：${err.message}`, "error");
    }
  },

  async startBatchCaption(names) {
    const cfg = state.aiConfig;
    const model = activeAiModel();
    if (cfg.backend !== "local" && !model) {
      toast("请先在 AI 抽屉 (⌘I) 中配置模型", "warn");
      actions.openAiDrawer();
      return;
    }
    try {
      await apiPost("/ai/batch/start", {
        names: names?.length ? names : state.items.map((x) => x.name),
        backend: cfg.backend,
        model,
        mode: cfg.mode,
        prompt: cfg.prompt,
        overwrite_mode: cfg.overwriteMode,
        max_tokens: cfg.maxTokens,
        thinking: cfg.thinking,
        api_base_url: cfg.apiBaseUrl,
        api_key: cfg.apiKey,
        ollama_base_url: cfg.ollamaBaseUrl,
      });
      toast("已启动批量 AI 标注", "info");
      actions.pollAiNow();
    } catch (err) {
      toast(err.message, "error");
    }
  },

  async batchInferAll() {
    try {
      const res = await apiPost("/automotive/batch/infer", { names: [], overwrite: false });
      toast(`已为 ${res.changed} 项推测汽车属性`, "ok");
      await actions.refreshItems();
    } catch (err) {
      toast(err.message, "error");
    }
  },

  async stopActiveJob() {
    try {
      const st = state.aiStatus || {};
      if (st.batch?.running) await apiPost("/ai/batch/stop", {});
      else if (st.export?.running) await apiPost("/export/stop", {});
      toast("已请求停止任务", "warn");
      actions.pollAiNow();
    } catch (err) {
      toast(err.message, "error");
    }
  },

  async pollAiNow() {
    try {
      const data = await apiGet("/ai/status");
      handleAiSnapshot(data);
    } catch {
      // ignore transient errors
    }
  },

  openWorkspaceDrawer(tab = "dirs") {
    state.workspaceDrawerTab = tab;
    state.workspaceDrawerOpen = true;
    renderWorkspaceDrawer(actions);
  },

  openAiDrawer() {
    state.aiDrawerOpen = true;
    renderAiDrawer(actions);
  },

  openPalette() {
    state.paletteOpen = true;
    renderCommandPalette(actions);
  },

  toggleTheme() {
    setTheme(state.theme === "dark" ? "light" : "dark");
    renderTopbar(actions);
  },
};

function isEditableFocused() {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

function bindGlobalShortcuts() {
  window.addEventListener("keydown", async (e) => {
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();

    if (mod && key === "k") {
      e.preventDefault();
      state.paletteOpen = !state.paletteOpen;
      renderCommandPalette(actions);
      return;
    }
    if (mod && key === "o") {
      e.preventDefault();
      actions.openWorkspaceDrawer("dirs");
      return;
    }
    if (mod && key === "i") {
      e.preventDefault();
      actions.openAiDrawer();
      return;
    }
    if (mod && e.shiftKey && key === "s") {
      e.preventDefault();
      actions.commitProjectVersion();
      return;
    }
    if (mod && key === "s") {
      e.preventDefault();
      const ok = await flushCaptionSave();
      if (ok && state.mode === "workbench") toast("Caption 已保存", "ok", 1400);
      return;
    }
    if (mod && e.key === "Enter") {
      e.preventDefault();
      actions.captionCurrent();
      return;
    }
    if (e.key === "Escape") {
      if (state.paletteOpen) { state.paletteOpen = false; renderCommandPalette(actions); return; }
      if (state.workspaceDrawerOpen) { state.workspaceDrawerOpen = false; renderWorkspaceDrawer(actions); return; }
      if (state.aiDrawerOpen) { state.aiDrawerOpen = false; renderAiDrawer(actions); return; }
      if (state.aiStatus?.batch?.running || state.aiStatus?.export?.running) {
        actions.stopActiveJob();
      }
      return;
    }

    if (isEditableFocused()) return;

    if (mod && key === "z") {
      e.preventDefault();
      if (e.shiftKey) actions.redo();
      else actions.undo();
      return;
    }

    if (mod && key === "a" && state.mode === "gallery") {
      e.preventDefault();
      state.items.forEach((it) => state.selection.add(it.name));
      renderGalleryView(mainHost(), actions);
      return;
    }

    if (e.altKey && !mod && key === "v" && state.mode === "workbench") {
      e.preventDefault();
      actions.inheritPrevAutomotive();
      return;
    }
    if (!mod && !e.altKey && e.shiftKey && state.mode === "workbench") {
      if (key === "c") { e.preventDefault(); actions.copyCurrentAutomotive(); return; }
      if (key === "v") { e.preventDefault(); actions.pasteAutomotiveToCurrent(); return; }
    }

    if (mod || e.altKey) return;

    if (e.key === "?") {
      e.preventDefault();
      openShortcutsModal();
      return;
    }
    if (e.key === " ") {
      if (state.mode === "workbench" && state.currentItem?.exists?.control1 && !state.peekControl) {
        e.preventDefault();
        state.peekControl = true;
        updateCanvasStageOnly();
      }
      return;
    }

    if (state.mode === "pairing") {
      if (e.key === "ArrowUp") { e.preventDefault(); stepPairingSelection(-1, mainHost(), actions); return; }
      if (e.key === "ArrowDown") { e.preventDefault(); stepPairingSelection(1, mainHost(), actions); return; }
      if (e.key === "Enter") { e.preventDefault(); confirmActivePairing(); return; }
    }

    if (!e.shiftKey) {
      if (key === "h") { actions.setMode("projects"); return; }
      if (key === "g") { actions.setMode("gallery"); return; }
      if (key === "m") { actions.setMode("pairing"); return; }
      if (key === "d") { actions.setMode("workbench"); return; }
      if (key === "a") { actions.setMode("audit"); return; }
      if (key === "e") { actions.setMode("pipeline"); return; }

      if (state.mode === "workbench") {
        if (key === "o") { actions.toggleOptical("overlay"); return; }
        if (key === "z") { actions.toggleOptical("zebra"); return; }
        if (key === "l") { actions.toggleOptical("loupe"); return; }
        if (key === "r") { actions.toggleOptical("guides"); return; }
        if (key === "c") { actions.toggleOptical("cropMode"); return; }
      }

      if (e.key === "ArrowLeft" || key === "k") {
        if (state.mode === "workbench") actions.stepItem(-1);
        return;
      }
      if (e.key === "ArrowRight" || key === "j") {
        if (state.mode === "workbench") actions.stepItem(1);
        return;
      }
      if (key === "p" && state.currentName) {
        actions.setItemStatus(state.currentName, "approved");
        return;
      }
      if (key === "x" && state.currentName) {
        actions.setItemStatus(state.currentName, "rejected");
        return;
      }
      if (key === "u" && state.currentName) {
        actions.setItemStatus(state.currentName, "pending");
        return;
      }
    }
    if (["1", "2", "3", "4", "5"].includes(e.key) && state.currentName && state.mode === "workbench") {
      actions.updateItemAnnotation(state.currentName, { rating: Number(e.key) });
      return;
    }
    if (e.key === "0" && state.mode === "workbench") {
      state.zoom = 1; state.panX = 0; state.panY = 0; updateCanvasStageOnly();
      return;
    }
    if (e.key === "[") {
      if (state.mode === "gallery") state.facetCollapsed = !state.facetCollapsed;
      else if (state.mode === "workbench") state.filmCollapsed = !state.filmCollapsed;
      renderActiveView();
      return;
    }
    if (e.key === "]" && state.mode === "workbench") {
      state.inspectorCollapsed = !state.inspectorCollapsed;
      renderActiveView();
    }
  });

  window.addEventListener("keyup", (e) => {
    if (e.key === " " && state.peekControl) {
      state.peekControl = false;
      updateCanvasStageOnly();
    }
  });
}

async function bootstrap() {
  setTheme(state.theme);
  renderTopbar(actions);
  renderStatusbar();
  bindGlobalShortcuts();

  try {
    const [taxRes, wsRes, aiOptRes, aiStatRes, tplRes, projRes] = await Promise.allSettled([
      apiGet("/automotive/taxonomy"),
      apiGet("/workspace"),
      apiGet("/ai/options"),
      apiGet("/ai/status"),
      apiGet("/prompt-templates"),
      apiGet("/projects"),
    ]);

    if (taxRes.status === "fulfilled") {
      state.taxonomy = taxRes.value.taxonomy;
      state.statuses = taxRes.value.statuses || state.statuses;
      state.singleFields = taxRes.value.single_fields || state.singleFields;
      state.multiFields = taxRes.value.multi_fields || state.multiFields;
    }
    if (wsRes.status === "fulfilled") state.workspace = wsRes.value.workspace;
    if (aiOptRes.status === "fulfilled") {
      state.aiOptions = aiOptRes.value;
      if (!state.aiConfig.ollamaBaseUrl) state.aiConfig.ollamaBaseUrl = aiOptRes.value.default_ollama_url || "http://127.0.0.1:11434";
    }
    if (aiStatRes.status === "fulfilled") state.aiStatus = aiStatRes.value;
    if (tplRes.status === "fulfilled") state.promptTemplates = tplRes.value.templates || [];
    if (projRes.status === "fulfilled") state.projects = projRes.value.projects || [];

    if (state.workspace?.counts?.all > 0) {
      await actions.refreshItems();
    } else {
      renderActiveView();
    }
  } catch (err) {
    toast(`初始化失败：${err.message}`, "error");
    renderActiveView();
  }

  // Real-time status via WebSocket with smart polling fallback
  connectAiStatusSocket(
    (snap) => {
      if (fallbackPollTimer) {
        window.clearInterval(fallbackPollTimer);
        fallbackPollTimer = 0;
      }
      handleAiSnapshot(snap);
    },
    () => {
      if (fallbackPollTimer) return;
      fallbackPollTimer = window.setInterval(() => {
        const busy = state.aiStatus?.batch?.running || state.aiStatus?.image_process?.running || state.aiStatus?.export?.running;
        if (busy || state.mode === "pipeline") actions.pollAiNow();
      }, 2500);
    }
  );
}

bootstrap();
