const transcriptExport = (() => {
  const panelSelector = "#main > .review_student .right_panel_container .voice_text_list";
  let controls;
  let address;

  function inspect(panel) {
    const paragraphs = panel.querySelectorAll(
      ".voice_text_list_content > .paragraph, .voice_text_list_content > .course_attach_wrapper > .paragraph"
    );
    const lines = [];
    const skipped = [];
    paragraphs.forEach((paragraph, index) => {
      const timestamp = paragraph.querySelector(":scope > .point_in")?.textContent.trim();
      const fragments = paragraph.querySelectorAll(":scope > span [slot=reference][data-id], :scope > span[slot=reference][data-id]");
      const text = [...fragments].map(fragment => fragment.textContent).join("").replace(/\s+/g, " ").trim();
      const problems = [];
      if (!timestamp || !/^(?:\d{1,2}:)?[0-5]?\d:[0-5]\d$/.test(timestamp)) problems.push("时间戳无效");
      if (!text) problems.push("缺少正文");
      if (problems.length) skipped.push(`第 ${index + 1} 段（${problems.join("、")}）`);
      else lines.push({ timestamp, text });
    });
    return { lines, skipped, total: paragraphs.length };
  }

  function format(title, { lines, skipped, total }) {
    return [
      title,
      "云大学堂语音文本",
      skipped.length ? `本页已加载 ${total} 段，已导出 ${lines.length} 段` : `本页已加载 ${total} 段`,
      ...(skipped.length ? ["未导出：" + skipped.join("、")] : []),
      "",
      lines.map(({ timestamp, text }) => "[" + timestamp + "] " + text).join("\n\n"),
      "",
    ].join("\n");
  }

  function download(title, report, type = "txt") {
    const lesson = lecturePicker.metadata();
    let stem;
    try { stem = replayFiles.title({ ...lesson, section: replayFiles.section(location.href) }); }
    catch { stem = replayFiles.safe(title) || "课堂回放"; }
    const source = replayFiles.transcript(stem, report.skipped.length > 0, format(title, report), lesson?.duration);
    const { name, text } = type === "srt" ? replayFiles.subtitle(source) : source;
    const url = URL.createObjectURL(new Blob(["\uFEFF", text], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  // 供「课程与录像」里的转录区块读取状态：缺失、被搜索或纯文本挡住、部分可用、完整。
  function state() {
    const panel = document.querySelector(panelSelector);
    if (!panel) return { state: "missing" };
    if (panel.querySelector(".voice_search_box input")?.value.trim()) return { state: "search" };
    if (panel.querySelector(".voice_search_wrapper .el-switch:is(.is-checked, [aria-checked=true])")) return { state: "plain" };
    const report = inspect(panel);
    return { state: !report.total ? "empty" : !report.lines.length ? "invalid" : report.skipped.length ? "partial" : "ready", report };
  }

  function save(report, type) {
    download(lecturePicker.metadata()?.title || "课堂回放", report, type);
  }

  function sync(show) {
    const panel = show ? document.querySelector(panelSelector) : null;
    const toolbar = panel?.querySelector(":scope > .voice_search_wrapper");
    if (controls && (address !== location.href || controls.previousElementSibling !== toolbar)) {
      controls.remove();
      controls = null;
    }
    if (controls || !toolbar) return;
    address = location.href;
    controls = document.createElement("div");
    controls.className = "klass-transcript-actions";
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "下载转录 TXT";
    button.className = "klass-transcript-download";
    button.title = "带时间戳的 UTF-8 文本，每段一行";
    const subtitle = document.createElement("button");
    subtitle.type = "button";
    subtitle.textContent = "字幕 SRT";
    subtitle.title = "下载可在播放器加载的字幕，段落结束时间按下一段估算";
    subtitle.setAttribute("aria-label", "下载字幕 SRT");
    const status = document.createElement("span");
    status.className = "klass-transcript-status";
    status.setAttribute("role", "status");
    const tone = (text, kind = "info") => { status.textContent = text; status.dataset.tone = kind; };
    const partial = document.createElement("button");
    partial.type = "button";
    partial.textContent = "仅下载可用段落";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = "取消";
    let preview;
    function clearChoice() {
      partial.hidden = cancel.hidden = true;
      preview = null;
    }
    let format = "txt";
    function prepare(type, confirmed = false) {
      format = type;
      const accepted = confirmed ? preview : null;
      clearChoice();
      if (panel.querySelector(".voice_search_box input")?.value.trim()) {
        tone("请先清空搜索，再下载转录。", "warn");
        return;
      }
      if (panel.querySelector(".voice_search_wrapper .el-switch:is(.is-checked, [aria-checked=true])")) {
        tone("请先关闭「纯文本」，以保留时间戳。", "warn");
        return;
      }
      const report = inspect(panel);
      const { total, skipped, lines } = report;
      if (!total) {
        tone("这节课还没有语音文本，或页面尚未加载完。", "warn");
        return;
      }
      const title = lecturePicker.metadata()?.title || "课堂回放";
      if (skipped.length) {
        const signature = JSON.stringify([location.href, title, type, lines, skipped]);
        if (!lines.length || signature !== accepted) {
          tone(`转录不完整：页面共 ${total} 段，可导出 ${lines.length} 段。未导出：${skipped.join("、")}。`, "warn");
          if (lines.length) {
            preview = signature;
            partial.textContent = "仅下载可用段落 " + type.toUpperCase();
            partial.hidden = cancel.hidden = false;
          }
          return;
        }
      }
      try { download(title, report, type); }
      catch (error) { return tone(error.message, "warn"); }
      tone("已下载 " + lines.length + (skipped.length ? " / " + total + " 段（部分转录）" : " 段，含时间戳"), "ok");
    }
    clearChoice();
    button.addEventListener("click", () => prepare("txt"));
    subtitle.addEventListener("click", () => prepare("srt"));
    const focusChoice = () => (format === "srt" ? subtitle : button).focus();
    partial.addEventListener("click", () => { prepare(format, true); focusChoice(); });
    cancel.addEventListener("click", () => {
      clearChoice();
      tone("已取消下载。");
      focusChoice();
    });
    const copy = document.createElement("button");
    copy.type = "button";
    copy.textContent = "复制转录";
    copy.title = "复制带时间戳的正文";
    copy.addEventListener("click", async () => {
      clearChoice();
      const result = state();
      if (result.state === "search") return tone("请先清空搜索，再复制完整转录。", "warn");
      if (result.state === "plain") return tone("请先关闭「纯文本」，以保留时间戳。", "warn");
      if (!result.report?.lines.length) return tone("暂未读到带时间戳的正文。", "warn");
      const { lines, skipped } = result.report;
      if (skipped.length && !confirm(`有 ${skipped.length} 段缺少时间戳或正文，仅复制可用的 ${lines.length} 段？`)) return;
      try {
        await navigator.clipboard.writeText(lines.map(({ timestamp, text }) => `[${timestamp}] ${text}`).join("\n"));
        tone(`已复制 ${lines.length} 段，含时间戳。`, "ok");
      } catch {
        tone("浏览器未允许复制，可改用「下载转录 TXT」。", "warn");
      }
    });
    controls.append(button, subtitle, copy, status, partial, cancel);
    toolbar.after(controls);
  }

  function current() {
    const panel = document.querySelector(panelSelector);
    if (!panel || panel.querySelector(".voice_search_box input")?.value.trim() ||
        panel.querySelector(".voice_search_wrapper .el-switch:is(.is-checked, [aria-checked=true])")) return "";
    return inspect(panel).lines.map(({ timestamp, text }) => `[${timestamp}] ${text}`).join("\n");
  }

  let requested;
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || message.target !== "klass-batch-transcript") return;
    const sidebar = document.querySelector("#main > .review_student .right_panel_container");
    const panel = sidebar?.querySelector(".voice_text_list");
    const lesson = lecturePicker.metadata();
    if (panel && lesson?.date && lesson.course &&
        !panel.querySelector(".voice_search_box input")?.value.trim() &&
        !panel.querySelector(".voice_search_wrapper .el-switch:is(.is-checked, [aria-checked=true])")) {
      const report = inspect(panel);
      if (report.lines.length) {
        reply({ course: lesson.course, date: lesson.date, count: report.lines.length, duration: lesson.duration,
          partial: Boolean(report.skipped.length), text: format(lesson.title, report) });
        return;
      }
    }
    const tab = [...sidebar?.querySelectorAll("button, [role=tab], li, div, span") || []]
      .find(element => element.childElementCount === 0 && element.textContent.trim() === "语音文本");
    if (tab && tab !== requested) {
      requested = tab;
      tab.click();
    }
    reply(null);
  });

  return { current, sync, state, save };
})();
