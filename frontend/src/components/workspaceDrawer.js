import { apiGet, apiPost, projectThumbUrl } from "../api/client.js";
import { escapeHtml, state } from "../state/store.js";
import { icons } from "./icons.js";
import { openConfirmModal } from "./modal.js";
import { toast } from "./toast.js";
import { openArchiveProjectModal, openVersionTimelineModal } from "../views/projectsView.js";

let browserPath = "";
let browserParent = "";
let browserTarget = "result";
let browserItems = [];

export function renderWorkspaceDrawer(actions) {
  const host = document.querySelector("#workspaceDrawerHost");
  if (!host) return;
  if (!state.workspaceDrawerOpen) {
    host.innerHTML = "";
    return;
  }

  const dirs = state.workspace?.dirs || {};
  const settings = state.workspace?.settings || {};
  const controlCount = settings.control_count ?? 1;
  const ignoreTokens = Array.isArray(settings.ignore_tokens) ? settings.ignore_tokens.join(", ") : "";
  const excludedCount = state.workspace?.counts?.excluded || 0;

  host.innerHTML = `
    <div class="drawer-backdrop open" id="wsDrawerBackdrop">
      <aside class="drawer-panel" role="dialog" aria-modal="true" aria-label="工作区与项目">
        <div class="drawer-head">
          <h2>工作区与项目</h2>
          <button class="icon-btn" type="button" id="wsDrawerClose" aria-label="关闭">${icons.x(15)}</button>
        </div>
        <div class="drawer-tabs">
          <button class="drawer-tab ${state.workspaceDrawerTab === "dirs" ? "active" : ""}" data-tab="dirs" type="button">本地目录</button>
          <button class="drawer-tab ${state.workspaceDrawerTab === "projects" ? "active" : ""}" data-tab="projects" type="button">项目与版本 (${state.projects.length})</button>
        </div>
        <div class="drawer-body" id="wsDrawerBody">
          ${state.workspaceDrawerTab === "dirs" ? renderDirsTab(dirs, controlCount, ignoreTokens, excludedCount) : renderProjectsTab()}
        </div>
      </aside>
    </div>
  `;

  const close = () => {
    state.workspaceDrawerOpen = false;
    host.innerHTML = "";
  };

  host.querySelector("#wsDrawerBackdrop")?.addEventListener("click", (e) => {
    if (e.target.id === "wsDrawerBackdrop") close();
  });
  host.querySelector("#wsDrawerClose")?.addEventListener("click", close);
  host.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.workspaceDrawerTab = btn.dataset.tab;
      if (state.workspaceDrawerTab === "projects") {
        await actions.refreshProjects();
      }
      renderWorkspaceDrawer(actions);
    });
  });

  if (state.workspaceDrawerTab === "dirs") {
    bindDirsEvents(host, actions, close);
  } else {
    bindProjectsEvents(host, actions, close);
  }
}

