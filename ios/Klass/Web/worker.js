importScripts("replay-files.js", "save-tickets.js");
const recorderPage = chrome.runtime.getURL("recorder.html");
const defaultTitle = "点击录制当前回放，再点一次停止并保存";
const timedRecordings = new Map([15, 30, 45, 60].map(minutes => [`record-${minutes}`, minutes]));
let handlingClick = false;
const replayNames = new Map();
const replayQueueKey = "klassReplayQueue";
let queueOperation = Promise.resolve();

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    if (chrome.runtime.lastError) {
      console.error(chrome.runtime.lastError.message);
      return;
    }
    for (const [id, minutes] of timedRecordings) {
      chrome.contextMenus.create({
        id, title: `录制 ${minutes} 分钟后自动保存`, contexts: ["action"],
      }, () => {
        if (chrome.runtime.lastError) console.error(chrome.runtime.lastError.message);
      });
    }
    for (const [id, title] of [["viewing-settings", "回放外观设置"], ["lecture-picker", "课程与录像"]]) {
      chrome.contextMenus.create({
        id, title, contexts: ["action"], documentUrlPatterns: ["https://course.ynu.edu.cn/learn/*"],
      });
    }
  });
});

async function send(type, fields = {}) {
  const result = await chrome.runtime.sendMessage({ target: "recorder", type, ...fields });
  if (!result?.ok) throw new Error(result?.error || "录制页面没有响应");
  return result;
}

async function showStatus(state, detail) {
  const appearances = {
    idle: ["", "#315f51", defaultTitle],
    recording: ["REC", "#be3247", "录制中，点击停止并保存"],
    saving: ["…", "#315f51", "正在保存录像，请查看 Chrome 下载记录"],
    retry: ["!", "#99550c", "录像已暂存，点击重试保存"],
    error: ["!", "#be3247", "录制出错"],
  };
  const [text, color, title] = appearances[state];
  await chrome.action.setBadgeBackgroundColor({ color });
  await chrome.action.setBadgeText({ text });
  await chrome.action.setTitle({ title: detail ? `${title}。 ${detail}` : title });
}

async function ensureRecorder() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls: [recorderPage],
  });
  if (!contexts.length) {
    await chrome.offscreen.createDocument({
      url: "recorder.html",
      reasons: ["USER_MEDIA", "BLOBS"],
      justification: "Record the selected tab and export its saved WebM file",
    });
  }
}

async function handleRecordingClick(tab, durationMs = 0) {
  if (handlingClick) return;
  handlingClick = true;
  try {
    await ensureRecorder();
    const { state } = await send("status");
    if (state === "recording") {
      if (!durationMs) await send("stop");
    } else if (state === "retry") {
      await send("retry");
    } else if (state === "idle") {
      if (tab.id === undefined) throw new Error("找不到当前标签页");
      const lesson = await chrome.tabs.sendMessage(tab.id, {
        target: "viewing", type: "lesson-metadata",
      }).catch(() => null);
      const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
      await send("start", { streamId, title: lesson?.title || tab.title, durationMs });
    }
  } catch (error) {
    await showStatus("error", error.message);
  } finally {
    handlingClick = false;
  }
}

chrome.action.onClicked.addListener((tab) => handleRecordingClick(tab));
chrome.contextMenus.onClicked.addListener(({ menuItemId }, tab) => {
  if ((menuItemId === "viewing-settings" || menuItemId === "lecture-picker") && tab?.id !== undefined) {
    const type = menuItemId === "lecture-picker" ? "open-lessons" : "open";
    void chrome.tabs.sendMessage(tab.id, { target: "viewing", type }).catch(() => {});
    return;
  }
  const minutes = timedRecordings.get(menuItemId);
  if (minutes && tab?.id !== undefined) void handleRecordingClick(tab, minutes * 60000);
});

