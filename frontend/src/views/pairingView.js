/**
 * 智能视觉配对工作台 (Pairing Studio)
 * - 孤儿控制图 / 效果图零文件名依赖自动匹配（HOG + 移位 Sobel NCC + 匈牙利全局最优）
 * - 动态 SVG 贝塞尔连线 + 置信度药丸
 * - 右侧实时青色 Sobel 轮廓叠影核验与四维得分拆解
 * - 已配对条目错配巡检与一键拆解重配
 */

import { apiGet, apiPost, imageUrl } from "../api/client.js";
import { escapeHtml, formatRes, hasWorkspaceItems, state } from "../state/store.js";
import { icons } from "../components/icons.js";
import { renderSobelContourCanvas } from "../components/opticalCanvas.js";
import { toast } from "../components/toast.js";

let resizeObserver = null;
let overlayOpacity = 0.85;
let manualControlName = "";
let manualResultName = "";

function tierColor(tier) {
  if (tier === "high") return "var(--status-approved)";
  if (tier === "medium") return "var(--status-pending)";
  return "var(--status-rejected)";
}

function tierLabel(tier) {
  if (tier === "high") return "高置信度";
  if (tier === "medium") return "建议核验";
  if (tier === "mismatch") return "疑似错配";
  return "低置信度";
}

function activeSelectionPair() {
  const p = state.pairing;
  if (p.tab === "audit") {
    const rows = p.audit?.pairs || [];
    return rows.find((r) => r.name === p.selectedKey) || rows[0] || null;
  }
  if (manualControlName && manualResultName) {
    const match = (p.suggest?.suggestions || []).find(
      (s) => s.control_name === manualControlName && s.result_name === manualResultName
    );
    if (match) return match;
    return {
      control_name: manualControlName,
      result_name: manualResultName,
      role: p.role,
      manual: true,
      score: null,
      tier: "medium",
      breakdown: null,
      shift: null,
      shift_pct: 0,
    };
  }
  const suggs = p.suggest?.suggestions || [];
  return suggs.find((s) => `${s.control_name}||${s.result_name}` === p.selectedKey) || suggs[0] || null;
}

function cubicBezierPoint(p0, p1, p2, p3, t) {
  const mt = 1 - t;
  const x = mt * mt * mt * p0[0] + 3 * mt * mt * t * p1[0] + 3 * mt * t * t * p2[0] + t * t * t * p3[0];
  const y = mt * mt * mt * p0[1] + 3 * mt * mt * t * p1[1] + 3 * mt * t * t * p2[1] + t * t * t * p3[1];
  return [x, y];
}