function renderDirsTab(dirs, controlCount, ignoreTokens, excludedCount) {
  return `
    <div class="drawer-section">
      <div class="drawer-section-head">
        <h3>快速开始</h3>
        <button class="btn btn-primary btn-sm" type="button" id="wsLoadDemoBtn">${icons.spark(12)}<span>体验汽车设计示例集</span></button>
      </div>
      <p class="section-note">内置 13 项 1280×720 汽车设计示例（含 7 对已对齐草图/效果图 + 3 组命名无关的孤儿待配对，其中 1 组为水平镜像草图），用于即时体验跨模态自动配对、光学叠影与 dHash 去重。</p>
    </div>

    <div class="drawer-section">
      <div class="drawer-section-head">
        <h3>载入数据目录</h3>
        <div class="form-row">
          <button class="btn btn-sm" type="button" id="wsRescanBtn">${icons.refresh(12)}<span>重扫</span></button>
          ${excludedCount > 0 ? `<button class="btn btn-sm" type="button" id="wsRestoreExcludedBtn">恢复已排除 (${excludedCount})</button>` : ""}
        </div>
      </div>

      <div class="form-grid-2">
        <label class="field">
          <span>控制图数量</span>
          <select id="wsControlCount">
            <option value="0" ${controlCount === 0 ? "selected" : ""}>0 路（仅结果图）</option>
            <option value="1" ${controlCount === 1 ? "selected" : ""}>1 路（草图 / 线稿）</option>
            <option value="2" ${controlCount === 2 ? "selected" : ""}>2 路</option>
            <option value="3" ${controlCount === 3 ? "selected" : ""}>3 路</option>
          </select>
        </label>
        <label class="field">
          <span>匹配忽略词</span>
          <input id="wsIgnoreTokens" value="${escapeHtml(ignoreTokens)}" placeholder="_result, _edited" />
        </label>
      </div>

      <label class="field">
        <span>结果图目录（主目录 / 同名 .txt 所在位置）</span>
        <input id="wsResultDir" value="${escapeHtml(dirs.result || "")}" placeholder="/path/to/result 或 D:\\dataset\\result" />
      </label>
      <label class="field ${controlCount < 1 ? "hidden" : ""}" id="wsCtrl1Wrap">
        <span>控制图 1 目录</span>
        <input id="wsControl1Dir" value="${escapeHtml(dirs.control1 || "")}" placeholder="/path/to/control1" />
      </label>
      <label class="field ${controlCount < 2 ? "hidden" : ""}" id="wsCtrl2Wrap">
        <span>控制图 2 目录</span>
        <input id="wsControl2Dir" value="${escapeHtml(dirs.control2 || "")}" placeholder="/path/to/control2" />
      </label>
      <label class="field ${controlCount < 3 ? "hidden" : ""}" id="wsCtrl3Wrap">
        <span>控制图 3 目录</span>
        <input id="wsControl3Dir" value="${escapeHtml(dirs.control3 || "")}" placeholder="/path/to/control3" />
      </label>

      <div class="form-row">
        <button class="btn btn-primary" type="button" id="wsOpenBtn">加载工作区</button>
        <button class="btn" type="button" id="wsMergeBtn">追加合并到当前工作区</button>
      </div>
    </div>

    <div class="drawer-section">
      <div class="drawer-section-head">
        <h3>服务器目录浏览器</h3>
        <div class="segmented" id="wsBrowserTargetSeg">
          <button type="button" data-t="result" class="${browserTarget === "result" ? "active" : ""}">结果</button>
          <button type="button" data-t="control1" class="${browserTarget === "control1" ? "active" : ""}">控1</button>
          <button type="button" data-t="control2" class="${browserTarget === "control2" ? "active" : ""}">控2</button>
          <button type="button" data-t="control3" class="${browserTarget === "control3" ? "active" : ""}">控3</button>
        </div>
      </div>
      <div class="form-row">
        <input id="wsBrowseRoot" value="${escapeHtml(browserPath)}" placeholder="/home 或 D:\\dataset" style="flex:1;min-width:160px" />
        <button class="btn btn-sm" type="button" id="wsBrowseGoBtn">浏览</button>
        <button class="btn btn-sm" type="button" id="wsBrowseUpBtn" ${!browserParent ? "disabled" : ""}>上级</button>
        <button class="btn btn-sm" type="button" id="wsBrowseUseBtn" ${!browserPath ? "disabled" : ""}>填入</button>
      </div>
      <div class="dir-browser-list" id="wsBrowserList">
        ${browserItems.length
          ? browserItems.map((it) => `
            <button class="dir-item" type="button" data-path="${escapeHtml(it.path)}">
              <span class="dir-item-name">${icons.folder(13)}<span>${escapeHtml(it.name)}</span></span>
              <span class="mono" style="font-size:10px;color:var(--text-muted)">${it.image_count || 0} 图</span>
            </button>
          `).join("")
          : `<div style="padding:18px;text-align:center;color:var(--text-muted);font-size:12px">输入父目录并点击「浏览」</div>`}
      </div>
    </div>
  `;
}

