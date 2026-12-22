const { pages, segments, downloads, slideRevision } = JSON.parse(document.querySelector("#lesson-data").textContent);
const video = document.querySelector("video");
const search = document.querySelector("#search");
const status = document.querySelector("#transcript-status");
const list = document.querySelector("#segments");
const locateCaption = document.querySelector("#locate-caption");
const transcriptRows = new Map();
const timeline = segments.slice().sort((left, right) => left.start - right.start);
let highlighted = null;
const originals = new Map(segments.map(row => [row, row.text]));
const cues = new Map();
const objectUrls = new Map();
const editedRows = new Set();
let closeEditor = null;
let needsDownload = false;
let slidePlanDirty = false;

function cueText(text) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
}

function enableTextDownload(id, content, type = "text/plain;charset=utf-8") {
  const link = document.querySelector(id);
  if (objectUrls.has(id)) URL.revokeObjectURL(objectUrls.get(id));
  const url = URL.createObjectURL(new Blob([content], { type }));
  objectUrls.set(id, url);
  link.href = url;
  link.hidden = false;
}

function seekButton(time) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = new Date(Math.floor(time) * 1000).toISOString().slice(11, 19);
  button.setAttribute("aria-label", `回看 ${button.textContent}`);
  button.addEventListener("click", () => {
    video.currentTime = time;
    video.play().catch(() => {});
  });
  return button;
}

const slideCorrection = document.querySelector("#slide-correction");
const slideStatus = document.querySelector("#slide-correction-status");
const slideDownload = document.querySelector("#slide-plan");
const excludedPages = new Set();
const replacementTimes = new Map();
const additions = new Set();
const pendingSlides = document.querySelector("#pending-slides");

function pausedFrameTime() {
  if (video.readyState < 2 || video.seeking || !video.paused) {
    slideStatus.textContent = "请等画面加载完成并暂停录像，再选择截图。";
    return null;
  }
  if (video.ended) {
    slideStatus.textContent = "请把进度条往回拖一点，选一帧仍在录像内的画面。";
    return null;
  }
  return Math.floor(video.currentTime * 1000) / 1000;
}

function refreshSlidePlan() {
  const kept = pages.flatMap((_, index) => {
    if (excludedPages.has(index)) return [];
    const item = { number: index + 1 };
    if (replacementTimes.has(index)) item.snapshot = replacementTimes.get(index);
    return [item];
  });
  const replaced = kept.filter(item => "snapshot" in item).length;
  const planPages = [...kept, ...[...additions].map(snapshot => ({ add: true, snapshot }))];
  slidePlanDirty = Boolean(excludedPages.size || replaced || additions.size);
  slideDownload.hidden = !planPages.length || !slidePlanDirty;
  slideStatus.textContent = planPages.length
    ? `保留 ${kept.length} 页，待换帧 ${replaced} 页，补录 ${additions.size} 页。`
    : "至少保留或补录一张投影片。";
  if (!slideDownload.hidden) {
    enableTextDownload("#slide-plan", JSON.stringify({ revision: slideRevision, pages: planPages }), "application/json");
  }
}

function slideControls(page, index, figure) {
  const actions = document.createElement("div");
  actions.className = "slide-actions";
  const remove = document.createElement("button");
  const replace = document.createElement("button");
  const undo = document.createElement("button");
  const chosen = document.createElement("span");
  remove.type = replace.type = undo.type = "button";
  remove.textContent = "移除";
  replace.textContent = "换成当前画面";
  undo.textContent = "撤销换帧";
  undo.hidden = true;
  remove.addEventListener("click", () => {
    if (excludedPages.has(index)) excludedPages.delete(index);
    else excludedPages.add(index);
    const excluded = excludedPages.has(index);
    figure.classList.toggle("excluded-slide", excluded);
    remove.textContent = excluded ? "恢复此页" : "移除";
    replace.disabled = undo.disabled = excluded;
    refreshSlidePlan();
  });
  replace.addEventListener("click", () => {
    const time = pausedFrameTime();
    if (time === null) return;
    if (!page.ranges.some(([start, end]) => start <= time && time < end)) {
      slideStatus.textContent = `请先定位到第 ${index + 1} 页的讲解时段。`;
      return;
    }
    if (time === page.snapshot) {
      slideStatus.textContent = "当前画面已是这页的截图。";
      return;
    }
    replacementTimes.set(index, time);
    chosen.textContent = `待用 ${time.toFixed(3)} 秒的画面`;
    undo.hidden = false;
    refreshSlidePlan();
  });
  undo.addEventListener("click", () => {
    replacementTimes.delete(index);
    chosen.textContent = "";
    undo.hidden = true;
    refreshSlidePlan();
  });
  actions.append(remove, replace, undo, chosen);
  return actions;
}

