/**
 * 汽车设计项目中心 (Project Hub) & Git 版本时间线 / Diff 检查器
 */

import { apiGet, apiPost, projectPreviewUrl } from "../api/client.js";
import { escapeHtml, hasWorkspaceItems, state } from "../state/store.js";
import { icons } from "../components/icons.js";
import { openConfirmModal, openModal, openPromptModal } from "../components/modal.js";
import { toast } from "../components/toast.js";

export const TASK_TYPE_META = {
  sketch_to_render: { label: "草图→效果图", short: "Sketch→Render" },
  exterior_lora: { label: "外观 LoRA", short: "Exterior LoRA" },
  interior_cmf: { label: "内饰 CMF", short: "Interior CMF" },
  facelift_edit: { label: "改型对比", short: "Facelift Edit" },
  detail_study: { label: "细节研究", short: "Detail Study" },
};

export const TARGET_MODEL_META = {
  flux_kontext: "Flux Kontext",
  qwen_image_edit: "Qwen-Image Edit",
  sdxl_controlnet: "SDXL ControlNet",
  flux_lora: "Flux LoRA",
  custom: "Custom / 通用",
};

const PROJECT_PRESETS = [
  {
    id: "preset_sketch",
    title: "草图 → 影棚效果图",
    desc: "1 路控制图 · Flux Kontext · 配对指令训练",
    task_type: "sketch_to_render",
    target_model: "flux_kontext",
    control_count: 1,
    tags: ["草图", "外饰"],
  },
  {
    id: "preset_ext_lora",
    title: "车型外观 LoRA",
    desc: "0 路控制图 · Flux LoRA · 多角度造型一致性",
    task_type: "exterior_lora",
    target_model: "flux_lora",
    control_count: 0,
    tags: ["外观", "LoRA"],
  },
  {
    id: "preset_interior",
    title: "内饰座舱 CMF 材质库",
    desc: "1 路控制图 · Qwen-Image Edit · 皮革铝饰纹理",
    task_type: "interior_cmf",
    target_model: "qwen_image_edit",
    control_count: 1,
    tags: ["内饰", "CMF"],
  },
  {
    id: "preset_facelift",
    title: "改型对比 / 细节研究",
    desc: "2 路控制图 · SDXL ControlNet · 局部造型迭代",
    task_type: "facelift_edit",
    target_model: "sdxl_controlnet",
    control_count: 2,
    tags: ["改型", "细节"],
  },
];

let hubSearch = "";
let hubTaskFilter = "all";
let hubTagFilter = "";

