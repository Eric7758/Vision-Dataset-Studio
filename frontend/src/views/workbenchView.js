import { apiPost, imageUrl } from "../api/client.js";
import {
  escapeHtml,
  formatRes,
  hasWorkspaceItems,
  savePref,
  state,
} from "../state/store.js";
import { icons } from "../components/icons.js";
import { openConfirmModal, openPromptModal, showPopover } from "../components/modal.js";
import { toast } from "../components/toast.js";
import { bindTurntableCompass, renderTurntableCompassHtml } from "../components/turntableCompass.js";
import {
  attachFocalCropBox,
  attachOpticalLoupe,
  renderDiffHeatmapCanvas,
  renderProportionGuidesSvg,
  renderSobelContourCanvas,
  renderZebraCanvas,
} from "../components/opticalCanvas.js";
import { analyzeCaptionSync, classifyPhrase } from "../components/captionLinter.js";

const BUILTIN_AUTO_PRESETS = [
  {
    id: "builtin_ext_sketch",
    label: "外饰概念草图",
    desc: "外饰 · 草图 · 棚拍柔光",
    automotive: { domain: "exterior", stage: "sketch", lighting: "studio_soft", style_tags: ["minimalist"] },
  },
  {
    id: "builtin_ext_studio",
    label: "影棚定稿效果图",
    desc: "外饰 · 效果图 · 轮廓硬光",
    automotive: { domain: "exterior", stage: "render", lighting: "studio_rim", style_tags: ["aerodynamic"], cmf_features: ["metallic_paint"] },
  },
  {
    id: "builtin_int_cmf",
    label: "内饰 CMF 座舱",
    desc: "内饰 · 效果图 · 棚拍柔光",
    automotive: { domain: "interior", stage: "render", viewpoint: "cockpit", lighting: "studio_soft", cmf_features: ["nappa_leather", "ambient_light"] },
  },
  {
    id: "builtin_detail_wheel",
    label: "灯组/轮毂特写",
    desc: "细节 · 效果图 · 轮廓硬光",
    automotive: { domain: "detail", stage: "render", viewpoint: "headlamp", lighting: "studio_rim", cmf_features: ["lightbar"] },
  },
];

let saveTimer = 0;
let activeLoupeCleanup = null;
let activeCropController = null;
let telemetryListenerBound = false;
let currentLinterIssues = [];
let latestActions = null;

export function cleanupOpticalEffects() {
  if (activeLoupeCleanup) {
    activeLoupeCleanup();
    activeLoupeCleanup = null;
  }
  if (activeCropController) {
    activeCropController.destroy();
    activeCropController = null;
  }
  document.querySelector(".optical-loupe")?.remove();
}

function exposureLabelZh(label) {
  const map = {
    balanced: "均衡",
    low_key: "暗调低光",
    highlight_clip: "高光溢出",
    dark: "偏暗",
    bright: "偏亮",
  };
  return map[label] || "—";
}

function activeRolesFor(item) {
  const cc = state.workspace?.settings?.control_count ?? 1;
  const roles = [];
  for (let i = 1; i <= cc; i++) roles.push(`control${i}`);
  roles.push("result");
  return roles.filter((r) => item.exists?.[r]);
}

function approxWords(text) {
  const s = String(text || "").trim();
  if (!s) return 0;
  const cjk = (s.match(/[\u4e00-\u9fff]/g) || []).length;
  const ascii = s.split(/\s+/).filter((t) => /[a-zA-Z0-9]/.test(t)).length;
  return cjk > ascii ? Math.max(1, Math.round(cjk / 2) + ascii) : Math.max(1, ascii);
}

function renderTelemetryInner() {
  const tel = state.telemetry;
  if (!tel) {
    return `<div style="font-size:11px;color:var(--text-muted)">正在分析 CMF 漆面色卡与画质遥测…</div>`;
  }
  const q = tel.quality || {};
  const palette = Array.isArray(tel.palette) ? tel.palette : [];
  const align = tel.alignment;
  const sharpColor = (q.sharpness || 0) < 22 ? "var(--status-rejected)" : ((q.sharpness || 0) < 40 ? "var(--status-pending)" : "var(--status-approved)");
  const alignColor = !align ? "var(--text-muted)" : (align.score >= 75 ? "var(--status-approved)" : (align.score >= 55 ? "var(--status-pending)" : "var(--status-rejected)"));

  return `
    ${palette.length ? `
      <div class="cmf-swatch-row">
        ${palette.map((sw) => `
          <button class="cmf-swatch" type="button" data-cmf-prompt="${escapeHtml(sw.prompt_en)}"
                  title="点击追加漆面描述至 Caption：${escapeHtml(sw.prompt_en)} (${sw.hex})">
            <span class="cmf-swatch-color" style="background:${escapeHtml(sw.hex)}"></span>
            <span class="cmf-swatch-name">${escapeHtml(sw.name_zh)}</span>
            <span class="cmf-swatch-pct">${sw.pct}%</span>
          </button>
        `).join("")}
      </div>
    ` : ""}
    <div class="telemetry-metrics">
      <div class="tel-cell">
        <span class="tel-label">锐度指数</span>
        <span class="tel-val" style="color:${sharpColor}">${q.sharpness ?? "—"}</span>
      </div>
      <div class="tel-cell">
        <span class="tel-label">曝光状态</span>
        <span class="tel-val" style="font-size:10.5px">${exposureLabelZh(q.exposure_label)}</span>
      </div>
      <div class="tel-cell">
        <span class="tel-label">${align ? "对齐度" : "就绪度"}</span>
        <span class="tel-val" style="color:${align ? alignColor : "var(--status-info)"}">${align ? `${align.score.toFixed(1)}%` : `${tel.readiness_score ?? 0}`}</span>
      </div>
    </div>
  `;
}

function renderOpticalSubbar(item) {
  const opt = state.optical;
  const hasC1 = Boolean(item?.exists?.control1);
  const hasRes = Boolean(item?.exists?.result);
  const isOverlay = state.viewMode === "overlay";

  return `
    <div class="optical-subbar">
      <div class="optical-subbar-group">
        <button class="opt-btn cyan ${opt.loupe ? "active" : ""}" type="button" id="optLoupeBtn" title="3× 光学放大镜 (L)">${icons.loupe(12)}<span>放大镜</span></button>
        <button class="opt-btn ${opt.zebra ? "active" : ""}" type="button" id="optZebraBtn" title="Alias 等照度斑马线 (Z)">${icons.zebra(12)}<span>斑马线</span></button>
        <button class="opt-btn ${opt.shadowLift ? "active" : ""}" type="button" id="optLiftBtn" title="暗部提亮 +1.5EV"><span>暗部提亮</span></button>
        <button class="opt-btn ${opt.guides ? "active" : ""}" type="button" id="optGuidesBtn" title="三分法与中轴比例线 (R)">${icons.ruleGrid(12)}<span>比例线</span></button>
        <button class="opt-btn ${opt.cropMode ? "active" : ""}" type="button" id="optCropBtn" title="非破坏性配对裁切框 (C)" ${!hasRes && !hasC1 ? "disabled" : ""}>${icons.crop(12)}<span>裁切框</span></button>
      </div>

      <div class="optical-subbar-group">
        ${isOverlay && hasC1 && hasRes ? `
          ${["cyan", "amber", "white"].map((col) => {
            const hex = col === "cyan" ? "#38bdf8" : (col === "amber" ? "#f59e0b" : "#f1f5f9");
            return `<button class="opt-swatch-dot ${opt.overlayColor === col ? "active" : ""}" type="button" data-ov-color="${col}" style="background:${hex}" title="轮廓色：${col}"></button>`;
          }).join("")}
          <input class="opt-range" id="optOverlayOpacity" type="range" min="0" max="100" value="${opt.overlayOpacity}" title="叠影透明度" />
          <span class="mono" style="font-size:10px;color:var(--text-muted);min-width:28px" id="optOverlayPct">${opt.overlayOpacity}%</span>
          <button class="opt-btn ${opt.diffHeatmap ? "active" : ""}" type="button" id="optDiffBtn" title="切换边缘差异热力图"><span>差异热力</span></button>
        ` : ""}
        ${opt.cropMode ? `
          <div class="segmented" style="height:22px" id="optCropPresetSeg">
            ${[[0, "自由"], [16 / 9, "16:9"], [3 / 2, "3:2"], [4 / 3, "4:3"], [1, "1:1"]].map(([val, lbl]) => `
              <button type="button" data-aspect="${val}" class="${Math.abs(opt.cropAspect - val) < 0.01 ? "active" : ""}" style="height:18px;padding:0 5px;font-size:10px">${lbl}</button>
            `).join("")}
          </div>
          <button class="btn btn-primary btn-sm" type="button" id="optCropSaveBtn" style="height:22px;padding:0 8px;font-size:10.5px">保存裁切</button>
          ${item?.focal_crop ? `<button class="btn btn-danger btn-sm" type="button" id="optCropClearBtn" style="height:22px;padding:0 7px;font-size:10.5px">清除</button>` : ""}
          <button class="btn btn-sm" type="button" id="optCropCancelBtn" style="height:22px;padding:0 7px;font-size:10.5px">取消</button>
        ` : ""}
      </div>
    </div>
  `;
}

