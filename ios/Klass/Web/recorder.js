const MAX_QUEUED_BYTES = 32 * 1024 * 1024;
let active = null;
let finishing = false;
let download = null;
let directoryPromise = null;

function recordingDirectory() {
  if (!directoryPromise) {
    directoryPromise = navigator.storage.getDirectory()
      .then((root) => root.getDirectoryHandle("recordings", { create: true }))
      .catch((error) => {
        directoryPromise = null;
        throw error;
      });
  }
  return directoryPromise;
}

async function removeCheckpoint(directory, name) {
  try {
    await directory.removeEntry(name + ".checkpoints");
  } catch (error) {
    if (error.name !== "NotFoundError") throw error;
  }
}

async function pendingFile() {
  const directory = await recordingDirectory();
  for await (const [name, handle] of directory.entries()) {
    if (handle.kind !== "file" || !name.endsWith(".webm")) continue;
    if ((await handle.getFile()).size) return handle;
    await removeCheckpoint(directory, name);
    await directory.removeEntry(name);
  }
  return null;
}

function recordingWriter() {
  const worker = new Worker("recording-storage.js");
  let pending;
  let broken = false;

  function fail(error) {
    broken = true;
    worker.terminate();
    pending?.(error);
  }

  worker.onmessage = ({ data }) => pending?.(data.error ? new Error(data.error) : null, data.result);
  worker.onerror = () => fail(new Error("录像写入进程意外退出"));

  return {
    call(type, fields = {}, transfer = []) {
      if (broken || pending) return Promise.reject(new Error("录像写入进程不可用"));
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => fail(new Error("等待录像写入超时")), 30000);
        pending = (error, result) => {
          clearTimeout(timeout);
          pending = null;
          if (error) reject(error);
          else resolve(result);
        };
        try {
          worker.postMessage({ type, ...fields }, transfer);
        } catch (error) {
          fail(error);
        }
      });
    },
    dispose() {
      fail(new Error("录像写入已结束"));
    },
  };
}

async function recoverIfInterrupted(directory, handle) {
  try {
    await directory.getFileHandle(handle.name + ".checkpoints");
  } catch (error) {
    if (error.name === "NotFoundError") return false;
    throw error;
  }
  const writer = recordingWriter();
  try {
    if (!(await writer.call("recover", { name: handle.name }))) {
      await removeCheckpoint(directory, handle.name);
      await directory.removeEntry(handle.name);
      throw new Error("中断前还没有完整写入的录像片段");
    }
    return true;
  } finally {
    writer.dispose();
  }
}

function fileName(title) {
  const clean = (title || "").replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim().slice(0, 70);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return `${clean || "课程录像"}-${stamp}.webm`;
}

async function send(type, fields = {}) {
  const result = await chrome.runtime.sendMessage({ target: "worker", type, ...fields });
  if (!result?.ok) throw new Error(result?.error || "扩展后台没有响应");
  return result;
}

async function showStatus(state, detail) {
  await send("status", { state, detail }).catch(console.error);
}

function stopTracks(stream) {
  stream?.getTracks().forEach((track) => track.stop());
}

function stopRecorder(recorder) {
  if (recorder.state !== "inactive") recorder.stop();
}

async function finishDownload(id, state) {
  if (download?.id !== id || download.settling) return;
  const item = download;
  item.settling = true;
  URL.revokeObjectURL(item.url);
  try {
    if (state === "complete") {
      const directory = await recordingDirectory();
      await removeCheckpoint(directory, item.name);
      await directory.removeEntry(item.name);
      await showStatus("idle");
    } else {
      await showStatus("retry", "Chrome 下载中断");
    }
  } catch (error) {
    await showStatus("retry", error.message);
  } finally {
    download = null;
  }
}

async function reconcileDownload() {
  const item = download;
  if (!item || item.settling) return;
  const result = await send("download-state", { id: item.id }).catch(() => null);
  if (result && download === item && result.state !== "in_progress") {
    await finishDownload(item.id, result.state);
  }
}

async function exportRecording(handle, captureIssue) {
  const file = await handle.getFile();
  if (!file.size) throw new Error("没有录到可保存的内容");
  const url = URL.createObjectURL(file);
  try {
    const name = captureIssue ? handle.name.replace(/\.webm$/, "-部分录制.webm") : handle.name;
    const { id } = await send("save", { url, filename: `课程录像/${name}` });
    if (!Number.isInteger(id)) throw new Error("Chrome 未返回下载任务");
    download = { id, url, name: handle.name };
    // Small downloads may finish before the onChanged message is delivered.
    await reconcileDownload();
  } catch (error) {
    URL.revokeObjectURL(url);
    await showStatus("retry", error.message);
  }
}

