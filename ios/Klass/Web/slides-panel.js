const field = id => document.getElementById(id);
const video = field("video");
const cropPreview = field("crop-preview");
const selections = ["left", "top", "right", "bottom"];
const sample = document.createElement("canvas");
sample.width = 80;
sample.height = 45;
const sampler = sample.getContext("2d", { willReadFrequently: true });
const capture = document.createElement("canvas");
const capturer = capture.getContext("2d");
const ticket = location.hash.slice(1);
let title = "课堂课件";
let courseTitle = title;
let sources = [];
let frames = [];
let active;
let videoUrl;
let temporary;
let checkpoint;
let zoomIndex = 0;
const scanOptions = ["scan-start", "scan-end", "sensitivity", ...selections];

function status(text, tone = "info") {
  field("status").textContent = text;
  field("status").dataset.tone = tone;
}

// 顶部步骤条：已完成的步骤打勾，当前步骤高亮。
function step(current) {
  const order = ["step-source", "step-crop", "step-export"];
  order.forEach((id, index) => {
    const item = field(id);
    item.classList.toggle("done", index < order.indexOf(current));
    if (id === current) item.setAttribute("aria-current", "step");
    else item.removeAttribute("aria-current");
  });
}

function updateCount() {
  const chosen = frames.filter(frame => frame.check.checked).length;
  field("frame-count").textContent = frames.length ? `已选 ${chosen} / ${frames.length} 页` : "";
  field("export").textContent = chosen ? `下载 PPTX（${chosen} 页）` : "下载 PPTX";
}

function clock(seconds) {
  const total = Math.floor(seconds);
  return [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60]
    .map(value => String(value).padStart(2, "0")).join(":");
}

function updateProgress(value, maximum = 0) {
  const progress = field("progress");
  progress.hidden = false;
  if (maximum > 0) {
    progress.max = maximum;
    progress.value = value;
  } else progress.removeAttribute("value");
}

function setBusy(busy, cancellable = false) {
  for (const id of ["load", "file", "source", "preview-start", "extract", "continue-scan", "export", ...scanOptions]) field(id).disabled = busy;
  field("continue-scan").hidden = !checkpoint || busy;
  field("extract").textContent = checkpoint && !busy ? "重新识别" : "识别投影片";
  field("cancel").hidden = !busy || !cancellable;
  if (!busy) field("progress").hidden = true;
}

function eventOrError(type, signal, action) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const listeners = new AbortController();
    const timeout = setTimeout(() => finish(new Error("浏览器读取录像超时。")), 20_000);
    const finish = error => {
      clearTimeout(timeout);
      listeners.abort();
      if (error) reject(error);
      else resolve();
    };
    const options = { signal: listeners.signal };
    video.addEventListener(type, () => finish(), options);
    video.addEventListener("error", () => finish(new Error("无法解码这个视频文件。")), options);
    signal.addEventListener("abort", () => finish(signal.reason), options);
    action();
  });
}

async function removeTemporary() {
  const item = temporary;
  temporary = null;
  if (item) await item.root.removeEntry(item.name).catch(() => {});
}

function clearMedia() {
  video.removeAttribute("src");
  video.load();
  if (videoUrl) URL.revokeObjectURL(videoUrl);
  videoUrl = null;
  return removeTemporary();
}

function clearFrames() {
  checkpoint = null;
  field("zoom").close();
  field("zoom").querySelector("img").removeAttribute("src");
  for (const frame of frames) URL.revokeObjectURL(frame.url);
  frames = [];
  field("frames").replaceChildren();
  field("output").hidden = true;
}

async function loadVideo(file, signal) {
  videoUrl = URL.createObjectURL(file);
  await eventOrError("loadeddata", signal, () => { video.src = videoUrl; });
  if (!Number.isFinite(video.duration) || video.duration <= 0 || !video.videoWidth) {
    throw new Error("这份录像没有可读取的画面或时长。");
  }
  field("workspace").hidden = false;
  step("step-crop");
  status(`录像已读取 · 时长 ${clock(video.duration)}。可先裁剪，再识别投影片。`, "ok");
}

let online = null;
let picture = null;
const frameSource = () => online ? picture : video;
const videoDuration = () => online?.duration ?? video.duration;

async function loadNativeVideo(url, signal) {
  const id = crypto.randomUUID();
  const cancel = () => klassNative("cancelSlideVideo", { id }).catch(() => {});
  signal.throwIfAborted();
  signal.addEventListener("abort", cancel, { once: true });
  try { return await klassNative("slideVideo", { id, url }); }
  finally {
    signal.removeEventListener("abort", cancel);
    signal.throwIfAborted();
  }
}

