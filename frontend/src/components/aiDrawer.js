import { apiGet, apiPost } from "../api/client.js";
import { escapeHtml, persistAiConfig, state } from "../state/store.js";
import { icons } from "./icons.js";
import { openPromptModal } from "./modal.js";
import { toast } from "./toast.js";

export function renderAiDrawer(actions) {
  const host = document.querySelector("#aiDrawerHost");
  if (!host) return;
  if (!state.aiDrawerOpen) {
    host.innerHTML = "";
    return;
  }

  const cfg = state.aiConfig;
  const localModels = state.aiOptions.local_models || [];
  const tplOptions = state.promptTemplates || [];

  host.innerHTML = `
    <div class="drawer-backdrop open" id="aiDrawerBackdrop">
      <aside class="drawer-panel" role="dialog" aria-modal="true" aria-label="AI 标注引擎与模板">
        <div class="drawer-head">
          <h2>AI 标注引擎与模板</h2>
          <button class="icon-btn" type="button" id="aiDrawerClose" aria-label="关闭">${icons.x(15)}</button>
        </div>
        <div class="drawer-body">
          <div class="drawer-section">
            <div class="drawer-section-head">
              <h3>通用生成参数</h3>
              <select id="aiBackendSel" style="height:26px">
                <option value="api" ${cfg.backend === "api" ? "selected" : ""}>OpenAI 兼容 API</option>
                <option value="ollama" ${cfg.backend === "ollama" ? "selected" : ""}>本地 Ollama</option>
                <option value="local" ${cfg.backend === "local" ? "selected" : ""}>本地 Qwen3.5</option>
              </select>
            </div>
            <div class="form-grid-2">
              <label class="field">
                <span>已有 Caption 策略</span>
                <select id="aiOverwriteSel">
                  <option value="overwrite" ${cfg.overwriteMode === "overwrite" ? "selected" : ""}>覆盖</option>
                  <option value="skip" ${cfg.overwriteMode === "skip" ? "selected" : ""}>跳过</option>
                  <option value="append" ${cfg.overwriteMode === "append" ? "selected" : ""}>追加</option>
                  <option value="modify" ${cfg.overwriteMode === "modify" ? "selected" : ""}>按指令修订</option>
                </select>
              </label>
              <label class="field">
                <span>描述模式</span>
                <select id="aiModeSel">
                  <option value="natural" ${cfg.mode === "natural" ? "selected" : ""}>自然语言</option>
                  <option value="detail" ${cfg.mode === "detail" ? "selected" : ""}>详细描述</option>
                  <option value="tag" ${cfg.mode === "tag" ? "selected" : ""}>Tag 格式</option>
                  <option value="short" ${cfg.mode === "short" ? "selected" : ""}>极简短句</option>
                </select>
              </label>
              <label class="field">
                <span>最大 Tokens</span>
                <input id="aiMaxTokens" type="number" min="64" max="4096" step="64" value="${cfg.maxTokens}" />
              </label>
              <label class="checkbox-line" style="align-self:end;height:30px">
                <input id="aiThinkingChk" type="checkbox" ${cfg.thinking ? "checked" : ""} />
                <span>启用思考模式</span>
              </label>
            </div>

            <label class="field">
              <span>Prompt 指令</span>
              <textarea id="aiPromptText" style="min-height:90px;resize:vertical">${escapeHtml(cfg.prompt)}</textarea>
            </label>

            <div class="form-row">
              <select id="aiTplSelect" style="flex:1;min-width:160px;height:28px">
                ${tplOptions.map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`).join("")}
              </select>
              <button class="btn btn-sm" type="button" id="aiTplApplyBtn">套用</button>
              <button class="btn btn-sm" type="button" id="aiTplSaveBtn">存为模板</button>
              <button class="btn btn-sm btn-danger" type="button" id="aiTplDelBtn">删除</button>
            </div>
          </div>

          <div class="drawer-section" id="aiBackendCfgSection">
            ${cfg.backend === "api" ? `
              <div class="drawer-section-head">
                <h3>OpenAI 兼容 API</h3>
                <div class="form-row">
                  <button class="btn btn-sm" type="button" id="aiApiFetchModelsBtn">拉取模型</button>
                  <button class="btn btn-sm" type="button" id="aiValidateBtn">验证连通性</button>
                </div>
              </div>
              <label class="field">
                <span>Base URL</span>
                <input id="aiApiUrl" value="${escapeHtml(cfg.apiBaseUrl)}" placeholder="https://api.openai.com/v1" />
              </label>
              <label class="field">
                <span>API Key（仅存本地浏览器）</span>
                <input id="aiApiKey" type="password" value="${escapeHtml(cfg.apiKey)}" placeholder="sk-..." />
              </label>
              <label class="field">
                <span>模型名称</span>
                <input id="aiApiModel" list="aiApiModelsList" value="${escapeHtml(cfg.apiModel)}" placeholder="gpt-4.1-mini / qwen-vl-plus" />
                <datalist id="aiApiModelsList">${state.apiModels.map((m) => `<option value="${escapeHtml(m)}"></option>`).join("")}</datalist>
              </label>
            ` : cfg.backend === "ollama" ? `
              <div class="drawer-section-head">
                <h3>本地 Ollama 多模态</h3>
                <div class="form-row">
                  <button class="btn btn-sm" type="button" id="aiOllamaFetchBtn">读取模型</button>
                  <button class="btn btn-sm" type="button" id="aiValidateBtn">验证</button>
                </div>
              </div>
              <label class="field">
                <span>Ollama 服务地址</span>
                <input id="aiOllamaUrl" value="${escapeHtml(cfg.ollamaBaseUrl)}" placeholder="http://127.0.0.1:11434" />
              </label>
              <label class="field">
                <span>模型名称</span>
                <input id="aiOllamaModel" list="aiOllamaModelsList" value="${escapeHtml(cfg.ollamaModel)}" placeholder="qwen2.5vl:7b" />
                <datalist id="aiOllamaModelsList">${state.ollamaModels.map((m) => `<option value="${escapeHtml(m)}"></option>`).join("")}</datalist>
              </label>
            ` : `
              <div class="drawer-section-head">
                <h3>本地 Qwen3.5 推理</h3>
                <div class="form-row">
                  <button class="btn btn-sm" type="button" id="aiLoadLocalBtn">加载模型</button>
                  <button class="btn btn-sm" type="button" id="aiValidateBtn">验证</button>
                </div>
              </div>
              <label class="field">
                <span>本地模型规格</span>
                <select id="aiLocalModelSel">
                  ${localModels.map((m) => `<option value="${escapeHtml(m.id || m.key)}" ${(m.id || m.key) === cfg.localModel ? "selected" : ""}>${escapeHtml(m.label || m.name || m.id)}</option>`).join("")}
                </select>
              </label>
              <p class="section-note">状态：${escapeHtml(state.aiStatus?.service?.message || (state.aiStatus?.service?.loaded ? "模型已加载" : "未加载"))}</p>
            `}
          </div>
        </div>
      </aside>
    </div>
  `;

  const close = () => {
    state.aiDrawerOpen = false;
    host.innerHTML = "";
    actions.refreshTopbar();
  };

  host.querySelector("#aiDrawerBackdrop")?.addEventListener("click", (e) => {
    if (e.target.id === "aiDrawerBackdrop") close();
  });
  host.querySelector("#aiDrawerClose")?.addEventListener("click", close);

  const sync = () => {
    persistAiConfig();
    actions.refreshTopbar();
  };

  host.querySelector("#aiBackendSel")?.addEventListener("change", (e) => {
    cfg.backend = e.target.value;
    sync();
    renderAiDrawer(actions);
  });
  host.querySelector("#aiOverwriteSel")?.addEventListener("change", (e) => { cfg.overwriteMode = e.target.value; sync(); });
  host.querySelector("#aiModeSel")?.addEventListener("change", (e) => { cfg.mode = e.target.value; sync(); });
  host.querySelector("#aiMaxTokens")?.addEventListener("change", (e) => { cfg.maxTokens = Number(e.target.value) || 512; sync(); });
  host.querySelector("#aiThinkingChk")?.addEventListener("change", (e) => { cfg.thinking = e.target.checked; sync(); });
  host.querySelector("#aiPromptText")?.addEventListener("input", (e) => { cfg.prompt = e.target.value; persistAiConfig(); });

  host.querySelector("#aiApiUrl")?.addEventListener("input", (e) => { cfg.apiBaseUrl = e.target.value; persistAiConfig(); });
  host.querySelector("#aiApiKey")?.addEventListener("input", (e) => { cfg.apiKey = e.target.value; sync(); });
  host.querySelector("#aiApiModel")?.addEventListener("input", (e) => { cfg.apiModel = e.target.value; sync(); });
  host.querySelector("#aiOllamaUrl")?.addEventListener("input", (e) => { cfg.ollamaBaseUrl = e.target.value; persistAiConfig(); });
  host.querySelector("#aiOllamaModel")?.addEventListener("input", (e) => { cfg.ollamaModel = e.target.value; sync(); });
  host.querySelector("#aiLocalModelSel")?.addEventListener("change", (e) => { cfg.localModel = e.target.value; sync(); });

  host.querySelector("#aiTplApplyBtn")?.addEventListener("click", () => {
    const id = host.querySelector("#aiTplSelect")?.value;
    const tpl = state.promptTemplates.find((t) => t.id === id);
    if (tpl) {
      cfg.prompt = tpl.content;
      const box = host.querySelector("#aiPromptText");
      if (box) box.value = tpl.content;
      persistAiConfig();
      toast(`已套用模板：${tpl.name}`, "ok");
    }
  });

  host.querySelector("#aiTplSaveBtn")?.addEventListener("click", async () => {
    const name = await openPromptModal({ title: "保存 Prompt 模板", placeholder: "例如：汽车侧面·光影描述" });
    if (!name) return;
    try {
      const data = await apiPost("/prompt-templates/save", { name, content: cfg.prompt });
      state.promptTemplates = data.templates || [];
      toast("模板已保存", "ok");
      renderAiDrawer(actions);
    } catch (err) {
      toast(err.message, "error");
    }
  });

  host.querySelector("#aiTplDelBtn")?.addEventListener("click", async () => {
    const id = host.querySelector("#aiTplSelect")?.value;
    if (!id) return;
    try {
      const data = await apiPost("/prompt-templates/delete", { id });
      state.promptTemplates = data.templates || [];
      toast("模板已删除", "ok");
      renderAiDrawer(actions);
    } catch (err) {
      toast(err.message, "error");
    }
  });

  host.querySelector("#aiApiFetchModelsBtn")?.addEventListener("click", async () => {
    try {
      const data = await apiPost("/api/models", { api_base_url: cfg.apiBaseUrl, api_key: cfg.apiKey });
      state.apiModels = data.models || [];
      toast(`获取到 ${state.apiModels.length} 个模型`, "ok");
      renderAiDrawer(actions);
    } catch (err) {
      toast(err.message, "error");
    }
  });

  host.querySelector("#aiOllamaFetchBtn")?.addEventListener("click", async () => {
    try {
      const data = await apiGet("/ollama/models", { base_url: cfg.ollamaBaseUrl });
      state.ollamaModels = data.models || [];
      toast(`获取到 ${state.ollamaModels.length} 个 Ollama 模型`, "ok");
      renderAiDrawer(actions);
    } catch (err) {
      toast(err.message, "error");
    }
  });

  host.querySelector("#aiLoadLocalBtn")?.addEventListener("click", async () => {
    try {
      toast("正在加载本地模型…", "info");
      await apiPost("/ai/load", { model: cfg.localModel });
      toast("本地模型已就绪", "ok");
    } catch (err) {
      toast(err.message, "error");
    }
  });

  host.querySelector("#aiValidateBtn")?.addEventListener("click", async () => {
    try {
      toast("正在验证引擎连通性…", "info");
      const model = cfg.backend === "api" ? cfg.apiModel : cfg.backend === "ollama" ? cfg.ollamaModel : cfg.localModel;
      await apiPost("/ai/validate", {
        backend: cfg.backend,
        model,
        mode: cfg.mode,
        prompt: cfg.prompt,
        overwrite_mode: cfg.overwriteMode,
        max_tokens: 128,
        thinking: cfg.thinking,
        api_base_url: cfg.apiBaseUrl,
        api_key: cfg.apiKey,
        ollama_base_url: cfg.ollamaBaseUrl,
      });
      toast("引擎验证通过", "ok");
    } catch (err) {
      toast(err.message, "error");
    }
  });
}
