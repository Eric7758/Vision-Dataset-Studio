/**
 * Caption 语义分类、CLIP Token 预算估算与图文一致性 Linter（零依赖纯前端）
 */

export function estimateClipTokens(text) {
  const s = String(text || "").trim();
  if (!s) return 0;
  const cjk = (s.match(/[\u4e00-\u9fff]/g) || []).length;
  const rest = s.replace(/[\u4e00-\u9fff]/g, " ");
  const words = rest.split(/\s+/).filter(Boolean);
  let total = Math.ceil(cjk * 1.15);
  for (const w of words) {
    const clean = w.replace(/[^a-zA-Z0-9_-]/g, "");
    if (!clean) continue;
    total += clean.length > 10 ? 2 : 1;
    // Punctuation or underscore/hyphen splits add slight BPE overhead
    if (/[-_]/.test(clean)) total += 1;
  }
  return Math.max(1, total);
}

const VIEWPOINT_KEYWORDS = {
  front: ["front elevation", "straight front view", "front-on view", "正前"],
  front_34: ["front three-quarter", "front 3/4", "front-three-quarter", "前45", "前 45"],
  side: ["side profile", "orthogonal side", "lateral view", "正侧", "侧视"],
  rear_34: ["rear three-quarter", "rear 3/4", "rear-three-quarter", "后45", "后 45"],
  rear: ["rear elevation", "straight rear view", "back view", "正后"],
  top: ["top-down", "overhead view", "plan view", "bird's eye", "俯视"],
  cockpit: ["cockpit", "interior cabin", "座舱"],
  dashboard: ["dashboard", "center console", "中控", "仪表"],
  wheel: ["wheel and arch", "wheel close-up", "wheel detail", "rim close-up", "轮毂特写", "轮毂细节"],
  headlamp: ["headlamp close-up", "headlight close-up", "headlamp detail", "headlight detail", "headlamp macro", "headlight signature close-up", "大灯特写", "灯组特写", "灯组细节"],
};

const CMF_WORDS = [
  "paint", "finish", "matte", "satin", "metallic", "pearl", "cobalt", "silver", "titanium",
  "obsidian", "graphite", "ceramic", "clay", "leather", "alcantara", "aluminum", "carbon",
  "lightbar", "led", "flush", "two-tone", "widebody", "glass", "ambient", "漆", "哑光", "金属",
];

const LIGHTING_WORDS = [
  "studio", "rim light", "diffused", "daylight", "golden hour", "overcast", "night",
  "track", "cyclorama", "reflection", "overhead", "光影", "棚拍", "轮廓光", "日光",
];

const STAGE_WORDS = [
  "sketch", "render", "clay model", "cas surface", "photo", "photography", "facelift",
  "草图", "效果图", "油泥", "实车", "改型",
];

export function classifyPhrase(segment, taxonomy, triggerWord = "") {
  const seg = String(segment || "").trim().toLowerCase();
  if (!seg) return "plain";
  if (triggerWord && seg === triggerWord.trim().toLowerCase()) return "trigger";

  for (const list of Object.values(VIEWPOINT_KEYWORDS)) {
    if (list.some((kw) => seg.includes(kw))) return "viewpoint";
  }
  const bodyOpts = taxonomy?.body_type?.options || [];
  if (bodyOpts.some((o) => seg.includes(o.en.toLowerCase()) || seg.includes(o.zh.toLowerCase()) || seg.includes(o.prompt_en.toLowerCase()))) {
    return "body";
  }
  if (CMF_WORDS.some((w) => seg.includes(w))) return "cmf";
  if (LIGHTING_WORDS.some((w) => seg.includes(w))) return "lighting";
  if (STAGE_WORDS.some((w) => seg.includes(w))) return "stage";
  return "plain";
}

