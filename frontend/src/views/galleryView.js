import { apiPost, imageUrl } from "../api/client.js";
import {
  escapeHtml,
  formatLabel,
  formatRes,
  hasWorkspaceItems,
  savePref,
  state,
} from "../state/store.js";
import { icons } from "../components/icons.js";
import { openConfirmModal, openModal, openPromptModal } from "../components/modal.js";
import { toast } from "../components/toast.js";

function renderEmptyStudio(host, actions) {
  host.innerHTML = `
    <div class="empty-studio">
      <div class="empty-card">
        <div class="empty-mark"><img src="/assets/favicon.png" alt="VDS"></div>
        <h1>汽车设计数据集工作台</h1>
        <p>在中性色准影棚环境下完成草图 / 效果图对比评审、结构化汽车属性标注、分布均衡审计与 dHash 去重导出。</p>
        <div class="empty-actions">
          <button class="btn btn-primary btn-lg" type="button" id="emptyLoadDemoBtn">${icons.spark(14)}<span>体验汽车设计示例集</span></button>
          <button class="btn btn-lg" type="button" id="emptyOpenDirBtn">${icons.folder(14)}<span>打开本地目录</span></button>
        </div>
        <div class="empty-meta">
          <span>非破坏性工作副本</span>
          <span>·</span>
          <span>双语结构化属性</span>
          <span>·</span>
          <span>卷帘草图对比</span>
        </div>
      </div>
    </div>
  `;
  host.querySelector("#emptyLoadDemoBtn")?.addEventListener("click", () => actions.loadDemo());
  host.querySelector("#emptyOpenDirBtn")?.addEventListener("click", () => actions.openWorkspaceDrawer("dirs"));
}

function activeFilterPills() {
  const pills = [];
  const f = state.filters;
  if (f.filter && f.filter !== "all") {
    const map = {
      approved: "已通过", pending: "待审", rejected: "已剔除",
      no_txt: "缺标注", unannotated: "未结构化", res_mismatch: "分辨率异常",
      no_control1: "缺控制图1", no_control2: "缺控制图2", no_control3: "缺控制图3", no_result: "缺结果图",
    };
    pills.push({ key: "filter", label: map[f.filter] || f.filter });
  }
  for (const field of ["domain", "stage", "viewpoint", "body_type", "lighting"]) {
    if (f[field]) pills.push({ key: field, label: f[field] === "__unset__" ? `${state.taxonomy?.[field]?.label_zh || field}: 未分类` : formatLabel(field, f[field]) });
  }
  if (f.folder) pills.push({ key: "folder", label: `目录: ${f.folder}` });
  if (f.tag) pills.push({ key: "tag", label: `搜索: ${f.tag}` });
  return pills;
}

function renderFacetGroup(title, field, options, counts, activeValue) {
  const entries = options
    .map((o) => ({ id: o.id, label: o.zh, count: counts[o.id] || 0 }))
    .filter((e) => e.count > 0 || e.id === activeValue);
  if (!entries.length) return "";
  return `
    <div class="facet-group">
      <div class="facet-group-title">${escapeHtml(title)}</div>
      ${entries.map((e) => `
        <button class="facet-row ${activeValue === e.id ? "active" : ""}" type="button" data-facet="${field}" data-val="${escapeHtml(e.id)}">
          <span class="facet-row-left">${escapeHtml(e.label)}</span>
          <span class="facet-count">${e.count}</span>
        </button>
      `).join("")}
    </div>
  `;
}