function bindDirsEvents(host, actions, close) {
  const ccSel = host.querySelector("#wsControlCount");
  ccSel?.addEventListener("change", () => {
    const n = Number(ccSel.value);
    host.querySelector("#wsCtrl1Wrap")?.classList.toggle("hidden", n < 1);
    host.querySelector("#wsCtrl2Wrap")?.classList.toggle("hidden", n < 2);
    host.querySelector("#wsCtrl3Wrap")?.classList.toggle("hidden", n < 3);
  });

  host.querySelector("#wsLoadDemoBtn")?.addEventListener("click", async () => {
    await actions.loadDemo();
    close();
  });

  const payload = () => {
    const rawIgnore = host.querySelector("#wsIgnoreTokens")?.value || "";
    const ignore_tokens = rawIgnore.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean);
    return {
      control_count: Number(host.querySelector("#wsControlCount")?.value ?? 1),
      ignore_tokens,
      result_dir: host.querySelector("#wsResultDir")?.value?.trim() || "",
      control1_dir: host.querySelector("#wsControl1Dir")?.value?.trim() || "",
      control2_dir: host.querySelector("#wsControl2Dir")?.value?.trim() || "",
      control3_dir: host.querySelector("#wsControl3Dir")?.value?.trim() || "",
    };
  };

  host.querySelector("#wsOpenBtn")?.addEventListener("click", async () => {
    try {
      const data = await apiPost("/workspace/open", payload());
      state.workspace = data.workspace;
      state.activeProjectId = "";
      state.activeProjectName = "";
      state.activeProjectProfile = null;
      state.projectDirty = false;
      await actions.refreshItems();
      toast(`已加载工作区，共 ${data.workspace.counts.all} 项`, "ok");
      close();
    } catch (err) {
      toast(err.message, "error");
    }
  });

  host.querySelector("#wsMergeBtn")?.addEventListener("click", async () => {
    try {
      const p = payload();
      const data = await apiPost("/workspace/merge", p);
      state.workspace = data.workspace;
      await actions.refreshItems();
      toast(`已追加合并 ${data.merged || 0} 项`, "ok");
      close();
    } catch (err) {
      toast(err.message, "error");
    }
  });

  host.querySelector("#wsRescanBtn")?.addEventListener("click", async () => {
    await actions.rescanWorkspace();
    renderWorkspaceDrawer(actions);
  });

  host.querySelector("#wsRestoreExcludedBtn")?.addEventListener("click", async () => {
    try {
      const data = await apiPost("/automotive/workspace/restore-excluded", {});
      state.workspace = data.workspace;
      await actions.refreshItems();
      toast(`已恢复 ${data.restored} 条排除项`, "ok");
      renderWorkspaceDrawer(actions);
    } catch (err) {
      toast(err.message, "error");
    }
  });

  host.querySelectorAll("#wsBrowserTargetSeg button").forEach((btn) => {
    btn.addEventListener("click", () => {
      browserTarget = btn.dataset.t;
      host.querySelectorAll("#wsBrowserTargetSeg button").forEach((b) => b.classList.toggle("active", b === btn));
    });
  });

  const browse = async (targetPath) => {
    try {
      const data = await apiGet("/workspace/browse", { path: targetPath });
      browserPath = data.browser.path;
      browserParent = data.browser.parent;
      browserItems = data.browser.items || [];
      renderWorkspaceDrawer(actions);
    } catch (err) {
      toast(err.message, "error");
    }
  };

  host.querySelector("#wsBrowseGoBtn")?.addEventListener("click", () => {
    const val = host.querySelector("#wsBrowseRoot")?.value?.trim();
    if (val) browse(val);
  });
  host.querySelector("#wsBrowseUpBtn")?.addEventListener("click", () => {
    if (browserParent) browse(browserParent);
  });
  host.querySelector("#wsBrowseUseBtn")?.addEventListener("click", () => {
    if (!browserPath) return;
    const map = { result: "#wsResultDir", control1: "#wsControl1Dir", control2: "#wsControl2Dir", control3: "#wsControl3Dir" };
    const input = host.querySelector(map[browserTarget] || "#wsResultDir");
    if (input) {
      input.value = browserPath;
      toast(`已填入${browserTarget === "result" ? "结果图" : browserTarget}目录`, "ok");
    }
  });
  host.querySelectorAll(".dir-item").forEach((btn) => {
    btn.addEventListener("click", () => browse(btn.dataset.path));
  });
}

