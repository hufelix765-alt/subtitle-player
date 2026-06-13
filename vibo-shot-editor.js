/**
 * 编辑截图：裁剪 + 连续台词 / 连续画面 拼接预览与下载
 * 依赖页面内 #shotModal 结构（见 vibo-player.html）
 */
(function () {
  const modal = document.getElementById("shotModal");
  if (!modal) return;

  const btnClose = document.getElementById("shotModalClose");
  const shotListEl = document.getElementById("shotList");
  const shotListCount = document.getElementById("shotListCount");
  const shotTip = document.getElementById("shotCropTip");
  const previewImg = document.getElementById("shotPreviewImg");
  const cropRect = document.getElementById("shotCropRect");
  const btnResetCrop = document.getElementById("shotResetCrop");
  const btnDownloadAll = document.getElementById("shotDownloadAll");
  const stitchMode = document.getElementById("stitchMode");
  const stitchModeHint = document.getElementById("stitchModeHint");
  const stitchMargin = document.getElementById("stitchMargin");
  const stitchMarginVal = document.getElementById("stitchMarginVal");
  const stitchBgSwatches = document.getElementById("stitchBgSwatches");
  const btnPreviewStitch = document.getElementById("btnPreviewStitch");
  const btnDownloadStitch = document.getElementById("btnDownloadStitch");
  const stitchPreviewCanvas = document.getElementById("stitchPreviewCanvas");

  /** @type {{ canvas: HTMLCanvasElement; text: string; index: number }[]} */
  let shots = [];
  let selectedIdx = 0;
  /** 归一化裁剪 0~1，相对每张图 */
  let cropNorm = { x: 0.04, y: 0.58, w: 0.92, h: 0.36 };
  let bgColor = "#ffffff";
  let dragging = null;

  function clamp(n, a, b) {
    return Math.max(a, Math.min(b, n));
  }

  function setCropNorm(n) {
    cropNorm = {
      x: clamp(n.x, 0, 0.92),
      y: clamp(n.y, 0, 0.92),
      w: clamp(n.w, 0.08, 1 - n.x),
      h: clamp(n.h, 0.08, 1 - n.y),
    };
  }

  function syncCropRectLayout() {
    if (!previewImg.complete || !previewImg.naturalWidth) return;
    const r = cropNorm;
    cropRect.style.left = `${r.x * 100}%`;
    cropRect.style.top = `${r.y * 100}%`;
    cropRect.style.width = `${r.w * 100}%`;
    cropRect.style.height = `${r.h * 100}%`;
  }

  function clientToNorm(clientX, clientY) {
    const ir = previewImg.getBoundingClientRect();
    const nx = (clientX - ir.left) / ir.width;
    const ny = (clientY - ir.top) / ir.height;
    return { nx: clamp(nx, 0, 1), ny: clamp(ny, 0, 1) };
  }

  function selectShot(i) {
    selectedIdx = clamp(i, 0, Math.max(0, shots.length - 1));
    renderShotList();
    const s = shots[selectedIdx];
    if (!s) return;
    const url = s.canvas.toDataURL("image/png");
    previewImg.src = url;
    previewImg.onload = () => syncCropRectLayout();
    syncCropRectLayout();
  }

  function renderShotList() {
    shotListEl.innerHTML = "";
    shotListCount.textContent = String(shots.length);
    shots.forEach((s, i) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "shot-thumb" + (i === selectedIdx ? " is-active" : "");
      const thumb = document.createElement("canvas");
      const tw = 120;
      const th = Math.round((s.canvas.height / s.canvas.width) * tw) || 68;
      thumb.width = tw;
      thumb.height = th;
      thumb.getContext("2d").drawImage(s.canvas, 0, 0, tw, th);
      const cap = document.createElement("div");
      cap.className = "shot-thumb__cap";
      const t = s.text.replace(/\s+/g, " ");
      cap.textContent = `#${i + 1} — ${t.length > 42 ? t.slice(0, 42) + "…" : t}`;
      btn.appendChild(thumb);
      btn.appendChild(cap);
      btn.addEventListener("click", () => selectShot(i));
      shotListEl.appendChild(btn);
    });
  }

  function defaultCropForCanvas(c) {
    const r = 0.34;
    const y = clamp(1 - r - 0.06, 0.45, 0.82);
    return { x: 0.04, y, w: 0.92, h: r };
  }

  function cloneCanvas(src) {
    const c = document.createElement("canvas");
    c.width = src.width;
    c.height = src.height;
    c.getContext("2d").drawImage(src, 0, 0);
    return c;
  }

  function open(newShots) {
    shots = (newShots || []).map((s) => ({
      canvas: cloneCanvas(s.canvas),
      text: s.text,
      index: s.index,
    }));
    selectedIdx = 0;
    if (shots[0]) {
      cropNorm = defaultCropForCanvas(shots[0].canvas);
    }
    stitchMode.value = "dialogue";
    updateModeHint();
    stitchMargin.value = "14";
    stitchMarginVal.textContent = "14px";
    bgColor = "#ffffff";
    [...stitchBgSwatches.querySelectorAll(".shot-swatch")].forEach((el) => {
      el.classList.toggle("is-active", el.dataset.color === bgColor);
    });
    modal.hidden = false;
    document.body.style.overflow = "hidden";
    renderShotList();
    selectShot(0);
    stitchPreviewCanvas.removeAttribute("width");
    stitchPreviewCanvas.removeAttribute("height");
    const ctx = stitchPreviewCanvas.getContext("2d");
    ctx.clearRect(0, 0, stitchPreviewCanvas.width, stitchPreviewCanvas.height);
    requestAnimationFrame(() => {
      syncCropRectLayout();
      drawStitchPreview();
    });
  }

  function close() {
    modal.hidden = true;
    document.body.style.overflow = "";
    previewImg.removeAttribute("src");
  }

  function cropPx(cnv, norm) {
    const w = cnv.width;
    const h = cnv.height;
    const x = Math.round(norm.x * w);
    const y = Math.round(norm.y * h);
    const cw = Math.max(2, Math.round(norm.w * w));
    const ch = Math.max(2, Math.round(norm.h * h));
    return { x, y, w: cw, h: ch };
  }

  function stitchToCanvas() {
    const mode = stitchMode.value;
    const margin = +stitchMargin.value || 0;
    if (!shots.length) return null;

    const parts = [];
    let maxW = 0;
    let totalH = 0;

    shots.forEach((s, i) => {
      const c = s.canvas;
      const px = cropPx(c, cropNorm);
      if (mode === "dialogue" && i === 0) {
        parts.push({ kind: "full", c, w: c.width, h: c.height });
        maxW = Math.max(maxW, c.width);
        totalH += c.height + margin;
      } else {
        parts.push({ kind: "crop", c, ...px });
        maxW = Math.max(maxW, px.w);
        totalH += px.h + margin;
      }
    });
    totalH -= margin;

    const out = document.createElement("canvas");
    out.width = maxW;
    out.height = Math.max(1, totalH);
    const ctx = out.getContext("2d");
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, out.width, out.height);

    let y = 0;
    parts.forEach((p, i) => {
      if (p.kind === "full") {
        const x = (out.width - p.w) / 2;
        ctx.drawImage(p.c, 0, 0, p.w, p.h, x, y, p.w, p.h);
        y += p.h + margin;
      } else {
        const x = (out.width - p.w) / 2;
        ctx.drawImage(p.c, p.x, p.y, p.w, p.h, x, y, p.w, p.h);
        y += p.h + margin;
      }
    });

    return out;
  }

  function drawStitchPreview() {
    const c = stitchToCanvas();
    if (!c) return;
    /** 连续画面纵向很长，预览缩小以免挤占底部下载按钮区域 */
    const maxPreview = stitchMode.value === "frames" ? 200 : 260;
    const scale = Math.min(1, maxPreview / c.width, maxPreview / c.height);
    stitchPreviewCanvas.width = Math.max(1, Math.round(c.width * scale));
    stitchPreviewCanvas.height = Math.max(1, Math.round(c.height * scale));
    const ctx = stitchPreviewCanvas.getContext("2d");
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, stitchPreviewCanvas.width, stitchPreviewCanvas.height);
    ctx.drawImage(c, 0, 0, stitchPreviewCanvas.width, stitchPreviewCanvas.height);
  }

  function downloadCanvas(cnv, name) {
    cnv.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }, "image/png");
  }

  function updateModeHint() {
    if (stitchMode.value === "dialogue") {
      stitchModeHint.textContent = "第 1 张为完整画面，其余张使用下方裁剪区域（字幕条）。";
      shotTip.textContent = "连续台词：裁剪主要影响第 2 张及以后的字幕条；第 1 张始终完整。";
    } else {
      stitchModeHint.textContent = "每一张都使用相同裁剪区域，纵向拼接。";
      shotTip.textContent = "连续画面：调整第 1 张的裁剪会自动应用到全部截图。";
    }
  }

  btnClose.addEventListener("click", close);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) close();
  });

  stitchMode.addEventListener("change", () => {
    updateModeHint();
    drawStitchPreview();
  });

  stitchMargin.addEventListener("input", () => {
    stitchMarginVal.textContent = `${stitchMargin.value}px`;
    drawStitchPreview();
  });

  stitchBgSwatches.addEventListener("click", (e) => {
    const sw = e.target.closest(".shot-swatch");
    if (!sw || !sw.dataset.color) return;
    bgColor = sw.dataset.color;
    [...stitchBgSwatches.querySelectorAll(".shot-swatch")].forEach((el) =>
      el.classList.toggle("is-active", el === sw)
    );
    drawStitchPreview();
  });

  btnResetCrop.addEventListener("click", () => {
    if (shots[selectedIdx]) {
      setCropNorm(defaultCropForCanvas(shots[selectedIdx].canvas));
      syncCropRectLayout();
      drawStitchPreview();
    }
  });

  btnPreviewStitch.addEventListener("click", () => {
    drawStitchPreview();
  });

  btnDownloadStitch.addEventListener("click", () => {
    const c = stitchToCanvas();
    if (!c) return;
    downloadCanvas(c, `vibo-stitch-${Date.now()}.png`);
  });

  btnDownloadAll.addEventListener("click", () => {
    shots.forEach((s, i) => {
      window.setTimeout(() => downloadCanvas(s.canvas, `vibo-shot-${i + 1}.png`), i * 300);
    });
  });

  function onPointerDown(e) {
    if (!cropRect.contains(e.target)) return;
    const handle = e.target.closest(".shot-crop-handle");
    const start = clientToNorm(e.clientX, e.clientY);
    const startNorm = { ...cropNorm };
    const kind = handle && handle.dataset.h ? handle.dataset.h : "move";
    dragging = { kind, start, startNorm };
    e.preventDefault();
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp, { once: true });
  }

  function onPointerMove(e) {
    if (!dragging) return;
    const cur = clientToNorm(e.clientX, e.clientY);
    const dx = cur.nx - dragging.start.nx;
    const dy = cur.ny - dragging.start.ny;
    const sn = dragging.startNorm;
    let x = sn.x;
    let y = sn.y;
    let w = sn.w;
    let h = sn.h;
    if (dragging.kind === "move") {
      x = clamp(sn.x + dx, 0, 1 - sn.w);
      y = clamp(sn.y + dy, 0, 1 - sn.h);
    } else if (dragging.kind === "se") {
      w = clamp(sn.w + dx, 0.08, 1 - sn.x);
      h = clamp(sn.h + dy, 0.08, 1 - sn.y);
    } else if (dragging.kind === "nw") {
      const nx = clamp(sn.x + dx, 0, sn.x + sn.w - 0.08);
      const ny = clamp(sn.y + dy, 0, sn.y + sn.h - 0.08);
      w = sn.w + (sn.x - nx);
      h = sn.h + (sn.y - ny);
      x = nx;
      y = ny;
    } else if (dragging.kind === "ne") {
      const ny = clamp(sn.y + dy, 0, sn.y + sn.h - 0.08);
      w = clamp(sn.w + dx, 0.08, 1 - sn.x);
      h = sn.h + (sn.y - ny);
      y = ny;
    } else if (dragging.kind === "sw") {
      const nx = clamp(sn.x + dx, 0, sn.x + sn.w - 0.08);
      w = sn.w + (sn.x - nx);
      h = clamp(sn.h + dy, 0.08, 1 - sn.y);
      x = nx;
    }
    setCropNorm({ x, y, w, h });
    syncCropRectLayout();
    drawStitchPreview();
  }

  function onPointerUp() {
    dragging = null;
    window.removeEventListener("pointermove", onPointerMove);
  }

  cropRect.addEventListener("pointerdown", onPointerDown);

  previewImg.addEventListener("load", () => {
    syncCropRectLayout();
    drawStitchPreview();
  });

  window.addEventListener("resize", () => syncCropRectLayout());

  window.ViboShotEditor = { open, close };
})();