function renderStageContent(item) {
  const hasRes = Boolean(item.exists?.result);
  const hasC1 = Boolean(item.exists?.control1);
  const refresh = state.imageVersion;
  const opt = state.optical;
  const liftCls = opt.shadowLift ? "shadow-lift" : "";
  const cropBadge = !opt.cropMode && item.focal_crop ? `<span class="crop-badge-saved">已设非破坏性裁切</span>` : "";

  if (state.peekControl && hasC1) {
    return `
      <div class="stage-single">
        <span class="stage-corner-tag left">瞬时对比 · Control 1</span>
        <div class="stage-img-transform" id="stageTransform" style="transform:translate(${state.panX}px,${state.panY}px) scale(${state.zoom})">
          <img src="${imageUrl("control1", item.name, { refresh })}" alt="Control 1" crossorigin="anonymous" />
        </div>
      </div>
    `;
  }

  if (state.viewMode === "overlay" && hasRes && hasC1) {
    return `
      <div class="optical-frame" id="opticalFrame">
        ${cropBadge}
        <span class="stage-corner-tag left">${opt.diffHeatmap ? "差异热力图" : "Sobel 轮廓叠影"} · ${opt.overlayOpacity}%</span>
        <img class="optical-base-img ${liftCls}" id="opticalBaseImg" src="${imageUrl("result", item.name, { refresh })}" alt="Result" crossorigin="anonymous" />
        <canvas class="optical-canvas-layer" id="wbOverlayCanvas"></canvas>
        ${opt.zebra ? `<canvas class="optical-canvas-layer" id="wbZebraCanvas"></canvas>` : ""}
        ${opt.guides ? renderProportionGuidesSvg() : ""}
      </div>
    `;
  }

  if (state.viewMode === "curtain" && hasRes && hasC1 && !opt.cropMode) {
    const pct = Math.max(0, Math.min(100, state.curtainPos));
    return `
      <div class="curtain-frame" id="curtainFrame">
        ${cropBadge}
        <span class="stage-corner-tag left">Control 1 草图</span>
        <span class="stage-corner-tag right">Result 效果图</span>
        <img class="curtain-img ${liftCls}" id="curtainBaseImg" src="${imageUrl("result", item.name, { refresh })}" alt="Result" crossorigin="anonymous" />
        <img class="curtain-img" id="curtainTopImg" src="${imageUrl("control1", item.name, { refresh })}" alt="Control 1" crossorigin="anonymous"
             style="clip-path: inset(0 ${100 - pct}% 0 0)" />
        ${opt.zebra ? `<canvas class="optical-canvas-layer" id="wbZebraCanvas"></canvas>` : ""}
        ${opt.guides ? renderProportionGuidesSvg() : ""}
        <div class="curtain-divider" id="curtainDivider" style="left:${pct}%">
          <div class="curtain-handle" title="拖动对比草图与效果图">${icons.arrowsH(13)}</div>
        </div>
      </div>
    `;
  }

  if ((state.viewMode === "compare" || (state.viewMode === "grid" && activeRolesFor(item).length >= 2)) && !opt.cropMode) {
    const roles = state.viewMode === "compare"
      ? (hasC1 && hasRes ? ["control1", "result"] : activeRolesFor(item))
      : activeRolesFor(item);
    const roleLabels = { control1: "Control 1", control2: "Control 2", control3: "Control 3", result: "Result" };
    return `
      <div class="stage-grid ${roles.length === 1 ? "cols-1" : ""} ${roles.length > 2 ? "rows-2" : ""}">
        ${roles.map((r) => `
          <div class="stage-cell">
            <span class="stage-cell-meta">${roleLabels[r] || r} · ${escapeHtml(formatRes(item.resolution?.[r]))}</span>
            <img class="${r === "result" ? liftCls : ""}" src="${imageUrl(r, item.name, { refresh })}" alt="${r}" crossorigin="anonymous" />
          </div>
        `).join("")}
      </div>
    `;
  }

  // Default single view (also hosts interactive crop box cleanly)
  const role = hasRes ? "result" : (hasC1 ? "control1" : "");
  if (!role) return `<div class="stage-empty-slot">该条目没有可用图片</div>`;
  const overlayFallbackTag = state.viewMode === "overlay" && !hasC1
    ? `<span class="stage-corner-tag left">缺少 Control 1，已回退单图预览</span>`
    : "";
  return `
    <div class="stage-single" id="stageSingle">
      <div class="optical-frame" id="opticalFrame">
        ${cropBadge}
        ${overlayFallbackTag}
        <div class="stage-img-transform" id="stageTransform" style="position:relative;display:inline-grid;place-items:center;transform:translate(${state.panX}px,${state.panY}px) scale(${state.zoom})">
          <img class="optical-base-img ${liftCls}" id="opticalBaseImg" style="grid-area:1/1" src="${imageUrl(role, item.name, { refresh })}" alt="${escapeHtml(item.name)}" crossorigin="anonymous" />
          ${opt.zebra ? `<canvas class="optical-canvas-layer" id="wbZebraCanvas" style="grid-area:1/1"></canvas>` : ""}
        </div>
        ${opt.guides ? renderProportionGuidesSvg() : ""}
      </div>
    </div>
  `;
}

