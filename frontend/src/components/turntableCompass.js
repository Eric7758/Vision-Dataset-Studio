/**
 * 360° 汽车影棚转台视角罗盘（交互标注模式 + 分布雷达盲区模式）
 * 纯 1px 精密 SVG，零外部依赖。
 */

import { escapeHtml } from "../state/store.js";

const EXTERIOR_SECTORS = [
  { id: "front", zh: "正前", angleDeg: -90, x: 124, y: 24 },
  { id: "front_34", zh: "前45°", angleDeg: -38, x: 200, y: 58 },
  { id: "side", zh: "正侧", angleDeg: 0, x: 218, y: 112 },
  { id: "rear_34", zh: "后45°", angleDeg: 38, x: 200, y: 166 },
  { id: "rear", zh: "正后", angleDeg: 90, x: 124, y: 200 },
  { id: "top", zh: "俯视", angleDeg: null, x: 124, y: 112 },
];

const NON_EXTERIOR_IDS = ["cockpit", "dashboard", "wheel", "headlamp", "detail_closeup"];

function carSilhouetteSvg() {
  return `
    <g transform="translate(124,112)" stroke="var(--text-muted)" stroke-width="1" fill="none" opacity="0.55">
      <!-- Sleek top-down EV coupe planform -->
      <path d="M 0,-46 C 14,-46 21,-36 22,-20 L 24,20 C 23,36 14,45 0,46 C -14,45 -23,36 -24,20 L -22,-20 C -21,-36 -14,-46 0,-46 Z" fill="var(--bg-surface)" fill-opacity="0.7" />
      <!-- Windshield & rear glass outline -->
      <path d="M -15,-18 C -8,-23 8,-23 15,-18 L 12,-4 L -12,-4 Z" stroke-opacity="0.65" />
      <path d="M -12,14 L 12,14 L 14,29 C 7,34 -7,34 -14,29 Z" stroke-opacity="0.5" />
      <!-- Center centerline & wheel tick marks -->
      <line x1="-26" y1="-26" x2="-22" y2="-26" />
      <line x1="22" y1="-26" x2="26" y2="-26" />
      <line x1="-26" y1="24" x2="-22" y2="24" />
      <line x1="22" y1="24" x2="26" y2="24" />
      <!-- Front indicator arrow -->
      <polyline points="-4,-51 0,-56 4,-51" stroke-opacity="0.85" />
    </g>
  `;
}