async function start({ streamId, title, durationMs = 0 }) {
  if (!Number.isSafeInteger(durationMs) || durationMs < 0 || durationMs > 3600000) {
    throw new Error("定时录制时长无效");
  }
  const directory = await recordingDirectory();
  const handle = await directory.getFileHandle(fileName(title), { create: true });
  let stream;
  let output;
  let writer;
  try {
    writer = recordingWriter();
    await writer.call("open", { name: handle.name });
    const constraints = { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: streamId } };
    stream = await navigator.mediaDevices.getUserMedia({ audio: constraints, video: constraints });
    output = new AudioContext();
    output.createMediaStreamSource(stream).connect(output.destination);
    await output.resume();
    const recorder = new MediaRecorder(stream, { mimeType: "video/webm" });
    let writes = Promise.resolve();
    let writeError = null;
    let captureIssue = null;
    let queuedBytes = 0;
    let queueFull = false;
    let deadline = null;
    let timer = null;
    recorder.ondataavailable = ({ data }) => {
      if (deadline !== null && Date.now() >= deadline) stopRecorder(recorder);
      if (!data.size || writeError || queueFull) return;
      if (queuedBytes && queuedBytes + data.size > MAX_QUEUED_BYTES) {
        queueFull = true;
        captureIssue = "写入速度过慢，已停止并保留已录部分";
        stopRecorder(recorder);
        return;
      }
      queuedBytes += data.size;
      writes = writes.then(async () => {
        if (!writeError) {
          const buffer = await data.arrayBuffer();
          await writer.call("append", { buffer }, [buffer]);
        }
      }).catch((error) => {
        writeError = error;
        stopRecorder(recorder);
      }).finally(() => {
        queuedBytes -= data.size;
      });
    };
    recorder.onerror = ({ error }) => {
      captureIssue = error?.message || "录像意外结束";
    };
    recorder.onstop = async () => {
      clearTimeout(timer);
      active = null;
      finishing = true;
      stopTracks(stream);
      void output.close().catch(console.error);
      await showStatus("saving", captureIssue);
      try {
        await writes;
        if (writeError) throw writeError;
        await writer.call("close");
        if (!(await handle.getFile()).size) throw new Error("没有录到可保存的内容");
        if (!captureIssue) await removeCheckpoint(directory, handle.name);
        await exportRecording(handle, captureIssue);
      } catch (error) {
        writer.dispose();
        const file = await handle.getFile().catch(() => null);
        if (file?.size) {
          await showStatus("retry", error.message);
        } else {
          await removeCheckpoint(directory, handle.name).catch(() => {});
          await directory.removeEntry(handle.name).catch(() => {});
          await showStatus("error", error.message);
        }
      } finally {
        writer.dispose();
        finishing = false;
      }
    };
    stream.getVideoTracks()[0].addEventListener("ended", () => {
      captureIssue = "录制标签页已关闭或停止共享";
      stopRecorder(recorder);
    }, { once: true });
    recorder.start(1000);
    active = recorder;
    if (durationMs) {
      deadline = Date.now() + durationMs;
      timer = setTimeout(() => stopRecorder(recorder), durationMs);
    }
    const end = deadline === null ? null : new Date(deadline).toLocaleTimeString("zh-CN");
    await showStatus("recording", end ? `预计 ${end} 自动停止并保存` : null);
  } catch (error) {
    stopTracks(stream);
    if (output) await output.close().catch(() => {});
    writer?.dispose();
    await removeCheckpoint(directory, handle.name).catch(() => {});
    await directory.removeEntry(handle.name).catch(() => {});
    throw error;
  }
}

async function state() {
  if (download && !finishing) await reconcileDownload();
  if (finishing || download) return "saving";
  if (active) return "recording";
  return await pendingFile() ? "retry" : "idle";
}

async function retry() {
  finishing = true;
  try {
    const handle = await pendingFile();
    if (!handle) {
      await showStatus("idle");
      return;
    }
    await showStatus("saving");
    const directory = await recordingDirectory();
    const interrupted = await recoverIfInterrupted(directory, handle);
    await exportRecording(handle, interrupted);
  } finally {
    finishing = false;
  }
}

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message.target !== "recorder") return;
  const handlers = {
    start: () => start(message),
    stop: async () => { if (active) stopRecorder(active); },
    status: async () => ({ state: await state() }),
    retry,
    "download-finished": () => finishDownload(message.id, message.state),
  };
  if (!Object.hasOwn(handlers, message.type)) return;
  handlers[message.type]().then(
    (result) => reply({ ok: true, ...result }),
    (error) => reply({ ok: false, error: error.message }),
  );
  return true;
});
