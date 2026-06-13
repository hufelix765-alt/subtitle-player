/**
 * 视频封面：同一视频只截一次，存入 IndexedDB（与 Vibo Player 共用库）。
 */
(function () {
  const IDB_NAME = "felix-vibo-media-v1";
  const IDB_VER = 1;
  const POSTER_KEY = "videoPoster";

  function openIdb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(IDB_NAME, IDB_VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbGet(key) {
    const db = await openIdb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("kv", "readonly");
      const rq = tx.objectStore("kv").get(key);
      rq.onsuccess = () => resolve(rq.result);
      rq.onerror = () => reject(rq.error);
    });
  }

  async function idbSet(key, val) {
    const db = await openIdb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("kv", "readwrite");
      const store = tx.objectStore("kv");
      if (val == null) store.delete(key);
      else store.put(val, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  function videoFingerprint(rec) {
    if (!rec?.blob) return "";
    const name = rec.name || "video";
    const size = rec.size ?? rec.blob.size ?? 0;
    const mod = rec.lastModified ?? 0;
    const type = rec.mime || rec.blob.type || "";
    return `${name}|${size}|${mod}|${type}`;
  }

  function waitEvent(el, name) {
    return new Promise((resolve) => {
      const on = () => {
        el.removeEventListener(name, on);
        resolve();
      };
      el.addEventListener(name, on);
    });
  }

  function raf2() {
    return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  }

  function scoreCanvas(canvas) {
    const ctx = canvas.getContext("2d");
    if (!ctx) return 0;
    const sw = Math.min(canvas.width, 200);
    const sh = Math.min(canvas.height, 112);
    const data = ctx.getImageData(0, 0, sw, sh).data;
    let sum = 0;
    let sumSq = 0;
    let n = 0;
    for (let i = 0; i < data.length; i += 20) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      sum += lum;
      sumSq += lum * lum;
      n++;
    }
    if (!n) return 0;
    const mean = sum / n;
    const variance = Math.max(0, sumSq / n - mean * mean);
    const brightnessScore = 1 - Math.min(1, Math.abs(mean - 118) / 118);
    const contrastScore = Math.min(1, variance / 600);
    return brightnessScore * 0.55 + contrastScore * 0.45;
  }

  function captureFrame(video) {
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!w || !h) return null;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    c.getContext("2d").drawImage(video, 0, 0, w, h);
    return c;
  }

  function canvasToDataUrl(canvas, maxW = 1280) {
    let w = canvas.width;
    let h = canvas.height;
    let src = canvas;
    if (w > maxW) {
      h = Math.round((h * maxW) / w);
      w = maxW;
      const tmp = document.createElement("canvas");
      tmp.width = w;
      tmp.height = h;
      tmp.getContext("2d").drawImage(canvas, 0, 0, w, h);
      src = tmp;
    }
    return src.toDataURL("image/jpeg", 0.84);
  }

  async function seekVideo(video, t) {
    video.currentTime = Math.max(0, t);
    await waitEvent(video, "seeked");
    await raf2();
  }

  /** 在多个时间点采样，选较亮、有细节的一帧作为「美景」封面 */
  async function captureScenicPosterFromVideo(video) {
    const dur = Number.isFinite(video.duration) ? video.duration : 0;
    if (!dur || dur < 1 || !video.videoWidth) return null;

    const savedTime = video.currentTime;
    const wasPaused = video.paused;
    video.pause();

    const ratios = [0.1, 0.16, 0.24, 0.32, 0.4, 0.5];
    const candidates = ratios
      .map((r) => dur * r)
      .filter((t) => t >= 2 && t < dur - 1.5);

    if (!candidates.length) candidates.push(Math.min(5, dur * 0.15));

    let bestCanvas = null;
    let bestScore = -1;

    try {
      for (const t of candidates) {
        await seekVideo(video, t);
        const frame = captureFrame(video);
        if (!frame) continue;
        const score = scoreCanvas(frame);
        if (score > bestScore) {
          bestScore = score;
          bestCanvas = frame;
        }
      }
    } finally {
      try {
        await seekVideo(video, savedTime);
      } catch (_) {
        /* ignore */
      }
      if (!wasPaused) video.play().catch(() => {});
    }

    return bestCanvas ? canvasToDataUrl(bestCanvas) : null;
  }

  async function getCachedPoster(fingerprint) {
    if (!fingerprint) return null;
    const cached = await idbGet(POSTER_KEY);
    if (cached?.fingerprint === fingerprint && cached?.dataUrl) return cached.dataUrl;
    return null;
  }

  async function savePoster(fingerprint, dataUrl) {
    if (!fingerprint || !dataUrl) return;
    await idbSet(POSTER_KEY, {
      fingerprint,
      dataUrl,
      capturedAt: Date.now(),
    });
  }

  async function captureScenicPosterFromBlob(blob, mime) {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    const url = URL.createObjectURL(blob);
    video.src = url;
    try {
      if (video.readyState < 1) await waitEvent(video, "loadedmetadata");
      return await captureScenicPosterFromVideo(video);
    } finally {
      URL.revokeObjectURL(url);
      video.removeAttribute("src");
      video.load();
    }
  }

  /**
   * @param {HTMLVideoElement} video
   * @param {{ blob: Blob, name?: string, mime?: string, size?: number, lastModified?: number }} videoRec
   * @param {{ isStale?: () => boolean }} [opts]
   */
  async function ensurePosterFromVideo(video, videoRec, opts) {
    if (!videoRec?.blob || !video.videoWidth) return null;
    const fp = videoFingerprint(videoRec);
    const hit = await getCachedPoster(fp);
    if (hit) return hit;
    if (opts?.isStale?.()) return null;

    const dataUrl = await captureScenicPosterFromVideo(video);
    if (!dataUrl || opts?.isStale?.()) return dataUrl;
    await savePoster(fp, dataUrl);
    return dataUrl;
  }

  async function ensurePosterFromBlob(videoRec) {
    if (!videoRec?.blob) return null;
    const fp = videoFingerprint(videoRec);
    const hit = await getCachedPoster(fp);
    if (hit) return hit;
    const dataUrl = await captureScenicPosterFromBlob(videoRec.blob, videoRec.mime);
    if (dataUrl) await savePoster(fp, dataUrl);
    return dataUrl;
  }

  async function applyHeroPoster(heroEl, imgEl) {
    if (!heroEl) return;
    heroEl.classList.add("is-loading");
    try {
      const vRec = await idbGet("video");
      const fp = videoFingerprint(vRec);
      let dataUrl = await getCachedPoster(fp);

      if (!dataUrl && vRec?.blob) {
        dataUrl = await ensurePosterFromBlob(vRec);
      }

      if (dataUrl && imgEl) {
        imgEl.src = dataUrl;
        imgEl.hidden = false;
        heroEl.classList.add("has-poster");
        heroEl.classList.remove("hoc-hero--zootopia");
        heroEl.setAttribute("aria-label", vRec?.name ? `视频预览：${vRec.name}` : "视频预览");
      }
    } catch (e) {
      console.warn("封面加载失败", e);
    } finally {
      heroEl.classList.remove("is-loading");
    }
  }

  window.ViboPoster = {
    IDB_NAME,
    POSTER_KEY,
    videoFingerprint,
    idbGet,
    getCachedPoster,
    savePoster,
    ensurePosterFromVideo,
    ensurePosterFromBlob,
    applyHeroPoster,
  };
})();