function buildRadarPolygon(radarRows) {
  const maxVal = Math.max(1, ...radarRows.map((r) => r.count || 0));
  const map = Object.fromEntries(radarRows.map((r) => [r.id, r.count || 0]));
  const cx = 124;
  const cy = 112;
  const rMax = 74;
  const verts = [
    { id: "front", deg: -90 },
    { id: "front_34", deg: -38 },
    { id: "side", deg: 0 },
    { id: "rear_34", deg: 38 },
    { id: "rear", deg: 90 },
  ];
  const pts = verts.map((v) => {
    const ratio = Math.max(0.12, (map[v.id] || 0) / maxVal);
    const rad = (v.deg * Math.PI) / 180;
    const x = cx + Math.cos(rad) * rMax * ratio;
    const y = cy + Math.sin(rad) * rMax * ratio;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return pts.join(" ");
}

/**
 * 渲染交互式 360° 视角罗盘 HTML
 * @param {object} opts
 * @param {"interactive"|"radar"} opts.mode
 * @param {string} opts.selectedId
 * @param {Array} opts.radarData - [{id, label_zh, count}]
 * @param {Array} opts.taxonomyOptions - viewpoint options
 */
export function renderTurntableCompassHtml({
  mode = "interactive",
  selectedId = "",
  radarData = [],
  taxonomyOptions = [],
} = {}) {
  const radarMap = Object.fromEntries((radarData || []).map((r) => [r.id, r.count || 0]));
  const optMap = Object.fromEntries((taxonomyOptions || []).map((o) => [o.id, o]));
  const blindSpots = mode === "radar"
    ? EXTERIOR_SECTORS.filter((s) => (radarMap[s.id] || 0) === 0)
    : [];

  const radarPoly = mode === "radar" ? buildRadarPolygon(radarData || []) : "";

  const nodesHtml = EXTERIOR_SECTORS.map((sec) => {
    const count = radarMap[sec.id] || 0;
    const isSelected = mode === "interactive" && selectedId === sec.id;
    const isBlind = mode === "radar" && count === 0;
    const isTop = sec.id === "top";
    const rx = isTop ? 23 : (mode === "radar" ? 28 : 25);
    const ry = isTop ? 11 : 12;
    const label = mode === "radar" ? `${sec.zh}·${count}` : sec.zh;
    const cls = ["compass-node", isSelected ? "selected" : "", isBlind ? "blindspot" : ""].filter(Boolean).join(" ");
    const title = mode === "radar"
      ? `${sec.zh}: ${count} 样本${isBlind ? "（盲区）" : " · 点击筛选"}`
      : `切换视角：${sec.zh}`;
    return `
      <g class="${cls}" data-compass-vp="${sec.id}" role="button" tabindex="0" aria-label="${escapeHtml(title)}">
        <title>${escapeHtml(title)}</title>
        <rect class="compass-node-ring" x="${sec.x - rx}" y="${sec.y - ry}" width="${rx * 2}" height="${ry * 2}" rx="6" />
        <text x="${sec.x}" y="${sec.y}">${escapeHtml(label)}</text>
      </g>
    `;
  }).join("");

  const subPills = mode === "interactive"
    ? `
      <div class="compass-sub-pills">
        ${NON_EXTERIOR_IDS.map((id) => {
          const opt = optMap[id];
          if (!opt) return "";
          return `<button class="tax-chip ${selectedId === id ? "selected" : ""}" type="button" data-compass-vp="${id}">${escapeHtml(opt.zh)}</button>`;
        }).join("")}
      </div>
    `
    : blindSpots.length
      ? `
        <div class="compass-blindspot-note">
          <span>覆盖盲区：</span>
          ${blindSpots.map((b) => `<span class="badge warn">${escapeHtml(b.zh)} (0)</span>`).join("")}
        </div>
      `
      : `<div style="font-size:11px;color:var(--status-approved)">六大核心外观视角已全部覆盖</div>`;

  return `
    <div class="compass-wrap">
      <div class="compass-svg-box ${mode === "radar" ? "radar" : ""}">
        <svg class="compass-svg ${mode === "radar" ? "radar" : ""}" viewBox="0 0 258 224" xmlns="http://www.w3.org/2000/svg" aria-label="360度汽车视角罗盘">
          <!-- Turntable reference rings -->
          <circle cx="124" cy="112" r="88" fill="none" stroke="var(--border-subtle)" stroke-width="1" stroke-dasharray="3 4" />
          <circle cx="124" cy="112" r="64" fill="none" stroke="var(--border-subtle)" stroke-width="1" />
          <line x1="124" y1="28" x2="124" y2="196" stroke="var(--border-subtle)" stroke-width="0.8" />
          <line x1="56" y1="112" x2="210" y2="112" stroke="var(--border-subtle)" stroke-width="0.8" />
          <!-- Left-side symmetry arc label -->
          <text x="58" y="106" font-size="8.5" fill="var(--text-muted)" font-family="var(--font-mono)" text-anchor="middle">0°–180°</text>
          <text x="58" y="120" font-size="8" fill="var(--text-muted)" text-anchor="middle">对称采集</text>
          ${radarPoly ? `<polygon points="${radarPoly}" fill="var(--status-info-soft)" stroke="var(--status-info)" stroke-width="1.5" />` : ""}
          ${carSilhouetteSvg()}
          ${nodesHtml}
        </svg>
      </div>
      ${subPills}
    </div>
  `;
}

export function bindTurntableCompass(container, onSelect) {
  if (!container || typeof onSelect !== "function") return;
  container.querySelectorAll("[data-compass-vp]").forEach((el) => {
    const trigger = () => onSelect(el.dataset.compassVp);
    el.addEventListener("click", trigger);
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        trigger();
      }
    });
  });
}