function drawConnectorWires(boardEl, suggestions, activePair) {
  const svg = boardEl?.querySelector("#pairingWiresSvg");
  if (!svg) return;
  if (!suggestions || !suggestions.length) {
    svg.innerHTML = "";
    return;
  }
  const boardRect = boardEl.getBoundingClientRect();
  if (!boardRect.width || !boardRect.height) return;

  svg.setAttribute("viewBox", `0 0 ${boardRect.width} ${boardRect.height}`);
  const activeKey = activePair && !activePair.manual
    ? `${activePair.control_name}||${activePair.result_name}`
    : "";

  const placedPills = [];
  const candidateTs = [0.5, 0.30, 0.70, 0.22, 0.78];

  const wirePaths = [];
  const wirePills = [];
  suggestions.forEach((s) => {
    const cEl = boardEl.querySelector(`[data-pair-control="${CSS.escape(s.control_name)}"]`);
    const rEl = boardEl.querySelector(`[data-pair-result="${CSS.escape(s.result_name)}"]`);
    if (!cEl || !rEl) return;
    const cRect = cEl.getBoundingClientRect();
    const rRect = rEl.getBoundingClientRect();
    const x1 = cRect.right - boardRect.left;
    const y1 = cRect.top + cRect.height / 2 - boardRect.top;
    const x2 = rRect.left - boardRect.left;
    const y2 = rRect.top + rRect.height / 2 - boardRect.top;
    const dx = Math.max(46, (x2 - x1) * 0.48);

    const p0 = [x1, y1];
    const p1 = [x1 + dx, y1];
    const p2 = [x2 - dx, y2];
    const p3 = [x2, y2];

    // Pick curve parameter t that avoids overlapping any previously placed pill
    let bestPt = cubicBezierPoint(p0, p1, p2, p3, 0.5);
    let bestClearance = -1;
    for (const t of candidateTs) {
      const pt = cubicBezierPoint(p0, p1, p2, p3, t);
      if (!placedPills.length) {
        bestPt = pt;
        break;
      }
      const overlaps = placedPills.some((q) => Math.abs(pt[0] - q[0]) < 52 && Math.abs(pt[1] - q[1]) < 24);
      const minDist = Math.min(...placedPills.map((q) => Math.hypot(pt[0] - q[0], pt[1] - q[1])));
      if (!overlaps) {
        bestPt = pt;
        break;
      }
      if (minDist > bestClearance) {
        bestClearance = minDist;
        bestPt = pt;
      }
    }
    placedPills.push(bestPt);
    const [midX, midY] = bestPt;

    const color = tierColor(s.tier);
    const key = `${s.control_name}||${s.result_name}`;
    const isAct = key === activeKey;

    wirePaths.push(`
      <g class="pairing-wire-group ${isAct ? "active" : ""}" data-wire-key="${escapeHtml(key)}">
        <path class="pairing-wire-hit" d="M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}" />
        <path class="pairing-wire-path" stroke="${color}" d="M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}" />
      </g>
    `);
    wirePills.push(`
      <g class="pairing-wire-group pairing-wire-pill ${isAct ? "active" : ""}" data-wire-key="${escapeHtml(key)}" transform="translate(${midX.toFixed(1)}, ${midY.toFixed(1)})">
        <rect x="-24" y="-10" width="48" height="20" rx="10" stroke="${color}" />
        <text fill="${color}">${s.score.toFixed(1)}%</text>
      </g>
    `);
  });

  svg.innerHTML = wirePaths.join("") + wirePills.join("");
}

function renderInspectorHtml(pair, role, isAudit) {
  if (!pair) {
    return `
      <aside class="pairing-inspector">
        <div class="pairing-inspector-head"><h3>叠影对齐核验</h3></div>
        <div style="font-size:12px;color:var(--text-muted);padding:24px 0;text-align:center">
          选择左侧连线或卡片以预览 Sobel 轮廓叠影与四维得分拆解
        </div>
      </aside>
    `;
  }

  const cName = isAudit ? pair.name : pair.control_name;
  const rName = isAudit ? pair.name : pair.result_name;
  const bd = pair.breakdown || null;
  const shift = Array.isArray(pair.shift) ? pair.shift : [0, 0];
  const shiftWarn = Math.abs(pair.shift_pct || 0) > 4.0;
  const badgeCls = pair.tier === "high" ? "ok" : (pair.tier === "medium" ? "warn" : "err");

  return `
    <aside class="pairing-inspector" id="pairingInspector">
      <div class="pairing-inspector-head">
        <h3>${pair.manual ? "手动配对预览" : (isAudit ? "已配对对齐核验" : "视觉配对核验")}</h3>
        ${pair.score !== null && pair.score !== undefined ? `<span class="badge ${badgeCls}">${tierLabel(pair.tier)} · ${pair.score.toFixed(1)}%</span>` : `<span class="badge info">手动指定</span>`}
      </div>

      <div class="pairing-overlay-box">
        <img src="${imageUrl("result", rName, { refresh: state.imageVersion })}" alt="Result" crossorigin="anonymous" />
        <canvas id="pairingOverlayCanvas"></canvas>
      </div>

      <div class="form-row" style="justify-content:space-between;font-size:11px;color:var(--text-muted)">
        <span>青色 Sobel 轮廓透明度</span>
        <div class="form-row" style="gap:6px">
          <input class="opt-range" id="pairOverlayRange" type="range" min="0" max="100" value="${Math.round(overlayOpacity * 100)}" />
          <span class="mono" id="pairOverlayPct">${Math.round(overlayOpacity * 100)}%</span>
        </div>
      </div>

      <div class="tax-block" style="gap:4px;font-size:11px;font-family:var(--font-mono)">
        <div style="display:flex;justify-content:space-between;gap:6px">
          <span style="color:var(--text-muted)">${escapeHtml(role)}</span>
          <span style="color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escapeHtml(cName)}">${escapeHtml(cName.split("/").pop())}</span>
        </div>
        <div style="display:flex;justify-content:space-between;gap:6px">
          <span style="color:var(--text-muted)">result</span>
          <span style="color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escapeHtml(rName)}">${escapeHtml(rName.split("/").pop())}</span>
        </div>
      </div>

      ${bd ? `
        <div class="score-breakdown">
          ${[
            ["HOG 方向", bd.hog, "info"],
            ["边缘 NCC", bd.edge, "info"],
            ["画幅比例", bd.aspect, ""],
            ...(bd.name !== undefined ? [["命名线索", bd.name, ""]] : []),
          ].map(([label, val, cls]) => `
            <div class="score-dim-row">
              <span class="score-dim-label">${label}</span>
              <div class="bar-track"><div class="bar-fill ${cls}" style="width:${Math.max(0, Math.min(100, Math.round(val || 0)))}%"></div></div>
              <span class="score-dim-val">${Math.round(val || 0)}%</span>
            </div>
          `).join("")}
        </div>
        <div style="font-size:11px;font-family:var(--font-mono);color:${shiftWarn ? "var(--status-pending)" : "var(--text-muted)"}">
          平移偏移：dx ${shift[0] >= 0 ? "+" : ""}${shift[0].toFixed(1)}% · dy ${shift[1] >= 0 ? "+" : ""}${shift[1].toFixed(1)}%${shiftWarn ? "（轻微偏移）" : "（对齐良好）"}
        </div>
      ` : `<div style="font-size:11px;color:var(--text-muted)">已手动选定左右孤儿图，可先观察青色轮廓是否贴合车身轮拱与肩线，再点击确认。</div>`}

      <div class="form-row" style="gap:8px;margin-top:4px">
        ${isAudit ? `
          <button class="btn btn-sm" type="button" id="pairInspWbBtn" style="flex:1">进入精标</button>
          <button class="btn btn-sm btn-danger" type="button" id="pairInspUnlinkBtn" style="flex:1">${icons.unlink(12)}<span>拆解重配</span></button>
        ` : `
          <button class="btn btn-primary btn-sm" type="button" id="pairInspApplyBtn" style="flex:1">${icons.link(12)}<span>${pair.manual ? "确认手动配对" : "确认配对"}</span></button>
          ${pair.manual ? `<button class="btn btn-sm" type="button" id="pairInspClearManual">取消</button>` : ""}
        `}
      </div>
    </aside>
  `;
}

