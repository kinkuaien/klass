const replayMaterials = (() => {
  const roles = [
    ["教师画面", /教师|老师|讲台|(?:^|[\W_])(?:teacher|lecturer)(?:[\W_]|$)/i],
    ["屏幕画面", /屏幕|投影|课件|(?:^|[\W_])(?:screen|slides?|ppt|presentation)(?:[\W_]|$)/i],
    ["学生画面", /学生|(?:^|[\W_])(?:student|audience)(?:[\W_]|$)/i],
  ];
  const mediaExtension = /\.(mp4|m4v|webm|flv|mov|m3u8|mpd)$/i;
  const extensions = new Map([["video/mp4", "mp4"], ["video/webm", "webm"],
    ["video/x-flv", "flv"], ["application/vnd.apple.mpegurl", "m3u8"], ["application/dash+xml", "mpd"]]);

  function describe(video) {
    let node = video;
    const tags = [];
    for (let depth = 0; node && depth < 4 && !node.matches(".player_box_container, .video-player, .review_student");
      depth++, node = node.parentElement) {
      for (const attribute of ["id", "class", "title", "aria-label", "data-role", "data-source", "data-channel"]) {
        tags.push(node.getAttribute(attribute) || "");
      }
    }
    return tags.join(" ");
  }

  function sources() {
    const candidates = new Map();
    const schoolVideos = [...document.querySelectorAll("#main > .review_student .player_box_container video")];
    const videos = schoolVideos.length ? schoolVideos : document.querySelectorAll(".videoReview .video-player video");
    for (const [index, video] of videos.entries()) {
      const nodes = [[video.currentSrc || video.getAttribute("src"), ""],
        ...Array.from(video.querySelectorAll("source[src]"), source => [source.src, source.type])];
      for (const [address, mime] of nodes) {
        if (!address) continue;
        const url = new URL(address, location.href);
        if (url.protocol !== "https:" || url.username || url.password || video.mediaKeys) continue;
        const extension = (url.pathname.match(mediaExtension)?.[1] || extensions.get(mime.toLowerCase()))?.toLowerCase();
        if (!extension) continue;
        const hints = describe(video) + " " + url.pathname;
        const matches = roles.filter(([, pattern]) => pattern.test(hints));
        // Yun University keeps the three camera slots in order, even before their sources load.
        const channel = schoolVideos.length && index < roles.length ? index + 1 : undefined;
        const label = channel ? roles[index][0] : matches.length === 1 ? matches[0][0] : "";
        if (!candidates.has(url.href)) candidates.set(url.href, { label, channel, url: url.href, extension });
      }
    }
    return [...candidates.values()];
  }

  const channelNames = roles.map(([name]) => name);

  // 与 worker.js 的 replayTitle 保持同一格式，用于在下载前预览文件名。
  function previewName({ course, date, label, extension }) {
    const section = new URL(location.href).searchParams.get("realSection");
    const match = typeof date === "string" && date.trim().match(/^(\d{1,2})\s*月\s*(\d{1,2})\s*日$/);
    const month = Number(match?.[1]);
    const day = Number(match?.[2]);
    if (!match || month < 1 || month > 12 || day < 1 || day > new Date(2024, month, 0).getDate() ||
      !/^[1-9]\d?$/.test(section || "")) return "";
    const name = String(course || "").replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").trim().slice(0, 72) || "课程";
    return `${month} 月 ${day} 日 第 ${section} 节 ${name}_${label}.${extension}`;
  }

  function mount({ node, button }) {
    const card = (id, title, lead) => {
      const section = node("section", "klass-card");
      section.id = "klass-" + id;
      section.dataset.section = id;
      const heading = node("h3", "", title);
      heading.id = "klass-heading-" + id;
      section.setAttribute("aria-labelledby", heading.id);
      section.append(heading);
      if (lead) section.append(node("p", "group-note", lead));
      return section;
    };
    const notice = () => {
      const element = node("p", "klass-notice");
      element.setAttribute("role", "status");
      return element;
    };
    const tone = (element, text, kind = "info") => {
      element.textContent = text;
      element.dataset.tone = text ? kind : "";
    };

    // 分路视频
    const videos = card("videos", "分路视频", "云大学堂回放按线路区分：线路 1 教师画面、线路 2 屏幕画面、线路 3 学生画面。");
    const dateLabel = node("label", "klass-field");
    dateLabel.append(node("span", "", "上课日期"));
    const dateInput = node("input");
    dateInput.type = "text";
    dateInput.placeholder = "例如 11 月 27 日";
    dateInput.setAttribute("aria-describedby", "klass-date-help");
    const dateHelp = node("small", "", "用于文件名，例如「11 月 27 日 第 3 节 数据结构_屏幕画面.mp4」。");
    dateHelp.id = "klass-date-help";
    dateLabel.append(dateInput, dateHelp);
    const list = node("ul", "klass-media");
    const preview = node("video", "klass-media-preview");
    preview.controls = true;
    preview.playsInline = true;
    preview.preload = "metadata";
    preview.hidden = true;
    const localFile = node("input");
    localFile.type = "file";
    localFile.accept = "video/*,.mp4,.flv";
    localFile.hidden = true;
    let localUrl;
    function releaseLocalVideo() {
      if (localUrl) URL.revokeObjectURL(localUrl);
      localUrl = null;
      localFile.value = "";
    }
    const selections = new Map();
    const downloads = new Map();
    const status = notice();
    const previewStatus = notice();
    preview.addEventListener("error", () => {
      if (preview.hidden) return;
      tone(previewStatus, localUrl ? "无法播放所选文件。" :
        "网页预览未能加载。可以直接下载，并在下方打开已下载的视频核对画面。", "warn");
    });
    localFile.addEventListener("change", () => {
      const file = localFile.files[0];
      if (!file) return;
      releaseLocalVideo();
      localUrl = URL.createObjectURL(file);
      showPreview(localUrl, file.name);
    });
    const videoTools = node("div", "klass-actions");
    videoTools.append(button("预览本地视频", () => localFile.click(), "quiet"),
      button("重新检测画面", detect, "quiet"));
    videos.append(dateLabel, list, preview, previewStatus, localFile, videoTools, status);
    dateInput.addEventListener("input", () => {
      for (const update of nameUpdates) update();
    });
    const nameUpdates = new Set();

    // 课件
    const slides = card("slides", "课件下载");
    const attachments = node("div", "klass-slide-attachments");
    const extract = node("div", "klass-option");
    const extractText = node("div");
    extractText.append(node("strong", "", "从屏幕录像提取 PPTX"),
      node("small", "", "在 App 内读取屏幕画面，可预览、裁剪、勾选页面后导出截图版 PPTX；也可改用本机视频。"));
    const slideStatus = notice();
    extract.append(extractText, button("打开提取工具", openSlides, "primary"));
    slides.append(node("h4", "", "老师上传的原课件"), attachments, node("h4", "", "没有原课件时"), extract, slideStatus);

    // 教辅
    const study = card("study", "教辅与习题");
    const guide = node("details", "klass-guide");
    const summary = node("summary", "", "生成教辅与课后习题");
    guide.append(summary);
    const instructions = node("p", "group-note",
      "资料来自本节语音文本和你粘贴的课件文字。题目由你自己配置的兼容 API 生成，可在下方作答、查看答案和出处，并导出 TXT。");
    const frame = node("iframe");
    frame.title = "klass 教辅与习题";
    const frameUrl = chrome.runtime.getURL("study-panel.html");
    const frameOrigin = new URL(frameUrl).origin;
    let lesson;
    const transcriptStatus = notice();
    const send = () => {
      if (!lesson || !guide.open || !frame.isConnected) return;
      const transcript = transcriptExport.current();
      frame.contentWindow?.postMessage({
        type: "klass-study-materials", id: location.pathname + location.search, title: lesson.title, transcript,
      }, frameOrigin);
      tone(transcriptStatus, transcript ? `已读取 ${transcript.split("\n").length} 段带时间戳的转录。` :
        "没有读到带时间戳的转录：请先在右栏打开「语音文本」，清空搜索并关闭纯文本；也可以直接在下方粘贴。",
      transcript ? "ok" : "warn");
    };
    const readRow = node("div", "klass-actions");
    readRow.append(button("读取当前转录", send, "quiet"), transcriptStatus);
    guide.append(instructions, readRow, frame);
    study.append(guide);
    frame.remove();
    readRow.replaceChildren(button("打开教辅与习题", () => klassNative("study", {
      title: lesson.title, transcript: transcriptExport.current(), id: lesson.address,
    }), "primary"));

    function showPreview(url, label) {
      preview.hidden = false;
      tone(previewStatus, "");
      preview.setAttribute("aria-label", label + "预览");
      if (preview.src !== url || preview.error) preview.src = url;
      preview.scrollIntoView({ block: "nearest" });
    }

    function detect() {
      list.replaceChildren();
      nameUpdates.clear();
      const candidates = sources().map(source => ({ ...source, label: source.label || selections.get(source.url) || "" }));
      attachments.replaceChildren();
      for (const link of document.querySelectorAll("#main > .review_student a[href]")) {
        const url = new URL(link.href);
        if (url.protocol !== "https:" || url.username || url.password ||
            !/\.pptx?$/i.test(url.pathname) && !/\.pptx?$/i.test(link.download)) continue;
        if (link.getClientRects().length) {
          const name = link.textContent.trim() || "老师上传的 PPT";
          const control = button("下载原课件：" + name, () => klassNative("files", { files: [{ url: url.href, name: link.download || decodeURIComponent(url.pathname.split("/").at(-1)) }] }), "quiet");
          attachments.append(control);
        }
      }
      if (!attachments.childElementCount) {
        attachments.append(node("p", "group-note", "这节回放没有显示可直接下载的 PPT 附件。附件通常在右栏「本节概要」里，打开后再点「重新检测画面」。"));
      }
      const channels = candidates.some(source => source.channel);
      tone(status, candidates.length ? (channels ? "" : "未标注的画面可先预览，再指定画面名称。")
        : "还没有检测到视频来源。等播放器加载后点「重新检测画面」。", candidates.length ? "info" : "warn");
      for (const [label] of roles) {
        const matches = candidates.filter(source => source.label === label);
        const channel = matches[0]?.channel || channelNames.indexOf(label) + 1;
        const item = node("li", "klass-feed");
        item.dataset.role = label;
        const title = node("div", "klass-feed-title");
        title.append(node("span", "klass-chip", `线路 ${channel}`), node("strong", "", label));
        if (label === "屏幕画面") title.append(node("span", "klass-chip accent", "提取课件用这一路"));
        item.append(title);
        const direct = matches.filter(source => !["m3u8", "mpd"].includes(source.extension));
        if (!direct.length) {
          item.classList.add("empty");
          item.append(node("small", "", matches.length ? "检测到分段流，暂不支持直接保存。" : "这节回放没有这一路，或尚未加载。"));
        }
        for (const source of direct) addActions(item, source, label);
        list.append(item);
      }
      for (const [index, source] of candidates.filter(source => !source.label).entries()) {
        const item = node("li", "klass-feed");
        const title = node("div", "klass-feed-title");
        title.append(node("span", "klass-chip", "未标注"), node("strong", "", `画面 ${index + 1}`));
        item.append(title);
        if (["m3u8", "mpd"].includes(source.extension)) item.append(node("small", "", "检测到分段流，暂不支持直接保存。"));
        else addActions(item, source, `画面 ${index + 1}`);
        list.append(item);
      }
    }

    async function openSlides() {
      try {
        const candidates = sources().filter(source => ["mp4", "m4v", "webm", "mov"].includes(source.extension))
          .map((source, index) => ({
            url: source.url, label: source.label || selections.get(source.url) || `第 ${index + 1} 路画面`,
          }));
        tone(slideStatus, "正在打开课件提取工具…");
        const result = await chrome.runtime.sendMessage({
          target: "klass-media", type: "open-slides", candidates, title: lesson.title,
        });
        if (!result?.ok) throw new Error(result?.error || "无法打开课件提取工具。");
        tone(slideStatus, candidates.length ? "已在 App 内打开课件提取工具。" :
          "已打开提取工具。本页没有可读取的录像，请在工具里选择本机视频。", "ok");
      } catch (error) { tone(slideStatus, error.message, "error"); }
    }

    function addActions(item, source, label) {
      const fileName = node("small", "klass-file-name");
      const updateName = () => {
        const current = lecturePicker.metadata();
        const name = source.label ? previewName({
          course: current?.course || lesson?.course, date: dateInput.value || current?.date,
          label, extension: source.extension,
        }) : "";
        fileName.textContent = name ? "保存为 " + name : source.label ? "确认上课日期和节次后显示文件名。" : "指定画面名称后才能保存。";
      };
      nameUpdates.add(updateName);
      updateName();
      const progress = notice();
      const task = downloads.get(source.url);
      if (task?.text) tone(progress, task.text, task.tone);
      const actions = node("div", "klass-actions");
      actions.append(button("预览", () => {
        releaseLocalVideo();
        showPreview(source.url, label);
      }, "quiet"));
      if (!source.label || selections.has(source.url)) {
        const select = node("select");
        select.setAttribute("aria-label", label + "的画面名称");
        select.add(new Option("指定画面名称", ""));
        for (const [name] of roles) select.add(new Option(name, name));
        select.value = selections.get(source.url) || "";
        select.addEventListener("change", () => {
          if (select.value) {
            for (const [url, name] of selections) if (name === select.value) selections.delete(url);
            selections.set(source.url, select.value);
          } else selections.delete(source.url);
          detect();
        });
        actions.append(select);
      }
      const save = button(`下载 ${source.extension.toUpperCase()}`, async () => {
        const address = lesson.address;
        const record = (text, kind) => {
          if (lesson?.address !== address) return;
          const entry = downloads.get(source.url);
          entry.text = text;
          entry.tone = kind;
          tone(entry.progress, text, kind);
        };
        try {
          if (!source.label) throw new Error("请先为这一路指定教师、学生或屏幕画面。");
          const current = lecturePicker.metadata();
          save.disabled = true;
          record("正在打开保存页…", "info");
          const result = await chrome.runtime.sendMessage({
            target: "klass-media", type: "save-named", url: source.url, extension: source.extension, label,
            course: current?.course || lesson.course, date: dateInput.value || current?.date,
          });
          if (!result?.ok) throw new Error(result?.error || "无法开始下载。");
          record("已加入 App 下载，可在右上角查看。", "ok");
        } catch (error) {
          record(error.message, "error");
        } finally {
          save.disabled = false;
        }
      }, source.label === "屏幕画面" ? "primary" : "quiet");
      actions.append(save);
      item.append(fileName, actions, progress);
      downloads.set(source.url, { ...downloads.get(source.url), progress });
    }

    return {
      sections: { videos, slides, study },
      openStudy() { guide.open = true; },
      refresh(current) {
        const changed = lesson?.title !== current?.title || lesson?.address !== location.href;
        lesson = current && { ...current, address: location.href };
        if (changed) {
          dateInput.value = current?.date || "";
          selections.clear();
          downloads.clear();
          releaseLocalVideo();
          if (preview.hasAttribute("src")) {
            preview.removeAttribute("src");
            preview.load();
          }
          preview.hidden = true;
          tone(previewStatus, "");
          tone(slideStatus, "");
        }
        if (!dateInput.value && current?.date) dateInput.value = current.date;
        for (const section of [videos, slides, study]) section.hidden = !current;
        if (!current) return;
        detect();
        if (changed) send();
      },
      close() { preview.pause(); },
    };
  }
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || message.target !== "klass-batch-source") return;
    const lesson = lecturePicker.metadata();
    if (!lesson?.course || !lesson.date) {
      reply({ items: [] });
      return;
    }
    const items = sources().filter(source => !["m3u8", "mpd"].includes(source.extension))
      .map((source, index) => ({
        ...source, label: source.label || `第 ${index + 1} 路画面`, course: lesson.course, date: lesson.date,
      }));
    reply({ items });
  });
  return { mount };
})();