function splitClean(text) {
  return String(text || "")
    .split(/[,，;\n；]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function normalizeTail(text) {
  return String(text || "").trim().replace(/[,，.。;\s]+$/, "");
}

/**
 * 校验 Caption 与结构化汽车属性及项目 trigger_word 的一致性，返回可一键修复的 issue 列表
 */
export function analyzeCaptionSync(text, automotive, taxonomy, triggerWord = "") {
  const raw = String(text || "").trim();
  const clipTokens = estimateClipTokens(raw);
  const words = raw ? raw.split(/\s+/).filter(Boolean).length : 0;
  const budgetState = clipTokens > 77 ? "over" : (clipTokens > 64 ? "warn" : "ok");
  const issues = [];
  const lower = raw.toLowerCase();
  const auto = automotive || {};
  const trig = String(triggerWord || "").trim();

  // 1. Missing project trigger word
  if (trig && !lower.includes(trig.toLowerCase())) {
    issues.push({
      kind: "missing_trigger",
      severity: "warn",
      message: `缺少项目触发词 "${trig}"`,
      fixLabel: "注入触发词",
      apply: (cur) => (cur.trim() ? `${trig}, ${cur.trim()}` : trig),
    });
  }

  // 2. Viewpoint contradiction check (e.g. attribute is 'side' while text says 'front three-quarter')
  const vpId = auto.viewpoint || "";
  if (vpId && VIEWPOINT_KEYWORDS[vpId]) {
    const vpOpt = taxonomy?.viewpoint?.options?.find((o) => o.id === vpId);
    const targetPhrase = vpOpt?.prompt_en || `${vpId} view`;
    let conflictFound = false;
    for (const [otherId, kws] of Object.entries(VIEWPOINT_KEYWORDS)) {
      if (otherId === vpId) continue;
      const hit = kws.find((kw) => lower.includes(kw));
      if (hit) {
        const otherOpt = taxonomy?.viewpoint?.options?.find((o) => o.id === otherId);
        issues.push({
          kind: "viewpoint_conflict",
          severity: "err",
          message: `视角冲突：属性为「${vpOpt?.zh || vpId}」，文本含「${otherOpt?.zh || hit}」`,
          fixLabel: `替换为${vpOpt?.zh || vpId}`,
          apply: (cur) => {
            const escaped = hit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const suffix = /\bview$/i.test(targetPhrase) ? "(?:\\s+view\\b)?" : "";
            const re = new RegExp(escaped + suffix, "i");
            return cur.replace(re, targetPhrase);
          },
        });
        conflictFound = true;
        break;
      }
    }
    if (!conflictFound && raw && !VIEWPOINT_KEYWORDS[vpId].some((kw) => lower.includes(kw))) {
      issues.push({
        kind: "missing_viewpoint",
        severity: "info",
        message: `文本未提及已标注视角「${vpOpt?.zh || vpId}」`,
        fixLabel: "补全视角",
        apply: (cur) => `${normalizeTail(cur)}, ${targetPhrase}`,
      });
    }
  }

  // 3. Duplicate phrase segments or malformed punctuation
  const segs = splitClean(raw);
  const seen = new Set();
  const dups = [];
  for (const s of segs) {
    const k = s.replace(/[.。]+$/g, "").trim().toLowerCase();
    if (!k) continue;
    if (seen.has(k)) dups.push(s);
    seen.add(k);
  }
  if (dups.length > 0 || /[.,，]\s*[,，.]|,\s*\./.test(raw)) {
    issues.push({
      kind: "syntax_cleanup",
      severity: "warn",
      message: dups.length ? `存在重复短语（${dups[0]}）或冗余标点` : "检测到异常标点（如 ., 或重复逗号）",
      fixLabel: "一键清理",
      apply: (cur) => {
        const cleaned = [];
        const uniq = new Set();
        for (const p of splitClean(cur)) {
          const item = p.replace(/^[.,，\s]+|[.,，\s]+$/g, "");
          const key = item.toLowerCase();
          if (item && !uniq.has(key)) {
            uniq.add(key);
            cleaned.push(item);
          }
        }
        return cleaned.join(", ");
      },
    });
  }

  // 4. Token budget warning
  if (clipTokens > 77) {
    issues.push({
      kind: "clip_overflow",
      severity: "warn",
      message: `CLIP 估算约 ${clipTokens}/77 tokens（建议精简或点击关键短语芯片前置）`,
      fixLabel: "",
      apply: null,
    });
  }

  return {
    clipTokens,
    wordCount: words,
    budgetState,
    issues,
  };
}
