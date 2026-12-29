const field = id => document.getElementById(id);
const ticket = location.hash.slice(1);
let files = [];
let permission;
let active;
let lastDirectory;
let complete = 0;
let reused = 0;
const progressKey = ticket + ":saved";
const transcriptions = ticket.startsWith("klassText:");

function setStatus(text, tone = "info") {
  field("status").textContent = text;
  field("status").dataset.tone = tone;
}

const stateNames = { waiting: "等待保存", saving: "保存中", done: "已保存", failed: "失败", stopped: "已停止" };

// 每个文件一行：文件名、状态标签、进度或错误说明。
function mark(file, state, detail = "") {
  file.row.dataset.state = state;
  file.again.hidden = state !== "failed" && state !== "stopped";
  file.again.disabled = Boolean(active);
  file.stateLabel.textContent = stateNames[state];
  file.detail.textContent = detail;
  file.progress.hidden = state !== "saving";
  if (state === "saving" && !detail.startsWith("已接收")) file.progress.removeAttribute("value");
  if (state === "saving" && detail.startsWith("已接收")) return;
  const done = complete;
  field("overall").max = files.length;
  field("overall").value = done;
  field("summary").textContent = `${done} / ${files.length} 已保存`;
}

async function readBatch() {
  if (!/^(?:klassSave|klassText):[\da-f-]{36}$/.test(ticket)) throw new Error("请从回放页重新打开保存任务。");
  const stored = await chrome.storage.session.get([ticket, progressKey]);
  files = await saveTickets.read(stored[ticket]);
  const saved = stored[progressKey] || {};
  if (!files?.length) throw new Error("保存任务已结束，请从回放页重新选择文件。");
  if (transcriptions) {
    document.title = "klass · 保存课堂转录";
    field("save-note").textContent = "同名且内容一致的转录会跳过，内容不同时会另存副本。保存期间请保持此页打开。";
    field("heading").textContent = "保存课堂转录";
    const formats = [...new Set(files.map(file => file.name.split(".").pop().toUpperCase()))].join(" 和 ");
    field("hint").textContent = "将保存为 UTF-8 " + formats + "，文件名含日期、节次和课程名。部分转录会单独标明。";
    field("authorize").hidden = true;
    field("save").disabled = false;
  } else permission = { origins: [...new Set(files.map(file => new URL(file.url).origin + "/*"))] };
  for (const [index, file] of files.entries()) {
    const row = document.createElement("li");
    row.className = "file";
    const name = document.createElement("span");
    name.className = "file-name";
    name.textContent = file.name;
    file.stateLabel = document.createElement("span");
    file.stateLabel.className = "file-state";
    file.detail = document.createElement("span");
    file.detail.className = "file-detail";
    file.progress = document.createElement("progress");
    file.progress.setAttribute("aria-label", file.name + " 保存进度");
    file.again = document.createElement("button");
    file.again.type = "button";
    file.again.className = "retry-file";
    file.again.textContent = "只重试此项";
    file.again.setAttribute("aria-label", "只重试此项 " + file.name);
    file.again.addEventListener("click", () => saveBatch(lastDirectory, file));
    row.append(name, file.stateLabel, file.progress, file.detail, file.again);
    file.row = row;
    field("files").append(row);
    if (saved[index]) finishFile(file, saved[index]);
    else mark(file, "waiting");
  }
  field("pending").hidden = files.length < 2;
  if (!transcriptions) await updatePermission();
  if (files.some(file => file.done)) field("save").textContent = "选择文件夹并保存剩余文件";
  if (files.every(file => file.done)) field("save").disabled = true;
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

async function availableName(directory, { name, text }, signal) {
  const size = transcriptions ? new Blob([text]).size : 0;
  const dot = name.lastIndexOf(".");
  let candidate = name;
  for (let index = 1; ; index++) {
    signal.throwIfAborted();
    try {
      const existing = await directory.getFileHandle(candidate);
      if (transcriptions) {
        const other = await existing.getFile();
        if ((other.size === size || other.size === size + 3) && await other.text() === text) {
          return { name: candidate, same: true };
        }
      }
    }
    catch (error) {
      if (error.name === "NotFoundError") return { name: candidate };
      if (error.name !== "TypeMismatchError") throw error;
    }
    candidate = name.slice(0, dot) + ` (${index})` + name.slice(dot);
  }
}

// 只在尚未接收正文时自动重试一次，避免重新下载已经传输的大文件。
async function videoResponse(file, signal) {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      const response = await fetch(file.url, { signal, credentials: "omit", redirect: "error" });
      if (attempt || ![408, 500, 502, 503, 504].includes(response.status)) return response;
      await response.body?.cancel();
    } catch {
      signal.throwIfAborted();
      if (attempt) throw new Error("无法连接录像来源，请检查网络或重新读取本课时。");
    }
    mark(file, "saving", "暂时无法连接，正在重试…");
    await new Promise(resolve => setTimeout(resolve, 750));
  }
}

