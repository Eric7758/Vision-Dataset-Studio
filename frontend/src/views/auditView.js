import { apiGet, apiPost, imageUrl } from "../api/client.js";
import { escapeHtml, formatRes, hasWorkspaceItems, state } from "../state/store.js";
import { icons } from "../components/icons.js";
import { toast } from "../components/toast.js";
import { bindTurntableCompass, renderTurntableCompassHtml } from "../components/turntableCompass.js";

function renderReadinessGauge(score, summary) {
  const s = Math.max(0, Math.min(100, Number(score || 0)));
  const r = 32;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - s / 100);
  const stroke = s >= 80 ? "var(--status-approved)" : (s >= 55 ? "var(--status-info)" : "var(--status-pending)");
  const tierText = s >= 80 ? "训练就绪" : (s >= 55 ? "建议完善" : "需重点整理");

  return `
    <div class="readiness-card">
      <div class="readiness-ring-wrap">
        <svg viewBox="0 0 78 78" aria-label="数据集就绪度评分 ${s}">
          <circle cx="39" cy="39" r="${r}" fill="none" stroke="var(--bg-elevated)" stroke-width="6" />
          <circle cx="39" cy="39" r="${r}" fill="none" stroke="${stroke}" stroke-width="6"
                  stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}" />
        </svg>
        <div class="readiness-ring-num">${s}<span>READY</span></div>
      </div>
      <div class="readiness-meta">
        <div class="readiness-title">${tierText}</div>
        <div class="readiness-sub">
          平均锐度 <strong class="mono">${summary.avg_sharpness ?? "—"}</strong><br>
          模糊预警 <strong class="mono" style="color:${summary.blurry_count ? "var(--status-rejected)" : "var(--status-approved)"}">${summary.blurry_count || 0}</strong> 项
        </div>
      </div>
    </div>
  `;
}

function renderBarPanel(title, rows, filterField, barClass = "") {
  const maxCount = rows.reduce((m, r) => Math.max(m, r.count || 0), 1);
  return `
    <section class="audit-panel">
      <div class="audit-panel-head">
        <h2>${escapeHtml(title)}</h2>
        <span class="mono" style="font-size:11px;color:var(--text-muted)">${rows.length} 类</span>
      </div>
      ${rows.length ? `
        <div class="bar-list">
          ${rows.map((r) => {
            const pct = Math.max(2, Math.round((r.count / maxCount) * 100));
            const share = Math.round((r.ratio || 0) * 100);
            const clickable = Boolean(filterField);
            return `
              <button class="bar-row" type="button" ${clickable ? `data-audit-field="${filterField}" data-audit-val="${escapeHtml(r.id)}"` : "disabled"} title="${clickable ? "点击跳转整理模式筛选" : ""}">
                <span class="bar-label">${escapeHtml(r.label_zh || r.id)}</span>
                <div class="bar-track"><div class="bar-fill ${barClass}" style="width:${pct}%"></div></div>
                <span class="bar-num">${r.count} (${share}%)</span>
              </button>
            `;
          }).join("")}
        </div>
      ` : `<div style="font-size:12px;color:var(--text-muted);padding:10px 0">暂无已标注分布数据</div>`}
    </section>
  `;
}