chrome.tabCapture.onStatusChanged.addListener(({ tabId, status }) => {
  void chrome.tabs.sendMessage(tabId, {
    target: "viewing", type: "capture", active: status === "pending" || status === "active",
  }).catch(() => {});
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.target === "viewing-worker" && message.type === "capture" && sender.tab?.id !== undefined) {
    chrome.tabCapture.getCapturedTabs().then((tabs) => reply(tabs.some(({ tabId, status }) =>
      tabId === sender.tab.id && (status === "pending" || status === "active")
    )), () => reply(false));
    return true;
  }
  if (message.target === "klass-media" && sender.frameId === 0 &&
      sender.url?.startsWith("https://course.ynu.edu.cn/learn/videoreview/")) {
    const operation = message.type === "status" ? replayDownloadStatus(message.id) :
      message.type === "save-named" ? openNamedDownloads([{ spec: { ...message, section: replaySection(sender.url) } }]) :
      message.type === "open-slides" ? openSlidesTool(message) :
      message.type === "transcript-scan" ? scanReplayLesson(message.url, sender, true) :
      message.type === "transcript-save" ? openSavePage(message.files, "klassText") :
      message.type === "queue-scan" ? scanReplayLesson(message.url, sender) :
      message.type?.startsWith("queue-") ? updateReplayQueue(message, sender.url) :
      saveReplayFile({ ...message, section: replaySection(sender.url) });
    operation.then(result => reply({ ok: true, ...result }), error => reply({ ok: false, error: error.message }));
    return true;
  }
  if (message.target === "klass-named-complete" &&
      sender.url?.startsWith(chrome.runtime.getURL("named-downloads.html") + "#klassSave:")) {
    updateReplayQueue({ type: "queue-remove", id: message.id }).then(
      () => reply({ ok: true }), error => reply({ ok: false, error: error.message }));
    return true;
  }
  if (message.target !== "worker" || sender.url !== recorderPage) return;
  const handlers = {
    status: () => showStatus(message.state, message.detail),
    "download-state": async () => {
      const [item] = await chrome.downloads.search({ id: message.id });
      return { state: item?.state };
    },
    save: async () => ({
      id: await chrome.downloads.download({
        url: message.url, filename: message.filename, conflictAction: "uniquify",
      }),
    }),
  };
  if (!Object.hasOwn(handlers, message.type)) return;
  handlers[message.type]().then(
    (result) => reply({ ok: true, ...result }),
    (error) => reply({ ok: false, error: error.message }),
  );
  return true;
});

async function openNamedDownloads(items) {
  const files = items.map(({ id, spec }) => {
    const { media, filename } = describeReplayFile(spec);
    return { id, url: media.href, name: filename.split("/").at(-1) };
  });
  return openSavePage(files, "klassSave");
}

async function openSavePage(files, kind) {
  if (!Array.isArray(files) || !files.length) throw new Error("没有可保存的文件。");
  if (kind === "klassText") {
    files = files.map(({ name, text }) => {
      if (typeof name !== "string" || /[/\\\x00-\x1f]/.test(name) || !(/\.(txt|srt)$/i.test(name)) ||
          typeof text !== "string" || !text.trim()) throw new Error("转录数据格式有误。");
      return { name, text };
    });
  }
  return saveTickets.open(kind + ":" + crypto.randomUUID(), files);
}

async function openSlidesTool({ title, candidates }) {
  const sources = candidates.slice(0, 12).flatMap(({ url, label }) => {
    const address = new URL(url);
    return address.protocol === "https:" && !address.username && !address.password ?
      [{ url: address.href, label: String(label).slice(0, 40) }] : [];
  });
  const ticket = "klassSlides:" + crypto.randomUUID();
  await chrome.storage.session.set({ [ticket]: { title: String(title).slice(0, 200), sources } });
  try {
    await chrome.tabs.create({ url: chrome.runtime.getURL("slides-panel.html") + "#" + ticket });
  } catch (error) {
    await chrome.storage.session.remove(ticket);
    throw error;
  }
}

chrome.downloads.onChanged.addListener(({ id, state }) => {
  if (state?.current === "complete" || state?.current === "interrupted") {
    void send("download-finished", { id, state: state.current }).catch(() => {});
  }
});

chrome.downloads.onErased.addListener((id) => {
  void send("download-finished", { id, state: "interrupted" }).catch(() => {});
});


chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  const request = item.byExtensionId === chrome.runtime.id && replayNames.get(item.url);
  if (!request) {
    suggest();
    return;
  }
  replayNames.delete(item.url);
  clearTimeout(request.timeout);
  suggest({ filename: request.filename, conflictAction: "uniquify" });
});

const replaySection = replayFiles.section;
const replayTitle = replayFiles.title;

function describeReplayFile({ url, extension, label, course, date, section }) {
  const media = new URL(url);
  if (media.protocol !== "https:" || media.username || media.password ||
      !["mp4", "m4v", "webm", "mov", "flv"].includes(extension)) {
    throw new Error("该来源不是可下载的 HTTPS 视频文件。");
  }
  if (!["教师画面", "学生画面", "屏幕画面"].includes(label) && !/^第 [1-9]\d* 路画面$/.test(label)) {
    throw new Error("请先指定画面名称。");
  }
  const lessonTitle = replayTitle({ course, date, section });
  const filename = `课程录像/${lessonTitle}_${label}.${extension}`;
  return { media, filename, lessonTitle };
}

