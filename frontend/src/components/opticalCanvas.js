/**
 * 光学级汽车设计评审画布内核：
 * 1. 离屏 Canvas 实时 Sobel 边缘提取，将草图叠加为青/琥珀/白轮廓线（叠影 O）
 * 2. 差异热力图（Diff Heatmap）
 * 3. Alias/CAS 风格等照度斑马线（Zebra / Isophote Z）与暗部提亮 (+1.5EV)
 * 4. 3× 实时光学放大镜（Loupe L）
 * 5. 汽车比例参考线（三分法 + 地平线 + 中轴线 R）
 * 6. 非破坏性交互式配对裁切框（focal_crop C）
 */

const COLOR_MAP = {
  cyan: [56, 189, 248],
  amber: [245, 158, 11],
  white: [241, 245, 249],
};

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}

function grayscaleFromImage(img, w, h, flipHorizontal = false) {
  const off = document.createElement("canvas");
  off.width = w;
  off.height = h;
  const ctx = off.getContext("2d", { willReadFrequently: true });
  if (flipHorizontal) {
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(img, 0, 0, w, h);
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
  }
  return gray;
}

/**
 * 在目标 canvas 上绘制 control 图像的 Sobel 边缘轮廓线
 */
export async function renderSobelContourCanvas(canvas, controlUrl, {
  color = "cyan",
  opacity = 0.85,
  threshold = 28,
  maxWidth = 640,
  flipHorizontal = false,
} = {}) {
  if (!canvas || !controlUrl) return false;
  let img;
  try {
    img = await loadImage(controlUrl);
  } catch {
    return false;
  }
  const ratio = img.naturalHeight / Math.max(1, img.naturalWidth);
  const w = Math.min(maxWidth, Math.max(160, img.naturalWidth));
  const h = Math.max(100, Math.round(w * ratio));
  canvas.width = w;
  canvas.height = h;

  const gray = grayscaleFromImage(img, w, h, flipHorizontal);
  const ctx = canvas.getContext("2d");
  const out = ctx.createImageData(w, h);
  const data = out.data;
  const [cr, cg, cb] = COLOR_MAP[color] || COLOR_MAP.cyan;

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const gx = -gray[idx - w - 1] + gray[idx - w + 1]
        - 2 * gray[idx - 1] + 2 * gray[idx + 1]
        - gray[idx + w - 1] + gray[idx + w + 1];
      const gy = -gray[idx - w - 1] - 2 * gray[idx - w] - gray[idx - w + 1]
        + gray[idx + w - 1] + 2 * gray[idx + w] + gray[idx + w + 1];
      const mag = Math.min(255, Math.abs(gx) + Math.abs(gy));
      const p = idx * 4;
      if (mag > threshold) {
        const a = Math.min(255, Math.round(((mag - threshold) / (180 - threshold)) * 255 * opacity));
        data[p] = cr;
        data[p + 1] = cg;
        data[p + 2] = cb;
        data[p + 3] = Math.max(0, Math.min(255, a));
      } else {
        data[p + 3] = 0;
      }
    }
  }
  ctx.putImageData(out, 0, 0);
  return true;
}

/**
 * 在目标 canvas 上绘制 control 与 result 之间的边缘差异热力图
 */
export async function renderDiffHeatmapCanvas(canvas, controlUrl, resultUrl, {
  opacity = 0.72,
  maxWidth = 480,
} = {}) {
  if (!canvas || !controlUrl || !resultUrl) return false;
  let cImg;
  let rImg;
  try {
    [cImg, rImg] = await Promise.all([loadImage(controlUrl), loadImage(resultUrl)]);
  } catch {
    return false;
  }
  const ratio = rImg.naturalHeight / Math.max(1, rImg.naturalWidth);
  const w = Math.min(maxWidth, Math.max(160, rImg.naturalWidth));
  const h = Math.max(100, Math.round(w * ratio));
  canvas.width = w;
  canvas.height = h;

  const gC = grayscaleFromImage(cImg, w, h);
  const gR = grayscaleFromImage(rImg, w, h);
  const ctx = canvas.getContext("2d");
  const out = ctx.createImageData(w, h);
  const data = out.data;

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const eC = Math.abs(gC[idx + 1] - gC[idx - 1]) + Math.abs(gC[idx + w] - gC[idx - w]);
      const eR = Math.abs(gR[idx + 1] - gR[idx - 1]) + Math.abs(gR[idx + w] - gR[idx - w]);
      const diff = Math.abs(eC - eR);
      const p = idx * 4;
      if (diff > 18) {
        const t = Math.min(1, (diff - 18) / 140);
        // Cool teal (low delta) -> amber -> coral red (high mismatch)
        data[p] = Math.round(56 + t * 199);
        data[p + 1] = Math.round(189 - t * 120);
        data[p + 2] = Math.round(248 - t * 190);
        data[p + 3] = Math.round(t * 235 * opacity);
      } else {
        data[p + 3] = 0;
      }
    }
  }
  ctx.putImageData(out, 0, 0);
  return true;
}

/**
 * Alias/CAS 风格等照度斑马线叠加层：按像素亮度映射高对比度条纹以检查高光连续性与曲面折痕
 */