async function onlineFrame(time) {
  const image = new Image();
  image.src = await klassNative("slideFrame", { id: online.id, time });
  await image.decode();
  picture = image;
}

async function loadSource(openFile) {
  setBusy(true, true);
  const controller = new AbortController();
  active = controller;
  field("workspace").hidden = true;
  field("scan-start").value = field("scan-end").value = "";
  cropPreview.hidden = true;
  clearFrames();
  try {
    await clearMedia();
    if (online) await klassNative("releaseSlideVideo", { id: online.id });
    online = null;
    picture = null;
    video.hidden = false;
    cropPreview.hidden = true;
    const file = await openFile(controller.signal);
    if (controller.signal.aborted) throw controller.signal.reason;
    if (file.id) {
      online = file;
      await onlineFrame(0);
      video.hidden = true;
      field("workspace").hidden = false;
      step("step-crop");
      status(`在线录像已读取 · 时长 ${clock(file.duration)}`, "ok");
    } else await loadVideo(file, controller.signal);
  } catch (error) {
    await clearMedia();
    status(error.name === "AbortError" ? "已取消。" : error.message, error.name === "AbortError" ? "info" : "error");
    step("step-source");
  } finally {
    active = null;
    setBusy(false);
    showCrop();
  }
}

field("load").addEventListener("click", async () => {
  const source = sources[Number(field("source").value)];
  if (!source) return;
  setBusy(true);
  try {
    const granted = await chrome.permissions.request({ origins: [new URL(source.url).origin + "/*"] });
    if (!granted) throw new Error("未授权访问录像来源。");
  } catch (error) {
    setBusy(false);
    status(error.message, "error");
    return;
  }
  void loadSource(async signal => {
    title = courseTitle;
    field("lesson").textContent = title;
    status("正在读取在线录像…");
    updateProgress(0);
    try { return await loadNativeVideo(source.url, signal); }
    catch (error) {
      if (signal.aborted) throw signal.reason;
      throw new Error(`${error.message} 若服务器限制读取，可先用 klass 下载屏幕录像，再在这里选择本机文件。`);
    }
  });
});

field("file").addEventListener("change", event => {
  const file = event.target.files[0];
  if (!file) return;
  event.target.value = "";
  title = file.name.replace(/\.[^.]+$/, "");
  field("lesson").textContent = title;
  field("lesson").hidden = false;
  void loadSource(async () => file);
});

field("cancel").addEventListener("click", () => active?.abort());

function crop() {
  const [left, top, right, bottom] = selections.map(id => field(id).valueAsNumber);
  if (![left, top, right, bottom].every(value => Number.isFinite(value) && value >= 0) ||
      left + right >= 95 || top + bottom >= 95) throw new Error("裁剪后每个方向至少要剩下 5%。");
  const width = online ? picture.naturalWidth : video.videoWidth;
  const height = online ? picture.naturalHeight : video.videoHeight;
  return [width * left / 100, height * top / 100, width * (100 - left - right) / 100,
    height * (100 - top - bottom) / 100];
}

function showCrop() {
  if ((!online && !video.videoWidth) || active) return;
  try {
    const bounds = crop();
    cropPreview.hidden = !online && selections.every(id => field(id).valueAsNumber === 0);
    if (cropPreview.hidden) return;
    cropPreview.width = Math.min(640, bounds[2]);
    cropPreview.height = Math.max(1, Math.round(cropPreview.width * bounds[3] / bounds[2]));
    cropPreview.getContext("2d").drawImage(frameSource(), ...bounds, 0, 0, cropPreview.width, cropPreview.height);
  } catch (error) { status(error.message); }
}

for (const id of selections) field(id).addEventListener("input", showCrop);
for (const [id, value] of [["select-all", true], ["select-none", false]]) {
  field(id).addEventListener("click", () => {
    for (const frame of frames) frame.check.checked = value;
    updateCount();
  });
}
video.addEventListener("seeked", showCrop);

function fingerprint(bounds) {
  sampler.drawImage(frameSource(), ...bounds, 0, 0, sample.width, sample.height);
  const rgba = sampler.getImageData(0, 0, sample.width, sample.height).data;
  const gray = new Uint8Array(sample.width * sample.height);
  for (let i = 0; i < gray.length; i++) {
    gray[i] = (rgba[i * 4] * 3 + rgba[i * 4 + 1] * 6 + rgba[i * 4 + 2]) / 10;
  }
  return gray;
}

function similar(first, second, fraction) {
  const limit = fraction * first.length;
  let changed = 0;
  for (let i = 0; i < first.length; i++) {
    if (Math.abs(first[i] - second[i]) >= 22 && ++changed >= limit) return false;
  }
  return true;
}

