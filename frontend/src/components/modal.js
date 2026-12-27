import { escapeHtml } from "../state/store.js";
import { icons } from "./icons.js";

export function openModal({ title = "", bodyHtml = "", wide = false, confirmText = "确定", cancelText = "取消", showCancel = true, onMount = null, onConfirm = null }) {
  const host = document.querySelector("#modalHost");
  if (!host) return () => {};

  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.innerHTML = `
    <section class="modal-panel ${wide ? "wide" : ""}" role="dialog" aria-modal="true">
      <div class="modal-head">
        <h3>${escapeHtml(title)}</h3>
        <button class="icon-btn" type="button" data-close aria-label="关闭">${icons.x(15)}</button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
      <div class="modal-foot">
        ${showCancel ? `<button class="btn btn-ghost" type="button" data-close>${escapeHtml(cancelText)}</button>` : ""}
        ${onConfirm ? `<button class="btn btn-primary" type="button" data-confirm>${escapeHtml(confirmText)}</button>` : ""}
      </div>
    </section>
  `;

  const close = () => {
    window.removeEventListener("keydown", onKey);
    backdrop.remove();
  };

  const onKey = (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      close();
    }
  };

  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });
  backdrop.querySelectorAll("[data-close]").forEach((btn) => btn.addEventListener("click", close));
  const confirmBtn = backdrop.querySelector("[data-confirm]");
  if (confirmBtn && onConfirm) {
    confirmBtn.addEventListener("click", async () => {
      const ok = await onConfirm(backdrop);
      if (ok !== false) close();
    });
  }

  host.innerHTML = "";
  host.appendChild(backdrop);
  window.addEventListener("keydown", onKey, true);
  if (onMount) onMount(backdrop, close);
  return close;
}

export function openPromptModal({ title, message = "", placeholder = "", defaultValue = "", confirmText = "确定" }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };
    const close = openModal({
      title,
      confirmText,
      bodyHtml: `
        ${message ? `<p class="section-note" style="font-size:12px;color:var(--text-secondary)">${escapeHtml(message)}</p>` : ""}
        <input id="modalPromptInput" value="${escapeHtml(defaultValue)}" placeholder="${escapeHtml(placeholder)}" style="width:100%" />
      `,
      onMount: (el) => {
        const input = el.querySelector("#modalPromptInput");
        if (input) {
          input.focus();
          input.select();
          input.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
              finish(input.value);
              close();
            }
          });
        }
        el.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => finish(null)));
      },
      onConfirm: (el) => {
        const input = el.querySelector("#modalPromptInput");
        finish(input ? input.value : "");
        return true;
      },
    });
  });
}

export function openConfirmModal({ title, message, confirmText = "确认", danger = false }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };
    openModal({
      title,
      confirmText,
      bodyHtml: `<p style="margin:0;color:var(--text-secondary);font-size:13px">${escapeHtml(message)}</p>`,
      onMount: (el) => {
        const confirmBtn = el.querySelector("[data-confirm]");
        if (confirmBtn && danger) {
          confirmBtn.classList.remove("btn-primary");
          confirmBtn.classList.add("btn-danger");
        }
        el.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => finish(false)));
      },
      onConfirm: () => {
        finish(true);
        return true;
      },
    });
  });
}

export function showPopover({ anchor, html, onMount }) {
  const host = document.querySelector("#popoverHost");
  if (!host) return () => {};
  host.innerHTML = "";
  const panel = document.createElement("div");
  panel.className = "popover-panel";
  panel.innerHTML = html;
  host.appendChild(panel);

  const rect = anchor.getBoundingClientRect();
  const top = Math.min(window.innerHeight - 380, rect.bottom + 6);
  const left = Math.max(8, Math.min(window.innerWidth - 312, rect.right - 300));
  panel.style.top = `${Math.max(48, top)}px`;
  panel.style.left = `${left}px`;

  const close = () => {
    document.removeEventListener("mousedown", onOutside);
    window.removeEventListener("keydown", onEsc, true);
    panel.remove();
  };
  const onOutside = (e) => {
    if (!panel.contains(e.target) && !anchor.contains(e.target)) close();
  };
  const onEsc = (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      close();
    }
  };
  window.setTimeout(() => {
    document.addEventListener("mousedown", onOutside);
    window.addEventListener("keydown", onEsc, true);
  }, 0);
  if (onMount) onMount(panel, close);
  return close;
}