export async function refreshPairingData(role = state.pairing.role, { forceTab = "" } = {}) {
  if (!hasWorkspaceItems()) return;
  const p = state.pairing;
  p.role = role || "control1";
  if (forceTab) p.tab = forceTab;
  p.loading = true;
  try {
    const [sugRes, audRes] = await Promise.all([
      apiGet("/automotive/pairing/suggest", { role: p.role, min_score: 35 }),
      apiGet("/automotive/pairing/audit", { role: p.role }),
    ]);
    p.suggest = sugRes;
    p.audit = audRes;
    p.loaded = true;
  } catch (err) {
    toast(`配对扫描失败：${err.message}`, "error");
  } finally {
    p.loading = false;
  }
}

export function renderPairingView(host, actions) {
  if (resizeObserver) {
    resizeObserver.disconnect();
    resizeObserver = null;
  }

  if (!hasWorkspaceItems()) {
    host.innerHTML = `
      <div class="empty-studio">
        <div class="empty-card">
          <h1>智能视觉配对工作台</h1>
          <p>即使草图与渲染图文件名毫无关联，也能基于无极性 HOG 轮廓与移位 Sobel NCC 互相关执行全局最优二分图自动配对。</p>
          <div class="empty-actions">
            <button class="btn btn-primary" type="button" id="pairEmptyDemo">体验汽车设计示例集</button>
            <button class="btn" type="button" id="pairEmptyOpen">打开本地目录</button>
          </div>
        </div>
      </div>
    `;
    host.querySelector("#pairEmptyDemo")?.addEventListener("click", () => actions.loadDemo());
    host.querySelector("#pairEmptyOpen")?.addEventListener("click", () => actions.openWorkspaceDrawer("dirs"));
    return;
  }

  const p = state.pairing;
  if (!p.loaded && !p.loading) {
    host.innerHTML = `<div class="empty-studio"><div style="color:var(--text-muted);font-size:13px">正在提取跨模态轮廓指纹并执行全局最优匹配…</div></div>`;
    refreshPairingData(p.role).then(() => {
      if (state.mode === "pairing") renderPairingView(host, actions);
    });
    return;
  }

  const controlCount = Math.max(1, state.workspace?.settings?.control_count || 1);
  const roles = [];
  for (let i = 1; i <= controlCount; i++) roles.push(`control${i}`);

  const suggest = p.suggest || { orphan_controls: [], orphan_results: [], suggestions: [], high_confidence_count: 0 };
  const audit = p.audit || { total_pairs: 0, suspected_mispairs: 0, avg_score: 0, pairs: [] };
  const isAudit = p.tab === "audit";

  const tierByControl = {};
  const tierByResult = {};
  (suggest.suggestions || []).forEach((s) => {
    tierByControl[s.control_name] = s.tier;
    tierByResult[s.result_name] = s.tier;
  });

  const activePair = activeSelectionPair();
  const activeKey = activePair && !activePair.manual
    ? (isAudit ? activePair.name : `${activePair.control_name}||${activePair.result_name}`)
    : "";

  const orphanTotal = (suggest.orphan_controls?.length || 0) + (suggest.orphan_results?.length || 0);
  const hasOrphanBoard = orphanTotal > 0;

  host.innerHTML = `
    <div class="pairing-scroll">
      <div class="pairing-inner">
        <div class="page-head">
          <div>
            <h1>智能视觉配对工作台</h1>
            <p>跨模态轮廓指纹（无极性 HOG + 移位 Sobel 边缘 NCC）+ 匈牙利算法全局最优匹配，零文件名依赖自动识别错位与孤儿图。</p>
          </div>
          <div class="form-row">
            <select id="pairRoleSel" style="height:28px;font-size:12px" aria-label="控制图槽位">
              ${roles.map((r) => `<option value="${r}" ${p.role === r ? "selected" : ""}>${r}</option>`).join("")}
            </select>
            <button class="btn" type="button" id="pairRefreshBtn">${icons.refresh(13)}<span>${p.loading ? "扫描中…" : "重新扫描"}</span></button>
            ${!isAudit ? `
              <button class="btn btn-primary" type="button" id="pairApplyHighBtn" ${suggest.high_confidence_count > 0 ? "" : "disabled"}>
                ${icons.link(13)}<span>一键应用高置信度配对 (${suggest.high_confidence_count || 0})</span>
              </button>
            ` : ""}
          </div>
        </div>

        <div class="pairing-subbar">
          <div class="segmented" id="pairTabSeg">
            <button type="button" data-ptab="suggest" class="${!isAudit ? "active" : ""}">
              智能配对孤儿图 (${suggest.suggestions?.length || 0})
            </button>
            <button type="button" data-ptab="audit" class="${isAudit ? "active" : ""}">
              已配对错配巡检 (${audit.total_pairs || 0}${audit.suspected_mispairs ? ` · ${audit.suspected_mispairs} 疑似` : ""})
            </button>
          </div>
          <div class="form-row" style="font-size:11px;color:var(--text-muted);gap:12px">
            ${!isAudit ? `
              <span>孤儿控制图 <strong class="mono" style="color:var(--text-primary)">${suggest.orphan_controls?.length || 0}</strong></span>
              <span>孤儿效果图 <strong class="mono" style="color:var(--text-primary)">${suggest.orphan_results?.length || 0}</strong></span>
              <span style="color:var(--text-muted)">点击左图 + 右图可手动连线</span>
            ` : `
              <span>已配对均分 <strong class="mono" style="color:var(--text-primary)">${(audit.avg_score || 0).toFixed(1)}%</strong></span>
              <span>疑似错配 <strong class="mono" style="color:${audit.suspected_mispairs ? "var(--status-rejected)" : "var(--status-approved)"}">${audit.suspected_mispairs || 0}</strong></span>
            `}
          </div>
        </div>

        ${!isAudit ? `
          <div class="pairing-board-wrap ${hasOrphanBoard ? "" : "no-inspector"}">
            <div class="pairing-board" id="pairingBoard">
              ${!hasOrphanBoard ? `
                <div class="pairing-empty">
                  <div style="color:var(--status-approved);display:inline-flex;align-items:center;gap:6px;font-weight:500">
                    ${icons.check(15)}<span>当前槽位（${escapeHtml(p.role)}）已全部配对完成，无孤儿图</span>
                  </div>
                  <div style="font-size:11.5px;color:var(--text-muted)">可切换至「已配对错配巡检」检查所有现有配对的跨模态轮廓对齐度。</div>
                </div>
              ` : `
                <svg class="pairing-wires-svg" id="pairingWiresSvg" aria-hidden="true"></svg>
                <div class="pairing-col">
                  <div class="pairing-col-head">
                    <span>孤儿控制图（${escapeHtml(p.role)}）</span>
                    <span class="mono">${suggest.orphan_controls.length}</span>
                  </div>
                  ${suggest.orphan_controls.length ? suggest.orphan_controls.map((c) => {
                    const tier = tierByControl[c.name] || "";
                    const isAct = activePair && !activePair.manual && activePair.control_name === c.name;
                    const isManual = manualControlName === c.name;
                    return `
                      <button class="pair-node control ${tier ? `tier-${tier}` : ""} ${isAct ? "active" : ""} ${isManual ? "manual-selected" : ""}"
                              type="button" data-pair-control="${escapeHtml(c.name)}">
                        <div class="pair-node-thumb">
                          <img src="${imageUrl(p.role, c.name, { thumb: true, width: 220, height: 140, refresh: state.imageVersion })}" loading="lazy" alt="${escapeHtml(c.name)}" />
                        </div>
                        <div class="pair-node-meta">
                          <span class="pair-node-name" title="${escapeHtml(c.name)}">${escapeHtml(c.name.split("/").pop())}</span>
                          <span class="pair-node-sub">
                            <span>${escapeHtml(formatRes(c.resolution))}</span>
                            ${tier ? `<span class="badge ${tier === "high" ? "ok" : tier === "medium" ? "warn" : "err"}">${tierLabel(tier)}</span>` : `<span class="badge">待匹配</span>`}
                          </span>
                        </div>
                        <span class="pair-anchor"></span>
                      </button>
                    `;
                  }).join("") : `<div style="font-size:12px;color:var(--text-muted);padding:16px 4px">暂无孤儿控制图</div>`}
                </div>

                <div class="pairing-gap-col"></div>

                <div class="pairing-col">
                  <div class="pairing-col-head">
                    <span>孤儿效果图（result）</span>
                    <span class="mono">${suggest.orphan_results.length}</span>
                  </div>
                  ${suggest.orphan_results.length ? suggest.orphan_results.map((r) => {
                    const tier = tierByResult[r.name] || "";
                    const isAct = activePair && !activePair.manual && activePair.result_name === r.name;
                    const isManual = manualResultName === r.name;
                    return `
                      <button class="pair-node result ${tier ? `tier-${tier}` : ""} ${isAct ? "active" : ""} ${isManual ? "manual-selected" : ""}"
                              type="button" data-pair-result="${escapeHtml(r.name)}">
                        <span class="pair-anchor"></span>
                        <div class="pair-node-thumb">
                          <img src="${imageUrl("result", r.name, { thumb: true, width: 220, height: 140, refresh: state.imageVersion })}" loading="lazy" alt="${escapeHtml(r.name)}" />
                        </div>
                        <div class="pair-node-meta">
                          <span class="pair-node-name" title="${escapeHtml(r.name)}">${escapeHtml(r.name.split("/").pop())}</span>
                          <span class="pair-node-sub">
                            <span>${escapeHtml(formatRes(r.resolution))}</span>
                            ${tier ? `<span class="badge ${tier === "high" ? "ok" : tier === "medium" ? "warn" : "err"}">${tierLabel(tier)}</span>` : `<span class="badge">待匹配</span>`}
                          </span>
                        </div>
                      </button>
                    `;
                  }).join("") : `<div style="font-size:12px;color:var(--text-muted);padding:16px 4px">暂无孤儿效果图</div>`}
                </div>
              `}
            </div>
            ${hasOrphanBoard ? renderInspectorHtml(activePair, p.role, false) : ""}
          </div>
        ` : `
          <div class="pairing-board-wrap ${audit.pairs?.length ? "" : "no-inspector"}">
            <div class="mispair-list">
              ${audit.pairs?.length ? audit.pairs.map((row) => `
                <div class="mispair-row ${row.suspected_mismatch ? "suspect" : ""} ${activeKey === row.name ? "active" : ""}" data-audit-row="${escapeHtml(row.name)}">
                  <div class="mispair-thumbs">
                    <img src="${imageUrl(p.role, row.name, { thumb: true, width: 160, height: 100, refresh: state.imageVersion })}" loading="lazy" alt="Control" />
                    <img src="${imageUrl("result", row.name, { thumb: true, width: 160, height: 100, refresh: state.imageVersion })}" loading="lazy" alt="Result" />
                  </div>
                  <div class="mispair-info">
                    <div class="mispair-name" title="${escapeHtml(row.name)}">${escapeHtml(row.name)}</div>
                    <div class="mispair-metrics">
                      <span class="badge ${row.tier === "high" ? "ok" : row.tier === "medium" ? "warn" : "err"}">${tierLabel(row.tier)}</span>
                      <span>dx ${row.shift[0] >= 0 ? "+" : ""}${row.shift[0].toFixed(1)}% · dy ${row.shift[1] >= 0 ? "+" : ""}${row.shift[1].toFixed(1)}%</span>
                      ${row.resolution_mismatch ? `<span class="badge err">分辨率异常</span>` : `<span>${escapeHtml(formatRes(row.result_resolution))}</span>`}
                    </div>
                  </div>
                  <div class="mispair-score-col">
                    <div style="display:flex;justify-content:space-between;font-size:11px">
                      <span style="color:var(--text-muted)">结构对齐</span>
                      <strong class="mono">${row.score.toFixed(1)}%</strong>
                    </div>
                    <div class="bar-track"><div class="bar-fill ${row.suspected_mismatch ? "warn" : "info"}" style="width:${Math.round(row.score)}%"></div></div>
                  </div>
                  <div class="form-row" style="gap:6px">
                    <button class="btn btn-sm" type="button" data-audit-wb="${escapeHtml(row.name)}">精标</button>
                    <button class="btn btn-sm btn-danger" type="button" data-audit-unlink="${escapeHtml(row.name)}">拆解</button>
                  </div>
                </div>
              `).join("") : `<div class="pairing-empty">当前槽位暂无已配对图像</div>`}
            </div>
            ${audit.pairs?.length ? renderInspectorHtml(activePair, p.role, true) : ""}
          </div>
        `}
      </div>
    </div>
  `;

  bindPairingEvents(host, actions, suggest, activePair, isAudit);
}

