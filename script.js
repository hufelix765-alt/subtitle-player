let subtitles = [];

const video = document.getElementById("video");
const subtitleBox = document.getElementById("currentSubtitle");
const subtitleList = document.getElementById("subtitleList");

// ================= 翻译对照表 =================
const translations = {
  "We could jump in the car if...": "我们可以跳上车...",
  "We'll wait.": "我们会等的。",
  "- Did you get the congressman anything for his birthday? - No.": "你给国会议员买了生日礼物吗？没有。",
  "I got him cufflinks. Silver, with his --": "我给他买了袖扣。银色的，带着他的--",
  "We don't talk about birthdays. We don't do gifts.": "我们不谈论生日。我们不送礼物。",
  "Why not?": "为什么不？",
  "You should return the cufflinks.": "你应该退回这些袖扣。",
  "Doug?": "道格？",
  "Tried calling you.": "试过给你打电话。",
  "- I left my phone in the... - We need to talk.": "我把手机落在了...我们需要谈谈。",
  "What's going on?": "发生了什么事？",
  "Christina. I just spoke to her.": "克里斯蒂娜。我刚和她说过话。",
  "Did Zoe...?": "佐伊呢？",
  "Yeah. But that's not all.": "是的。但这还不是全部。",
  "They tracked down Rachel, too.": "他们也追踪到了瑞秋。",
  "Francis?": "弗朗西斯？",
  "Tell me about Rachel. Where is she?": "告诉我关于瑞秋的事。她在哪里？",
  "I have her under control.": "我已经控制了她。",
  "That's not what I asked.": "这不是我问的。",
  "I drove her home. We don't have to worry about her.": "我开车送她回家了。我们不用担心她。",
  "You said the same about Ms. Skorsky.": "你对斯科斯基女士说过同样的话。",
  "Anyone else involved?": "还有其他人参与吗？",
  "Just Janine and Zoe.": "只有珍妮和佐伊。",
  "They asked about Russo's arrest": "他们问到了鲁索的逮捕",
  "and they know he went to see Kapeniak.": "他们知道他去见了卡佩尼亚克。"
};

// ================= SRT强健解析 =================
function parseSRT(data) {
  const lines = data.replace(/\r/g, "").split("\n");
  const result = [];

  let i = 0;

  while (i < lines.length) {

    if (!lines[i].trim()) {
      i++;
      continue;
    }

    i++; // index
    if (i >= lines.length) break;

    const timeLine = lines[i].trim();
    i++;

    const m = timeLine.match(
      /(\d+):(\d+):(\d+),(\d+)\s*-->\s*(\d+):(\d+):(\d+),(\d+)/
    );

    if (!m) continue;

    const start =
      +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000;

    const end =
      +m[5] * 3600 + +m[6] * 60 + +m[7] + +m[8] / 1000;

    let text = "";
    while (i < lines.length && lines[i].trim() !== "") {
      text += lines[i] + " ";
      i++;
    }

    result.push({
      start,
      end,
      text: text.trim()
    });
  }

  return result;
}

// ================= 加载字幕 =================
fetch("subtitles.srt")
  .then(r => r.text())
  .then(data => {
    subtitles = parseSRT(data);
    renderList();
  });

// ================= 时间格式化函数 =================
function formatTime(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const ms = Math.floor((seconds % 1) * 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

// ================= 渲染右侧字幕 =================
function renderList() {
  subtitleList.innerHTML = "";

  subtitles.forEach((s, i) => {
    const div = document.createElement("div");
    div.className = "item";
    const timeStr = `${formatTime(s.start)} --> ${formatTime(s.end)}`;
    const translation = translations[s.text] || "[暂无翻译]";;
    div.innerHTML = `<div class="time-code">${timeStr}</div><div class="subtitle-text">${s.text}</div><div class="translation">${translation}</div>`;

    div.onclick = () => {
      video.currentTime = s.start;
      video.play();
    };

    subtitleList.appendChild(div);
  });
}

// ================= 播放同步字幕（优化版） =================
let lastIndex = -1;

video.addEventListener("timeupdate", () => {
  const t = video.currentTime;

  let currentIndex = -1;

  for (let i = 0; i < subtitles.length; i++) {
    if (t >= subtitles[i].start && t <= subtitles[i].end) {
      currentIndex = i;
      break;
    }
  }

  if (currentIndex === lastIndex) return;
  lastIndex = currentIndex;

  if (currentIndex >= 0) {
    const translation = translations[subtitles[currentIndex].text] || "[暂无翻译]";
    subtitleBox.innerHTML = `<div>${subtitles[currentIndex].text}</div><div style="color: #aaa; font-size: 14px; margin-top: 5px;">${translation}</div>`;
  } else {
    subtitleBox.innerHTML = "";
  }

  document.querySelectorAll(".item").forEach((el, i) => {
    el.classList.toggle("active", i === currentIndex);
  });

  if (currentIndex >= 0) {
    document.querySelectorAll(".item")[currentIndex]?.scrollIntoView({
      behavior: "smooth",
      block: "center"
    });
  }
});

// ================= 快捷键 ==================
document.addEventListener("keydown", (e) => {
  if (e.code === "Space") {
    e.preventDefault();
    video.paused ? video.play() : video.pause();
  }

  if (e.key === "ArrowRight") video.currentTime += 5;
  if (e.key === "ArrowLeft") video.currentTime -= 5;
});

