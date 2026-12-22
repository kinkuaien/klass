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
let sources = [];
let frames = [];
let active;
let videoUrl;
let temporary;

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
  for (const id of ["load", "file", "source", "extract", "export", ...selections]) field(id).disabled = busy;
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
    video.addEventListener("error", () => finish(new Error("Chrome 无法解码这个视频文件。")), options);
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

async function fetchVideo(url, signal) {
  const response = await fetch(url, { credentials: "omit", signal, redirect: "error" });
  if (!response.ok || !response.body) throw new Error(`录像服务返回 HTTP ${response.status}。`);
  const mime = response.headers.get("Content-Type") || "";
  if (/^(?:text\/|application\/(?:json|xml))/i.test(mime)) throw new Error("该地址返回的是网页或错误信息。");
  const total = Number(response.headers.get("Content-Length"));
  const root = await navigator.storage.getDirectory();
  const name = `klass-slides-${crypto.randomUUID()}`;
  const handle = await root.getFileHandle(name, { create: true });
  temporary = { root, name };
  const writer = await handle.createWritable();
  let received = 0;
  let lastUpdate = 0;
  const meter = new TransformStream({
    transform(chunk, controller) {
      received += chunk.byteLength;
      if (performance.now() - lastUpdate >= 200) {
        lastUpdate = performance.now();
        updateProgress(received, total);
        status(`读取在线录像 · ${(received / 1048576).toFixed(0)} MB`);
      }
      controller.enqueue(chunk);
    },
  });
  await response.body.pipeThrough(meter).pipeTo(writer, { signal });
  return handle.getFile();
}

async function loadSource(openFile) {
  setBusy(true, true);
  const controller = new AbortController();
  active = controller;
  field("workspace").hidden = true;
  cropPreview.hidden = true;
  clearFrames();
  try {
    await clearMedia();
    const file = await openFile(controller.signal);
    await loadVideo(file, controller.signal);
  } catch (error) {
    await clearMedia();
    status(error.name === "AbortError" ? "已取消。" : error.message, error.name === "AbortError" ? "info" : "error");
    step("step-source");
  } finally {
    active = null;
    setBusy(false);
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
    status("正在读取在线录像…");
    updateProgress(0);
    try { return await fetchVideo(source.url, signal); }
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
  if (!sources.length) title = file.name.replace(/\.[^.]+$/, "");
  void loadSource(async () => file);
});

field("cancel").addEventListener("click", () => active?.abort());

function crop() {
  const [left, top, right, bottom] = selections.map(id => field(id).valueAsNumber);
  if (![left, top, right, bottom].every(value => Number.isFinite(value) && value >= 0) ||
      left + right >= 95 || top + bottom >= 95) throw new Error("裁剪后每个方向至少要剩下 5%。");
  const width = video.videoWidth;
  const height = video.videoHeight;
  return [width * left / 100, height * top / 100, width * (100 - left - right) / 100,
    height * (100 - top - bottom) / 100];
}

function showCrop() {
  if (!video.videoWidth || active) return;
  try {
    const bounds = crop();
    cropPreview.hidden = selections.every(id => field(id).valueAsNumber === 0);
    if (cropPreview.hidden) return;
    cropPreview.width = Math.min(640, bounds[2]);
    cropPreview.height = Math.max(1, Math.round(cropPreview.width * bounds[3] / bounds[2]));
    cropPreview.getContext("2d").drawImage(video, ...bounds, 0, 0, cropPreview.width, cropPreview.height);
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
  sampler.drawImage(video, ...bounds, 0, 0, sample.width, sample.height);
  const rgba = sampler.getImageData(0, 0, sample.width, sample.height).data;
  const gray = new Uint8Array(sample.width * sample.height);
  for (let i = 0; i < gray.length; i++) {
    gray[i] = (rgba[i * 4] * 3 + rgba[i * 4 + 1] * 6 + rgba[i * 4 + 2]) / 10;
  }
  return gray;
}

function difference(first, second) {
  let changed = 0;
  for (let i = 0; i < first.length; i++) if (Math.abs(first[i] - second[i]) >= 22) changed++;
  return changed / first.length;
}

async function seek(seconds, signal) {
  if (signal.aborted) throw signal.reason;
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
  row.append(image, label);
  field("frames").append(row);
  frame.check = check;
  frames.push(frame);
  updateCount();
}

field("extract").addEventListener("click", async () => {
  const controller = new AbortController();
  active = controller;
  const { signal } = controller;
  setBusy(true, true);
  clearFrames();
  field("output").hidden = false;
  const extractTitle = field("output-title");
  extractTitle.textContent = "正在识别投影片…";
  video.pause();
  try {
    const bounds = crop();
    const scale = Math.min(1, 1600 / Math.max(bounds[2], bounds[3]));
    capture.width = Math.max(1, Math.round(bounds[2] * scale));
    capture.height = Math.max(1, Math.round(bounds[3] * scale));
    const step = Math.max(1, video.duration / 1600);
    const end = Math.max(0, video.duration - 0.08);
    let previous;
    for (let time = 0; ; time = Math.min(time + step, end)) {
      await seek(time, signal);
      const signature = fingerprint(bounds);
      const stable = previous && difference(signature, previous) < 0.045;
      const distinct = !frames.some(frame => difference(signature, frame.signature) < 0.025);
      if (distinct && (stable || time === end && !frames.length)) {
        capturer.drawImage(video, ...bounds, 0, 0, capture.width, capture.height);
        const blob = await jpeg();
        if (signal.aborted) throw signal.reason;
        if (!blob) throw new Error("无法保存当前投影片画面。");
        addFrame(blob, time, signature);
      }
      previous = signature;
      updateProgress(time, video.duration);
      status(`识别中 · ${clock(time)} / ${clock(video.duration)} · ${frames.length} 页`);
      if (time >= end) break;
    }
    status(`已识别 ${frames.length} 页。勾选需要的投影片后下载。`, "ok");
  } catch (error) {
    status(error.name === "AbortError" ? `已停止，已识别的 ${frames.length} 页可以导出。` : error.message,
      error.name === "AbortError" ? "info" : "error");
  } finally {
    extractTitle.textContent = "3. 挑选页面并导出";
    field("output").hidden = !frames.length;
    if (frames.length) step("step-export");
    updateCount();
    active = null;
    setBusy(false);
  }
});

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
    const filename = title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").trim().slice(0, 75) || "课堂";
    await pptx.writeFile({ fileName: filename + "_课件.pptx" });
    status(`已导出 ${selected.length} 页，文件名为「${filename}_课件.pptx」。`, "ok");
  } catch (error) { status(`PPTX 导出失败：${error.message}`, "error"); }
  finally { setBusy(false); }
});

if (/^klassSlides:[\da-f-]{36}$/.test(ticket)) {
  chrome.storage.session.get(ticket).then(result => {
    const lesson = result[ticket];
    if (!lesson) return;
    void chrome.storage.session.remove(ticket);
    title = lesson.title || title;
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