export async function renderZebraCanvas(canvas, imageUrl, { maxWidth = 720, bands = 14 } = {}) {
  if (!canvas || !imageUrl) return false;
  let img;
  try {
    img = await loadImage(imageUrl);
  } catch {
    return false;
  }
  const ratio = img.naturalHeight / Math.max(1, img.naturalWidth);
  const w = Math.min(maxWidth, Math.max(180, img.naturalWidth));
  const h = Math.max(100, Math.round(w * ratio));
  canvas.width = w;
  canvas.height = h;

  const gray = grayscaleFromImage(img, w, h);
  const ctx = canvas.getContext("2d");
  const out = ctx.createImageData(w, h);
  const data = out.data;

  for (let i = 0; i < gray.length; i++) {
    const luma = gray[i];
    const phase = Math.sin((luma / 255) * Math.PI * bands);
    const p = i * 4;
    if (phase > 0.2) {
      data[p] = 240;
      data[p + 1] = 244;
      data[p + 2] = 248;
      data[p + 3] = 155;
    } else if (phase < -0.2) {
      data[p] = 12;
      data[p + 1] = 14;
      data[p + 2] = 18;
      data[p + 3] = 165;
    } else {
      data[p + 3] = 0;
    }
  }
  ctx.putImageData(out, 0, 0);
  return true;
}

/**
 * 汽车比例参考线（1px 精密 SVG：三分法 + 中轴线 + 地平线）
 */
export function renderProportionGuidesSvg() {
  return `
    <svg class="optical-guides-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <line x1="33.33" y1="0" x2="33.33" y2="100" stroke="rgba(255,255,255,0.28)" stroke-width="0.25" stroke-dasharray="1.2 1.2"/>
      <line x1="66.66" y1="0" x2="66.66" y2="100" stroke="rgba(255,255,255,0.28)" stroke-width="0.25" stroke-dasharray="1.2 1.2"/>
      <line x1="0" y1="33.33" x2="100" y2="33.33" stroke="rgba(255,255,255,0.24)" stroke-width="0.25"/>
      <line x1="0" y1="66.66" x2="100" y2="66.66" stroke="rgba(255,255,255,0.24)" stroke-width="0.25"/>
      <!-- Center vertical axis & horizon -->
      <line x1="50" y1="0" x2="50" y2="100" stroke="rgba(56,189,248,0.42)" stroke-width="0.3"/>
      <line x1="0" y1="50" x2="100" y2="50" stroke="rgba(56,189,248,0.32)" stroke-width="0.25" stroke-dasharray="2 1.5"/>
    </svg>
  `;
}

/**
 * 挂载 3× 实时光学放大镜（跟踪鼠标，同步显示像素坐标）
 */
export function attachOpticalLoupe(container, imgEl, { zoom = 3, overlayCanvas = null } = {}) {
  if (!container || !imgEl) return () => {};
  const existing = document.querySelector(".optical-loupe");
  if (existing) existing.remove();

  const loupe = document.createElement("div");
  loupe.className = "optical-loupe";
  loupe.innerHTML = `
    <canvas width="148" height="148"></canvas>
    <svg class="optical-loupe-crosshair" viewBox="0 0 148 148" aria-hidden="true">
      <line x1="74" y1="58" x2="74" y2="90" stroke="rgba(56,189,248,0.85)" stroke-width="1"/>
      <line x1="58" y1="74" x2="90" y2="74" stroke="rgba(56,189,248,0.85)" stroke-width="1"/>
    </svg>
    <span class="optical-loupe-readout" id="loupeReadout">0, 0 · 3×</span>
  `;
  document.body.appendChild(loupe);

  const lCanvas = loupe.querySelector("canvas");
  const lCtx = lCanvas.getContext("2d");
  const readout = loupe.querySelector("#loupeReadout");

  const onMove = (e) => {
    const rect = imgEl.getBoundingClientRect();
    if (!rect.width || !rect.height || !imgEl.naturalWidth) {
      loupe.style.display = "none";
      return;
    }
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
      loupe.style.display = "none";
      return;
    }
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    const natX = nx * imgEl.naturalWidth;
    const natY = ny * imgEl.naturalHeight;

    const sampleW = (148 / zoom) * (imgEl.naturalWidth / rect.width);
    const sampleH = (148 / zoom) * (imgEl.naturalHeight / rect.height);

    lCtx.fillStyle = "#0a0b0d";
    lCtx.fillRect(0, 0, 148, 148);
    lCtx.drawImage(
      imgEl,
      natX - sampleW / 2,
      natY - sampleH / 2,
      sampleW,
      sampleH,
      0,
      0,
      148,
      148
    );

    if (overlayCanvas && overlayCanvas.width > 0) {
      const ovX = nx * overlayCanvas.width;
      const ovY = ny * overlayCanvas.height;
      const ovSW = sampleW * (overlayCanvas.width / imgEl.naturalWidth);
      const ovSH = sampleH * (overlayCanvas.height / imgEl.naturalHeight);
      lCtx.drawImage(overlayCanvas, ovX - ovSW / 2, ovY - ovSH / 2, ovSW, ovSH, 0, 0, 148, 148);
    }

    const offsetX = e.clientX + 180 > window.innerWidth ? -168 : 20;
    const offsetY = e.clientY + 180 > window.innerHeight ? -168 : 20;
    loupe.style.left = `${e.clientX + offsetX}px`;
    loupe.style.top = `${e.clientY + offsetY}px`;
    loupe.style.display = "block";
    if (readout) readout.textContent = `${Math.round(natX)}, ${Math.round(natY)} · ${zoom}×`;
  };

  const onLeave = () => {
    loupe.style.display = "none";
  };

  container.addEventListener("pointermove", onMove);
  container.addEventListener("pointerleave", onLeave);

  return () => {
    container.removeEventListener("pointermove", onMove);
    container.removeEventListener("pointerleave", onLeave);
    loupe.remove();
  };
}