async function saveReplayFile(spec) {
  const { media, filename } = describeReplayFile(spec);
  if (replayNames.has(media.href)) throw new Error("Chrome 正在确定这一路的文件名，请稍后再试。");
  const timeout = setTimeout(() => replayNames.delete(media.href), 120_000);
  const request = { filename, timeout };
  replayNames.set(media.href, request);
  try {
    const id = await chrome.downloads.download({ url: media.href, filename, conflictAction: "uniquify" });
    return { id, filename: filename.split("/").at(-1) };
  } catch (error) {
    clearTimeout(timeout);
    if (replayNames.get(media.href) === request) replayNames.delete(media.href);
    throw error;
  }
}

async function scanReplayLesson(address, sender, transcript = false) {
  const source = new URL(sender.url);
  const target = new URL(address);
  if (replayCourseKey(target.href) !== replayCourseKey(source.href) || target.username || target.password ||
      !/^\d{1,2}$/.test(target.searchParams.get("week")) ||
      !/^周[一二三四五六日天]$/.test(target.searchParams.get("weekDay")) ||
      !/^\d{1,2}$/.test(target.searchParams.get("realSection"))) {
    throw new Error("批量读取限于当前课程目录内的回放。");
  }
  const tab = await chrome.tabs.create({ url: target.href, active: false, windowId: sender.tab.windowId });
  try {
    async function readText() {
      const result = await chrome.tabs.sendMessage(tab.id, { target: "klass-batch-transcript" }).catch(() => null);
      if (!result?.text) return null;
      const name = replayTitle({ ...result, section: replaySection(target.href) });
      return replayFiles.transcript(name, result.partial, result.text, result.duration);
    }
    let file = null;
    let textStable = 0;
    let readyAt = -1;
    let previous = "";
    let stable = 0;
    let items = [];
    let noVideoSince = -1;
    for (let attempt = 0; attempt < (transcript ? 24 : 32); attempt++) {
      const [text, response] = await Promise.all([
        readText().catch(() => null),
        transcript || readyAt >= 0 ? null :
          chrome.tabs.sendMessage(tab.id, { target: "klass-batch-source" }).catch(() => null)
      ]);
      // 分段渲染的右栏可能先出现开头几段。比较正文而非只看段数。
      textStable = text && text.text === file?.text && text.name === file.name ? textStable + 1 : 0;
      if (text) file = text;
      const complete = textStable >= 2 && !file.name.endsWith("_部分转录.txt");
      if (transcript && (complete || textStable >= 4)) return { file };
      if (response?.items?.length) {
        items = response.items;
        const signature = JSON.stringify(items.map(item => item.url));
        stable = signature === previous ? stable + 1 : 0;
        previous = signature;
        if (items.length >= 3 || stable >= 3) readyAt = attempt;
      } else {
        stable = 0;
      }
      if (!transcript && !items.length && complete) {
        if (noVideoSince < 0) noVideoSince = attempt;
        if (attempt - noVideoSince >= 6) break;
      }
      // 视频已就绪时最多额外等待两轮，避免无字幕课程拖慢队列。
      if (readyAt >= 0 && (complete || attempt - readyAt >= 2)) break;
      await new Promise(resolve => setTimeout(resolve, 650));
    }
    if (transcript) throw new Error(file ? "语音文本仍在加载，请重试。" : "未读取到带时间戳的语音文本。");
    if (textStable < 2) file = null;
    if (!items.length && file) return { file, added: 0, videoError: "转录已就绪，未找到可下载的视频。" };
    if (!items.length) throw new Error("没有找到可下载的视频和上课日期，可能还未发布或需要登录。");
    const queue = await updateReplayQueue({ type: "queue-add", items }, target.href);
    return { ...queue, added: items.length, file };
  } finally {
    await chrome.tabs.remove(tab.id).catch(() => {});
  }
}

function replayCourseKey(address) {
  const url = new URL(address);
  return JSON.stringify([url.origin, url.pathname, ...["id", "schoolYear", "semester"].map(key => url.searchParams.get(key))]);
}