export function renderGalleryView(host, actions) {
  if (!hasWorkspaceItems()) {
    renderEmptyStudio(host, actions);
    return;
  }

  // Capture search input focus if re-rendering
  const prevSearch = host.querySelector("#gallerySearchInput");
  const keepFocus = prevSearch && document.activeElement === prevSearch;
  const caretPos = keepFocus ? prevSearch.selectionStart : null;

  const st = state.stats || {};
  const facets = state.facets || {};
  const tax = state.taxonomy || {};
  const pills = activeFilterPills();
  const selCount = state.selection.size;

  host.innerHTML = `
    <div class="gallery-layout">
      <aside class="facet-rail ${state.facetCollapsed ? "collapsed" : ""}" aria-label="分面筛选">
        <div class="facet-group">
          <div class="facet-group-title">评审与完备度</div>
          ${[
            ["all", "全部条目", st.all || 0, ""],
            ["approved", "已通过", st.approved || 0, "approved"],
            ["pending", "待审", st.pending || 0, "pending"],
            ["rejected", "已剔除", st.rejected || 0, "rejected"],
            ["no_txt", "缺失标注", st.no_txt || 0, ""],
            ["res_mismatch", "分辨率异常", st.resolution_mismatch || 0, ""],
            ["no_control1", "缺控制图 1", st.no_control1 || 0, ""],
          ].map(([id, label, cnt, dot]) => `
            <button class="facet-row ${state.filters.filter === id ? "active" : ""}" type="button" data-qfilter="${id}">
              <span class="facet-row-left">
                ${dot ? `<span class="status-dot ${dot}"></span>` : ""}
                <span>${label}</span>
              </span>
              <span class="facet-count">${cnt}</span>
            </button>
          `).join("")}
        </div>

        ${tax.stage ? renderFacetGroup("设计阶段", "stage", tax.stage.options, facets.stage || {}, state.filters.stage) : ""}
        ${tax.viewpoint ? renderFacetGroup("拍摄视角", "viewpoint", tax.viewpoint.options, facets.viewpoint || {}, state.filters.viewpoint) : ""}
        ${tax.body_type ? renderFacetGroup("车型分类", "body_type", tax.body_type.options, facets.body_type || {}, state.filters.body_type) : ""}
        ${tax.domain ? renderFacetGroup("设计领域", "domain", tax.domain.options, facets.domain || {}, state.filters.domain) : ""}
        ${tax.lighting ? renderFacetGroup("光影环境", "lighting", tax.lighting.options, facets.lighting || {}, state.filters.lighting) : ""}

        ${facets.folder && Object.keys(facets.folder).length ? `
          <div class="facet-group">
            <div class="facet-group-title">子目录</div>
            ${Object.entries(facets.folder).map(([folder, cnt]) => `
              <button class="facet-row ${state.filters.folder === folder ? "active" : ""}" type="button" data-facet="folder" data-val="${escapeHtml(folder)}">
                <span class="facet-row-left">${icons.folder(12)}<span>${escapeHtml(folder)}</span></span>
                <span class="facet-count">${cnt}</span>
              </button>
            `).join("")}
          </div>
        ` : ""}
      </aside>

      <section class="gallery-main">
        <div class="gallery-toolbar">
          <div class="gallery-toolbar-left">
            <button class="icon-btn ${state.facetCollapsed ? "" : "active"}" type="button" id="galToggleRail" title="折叠筛选栏 ([)">${icons.panelLeft(14)}</button>
            <div class="search-box">
              ${icons.search(13)}
              <input id="gallerySearchInput" value="${escapeHtml(state.filters.tag)}" placeholder="搜索文件名或 Caption 短语…" />
              ${state.filters.tag ? `<button class="search-clear" type="button" id="galSearchClear" aria-label="清空">×</button>` : ""}
            </div>
            <div class="active-filters">
              ${pills.map((p) => `
                <button class="badge info" type="button" data-clear-pill="${p.key}" title="移除筛选">
                  <span>${escapeHtml(p.label)}</span><span>×</span>
                </button>
              `).join("")}
              ${pills.length > 1 ? `<button class="btn btn-ghost btn-sm" type="button" id="galClearAll">重置</button>` : ""}
            </div>
          </div>

          <div class="gallery-toolbar-right">
            <button class="btn btn-sm" type="button" id="galUploadBtn" title="导入图像至结果图或控制图目录">${icons.upload(12)}<span>导入图像</span></button>
            <select id="galSortSel" style="height:28px;font-size:12px" aria-label="排序方式">
              <option value="name" ${state.filters.sort_by === "name" ? "selected" : ""}>按文件名</option>
              <option value="status" ${state.filters.sort_by === "status" ? "selected" : ""}>按评审状态</option>
              <option value="rating" ${state.filters.sort_by === "rating" ? "selected" : ""}>按评分降序</option>
              <option value="missing" ${state.filters.sort_by === "missing" ? "selected" : ""}>缺标注优先</option>
              <option value="words" ${state.filters.sort_by === "words" ? "selected" : ""}>按词数降序</option>
            </select>
            <div class="segmented" id="galDensitySeg" aria-label="缩略图密度">
              <button type="button" data-d="sm" class="${state.density === "sm" ? "active" : ""}">S</button>
              <button type="button" data-d="md" class="${state.density === "md" ? "active" : ""}">M</button>
              <button type="button" data-d="lg" class="${state.density === "lg" ? "active" : ""}">L</button>
            </div>
          </div>
        </div>

        <div class="gallery-scroll">
          ${state.items.length ? `
            <div class="gallery-grid density-${state.density}" id="galleryGrid">
              ${state.items.map((item) => {
                const selected = state.selection.has(item.name);
                const role = item.exists?.result ? "result" : "control1";
                const src = imageUrl(role, item.name, { thumb: true, width: 520, height: 325, refresh: state.imageVersion });
                const auto = item.automotive || {};
                const tags = [];
                if (auto.viewpoint) tags.push(formatLabel("viewpoint", auto.viewpoint));
                if (auto.body_type) tags.push(formatLabel("body_type", auto.body_type));
                if (auto.stage && tags.length < 2) tags.push(formatLabel("stage", auto.stage));
                const shortName = item.name.split("/").pop();
                return `
                  <article class="thumb-card ${selected ? "selected" : ""}" data-name="${escapeHtml(item.name)}">
                    <div class="thumb-media" data-open="${escapeHtml(item.name)}">
                      <img src="${src}" loading="lazy" alt="${escapeHtml(shortName)}" data-card-img="${escapeHtml(item.name)}" data-res-src="${src}" data-ctrl-src="${item.exists?.control1 ? imageUrl("control1", item.name, { thumb: true, width: 520, height: 325, refresh: state.imageVersion }) : ""}" />
                      <button class="thumb-check" type="button" data-check="${escapeHtml(item.name)}" aria-label="选中">${icons.check(12)}</button>
                      <div class="thumb-quick-actions">
                        <button class="thumb-quick-btn approve" type="button" data-quick="approved" data-qname="${escapeHtml(item.name)}" title="通过 (P)">${icons.check(12)}</button>
                        <button class="thumb-quick-btn reject" type="button" data-quick="rejected" data-qname="${escapeHtml(item.name)}" title="剔除 (X)">${icons.x(12)}</button>
                      </div>
                      ${item.focal_crop ? `<span class="thumb-crop-dot">CROP</span>` : ""}
                      ${item.exists?.control1 && item.exists?.result ? `<button class="thumb-peek-btn" type="button" data-peek="${escapeHtml(item.name)}" title="切换预览草图 (Control 1)">${icons.peek(12)}</button>` : ""}
                    </div>
                    <div class="thumb-info">
                      <div class="thumb-name-row">
                        <div class="thumb-name" title="${escapeHtml(item.name)}">
                          <span class="status-dot ${escapeHtml(item.status || "pending")}"></span>
                          <span>${escapeHtml(shortName)}</span>
                        </div>
                        <span class="thumb-res">${escapeHtml(formatRes(item.resolution))}</span>
                      </div>
                      <div class="thumb-tags-row">
                        ${tags.map((t) => `<span class="badge">${escapeHtml(t)}</span>`).join("")}
                        ${!item.exists?.txt ? `<span class="badge warn">缺标注</span>` : ""}
                        ${item.flags?.resolution_mismatch ? `<span class="badge err">尺寸异</span>` : ""}
                        ${item.rating > 0 ? `<span class="mono" style="margin-left:auto;font-size:10px;color:var(--status-pending)">★${item.rating}</span>` : ""}
                      </div>
                    </div>
                  </article>
                `;
              }).join("")}
            </div>
          ` : `
            <div style="padding:64px 20px;text-align:center;color:var(--text-muted)">
              <p style="margin:0 0 12px;font-size:13px">当前筛选条件下没有匹配条目</p>
              <button class="btn" type="button" id="galEmptyReset">清除筛选条件</button>
            </div>
          `}
        </div>

        ${selCount > 0 ? `
          <div class="batch-bar" role="toolbar" aria-label="批量操作">
            <span class="batch-bar-count">已选 ${selCount} 项</span>
            <button class="btn btn-sm btn-approved" type="button" id="batchApproveBtn">通过</button>
            <button class="btn btn-sm btn-danger" type="button" id="batchRejectBtn">剔除</button>
            <button class="btn btn-sm" type="button" id="batchAttrBtn">赋属性</button>
            <button class="btn btn-sm" type="button" id="batchCompileBtn">合成 Caption</button>
            <button class="btn btn-sm" type="button" id="batchInferBtn">推测属性</button>
            <button class="btn btn-sm" type="button" id="batchRenameBtn">规范命名</button>
            <button class="btn btn-sm" type="button" id="batchPhraseBtn">批量改词</button>
            <button class="btn btn-sm" type="button" id="batchAiBtn">${icons.spark(12)}<span>AI 标注</span></button>
            <button class="btn btn-sm btn-ghost" type="button" id="batchClearSel">取消</button>
          </div>
        ` : ""}
      </section>
    </div>
  `;

  bindGalleryEvents(host, actions, keepFocus, caretPos);
}

