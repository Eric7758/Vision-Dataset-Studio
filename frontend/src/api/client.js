/**
 * 统一 API 与 WebSocket 客户端（基于 /api/v1/*）
 */

const API_BASE = "/api/v1";

async function parseResponse(resp) {
  const text = await resp.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!resp.ok || (data && data.ok === false)) {
    const detail = data?.error || (text && text.length < 180 ? text.trim() : "");
    throw new Error(detail ? `HTTP ${resp.status}: ${detail}` : `请求失败 (${resp.status})`);
  }
  return data || { ok: true };
}

export async function apiGet(path, params = {}) {
  const url = new URL(API_BASE + path, window.location.origin);
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== "") {
      url.searchParams.set(k, String(v));
    }
  });
  const resp = await fetch(url.toString(), { headers: { Accept: "application/json" } });
  return parseResponse(resp);
}

export async function apiPost(path, body = {}) {
  const resp = await fetch(API_BASE + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
  });
  return parseResponse(resp);
}

export function imageUrl(role, name, { thumb = false, width = 360, height = 225, refresh = "" } = {}) {
  const params = new URLSearchParams({ role, name });
  if (thumb) {
    params.set("thumb", "1");
    params.set("width", String(width));
    params.set("height", String(height));
  }
  if (refresh) {
    params.set("refresh", String(refresh));
  }
  return `${API_BASE}/image?${params.toString()}`;
}

export function projectThumbUrl(id) {
  return `${API_BASE}/projects/thumbnail?id=${encodeURIComponent(id)}`;
}

export function projectPreviewUrl(id, index = 0) {
  return `${API_BASE}/projects/preview?id=${encodeURIComponent(id)}&index=${encodeURIComponent(index)}`;
}

export function exportDownloadUrl() {
  return `${API_BASE}/export/download`;
}

export function connectAiStatusSocket(onSnapshot, onFallback) {
  let ws = null;
  let closed = false;
  let retryTimer = 0;

  const open = () => {
    if (closed) return;
    try {
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(`${proto}//${window.location.host}${API_BASE}/ws/ai-status`);
      ws.onmessage = (evt) => {
        try {
          const payload = JSON.parse(evt.data);
          if (payload && typeof payload === "object") {
            onSnapshot(payload.status || payload);
          }
        } catch {
          // ignore malformed frames
        }
      };
      ws.onerror = () => {
        if (onFallback) onFallback();
      };
      ws.onclose = () => {
        if (closed) return;
        if (onFallback) onFallback();
        retryTimer = window.setTimeout(open, 5000);
      };
    } catch {
      if (onFallback) onFallback();
    }
  };

  open();

  return () => {
    closed = true;
    if (retryTimer) window.clearTimeout(retryTimer);
    if (ws) {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
  };
}
