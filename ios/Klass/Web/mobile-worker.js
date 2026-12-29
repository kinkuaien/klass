// 单节回放、批量队列和移动端共用命名规则，按 UTF-8 字节给后缀留空间。
const replayFiles = (() => {
  function safe(value, limit = 166) {
    const clean = String(value || "").replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").trim();
    const encoder = new TextEncoder();
    let name = "";
    let bytes = 0;
    for (const char of clean) {
      bytes += encoder.encode(char).length;
      if (bytes > limit) break;
      name += char;
    }
    return name.trim();
  }

  function section(address) {
    const value = new URL(address).searchParams.get("realSection");
    return /^[1-9]\d?$/.test(value) ? value : "";
  }

  function title({ course, date, section }) {
    const match = typeof date === "string" && date.trim().match(/^(\d{1,2})\s*月\s*(\d{1,2})\s*日$/);
    const month = Number(match?.[1]);
    const day = Number(match?.[2]);
    if (!match || month < 1 || month > 12 || day < 1 || day > new Date(2024, month, 0).getDate()) {
      throw new Error("请填写有效的上课日期，例如 11 月 27 日。");
    }
    if (!/^[1-9]\d?$/.test(section)) throw new Error("无法确认这节课的节次。");
    return month + " 月 " + day + " 日 第 " + section + " 节 " + (safe(course) || "课程");
  }

  function transcript(stem, partial, text, duration) {
    return { name: stem + (partial ? "_部分转录.txt" : "_转录.txt"), text, duration };
  }

  function stamp(ms) {
    const two = n => String(Math.floor(n)).padStart(2, "0");
    return two(ms / 3600000) + ":" + two(ms / 60000 % 60) + ":" + two(ms / 1000 % 60) +
      "," + String(ms % 1000).padStart(3, "0");
  }

  // 原站只标每段开始时间。相同秒的片段合并，末句在没有可靠时长时保留五秒。
  function subtitle(file) {
    const cues = [];
    for (const row of file.text.split(/\r?\n/)) {
      const match = row.match(/^\[((?:\d{1,3}:)?[0-5]?\d:[0-5]\d)\]\s+(.+)$/);
      if (!match) continue;
      const start = match[1].split(":").reduce((n, v) => n * 60 + Number(v), 0) * 1000;
      const last = cues.at(-1);
      if (last && start < last.start) throw new Error("时间戳顺序有误，请先导出 TXT 核对。");
      if (last && start === last.start) last.text += " " + match[2];
      else cues.push({ start, text: match[2] });
    }
    if (!cues.length) throw new Error("未找到可用的字幕时间戳。");
    const duration = Math.round(file.duration * 1000);
    const text = cues.map(({ start, text }, i) => {
      const end = cues[i + 1]?.start ?? (Number.isFinite(duration) && duration > start ? duration : start + 5000);
      return (i + 1) + "\r\n" + stamp(start) + " --> " + stamp(end) + "\r\n" + text + "\r\n";
    }).join("\r\n");
    return { name: file.name.replace(/\.txt$/i, ".srt"), text };
  }

  return { safe, section, title, transcript, subtitle };
})();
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
      if (typeof name !== "string" || /[/\\\x00-\x1f]/.test(name) || !(/\.(txt|srt)$/i.test(name)) ||
          typeof text !== "string" || !text.trim()) throw new Error("转录数据格式有误。");
      return { name, text };
    });
  }
  return klassNative("files", { files });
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