function parseTags(raw) {
  return String(raw || "")
    .split(/[,，;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 12);
}

function computeHealth(p) {
  const s = p.stats || {};
  const total = Math.max(1, Number(p.item_count || 0));
  const hasItems = Number(p.item_count || 0) > 0;
  const approvedPct = hasItems ? Math.round(((s.approved_count ?? 0) / total) * 100) : 0;
  const captionPct = hasItems ? Math.round(((p.captioned_count ?? 0) / total) * 100) : 0;
  const annotatedPct = hasItems ? Math.round(((s.annotated_count ?? 0) / total) * 100) : 0;
  const cc = Number(p.control_count ?? 1);
  const pairedPct = !hasItems
    ? 0
    : cc > 0
      ? Math.round(((s.paired_count ?? 0) / total) * 100)
      : 100;
  const readiness = Number(s.readiness_score ?? Math.round((approvedPct + captionPct + annotatedPct + pairedPct) / 4));
  return { approvedPct, captionPct, annotatedPct, pairedPct, readiness };
}

function fillClass(pct) {
  if (pct >= 80) return "ok";
  if (pct >= 45) return "info";
  return "warn";
}

function formatDateShort(iso) {
  if (!iso) return "—";
  return String(iso).slice(0, 16).replace("T", " ");
}

function renderContactSheet(p) {
  const thumbs = Array.isArray(p.preview_thumbs) ? p.preview_thumbs.filter(Boolean).slice(0, 4) : [];
  const count = thumbs.length;
  const health = computeHealth(p);
  const tt = TASK_TYPE_META[p.profile?.task_type] || TASK_TYPE_META.sketch_to_render;
  const readyCls = health.readiness >= 78 ? "ready-hi" : health.readiness >= 45 ? "ready-mid" : "";

  return `
    <div class="contact-sheet ${count ? `count-${count}` : ""}" data-open-proj="${escapeHtml(p.id)}" title="点击打开项目">
      ${count
        ? thumbs.map((_, i) => `<img src="${projectPreviewUrl(p.id, i)}" loading="lazy" alt="" onerror="this.style.opacity='0.15'" />`).join("")
        : `<div class="contact-sheet-empty">空项目 · 点击打开后导入图像</div>`}
      <div class="proj-cover-badges">
        <span class="proj-cover-pill">${escapeHtml(tt.label)}</span>
        <span class="proj-cover-pill ${readyCls}">READY ${health.readiness}</span>
      </div>
    </div>
  `;
}

function renderProjectCard(p) {
  const isActive = p.id === state.activeProjectId;
  const profile = p.profile || {};
  const health = computeHealth(p);
  const tags = Array.isArray(p.tags) ? p.tags : [];
  const modelLabel = TARGET_MODEL_META[profile.target_model] || profile.target_model || "";

  return `
    <article class="proj-card ${isActive ? "active" : ""}" data-proj-card="${escapeHtml(p.id)}">
      ${renderContactSheet(p)}
      <div class="proj-body">
        <div class="proj-title-row">
          <div class="proj-title" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</div>
          <span class="mono" style="font-size:10px;color:var(--text-muted);flex-shrink:0">${p.item_count || 0} 项</span>
        </div>

        <div class="proj-meta-row">
          ${profile.vehicle_code ? `<span class="proj-code-pill">${escapeHtml(profile.vehicle_code)}</span>` : ""}
          ${profile.trigger_word ? `<span class="badge info mono">${escapeHtml(profile.trigger_word)}</span>` : ""}
          ${modelLabel ? `<span class="badge">${escapeHtml(modelLabel)}</span>` : ""}
          ${tags.slice(0, 3).map((t) => `<span class="badge">#${escapeHtml(t)}</span>`).join("")}
        </div>

        <div class="proj-health-grid">
          <div class="proj-health-cell">
            <div class="proj-health-label"><span>通过</span><span>${health.approvedPct}%</span></div>
            <div class="proj-health-track"><div class="proj-health-fill ${fillClass(health.approvedPct)}" style="width:${health.approvedPct}%"></div></div>
          </div>
          <div class="proj-health-cell">
            <div class="proj-health-label"><span>标注</span><span>${health.captionPct}%</span></div>
            <div class="proj-health-track"><div class="proj-health-fill ${fillClass(health.captionPct)}" style="width:${health.captionPct}%"></div></div>
          </div>
          <div class="proj-health-cell">
            <div class="proj-health-label"><span>属性</span><span>${health.annotatedPct}%</span></div>
            <div class="proj-health-track"><div class="proj-health-fill ${fillClass(health.annotatedPct)}" style="width:${health.annotatedPct}%"></div></div>
          </div>
          <div class="proj-health-cell">
            <div class="proj-health-label"><span>配对</span><span>${health.pairedPct}%</span></div>
            <div class="proj-health-track"><div class="proj-health-fill ${fillClass(health.pairedPct)}" style="width:${health.pairedPct}%"></div></div>
          </div>
        </div>

        <div class="proj-footer">
          <span class="mono" style="font-size:10px;color:var(--text-muted)">${escapeHtml(formatDateShort(p.updated_at))}</span>
          <div class="proj-actions">
            <button class="btn btn-sm ${isActive ? "btn-approved" : "btn-primary"}" type="button" data-open-proj="${escapeHtml(p.id)}">${isActive ? "已打开" : "打开"}</button>
            <button class="icon-btn" type="button" data-profile-proj="${escapeHtml(p.id)}" title="编辑项目档案">${icons.tag(13)}</button>
            <button class="icon-btn" type="button" data-ver-proj="${escapeHtml(p.id)}" title="Git 版本时间线与 Diff">${icons.gitBranch(13)}</button>
            <button class="icon-btn" type="button" data-fork-proj="${escapeHtml(p.id)}" title="派生项目分支">${icons.copy(13)}</button>
            <button class="icon-btn danger" type="button" data-del-proj="${escapeHtml(p.id)}" title="移入回收站">${icons.trash(13)}</button>
          </div>
        </div>
      </div>
    </article>
  `;
}

function renderProfileFieldsHtml(defaults = {}, { includeControlCount = false, includeName = true } = {}) {
  const tt = defaults.task_type || "sketch_to_render";
  const tm = defaults.target_model || "flux_kontext";
  const tagsStr = Array.isArray(defaults.tags) ? defaults.tags.join(", ") : (defaults.tags || "");
  return `
    <div class="form-grid-2">
      ${includeName ? `
        <label class="field" style="grid-column:span 2">
          <span>项目名称</span>
          <input id="pfName" value="${escapeHtml(defaults.name || "")}" placeholder="如：E-GT 2026 外饰概念草图集" />
        </label>
      ` : ""}
      <label class="field">
        <span>车型代号（Vehicle Code）</span>
        <input id="pfVehicleCode" value="${escapeHtml(defaults.vehicle_code || "")}" placeholder="如：EV-2026-GT" />
      </label>
      <label class="field">
        <span>训练触发词（Trigger Word）</span>
        <input id="pfTriggerWord" value="${escapeHtml(defaults.trigger_word || "")}" placeholder="如：vds_gt" />
      </label>
      <label class="field">
        <span>任务类型</span>
        <select id="pfTaskType">
          ${Object.entries(TASK_TYPE_META).map(([id, m]) => `<option value="${id}" ${tt === id ? "selected" : ""}>${escapeHtml(m.label)}</option>`).join("")}
        </select>
      </label>
      <label class="field">
        <span>目标模型</span>
        <select id="pfTargetModel">
          ${Object.entries(TARGET_MODEL_META).map(([id, lbl]) => `<option value="${id}" ${tm === id ? "selected" : ""}>${escapeHtml(lbl)}</option>`).join("")}
        </select>
      </label>
      ${includeControlCount ? `
        <label class="field">
          <span>控制图槽位</span>
          <select id="pfControlCount">
            ${[0, 1, 2, 3].map((n) => `<option value="${n}" ${Number(defaults.control_count ?? 1) === n ? "selected" : ""}>${n} 路</option>`).join("")}
          </select>
        </label>
      ` : ""}
      <label class="field" style="${includeControlCount ? "" : "grid-column:span 2"}">
        <span>项目标签（逗号分隔）</span>
        <input id="pfTags" value="${escapeHtml(tagsStr)}" placeholder="如：外饰, 草图, 旗舰" />
      </label>
      <label class="field" style="grid-column:span 2">
        <span>设计说明 / 数据规范备注</span>
        <input id="pfNotes" value="${escapeHtml(defaults.notes || "")}" placeholder="可选：采集来源、比例规范、色准标准" />
      </label>
    </div>
  `;
}

export function openNewProjectModal(actions, { onDone } = {}) {
  let selectedPreset = PROJECT_PRESETS[0];
  openModal({
    title: "新建汽车设计项目",
    confirmText: "创建项目",
    wide: true,
    bodyHtml: `
      <div class="preset-grid" id="npPresetGrid">
        ${PROJECT_PRESETS.map((pr, i) => `
          <button type="button" class="preset-card ${i === 0 ? "active" : ""}" data-preset-id="${pr.id}">
            <strong>${escapeHtml(pr.title)}</strong>
            <span>${escapeHtml(pr.desc)}</span>
          </button>
        `).join("")}
      </div>
      ${renderProfileFieldsHtml({
        name: "",
        task_type: selectedPreset.task_type,
        target_model: selectedPreset.target_model,
        control_count: selectedPreset.control_count,
        tags: selectedPreset.tags,
      }, { includeControlCount: true })}
    `,
    onMount: (el) => {
      el.querySelectorAll("[data-preset-id]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const pr = PROJECT_PRESETS.find((x) => x.id === btn.dataset.presetId);
          if (!pr) return;
          selectedPreset = pr;
          el.querySelectorAll("[data-preset-id]").forEach((b) => b.classList.toggle("active", b === btn));
          el.querySelector("#pfTaskType").value = pr.task_type;
          el.querySelector("#pfTargetModel").value = pr.target_model;
          const ccEl = el.querySelector("#pfControlCount");
          if (ccEl) ccEl.value = String(pr.control_count);
          el.querySelector("#pfTags").value = pr.tags.join(", ");
        });
      });
    },
    onConfirm: async (el) => {
      const name = el.querySelector("#pfName")?.value?.trim();
      if (!name) {
        toast("请输入项目名称", "warn");
        return false;
      }
      const profile = {
        vehicle_code: el.querySelector("#pfVehicleCode")?.value?.trim() || "",
        task_type: el.querySelector("#pfTaskType")?.value || "sketch_to_render",
        target_model: el.querySelector("#pfTargetModel")?.value || "flux_kontext",
        trigger_word: el.querySelector("#pfTriggerWord")?.value?.trim() || "",
        notes: el.querySelector("#pfNotes")?.value?.trim() || "",
      };
      const tags = parseTags(el.querySelector("#pfTags")?.value || "");
      const control_count = Number(el.querySelector("#pfControlCount")?.value ?? 1);
      try {
        const res = await apiPost("/projects/create", { name, control_count, profile, tags });
        await actions.refreshProjects();
        toast(`已创建项目：${res.project?.name || name}`, "ok");
        if (onDone) onDone(res);
        else if (state.mode === "projects") renderProjectsView(document.querySelector("#mainRegion"), actions);
      } catch (err) {
        toast(err.message, "error");
        return false;
      }
    },
  });
}

export function openArchiveProjectModal(actions, { overwrite = false, onDone } = {}) {
  const curProfile = state.activeProjectProfile || {};
  const curProj = state.projects.find((x) => x.id === state.activeProjectId);
  const defaultName = overwrite && state.activeProjectName
    ? state.activeProjectName
    : (state.activeProjectName && state.activeProjectName !== "Automotive Demo"
        ? state.activeProjectName
        : "汽车设计项目");

  openModal({
    title: overwrite && state.activeProjectId ? "提交项目新版本 (Git Commit)" : "将当前工作区归档为项目",
    confirmText: overwrite && state.activeProjectId ? "提交版本" : "归档并初始化版本库",
    wide: true,
    bodyHtml: `
      <p class="section-note" style="font-size:12px">完整快照当前图像副本、Caption 文本、汽车结构化属性及非破坏性裁切框（<code>state/annotations.json</code>）。</p>
      ${overwrite && state.activeProjectId ? `
        <label class="field" style="margin-bottom:8px">
          <span>版本里程碑说明（可选）</span>
          <input id="pfCommitMsg" placeholder="如：完成 3 组镜像草图配对与视角纠偏" />
        </label>
      ` : ""}
      ${renderProfileFieldsHtml({
        name: defaultName,
        vehicle_code: curProfile.vehicle_code || "",
        task_type: curProfile.task_type || "sketch_to_render",
        target_model: curProfile.target_model || "flux_kontext",
        trigger_word: curProfile.trigger_word || "",
        notes: curProfile.notes || "",
        tags: overwrite ? (curProj?.tags || []) : [],
      }, { includeName: !(overwrite && state.activeProjectId) })}
    `,
    onConfirm: async (el) => {
      const name = overwrite && state.activeProjectId
        ? state.activeProjectName
        : (el.querySelector("#pfName")?.value?.trim() || defaultName);
      const commit_message = el.querySelector("#pfCommitMsg")?.value?.trim() || "";
      const profile = {
        vehicle_code: el.querySelector("#pfVehicleCode")?.value?.trim() || "",
        task_type: el.querySelector("#pfTaskType")?.value || "sketch_to_render",
        target_model: el.querySelector("#pfTargetModel")?.value || "flux_kontext",
        trigger_word: el.querySelector("#pfTriggerWord")?.value?.trim() || "",
        notes: el.querySelector("#pfNotes")?.value?.trim() || "",
      };
      const tags = parseTags(el.querySelector("#pfTags")?.value || "");
      try {
        const res = await apiPost("/projects/save", {
          name,
          overwrite_id: overwrite ? (state.activeProjectId || "") : "",
          control_count: state.workspace?.settings?.control_count ?? 1,
          commit_message,
          profile,
          tags,
        });
        const savedProj = res.project || {};
        state.activeProjectId = savedProj.id || "";
        state.activeProjectName = savedProj.name || name;
        state.activeProjectProfile = savedProj.profile || profile;
        state.projectDirty = false;
        if (res.workspace) state.workspace = res.workspace;

        await actions.refreshProjects();
        await actions.refreshItems();
        if (res.version && res.version.committed === false) {
          toast("未检测到内容变化，无需新版本提交", "info");
        } else {
          toast(
            overwrite && state.activeProjectId
              ? `已提交版本：${commit_message || res.version?.hash?.slice(0, 7) || "OK"}`
              : `已归档项目：${state.activeProjectName}`,
            "ok"
          );
        }
        if (onDone) onDone(res);
      } catch (err) {
        toast(err.message, "error");
        return false;
      }
    },
  });
}

export function openEditProfileModal(project, actions) {
  const profile = project.profile || {};
  openModal({
    title: `编辑项目档案 · ${project.name}`,
    confirmText: "保存档案",
    wide: true,
    bodyHtml: renderProfileFieldsHtml({
      name: project.name,
      vehicle_code: profile.vehicle_code || "",
      task_type: profile.task_type || "sketch_to_render",
      target_model: profile.target_model || "flux_kontext",
      trigger_word: profile.trigger_word || "",
      notes: profile.notes || "",
      tags: project.tags || [],
    }),
    onConfirm: async (el) => {
      const nextName = el.querySelector("#pfName")?.value?.trim() || project.name;
      const nextProfile = {
        vehicle_code: el.querySelector("#pfVehicleCode")?.value?.trim() || "",
        task_type: el.querySelector("#pfTaskType")?.value || "sketch_to_render",
        target_model: el.querySelector("#pfTargetModel")?.value || "flux_kontext",
        trigger_word: el.querySelector("#pfTriggerWord")?.value?.trim() || "",
        notes: el.querySelector("#pfNotes")?.value?.trim() || "",
      };
      const tags = parseTags(el.querySelector("#pfTags")?.value || "");
      try {
        const res = await apiPost("/projects/profile", {
          id: project.id,
          name: nextName,
          tags,
          profile: nextProfile,
        });
        if (state.activeProjectId === project.id) {
          state.activeProjectId = res.project?.id || project.id;
          state.activeProjectName = res.project?.name || nextName;
          state.activeProjectProfile = res.project?.profile || nextProfile;
        }
        await actions.refreshProjects();
        toast("项目档案已更新", "ok");
        if (state.mode === "projects") renderProjectsView(document.querySelector("#mainRegion"), actions);
        actions.refreshTopbar();
      } catch (err) {
        toast(err.message, "error");
        return false;
      }
    },
  });
}

function renderDiffBoxHtml(diff) {
  if (!diff) return `<div class="ver-diff-box" style="color:var(--text-muted)">正在加载变更明细…</div>`;
  const badges = [];
  (diff.added || []).slice(0, 12).forEach((k) => badges.push(`<span class="badge ok">+ ${escapeHtml(k)}</span>`));
  (diff.modified || []).slice(0, 12).forEach((k) => badges.push(`<span class="badge info">~ ${escapeHtml(k)}</span>`));
  (diff.deleted || []).slice(0, 12).forEach((k) => badges.push(`<span class="badge err">- ${escapeHtml(k)}</span>`));
  const annSet = new Set(diff.annotation_changed || []);
  const annCount = annSet.size;
  if (!badges.length) {
    return `<div class="ver-diff-box" style="color:var(--text-muted)">该提交未包含条目级图像或标注差异（可能是初始化或元数据调整）。</div>`;
  }
  return `
    <div class="ver-diff-box">
      ${annCount > 0 ? `<span class="badge warn">结构化标注变更 ${annCount} 项</span>` : ""}
      ${badges.join("")}
    </div>
  `;
}

export async function openVersionTimelineModal(projectOrId, actions, { onCloseDrawer } = {}) {
  const pid = typeof projectOrId === "string" ? projectOrId : projectOrId.id;
  const pName = typeof projectOrId === "string" ? projectOrId : projectOrId.name;
  let data;
  try {
    data = await apiGet("/projects/versions", { id: pid });
  } catch (err) {
    toast(`读取版本历史失败：${err.message}`, "error");
    return;
  }
  const versions = data.versions || [];
  let selectedHash = "";
  const diffCache = {};

  openModal({
    title: `Git 版本时间线 · ${pName}`,
    wide: true,
    showCancel: false,
    bodyHtml: versions.length ? `
      <p class="section-note" style="font-size:11.5px;margin-bottom:8px">点击任意版本行查看条目级增删改与结构化标注 Diff。</p>
      <div class="ver-list" id="vtList">
        ${versions.map((v) => {
          const hash = v.hash || "";
          const shortHash = v.short_hash || hash.slice(0, 7);
          const title = v.custom_label || v.display_message || v.message || shortHash;
          const sub = `${shortHash} · ${formatDateShort(v.created_at)}${v.custom_label && v.display_message ? ` · ${v.display_message}` : ""}`;
          return `
            <div class="ver-row" data-ver-row="${escapeHtml(hash)}">
              <div class="ver-row-top">
                <div style="min-width:0">
                  <div class="ver-title">${escapeHtml(title)}</div>
                  <div class="ver-sub">${escapeHtml(sub)}</div>
                </div>
                <div class="proj-actions" style="flex-shrink:0">
                  <button class="btn btn-sm" type="button" data-ver-label="${escapeHtml(hash)}" data-cur-label="${escapeHtml(v.custom_label || "")}">标签</button>
                  <button class="btn btn-sm" type="button" data-ver-fork="${escapeHtml(hash)}">派生</button>
                  <button class="btn btn-sm" type="button" data-ver-rollback="${escapeHtml(hash)}">回滚</button>
                </div>
              </div>
              <div class="ver-diff-slot" data-diff-slot="${escapeHtml(hash)}"></div>
            </div>
          `;
        }).join("")}
      </div>
    ` : `<p class="section-note">暂无 Git 版本记录</p>`,
    onMount: (el, closeModal) => {
      const loadDiff = async (hash) => {
        selectedHash = hash;
        el.querySelectorAll("[data-ver-row]").forEach((row) => {
          row.classList.toggle("active", row.dataset.verRow === hash);
          const slot = row.querySelector("[data-diff-slot]");
          if (slot && row.dataset.verRow !== hash) slot.innerHTML = "";
        });
        const activeSlot = el.querySelector(`[data-diff-slot="${CSS.escape(hash)}"]`);
        if (!activeSlot) return;
        activeSlot.innerHTML = renderDiffBoxHtml(diffCache[hash] || null);
        if (!diffCache[hash]) {
          try {
            const diffRes = await apiGet("/projects/versions/diff", { id: pid, commit: hash });
            diffCache[hash] = diffRes;
            if (selectedHash === hash) activeSlot.innerHTML = renderDiffBoxHtml(diffRes);
          } catch (err) {
            activeSlot.innerHTML = `<div class="ver-diff-box" style="color:var(--status-rejected)">Diff 加载失败：${escapeHtml(err.message)}</div>`;
          }
        }
      };

      el.querySelectorAll("[data-ver-row]").forEach((row) => {
        row.addEventListener("click", (e) => {
          if (e.target.closest("button")) return;
          loadDiff(row.dataset.verRow);
        });
      });

      el.querySelectorAll("[data-ver-label]").forEach((btn) => {
        btn.addEventListener("click", async (e) => {
          e.stopPropagation();
          const hash = btn.dataset.verLabel;
          const next = await openPromptModal({
            title: "重命名版本里程碑标签",
            placeholder: "如：v1.2 配对完成版",
            defaultValue: btn.dataset.curLabel || "",
          });
          if (next === null) return;
          try {
            await apiPost("/projects/versions/rename", { id: pid, commit: hash, name: next });
            toast("版本标签已更新", "ok");
            closeModal();
            openVersionTimelineModal(projectOrId, actions, { onCloseDrawer });
          } catch (err) {
            toast(err.message, "error");
          }
        });
      });

      el.querySelectorAll("[data-ver-fork]").forEach((btn) => {
        btn.addEventListener("click", async (e) => {
          e.stopPropagation();
          const hash = btn.dataset.verFork;
          const forkName = await openPromptModal({
            title: "从此版本派生新项目",
            placeholder: "输入派生项目名称",
            defaultValue: `${pName}-${hash.slice(0, 7)}`,
          });
          if (!forkName) return;
          try {
            await apiPost("/projects/versions/fork", { id: pid, commit: hash, name: forkName });
            await actions.refreshProjects();
            toast(`已派生新项目：${forkName}`, "ok");
            closeModal();
            if (state.mode === "projects") renderProjectsView(document.querySelector("#mainRegion"), actions);
          } catch (err) {
            toast(err.message, "error");
          }
        });
      });

      el.querySelectorAll("[data-ver-rollback]").forEach((btn) => {
        btn.addEventListener("click", async (e) => {
          e.stopPropagation();
          const hash = btn.dataset.verRollback;
          const ok = await openConfirmModal({
            title: "回滚项目版本",
            message: `将「${pName}」回滚到提交 ${hash.slice(0, 7)}？图像、Caption 与结构化标注将同步恢复。`,
            confirmText: "确认回滚",
          });
          if (!ok) return;
          try {
            const res = await apiPost("/projects/versions/rollback", { id: pid, commit: hash });
            state.activeProjectId = res.project?.id || pid;
            state.activeProjectName = res.project?.name || pName;
            state.activeProjectProfile = res.project?.profile || state.activeProjectProfile;
            state.projectDirty = false;
            state.currentItem = null;
            state.undoStack = [];
            state.redoStack = [];
            if (res.workspace) state.workspace = res.workspace;
            state.imageVersion += 1;
            state.pairing.loaded = false;
            await actions.refreshProjects();
            await actions.refreshItems();
            toast(`已回滚至 ${hash.slice(0, 7)}`, "ok");
            closeModal();
            if (onCloseDrawer) onCloseDrawer();
          } catch (err) {
            toast(err.message, "error");
          }
        });
      });

      // Auto-expand latest commit diff immediately
      if (versions[0]?.hash) loadDiff(versions[0].hash);
    },
  });
}

export function renderProjectsView(host, actions) {
  if (!host) return;
  const allProjects = state.projects || [];
  const allTags = [];
  const seenTag = new Set();
  allProjects.forEach((p) => {
    (p.tags || []).forEach((t) => {
      if (!seenTag.has(t)) {
        seenTag.add(t);
        allTags.push(t);
      }
    });
  });

  const q = hubSearch.trim().toLowerCase();
  const filtered = allProjects.filter((p) => {
    if (hubTaskFilter !== "all" && (p.profile?.task_type || "sketch_to_render") !== hubTaskFilter) return false;
    if (hubTagFilter && !(p.tags || []).includes(hubTagFilter)) return false;
    if (q) {
      const hay = [
        p.name,
        p.profile?.vehicle_code,
        p.profile?.trigger_word,
        p.profile?.notes,
        ...(p.tags || []),
      ].filter(Boolean).join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const keepFocus = host.querySelector("#projSearchInput") === document.activeElement;
  const caret = keepFocus ? host.querySelector("#projSearchInput").selectionStart : null;

  host.innerHTML = `
    <div class="projects-scroll">
      <div class="projects-inner">
        <div class="page-head">
          <div>
            <h1>汽车设计项目中心</h1>
            <p>集中管理车型数据集快照、任务档案、2×2 Contact Sheet 预览、四维健康度与完整 Git 版本时间线。</p>
          </div>
          <div class="form-row">
            ${hasWorkspaceItems() ? `<button class="btn btn-primary" type="button" id="projArchiveBtn">${icons.save(13)}<span>将当前工作区归档为项目</span></button>` : ""}
            <button class="btn ${hasWorkspaceItems() ? "" : "btn-primary"}" type="button" id="projNewBtn">${icons.briefcase(13)}<span>新建汽车项目</span></button>
            <button class="btn" type="button" id="projLoadDemoBtn">${icons.spark(13)}<span>体验示例集</span></button>
            <button class="icon-btn" type="button" id="projRefreshBtn" title="刷新项目列表">${icons.refresh(13)}</button>
          </div>
        </div>

        <div class="projects-filter-bar">
          <div class="projects-filter-group">
            <div class="search-box" style="width:220px">
              ${icons.search(13)}
              <input id="projSearchInput" value="${escapeHtml(hubSearch)}" placeholder="搜索车型、触发词或项目…" />
              ${hubSearch ? `<button class="search-clear" type="button" id="projSearchClear">×</button>` : ""}
            </div>
            <div class="segmented" id="projTaskSeg">
              <button type="button" data-task="all" class="${hubTaskFilter === "all" ? "active" : ""}">全部 (${allProjects.length})</button>
              ${Object.entries(TASK_TYPE_META).map(([id, m]) => `
                <button type="button" data-task="${id}" class="${hubTaskFilter === id ? "active" : ""}">${escapeHtml(m.label)}</button>
              `).join("")}
            </div>
          </div>

          ${allTags.length ? `
            <div class="projects-filter-group">
              ${allTags.slice(0, 8).map((t) => `
                <button class="badge ${hubTagFilter === t ? "info" : ""}" type="button" data-proj-tag="${escapeHtml(t)}">#${escapeHtml(t)}</button>
              `).join("")}
              ${hubTagFilter ? `<button class="btn btn-ghost btn-sm" type="button" id="projClearTag">清除标签</button>` : ""}
            </div>
          ` : ""}
        </div>

        ${filtered.length ? `
          <div class="proj-grid">
            ${filtered.map(renderProjectCard).join("")}
          </div>
        ` : `
          <div class="empty-card" style="margin:32px auto;text-align:center">
            <h1 style="font-size:15px">${allProjects.length ? "当前筛选条件下暂无项目" : "尚未归档任何汽车设计项目"}</h1>
            <p>${allProjects.length ? "试试切换任务类型或清除搜索关键词。" : "先加载「体验示例集」或打开本地目录，再点击「将当前工作区归档为项目」即可生成带 Git 版本与 2×2 缩略图的快照。"}</p>
            <div class="empty-actions" style="justify-content:center">
              ${hasWorkspaceItems() ? `<button class="btn btn-primary" type="button" id="projEmptyArchive">归档当前工作区</button>` : `<button class="btn btn-primary" type="button" id="projEmptyDemo">体验示例集</button>`}
              <button class="btn" type="button" id="projEmptyNew">新建空项目</button>
            </div>
          </div>
        `}
      </div>
    </div>
  `;

  const searchEl = host.querySelector("#projSearchInput");
  if (searchEl) {
    if (keepFocus) {
      searchEl.focus();
      if (caret !== null) searchEl.setSelectionRange(caret, caret);
    }
    searchEl.addEventListener("input", () => {
      hubSearch = searchEl.value;
      renderProjectsView(host, actions);
    });
  }
  host.querySelector("#projSearchClear")?.addEventListener("click", () => {
    hubSearch = "";
    renderProjectsView(host, actions);
  });

  host.querySelectorAll("#projTaskSeg button").forEach((btn) => {
    btn.addEventListener("click", () => {
      hubTaskFilter = btn.dataset.task;
      renderProjectsView(host, actions);
    });
  });

  host.querySelectorAll("[data-proj-tag]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const t = btn.dataset.projTag;
      hubTagFilter = hubTagFilter === t ? "" : t;
      renderProjectsView(host, actions);
    });
  });
  host.querySelector("#projClearTag")?.addEventListener("click", () => {
    hubTagFilter = "";
    renderProjectsView(host, actions);
  });

  host.querySelector("#projArchiveBtn")?.addEventListener("click", () => openArchiveProjectModal(actions, { overwrite: false }));
  host.querySelector("#projEmptyArchive")?.addEventListener("click", () => openArchiveProjectModal(actions, { overwrite: false }));
  host.querySelector("#projNewBtn")?.addEventListener("click", () => openNewProjectModal(actions));
  host.querySelector("#projEmptyNew")?.addEventListener("click", () => openNewProjectModal(actions));
  host.querySelector("#projLoadDemoBtn")?.addEventListener("click", async () => {
    await actions.loadDemo();
    actions.setMode("gallery");
  });
  host.querySelector("#projEmptyDemo")?.addEventListener("click", async () => {
    await actions.loadDemo();
    actions.setMode("gallery");
  });
  host.querySelector("#projRefreshBtn")?.addEventListener("click", async () => {
    await actions.refreshProjects();
    renderProjectsView(host, actions);
    toast("项目库已刷新", "ok", 1200);
  });

  host.querySelectorAll("[data-open-proj]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const pid = btn.dataset.openProj;
      await actions.openProject(pid);
    });
  });

  host.querySelectorAll("[data-profile-proj]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const proj = allProjects.find((x) => x.id === btn.dataset.profileProj);
      if (proj) openEditProfileModal(proj, actions);
    });
  });

  host.querySelectorAll("[data-ver-proj]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const proj = allProjects.find((x) => x.id === btn.dataset.verProj);
      if (proj) openVersionTimelineModal(proj, actions);
    });
  });

  host.querySelectorAll("[data-fork-proj]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const proj = allProjects.find((x) => x.id === btn.dataset.forkProj);
      if (!proj) return;
      const forkName = await openPromptModal({
        title: "派生新项目",
        placeholder: "输入派生项目名称",
        defaultValue: `${proj.name}-branch`,
      });
      if (!forkName) return;
      try {
        await apiPost("/projects/fork", { id: proj.id, name: forkName });
        await actions.refreshProjects();
        renderProjectsView(host, actions);
        toast(`已派生项目：${forkName}`, "ok");
      } catch (err) {
        toast(err.message, "error");
      }
    });
  });

  host.querySelectorAll("[data-del-proj]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const proj = allProjects.find((x) => x.id === btn.dataset.delProj);
      const ok = await openConfirmModal({
        title: "移入回收站",
        message: `确定将项目「${proj?.name || btn.dataset.delProj}」移入本地回收站？`,
        confirmText: "删除",
        danger: true,
      });
      if (!ok) return;
      try {
        await apiPost("/projects/delete", { id: btn.dataset.delProj });
        if (state.activeProjectId === btn.dataset.delProj) {
          state.activeProjectId = "";
          state.activeProjectName = "";
          state.activeProjectProfile = null;
          state.projectDirty = false;
        }
        await actions.refreshProjects();
        renderProjectsView(host, actions);
        actions.refreshTopbar();
        toast("已移入回收站", "ok");
      } catch (err) {
        toast(err.message, "error");
      }
    });
  });
}