async function saveFile(directory, file, signal) {
  const result = await availableName(directory, file, signal);
  signal.throwIfAborted();
  if (result.same) return result;
  if (transcriptions) return writeFile(directory, file, result, signal);

  // 只限制无进展的时间。大文件若一直有数据到达，下载时长没有上限。
  const idle = new AbortController();
  let timer;
  const touch = () => {
    clearTimeout(timer);
    timer = setTimeout(() => idle.abort(new Error("录像传输 2 分钟无进展，已跳过，可稍后重试。")), 120_000);
  };
  touch();
  try {
    return await writeFile(directory, file, result, AbortSignal.any([signal, idle.signal]), touch);
  } catch (error) {
    if (idle.signal.aborted) throw idle.signal.reason;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function writeFile(directory, file, result, signal, touch) {
  const { name } = result;
  const response = transcriptions ? new Response("\uFEFF" + file.text) : await videoResponse(file, signal);
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    if ([401, 403, 404, 410].includes(response.status)) throw new Error("录像链接已失效或无权访问，请登录后重新读取本课时。");
    throw new Error(`录像服务未返回完整文件（HTTP ${response.status}）。`);
  }
  const mime = response.headers.get("Content-Type") || "";
  if (!transcriptions && /^(?:text\/|application\/(?:json|xml))/i.test(mime)) {
    await response.body.cancel();
    throw new Error("录像地址返回了网页或错误信息。");
  }
  touch?.();
  const total = response.headers.has("Content-Encoding") ? 0 : Number(response.headers.get("Content-Length")) || 0;
  mark(file, "saving", "正在写入文件夹…");
  let handle;
  try {
    signal.throwIfAborted();
    handle = await directory.getFileHandle(name, { create: true });
    const writer = await handle.createWritable();
    const started = performance.now();
    let received = 0;
    let lastUpdate = 0;
    const meter = new TransformStream({
      transform(chunk, output) {
        received += chunk.byteLength;
        if (performance.now() - lastUpdate > 350) {
          touch?.();
          const elapsed = (performance.now() - started) / 1000;
          const speed = received / Math.max(elapsed, 0.1);
          const details = [`已接收 ${(received / 1048576).toFixed(1)} MB`];
          if (total) {
            file.progress.max = total;
            file.progress.value = received;
            details.push(`共 ${(total / 1048576).toFixed(1)} MB`);
          }
          if (elapsed >= 1 && speed > 0) {
            details.push(speed >= 1048576 ? (speed / 1048576).toFixed(1) + " MB/s" : Math.ceil(speed / 1024) + " KB/s");
            if (total > received) {
              const seconds = Math.ceil((total - received) / speed);
              details.push(seconds < 60 ? `约剩 ${seconds} 秒` : `约剩 ${Math.ceil(seconds / 60)} 分钟`);
            }
          }
          mark(file, "saving", details.join(" · "));
          lastUpdate = performance.now();
        }
        output.enqueue(chunk);
      },
      flush() {
        if (!received) throw new Error("录像为空。");
        if (total && received !== total) throw new Error("接收的录像不完整，已取消写入。");
      },
    });
    await response.body.pipeThrough(meter).pipeTo(writer, { signal });
  } catch (error) {
    await response.body.cancel().catch(() => {});
    if (handle && (await handle.getFile().catch(() => null))?.size === 0) await directory.removeEntry(name).catch(() => {});
    throw error;
  }
  return result;
}

function finishFile(file, result) {
  if (file.done) return;
  const { name, same } = typeof result === "string" ? { name: result } : result;
  file.done = true;
  complete++;
  if (same) reused++;
  mark(file, "done", same ? `已有相同内容，已跳过「${name}」。` : name === file.name ? "" : `已另存为「${name}」。`);
  if (same) file.stateLabel.textContent = "已存在";
}

// 同一任务可能被复制到多个标签页。持锁后再核对已完成记录，避免重复写入。
async function savePending(directory, file, index, signal) {
  const saved = (await chrome.storage.session.get(progressKey))[progressKey];
  if (!saved) throw new Error("此任务已结束，请检查其他保存页或下载文件夹。");
  if (saved[index]) return finishFile(file, saved[index]);
  const result = await saveFile(directory, file, signal);
  finishFile(file, result);
  try {
    saved[index] = result;
    await chrome.storage.session.set({ [progressKey]: saved });
  } catch {
    file.detail.textContent += "进度未能记录，刷新前请核对文件。";
  }
  if (file.id) {
    const result = await chrome.runtime.sendMessage({ target: "klass-named-complete", id: file.id }).catch(() => null);
    if (!result?.ok) file.detail.textContent += "回放页队列状态未更新。";
  }
}

function setPending(enabled) {
  field("pending").setAttribute("aria-pressed", String(enabled));
  field("pending").textContent = enabled ? "显示全部" : "只看未完成";
  field("files").classList.toggle("pending", enabled);
}

field("pending").addEventListener("click", () => setPending(field("pending").getAttribute("aria-pressed") !== "true"));
field("save").addEventListener("click", () => saveBatch());
field("retry").addEventListener("click", () => saveBatch(lastDirectory));

async function saveBatch(previous, onlyFile) {
  if (active || field("save").disabled) return;
  field("save").disabled = field("retry").disabled = true;
  for (const file of files) file.again.disabled = true;
  try {
    const directory = previous || await showDirectoryPicker({ mode: "readwrite", startIn: "downloads", id: "klass-video" });
    lastDirectory = directory;
    const run = active = new AbortController();
    field("cancel").hidden = false;
    for (const [index, file] of files.entries()) {
      if (run.signal.aborted) break;
      if (file.done || (onlyFile && file !== onlyFile)) continue;
      setStatus("正在保存，请保持此标签页打开。");
      mark(file, "saving", "准备中…");
      try {
        await navigator.locks.request("klass-save-video", { signal: run.signal },
          () => savePending(directory, file, index, run.signal));
      } catch (error) {
        if (run.signal.aborted) mark(file, "stopped", "可在原文件夹重试，或另选文件夹。");
        else mark(file, "failed", error.message);
      }
    }
    const note = reused ? `其中 ${reused} 项已有相同内容。` : "";
    setStatus(`已保存 ${complete} / ${files.length} 项。${note}${complete < files.length ? "可以重试剩余项目。" : "可以关闭此页。"}`,
      complete === files.length ? "ok" : complete ? "warn" : "error");
    if (complete === files.length) {
      setPending(false);
      field("pending").hidden = true;
      field("save").textContent = "保存完成";
      lastDirectory = null;
      await chrome.storage.session.remove([ticket, progressKey]);
    } else field("save").textContent = "另选文件夹保存剩余文件";
  } catch (error) {
    if (error.name !== "AbortError") setStatus(error.message, "error");
  } finally {
    active = null;
    field("cancel").hidden = true;
    field("save").disabled = complete === files.length;
    field("retry").hidden = !lastDirectory;
    field("retry").disabled = false;
    for (const file of files) file.again.disabled = false;
  }
}
field("cancel").addEventListener("click", () => active?.abort());
void readBatch().catch(error => setStatus(error.message, "error"));