async function seek(seconds, signal) {
  if (signal.aborted) throw signal.reason;
  if (online) { await onlineFrame(seconds); return; }
  if (Math.abs(video.currentTime - seconds) < 0.015 && video.readyState >= 2) return;
  await eventOrError("seeked", signal, () => { video.currentTime = seconds; });
}

function jpeg() {
  return new Promise(resolve => capture.toBlob(resolve, "image/jpeg", 0.88));
}

function addFrame(blob, time, signature) {
  const frame = { blob, signature, url: URL.createObjectURL(blob) };
  const row = document.createElement("li");
  const image = document.createElement("img");
  image.src = frame.url;
  image.alt = `投影片 ${frames.length + 1}`;
  image.loading = "lazy";
  const label = document.createElement("label");
  const check = document.createElement("input");
  check.type = "checkbox";
  check.checked = true;
  label.append(check, `第 ${frames.length + 1} 页 · ${clock(time)}`);
  check.addEventListener("change", updateCount);
  const enlarge = document.createElement("button");
  enlarge.type = "button";
  enlarge.className = "enlarge";
  enlarge.setAttribute("aria-label", "放大查看" + image.alt);
  enlarge.append(image);
  const index = frames.length;
  enlarge.addEventListener("click", () => showFrame(index));
  row.append(enlarge, label);
  field("frames").append(row);
  frame.time = time;
  frame.check = check;
  frames.push(frame);
  updateCount();
}

function showFrame(index) {
  const frame = frames[index];
  if (!frame) return;
  zoomIndex = index;
  const zoom = field("zoom");
  const image = zoom.querySelector("img");
  image.src = frame.url;
  image.alt = `投影片第 ${index + 1} 页`;
  field("previous-frame").disabled = index === 0;
  field("next-frame").disabled = index + 1 === frames.length;
  field("toggle-frame").textContent = (frame.check.checked ? "取消选择" : "选择") + `第 ${index + 1} 页 · ${clock(frame.time)}`;
  if (!zoom.open) zoom.showModal();
}
field("previous-frame").onclick = () => showFrame(zoomIndex - 1);
field("next-frame").onclick = () => showFrame(zoomIndex + 1);
field("toggle-frame").onclick = () => {
  const frame = frames[zoomIndex];
  frame.check.checked = !frame.check.checked;
  updateCount();
  showFrame(zoomIndex);
};
field("close-zoom").onclick = () => field("zoom").close();
field("zoom").addEventListener("keydown", event => {
  if (event.key === "ArrowLeft") showFrame(zoomIndex - 1);
  else if (event.key === "ArrowRight") showFrame(zoomIndex + 1);
  else return;
  event.preventDefault();
});

function timeInput(id, fallback) {
  const raw = field(id).value.trim().replaceAll("：", ":");
  if (!raw) return fallback;
  if (!/^(?:\d+:){0,2}\d+(?:\.\d+)?$/.test(raw)) throw new Error("时间格式无效，请填写秒数、分:秒或时:分:秒。");
  const parts = raw.split(":").map(Number);
  if (parts.slice(1).some(n => n >= 60)) throw new Error("时间格式无效，冒号后的数字必须小于 60。");
  return parts.reduce((sum, n) => sum * 60 + n, 0);
}

for (const id of scanOptions) field(id).addEventListener("input", () => {
  if (!checkpoint) return;
  checkpoint = null;
  field("continue-scan").hidden = true;
  field("extract").textContent = "识别投影片";
  status("条件已改变。下一次识别会重做所选时段，已选页面仍可导出。");
});

field("preview-start").addEventListener("click", async () => {
  if (active) return;
  active = new AbortController();
  setBusy(true, true);
  try {
    const start = timeInput("scan-start", 0);
    const duration = videoDuration();
    if (!(start < duration)) throw new Error("开始时间须早于录像结尾。");
    video.pause();
    await seek(start, active.signal);
    active.signal.throwIfAborted();
    status("正在预览 " + clock(start) + " 的画面。");
  } catch (error) { status(error.name === "AbortError" ? "已取消。" : error.message, "warn"); }
  finally {
    active = null;
    setBusy(false);
    showCrop();
  }
});