if (pages.length && slideRevision) {
  slideCorrection.hidden = false;
  document.querySelector("#add-slide").addEventListener("click", () => {
    const time = pausedFrameTime();
    if (time === null) return;
    if (additions.has(time)) {
      slideStatus.textContent = "这个时间点已加入校对单。";
      return;
    }
    additions.add(time);
    const item = document.createElement("li");
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = "撤销补页";
    cancel.addEventListener("click", () => {
      additions.delete(time);
      item.remove();
      pendingSlides.hidden = !additions.size;
      refreshSlidePlan();
    });
    item.append(seekButton(time), `补录 ${time.toFixed(3)} 秒的画面 `, cancel);
    pendingSlides.append(item);
    pendingSlides.hidden = false;
    refreshSlidePlan();
  });
  refreshSlidePlan();
  slideDownload.addEventListener("click", () => { slidePlanDirty = false; });
}

const pageList = document.querySelector("#pages");
for (const [index, page] of pages.entries()) {
  const figure = document.createElement("figure");
  const image = document.createElement("img");
  image.src = page.image;
  image.alt = `投影片第 ${index + 1} 页`;
  image.loading = "lazy";
  const caption = document.createElement("figcaption");
  const [firstRange, ...otherRanges] = page.ranges;
  caption.append(`第 ${index + 1} 页`);
  if (firstRange) caption.append(seekButton(firstRange[0]));
  if (otherRanges.length) {
    const details = document.createElement("details");
    details.className = "slide-times";
    const summary = document.createElement("summary");
    summary.textContent = `其他讲解时间（${otherRanges.length}）`;
    const buttons = document.createElement("div");
    for (const [start] of otherRanges) buttons.append(seekButton(start));
    details.append(summary, buttons);
    caption.append(details);
  }
  figure.append(image, caption);
  if (page.text) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    const text = document.createElement("p");
    summary.textContent = "课件识别文字";
    text.textContent = page.text;
    details.className = "slide-text";
    details.append(summary, text);
    figure.append(details);
  }
  if (slideRevision) figure.append(slideControls(page, index, figure));
  pageList.append(figure);
}

function refreshCorrectionDownloads() {
  document.querySelector("#corrections").hidden = !editedRows.size;
  if (!editedRows.size) {
    needsDownload = false;
    return;
  }
  document.querySelector("#correction-status").textContent =
    `已修改 ${editedRows.size} 段。下载 SRT 后可导回本课时。`;
  const txt = segments.map(({ startStamp, text }) => `[${startStamp}] ${text}\n`).join("");
  const srt = segments.map(({ startStamp, endStamp, text }, index) =>
    `${index + 1}\n${startStamp} --> ${endStamp}\n${text}\n`).join("\n");
  enableTextDownload("#corrected-txt", txt);
  enableTextDownload("#corrected-srt", srt);
  needsDownload = true;
}

function editSegment(row, article, editButton) {
  if (closeEditor) return;
  const form = document.createElement("form");
  const label = document.createElement("label");
  const input = document.createElement("textarea");
  input.rows = 3;
  input.value = row.text;
  label.textContent = "校对这一段";
  label.append(input);
  const save = document.createElement("button");
  save.type = "submit";
  save.textContent = "应用修改";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.textContent = "取消";
  form.className = "transcript-editor";
  form.append(label, save, cancel);
  article.append(form);
  const editButtons = list.querySelectorAll(".transcript-edit");
  editButtons.forEach(button => { button.disabled = true; });
  search.disabled = locateCaption.disabled = true;
  closeEditor = () => {
    form.remove();
    closeEditor = null;
    editButtons.forEach(button => { button.disabled = false; });
    search.disabled = locateCaption.disabled = false;
    editButton.focus();
  };
  cancel.addEventListener("click", () => closeEditor());
  input.addEventListener("input", () => input.setCustomValidity(""));
  form.addEventListener("submit", event => {
    event.preventDefault();
    const text = input.value.replace(/\s*[\r\n]+\s*/g, " ").trim();
    if (!text) {
      input.setCustomValidity("请输入转录文字。");
      input.reportValidity();
      return;
    }
    closeEditor();
    if (text === row.text) return;
    row.text = text;
    if (row.text === originals.get(row)) editedRows.delete(row);
    else editedRows.add(row);
    const cue = cues.get(row);
    if (cue) cue.text = cueText(row.text);
    refreshCorrectionDownloads();
    const renderedButton = renderTranscript(row);
    (renderedButton || search).focus();
  });
  input.focus();
}

