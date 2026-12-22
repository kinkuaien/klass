const field = id => document.getElementById(id);
const ticket = location.hash.slice(1);
let files = [];
let permission;
let active;
const transcriptions = ticket.startsWith("klassText:");

function setStatus(text, tone = "info") {
  field("status").textContent = text;
  field("status").dataset.tone = tone;
}

const stateNames = { waiting: "等待保存", saving: "保存中", done: "已保存", failed: "失败", stopped: "已停止" };

// 每个文件一行：文件名、状态标签、进度或错误说明。
function mark(file, state, detail = "") {
  file.row.dataset.state = state;
  file.stateLabel.textContent = stateNames[state];
  file.detail.textContent = detail;
  const done = files.filter(item => item.done).length;
  field("summary").textContent = `${done} / ${files.length} 已保存`;
}

async function readBatch() {
  if (!/^(?:klassSave|klassText):[\da-f-]{36}$/.test(ticket)) throw new Error("请从回放页重新打开保存任务。");
  files = (await chrome.storage.session.get(ticket))[ticket];
  if (!files?.length) throw new Error("保存任务已结束，请从回放页重新选择视频。");
  if (transcriptions) {
    document.title = "klass · 保存课堂转录";
    field("heading").textContent = "保存课堂转录";
    field("hint").textContent = "每节课保存为一个 UTF-8 TXT，文件名含日期、节次和课程名，正文每段带时间戳。不完整的转录文件名带「部分转录」。";
    field("authorize").hidden = true;
    field("save").disabled = false;
  } else permission = { origins: [...new Set(files.map(file => new URL(file.url).origin + "/*"))] };
  for (const file of files) {
    const row = document.createElement("li");
    row.className = "file";
    const name = document.createElement("span");
    name.className = "file-name";
    name.textContent = file.name;
    file.stateLabel = document.createElement("span");
    file.stateLabel.className = "file-state";
    file.detail = document.createElement("span");
    file.detail.className = "file-detail";
    row.append(name, file.stateLabel, file.detail);
    file.row = row;
    field("files").append(row);
    mark(file, "waiting");
  }
  if (!transcriptions) await updatePermission();
}

async function updatePermission() {
  const allowed = await chrome.permissions.contains(permission);
  field("authorize").hidden = allowed;
  field("authorize").disabled = false;
  field("save").disabled = !allowed;
}

field("authorize").addEventListener("click", async () => {
  try {
    if (!await chrome.permissions.request(permission)) setStatus("读取录像来源需要你的许可。", "warn");
    await updatePermission();
  } catch (error) { setStatus(error.message, "error"); }
});

async function availableName(directory, name) {
  const dot = name.lastIndexOf(".");
  let candidate = name;
  for (let index = 1; ; index++) {
    try { await directory.getFileHandle(candidate); }
    catch (error) {
      if (error.name === "NotFoundError") return candidate;
      if (error.name !== "TypeMismatchError") throw error;
    }
    candidate = name.slice(0, dot) + ` (${index})` + name.slice(dot);
  }
}

async function saveFile(directory, file, signal) {
  if (signal.aborted) throw signal.reason;
  const response = transcriptions ? new Response("\uFEFF" + file.text) :
    await fetch(file.url, { signal, credentials: "omit", redirect: "error" });
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    throw new Error(`录像服务未返回完整文件（HTTP ${response.status}）。`);
  }
  const mime = response.headers.get("Content-Type") || "";
  if (!transcriptions && /^(?:text\/|application\/(?:json|xml))/i.test(mime)) {
    await response.body.cancel();
    throw new Error("录像地址返回了网页或错误信息。");
  }
  const name = await availableName(directory, file.name);
  const total = Number(response.headers.get("Content-Length")) || 0;
  mark(file, "saving", "正在写入文件夹…");
  const handle = await directory.getFileHandle(name, { create: true });
  try {
    const writer = await handle.createWritable();
    let received = 0;
    let lastUpdate = 0;
    const meter = new TransformStream({
      transform(chunk, output) {
        received += chunk.byteLength;
        if (performance.now() - lastUpdate > 350) {
          mark(file, "saving", `已接收 ${(received / 1048576).toFixed(1)} MB` +
            (total ? ` / ${(total / 1048576).toFixed(1)} MB` : ""));
          lastUpdate = performance.now();
        }
        output.enqueue(chunk);
      },
      flush() {
        if (!received) throw new Error("录像为空。");
      },
    });
    await response.body.pipeThrough(meter).pipeTo(writer, { signal });
  } catch (error) {
    if ((await handle.getFile().catch(() => null))?.size === 0) await directory.removeEntry(name).catch(() => {});
    throw error;
  }
  return name;
}

field("save").addEventListener("click", async () => {
  field("save").disabled = true;
  try {
    const directory = await showDirectoryPicker({ mode: "readwrite", startIn: "downloads", id: "klass-video" });
    const run = active = new AbortController();
    field("cancel").hidden = false;
    for (const file of files) {
      if (run.signal.aborted) break;
      if (file.done) continue;
      setStatus("正在保存，请保持此标签页打开。");
      mark(file, "saving", "准备中…");
      try {
        const name = await navigator.locks.request("klass-save-video", { signal: run.signal },
          () => saveFile(directory, file, run.signal));
        file.done = true;
        mark(file, "done", name === file.name ? "" : `文件夹里已有同名文件，已另存为「${name}」。`);
        if (file.id) {
          const result = await chrome.runtime.sendMessage({ target: "klass-named-complete", id: file.id });
          if (!result?.ok) mark(file, "done", file.detail.textContent + "回放页队列状态未更新。");
        }
      } catch (error) {
        if (run.signal.aborted) mark(file, "stopped", "可以再次点「选择文件夹并保存」继续。");
        else mark(file, "failed", error.message);
      }
    }
    const complete = files.filter(file => file.done).length;
    setStatus(`已保存 ${complete} / ${files.length} 项。${complete < files.length ? "可以重试剩余项目。" : "可以关闭此页。"}`,
      complete === files.length ? "ok" : complete ? "warn" : "error");
    if (complete === files.length) await chrome.storage.session.remove(ticket);
  } catch (error) {
    if (error.name !== "AbortError") setStatus(error.message, "error");
  } finally {
    active = null;
    field("cancel").hidden = true;
    field("save").disabled = files.every(file => file.done);
  }
});
field("cancel").addEventListener("click", () => active?.abort());
void readBatch().catch(error => setStatus(error.message, "error"));