function renderInspector(item) {
  const tax = state.taxonomy || {};
  const auto = item.automotive || {};
  const status = item.status || "pending";
  const rating = Number(item.rating || 0);
  const words = approxWords(state.captionDraft);
  const saveLabelMap = { idle: "", dirty: "未保存", saving: "保存中…", saved: "已自动保存", error: "保存失败" };
  const segments = String(state.captionDraft || "")
    .split(/[,，;\n；。]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  return `
    <section class="insp-section">
      <div class="triage-row">
        <button class="triage-btn approved ${status === "approved" ? "active" : ""}" type="button" data-set-status="approved" title="通过 (P)">${icons.check(13)}<span>通过</span></button>
        <button class="triage-btn pending ${status === "pending" ? "active" : ""}" type="button" data-set-status="pending" title="待审 (U)"><span>待审</span></button>
        <button class="triage-btn rejected ${status === "rejected" ? "active" : ""}" type="button" data-set-status="rejected" title="剔除 (X)">${icons.x(13)}<span>剔除</span></button>
      </div>
      <div class="rating-row">
        <div class="stars" role="group" aria-label="评分">
          ${[1, 2, 3, 4, 5].map((n) => `
            <button class="star-btn ${n <= rating ? "filled" : ""}" type="button" data-rate="${n}" title="${n} 星 (${n})">${icons.star(13, n <= rating)}</button>
          `).join("")}
        </div>
        <button class="btn btn-ghost btn-sm" type="button" id="wbExcludeBtn" title="从导出集中排除（不删源文件）">排除导出</button>
      </div>
    </section>

    <section class="insp-section">
      <div class="insp-head">
        <span class="insp-title">CMF 漆面色卡 & 物理画质</span>
        <span class="mono" style="font-size:9.5px;color:var(--text-muted)">点击色卡追加词条</span>
      </div>
      <div class="telemetry-card" id="wbTelemetryHost">
        ${renderTelemetryInner()}
      </div>
    </section>

    <section class="insp-section">
      <div class="insp-head" style="flex-wrap:wrap;gap:4px">
        <span class="insp-title">汽车设计属性</span>
        <div class="form-row" style="gap:3px;flex-wrap:wrap">
          <button class="btn btn-sm" type="button" id="wbInheritBtn" style="height:22px;padding:0 6px;font-size:10px" title="沿用上一张的非视角属性 (Alt+V)">沿用上张</button>
          <button class="btn btn-sm" type="button" id="wbCopyAttrBtn" style="height:22px;padding:0 6px;font-size:10px" title="复制属性 (⇧C)">${icons.copy(10)}</button>
          <button class="btn btn-sm" type="button" id="wbPasteAttrBtn" style="height:22px;padding:0 6px;font-size:10px" title="粘贴属性 (⇧V)" ${state.copiedAutomotive ? "" : "disabled"}>${icons.clipboard(10)}</button>
          <button class="btn btn-sm" type="button" id="wbPresetBtn" style="height:22px;padding:0 6px;font-size:10px" title="汽车属性预设方案">预设</button>
          <button class="btn btn-sm" type="button" id="wbInferBtn" style="height:22px;padding:0 6px;font-size:10px" title="本地规则推测">推测</button>
          <button class="btn btn-sm" type="button" id="wbAiExtractBtn" style="height:22px;padding:0 6px;font-size:10px" title="调用当前 AI 后端识别 JSON 属性">${icons.spark(10)}<span>AI</span></button>
        </div>
      </div>

      ${(state.singleFields || []).map((field) => {
        const cfg = tax[field];
        if (!cfg) return "";
        if (field === "viewpoint") {
          return `
            <div class="tax-block">
              <span class="tax-label">${escapeHtml(cfg.label_zh)}（360° 影棚转台罗盘）</span>
              <div id="wbCompassHost">
                ${renderTurntableCompassHtml({
                  mode: "interactive",
                  selectedId: auto.viewpoint || "",
                  taxonomyOptions: cfg.options,
                })}
              </div>
            </div>
          `;
        }
        return `
          <div class="tax-block">
            <span class="tax-label">${escapeHtml(cfg.label_zh)}</span>
            <div class="chip-group">
              ${cfg.options.map((opt) => `
                <button class="tax-chip ${auto[field] === opt.id ? "selected" : ""}" type="button"
                        data-tax-single="${field}" data-tax-val="${escapeHtml(opt.id)}">${escapeHtml(opt.zh)}</button>
              `).join("")}
            </div>
          </div>
        `;
      }).join("")}

      ${(state.multiFields || []).map((field) => {
        const cfg = tax[field];
        if (!cfg) return "";
        const activeList = Array.isArray(auto[field]) ? auto[field] : [];
        return `
          <div class="tax-block">
            <span class="tax-label">${escapeHtml(cfg.label_zh)}</span>
            <div class="chip-group">
              ${cfg.options.map((opt) => `
                <button class="tax-chip multi ${activeList.includes(opt.id) ? "selected" : ""}" type="button"
                        data-tax-multi="${field}" data-tax-val="${escapeHtml(opt.id)}">${escapeHtml(opt.zh)}</button>
              `).join("")}
            </div>
          </div>
        `;
      }).join("")}

      <label class="tax-block">
        <span class="tax-label">设计备注（随合成拼入 Caption）</span>
        <input id="wbAutoNotes" value="${escapeHtml(auto.notes || "")}" placeholder="如：liquid silver paint, brushed wheels" />
      </label>

      <div class="form-row">
        <button class="btn btn-primary btn-sm" type="button" id="wbCompileEnBtn" style="flex:1">${icons.wand(11)}<span>合成 EN</span></button>
        <button class="btn btn-sm" type="button" id="wbCompileZhBtn" style="flex:1">合成中文</button>
        <button class="btn btn-sm" type="button" id="wbCompilePairBtn" title="生成草图到效果图的图生图指令">改型指令</button>
      </div>
    </section>

    <section class="insp-section">
      <div class="insp-head">
        <span class="insp-title">Caption 精标</span>
        <div class="form-row" style="gap:4px">
          <button class="btn btn-sm" type="button" id="wbGlobalLexBtn" title="查看高频全局短语">词库</button>
          <button class="btn btn-sm" type="button" id="wbTranslateBtn" title="翻译为中文">${icons.translate(11)}</button>
          <button class="btn btn-sm" type="button" id="wbAiCaptionBtn" title="AI 生成 Caption (⌘Enter)">${icons.spark(11)}<span>AI</span></button>
        </div>
      </div>

      <textarea class="caption-textarea" id="wbCaptionInput" placeholder="编辑自然语言 Caption，或点击上方「合成 EN」由汽车属性自动生成…">${escapeHtml(state.captionDraft)}</textarea>
      <div class="caption-meta-row">
        <span class="mono" id="wbWordCount">${words} 词 · ${segments.length} 片段</span>
        <span class="save-indicator ${state.saveState}" id="wbSaveState">${saveLabelMap[state.saveState] || ""}</span>
      </div>

      <div id="wbCaptionQualityHost">${renderCaptionQualityHtml(state.captionDraft, auto)}</div>

      <div class="phrase-chips" id="wbPhraseChips">
        ${renderSemanticPhraseChipsHtml(segments)}
      </div>

      ${state.translatedText ? `<div class="translated-preview" id="wbTranslatedBox">${escapeHtml(state.translatedText)}</div>` : ""}

      <div class="tax-block">
        <div class="insp-head">
          <span class="tax-label">快捷短语</span>
          <button class="btn btn-ghost btn-sm" type="button" id="wbAddQuickBtn" style="height:18px;font-size:10px">+ 添加</button>
        </div>
        <div class="chip-group">
          ${state.quickPhrases.map((p) => `<button class="quick-phrase-chip" type="button" data-quick-phrase="${escapeHtml(p)}">${escapeHtml(p)}</button>`).join("")}
        </div>
      </div>
    </section>
  `;
}

function renderCaptionQualityHtml(text, auto) {
  const trigger = state.activeProjectProfile?.trigger_word || "";
  const report = analyzeCaptionSync(text, auto || {}, state.taxonomy, trigger);
  currentLinterIssues = report.issues || [];
  const pct = Math.min(100, Math.round((report.clipTokens / 77) * 100));
  const statusColor = report.budgetState === "over"
    ? "var(--status-rejected)"
    : (report.budgetState === "warn" ? "var(--status-pending)" : "var(--status-approved)");

  return `
    <div class="token-meter" title="CLIP 77-Token 预算估算（超出部分在 SDXL/部分管线会被截断）">
      <div class="token-meter-head">
        <span>CLIP ~<strong style="color:${statusColor}">${report.clipTokens}</strong>/77 tokens</span>
        <span>${report.budgetState === "over" ? "超出预算" : (report.budgetState === "warn" ? "接近上限" : "健康")}</span>
      </div>
      <div class="token-meter-track">
        <div class="token-meter-fill ${report.budgetState}" style="width:${pct}%"></div>
      </div>
    </div>
    ${currentLinterIssues.length ? `
      <div class="linter-list">
        ${currentLinterIssues.map((iss, idx) => `
          <div class="linter-item ${iss.severity === "err" ? "err" : (iss.severity === "warn" ? "warn" : "")}">
            <span class="linter-item-msg">${escapeHtml(iss.message)}</span>
            ${iss.apply && iss.fixLabel ? `<button class="btn btn-sm" type="button" data-lint-fix="${idx}" style="height:20px;padding:0 6px;font-size:10px;flex-shrink:0">${escapeHtml(iss.fixLabel)}</button>` : ""}
          </div>
        `).join("")}
      </div>
    ` : (String(text || "").trim() ? `
      <div style="display:inline-flex;align-items:center;gap:4px;font-size:10.5px;color:var(--status-approved)">
        ${icons.sparkCheck(12)}<span>Caption 与汽车结构化属性一致</span>
      </div>
    ` : "")}
  `;
}

function renderSemanticPhraseChipsHtml(segments) {
  const trigger = state.activeProjectProfile?.trigger_word || "";
  return segments.map((seg, i) => {
    const cat = classifyPhrase(seg, state.taxonomy, trigger);
    return `
      <span class="phrase-chip cat-${escapeHtml(cat)}" title="点击文字置顶为权重第 1 位 · 类别：${cat}">
        <span class="phrase-chip-text" data-promote-seg="${i}">${escapeHtml(seg)}</span>
        <button type="button" data-del-seg="${i}" aria-label="移除片段">×</button>
      </span>
    `;
  }).join("");
}

function appendPhraseToCaption(phrase, actions, label = "追加短语") {
  const prev = state.captionDraft || "";
  const trimmed = prev.trim();
  if (trimmed.toLowerCase().includes(phrase.toLowerCase())) {
    toast("Caption 中已包含该描述", "info", 1200);
    return;
  }
  const next = trimmed ? `${trimmed.replace(/[,，.。;\s]+$/, "")}, ${phrase}` : phrase;
  applyCaptionChange(next, prev, actions, label);
}

function applyCaptionChange(next, prev, actions, undoLabel = "Caption 修改") {
  const capBox = document.querySelector("#wbCaptionInput");
  if (capBox) capBox.value = next;
  state.captionDraft = next;
  refreshPhraseChipsOnly(next);
  scheduleSaveCaption();
  if (actions && prev !== next) {
    const targetName = state.currentName;
    actions.pushUndo({
      label: undoLabel,
      undo: async () => {
        await apiPost("/item/save", { name: targetName, text: prev });
        if (state.currentName === targetName) {
          state.captionDraft = prev;
          state.captionSaved = prev;
          const b = document.querySelector("#wbCaptionInput");
          if (b) b.value = prev;
          refreshPhraseChipsOnly(prev);
          updateSaveIndicator("saved");
        }
      },
      redo: async () => {
        await apiPost("/item/save", { name: targetName, text: next });
        if (state.currentName === targetName) {
          state.captionDraft = next;
          state.captionSaved = next;
          const b = document.querySelector("#wbCaptionInput");
          if (b) b.value = next;
          refreshPhraseChipsOnly(next);
          updateSaveIndicator("saved");
        }
      },
    });
  }
}

function bindTelemetrySwatches(container, actions) {
  container?.querySelectorAll("[data-cmf-prompt]").forEach((btn) => {
    btn.addEventListener("click", () => {
      appendPhraseToCaption(btn.dataset.cmfPrompt, actions, "追加 CMF 漆面色");
      toast(`已追加漆面词：${btn.dataset.cmfPrompt}`, "ok", 1400);
    });
  });
}

export function renderWorkbenchView(host, actions) {
  latestActions = actions;
  cleanupOpticalEffects();

  if (!telemetryListenerBound) {
    telemetryListenerBound = true;
    window.addEventListener("vds:telemetry-updated", () => {
      const telHost = document.querySelector("#wbTelemetryHost");
      if (!telHost) return;
      telHost.innerHTML = renderTelemetryInner();
      bindTelemetrySwatches(telHost, actions);
    });
  }

  if (!hasWorkspaceItems()) {
    host.innerHTML = `
      <div class="empty-studio">
        <div class="empty-card">
          <h1>尚未加载数据集</h1>
          <p>请先打开本地目录或加载内置汽车设计示例集，再进入影棚精标工作台。</p>
          <div class="empty-actions">
            <button class="btn btn-primary" type="button" id="wbEmptyDemo">体验汽车设计示例集</button>
            <button class="btn" type="button" id="wbEmptyOpen">打开本地目录</button>
          </div>
        </div>
      </div>
    `;
    host.querySelector("#wbEmptyDemo")?.addEventListener("click", () => actions.loadDemo());
    host.querySelector("#wbEmptyOpen")?.addEventListener("click", () => actions.openWorkspaceDrawer("dirs"));
    return;
  }

  const item = state.currentItem;
  const resMismatch = Boolean(item?.flags?.resolution_mismatch);

  // Filmstrip filter & triage progress bar
  const totalCount = state.items.length;
  const approvedCount = state.items.filter((x) => x.status === "approved").length;
  const rejectedCount = state.items.filter((x) => x.status === "rejected").length;
  const pendingCount = Math.max(0, totalCount - approvedCount - rejectedCount);
  const pApp = totalCount ? (approvedCount / totalCount) * 100 : 0;
  const pPend = totalCount ? (pendingCount / totalCount) * 100 : 0;
  const pRej = totalCount ? (rejectedCount / totalCount) * 100 : 0;

  const visibleFilmItems = state.items.filter((it) => {
    if (state.filmFilter === "pending") return (it.status || "pending") === "pending";
    if (state.filmFilter === "no_txt") return !it.exists?.txt;
    return true;
  });
  const idx = state.items.findIndex((x) => x.name === state.currentName);

  host.innerHTML = `
    <div class="workbench-layout">
      <aside class="filmstrip-rail ${state.filmCollapsed ? "collapsed" : ""}" aria-label="胶片队列">
        <div class="rail-head">
          <span class="mono">${idx >= 0 ? `${idx + 1} / ${totalCount}` : totalCount}</span>
          <button class="icon-btn" type="button" id="wbCollapseFilm" style="width:22px;height:22px" title="折叠胶片栏 ([)">${icons.panelLeft(13)}</button>
        </div>
        <div class="film-progress-track" title="通过 ${approvedCount} · 待审 ${pendingCount} · 剔除 ${rejectedCount}">
          <span class="film-prog-seg approved" style="width:${pApp.toFixed(1)}%"></span>
          <span class="film-prog-seg pending" style="width:${pPend.toFixed(1)}%"></span>
          <span class="film-prog-seg rejected" style="width:${pRej.toFixed(1)}%"></span>
        </div>
        <div class="film-filter-row" id="wbFilmFilterRow">
          <button class="film-filter-btn ${state.filmFilter === "all" ? "active" : ""}" type="button" data-ff="all">全部</button>
          <button class="film-filter-btn ${state.filmFilter === "pending" ? "active" : ""}" type="button" data-ff="pending">未审</button>
          <button class="film-filter-btn ${state.filmFilter === "no_txt" ? "active" : ""}" type="button" data-ff="no_txt">缺标</button>
        </div>
        <div class="filmstrip-list" id="wbFilmList">
          ${visibleFilmItems.length ? visibleFilmItems.map((it) => {
            const role = it.exists?.result ? "result" : "control1";
            const shortName = it.name.split("/").pop();
            return `
              <button class="film-item ${it.name === state.currentName ? "active" : ""}" type="button" data-film="${escapeHtml(it.name)}">
                <div class="film-thumb-wrap">
                  <img src="${imageUrl(role, it.name, { thumb: true, width: 280, height: 175, refresh: state.imageVersion })}" loading="lazy" alt="" />
                  <span class="status-dot film-status-dot ${escapeHtml(it.status || "pending")}"></span>
                </div>
                <div class="film-name-row">
                  <span class="film-name">${escapeHtml(shortName)}</span>
                  ${!it.exists?.txt ? `<span style="font-size:9px;color:var(--status-pending)">缺</span>` : ""}
                </div>
              </button>
            `;
          }).join("") : `<div style="padding:18px 8px;text-align:center;color:var(--text-muted);font-size:11px">当前筛选下无条目</div>`}
        </div>
      </aside>

      <section class="canvas-column">
        <div class="canvas-toolbar">
          <div class="canvas-toolbar-left">
            ${state.filmCollapsed ? `<button class="icon-btn" type="button" id="wbExpandFilm" title="展开胶片栏 ([)">${icons.panelLeft(13)}</button>` : ""}
            <button class="icon-btn" type="button" id="wbPrevBtn" title="上一张 (← / K)" ${idx <= 0 ? "disabled" : ""}>${icons.chevronLeft(14)}</button>
            <button class="icon-btn" type="button" id="wbNextBtn" title="下一张 (→ / J)" ${idx < 0 || idx >= totalCount - 1 ? "disabled" : ""}>${icons.chevronRight(14)}</button>
            ${item ? `
              <button class="canvas-filename" type="button" id="wbRenameBtn" title="点击重命名">${escapeHtml(item.name)}</button>
              <span class="canvas-res">${escapeHtml(formatRes(item.resolution?.result))}</span>
              ${resMismatch ? `<button class="badge err" type="button" id="wbMatchResBtn" title="点击将控制图对齐至结果图尺寸">尺寸不一致 · 对齐</button>` : ""}
            ` : ""}
          </div>

          <div class="canvas-toolbar-right">
            <button class="opt-btn ${state.autoAdvance ? "active" : ""}" type="button" id="wbAutoAdvanceBtn" title="评审通过 (P) 或剔除 (X) 后自动跳至下一张待审条目">
              ${icons.fastForward(11)}<span>自动下张</span>
            </button>
            <div class="segmented" id="wbViewModeSeg">
              <button type="button" data-vm="single" class="${state.viewMode === "single" ? "active" : ""}">单图</button>
              <button type="button" data-vm="curtain" class="${state.viewMode === "curtain" ? "active" : ""}" title="草图与效果图卷帘对比">卷帘</button>
              <button type="button" data-vm="overlay" class="${state.viewMode === "overlay" ? "active" : ""}" title="Sobel 轮廓叠影与热力图 (O)">叠影</button>
              <button type="button" data-vm="compare" class="${state.viewMode === "compare" ? "active" : ""}">并排</button>
              <button type="button" data-vm="grid" class="${state.viewMode === "grid" ? "active" : ""}">多图</button>
            </div>
            ${item?.exists?.control1 && item?.exists?.result ? `<button class="icon-btn" type="button" id="wbSwapRolesBtn" title="互换 Control 1 与 Result">${icons.swap(13)}</button>` : ""}
            <button class="btn btn-ghost btn-sm mono" type="button" id="wbZoomResetBtn" title="重置缩放 (0)">${Math.round(state.zoom * 100)}%</button>
            ${state.inspectorCollapsed ? `<button class="icon-btn" type="button" id="wbExpandInsp" title="展开精标栏 (])">${icons.panelRight(13)}</button>` : ""}
          </div>
        </div>

        ${item ? renderOpticalSubbar(item) : ""}

        <div class="canvas-stage" id="wbCanvasStage">
          ${item ? renderStageContent(item) : `<div class="stage-empty-slot">请从左侧队列选择条目</div>`}
        </div>
      </section>

      <aside class="inspector-rail ${state.inspectorCollapsed ? "collapsed" : ""}" aria-label="精标面板">
        <div class="rail-head">
          <span>精标与属性</span>
          <button class="icon-btn" type="button" id="wbCollapseInsp" style="width:22px;height:22px" title="折叠精标栏 (])">${icons.panelRight(13)}</button>
        </div>
        <div class="inspector-scroll" id="wbInspectorScroll">
          ${item ? renderInspector(item) : ""}
        </div>
      </aside>
    </div>
  `;

  bindWorkbenchEvents(host, actions, item);
}

/**
 * 局部刷新中央画布（用于按住 Space 瞬时对比控制图时避免重建右侧编辑器）
 */
export function updateCanvasStageOnly() {
  cleanupOpticalEffects();
  const stage = document.querySelector("#wbCanvasStage");
  if (!stage || !state.currentItem) return;
  stage.innerHTML = renderStageContent(state.currentItem);
  bindCanvasInteractions(stage, state.currentItem);
}

function bindCanvasInteractions(stage, item) {
  const opt = state.optical;
  const refresh = state.imageVersion;

  // Render Sobel contour overlay or diff heatmap canvas
  const ovCanvas = stage.querySelector("#wbOverlayCanvas");
  if (ovCanvas && item?.exists?.control1 && item?.exists?.result) {
    const cUrl = imageUrl("control1", item.name, { refresh });
    const rUrl = imageUrl("result", item.name, { refresh });
    const op = opt.overlayOpacity / 100;
    if (opt.diffHeatmap) {
      renderDiffHeatmapCanvas(ovCanvas, cUrl, rUrl, { opacity: op });
    } else {
      renderSobelContourCanvas(ovCanvas, cUrl, { color: opt.overlayColor, opacity: op });
    }
  }

  // Render Alias/CAS zebra isophote inspection canvas
  const zebraCanvas = stage.querySelector("#wbZebraCanvas");
  if (zebraCanvas && item) {
    const role = item.exists?.result ? "result" : "control1";
    renderZebraCanvas(zebraCanvas, imageUrl(role, item.name, { refresh }));
  }

  // Attach interactive non-destructive focal_crop box
  const optFrame = stage.querySelector("#opticalFrame");
  if (opt.cropMode && optFrame && item) {
    activeCropController = attachFocalCropBox(optFrame, item.focal_crop, {
      aspect: opt.cropAspect,
    });
  }

  // Attach 3× optical loupe (synced with overlay canvas if present)
  if (opt.loupe && !opt.cropMode) {
    const baseImg = stage.querySelector("#opticalBaseImg") || stage.querySelector("#curtainBaseImg");
    const targetBox = stage.querySelector("#opticalFrame") || stage.querySelector("#curtainFrame");
    if (baseImg && targetBox) {
      activeLoupeCleanup = attachOpticalLoupe(targetBox, baseImg, {
        zoom: 3,
        overlayCanvas: ovCanvas || null,
      });
    }
  }

  // Split curtain drag
  const frame = stage.querySelector("#curtainFrame");
  const topImg = stage.querySelector("#curtainTopImg");
  const divider = stage.querySelector("#curtainDivider");
  if (frame && topImg && divider) {
    let dragging = false;
    const updateAt = (clientX) => {
      const rect = frame.getBoundingClientRect();
      if (!rect.width) return;
      const pct = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
      state.curtainPos = pct;
      topImg.style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
      divider.style.left = `${pct}%`;
    };
    const onMove = (e) => {
      if (!dragging) return;
      const x = e.touches ? e.touches[0].clientX : e.clientX;
      updateAt(x);
    };
    const onUp = () => {
      dragging = false;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    const onDown = (e) => {
      dragging = true;
      updateAt(e.clientX);
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    };
    frame.addEventListener("pointerdown", onDown);
    return;
  }

  // Single image zoom & pan
  const single = stage.querySelector("#stageSingle");
  const tx = stage.querySelector("#stageTransform");
  if (single && tx && !opt.cropMode) {
    const apply = () => {
      tx.style.transform = `translate(${state.panX}px,${state.panY}px) scale(${state.zoom})`;
      const zr = document.querySelector("#wbZoomResetBtn");
      if (zr) zr.textContent = `${Math.round(state.zoom * 100)}%`;
    };
    single.addEventListener("wheel", (e) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 1.12 : 0.89;
      state.zoom = Math.max(0.4, Math.min(6, state.zoom * delta));
      apply();
    }, { passive: false });

    let dragging = false;
    let sx = 0;
    let sy = 0;
    single.addEventListener("pointerdown", (e) => {
      if (state.zoom <= 1.01) return;
      dragging = true;
      sx = e.clientX - state.panX;
      sy = e.clientY - state.panY;
      single.classList.add("dragging");
      single.setPointerCapture(e.pointerId);
    });
    single.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      state.panX = e.clientX - sx;
      state.panY = e.clientY - sy;
      apply();
    });
    const end = () => {
      dragging = false;
      single.classList.remove("dragging");
    };
    single.addEventListener("pointerup", end);
    single.addEventListener("pointercancel", end);
  }
}