function activeTranscriptRow() {
  const time = video.currentTime;
  return timeline.findLast(row => row.start <= time && time < row.end);
}

function updateTranscriptHighlight() {
  const current = transcriptRows.get(activeTranscriptRow());
  if (highlighted === current) return;
  highlighted?.removeAttribute("aria-current");
  current?.setAttribute("aria-current", "true");
  highlighted = current;
}

function locateCurrentCaption() {
  const active = activeTranscriptRow();
  const row = active ?? timeline.find(row => row.start >= video.currentTime) ?? timeline.at(-1);
  if (!transcriptRows.has(row)) {
    search.value = "";
    renderTranscript();
  }
  const article = transcriptRows.get(row);
  list.scrollTop += article.getBoundingClientRect().top - list.getBoundingClientRect().top;
  if (!active) {
    status.textContent = "这里没有字幕，已定位到相邻段落。";
  }
}

function renderTranscript(focusRow) {
  const query = search.value.trim().toLocaleLowerCase();
  const matches = segments.filter(({ text }) => text.toLocaleLowerCase().includes(query));
  let focusButton;
  transcriptRows.clear();
  list.replaceChildren();
  for (const row of matches) {
    const article = document.createElement("article");
    article.className = "segment";
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "transcript-edit";
    edit.textContent = "校对";
    const copy = document.createElement("span");
    copy.textContent = row.text;
    edit.addEventListener("click", () => editSegment(row, article, edit));
    article.append(seekButton(row.start), copy, edit);
    list.append(article);
    transcriptRows.set(row, article);
    if (row === focusRow) focusButton = edit;
  }
  status.textContent = matches.length ? `共 ${matches.length} 段` : "没有匹配的转录。";
  updateTranscriptHighlight();
  return focusButton;
}

if (segments.length) {
  const toggle = document.querySelector("#caption-toggle");
  if (segments.some(row => row.estimated_end)) {
    document.querySelector("#transcript-timing")?.removeAttribute("hidden");
    document.querySelector("#srt").textContent = "段落字幕 SRT";
  }
  const track = video.addTextTrack("subtitles", "课堂转录");
  for (const row of segments) {
    if (Number.isFinite(row.start) && Number.isFinite(row.end) && row.end > row.start) {
      const cue = new VTTCue(row.start, row.end, cueText(row.text));
      track.addCue(cue);
      cues.set(row, cue);
    }
  }
  toggle.hidden = false;
  toggle.addEventListener("click", () => {
    const visible = track.mode !== "showing";
    track.mode = visible ? "showing" : "disabled";
    toggle.setAttribute("aria-pressed", String(visible));
  });
  search.hidden = false;
  locateCaption.hidden = false;
  locateCaption.addEventListener("click", locateCurrentCaption);
  video.addEventListener("timeupdate", updateTranscriptHighlight);
  video.addEventListener("seeked", updateTranscriptHighlight);
  for (const id of ["txt", "srt"]) {
    enableTextDownload("#" + id, downloads[id]);
  }
  search.addEventListener("input", () => renderTranscript());
  document.querySelector("#corrected-srt").addEventListener("click", () => {
    needsDownload = false;
  });

  renderTranscript();
} else {
  status.textContent = "本节尚无字幕。可导入 SRT、带时间戳的 TXT，或通过 Whisper 生成转录。";
}

const referenceTime = /^#t=(\d+(?:\.\d+)?)$/.exec(location.hash);
if (referenceTime) {
  const jump = () => { video.currentTime = Number(referenceTime[1]); };
  if (video.readyState >= 1) jump();
  else video.addEventListener("loadedmetadata", jump, { once: true });
}

window.addEventListener("beforeunload", event => {
  if (needsDownload || closeEditor || slidePlanDirty) {
    event.preventDefault();
    event.returnValue = true;
  }
});
