(function () {
  const FELIX_SEARCH_CORPUS_STORAGE_KEY =
    typeof window !== "undefined" && window.FELIX_SEARCH_CORPUS_STORAGE_KEY
      ? window.FELIX_SEARCH_CORPUS_STORAGE_KEY
      : "felix_zootopia_search_corpus_v1";

  const video = document.getElementById("player");
  const videoWrap = document.getElementById("videoWrap");
  const videoInput = document.getElementById("videoInput");
  const subtitleInput = document.getElementById("subtitleInput");
  const videoName = document.getElementById("videoName");
  const subtitleName = document.getElementById("subtitleName");
  const cueList = document.getElementById("cueList");
  const cueCount = document.getElementById("cueCount");
  const cueFilter = document.getElementById("cueFilter");
  const selectAll = document.getElementById("selectAll");
  const selectedCount = document.getElementById("selectedCount");
  const playOverlay = document.getElementById("playOverlay");
  const btnRepeat = document.getElementById("btnRepeat");
  const btnShot = document.getElementById("btnShot");
  const shotCapbar = document.getElementById("shotCapbar");
  const shotCountLabel = document.getElementById("shotCountLabel");
  const btnShotClear = document.getElementById("btnShotClear");
  const btnShotStitch = document.getElementById("btnShotStitch");

  /** @type {{ start: number; end: number; text: string; index: number }[]} */
  let cues = [];
  /** @type {{ canvas: HTMLCanvasElement; text: string; index: number }[]} */
  let capturedShots = [];
  let activeIndex = -1;
  let lastSelectedIndex = -1;
  let videoObjectUrl = null;
  /** 用户在右侧勾选的 cue 索引（列表重绘后仍保留，仅「字幕截图」使用） */
  const checkedCueIds = new Set();
  let shotBusy = false;
  let posterCaptureGen = 0;
  const SHOT_BTN_LABEL = "🖼 字幕截图";

  const VOLUME_STORAGE_KEY = "felix-vibo-volume-v1";
  const IDB_NAME = "felix-vibo-media-v1";
  const IDB_VER = 1;
  let scrubbingSeekBar = false;

  const volumeSlider = document.getElementById("volumeSlider");
  const btnVolDown = document.getElementById("btnVolDown");
  const btnVolUp = document.getElementById("btnVolUp");
  const btnMute = document.getElementById("btnMute");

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

  async function idbGet(key) {
    const db = await openIdb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("kv", "readonly");
      const rq = tx.objectStore("kv").get(key);
      rq.onsuccess = () => resolve(rq.result);
      rq.onerror = () => reject(rq.error);
    });
  }

  function persistVolume() {
    try {
      localStorage.setItem(VOLUME_STORAGE_KEY, String(video.volume));
    } catch (_) {
      /* ignore */
    }
  }

  function applyVolumeFromStorage() {
    if (!volumeSlider) return;
    let v = 1;
    try {
      const raw = localStorage.getItem(VOLUME_STORAGE_KEY);
      if (raw != null) {
        const n = parseFloat(raw);
        if (Number.isFinite(n)) v = Math.min(1, Math.max(0, n));
      }
    } catch (_) {
      /* ignore */
    }
    video.volume = v;
    volumeSlider.value = String(Math.round(v * 100));
  }

  const CUE_TIME_EPS = 2e-3;

  function findCueIndexForTime(t) {
    if (!cues.length || !Number.isFinite(t)) return -1;
    let best = 0;
    for (let i = 0; i < cues.length; i++) {
      const c = cues[i];
      if (c.start <= t) best = i;
      if (t >= c.start && t <= c.end + CUE_TIME_EPS) return i;
    }
    return best;
  }

  /** 将当前字幕条滚到列表可视区域正中 */
  function scrollCueToCenter(el, smooth = true) {
    if (!el || !cueList) return;
    const cr = cueList.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    const delta = er.top + er.height / 2 - (cr.top + cr.height / 2);
    const max = cueList.scrollHeight - cueList.clientHeight;
    cueList.scrollTo({
      top: Math.max(0, Math.min(max, cueList.scrollTop + delta)),
      behavior: smooth ? "smooth" : "auto",
    });
  }

  function pulseActiveCue(el) {
    if (!el) return;
    el.classList.remove("is-pulse");
    void el.offsetWidth;
    el.classList.add("is-pulse");
    const onEnd = () => {
      el.classList.remove("is-pulse");
      el.removeEventListener("animationend", onEnd);
    };
    el.addEventListener("animationend", onEnd);
  }

  function focusCueInList(index, { smooth = true, pulse = false } = {}) {
    if (index < 0) return;
    const el = cueList.querySelector(`.vibo-cue[data-index="${index}"]`);
    if (!el) return;
    scrollCueToCenter(el, smooth);
    if (pulse) pulseActiveCue(el);
  }

  function updateActiveCueHighlightOnly() {
    const nodes = cueList.querySelectorAll(".vibo-cue");
    nodes.forEach((node) => {
      const idx = +node.dataset.index;
      if (Number.isNaN(idx)) return;
      if (idx === activeIndex) node.classList.add("is-active");
      else node.classList.remove("is-active");
    });
  }

  /** 随播放进度高亮当前句并居中滚动（不整表重绘） */
  function followPlaybackToCueList() {
    if (shotBusy || !cues.length || !videoWrap.classList.contains("has-media")) return;
    const newIdx = findCueIndexForTime(video.currentTime);
    if (newIdx < 0) return;
    if (newIdx === activeIndex) return;
    activeIndex = newIdx;
    updateActiveCueHighlightOnly();
    focusCueInList(newIdx, { smooth: true, pulse: true });
  }

  function syncCueListToVideoTime(clearFilterIfNeeded) {
    const idx = findCueIndexForTime(video.currentTime);
    if (idx < 0) return;
    if (clearFilterIfNeeded && cueFilter.value.trim()) {
      cueFilter.value = "";
    }
    activeIndex = idx;
    renderCues(cueFilter.value);
    requestAnimationFrame(() => {
      focusCueInList(idx, { smooth: false, pulse: true });
    });
  }

  function getCheckedCueIndices() {
    return [...checkedCueIds]
      .filter((i) => Number.isInteger(i) && i >= 0 && i < cues.length)
      .sort((a, b) => a - b);
  }

  function syncShotButtonState() {
    if (!btnShot) return;
    if (shotBusy) {
      btnShot.disabled = true;
      btnShot.title = "正在截图…";
      return;
    }
    const n = checkedCueIds.size;
    const hasVideo = Boolean(video.src);
    btnShot.disabled = n === 0 || !hasVideo;
    if (n === 0) {
      btnShot.title = "请先在右侧勾选字幕，再点此进行字幕截图";
    } else if (!hasVideo) {
      btnShot.title = "请先选择视频文件";
    } else {
      btnShot.title = `对已选 ${n} 条字幕截图并打开编辑（需视频已加载画面）`;
    }
  }

  const videoTimeline = document.getElementById("videoTimeline");
  const timeCurrent = document.getElementById("timeCurrent");
  const timeDuration = document.getElementById("timeDuration");
  const seekBar = document.getElementById("seekBar");
  let userScrubbing = false;
  /** 避免用视频时间回写进度条时触发 range 的 input（部分环境下会误触发） */
  let updatingSeekBarFromVideo = false;
  /** 上次写入进度条的档位，避免每帧 DOM 写引发整页细抖动 */
  let lastSeekBarWrittenSlot = -1;

  function formatMediaTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "0:00";
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    if (h > 0) {
      return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    }
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  function updateTimelineFromVideo() {
    if (!timeCurrent || !timeDuration || !seekBar) return;
    timeCurrent.textContent = formatMediaTime(video.currentTime);
    if (video.duration && Number.isFinite(video.duration)) {
      timeDuration.textContent = formatMediaTime(video.duration);
      if (!userScrubbing) {
        const p = video.currentTime / video.duration;
        const slot = Math.min(1000, Math.max(0, Math.round(p * 1000)));
        if (slot !== lastSeekBarWrittenSlot) {
          lastSeekBarWrittenSlot = slot;
          updatingSeekBarFromVideo = true;
          try {
            seekBar.value = String(slot);
          } finally {
            updatingSeekBarFromVideo = false;
          }
        }
      }
    } else {
      timeDuration.textContent = "0:00";
      if (!userScrubbing) {
        lastSeekBarWrittenSlot = -1;
        updatingSeekBarFromVideo = true;
        try {
          seekBar.value = "0";
        } finally {
          updatingSeekBarFromVideo = false;
        }
      }
    }
  }

  function syncTimelineVisibility() {
    if (!videoTimeline) return;
    const on = videoWrap.classList.contains("has-media");
    videoTimeline.hidden = !on;
    if (on) {
      updateTimelineFromVideo();
    } else {
      if (timeCurrent) timeCurrent.textContent = "0:00";
      if (timeDuration) timeDuration.textContent = "0:00";
      lastSeekBarWrittenSlot = -1;
      if (seekBar) {
        updatingSeekBarFromVideo = true;
        try {
          seekBar.value = "0";
        } finally {
          updatingSeekBarFromVideo = false;
        }
      }
    }
  }

  function setVideoObjectUrl(file) {
    if (videoObjectUrl) {
      URL.revokeObjectURL(videoObjectUrl);
      videoObjectUrl = null;
    }
    if (file) {
      videoObjectUrl = URL.createObjectURL(file);
      video.src = videoObjectUrl;
      videoWrap.classList.add("has-media");
      playOverlay.hidden = false;
      video.pause();
    } else {
      video.removeAttribute("src");
      video.load();
      videoWrap.classList.remove("has-media");
      playOverlay.hidden = true;
    }
    syncTimelineVisibility();
    syncShotButtonState();
    if (file) scheduleVideoPosterCapture();
    else posterCaptureGen++;
  }

  function scheduleVideoPosterCapture() {
    if (!window.ViboPoster) return;
    const gen = ++posterCaptureGen;
    const run = async () => {
      if (gen !== posterCaptureGen || !video.src || !video.videoWidth) return;
      try {
        const vRec = await idbGet("video");
        if (!vRec?.blob) return;
        await window.ViboPoster.ensurePosterFromVideo(video, vRec, {
          isStale: () => gen !== posterCaptureGen,
        });
      } catch (e) {
        console.warn("视频封面截取失败", e);
      }
    };
    const onReady = () => {
      if (gen !== posterCaptureGen) return;
      void run();
    };
    if (video.readyState >= 2) onReady();
    else video.addEventListener("loadeddata", onReady, { once: true });
  }

  function parseTimePart(t) {
    const m = t.trim().match(/^(\d{2}):(\d{2}):(\d{2})[,.](\d{1,3})$/);
    if (!m) return NaN;
    const h = +m[1];
    const min = +m[2];
    const s = +m[3];
    const ms = +String(m[4]).padEnd(3, "0");
    return ((h * 60 + min) * 60 + s) * 1000 + ms;
  }

  function parseSrt(raw) {
    const blocks = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim().split(/\n\n+/);
    const out = [];
    let idx = 0;
    for (const block of blocks) {
      const lines = block.split("\n").filter(Boolean);
      if (lines.length < 2) continue;
      let i = 0;
      if (/^\d+$/.test(lines[0].trim())) i = 1;
      const timeLine = lines[i];
      const rest = lines.slice(i + 1);
      const tm = timeLine.match(/(.+?)\s*-->\s*(.+)/);
      if (!tm) continue;
      const start = parseTimePart(tm[1]);
      const end = parseTimePart(tm[2]);
      if (Number.isNaN(start) || Number.isNaN(end)) continue;
      const text = rest.join("\n").replace(/<[^>]+>/g, "");
      out.push({ start: start / 1000, end: end / 1000, text, index: idx++ });
    }
    return out;
  }

  function renderCues(filterText) {
    cueList.innerHTML = "";
    if (cues.length === 0) {
      checkedCueIds.clear();
    }
    const q = (filterText || "").trim().toLowerCase();
    const list = q
      ? cues.filter((c) => c.text.toLowerCase().includes(q))
      : cues.slice();

    if (list.length === 0) {
      const empty = document.createElement("div");
      empty.className = "vibo-empty";
      empty.textContent = cues.length === 0 ? "请先上传 .srt 字幕" : "没有匹配的字幕";
      cueList.appendChild(empty);
      updateSelectedLabel();
      syncSelectAllState();
      syncShotButtonState();
      return;
    }

    for (const c of list) {
      const el = document.createElement("div");
      el.className = "vibo-cue";
      el.dataset.index = String(c.index);
      if (c.index === activeIndex) el.classList.add("is-active");

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.dataset.index = String(c.index);
      if (checkedCueIds.has(c.index)) cb.checked = true;
      cb.addEventListener("click", (e) => e.stopPropagation());

      const time = document.createElement("div");
      time.className = "vibo-cue-time";
      time.textContent = formatRange(c.start, c.end);

      const text = document.createElement("div");
      text.className = "vibo-cue-text";
      text.textContent = c.text;

      const body = document.createElement("div");
      body.className = "vibo-cue-body";
      body.appendChild(time);
      body.appendChild(text);

      el.appendChild(cb);
      el.appendChild(body);

      el.addEventListener("click", (e) => {
        if (e.target instanceof HTMLInputElement && e.target.type === "checkbox") return;
        seekToCue(c.index, e.shiftKey);
      });

      cueList.appendChild(el);
    }
    updateSelectedLabel();
    syncSelectAllState();
    syncShotButtonState();
  }

  function formatRange(a, b) {
    const f = (t) => {
      const ms = Math.floor((t % 1) * 1000);
      const s = Math.floor(t) % 60;
      const m = Math.floor(t / 60) % 60;
      const h = Math.floor(t / 3600);
      const pad = (n, l = 2) => String(n).padStart(l, "0");
      return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`;
    };
    return `${f(a)} --> ${f(b)}`;
  }

  /** 将当前解析的字幕同步到 Zootopia 搜索页（localStorage） */
  function persistCorpusForSearch(cueList, fileName) {
    try {
      if (!cueList || cueList.length === 0) {
        localStorage.removeItem(FELIX_SEARCH_CORPUS_STORAGE_KEY);
        return;
      }
      const path = fileName || "subtitles.srt";
      const rows = cueList.map((c, i) => {
        const prev = i > 0 ? cueList[i - 1].text : "（起始）";
        const next = i < cueList.length - 1 ? cueList[i + 1].text : "（结束）";
        return {
          path,
          time: formatRange(c.start, c.end),
          text: c.text,
          context: [prev, c.text, next],
          focusIndex: 1,
        };
      });
      localStorage.setItem(FELIX_SEARCH_CORPUS_STORAGE_KEY, JSON.stringify(rows));
    } catch (e) {
      console.warn("字幕检索库写入失败（可能超出浏览器配额）", e);
    }
  }

  function seekToCue(index, shift) {
    const c = cues[index];
    if (!c) return;
    if (shift && lastSelectedIndex >= 0) {
      const [a, b] =
        index < lastSelectedIndex ? [index, lastSelectedIndex] : [lastSelectedIndex, index];
      for (let i = a; i <= b; i++) {
        checkedCueIds.add(i);
        const box = cueList.querySelector(`input[type="checkbox"][data-index="${i}"]`);
        if (box) box.checked = true;
      }
    }
    lastSelectedIndex = index;
    activeIndex = index;
    if (video.src) {
      userScrubbing = false;
      video.currentTime = c.start;
      video.play().catch(() => {});
      playOverlay.hidden = true;
      requestAnimationFrame(() => updateTimelineFromVideo());
    }
    renderCues(cueFilter.value);
    requestAnimationFrame(() => {
      focusCueInList(index, { smooth: true, pulse: true });
    });
  }

  function updateSelectedLabel() {
    selectedCount.textContent = `已选 ${checkedCueIds.size} 条`;
  }

  function syncSelectAllState() {
    const boxes = [...cueList.querySelectorAll('input[type="checkbox"]')];
    if (boxes.length === 0) {
      selectAll.checked = false;
      selectAll.indeterminate = false;
      return;
    }
    const vis = boxes.map((b) => +b.dataset.index);
    const checkedVis = vis.filter((i) => checkedCueIds.has(i)).length;
    selectAll.checked = checkedVis === vis.length && vis.length > 0;
    selectAll.indeterminate = checkedVis > 0 && checkedVis < vis.length;
  }

  function updateCapbar() {
    if (!shotCapbar) return;
    shotCapbar.hidden = capturedShots.length === 0;
    if (shotCountLabel) shotCountLabel.textContent = `${capturedShots.length} 张截图`;
  }

  function waitSeeked(v, maxMs = 600) {
    return new Promise((resolve) => {
      const t = window.setTimeout(resolve, maxMs);
      v.addEventListener(
        "seeked",
        () => {
          window.clearTimeout(t);
          resolve();
        },
        { once: true }
      );
    });
  }

  async function waitFrameReady(v) {
    if (typeof v.requestVideoFrameCallback === "function") {
      await new Promise((resolve) => v.requestVideoFrameCallback(() => resolve()));
    } else {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
  }

  function raf2() {
    return new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
  }

  function cloneCanvas(src) {
    const c = document.createElement("canvas");
    c.width = src.width;
    c.height = src.height;
    c.getContext("2d").drawImage(src, 0, 0);
    return c;
  }

  function captureVideoFrame() {
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!w || !h) return null;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    c.getContext("2d").drawImage(video, 0, 0, w, h);
    return c;
  }

  async function seekToTime(t) {
    userScrubbing = false;
    video.currentTime = t;
    await waitSeeked(video);
    await raf2();
    updateTimelineFromVideo();
  }

  /** 截图专用：快速定位，不刷新时间轴 UI */
  async function seekToTimeFast(t) {
    userScrubbing = false;
    const target = Math.max(0, t);
    if (Math.abs(video.currentTime - target) < 0.04) {
      await waitFrameReady(video);
      return;
    }
    if (typeof video.fastSeek === "function") {
      try {
        video.fastSeek(target);
      } catch (_) {
        video.currentTime = target;
      }
    } else {
      video.currentTime = target;
    }
    await waitSeeked(video, 400);
    await waitFrameReady(video);
  }

  function cueCaptureTime(idx) {
    const c = cues[idx];
    if (!c) return 0;
    const span = Math.max(0.02, c.end - c.start);
    return c.start + Math.min(span * 0.2, 0.12);
  }

  async function captureAtCueIndex(idx) {
    await seekToTimeFast(cueCaptureTime(idx));
    return captureVideoFrame();
  }

  async function captureSubtitleShotsAsync(sorted) {
    shotBusy = true;
    syncShotButtonState();
    const savedTime = video.currentTime;
    const wasPaused = video.paused;
    video.pause();
    playOverlay.hidden = true;

    try {
      userScrubbing = false;
      if (!video.videoWidth) {
        window.alert("视频尚未就绪，请稍候再试");
        return;
      }

      const next = [];
      const total = sorted.length;

      for (let i = 0; i < sorted.length; i++) {
        const idx = sorted[i];
        if (btnShot) btnShot.textContent = `截图中 ${i + 1}/${total}…`;
        const cnv = await captureAtCueIndex(idx);
        if (!cnv) continue;
        next.push({
          canvas: cloneCanvas(cnv),
          text: cues[idx].text,
          index: idx,
        });
      }

      capturedShots = next;
      updateCapbar();

      if (capturedShots.length) {
        window.ViboShotEditor.open(capturedShots);
      } else {
        window.alert("未能截取到画面，请确认视频可正常播放后重试");
      }
    } catch (e) {
      console.error(e);
      window.alert("截图失败，请重试");
    } finally {
      shotBusy = false;
      if (btnShot) btnShot.textContent = SHOT_BTN_LABEL;
      syncShotButtonState();
      try {
        await seekToTimeFast(savedTime);
      } catch (_) {
        /* ignore */
      }
      updateTimelineFromVideo();
      syncPlayOverlay();
      if (!wasPaused) video.play().catch(() => {});
    }
  }

  if (btnShotClear) {
    btnShotClear.addEventListener("click", () => {
      capturedShots = [];
      updateCapbar();
    });
  }
  if (btnShotStitch) {
    btnShotStitch.addEventListener("click", () => {
      if (!capturedShots.length || !window.ViboShotEditor) return;
      window.ViboShotEditor.open(capturedShots);
    });
  }

  videoInput.addEventListener("change", () => {
    const f = videoInput.files && videoInput.files[0];
    videoName.textContent = f ? f.name : "未选择文件";
    setVideoObjectUrl(f || null);
    void (async () => {
      try {
        if (f) {
          await idbSet("video", {
            blob: f,
            name: f.name,
            mime: f.type || "video/mp4",
            size: f.size,
            lastModified: f.lastModified,
          });
        } else {
          await idbSet("video", null);
        }
      } catch (e) {
        console.warn("视频持久化失败", e);
      }
    })();
  });

  subtitleInput.addEventListener("change", () => {
    const f = subtitleInput.files && subtitleInput.files[0];
    subtitleName.textContent = f ? f.name : "未选择文件";
    if (!f) {
      cues = [];
      checkedCueIds.clear();
      cueCount.textContent = "0 条字幕";
      persistCorpusForSearch([], "");
      void idbSet("subtitle", null).catch(() => {});
      renderCues("");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        cues = parseSrt(String(reader.result || ""));
      } catch {
        cues = [];
      }
      cueCount.textContent = `${cues.length} 条字幕`;
      activeIndex = -1;
      checkedCueIds.clear();
      persistCorpusForSearch(cues, f.name);
      void idbSet("subtitle", {
        name: f.name,
        text: String(reader.result || ""),
      }).catch(() => {});
      renderCues(cueFilter.value);
    };
    reader.readAsText(f, "UTF-8");
  });

  cueFilter.addEventListener("input", () => {
    renderCues(cueFilter.value);
  });

  cueList.addEventListener("change", (e) => {
    const t = e.target;
    if (t instanceof HTMLInputElement && t.type === "checkbox") {
      const idx = +t.dataset.index;
      if (!Number.isNaN(idx)) {
        if (t.checked) checkedCueIds.add(idx);
        else checkedCueIds.delete(idx);
      }
      updateSelectedLabel();
      syncSelectAllState();
      syncShotButtonState();
    }
  });

  selectAll.addEventListener("change", () => {
    const boxes = [...cueList.querySelectorAll('input[type="checkbox"]')];
    boxes.forEach((b) => {
      const idx = +b.dataset.index;
      b.checked = selectAll.checked;
      if (Number.isNaN(idx)) return;
      if (selectAll.checked) checkedCueIds.add(idx);
      else checkedCueIds.delete(idx);
    });
    updateSelectedLabel();
    syncSelectAllState();
    syncShotButtonState();
  });

  function syncPlayOverlay() {
    if (!videoWrap.classList.contains("has-media")) {
      playOverlay.hidden = true;
      return;
    }
    playOverlay.hidden = !video.paused;
  }

  playOverlay.addEventListener("click", (e) => {
    e.stopPropagation();
    video.play().catch(() => {});
  });

  video.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!video.src) return;
    if (video.paused) {
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  });

  video.addEventListener("play", () => {
    playOverlay.hidden = true;
  });

  video.addEventListener("pause", () => {
    syncPlayOverlay();
  });

  video.addEventListener("ended", () => {
    playOverlay.hidden = false;
    userScrubbing = false;
    updateTimelineFromVideo();
  });

  video.addEventListener("loadedmetadata", () => {
    syncPlayOverlay();
    syncShotButtonState();
    updateTimelineFromVideo();
    followPlaybackToCueList();
  });

  let lastPlayFollowMs = 0;
  const PLAY_FOLLOW_INTERVAL_MS = 90;

  video.addEventListener("timeupdate", () => {
    updateTimelineFromVideo();
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (now - lastPlayFollowMs < PLAY_FOLLOW_INTERVAL_MS) return;
    lastPlayFollowMs = now;
    followPlaybackToCueList();
  });

  video.addEventListener("seeked", () => {
    updateTimelineFromVideo();
    followPlaybackToCueList();
  });

  if (seekBar) {
    function finishSeekBarScrub() {
      userScrubbing = false;
      updateTimelineFromVideo();
      if (scrubbingSeekBar) {
        scrubbingSeekBar = false;
        if (cues.length && videoWrap.classList.contains("has-media")) {
          window.requestAnimationFrame(() => {
            syncCueListToVideoTime(true);
          });
        }
      }
    }

    seekBar.addEventListener("pointerdown", (e) => {
      scrubbingSeekBar = true;
      userScrubbing = true;
      try {
        seekBar.setPointerCapture(e.pointerId);
      } catch (_) {}
    });
    seekBar.addEventListener("pointerup", finishSeekBarScrub);
    seekBar.addEventListener("lostpointercapture", finishSeekBarScrub);
    seekBar.addEventListener("pointercancel", finishSeekBarScrub);
    seekBar.addEventListener("input", () => {
      if (updatingSeekBarFromVideo) return;
      if (!video.duration || !Number.isFinite(video.duration)) return;
      const t = (Number(seekBar.value) / 1000) * video.duration;
      video.currentTime = t;
      if (timeCurrent) timeCurrent.textContent = formatMediaTime(t);
    });
  }

  applyVolumeFromStorage();

  if (volumeSlider) {
    volumeSlider.addEventListener("input", () => {
      const v = Number(volumeSlider.value) / 100;
      video.volume = Math.min(1, Math.max(0, v));
      video.muted = false;
      persistVolume();
    });
  }
  if (btnVolDown) {
    btnVolDown.addEventListener("click", () => {
      video.muted = false;
      video.volume = Math.max(0, Math.round((video.volume - 0.08) * 100) / 100);
      if (volumeSlider) volumeSlider.value = String(Math.round(video.volume * 100));
      persistVolume();
    });
  }
  if (btnVolUp) {
    btnVolUp.addEventListener("click", () => {
      video.muted = false;
      video.volume = Math.min(1, Math.round((video.volume + 0.08) * 100) / 100);
      if (volumeSlider) volumeSlider.value = String(Math.round(video.volume * 100));
      persistVolume();
    });
  }
  if (btnMute) {
    btnMute.addEventListener("click", () => {
      video.muted = !video.muted;
      btnMute.textContent = video.muted ? "🔈" : "🔇";
      btnMute.setAttribute("title", video.muted ? "取消静音" : "静音");
    });
  }
  video.addEventListener("volumechange", () => {
    if (video.muted && volumeSlider) {
      volumeSlider.value = "0";
    } else if (volumeSlider) {
      volumeSlider.value = String(Math.round(video.volume * 100));
    }
    persistVolume();
  });

  btnRepeat.addEventListener("click", () => {
    const checked = getCheckedCueIndices();
    if (checked.length === 0) {
      window.alert("请先勾选要复读的字幕");
      return;
    }
    const first = cues[Math.min(...checked)];
    const last = cues[Math.max(...checked)];
    if (first && last && video.src) {
      const loop = () => {
        if (video.currentTime >= last.end) {
          video.currentTime = first.start;
        }
      };
      video.currentTime = first.start;
      video.play().catch(() => {});
      video.addEventListener("timeupdate", loop);
      setTimeout(() => video.addEventListener("pause", () => video.removeEventListener("timeupdate", loop), { once: true }), 0);
    } else if (!video.src) {
      window.alert("请先选择视频文件");
    }
  });

  btnShot.addEventListener("click", () => {
    if (btnShot.disabled) return;
    const indices = getCheckedCueIndices();
    if (indices.length === 0) {
      window.alert("请先在右侧勾选至少一条字幕，再点击「字幕截图」。");
      return;
    }
    if (!video.src) {
      window.alert("请先选择视频文件");
      return;
    }
    if (!video.videoWidth) {
      window.alert("视频尚未就绪，请播放或稍候再试");
      return;
    }
    if (!window.ViboShotEditor) {
      window.alert("截图编辑器脚本未加载");
      return;
    }
    const sorted = [...indices].sort((a, b) => a - b);
    void captureSubtitleShotsAsync(sorted);
  });

  renderCues("");
  syncShotButtonState();
  syncTimelineVisibility();

  void (async function restorePersistedMedia() {
    try {
      const vRec = await idbGet("video");
      if (vRec && vRec.blob) {
        const file = new File([vRec.blob], vRec.name || "video.mp4", {
          type: vRec.mime || "video/mp4",
        });
        videoName.textContent = vRec.name || "已保存视频";
        setVideoObjectUrl(file);
      }
      const sRec = await idbGet("subtitle");
      if (sRec && sRec.text) {
        subtitleName.textContent = sRec.name || "已保存字幕";
        cues = parseSrt(String(sRec.text));
        cueCount.textContent = `${cues.length} 条字幕`;
        activeIndex = -1;
        checkedCueIds.clear();
        persistCorpusForSearch(cues, sRec.name || "");
      }
    } catch (e) {
      console.warn("恢复本地视频/字幕失败", e);
    }
    renderCues(cueFilter.value);
    syncShotButtonState();
    syncTimelineVisibility();
  })();
})();