function updateSaveIndicator(status) {
  state.saveState = status;
  const el = document.querySelector("#wbSaveState");
  if (!el) return;
  const map = { idle: "", dirty: "未保存", saving: "保存中…", saved: "已自动保存", error: "保存失败" };
  el.className = `save-indicator ${status}`;
  el.textContent = map[status] || "";
}

function bindQualityAndChips(actions) {
  const qualHost = document.querySelector("#wbCaptionQualityHost");
  qualHost?.querySelectorAll("[data-lint-fix]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const iss = currentLinterIssues[Number(btn.dataset.lintFix)];
      if (!iss || typeof iss.apply !== "function") return;
      const prev = state.captionDraft || "";
      const next = iss.apply(prev);
      applyCaptionChange(next, prev, actions, iss.fixLabel || "修正 Caption");
      toast("已应用修正", "ok", 1200);
    });
  });

  const wrap = document.querySelector("#wbPhraseChips");
  wrap?.querySelectorAll("[data-promote-seg]").forEach((el) => {
    el.addEventListener("click", () => {
      const idx = Number(el.dataset.promoteSeg);
      if (idx <= 0) return;
      const prev = state.captionDraft || "";
      const segments = prev.split(/[,，;\n；。]+/).map((s) => s.trim()).filter(Boolean);
      if (idx >= segments.length) return;
      const [picked] = segments.splice(idx, 1);
      const next = [picked, ...segments].join(", ");
      applyCaptionChange(next, prev, actions, "置顶短语");
      toast("已置顶短语权重", "ok", 1200);
    });
  });

  wrap?.querySelectorAll("[data-del-seg]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const prev = state.captionDraft || "";
      const segments = prev.split(/[,，;\n；。]+/).map((s) => s.trim()).filter(Boolean);
      const next = segments.filter((_, i) => i !== Number(btn.dataset.delSeg)).join(", ");
      applyCaptionChange(next, prev, actions, "移除短语");
    });
  });
}

