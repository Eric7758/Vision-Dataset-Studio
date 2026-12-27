import { escapeHtml } from "../state/store.js";

export function toast(message, kind = "info", duration = 3000) {
  const host = document.querySelector("#toastStack");
  if (!host) return;
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.innerHTML = `<span class="status-dot"></span><span>${escapeHtml(message)}</span>`;
  host.appendChild(el);
  window.setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity 160ms ease";
    window.setTimeout(() => el.remove(), 180);
  }, duration);
}
