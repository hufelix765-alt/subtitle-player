(function () {
  const STORAGE_KEY =
    window.FELIX_SEARCH_CORPUS_STORAGE_KEY || "felix_zootopia_search_corpus_v1";

  function loadCorpus() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const data = raw ? JSON.parse(raw) : null;
      if (Array.isArray(data) && data.length > 0) return data;
    } catch (_) {}
    return Array.isArray(window.ZOOTOPIA_CORPUS_DEFAULT) ? window.ZOOTOPIA_CORPUS_DEFAULT : [];
  }

  const corpus = loadCorpus();

  const params = new URLSearchParams(window.location.search);
  const qInput = document.getElementById("qInput");
  const caseBox = document.getElementById("caseSensitive");
  const hitsEl = document.getElementById("hits");
  const statusLine = document.getElementById("statusLine");
  const contextPanel = document.getElementById("contextPanel");
  const clearQ = document.getElementById("clearQ");
  const form = document.getElementById("searchForm");

  const initialQ = params.get("q") || "";
  const initialCs = params.get("cs") === "1" || params.get("cs") === "on";
  qInput.value = initialQ;
  caseBox.checked = initialCs;

  function queryToRegex(raw, caseSensitive) {
    const q = raw.trim();
    if (!q) return null;
    const parts = q.split("*");
    const escaped = parts.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const body = escaped.join(".*");
    try {
      return new RegExp(body, caseSensitive ? "" : "i");
    } catch {
      return null;
    }
  }

  function highlightHTML(text, re) {
    if (!re) return escapeHtml(text);
    const out = [];
    let last = 0;
    let m;
    const flagStr = re.flags.includes("g") ? re.flags : re.flags + "g";
    const flags = new RegExp(re.source, flagStr);
    while ((m = flags.exec(text)) !== null) {
      out.push(escapeHtml(text.slice(last, m.index)));
      out.push("<mark>" + escapeHtml(m[0]) + "</mark>");
      last = m.index + m[0].length;
      if (m[0].length === 0) flags.lastIndex++;
    }
    out.push(escapeHtml(text.slice(last)));
    return out.join("");
  }

  function escapeHtml(s) {
    return s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function search(raw, caseSensitive) {
    const re = queryToRegex(raw, caseSensitive);
    if (!re) return [];
    return corpus
      .map((row, i) => ({ row, i }))
      .filter(({ row }) => re.test(row.text))
      .map(({ row, i }) => ({ row, i, re }));
  }

  function renderContext(row, re) {
    const lines = row.context && row.context.length ? row.context : [row.text];
    const focus = typeof row.focusIndex === "number" ? row.focusIndex : 0;
    const html = lines
      .map((line, idx) => {
        const cls = idx === focus ? "line is-focus" : "line";
        return `<div class="${cls}">${highlightHTML(line, re)}</div>`;
      })
      .join("");
    contextPanel.className = "hoc-ctx";
    contextPanel.innerHTML = html;
  }

  function renderHits(raw, caseSensitive) {
    hitsEl.innerHTML = "";
    const trimmed = raw.trim();
    if (!trimmed) {
      statusLine.textContent =
        corpus.length === 0
          ? "尚未导入字幕：请先在「Vibo Player」页上传 .srt。"
          : "请输入关键词后再搜索。";
      contextPanel.className = "hoc-placeholder";
      contextPanel.textContent =
        corpus.length === 0
          ? "请打开「美剧精听播放器 Vibo Player」，选择字幕文件上传；返回本页即可检索该字幕全文。"
          : "在上方输入关键词，左侧会列出所有匹配句子，点击即可在这里查看所在片段的上下文。";
      return;
    }

    if (corpus.length === 0) {
      statusLine.textContent = "检索库为空：请先在「Vibo Player」页上传字幕。";
      const p = document.createElement("p");
      p.className = "hoc-placeholder";
      p.textContent = "当前浏览器中还没有从 Vibo Player 同步的字幕数据。";
      hitsEl.appendChild(p);
      contextPanel.className = "hoc-placeholder";
      contextPanel.textContent = "上传字幕后请刷新本页或重新搜索。";
      return;
    }

    const re = queryToRegex(trimmed, caseSensitive);
    if (!re) {
      statusLine.textContent = "关键词格式无效。";
      return;
    }

    const found = search(trimmed, caseSensitive);
    statusLine.textContent = `找到 ${found.length} 条匹配结果。`;

    if (found.length === 0) {
      const p = document.createElement("p");
      p.className = "hoc-placeholder";
      p.textContent = "没有匹配条目。可尝试更换关键词或使用通配符。";
      hitsEl.appendChild(p);
      contextPanel.className = "hoc-placeholder";
      contextPanel.textContent = "无匹配结果时不展示上下文。";
      return;
    }

    found.forEach(({ row, re: r }, idx) => {
      const div = document.createElement("div");
      div.className = "hoc-hit";
      div.innerHTML = `
        <div class="hoc-hit-meta">
          <span>${escapeHtml(row.path)}</span>
          <span>${escapeHtml(row.time)}</span>
        </div>
        <div>${highlightHTML(row.text, r)}</div>
      `;
      div.addEventListener("click", () => {
        document.querySelectorAll(".hoc-hit.is-active").forEach((el) => el.classList.remove("is-active"));
        div.classList.add("is-active");
        renderContext(row, r);
      });
      hitsEl.appendChild(div);
      if (idx === 0) {
        div.classList.add("is-active");
        renderContext(row, r);
      }
    });
  }

  caseBox.addEventListener("change", () => {
    const q = qInput.value;
    const u = new URL(window.location.href);
    u.searchParams.set("q", q);
    if (caseBox.checked) u.searchParams.set("cs", "1");
    else u.searchParams.delete("cs");
    window.history.replaceState({}, "", u);
    renderHits(q, caseBox.checked);
  });

  clearQ.addEventListener("click", () => {
    qInput.value = "";
    qInput.focus();
  });

  renderHits(qInput.value, caseBox.checked);
})();