function renderProjectsTab() {
  return `
    <div class="drawer-section">
      <div class="drawer-section-head">
        <h3>当前工作区快照</h3>
        <div class="form-row">
          <button class="btn btn-primary btn-sm" type="button" id="wsSaveProjectBtn">${state.activeProjectId ? "提交新版本" : "归档为项目"}</button>
          <button class="btn btn-sm" type="button" id="wsRefreshProjectsBtn" title="刷新">${icons.refresh(12)}</button>
        </div>
      </div>
      <p class="section-note">项目以独立快照形式保存在本地，包含图像副本、Caption 文本、汽车结构化属性及非破坏性裁切框（<code>state/annotations.json</code>），支持 Git 版本对比与回滚。</p>
      <button class="btn btn-sm" type="button" id="wsOpenHubBtn" style="width:100%;justify-content:center;margin-top:6px">
        ${icons.briefcase(12)}<span>打开完整项目中心 (H)</span>
      </button>
    </div>

    <div class="drawer-section">
      <div class="project-list">
        ${state.projects.length ? state.projects.map((p) => `
          <div class="project-row ${p.id === state.activeProjectId ? "active" : ""}">
            <img class="project-thumb" src="${projectThumbUrl(p.id)}" alt="" onerror="this.style.visibility='hidden'">
            <div class="project-meta">
              <div class="project-name">${escapeHtml(p.name)}</div>
              <div class="project-sub">${p.item_count || 0} 项 · 已标 ${p.captioned_count || 0} · ${escapeHtml((p.updated_at || "").slice(0, 16).replace("T", " "))}</div>
            </div>
            <div class="project-actions">
              <button class="btn btn-sm" type="button" data-open-pid="${escapeHtml(p.id)}">打开</button>
              <button class="icon-btn" type="button" data-ver-pid="${escapeHtml(p.id)}" title="Git 版本时间线">${icons.gitBranch(13)}</button>
              <button class="icon-btn danger" type="button" data-del-pid="${escapeHtml(p.id)}" title="移入回收站">${icons.trash(13)}</button>
            </div>
          </div>
        `).join("") : `<div style="padding:24px;text-align:center;color:var(--text-muted);font-size:12px">暂无已保存项目</div>`}
      </div>
    </div>
  `;
}

function bindProjectsEvents(host, actions, close) {
  host.querySelector("#wsOpenHubBtn")?.addEventListener("click", () => {
    close();
    actions.setMode("projects");
  });

  host.querySelector("#wsSaveProjectBtn")?.addEventListener("click", () => {
    openArchiveProjectModal(actions, {
      overwrite: Boolean(state.activeProjectId),
      onDone: () => renderWorkspaceDrawer(actions),
    });
  });

  host.querySelector("#wsRefreshProjectsBtn")?.addEventListener("click", async () => {
    await actions.refreshProjects();
    renderWorkspaceDrawer(actions);
  });

  host.querySelectorAll("[data-open-pid]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await actions.openProject(btn.dataset.openPid);
      close();
    });
  });

  host.querySelectorAll("[data-ver-pid]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const proj = state.projects.find((x) => x.id === btn.dataset.verPid) || btn.dataset.verPid;
      openVersionTimelineModal(proj, actions, { onCloseDrawer: close });
    });
  });

  host.querySelectorAll("[data-del-pid]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const ok = await openConfirmModal({ title: "移入回收站", message: "确定将此项目移入本地回收站？", confirmText: "删除", danger: true });
      if (!ok) return;
      try {
        await apiPost("/projects/delete", { id: btn.dataset.delPid });
        if (state.activeProjectId === btn.dataset.delPid) {
          state.activeProjectId = "";
          state.activeProjectName = "";
          state.activeProjectProfile = null;
          state.projectDirty = false;
        }
        await actions.refreshProjects();
        toast("已移入回收站", "ok");
        renderWorkspaceDrawer(actions);
        actions.refreshTopbar();
      } catch (err) {
        toast(err.message, "error");
      }
    });
  });
}
