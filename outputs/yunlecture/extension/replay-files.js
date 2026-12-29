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