function refreshPhraseChipsOnly(text) {
  const wrap = document.querySelector("#wbPhraseChips");
  const wc = document.querySelector("#wbWordCount");
  const qualHost = document.querySelector("#wbCaptionQualityHost");
  const segments = String(text || "").split(/[,，;\n；。]+/).map((s) => s.trim()).filter(Boolean);
  if (wc) wc.textContent = `${approxWords(text)} 词 · ${segments.length} 片段`;
  if (qualHost) {
    qualHost.innerHTML = renderCaptionQualityHtml(text, state.currentItem?.automotive);
  }
  if (wrap) {
    wrap.innerHTML = renderSemanticPhraseChipsHtml(segments);
  }
  bindQualityAndChips(latestActions);
}

function scheduleSaveCaption() {
  window.clearTimeout(saveTimer);
  updateSaveIndicator("dirty");
  saveTimer = window.setTimeout(() => flushCaptionSave(), 450);
}

export async function flushCaptionSave() {
  window.clearTimeout(saveTimer);
  if (!state.currentName || state.captionDraft === state.captionSaved) return true;
  const targetName = state.currentName;
  const text = state.captionDraft;
  updateSaveIndicator("saving");
  try {
    const res = await apiPost("/item/save", { name: targetName, text });
    if (state.currentName === targetName) {
      state.currentItem = res.item;
      state.captionSaved = res.item.text || "";
      updateSaveIndicator("saved");
    }
    const row = state.items.find((x) => x.name === targetName);
    if (row) {
      row.exists = res.item.exists;
      row.caption_preview = (res.item.text || "").slice(0, 120);
      row.caption_words = res.item.caption_words || 0;
    }
    if (state.activeProjectId) {
      state.projectDirty = true;
      latestActions?.refreshTopbar?.();
    }
    return true;
  } catch (err) {
    updateSaveIndicator("error");
    toast(`保存失败：${err.message}`, "error");
    return false;
  }
}

