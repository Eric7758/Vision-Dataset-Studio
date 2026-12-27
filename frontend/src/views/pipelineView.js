import { apiPost, exportDownloadUrl } from "../api/client.js";
import { escapeHtml, hasWorkspaceItems, state } from "../state/store.js";
import { icons } from "../components/icons.js";
import { toast } from "../components/toast.js";

const pipelineForm = {
  procName: "automotive_workset",
  targetMp: "4",
  multiple: "16",
  procControls: true,
  procLoad: true,
  procOnlyMismatch: true,
  expName: "automotive_dataset",
  expStatus: "approved",
  expStyle: "paired",
  expFormat: "zip",
  expTrigger: "",
  expOutputDir: "",
  expProcess: false,
  expControls: true,
  expSubfolders: false,
};

function renderLogs(logs) {
  if (!Array.isArray(logs) || !logs.length) return `<div class="log-line">暂无任务日志</div>`;
  return logs.slice(-24).map((row) => {
    if (typeof row === "string") return `<div class="log-line">${escapeHtml(row)}</div>`;
    return `<div class="log-line ${escapeHtml(row.level || "")}">${escapeHtml(row.message || row.text || JSON.stringify(row))}</div>`;
  }).join("");
}

let syncedProjectId = "";

export function renderPipelineView(host, actions) {
  if (state.activeProjectId && state.activeProjectId !== syncedProjectId) {
    syncedProjectId = state.activeProjectId;
    pipelineForm.expTrigger = state.activeProjectProfile?.trigger_word || "";
    pipelineForm.expName = (state.activeProjectName || "automotive_dataset").replace(/[^\w\u4e00-\u9fff-]+/g, "_");
  } else if (!state.activeProjectId && syncedProjectId) {
    syncedProjectId = "";
  }

  if (!hasWorkspaceItems()) {
    host.innerHTML = `
      <div class="empty-studio">
        <div class="empty-card">
          <h1>预处理与训练集交付</h1>
          <p>请先加载数据集，再执行非破坏性分辨率对齐或导出 ai-toolkit / JSONL 训练包。</p>
          <div class="empty-actions">
            <button class="btn btn-primary" type="button" id="pipEmptyDemo">体验汽车设计示例集</button>
            <button class="btn" type="button" id="pipEmptyOpen">打开本地目录</button>
          </div>
        </div>
      </div>
    `;
    host.querySelector("#pipEmptyDemo")?.addEventListener("click", () => actions.loadDemo());
    host.querySelector("#pipEmptyOpen")?.addEventListener("click", () => actions.openWorkspaceDrawer("dirs"));
    return;
  }

  const st = state.aiStatus || {};
  const imgJob = st.image_process || {};
  const expJob = st.export || {};
  const c = state.workspace?.counts || {};
  const zipReady = expJob.status === "done" && expJob.result?.format === "zip";

  host.innerHTML = `
    <div class="pipeline-scroll">
      <div class="pipeline-inner">
        <div class="page-head">
          <div>
            <h1>预处理与训练集交付</h1>
            <p>默认采用非破坏性输出，原始图片目录与源文件不会被改写。当前工作区：${c.all || 0} 项（已通过 ${c.approved || 0} 项）。</p>
          </div>
        </div>

        <div class="pipeline-grid">
          <section class="pipeline-card">
            <h2>图像预处理（Lanczos）</h2>
            <p class="section-note">缩放裁切至统一像素预算与模型倍数，或批量将控制图尺寸对齐至结果图。</p>

            <div class="form-grid-2">
              <label class="field" style="grid-column:span 2">
                <span>工作集名称</span>
                <input id="pipProcName" value="${escapeHtml(pipelineForm.procName)}" placeholder="automotive_workset" />
              </label>
              <label class="field">
                <span>目标像素</span>
                <select id="pipTargetMp">
                  ${["1", "2", "3", "4"].map((v) => `<option value="${v}" ${pipelineForm.targetMp === v ? "selected" : ""}>${v} 百万像素</option>`).join("")}
                </select>
              </label>
              <label class="field">
                <span>尺寸倍数约束</span>
                <select id="pipMultiple">
                  ${["16", "32", "64"].map((v) => `<option value="${v}" ${pipelineForm.multiple === v ? "selected" : ""}>${v} 的倍数</option>`).join("")}
                </select>
              </label>
            </div>

            <label class="checkbox-line"><input id="pipProcControls" type="checkbox" ${pipelineForm.procControls ? "checked" : ""} /><span>同时处理当前启用的控制图目录</span></label>
            <label class="checkbox-line"><input id="pipProcLoad" type="checkbox" ${pipelineForm.procLoad ? "checked" : ""} /><span>处理完成后直接加载为当前工作区</span></label>
            <label class="checkbox-line"><input id="pipProcOnlyMismatch" type="checkbox" ${pipelineForm.procOnlyMismatch ? "checked" : ""} /><span>批量对齐时仅重采样尺寸不一致项</span></label>

            <div class="form-row">
              <button class="btn btn-primary" type="button" id="pipRunProcessBtn" ${imgJob.running ? "disabled" : ""}>生成预处理工作集</button>
              <button class="btn" type="button" id="pipRunMatchBtn" ${imgJob.running ? "disabled" : ""}>批量对齐结果尺寸</button>
            </div>

            <div class="progress-box">
              <div class="progress-head">
                <span>${escapeHtml(imgJob.status || "idle")}</span>
                <span>${imgJob.done || 0} / ${imgJob.total || 0} (${imgJob.progress_pct || 0}%)</span>
              </div>
              <div class="progress-track"><div class="progress-bar" style="width:${imgJob.progress_pct || 0}%"></div></div>
            </div>
            <div class="log-box">${renderLogs(imgJob.logs)}</div>
          </section>

          <section class="pipeline-card">
            <h2>导出训练数据集</h2>
            <p class="section-note">支持 Paired 目录（ai-toolkit / Kohya）、JSONL（Diffusers / VLM）及纯标注清单。</p>

            <div class="form-grid-2">
              <label class="field" style="grid-column:span 2">
                <span>导出包名称</span>
                <input id="pipExpName" value="${escapeHtml(pipelineForm.expName)}" placeholder="automotive_dataset" />
              </label>
              <label class="field">
                <span>导出范围</span>
                <select id="pipExpStatus">
                  <option value="all" ${pipelineForm.expStatus === "all" ? "selected" : ""}>全部可见项 (${c.all || 0})</option>
                  <option value="approved" ${pipelineForm.expStatus === "approved" ? "selected" : ""}>仅已通过项 (${c.approved || 0})</option>
                  <option value="approved_and_pending" ${pipelineForm.expStatus === "approved_and_pending" ? "selected" : ""}>已通过 + 待审 (${(c.approved || 0) + (c.pending || 0)})</option>
                </select>
              </label>
              <label class="field">
                <span>数据格式</span>
                <select id="pipExpStyle">
                  <option value="paired" ${pipelineForm.expStyle === "paired" ? "selected" : ""}>Paired 目录（图 + 同名 txt）</option>
                  <option value="jsonl" ${pipelineForm.expStyle === "jsonl" ? "selected" : ""}>JSONL + 图像（metadata.jsonl）</option>
                  <option value="manifest_only" ${pipelineForm.expStyle === "manifest_only" ? "selected" : ""}>仅结构化清单（极速）</option>
                </select>
              </label>
              <label class="field">
                <span>交付方式</span>
                <select id="pipExpFormat">
                  <option value="zip" ${pipelineForm.expFormat === "zip" ? "selected" : ""}>打包下载 ZIP</option>
                  <option value="folder" ${pipelineForm.expFormat === "folder" ? "selected" : ""}>导出到本地目录</option>
                </select>
              </label>
              <label class="field">
                <span>Trigger Word（自动去重前缀）</span>
                <input id="pipExpTrigger" value="${escapeHtml(pipelineForm.expTrigger)}" placeholder="可选，如：vds_ev" />
              </label>
              ${pipelineForm.expFormat === "folder" ? `
                <label class="field" style="grid-column:span 2">
                  <span>导出父目录（留空则写入 datasets/exports）</span>
                  <input id="pipExpOutDir" value="${escapeHtml(pipelineForm.expOutputDir)}" placeholder="留空使用默认目录" />
                </label>
              ` : ""}
            </div>

            <label class="checkbox-line"><input id="pipExpProcess" type="checkbox" ${pipelineForm.expProcess ? "checked" : ""} /><span>导出时按左侧参数二次缩放并中心裁切</span></label>
            <label class="checkbox-line"><input id="pipExpControls" type="checkbox" ${pipelineForm.expControls ? "checked" : ""} /><span>同时导出当前启用的控制图目录</span></label>
            <label class="checkbox-line"><input id="pipExpSubfolders" type="checkbox" ${pipelineForm.expSubfolders ? "checked" : ""} /><span>保留原有子目录结构</span></label>

            <div class="form-row">
              <button class="btn btn-primary" type="button" id="pipStartExportBtn" ${expJob.running ? "disabled" : ""}>${icons.export(13)}<span>开始导出</span></button>
              ${expJob.running ? `<button class="btn btn-danger" type="button" id="pipStopExportBtn">停止导出</button>` : ""}
              ${zipReady ? `<a class="btn btn-approved" href="${exportDownloadUrl()}" download>下载 ZIP</a>` : ""}
            </div>

            <div class="progress-box">
              <div class="progress-head">
                <span>${escapeHtml(expJob.status || "idle")} ${expJob.exported ? `· 已导出 ${expJob.exported}` : ""}</span>
                <span>${expJob.progress_pct || 0}%</span>
              </div>
              <div class="progress-track"><div class="progress-bar" style="width:${expJob.progress_pct || 0}%"></div></div>
            </div>
            <div class="log-box">${renderLogs(expJob.logs)}</div>
          </section>
        </div>
      </div>
    </div>
  `;

  // Bind state syncing
  host.querySelector("#pipProcName")?.addEventListener("input", (e) => { pipelineForm.procName = e.target.value; });
  host.querySelector("#pipTargetMp")?.addEventListener("change", (e) => { pipelineForm.targetMp = e.target.value; });
  host.querySelector("#pipMultiple")?.addEventListener("change", (e) => { pipelineForm.multiple = e.target.value; });
  host.querySelector("#pipProcControls")?.addEventListener("change", (e) => { pipelineForm.procControls = e.target.checked; });
  host.querySelector("#pipProcLoad")?.addEventListener("change", (e) => { pipelineForm.procLoad = e.target.checked; });
  host.querySelector("#pipProcOnlyMismatch")?.addEventListener("change", (e) => { pipelineForm.procOnlyMismatch = e.target.checked; });

  host.querySelector("#pipExpName")?.addEventListener("input", (e) => { pipelineForm.expName = e.target.value; });
  host.querySelector("#pipExpStatus")?.addEventListener("change", (e) => { pipelineForm.expStatus = e.target.value; });
  host.querySelector("#pipExpStyle")?.addEventListener("change", (e) => { pipelineForm.expStyle = e.target.value; });
  host.querySelector("#pipExpFormat")?.addEventListener("change", (e) => {
    pipelineForm.expFormat = e.target.value;
    renderPipelineView(host, actions);
  });
  host.querySelector("#pipExpTrigger")?.addEventListener("input", (e) => { pipelineForm.expTrigger = e.target.value; });
  host.querySelector("#pipExpOutDir")?.addEventListener("input", (e) => { pipelineForm.expOutputDir = e.target.value; });
  host.querySelector("#pipExpProcess")?.addEventListener("change", (e) => { pipelineForm.expProcess = e.target.checked; });
  host.querySelector("#pipExpControls")?.addEventListener("change", (e) => { pipelineForm.expControls = e.target.checked; });
  host.querySelector("#pipExpSubfolders")?.addEventListener("change", (e) => { pipelineForm.expSubfolders = e.target.checked; });

  host.querySelector("#pipRunProcessBtn")?.addEventListener("click", async () => {
    try {
      await apiPost("/images/process/start", {
        project_name: pipelineForm.procName,
        target_megapixels: Number(pipelineForm.targetMp),
        multiple: Number(pipelineForm.multiple),
        include_controls: pipelineForm.procControls,
        load_workspace: pipelineForm.procLoad,
      });
      toast("已启动图像预处理任务", "info");
      actions.pollAiNow();
    } catch (err) { toast(err.message, "error"); }
  });

  host.querySelector("#pipRunMatchBtn")?.addEventListener("click", async () => {
    try {
      await apiPost("/images/match-result/start", {
        project_name: pipelineForm.procName,
        include_controls: pipelineForm.procControls,
        load_workspace: pipelineForm.procLoad,
        only_mismatched: pipelineForm.procOnlyMismatch,
      });
      toast("已启动批量尺寸对齐", "info");
      actions.pollAiNow();
    } catch (err) { toast(err.message, "error"); }
  });

  host.querySelector("#pipStartExportBtn")?.addEventListener("click", async () => {
    try {
      await apiPost("/export/start", {
        format: pipelineForm.expFormat,
        output_dir: pipelineForm.expOutputDir,
        project_name: pipelineForm.expName,
        target_megapixels: Number(pipelineForm.targetMp),
        multiple: Number(pipelineForm.multiple),
        process_images: pipelineForm.expProcess,
        include_controls: pipelineForm.expControls,
        preserve_subfolders: pipelineForm.expSubfolders,
        export_style: pipelineForm.expStyle,
        trigger_word: pipelineForm.expTrigger.trim(),
        status_filter: pipelineForm.expStatus,
      });
      toast("已启动导出任务", "info");
      actions.pollAiNow();
    } catch (err) { toast(err.message, "error"); }
  });

  host.querySelector("#pipStopExportBtn")?.addEventListener("click", async () => {
    try {
      await apiPost("/export/stop", {});
      toast("已请求停止导出", "warn");
    } catch (err) { toast(err.message, "error"); }
  });
}