function bindGalleryEvents(host, actions, keepFocus, caretPos) {
  host.querySelector("#galToggleRail")?.addEventListener("click", () => {
    state.facetCollapsed = !state.facetCollapsed;
    renderGalleryView(host, actions);
  });

  host.querySelectorAll("[data-qfilter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.filters.filter = btn.dataset.qfilter;
      actions.refreshItems();
    });
  });

  host.querySelectorAll("[data-facet]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const f = btn.dataset.facet;
      const v = btn.dataset.val;
      state.filters[f] = state.filters[f] === v ? "" : v;
      actions.refreshItems();
    });
  });

  host.querySelectorAll("[data-clear-pill]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const k = btn.dataset.clearPill;
      state.filters[k] = k === "filter" ? "all" : "";
      actions.refreshItems();
    });
  });

  host.querySelector("#galClearAll")?.addEventListener("click", () => actions.resetFilters());
  host.querySelector("#galEmptyReset")?.addEventListener("click", () => actions.resetFilters());

  host.querySelector("#galSortSel")?.addEventListener("change", (e) => {
    state.filters.sort_by = e.target.value;
    actions.refreshItems();
  });

  host.querySelectorAll("#galDensitySeg button").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.density = btn.dataset.d;
      savePref("density", state.density);
      renderGalleryView(host, actions);
    });
  });

  const searchInput = host.querySelector("#gallerySearchInput");
  if (searchInput) {
    if (keepFocus) {
      searchInput.focus();
      if (caretPos !== null) searchInput.setSelectionRange(caretPos, caretPos);
    }
    let timer = 0;
    searchInput.addEventListener("input", () => {
      state.filters.tag = searchInput.value;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => actions.refreshItems(), 220);
    });
  }
  host.querySelector("#galSearchClear")?.addEventListener("click", () => {
    state.filters.tag = "";
    actions.refreshItems();
  });

  const toggleSelect = (name, shiftKey) => {
    const names = state.items.map((it) => it.name);
    if (shiftKey && state.selectionAnchor && names.includes(state.selectionAnchor)) {
      const a = names.indexOf(state.selectionAnchor);
      const b = names.indexOf(name);
      const [lo, hi] = a < b ? [a, b] : [b, a];
      for (let i = lo; i <= hi; i++) state.selection.add(names[i]);
    } else if (state.selection.has(name)) {
      state.selection.delete(name);
    } else {
      state.selection.add(name);
    }
    state.selectionAnchor = name;
    state.currentName = name;
    renderGalleryView(host, actions);
  };

  host.querySelectorAll("[data-check]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleSelect(btn.dataset.check, e.shiftKey);
    });
  });

  host.querySelectorAll("[data-open]").forEach((el) => {
    el.addEventListener("click", (e) => {
      if (e.target.closest("button")) return;
      toggleSelect(el.dataset.open, e.shiftKey);
    });
  });

  host.querySelectorAll(".thumb-card").forEach((card) => {
    card.addEventListener("dblclick", (e) => {
      if (e.target.closest("button")) return;
      e.preventDefault();
      actions.openInWorkbench(card.dataset.name);
    });
  });

  host.querySelectorAll("[data-quick]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      await actions.setItemStatus(btn.dataset.qname, btn.dataset.quick);
    });
  });

  // Sketch peek micro-toggle directly on gallery card
  host.querySelectorAll("[data-peek]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const targetName = btn.dataset.peek;
      const img = btn.closest(".thumb-media")?.querySelector(`img[data-card-img="${CSS.escape(targetName)}"]`);
      if (!img || !img.dataset.ctrlSrc) return;
      const nextPeeking = !btn.classList.contains("peeking");
      btn.classList.toggle("peeking", nextPeeking);
      img.src = nextPeeking ? img.dataset.ctrlSrc : img.dataset.resSrc;
      btn.title = nextPeeking ? "返回效果图 (Result)" : "切换预览草图 (Control 1)";
    });
  });

  // Batch bar handlers
  const names = () => Array.from(state.selection);

  const previewCompileText = (item, lang, mode, triggerWord, overwriteMode) => {
    const existing = String(item.caption_preview || "").trim();
    if (overwriteMode === "skip" && existing) return { before: existing, after: "（跳过已有标注）", skipped: true };
    const auto = item.automotive || {};
    const tax = state.taxonomy || {};
    const getLabel = (field, id) => {
      const opt = tax[field]?.options?.find((o) => o.id === id);
      if (!opt) return "";
      if (mode === "tag") return lang === "zh" ? opt.zh : opt.en;
      return lang === "zh" ? (opt.prompt_zh || opt.zh) : (opt.prompt_en || opt.en);
    };
    const parts = [];
    if (triggerWord) parts.push(triggerWord);
    for (const f of ["body_type", "stage", "viewpoint", "lighting"]) {
      const v = getLabel(f, auto[f]);
      if (v) parts.push(v);
    }
    for (const f of ["style_tags", "cmf_features"]) {
      const list = Array.isArray(auto[f]) ? auto[f] : [];
      list.slice(0, 3).forEach((id) => {
        const v = getLabel(f, id);
        if (v) parts.push(v);
      });
    }
    if (auto.notes) parts.push(auto.notes.trim());
    let compiled = "";
    if (mode === "edit_pair") {
      const body = parts.filter((p) => p !== triggerWord).join(", ") || "automotive design render";
      compiled = `${triggerWord ? `${triggerWord}, ` : ""}Transform the control sketch into ${body}`;
    } else if (mode === "tag") {
      compiled = parts.join(", ");
    } else {
      compiled = parts.join(lang === "zh" ? "，" : ", ");
    }
    if (!compiled) compiled = "（尚无结构化属性）";
    const after = overwriteMode === "append" && existing ? `${existing}, ${compiled}` : compiled;
    return { before: existing || "（空）", after, skipped: false };
  };

  const applyBatchStatus = async (targetNames, nextStatus, label) => {
    if (!targetNames.length) return;
    const prevGroups = {};
    targetNames.forEach((n) => {
      const row = state.items.find((x) => x.name === n);
      const prevSt = row?.status || "pending";
      if (!prevGroups[prevSt]) prevGroups[prevSt] = [];
      prevGroups[prevSt].push(n);
    });
    try {
      const res = await apiPost("/automotive/batch/annotate", { names: targetNames, status: nextStatus });
      actions.pushUndo({
        label,
        undo: async () => {
          for (const [st, list] of Object.entries(prevGroups)) {
            await apiPost("/automotive/batch/annotate", { names: list, status: st });
          }
          await actions.refreshItems();
        },
        redo: async () => {
          await apiPost("/automotive/batch/annotate", { names: targetNames, status: nextStatus });
          await actions.refreshItems();
        },
      });
      toast(`${label} ${res.changed} 项`, "ok");
      await actions.refreshItems();
    } catch (err) { toast(err.message, "error"); }
  };

  host.querySelector("#batchClearSel")?.addEventListener("click", () => {
    state.selection.clear();
    renderGalleryView(host, actions);
  });

  host.querySelector("#batchApproveBtn")?.addEventListener("click", () => applyBatchStatus(names(), "approved", "批量通过"));
  host.querySelector("#batchRejectBtn")?.addEventListener("click", () => applyBatchStatus(names(), "rejected", "批量剔除"));

  host.querySelector("#batchInferBtn")?.addEventListener("click", async () => {
    try {
      const res = await apiPost("/automotive/batch/infer", { names: names(), overwrite: false });
      toast(`已为 ${res.changed} 项推测汽车属性`, "ok");
      await actions.refreshItems();
    } catch (err) { toast(err.message, "error"); }
  });

  host.querySelector("#batchCompileBtn")?.addEventListener("click", async () => {
    const selItems = names().slice(0, 4).map((n) => state.items.find((x) => x.name === n)).filter(Boolean);
    openModal({
      title: `批量合成 Caption（${names().length} 项）`,
      confirmText: "开始合成",
      wide: true,
      bodyHtml: `
        <div class="form-grid-2">
          <label class="field"><span>语言</span><select id="bcLang"><option value="en">English</option><option value="zh">简体中文</option></select></label>
          <label class="field"><span>模式</span><select id="bcMode"><option value="natural">自然语言</option><option value="tag">Tag 逗号标签</option><option value="edit_pair">草图改型指令</option></select></label>
          <label class="field"><span>已有标注处理</span><select id="bcOverwrite"><option value="skip">跳过已有</option><option value="overwrite">覆盖全部</option><option value="append">追加到末尾</option></select></label>
          <label class="field"><span>Trigger Word（可选）</span><input id="bcTrigger" value="${escapeHtml(state.activeProjectProfile?.trigger_word || "")}" placeholder="如：vds_ev" /></label>
        </div>
        <div class="diff-preview-box" id="bcDiffPreview"></div>
      `,
      onMount: (el) => {
        const updateDiff = () => {
          const lang = el.querySelector("#bcLang").value;
          const mode = el.querySelector("#bcMode").value;
          const ow = el.querySelector("#bcOverwrite").value;
          const trig = el.querySelector("#bcTrigger").value.trim();
          const box = el.querySelector("#bcDiffPreview");
          if (!box) return;
          box.innerHTML = `
            <div class="diff-preview-title">实时变更预览（前 ${selItems.length} 项）</div>
            ${selItems.map((it) => {
              const d = previewCompileText(it, lang, mode, trig, ow);
              return `
                <div class="diff-row">
                  <span class="diff-row-name">${escapeHtml(it.name.split("/").pop())}</span>
                  <span class="diff-before">- ${escapeHtml(d.before)}</span>
                  <span class="${d.skipped ? "diff-row-name" : "diff-after"}">+ ${escapeHtml(d.after)}</span>
                </div>
              `;
            }).join("")}
          `;
        };
        updateDiff();
        ["#bcLang", "#bcMode", "#bcOverwrite", "#bcTrigger"].forEach((sel) => {
          const node = el.querySelector(sel);
          node?.addEventListener("input", updateDiff);
          node?.addEventListener("change", updateDiff);
        });
      },
      onConfirm: async (el) => {
        try {
          const res = await apiPost("/automotive/batch/compile-caption", {
            names: names(),
            lang: el.querySelector("#bcLang").value,
            mode: el.querySelector("#bcMode").value,
            overwrite_mode: el.querySelector("#bcOverwrite").value,
            trigger_word: el.querySelector("#bcTrigger").value.trim(),
          });
          toast(`已合成 ${res.changed} 项（跳过 ${res.skipped} 项）`, "ok");
          await actions.refreshItems();
        } catch (err) { toast(err.message, "error"); }
      },
    });
  });

  host.querySelector("#batchAttrBtn")?.addEventListener("click", () => {
    const tax = state.taxonomy || {};
    const fields = ["domain", "stage", "viewpoint", "body_type", "lighting"];
    openModal({
      title: `批量赋汽车设计属性（${names().length} 项）`,
      confirmText: "应用更改",
      bodyHtml: `
        <p class="section-note" style="font-size:12px">留空保持原值不变，仅覆盖你选中的字段。</p>
        <div class="form-grid-2">
          ${fields.map((f) => `
            <label class="field">
              <span>${escapeHtml(tax[f]?.label_zh || f)}</span>
              <select data-bf="${f}">
                <option value="">（保持不变）</option>
                ${(tax[f]?.options || []).map((o) => `<option value="${escapeHtml(o.id)}">${escapeHtml(o.zh)}</option>`).join("")}
              </select>
            </label>
          `).join("")}
        </div>
      `,
      onConfirm: async (el) => {
        const auto = {};
        el.querySelectorAll("[data-bf]").forEach((sel) => {
          if (sel.value) auto[sel.dataset.bf] = sel.value;
        });
        if (!Object.keys(auto).length) return true;
        try {
          const res = await apiPost("/automotive/batch/annotate", { names: names(), automotive: auto });
          toast(`已批量更新 ${res.changed} 项属性`, "ok");
          await actions.refreshItems();
        } catch (err) { toast(err.message, "error"); }
      },
    });
  });

  host.querySelector("#galUploadBtn")?.addEventListener("click", () => {
    const cc = Math.max(0, state.workspace?.settings?.control_count ?? 1);
    const roles = ["result"];
    for (let i = 1; i <= cc; i++) roles.push(`control${i}`);
    let pickedFiles = [];

    const readAsDataUrl = (file) => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error(`读取文件失败: ${file.name}`));
      reader.readAsDataURL(file);
    });

    openModal({
      title: "导入图像至当前工作区",
      confirmText: "开始导入",
      wide: true,
      bodyHtml: `
        <div class="form-grid-2">
          <label class="field">
            <span>目标槽位</span>
            <select id="upRoleSel">
              ${roles.map((r) => `<option value="${r}">${r === "result" ? "result（主效果图目录）" : `${r}（控制图目录）`}</option>`).join("")}
            </select>
          </label>
          <label class="field">
            <span>子目录（可选）</span>
            <input id="upFolderInput" value="${escapeHtml(state.filters.folder || "")}" placeholder="留空写入根目录" />
          </label>
        </div>
        <label class="field" style="margin-top:8px">
          <span>选择或拖拽图像文件（支持多选）</span>
          <input id="upFileInput" type="file" multiple accept="image/*" style="padding:10px;border:1px dashed var(--border-strong);border-radius:var(--radius-sm);background:var(--bg-canvas);cursor:pointer" />
        </label>
        <div id="upFileSummary" style="font-size:11.5px;color:var(--text-muted);margin-top:6px">尚未选择文件</div>
      `,
      onMount: (el) => {
        const fi = el.querySelector("#upFileInput");
        const sum = el.querySelector("#upFileSummary");
        fi?.addEventListener("change", () => {
          pickedFiles = Array.from(fi.files || []);
          if (sum) {
            sum.textContent = pickedFiles.length
              ? `已选 ${pickedFiles.length} 个文件：${pickedFiles.slice(0, 4).map((f) => f.name).join(", ")}${pickedFiles.length > 4 ? " …" : ""}`
              : "尚未选择文件";
          }
        });
      },
      onConfirm: async (el) => {
        if (!pickedFiles.length) {
          toast("请先选择至少一张图像文件", "warn");
          return false;
        }
        const role = el.querySelector("#upRoleSel")?.value || "result";
        const folder = el.querySelector("#upFolderInput")?.value?.trim() || "";
        let ok = 0;
        let fail = 0;
        let lastSummary = null;
        for (const f of pickedFiles) {
          try {
            const dataUrl = await readAsDataUrl(f);
            const res = await apiPost("/item/upload-role-image", {
              role,
              filename: f.name,
              data: dataUrl,
              mime_type: f.type || "",
              folder,
            });
            ok += 1;
            lastSummary = res.workspace || lastSummary;
          } catch {
            fail += 1;
          }
        }
        if (ok > 0) {
          if (lastSummary) state.workspace = lastSummary;
          state.pairing.loaded = false;
          state.projectDirty = Boolean(state.activeProjectId);
          state.imageVersion += 1;
          await actions.refreshItems();
          const oc = state.workspace?.counts?.orphan_controls || 0;
          const or = state.workspace?.counts?.orphan_results || 0;
          const orphanHint = oc > 0 && or > 0 ? `（检测到 ${Math.min(oc, or)} 组待配对孤儿图）` : "";
          toast(`已导入 ${ok} 张图像至 ${role}${fail ? `，${fail} 张失败` : ""}${orphanHint}`, fail ? "warn" : "ok");
        } else {
          toast("导入失败，请检查文件格式", "error");
          return false;
        }
      },
    });
  });

  host.querySelector("#batchRenameBtn")?.addEventListener("click", () => {
    const selList = names();
    const selItems = selList.slice(0, 6).map((n) => state.items.find((x) => x.name === n)).filter(Boolean);
    const computeNewBase = (base, op, val, oldV, newV) => {
      if (op === "add_prefix") return val ? `${val}${base}` : base;
      if (op === "add_suffix") return val ? `${base}${val}` : base;
      if (op === "delete") {
        const toks = val.split(/[,，]/).map((t) => t.trim()).filter(Boolean);
        let out = base;
        toks.forEach((t) => { out = out.replaceAll(t, ""); });
        return out || base;
      }
      if (op === "replace") return oldV ? base.replaceAll(oldV, newV) : base;
      return base;
    };

    openModal({
      title: `批量规范命名（${selList.length} 项）`,
      confirmText: "执行重命名",
      wide: true,
      bodyHtml: `
        <div class="form-grid-2">
          <label class="field">
            <span>命名规则</span>
            <select id="brOp">
              <option value="add_prefix">添加前缀</option>
              <option value="add_suffix">添加后缀</option>
              <option value="replace">替换字符串</option>
              <option value="delete">删除指定词（逗号分隔）</option>
            </select>
          </label>
          <label class="field" id="brValWrap">
            <span id="brValLabel">前缀 / 后缀 / 删除词</span>
            <input id="brVal" placeholder="例如：ev_gt_" />
          </label>
          <label class="field hidden" id="brOldWrap">
            <span>原字符串</span>
            <input id="brOld" placeholder="例如：raw_" />
          </label>
          <label class="field hidden" id="brNewWrap">
            <span>替换为</span>
            <input id="brNew" placeholder="例如：std_" />
          </label>
        </div>
        <div class="diff-preview-box" id="brDiffPreview"></div>
      `,
      onMount: (el) => {
        const opSel = el.querySelector("#brOp");
        const syncVisibility = () => {
          const isRep = opSel.value === "replace";
          el.querySelector("#brValWrap")?.classList.toggle("hidden", isRep);
          el.querySelector("#brOldWrap")?.classList.toggle("hidden", !isRep);
          el.querySelector("#brNewWrap")?.classList.toggle("hidden", !isRep);
        };
        const updateDiff = () => {
          const op = opSel.value;
          const val = el.querySelector("#brVal")?.value || "";
          const oldV = el.querySelector("#brOld")?.value || "";
          const newV = el.querySelector("#brNew")?.value || "";
          const box = el.querySelector("#brDiffPreview");
          if (!box) return;
          box.innerHTML = `
            <div class="diff-preview-title">文件名实时变更预览（前 ${selItems.length} 项）</div>
            ${selItems.map((it) => {
              const base = it.name.split("/").pop();
              const next = computeNewBase(base, op, val, oldV, newV);
              const changed = next !== base;
              return `
                <div class="diff-row">
                  <span class="diff-before">- ${escapeHtml(base)}</span>
                  <span class="${changed ? "diff-after" : "diff-row-name"}">+ ${escapeHtml(next)}</span>
                </div>
              `;
            }).join("")}
          `;
        };
        syncVisibility();
        updateDiff();
        opSel?.addEventListener("change", () => { syncVisibility(); updateDiff(); });
        ["#brVal", "#brOld", "#brNew"].forEach((s) => el.querySelector(s)?.addEventListener("input", updateDiff));
      },
      onConfirm: async (el) => {
        const op = el.querySelector("#brOp").value;
        const val = el.querySelector("#brVal")?.value || "";
        const oldV = el.querySelector("#brOld")?.value || "";
        const newV = el.querySelector("#brNew")?.value || "";
        if (op === "replace" && !oldV) {
          toast("请输入需要替换的原字符串", "warn");
          return false;
        }
        if (op !== "replace" && !val) {
          toast("请输入命名规则文本", "warn");
          return false;
        }
        try {
          const res = await apiPost("/batch/rename", {
            names: selList,
            operation: op,
            value: val,
            old_value: oldV,
            new_value: newV,
          });
          state.selection.clear();
          state.projectDirty = Boolean(state.activeProjectId);
          state.imageVersion += 1;
          toast(`已重命名 ${res.changed || 0} 项`, "ok");
          await actions.refreshItems();
        } catch (err) {
          toast(err.message, "error");
          return false;
        }
      },
    });
  });

  host.querySelector("#batchPhraseBtn")?.addEventListener("click", () => {
    const selItems = names().slice(0, 4).map((n) => state.items.find((x) => x.name === n)).filter(Boolean);
    const computePreview = (rawText, op, a, b) => {
      const segs = String(rawText || "").split(/[,，;\n；。]+/).map((s) => s.trim()).filter(Boolean);
      const targets = a.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
      if (!targets.length) return rawText || "（空）";
      if (op === "add_after") {
        const next = [...segs];
        targets.forEach((t) => { if (!next.some((x) => x.toLowerCase() === t.toLowerCase())) next.push(t); });
        return next.join(", ");
      }
      if (op === "add_before") {
        const adds = targets.filter((t) => !segs.some((x) => x.toLowerCase() === t.toLowerCase()));
        return [...adds, ...segs].join(", ");
      }
      if (op === "delete") {
        const low = new Set(targets.map((t) => t.toLowerCase()));
        return segs.filter((s) => !low.has(s.toLowerCase())).join(", ") || "（空）";
      }
      // replace
      const oldLow = a.trim().toLowerCase();
      return segs.map((s) => (s.toLowerCase() === oldLow ? b.trim() : s)).filter(Boolean).join(", ") || "（空）";
    };

    openModal({
      title: `批量修改 Caption 短语（${names().length} 项）`,
      confirmText: "执行",
      wide: true,
      bodyHtml: `
        <label class="field"><span>操作类型</span>
          <select id="bpOp">
            <option value="add_after">末尾追加短语</option>
            <option value="add_before">开头插入短语</option>
            <option value="delete">删除包含短语</option>
            <option value="replace">替换短语</option>
          </select>
        </label>
        <label class="field"><span>短语内容 / 旧短语（逗号分隔）</span><input id="bpA" placeholder="例如：studio lighting" /></label>
        <label class="field"><span>替换为新短语（仅替换模式）</span><input id="bpB" placeholder="留空表示删除" /></label>
        <div class="diff-preview-box" id="bpDiffPreview"></div>
      `,
      onMount: (el) => {
        const updateDiff = () => {
          const op = el.querySelector("#bpOp").value;
          const a = el.querySelector("#bpA").value.trim();
          const b = el.querySelector("#bpB").value.trim();
          const box = el.querySelector("#bpDiffPreview");
          if (!box) return;
          box.innerHTML = `
            <div class="diff-preview-title">实时变更预览（前 ${selItems.length} 项）</div>
            ${selItems.map((it) => {
              const before = String(it.caption_preview || "").trim();
              const after = computePreview(before, op, a, b);
              return `
                <div class="diff-row">
                  <span class="diff-row-name">${escapeHtml(it.name.split("/").pop())}</span>
                  <span class="diff-before">- ${escapeHtml(before || "（空）")}</span>
                  <span class="diff-after">+ ${escapeHtml(after)}</span>
                </div>
              `;
            }).join("")}
          `;
        };
        updateDiff();
        ["#bpOp", "#bpA", "#bpB"].forEach((sel) => {
          const node = el.querySelector(sel);
          node?.addEventListener("input", updateDiff);
          node?.addEventListener("change", updateDiff);
        });
      },
      onConfirm: async (el) => {
        const op = el.querySelector("#bpOp").value;
        const a = el.querySelector("#bpA").value.trim();
        const b = el.querySelector("#bpB").value.trim();
        if (!a) return false;
        try {
          let res;
          if (op === "add_after" || op === "add_before") {
            res = await apiPost("/batch/add-segments", { names: names(), segments: a.split(/[,，]/), position: op === "add_before" ? "before" : "after" });
          } else if (op === "delete") {
            res = await apiPost("/batch/delete-segments", { names: names(), segments: a.split(/[,，]/) });
          } else {
            res = await apiPost("/batch/replace-segment", { names: names(), old_segment: a, new_segment: b });
          }
          toast(`已修改 ${res.changed || 0} 项 Caption`, "ok");
          await actions.refreshItems();
        } catch (err) { toast(err.message, "error"); }
      },
    });
  });

  host.querySelector("#batchAiBtn")?.addEventListener("click", () => actions.startBatchCaption(names()));
}