function bindWorkbenchEvents(host, actions, item) {
  host.querySelector("#wbCollapseFilm")?.addEventListener("click", () => { state.filmCollapsed = true; renderWorkbenchView(host, actions); });
  host.querySelector("#wbExpandFilm")?.addEventListener("click", () => { state.filmCollapsed = false; renderWorkbenchView(host, actions); });
  host.querySelector("#wbCollapseInsp")?.addEventListener("click", () => { state.inspectorCollapsed = true; renderWorkbenchView(host, actions); });
  host.querySelector("#wbExpandInsp")?.addEventListener("click", () => { state.inspectorCollapsed = false; renderWorkbenchView(host, actions); });

  host.querySelectorAll("[data-film]").forEach((btn) => {
    btn.addEventListener("click", () => actions.selectItem(btn.dataset.film));
  });
  host.querySelectorAll("#wbFilmFilterRow [data-ff]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.filmFilter = btn.dataset.ff;
      renderWorkbenchView(host, actions);
    });
  });
  host.querySelector("#wbAutoAdvanceBtn")?.addEventListener("click", () => {
    state.autoAdvance = !state.autoAdvance;
    savePref("autoAdvance", state.autoAdvance ? "1" : "0");
    renderWorkbenchView(host, actions);
    toast(state.autoAdvance ? "已开启评审后自动跳至下一待审" : "已关闭自动下张", "info", 1200);
  });
  host.querySelector("#wbPrevBtn")?.addEventListener("click", () => actions.stepItem(-1));
  host.querySelector("#wbNextBtn")?.addEventListener("click", () => actions.stepItem(1));

  host.querySelectorAll("#wbViewModeSeg button").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.viewMode = btn.dataset.vm;
      state.optical.cropMode = false;
      state.zoom = 1;
      state.panX = 0;
      state.panY = 0;
      savePref("viewMode", state.viewMode);
      renderWorkbenchView(host, actions);
    });
  });

  // Optical subbar bindings
  host.querySelector("#optLoupeBtn")?.addEventListener("click", () => actions.toggleOptical("loupe"));
  host.querySelector("#optZebraBtn")?.addEventListener("click", () => actions.toggleOptical("zebra"));
  host.querySelector("#optLiftBtn")?.addEventListener("click", () => actions.toggleOptical("shadowLift"));
  host.querySelector("#optGuidesBtn")?.addEventListener("click", () => actions.toggleOptical("guides"));
  host.querySelector("#optCropBtn")?.addEventListener("click", () => {
    state.optical.cropMode = !state.optical.cropMode;
    if (state.optical.cropMode) {
      state.zoom = 1;
      state.panX = 0;
      state.panY = 0;
    }
    renderWorkbenchView(host, actions);
  });

  host.querySelectorAll("[data-ov-color]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.optical.overlayColor = btn.dataset.ovColor;
      renderWorkbenchView(host, actions);
    });
  });

  const ovRange = host.querySelector("#optOverlayOpacity");
  const ovPct = host.querySelector("#optOverlayPct");
  ovRange?.addEventListener("input", () => {
    state.optical.overlayOpacity = Number(ovRange.value);
    if (ovPct) ovPct.textContent = `${ovRange.value}%`;
    const ovCanvas = host.querySelector("#wbOverlayCanvas");
    if (ovCanvas && item?.exists?.control1 && item?.exists?.result) {
      const cUrl = imageUrl("control1", item.name, { refresh: state.imageVersion });
      const rUrl = imageUrl("result", item.name, { refresh: state.imageVersion });
      if (state.optical.diffHeatmap) {
        renderDiffHeatmapCanvas(ovCanvas, cUrl, rUrl, { opacity: state.optical.overlayOpacity / 100 });
      } else {
        renderSobelContourCanvas(ovCanvas, cUrl, { color: state.optical.overlayColor, opacity: state.optical.overlayOpacity / 100 });
      }
    }
  });

  host.querySelector("#optDiffBtn")?.addEventListener("click", () => actions.toggleOptical("diffHeatmap"));

  host.querySelectorAll("#optCropPresetSeg button").forEach((btn) => {
    btn.addEventListener("click", () => {
      const asp = Number(btn.dataset.aspect) || 0;
      state.optical.cropAspect = asp;
      host.querySelectorAll("#optCropPresetSeg button").forEach((b) => b.classList.toggle("active", b === btn));
      if (activeCropController) activeCropController.setAspect(asp);
    });
  });

  host.querySelector("#optCropSaveBtn")?.addEventListener("click", async () => {
    if (!item || !activeCropController) return;
    const crop = activeCropController.getCrop();
    state.optical.cropMode = false;
    await actions.updateItemAnnotation(item.name, { focal_crop: crop, focal_crop_set: true }, { undoLabel: "保存配对裁切框" });
    toast("已保存非破坏性裁切框（导出时同步裁切控制图与效果图）", "ok");
  });

  host.querySelector("#optCropClearBtn")?.addEventListener("click", async () => {
    if (!item) return;
    state.optical.cropMode = false;
    await actions.updateItemAnnotation(item.name, { focal_crop: null, focal_crop_set: true }, { undoLabel: "清除裁切框" });
    toast("已清除裁切框", "ok");
  });

  host.querySelector("#optCropCancelBtn")?.addEventListener("click", () => {
    state.optical.cropMode = false;
    renderWorkbenchView(host, actions);
  });

  host.querySelector("#wbZoomResetBtn")?.addEventListener("click", () => {
    state.zoom = 1;
    state.panX = 0;
    state.panY = 0;
    updateCanvasStageOnly();
    const zr = host.querySelector("#wbZoomResetBtn");
    if (zr) zr.textContent = "100%";
  });

  const stage = host.querySelector("#wbCanvasStage");
  if (stage) bindCanvasInteractions(stage, item);

  // Scroll active filmstrip item into view
  const activeFilm = host.querySelector(".film-item.active");
  if (activeFilm) activeFilm.scrollIntoView({ block: "nearest" });

  if (!item) return;

  // CMF swatch clicks
  bindTelemetrySwatches(host.querySelector("#wbTelemetryHost"), actions);

  // 360° turntable compass viewpoint clicks
  bindTurntableCompass(host.querySelector("#wbCompassHost"), (vpId) => {
    const cur = item.automotive?.viewpoint || "";
    actions.updateItemAnnotation(item.name, { automotive: { viewpoint: cur === vpId ? "" : vpId } }, { undoLabel: "视角属性" });
  });

  host.querySelector("#wbRenameBtn")?.addEventListener("click", async () => {
    const newBase = await openPromptModal({ title: "重命名条目", message: "将同步重命名所有控制图、结果图与同名 .txt 文件。", defaultValue: item.name.split("/").pop() });
    if (!newBase) return;
    try {
      const res = await apiPost("/item/rename", { name: item.name, new_name: newBase });
      state.currentName = res.new_name;
      state.workspace = res.workspace;
      await actions.refreshItems();
      toast("重命名成功", "ok");
    } catch (err) { toast(err.message, "error"); }
  });

  host.querySelector("#wbMatchResBtn")?.addEventListener("click", async () => {
    try {
      const res = await apiPost("/images/item/match-result", { name: item.name });
      state.currentItem = res.item;
      state.imageVersion += 1;
      renderWorkbenchView(host, actions);
      toast("控制图尺寸已对齐至结果图", "ok");
    } catch (err) { toast(err.message, "error"); }
  });

  host.querySelector("#wbSwapRolesBtn")?.addEventListener("click", async () => {
    try {
      const res = await apiPost("/item/swap-roles", { name: item.name, source_role: "control1", target_role: "result" });
      state.currentItem = res.item;
      state.imageVersion += 1;
      renderWorkbenchView(host, actions);
      toast("已互换 Control 1 与 Result", "ok");
    } catch (err) { toast(err.message, "error"); }
  });

  host.querySelectorAll("[data-set-status]").forEach((btn) => {
    btn.addEventListener("click", () => actions.setItemStatus(item.name, btn.dataset.setStatus));
  });

  host.querySelectorAll("[data-rate]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const n = Number(btn.dataset.rate);
      const next = item.rating === n ? 0 : n;
      await actions.updateItemAnnotation(item.name, { rating: next });
    });
  });

  host.querySelector("#wbExcludeBtn")?.addEventListener("click", async () => {
    const ok = await openConfirmModal({ title: "从导出集中排除", message: `将 "${item.name}" 从导出集中排除？（源文件不会被删除，可在工作区抽屉恢复）`, confirmText: "排除" });
    if (!ok) return;
    try {
      await apiPost("/item/delete", { name: item.name });
      toast("已排除该条目", "ok");
      await actions.refreshItems();
    } catch (err) { toast(err.message, "error"); }
  });

  // Automotive single/multi taxonomy chips
  host.querySelectorAll("[data-tax-single]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const f = btn.dataset.taxSingle;
      const v = btn.dataset.taxVal;
      const cur = item.automotive?.[f] || "";
      actions.updateItemAnnotation(item.name, { automotive: { [f]: cur === v ? "" : v } });
    });
  });

  host.querySelectorAll("[data-tax-multi]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const f = btn.dataset.taxMulti;
      const v = btn.dataset.taxVal;
      const list = Array.isArray(item.automotive?.[f]) ? [...item.automotive[f]] : [];
      const i = list.indexOf(v);
      if (i >= 0) list.splice(i, 1);
      else list.push(v);
      actions.updateItemAnnotation(item.name, { automotive: { [f]: list } });
    });
  });

  let notesTimer = 0;
  const notesInput = host.querySelector("#wbAutoNotes");
  notesInput?.addEventListener("input", () => {
    if (state.currentItem?.automotive) {
      state.currentItem.automotive.notes = notesInput.value;
    }
    window.clearTimeout(notesTimer);
    notesTimer = window.setTimeout(() => {
      actions.updateItemAnnotation(item.name, { automotive: { notes: notesInput.value } }, { silentRerender: true, recordUndo: false });
    }, 450);
  });

  host.querySelector("#wbInheritBtn")?.addEventListener("click", () => actions.inheritPrevAutomotive());
  host.querySelector("#wbCopyAttrBtn")?.addEventListener("click", () => actions.copyCurrentAutomotive());
  host.querySelector("#wbPasteAttrBtn")?.addEventListener("click", () => actions.pasteAutomotiveToCurrent());
  host.querySelector("#wbPresetBtn")?.addEventListener("click", (e) => {
    const customList = Array.isArray(state.customPresets) ? state.customPresets : [];
    const allList = [...BUILTIN_AUTO_PRESETS, ...customList];
    showPopover({
      anchor: e.currentTarget,
      html: `
        <div class="popover-head" style="display:flex;align-items:center;justify-content:space-between;font-size:11px;color:var(--text-muted)">
          <span>汽车属性预设</span>
          <span class="mono">${allList.length}</span>
        </div>
        <div class="popover-list" id="popPresetList">
          ${allList.map((pr, idx) => `
            <div class="popover-row" style="gap:6px">
              <button type="button" data-apply-preset="${idx}" style="flex:1;text-align:left;background:none;border:0;color:inherit;padding:0;cursor:pointer;display:flex;flex-direction:column;gap:1px">
                <span style="font-weight:500">${escapeHtml(pr.label)}</span>
                <span style="font-size:10px;color:var(--text-muted)">${escapeHtml(pr.desc || "自定义预设")}</span>
              </button>
              ${idx >= BUILTIN_AUTO_PRESETS.length ? `<button type="button" class="icon-btn" data-del-preset="${idx - BUILTIN_AUTO_PRESETS.length}" style="width:18px;height:18px" title="删除自定义预设">×</button>` : ""}
            </div>
          `).join("")}
        </div>
        <div style="padding:6px 8px;border-top:1px solid var(--border-subtle)">
          <button class="btn btn-sm" type="button" id="popSavePresetBtn" style="width:100%;justify-content:center">+ 将当前属性存为自定义预设</button>
        </div>
      `,
      onMount: (panel, close) => {
        panel.querySelectorAll("[data-apply-preset]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const pr = allList[Number(btn.dataset.applyPreset)];
            if (!pr) return;
            close();
            actions.updateItemAnnotation(item.name, { automotive: structuredClone(pr.automotive) }, { undoLabel: `预设：${pr.label}` });
            toast(`已套用预设：${pr.label}`, "ok", 1400);
          });
        });
        panel.querySelectorAll("[data-del-preset]").forEach((btn) => {
          btn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            const cIdx = Number(btn.dataset.delPreset);
            const next = [...(state.customPresets || [])];
            next.splice(cIdx, 1);
            state.customPresets = next;
            savePref("autoPresets", next);
            toast("已删除自定义预设", "info", 1200);
            close();
          });
        });
        panel.querySelector("#popSavePresetBtn")?.addEventListener("click", async () => {
          close();
          const label = await openPromptModal({ title: "保存为自定义属性预设", placeholder: "如：旗舰 SUV 暗调棚拍" });
          if (!label || !label.trim()) return;
          const a = item.automotive || {};
          const payload = {
            domain: a.domain || "",
            stage: a.stage || "",
            body_type: a.body_type || "",
            lighting: a.lighting || "",
            style_tags: Array.isArray(a.style_tags) ? [...a.style_tags] : [],
            cmf_features: Array.isArray(a.cmf_features) ? [...a.cmf_features] : [],
            notes: a.notes || "",
          };
          const desc = [a.domain, a.stage, a.body_type, a.lighting].filter(Boolean).join(" · ") || "自定义组合";
          const next = [...(state.customPresets || []), { id: `custom_${Date.now()}`, label: label.trim(), desc, automotive: payload }];
          state.customPresets = next;
          savePref("autoPresets", next);
          toast(`已保存预设：${label.trim()}`, "ok");
        });
      },
    });
  });

  host.querySelector("#wbInferBtn")?.addEventListener("click", async () => {
    try {
      const res = await apiPost("/automotive/batch/infer", { names: [item.name], overwrite: false });
      toast(res.changed ? "已根据文件名与文本推测属性" : "未发现新增可推测字段", "info");
      await actions.selectItem(item.name, { force: true });
    } catch (err) { toast(err.message, "error"); }
  });

  host.querySelector("#wbAiExtractBtn")?.addEventListener("click", () => actions.aiExtractCurrent());

  const compile = async (lang, mode) => {
    const prevText = state.captionDraft || "";
    try {
      const res = await apiPost("/automotive/item/compile-caption", { name: item.name, lang, mode, save: true });
      state.currentItem = res.item;
      const nextText = res.caption || "";
      state.captionDraft = nextText;
      state.captionSaved = nextText;
      const box = host.querySelector("#wbCaptionInput");
      if (box) box.value = nextText;
      refreshPhraseChipsOnly(nextText);
      updateSaveIndicator("saved");
      actions.pushUndo({
        label: `合成 ${lang === "zh" ? "中文" : "EN"} Caption`,
        undo: async () => {
          await apiPost("/item/save", { name: item.name, text: prevText });
          if (state.currentName === item.name) {
            state.captionDraft = prevText; state.captionSaved = prevText;
            const b = document.querySelector("#wbCaptionInput"); if (b) b.value = prevText;
            refreshPhraseChipsOnly(prevText); updateSaveIndicator("saved");
          }
        },
        redo: async () => {
          await apiPost("/item/save", { name: item.name, text: nextText });
          if (state.currentName === item.name) {
            state.captionDraft = nextText; state.captionSaved = nextText;
            const b = document.querySelector("#wbCaptionInput"); if (b) b.value = nextText;
            refreshPhraseChipsOnly(nextText); updateSaveIndicator("saved");
          }
        },
      });
      toast(`已合成并保存 ${lang === "zh" ? "中文" : "英文"} Caption`, "ok");
    } catch (err) { toast(err.message, "error"); }
  };

  host.querySelector("#wbCompileEnBtn")?.addEventListener("click", () => compile("en", "natural"));
  host.querySelector("#wbCompileZhBtn")?.addEventListener("click", () => compile("zh", "natural"));
  host.querySelector("#wbCompilePairBtn")?.addEventListener("click", () => compile("en", "edit_pair"));

  // Caption input (never re-renders editor DOM while typing!)
  const capBox = host.querySelector("#wbCaptionInput");
  if (capBox) {
    capBox.addEventListener("input", () => {
      state.captionDraft = capBox.value;
      refreshPhraseChipsOnly(capBox.value);
      scheduleSaveCaption();
    });
  }

  // Bind caption linter fixes, phrase chip promote-to-first, and chip delete
  bindQualityAndChips(actions);

  // Quick phrases
  host.querySelectorAll("[data-quick-phrase]").forEach((btn) => {
    btn.addEventListener("click", () => appendPhraseToCaption(btn.dataset.quickPhrase, actions, "追加快捷短语"));
  });

  host.querySelector("#wbAddQuickBtn")?.addEventListener("click", async () => {
    const val = await openPromptModal({ title: "添加快捷短语", placeholder: "例如：aerodynamic forged wheels" });
    if (!val || !val.trim()) return;
    if (!state.quickPhrases.includes(val.trim())) {
      state.quickPhrases.push(val.trim());
      savePref("quickPhrases", state.quickPhrases);
      renderWorkbenchView(host, actions);
    }
  });

  host.querySelector("#wbAiCaptionBtn")?.addEventListener("click", () => actions.captionCurrent());

  host.querySelector("#wbTranslateBtn")?.addEventListener("click", async () => {
    if (!state.captionDraft.trim()) return;
    try {
      toast("正在翻译…", "info", 1500);
      const res = await apiPost("/translate", { text: state.captionDraft });
      state.translatedText = res.translated || "";
      renderWorkbenchView(host, actions);
    } catch (err) { toast(err.message, "error"); }
  });

  host.querySelector("#wbGlobalLexBtn")?.addEventListener("click", (e) => {
    const segs = state.globalSegments || [];
    showPopover({
      anchor: e.currentTarget,
      html: `
        <div class="popover-head"><input id="popLexSearch" placeholder="筛选全局高频短语 (${segs.length})" style="width:100%;height:26px" /></div>
        <div class="popover-list" id="popLexList"></div>
      `,
      onMount: (panel, close) => {
        const list = panel.querySelector("#popLexList");
        const input = panel.querySelector("#popLexSearch");
        const draw = (q = "") => {
          const rows = segs.filter((s) => !q || s.segment.toLowerCase().includes(q.toLowerCase())).slice(0, 60);
          list.innerHTML = rows.length ? rows.map((r) => `
            <button class="popover-row" type="button" data-seg="${escapeHtml(r.segment)}">
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(r.segment)}</span>
              <span class="mono" style="font-size:10px;color:var(--text-muted)">${r.count}</span>
            </button>
          `).join("") : `<div style="padding:14px;text-align:center;color:var(--text-muted);font-size:11px">暂无短语</div>`;
          list.querySelectorAll("[data-seg]").forEach((row) => {
            row.addEventListener("click", () => {
              appendPhraseToCaption(row.dataset.seg, actions, "插入词库短语");
              close();
            });
          });
        };
        draw();
        input?.addEventListener("input", () => draw(input.value));
        input?.focus();
      },
    });
  });
}
