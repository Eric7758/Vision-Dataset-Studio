/**
 * 集中式响应式状态容器与本地配置持久化
 */

const STORAGE_PREFIX = "vds.auto.";

export const DEFAULT_QUICK_PHRASES = [
  "minimalist clean surfacing",
  "front three-quarter view",
  "orthogonal side profile",
  "rear three-quarter view",
  "full-width LED lightbar",
  "flush door handles",
  "matte titanium grey paint",
  "deep metallic paint",
  "soft diffused studio light",
  "crisp rim lighting",
  "Nappa leather upholstery",
  "brushed aluminum trim",
];

function readJson(key, fallback) {
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFIX + key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function readStr(key, fallback = "") {
  try {
    const val = window.localStorage.getItem(STORAGE_PREFIX + key);
    return val !== null ? val : fallback;
  } catch {
    return fallback;
  }
}

export function savePref(key, value) {
  try {
    const raw = typeof value === "string" ? value : JSON.stringify(value);
    window.localStorage.setItem(STORAGE_PREFIX + key, raw);
  } catch {
    // ignore storage quota errors
  }
}

const defaultAiConfig = {
  backend: "api",
  localModel: "qwen3.5-4b",
  apiBaseUrl: "https://api.openai.com/v1",
  apiKey: "",
  apiModel: "",
  ollamaBaseUrl: "http://127.0.0.1:11434",
  ollamaModel: "",
  mode: "natural",
  overwriteMode: "overwrite",
  maxTokens: 512,
  thinking: false,
  prompt: "Write one concise English caption for this automotive exterior design image for model training. Specify body type, exact camera viewpoint, surfacing language, paint finish/CMF, headlamp/taillight signature, wheel design, and studio lighting.",
};

export const state = {
  theme: readStr("theme", "dark"),
  mode: "gallery", // projects | gallery | pairing | workbench | audit | pipeline
  taxonomy: null,
  statuses: ["pending", "approved", "rejected"],
  singleFields: ["domain", "stage", "viewpoint", "body_type", "lighting"],
  multiFields: ["style_tags", "cmf_features"],

  workspace: null,
  activeProjectId: "",
  activeProjectName: "",
  activeProjectProfile: null,
  projectDirty: false,
  projects: [],

  items: [],
  stats: {},
  facets: {},
  globalSegments: [],

  // Filters & sorting
  filters: {
    filter: "all", // all | no_txt | no_control1 | no_control2 | no_control3 | no_result | res_mismatch | unannotated | approved | pending | rejected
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
  },

  density: readStr("density", "md"), // sm | md | lg
  facetCollapsed: false,
  filmCollapsed: false,
  inspectorCollapsed: false,
  autoAdvance: readStr("autoAdvance", "0") === "1",
  filmFilter: "all", // all | pending | no_txt
  copiedAutomotive: null,
  customPresets: readJson("autoPresets", []),

  // Selection & current item
  selection: new Set(),
  selectionAnchor: "",
  currentName: "",
  currentItem: null,
  captionDraft: "",
  captionSaved: "",
  saveState: "idle", // idle | dirty | saving | saved | error
  translatedText: "",
  imageVersion: 1,

  // Workbench canvas & optical tools
  viewMode: readStr("viewMode", "curtain"), // single | curtain | overlay | compare | grid
  curtainPos: 50,
  zoom: 1,
  panX: 0,
  panY: 0,
  peekControl: false,
  optical: {
    overlayOpacity: 85, // 0..100
    overlayColor: "cyan", // cyan | amber | white
    diffHeatmap: false,
    zebra: false,
    shadowLift: false,
    loupe: false,
    guides: false,
    cropMode: false,
    cropAspect: 0, // 0 = free, else ratio like 16/9
  },

  // Pairing studio cache
  pairing: {
    tab: "suggest", // suggest | audit
    role: "control1",
    loaded: false,
    loading: false,
    suggest: null,
    audit: null,
    selectedKey: "",
    minConfidence: 75,
    verifyMode: "overlay", // overlay | split | blink
  },

  // Per-item CMF palette & quality telemetry cache
  telemetry: null,

  // Lightweight Undo / Redo stacks
  undoStack: [],
  redoStack: [],

  // Quick phrases
  quickPhrases: readJson("quickPhrases", DEFAULT_QUICK_PHRASES),

  // Audit & duplicates
  audit: null,
  duplicates: null,
  dupThreshold: 6,

  // AI state
  aiOptions: { local_models: [], default_local_model: "qwen3.5-4b", default_ollama_url: "http://127.0.0.1:11434" },
  aiConfig: { ...defaultAiConfig, ...readJson("aiConfig", {}) },
  aiStatus: null,
  promptTemplates: [],
  apiModels: [],
  ollamaModels: [],

  // Overlays
  workspaceDrawerOpen: false,
  workspaceDrawerTab: "dirs", // dirs | projects
  aiDrawerOpen: false,
  paletteOpen: false,
};

const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function emit(topic = "all") {
  listeners.forEach((fn) => {
    try {
      fn(topic);
    } catch (err) {
      console.error("Store listener error:", err);
    }
  });
}

export function persistAiConfig() {
  savePref("aiConfig", state.aiConfig);
}

export function setTheme(next) {
  const resolved = next === "light" ? "light" : "dark";
  state.theme = resolved;
  document.documentElement.dataset.theme = resolved;
  savePref("theme", resolved);
  emit("theme");
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatLabel(field, id, lang = "zh") {
  if (!id || !state.taxonomy || !state.taxonomy[field]) return id || "";
  const opt = state.taxonomy[field].options.find((o) => o.id === id);
  if (!opt) return id;
  return lang === "en" ? opt.en : opt.zh;
}

export function formatStatusLabel(status) {
  if (status === "approved") return "已通过";
  if (status === "rejected") return "已剔除";
  return "待审";
}

export function formatRes(res) {
  if (!Array.isArray(res) || res.length < 2 || !res[0] || !res[1]) return "";
  return `${res[0]}×${res[1]}`;
}

export function activeAiModel() {
  if (state.aiConfig.backend === "api") return state.aiConfig.apiModel;
  if (state.aiConfig.backend === "ollama") return state.aiConfig.ollamaModel;
  return state.aiConfig.localModel;
}

export function hasWorkspaceItems() {
  const ws = state.workspace;
  return Boolean(ws && ws.counts && ws.counts.all > 0);
}