field("extract").addEventListener("click", () => scan(false));
field("continue-scan").addEventListener("click", () => scan(true));
async function scan(resume) {
  if (active || (resume && !checkpoint)) return;
  const controller = new AbortController();
  active = controller;
  const { signal } = controller;
  setBusy(true, true);
  const extractTitle = field("output-title");
  extractTitle.textContent = "正在识别投影片…";
  video.pause();
  try {
    const bounds = crop();
    const duration = videoDuration();
    const start = timeInput("scan-start", 0);
    const stop = timeInput("scan-end", duration);
    if (!(start < stop && stop <= duration)) {
      throw new Error("请检查时间范围，开始要早于结束，且结束不能超过录像时长。");
    }
    const end = Math.max(start, stop - 0.08);
    const tolerance = { normal: 0.025, fine: 0.01, strong: 0.05 }[field("sensitivity").value];
    if (!resume) clearFrames();
    video.controls = false;
    field("output").hidden = false;
    const scale = Math.min(1, 1600 / Math.max(bounds[2], bounds[3]));
    capture.width = Math.max(1, Math.round(bounds[2] * scale));
    capture.height = Math.max(1, Math.round(bounds[3] * scale));
    const interval = Math.max(1, (stop - start) / (online ? 650 : 1600));
    let previous = checkpoint?.previous;
    for (let time = checkpoint?.time ?? start; ; time = Math.min(time + interval, end)) {
      checkpoint = { time, previous };
      await seek(time, signal);
      signal.throwIfAborted();
      const signature = fingerprint(bounds);
      const stable = previous && similar(signature, previous, Math.min(0.045, tolerance * 1.8));
      const candidate = stable || time === end && !frames.length;
      if (candidate && !frames.some(frame => similar(signature, frame.signature, tolerance))) {
        capturer.drawImage(frameSource(), ...bounds, 0, 0, capture.width, capture.height);
        const blob = await jpeg();
        if (signal.aborted) throw signal.reason;
        if (!blob) throw new Error("无法保存当前投影片画面。");
        addFrame(blob, time, signature);
      }
      previous = signature;
      updateProgress(time - start, stop - start);
      status(`识别中 · ${clock(time)} / ${clock(stop)} · ${frames.length} 页`);
      if (time >= end) break;
    }
    checkpoint = null;
    status(`已识别 ${frames.length} 页。勾选需要的投影片后下载。`, "ok");
  } catch (error) {
    status(error.name === "AbortError" ? `已停止，保留 ${frames.length} 页。可点「继续识别」接着处理。` : error.message,
      error.name === "AbortError" ? "info" : "error");
  } finally {
    video.controls = true;
    extractTitle.textContent = "3. 挑选页面并导出";
    field("output").hidden = !frames.length;
    if (frames.length) step("step-export");
    updateCount();
    active = null;
    setBusy(false);
  }
}

field("export").addEventListener("click", async () => {
  const selected = frames.filter(frame => frame.check.checked);
  if (!selected.length) {
    status("请至少勾选一页投影片。", "warn");
    return;
  }
  setBusy(true);
  try {
    const pptx = new PptxGenJS();
    const width = 12;
    const height = width * capture.height / capture.width;
    pptx.defineLayout({ name: "COURSE", width, height });
    pptx.layout = "COURSE";
    pptx.title = title;
    for (const frame of selected) {
      const data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(frame.blob);
      });
      pptx.addSlide().addImage({ data, x: 0, y: 0, w: width, h: height });
    }
    const filename = Array.from(title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").trim()).slice(0, 53).join("") || "课堂";
    const blob = await pptx.write({ outputType: "blob" });
    const anchor = document.createElement("a");
    anchor.href = URL.createObjectURL(blob);
    anchor.download = filename + "_课件.pptx";
    try { await klassExport(anchor); }
    finally { URL.revokeObjectURL(anchor.href); }
    status(`已导出 ${selected.length} 页，文件名为「${filename}_课件.pptx」。`, "ok");
  } catch (error) { status(`PPTX 导出失败：${error.message}`, "error"); }
  finally { setBusy(false); }
});

if (/^klassSlides:[\da-f-]{36}$/.test(ticket)) {
  chrome.storage.session.get(ticket).then(result => {
    const lesson = result[ticket];
    if (!lesson) return;
    void chrome.storage.session.remove(ticket);
    title = courseTitle = lesson.title || title;
    field("lesson").textContent = title;
    field("lesson").hidden = false;
    sources = lesson.sources;
    sources.forEach((source, index) => field("source").add(new Option(source.label, index)));
    const screen = sources.findIndex(source => source.label === "屏幕画面");
    if (screen >= 0) field("source").value = screen;
    field("online").hidden = !sources.length;
    if (!sources.length) status("没有识别到可在线读取的普通视频，可选择本机屏幕录像。", "warn");
  }).catch(error => status(error.message));
}
window.addEventListener("pagehide", () => {
  active?.abort();
  void clearMedia();
});