export function renderAuditView(host, actions) {
  if (!hasWorkspaceItems()) {
    host.innerHTML = `
      <div class="empty-studio">
        <div class="empty-card">
          <h1>数据质检与洞察</h1>
          <p>加载数据集后可实时评估 0–100 训练就绪度、360° 视角盲区雷达、物理锐度预警，并通过 64-bit dHash 快速检出近似重复渲染图。</p>
          <div class="empty-actions">
            <button class="btn btn-primary" type="button" id="audEmptyDemo">体验汽车设计示例集</button>
            <button class="btn" type="button" id="audEmptyOpen">打开本地目录</button>
          </div>
        </div>
      </div>
    `;
    host.querySelector("#audEmptyDemo")?.addEventListener("click", () => actions.loadDemo());
    host.querySelector("#audEmptyOpen")?.addEventListener("click", () => actions.openWorkspaceDrawer("dirs"));
    return;
  }

  const report = state.audit;
  const s = report?.summary || {};
  const d = report?.distributions || {};
  const ci = report?.caption_issues || {};
  const clusters = state.duplicates;
  const total = s.total || 0;
  const structRate = total ? Math.round(((s.annotated || 0) / total) * 100) : 0;
  const capRate = total ? Math.round(((s.captioned || 0) / total) * 100) : 0;
  const passRate = total ? Math.round(((s.approved || 0) / total) * 100) : 0;

  host.innerHTML = `
    <div class="audit-scroll">
      <div class="audit-inner">
        <div class="page-head">
          <div>
            <h1>数据集质检与分布洞察</h1>
            <p>评估汽车造型视角覆盖盲区、Caption 完备率、物理清晰度，并清理近似重复样本避免过拟合。</p>
          </div>
          <div class="form-row">
            <label class="field" style="flex-direction:row;align-items:center;gap:6px">
              <span style="white-space:nowrap">去重阈值</span>
              <select id="audThresholdSel" style="height:28px">
                ${[4, 6, 8, 10].map((v) => `<option value="${v}" ${state.dupThreshold === v ? "selected" : ""}>距离 ≤ ${v}</option>`).join("")}
              </select>
            </label>
            <button class="btn" type="button" id="audRefreshBtn">${icons.refresh(13)}<span>刷新审计</span></button>
            <button class="btn btn-primary" type="button" id="audScanDupBtn">${icons.layers(13)}<span>扫描重复图 (dHash)</span></button>
          </div>
        </div>

        <div class="audit-hero-row">
          ${renderReadinessGauge(s.readiness_score, s)}
          <div class="kpi-strip">
            <button class="kpi-card" type="button" data-jump-filter="all">
              <span class="kpi-label">可见总数</span>
              <span class="kpi-value">${total}</span>
              <span class="kpi-sub">已排除 ${s.excluded || 0}</span>
            </button>
            <button class="kpi-card" type="button" data-jump-filter="approved">
              <span class="kpi-label">已通过</span>
              <span class="kpi-value" style="color:var(--status-approved)">${s.approved || 0}</span>
              <span class="kpi-sub">通过率 ${passRate}%</span>
            </button>
            <button class="kpi-card" type="button" data-jump-filter="all">
              <span class="kpi-label">Caption 覆盖</span>
              <span class="kpi-value">${s.captioned || 0}</span>
              <span class="kpi-sub">覆盖率 ${capRate}%</span>
            </button>
            <button class="kpi-card" type="button" data-jump-filter="unannotated">
              <span class="kpi-label">结构化属性</span>
              <span class="kpi-value">${s.annotated || 0}</span>
              <span class="kpi-sub">完整度 ${structRate}%</span>
            </button>
            <button class="kpi-card" type="button" data-jump-filter="no_txt">
              <span class="kpi-label">缺失标注</span>
              <span class="kpi-value" style="color:${s.missing_caption ? "var(--status-pending)" : "var(--text-primary)"}">${s.missing_caption || 0}</span>
              <span class="kpi-sub">过短 (&lt;5词) ${s.short_captions || 0}</span>
            </button>
            <button class="kpi-card" type="button" data-jump-filter="res_mismatch">
              <span class="kpi-label">分辨率异常</span>
              <span class="kpi-value" style="color:${s.resolution_mismatch ? "var(--status-rejected)" : "var(--text-primary)"}">${s.resolution_mismatch || 0}</span>
              <span class="kpi-sub">缺控制图 ${s.missing_control || 0}</span>
            </button>
          </div>
        </div>

        <div class="dist-grid">
          <section class="audit-panel">
            <div class="audit-panel-head">
              <h2>360° 拍摄视角雷达 & 盲区检测</h2>
              <span class="mono" style="font-size:11px;color:var(--text-muted)">点击节点筛选</span>
            </div>
            <div id="audRadarHost">
              ${renderTurntableCompassHtml({
                mode: "radar",
                radarData: d.viewpoint_radar || [],
              })}
            </div>
          </section>
          ${renderBarPanel("设计阶段分布", d.stage || [], "stage", "")}
          ${renderBarPanel("车型分类分布", d.body_type || [], "body_type", "")}
          ${renderBarPanel("画幅宽高比", d.aspect_ratios || [], "", "warn")}
        </div>

        <section class="audit-panel">
          <div class="audit-panel-head">
            <h2>近似重复图像聚类（64-bit dHash）</h2>
            <span class="mono" style="font-size:11px;color:var(--text-muted)">
              ${clusters === null ? "尚未扫描" : `检出 ${clusters.length} 组重复`}
            </span>
          </div>
          ${clusters === null ? `
            <p class="section-note" style="font-size:12px">点击右上角「扫描重复图 (dHash)」计算全集感知哈希并聚类（可识别轻微裁切、亮度变化与压缩副本）。</p>
          ` : clusters.length === 0 ? `
            <p class="section-note" style="font-size:12px;color:var(--status-approved)">未发现近似重复图像（阈值 ≤ ${state.dupThreshold}）。</p>
          ` : `
            <div class="dup-list">
              ${clusters.map((cluster) => `
                <div class="dup-cluster">
                  <div class="dup-cluster-head">
                    <div class="form-row">
                      <span class="badge warn">${escapeHtml(cluster.id)}</span>
                      <span style="font-size:12px;font-weight:500">${cluster.size} 张高度相似 · 最小汉明距离 ${cluster.min_distance}</span>
                    </div>
                    <button class="btn btn-sm btn-danger" type="button" data-dedup-keep="${escapeHtml(cluster.suggested_keep)}" data-dedup-reject="${escapeHtml(cluster.members.filter((m) => !m.suggested_keep).map((m) => m.name).join("||"))}">保留建议主图，剔除其余</button>
                  </div>
                  <div class="dup-members">
                    ${cluster.members.map((m) => `
                      <div class="dup-member ${m.suggested_keep ? "keep" : ""}">
                        <img src="${imageUrl("result", m.name, { thumb: true, width: 320, height: 200, refresh: state.imageVersion })}" loading="lazy" alt="${escapeHtml(m.name)}" />
                        <div class="dup-member-meta">
                          <div class="dup-member-name" title="${escapeHtml(m.name)}">${escapeHtml(m.name.split("/").pop())}</div>
                          <div class="form-row" style="justify-content:space-between">
                            <span class="mono" style="color:var(--text-muted)">${escapeHtml(formatRes(m.resolution))} · ${m.similarity}%</span>
                            ${m.suggested_keep ? `<span class="badge ok">建议保留</span>` : `<span class="badge err">重复</span>`}
                          </div>
                        </div>
                      </div>
                    `).join("")}
                  </div>
                </div>
              `).join("")}
            </div>
          `}
        </section>

        <section class="audit-panel">
          <div class="audit-panel-head">
            <h2>Caption 质量与高频短语</h2>
            <span class="mono" style="font-size:11px;color:var(--text-muted)">重复文本组：${s.duplicate_caption_groups || 0}</span>
          </div>
          ${(ci.missing_names?.length) ? `
            <div class="tax-block">
              <span class="tax-label">缺失标注（点击进入精标）</span>
              <div class="issue-list">
                ${ci.missing_names.slice(0, 20).map((n) => `<button class="badge warn" type="button" data-open-wb="${escapeHtml(n)}">${escapeHtml(n.split("/").pop())}</button>`).join("")}
              </div>
            </div>
          ` : ""}
          ${(ci.short_names?.length) ? `
            <div class="tax-block">
              <span class="tax-label">过短标注（&lt; 5 词）</span>
              <div class="issue-list">
                ${ci.short_names.slice(0, 20).map((n) => `<button class="badge err" type="button" data-open-wb="${escapeHtml(n)}">${escapeHtml(n.split("/").pop())}</button>`).join("")}
              </div>
            </div>
          ` : ""}
          ${(ci.blurry_names?.length) ? `
            <div class="tax-block">
              <span class="tax-label">模糊预警（锐度 &lt; 22，点击进入精标）</span>
              <div class="issue-list">
                ${ci.blurry_names.slice(0, 20).map((n) => `<button class="badge err" type="button" data-open-wb="${escapeHtml(n)}">${escapeHtml(n.split("/").pop())}</button>`).join("")}
              </div>
            </div>
          ` : ""}
          ${(ci.top_tokens?.length) ? `
            <div class="tax-block">
              <span class="tax-label">高频描述短语 Top ${ci.top_tokens.length}</span>
              <div class="issue-list">
                ${ci.top_tokens.map((t) => `<span class="badge">${escapeHtml(t.token)} <strong class="mono" style="margin-left:3px">${t.count}</strong></span>`).join("")}
              </div>
            </div>
          ` : ""}
        </section>
      </div>
    </div>
  `;

  host.querySelector("#audThresholdSel")?.addEventListener("change", (e) => {
    state.dupThreshold = Number(e.target.value) || 6;
  });
  host.querySelector("#audRefreshBtn")?.addEventListener("click", () => actions.refreshAudit());
  host.querySelector("#audScanDupBtn")?.addEventListener("click", async () => {
    try {
      toast("正在计算感知哈希…", "info", 1500);
      const data = await apiGet("/automotive/duplicates", { threshold: state.dupThreshold });
      state.duplicates = data.clusters || [];
      toast(`扫描完成：发现 ${state.duplicates.length} 组近似重复`, state.duplicates.length ? "warn" : "ok");
      renderAuditView(host, actions);
    } catch (err) { toast(err.message, "error"); }
  });

  bindTurntableCompass(host.querySelector("#audRadarHost"), (vpId) => {
    actions.quickFilter({ viewpoint: vpId });
  });

  host.querySelectorAll("[data-jump-filter]").forEach((btn) => {
    btn.addEventListener("click", () => actions.quickFilter({ filter: btn.dataset.jumpFilter }));
  });
  host.querySelectorAll("[data-audit-field]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const f = btn.dataset.auditField;
      const v = btn.dataset.auditVal;
      actions.quickFilter({ [f]: v });
    });
  });
  host.querySelectorAll("[data-open-wb]").forEach((btn) => {
    btn.addEventListener("click", () => actions.openInWorkbench(btn.dataset.openWb));
  });
  host.querySelectorAll("[data-dedup-reject]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const rejectNames = (btn.dataset.dedupReject || "").split("||").filter(Boolean);
      const keepName = btn.dataset.dedupKeep;
      if (!rejectNames.length) return;
      try {
        await apiPost("/automotive/batch/annotate", { names: [keepName], status: "approved" });
        await apiPost("/automotive/batch/annotate", { names: rejectNames, status: "rejected" });
        toast(`已保留 ${keepName.split("/").pop()} 并剔除 ${rejectNames.length} 个重复项`, "ok");
        await actions.refreshItems();
        await actions.refreshAudit(true);
      } catch (err) { toast(err.message, "error"); }
    });
  });
}
