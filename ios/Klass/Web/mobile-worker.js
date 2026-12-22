const replayQueueKey = "klassReplayQueue"; let queueOperation = Promise.resolve();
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
      if (typeof name !== "string" || /[/\\\x00-\x1f]/.test(name) || !name.endsWith(".txt") ||
          typeof text !== "string" || !text.trim()) throw new Error("转录数据格式有误。");
      return { name, text };
    });
  }
  const key = kind + ":" + crypto.randomUUID();
  await chrome.storage.session.set({ [key]: files });
  try {
    await chrome.tabs.create({ url: chrome.runtime.getURL("named-downloads.html") + "#" + key });
  } catch (error) {
    await chrome.storage.session.remove(key);
    throw error;
  }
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

function replaySection(address) {
  const number = new URL(address).searchParams.get("realSection");
  return /^[1-9]\d?$/.test(number) ? number : "";
}

function replayTitle({ course, date, section }) {
  const safe = value => String(value).replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").trim().slice(0, 72);
  const match = typeof date === "string" && date.trim().match(/^(\d{1,2})\s*月\s*(\d{1,2})\s*日$/);
  const month = Number(match?.[1]);
  const day = Number(match?.[2]);
  if (!match || month < 1 || month > 12 || day < 1 || day > new Date(2024, month, 0).getDate()) {
    throw new Error("请填写有效的上课日期，例如 11 月 27 日。");
  }
  const name = safe(course || "") || "课程";
  if (!/^[1-9]\d?$/.test(section)) throw new Error("无法确认这节课的节次。");
  return `${month} 月 ${day} 日 第 ${section} 节 ${name}`;
}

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

async function scanReplayLesson(address, sender, transcript = false) {
  const source = new URL(sender.url);
  const target = new URL(address);
  if (target.origin !== source.origin || target.pathname !== source.pathname ||
      target.searchParams.get("id") !== source.searchParams.get("id") || target.username || target.password ||
      !/^\d{1,2}$/.test(target.searchParams.get("week")) ||
      !/^周[一二三四五六日天]$/.test(target.searchParams.get("weekDay")) ||
      !/^\d{1,2}$/.test(target.searchParams.get("realSection"))) {
    throw new Error("批量读取限于当前课程目录内的回放。");
  }
  const tab = await chrome.tabs.create({ url: target.href, active: false, windowId: sender.tab.windowId });
  try {
    if (transcript) {
      for (let attempt = 0; attempt < 24; attempt++) {
        const result = await chrome.tabs.sendMessage(tab.id, { target: "klass-batch-transcript" }).catch(() => null);
        if (result?.text) {
          const name = replayTitle({ ...result, section: replaySection(target.href) });
          return { file: { name: name + (result.partial ? "_部分转录.txt" : "_转录.txt"), text: result.text } };
        }
        await new Promise(resolve => setTimeout(resolve, 650));
      }
      throw new Error("未读取到带时间戳的语音文本。");
    }
    let previous = "";
    let stable = 0;
    let items = [];
    for (let attempt = 0; attempt < 32; attempt++) {
      const response = await chrome.tabs.sendMessage(tab.id, { target: "klass-batch-source" }).catch(() => null);
      if (response?.items?.length) {
        items = response.items;
        const signature = JSON.stringify(items.map(item => item.url));
        stable = signature === previous ? stable + 1 : 0;
        previous = signature;
        if (items.length >= 3 || stable >= 3) break;
      } else {
        stable = 0;
      }
      await new Promise(resolve => setTimeout(resolve, 650));
    }
    if (!items.length) throw new Error("没有找到可下载的视频和上课日期，可能还未发布或需要登录。");
    const queue = await updateReplayQueue({ type: "queue-add", items }, target.href);
    return { ...queue, added: items.length };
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
        const items = message.items.map(({ url, extension, label, course, date }) => {
          const spec = { url, extension, label, course, date, section: replaySection(pageUrl) };
          const { media, filename } = describeReplayFile(spec);
          const key = JSON.stringify([pageUrl, media.origin, media.pathname, label]);
          return { key, spec, filename: filename.split("/").at(-1) };
        });
        const merged = new Map(queue.map(item => [item.key, item]));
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
        if (!selected.length) throw new Error("所选文件已不在队列中，请重新读取。");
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