/**
 * 挂载非破坏性交互裁切框（支持拖拽移动与四角缩放，返回归一化 {x, y, w, h}）
 */
export function attachFocalCropBox(frameEl, initialCrop, { aspect = 0, onChange } = {}) {
  const overlay = document.createElement("div");
  overlay.className = "crop-overlay";

  const crop = initialCrop && initialCrop.w > 0 && initialCrop.h > 0
    ? { ...initialCrop }
    : { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };

  const clamp = () => {
    crop.w = Math.max(0.08, Math.min(1, crop.w));
    crop.h = Math.max(0.08, Math.min(1, crop.h));
    crop.x = Math.max(0, Math.min(1 - crop.w, crop.x));
    crop.y = Math.max(0, Math.min(1 - crop.h, crop.y));
  };

  const applyAspect = () => {
    if (!aspect) return;
    const rect = frameEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const imgRatio = rect.width / rect.height;
    const desiredH = (crop.w * imgRatio) / aspect;
    if (crop.y + desiredH <= 1 && desiredH >= 0.08) {
      crop.h = desiredH;
    } else {
      crop.h = Math.min(1 - crop.y, Math.max(0.08, crop.h));
      crop.w = Math.min(1 - crop.x, Math.max(0.08, (crop.h * aspect) / imgRatio));
    }
    clamp();
  };

  overlay.innerHTML = `
    <div class="crop-box" id="cropBoxInner">
      <div class="crop-box-grid"></div>
      <div class="crop-handle nw" data-h="nw"></div>
      <div class="crop-handle ne" data-h="ne"></div>
      <div class="crop-handle sw" data-h="sw"></div>
      <div class="crop-handle se" data-h="se"></div>
    </div>
  `;
  frameEl.appendChild(overlay);
  const box = overlay.querySelector("#cropBoxInner");

  const renderBox = () => {
    box.style.left = `${(crop.x * 100).toFixed(2)}%`;
    box.style.top = `${(crop.y * 100).toFixed(2)}%`;
    box.style.width = `${(crop.w * 100).toFixed(2)}%`;
    box.style.height = `${(crop.h * 100).toFixed(2)}%`;
  };

  applyAspect();
  renderBox();
  if (onChange) onChange({ ...crop });

  let mode = null; // "move" | "nw" | "ne" | "sw" | "se"
  let startX = 0;
  let startY = 0;
  let orig = null;

  const onMove = (e) => {
    if (!mode) return;
    const rect = frameEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dx = (e.clientX - startX) / rect.width;
    const dy = (e.clientY - startY) / rect.height;
    if (mode === "move") {
      crop.x = orig.x + dx;
      crop.y = orig.y + dy;
      clamp();
    } else {
      let nx = orig.x;
      let ny = orig.y;
      let nw = orig.w;
      let nh = orig.h;
      if (mode.includes("w")) { nx = orig.x + dx; nw = orig.w - dx; }
      if (mode.includes("e")) { nw = orig.w + dx; }
      if (mode.includes("n")) { ny = orig.y + dy; nh = orig.h - dy; }
      if (mode.includes("s")) { nh = orig.h + dy; }
      if (nw >= 0.08 && nx >= 0 && nx + nw <= 1) { crop.x = nx; crop.w = nw; }
      if (nh >= 0.08 && ny >= 0 && ny + nh <= 1) { crop.y = ny; crop.h = nh; }
      if (aspect) applyAspect();
      clamp();
    }
    renderBox();
    if (onChange) onChange({ ...crop });
  };

  const onUp = () => {
    mode = null;
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
  };

  box.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    e.preventDefault();
    mode = e.target.dataset?.h || "move";
    startX = e.clientX;
    startY = e.clientY;
    orig = { ...crop };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  });

  return {
    destroy() {
      onUp();
      overlay.remove();
    },
    setAspect(nextAspect) {
      aspect = nextAspect;
      applyAspect();
      renderBox();
      if (onChange) onChange({ ...crop });
    },
    getCrop() {
      return {
        x: Number(crop.x.toFixed(4)),
        y: Number(crop.y.toFixed(4)),
        w: Number(crop.w.toFixed(4)),
        h: Number(crop.h.toFixed(4)),
      };
    },
  };
}