function bindPairingEvents(host, actions, suggest, activePair, isAudit) {
  const p = state.pairing;

  // Draw wires & observe resize
  if (!isAudit) {
    const board = host.querySelector("#pairingBoard");
    const draw = () => {
      if (board && suggest.suggestions?.length) {
        drawConnectorWires(board, suggest.suggestions, activePair);
        board.querySelectorAll("[data-wire-key]").forEach((g) => {
          g.addEventListener("click", () => {
            manualControlName = "";
            manualResultName = "";
            p.selectedKey = g.dataset.wireKey;
            renderPairingView(host, actions);
          });
        });
      }
    };
    requestAnimationFrame(draw);
    if (board && typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(draw);
      resizeObserver.observe(board);
    }
  }

  // Render live cyan Sobel overlay in right inspector
  const ovCanvas = host.querySelector("#pairingOverlayCanvas");
  if (ovCanvas && activePair) {
    const cName = isAudit ? activePair.name : activePair.control_name;
    const cUrl = imageUrl(p.role, cName, { refresh: state.imageVersion });
    const drawOv = () => renderSobelContourCanvas(ovCanvas, cUrl, { color: "cyan", opacity: overlayOpacity, maxWidth: 480 });
    drawOv();
    const range = host.querySelector("#pairOverlayRange");
    const pctEl = host.querySelector("#pairOverlayPct");
    range?.addEventListener("input", () => {
      overlayOpacity = Number(range.value) / 100;
      if (pctEl) pctEl.textContent = `${range.value}%`;
      drawOv();
    });
  }

  host.querySelector("#pairRoleSel")?.addEventListener("change", async (e) => {
    manualControlName = "";
    manualResultName = "";
    await refreshPairingData(e.target.value);
    renderPairingView(host, actions);
  });

  host.querySelector("#pairRefreshBtn")?.addEventListener("click", async () => {
    manualControlName = "";
    manualResultName = "";
    await refreshPairingData(p.role);
    renderPairingView(host, actions);
    toast("配对分析已刷新", "ok", 1400);
  });

  host.querySelectorAll("#pairTabSeg button").forEach((btn) => {
    btn.addEventListener("click", () => {
      p.tab = btn.dataset.ptab;
      p.selectedKey = "";
      manualControlName = "";
      manualResultName = "";
      renderPairingView(host, actions);
    });
  });

  const applyPairs = async (pairs) => {
    if (!pairs.length) return;
    try {
      const res = await apiPost("/automotive/pairing/apply", { pairs });
      const okCount = res.applied?.length || 0;
      const errCount = res.errors?.length || 0;
      if (res.workspace) state.workspace = res.workspace;
      state.imageVersion += 1;
      manualControlName = "";
      manualResultName = "";
      p.selectedKey = "";
      toast(
        errCount ? `已配对 ${okCount} 组，${errCount} 组失败` : `成功完成 ${okCount} 组视觉配对`,
        errCount ? "warn" : "ok"
      );
      await refreshPairingData(p.role);
      await actions.refreshItems();
    } catch (err) {
      toast(err.message, "error");
    }
  };

  host.querySelector("#pairApplyHighBtn")?.addEventListener("click", () => {
    const high = (suggest.suggestions || [])
      .filter((s) => s.tier === "high")
      .map((s) => ({ control_name: s.control_name, result_name: s.result_name, role: p.role }));
    applyPairs(high);
  });

  host.querySelector("#pairInspApplyBtn")?.addEventListener("click", () => {
    if (!activePair) return;
    applyPairs([{ control_name: activePair.control_name, result_name: activePair.result_name, role: p.role }]);
  });

  host.querySelector("#pairInspClearManual")?.addEventListener("click", () => {
    manualControlName = "";
    manualResultName = "";
    renderPairingView(host, actions);
  });

  // Left/right orphan card click: select suggestion OR build manual pair
  host.querySelectorAll("[data-pair-control]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cname = btn.dataset.pairControl;
      const sugg = (suggest.suggestions || []).find((s) => s.control_name === cname);
      if (manualResultName) {
        manualControlName = cname;
      } else if (sugg && p.selectedKey !== `${sugg.control_name}||${sugg.result_name}`) {
        manualControlName = "";
        manualResultName = "";
        p.selectedKey = `${sugg.control_name}||${sugg.result_name}`;
      } else {
        manualControlName = manualControlName === cname ? "" : cname;
      }
      renderPairingView(host, actions);
    });
  });

  host.querySelectorAll("[data-pair-result]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const rname = btn.dataset.pairResult;
      const sugg = (suggest.suggestions || []).find((s) => s.result_name === rname);
      if (manualControlName) {
        manualResultName = rname;
      } else if (sugg && p.selectedKey !== `${sugg.control_name}||${sugg.result_name}`) {
        manualControlName = "";
        manualResultName = "";
        p.selectedKey = `${sugg.control_name}||${sugg.result_name}`;
      } else {
        manualResultName = manualResultName === rname ? "" : rname;
      }
      renderPairingView(host, actions);
    });
  });

  // Audit row handlers
  host.querySelectorAll("[data-audit-row]").forEach((row) => {
    row.addEventListener("click", (e) => {
      if (e.target.closest("button")) return;
      p.selectedKey = row.dataset.auditRow;
      renderPairingView(host, actions);
    });
  });

  host.querySelectorAll("[data-audit-wb]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      actions.openInWorkbench(btn.dataset.auditWb);
    });
  });

  const doUnlink = async (name) => {
    try {
      const res = await apiPost("/automotive/pairing/unlink", { name, role: p.role });
      if (res.workspace) state.workspace = res.workspace;
      state.imageVersion += 1;
      p.selectedKey = "";
      toast(`已将 ${name.split("/").pop()} 拆解为孤儿图，可重新自动配对`, "ok");
      await refreshPairingData(p.role);
      await actions.refreshItems();
    } catch (err) {
      toast(err.message, "error");
    }
  };

  host.querySelectorAll("[data-audit-unlink]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      doUnlink(btn.dataset.auditUnlink);
    });
  });

  host.querySelector("#pairInspWbBtn")?.addEventListener("click", () => {
    if (activePair?.name) actions.openInWorkbench(activePair.name);
  });

  host.querySelector("#pairInspUnlinkBtn")?.addEventListener("click", () => {
    if (activePair?.name) doUnlink(activePair.name);
  });
}