function updateReplayQueue(message, pageUrl) {
  const pending = queueOperation.then(async () => {
    const stored = await chrome.storage.session.get(replayQueueKey);
    let queue = stored[replayQueueKey] || [];
    const persist = () => chrome.storage.session.set({ [replayQueueKey]: queue });
    const course = pageUrl && replayCourseKey(pageUrl);
    const belongsToCourse = item => course && replayCourseKey(JSON.parse(item.key)[0]) === course;
    let messageText = "";
    switch (message.type) {
      case "queue-list":
        break;
      case "queue-add": {
        if (!Array.isArray(message.items) || !message.items.length) throw new Error("请先勾选要加入的视频。");
        // 只依据课程、学期和课表位置识别课时，不保留无关查询参数。
        const slot = new URL(pageUrl);
        slot.hash = "";
        const original = slot.searchParams;
        const fields = ["id", "schoolYear", "semester", "week", "weekDay", "realSection"];
        const selected = fields.filter(key => original.has(key)).map(key => [key, original.get(key)]);
        slot.search = new URLSearchParams(selected);
        const items = message.items.map(({ url, extension, label, course, date }) => {
          const spec = { url, extension, label, course, date, section: replaySection(pageUrl) };
          const { media, filename } = describeReplayFile(spec);
          const key = JSON.stringify([slot.href, media.origin, media.pathname, label]);
          return { key, spec, filename: filename.split("/").at(-1) };
        });
        const replace = new Set(items.map(item => item.spec.label));
        const merged = new Map();
        for (const entry of queue) {
          const old = new URL(JSON.parse(entry.key)[0]);
          const sameSlot = belongsToCourse(entry) && fields.every(key => old.searchParams.get(key) === slot.searchParams.get(key));
          // 同一机位可能刷新成另一个 CDN 地址。保留其他课时和未返回的机位。
          if (sameSlot && replace.has(entry.spec.label) && !items.some(item => item.key === entry.key)) continue;
          merged.set(entry.key, entry);
        }
        for (const item of items) {
          const old = merged.get(item.key);
          merged.set(item.key, { ...item, id: old?.id || crypto.randomUUID() });
        }
        queue = [...merged.values()];
        await persist();
        messageText = `已加入或更新 ${items.length} 项。`;
        break;
      }
      case "queue-remove":
        queue = queue.filter(item => item.id !== message.id || (course && !belongsToCourse(item)));
        await persist();
        break;
      case "queue-clear": {
        const before = queue.length;
        queue = queue.filter(item => !belongsToCourse(item));
        await persist();
        messageText = `已清空本课队列中的 ${before - queue.length} 项。`;
        break;
      }
      case "queue-start": {
        const selection = new Map(Array.isArray(message.selection) ?
          message.selection.map(({ id, label }) => [id, label]) : []);
        if (!selection.size) throw new Error("请勾选要下载的画面。");
        const selected = queue.filter(item => belongsToCourse(item) && selection.has(item.id)).map(item => {
          const requested = selection.get(item.id);
          const label = item.spec.label.startsWith("第 ") &&
            ["教师画面", "学生画面", "屏幕画面"].includes(requested) ? requested : item.spec.label;
          return { id: item.id, spec: { ...item.spec, label,
            section: item.spec.section || replaySection(JSON.parse(item.key)[0]) } };
        });
        if (selected.length !== selection.size) throw new Error("其他页面修改了下载队列，请刷新队列后重新选择。");
        await openNamedDownloads(selected);
        messageText = `已打开 ${selected.length} 个视频的保存页。完成后会从队列移除。`;
        break;
      }
      default:
        throw new Error("无法识别这个队列操作。");
    }
    const items = queue.filter(belongsToCourse).map(({ id, key, spec, error }) => {
      const [lessonKey] = JSON.parse(key);
      const { filename, lessonTitle } = describeReplayFile({ ...spec, section: spec.section || replaySection(lessonKey) });
      return { id, filename: filename.split("/").at(-1), error, lessonKey, lessonTitle, label: spec.label };
    });
    return { items, messageText };
  });
  queueOperation = pending.catch(() => {});
  return pending;
}

async function replayDownloadStatus(id) {
  if (!Number.isSafeInteger(id)) throw new Error("找不到该下载任务。");
  const [item] = await chrome.downloads.search({ id });
  if (!item || item.byExtensionId !== chrome.runtime.id) throw new Error("该下载任务已从 Chrome 移除。");
  return {
    state: item.state, received: item.bytesReceived, total: item.totalBytes,
    filename: item.filename.split(/[\\/]/).at(-1), error: item.error,
  };
}
