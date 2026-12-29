const lecturePicker = (() => {
  const catalog = "https://course.ynu.edu.cn/learn/videoreview";
  const directoryLessons = "#main > .review_student > .menu_drawer .left_menu_sufe .el-menu-item";

  function route(address = location.href) {
    try {
      const url = new URL(address, location.href);
      if (url.origin !== location.origin) return "";
      const hashPath = url.hash.startsWith("#/") ? url.hash.slice(1).split(/[?#]/, 1)[0] : "";
      const path = url.pathname.startsWith("/learn/") && hashPath
        ? (hashPath.startsWith("/learn/") ? hashPath : "/learn" + hashPath) : url.pathname;
      const match = /^\/learn\/(?:videoreview|video-review)(?:\/(.+?))?\/?$/i.exec(path);
      return match ? (match[1] ? "detail" : "catalog") : "";
    } catch {
      return "";
    }
  }

  function visible(element) {
    return element.getClientRects().length > 0 && getComputedStyle(element).visibility === "visible";
  }

  function label(element) {
    return (element?.getAttribute("title") || element?.innerText || element?.textContent || "")
      .replace(/\s+/g, " ").trim().slice(0, 200);
  }

  function firstLabel(selector) {
    for (const part of selector.split(",")) {
      for (const element of document.querySelectorAll(part)) {
        if (!visible(element)) continue;
        const title = label(element);
        if (title) return title;
      }
    }
    return "";
  }

  function sameReview(left, right) {
    const first = new URL(left, location.href);
    const second = new URL(right, location.href);
    first.searchParams.sort();
    second.searchParams.sort();
    if (!first.hash.startsWith("#/")) first.hash = "";
    if (!second.hash.startsWith("#/")) second.hash = "";
    return first.href === second.href;
  }

  function entries() {
    const results = [];
    const seen = new Set();
    const candidates = document.querySelectorAll(
      `a[href], .course_card_9[data-href], [data-lesson-title] button, button[data-lesson-title], ${directoryLessons}`
    );
    for (const candidate of candidates) {
      const directory = candidate.matches(directoryLessons);
      if ((!directory && !visible(candidate)) || candidate.disabled
        || candidate.matches(".is-disabled, [aria-disabled=true]")) continue;
      const address = (candidate.getAttribute("href") || candidate.dataset.href || "").trim();
      if (candidate.matches("a") && !address) continue;
      if (address.startsWith("#") && !address.startsWith("#/")) continue;
      if (address ? route(address) !== "detail" : route() !== "detail") continue;
      const control = candidate.classList.contains("course_card_9") ? candidate.querySelector(".course_name .title") : candidate;
      const title = control?.closest("[data-lesson-title]")?.dataset.lessonTitle || label(control);
      if (!control || !title) continue;
      if (directory && !/周[一二三四五六日天]\s*第\s*\d+\s*节/.test(title)) continue;
      const key = address ? new URL(address, location.href).href : control;
      if (seen.has(key)) continue;
      seen.add(key);
      const current = control.getAttribute("aria-current") === "true" || control.getAttribute("aria-current") === "page"
        || control.getAttribute("aria-selected") === "true"
        || (directory && control.classList.contains("is-active"))
        || Boolean(address && sameReview(address, location.href));
      let replay = address ? new URL(address, location.href).href : "";
      let weekLabel = "";
      if (directory) {
        const slot = title.match(/^(周[一二三四五六日天])\s*第\s*(\d+)\s*节/);
        const heading = label(control.closest(".el-submenu")?.querySelector(":scope > .el-submenu__title"));
        const week = heading.match(/^第\s*(\d+)\s*周/);
        if (week) weekLabel = `第${week[1]}周`;
        if (slot && week) {
          const url = new URL(location.href);
          url.searchParams.set("week", week[1]);
          url.searchParams.set("weekDay", slot[1]);
          url.searchParams.set("realSection", slot[2]);
          replay = url.href;
        }
      }
      results.push({ title, control, current, directory, replay, weekLabel });
    }
    return results;
  }

  function lessonDate() {
    const { searchParams } = new URL(location.href);
    const week = searchParams.get("week");
    const day = searchParams.get("weekDay");
    const section = searchParams.get("realSection");
    const candidates = [...document.querySelectorAll(directoryLessons)];
    const active = candidates.find(item => item.classList.contains("is-active"));
    const matches = candidates.filter(item => {
      const group = item.closest(".el-submenu");
      const heading = label(group?.querySelector(":scope > .el-submenu__title"));
      return /^\d+$/.test(week) && /^\d+$/.test(section) && /^周[一二三四五六日天]$/.test(day) &&
        new RegExp(`^第\\s*${week}\\s*周`).test(heading) && new RegExp(`^${day}\\s*第\\s*${section}\\s*节`).test(label(item));
    });
    const text = label(matches[0] || active);
    const date = text.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
    return date ? `${Number(date[1])} 月 ${Number(date[2])} 日` : "";
  }

  function metadata() {
    if (route() !== "detail") return null;
    let course = firstLabel("[data-course-title], .course_name .title, .course-name, .course-title, .courseName, main h1, h1");
    let lesson = firstLabel("[data-current-lesson], .chapter-list [aria-current=true], .chapter-list [aria-current=page], .play-list [aria-selected=true], .lesson-title, .video-title, .record-title");
    if (document.querySelector("#main > .review_student")) {
      const schoolTitle = document.title.split(/\s*[-－–|]\s*云大学堂/)[0].trim();
      course = schoolTitle || course;
      const { searchParams } = new URL(location.href);
      const week = searchParams.get("week");
      const day = searchParams.get("weekDay");
      const section = searchParams.get("realSection");
      if (/^\d{1,2}$/.test(week) && /^周[一二三四五六日天]$/.test(day) && /^\d{1,2}$/.test(section)) {
        lesson = `第${week}周 ${day} 第${section}节`;
      } else if (!lesson) {
        lesson = label(document.querySelector(`${directoryLessons}.is-active`));
      }
    }
    const title = [...new Set([course, lesson].filter(Boolean))].join(" - ");
    const identity = { title, course, date: lessonDate() };
    const videos = [...document.querySelectorAll("video")].filter(visible);
    videos.sort((left, right) => right.clientWidth * right.clientHeight - left.clientWidth * left.clientHeight);
    const video = videos[0];
    if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return identity;
    return {
      ...identity, duration: video.duration,
      remaining: Math.floor(Math.max(0, video.duration - video.currentTime) / Math.max(0.1, video.playbackRate)),
    };
  }

  function downloadLink() {
    if (route() !== "detail") return null;
    return [...document.querySelectorAll("a[href]")].find(link => {
      if (!visible(link) || link.getAttribute("aria-disabled") === "true") return false;
      let address;
      try { address = new URL(link.href); } catch { return false; }
      if (address.protocol !== "https:" || address.username || address.password) return false;
      if (sameReview(address, location.href)) return false;
      const explicit = /(?:下载|保存).{0,6}(?:录像|回放|视频)|(?:录像|回放|视频).{0,6}下载/i.test(label(link));
      const media = /\.(?:mp4|webm|mov|mkv|m4v)$/i.test(address.pathname);
      return explicit || (link.hasAttribute("download") && media);
    }) || null;
  }

  function mount({ node, button }) {
    const dialog = node("dialog", "settings lesson-picker");
    dialog.setAttribute("aria-labelledby", "lecture-picker-title");
    const heading = node("header", "settings-header");
    const titleBlock = node("div", "title-block");
    const title = node("h2", "", "课程与录像");
    title.id = "lecture-picker-title";
    title.tabIndex = -1;
    const subtitle = node("p", "subtitle");
    titleBlock.append(title, subtitle);
    heading.append(titleBlock, button("关闭课程与录像", () => dialog.close(), "icon-button", "close"));
    const jump = node("nav", "klass-jump");
    jump.setAttribute("aria-label", "课程与录像分区");
    const content = node("div", "settings-content");
    content.tabIndex = -1;
    const tone = (element, text, kind = "info") => {
      element.textContent = text;
      element.dataset.tone = text ? kind : "";
    };
    const notice = () => {
      const element = node("p", "klass-notice");
      element.setAttribute("role", "status");
      return element;
    };
    const card = (id, text) => {
      const section = node("section", "klass-card");
      section.id = "klass-" + id;
      section.dataset.section = id;
      const label = node("h3", "", text);
      label.id = "klass-heading-" + id;
      section.setAttribute("aria-labelledby", label.id);
      section.append(label);
      return section;
    };
    const step = (number, text) => {
      const block = node("div", "klass-step");
      const label = node("h4", "");
      label.append(node("span", "klass-step-number", String(number)), document.createTextNode(text));
      block.append(label);
      return block;
    };

    // 本节
    const info = card("info", "本节回放");
    const materials = replayMaterials.mount({ node, button });

    // 转录
    const transcript = card("transcript", "语音转录");
    transcript.append(node("p", "group-note", "TXT 保留段落时间戳。SRT 可与本地录像一起播放，结束时间按下一段起点估算，末段取录像结尾或延续 5 秒。"));
    const transcriptStatus = notice();
    const transcriptActions = node("div", "klass-actions");
    let partialReady = false;
    const openPanel = button("在右栏打开语音文本", () => {
      dialog.close();
      const sidebar = document.querySelector("#main > .review_student .right_panel_container");
      const tab = [...sidebar?.querySelectorAll(".tab-item, [role=tab], button, li, span, div") || []]
        .find(item => item.childElementCount === 0 && item.textContent.trim() === "语音文本");
      tab?.click();
      sidebar?.scrollIntoView({ block: "nearest" });
    }, "quiet");
    function exportTranscript(type) {
      const result = transcriptExport.state();
      if (result.state === "partial") {
        const signature = JSON.stringify([location.href, type, result.report]);
        if (partialReady !== signature) {
          partialReady = signature;
          renderTranscript();
          return;
        }
      }
      if (!["ready", "partial"].includes(result.state)) return renderTranscript();
      try {
        transcriptExport.save(result.report, type);
        partialReady = false;
        renderTranscript();
        tone(transcriptStatus, `已导出 ${result.report.lines.length} 段 ${type.toUpperCase()}${result.state === "partial" ? "（部分转录）" : ""}。`, "ok");
      } catch (error) { tone(transcriptStatus, error.message, "error"); }
    }
    const saveTranscript = button("下载本节转录 TXT", () => exportTranscript("txt"), "primary");
    const saveSubtitle = button("下载本节字幕 SRT", () => exportTranscript("srt"), "quiet");
    transcriptActions.append(saveTranscript, saveSubtitle, openPanel);
    transcript.append(transcriptActions, transcriptStatus);

    function renderTranscript() {
      const result = transcriptExport.state();
      const confirmType = result.state === "partial" && ["txt", "srt"].find(type =>
        partialReady === JSON.stringify([location.href, type, result.report]));
      if (!confirmType) partialReady = false;
      const messages = {
        missing: ["还没有读到语音文本。先点「在右栏打开语音文本」，等文字出现后再回来下载。", "warn"],
        search: ["右栏的语音文本正在搜索，只显示部分段落。清空搜索后再下载。", "warn"],
        plain: ["右栏开着「纯文本」，时间戳被隐藏。关闭纯文本后再下载。", "warn"],
        empty: ["这节课暂时没有语音文本，可能还在生成，稍后再试。", "warn"],
        invalid: ["语音文本缺少有效时间戳或正文，暂时无法导出。", "error"],
      };
      saveSubtitle.disabled = saveTranscript.disabled = !["ready", "partial"].includes(result.state);
      saveTranscript.textContent = "下载本节转录 TXT";
      saveSubtitle.textContent = "下载本节字幕 SRT";
      if (messages[result.state]) {
        tone(transcriptStatus, ...messages[result.state]);
        return;
      }
      const { lines, skipped, total } = result.report;
      if (result.state === "partial") {
        tone(transcriptStatus, `转录不完整：共 ${total} 段，可导出 ${lines.length} 段。未导出：${skipped.join("、")}。` +
          (partialReady ? " 再点一次下载可用段落。" : ""), "warn");
        if (confirmType) (confirmType === "txt" ? saveTranscript : saveSubtitle).textContent =
          `下载可用的 ${lines.length} 段 ${confirmType.toUpperCase()}`;
        return;
      }
      tone(transcriptStatus, `已读到 ${total} 段，全部带时间戳。`, "ok");
    }

    // 多节批量
    const batch = card("multi", "批量下载多节课");
    batch.setAttribute("aria-label", "批量下载多节课");
    const batchLead = node("p", "group-note", "三步完成：勾选课时 → 读取视频或转录 → 在队列里挑画面并保存。队列只属于当前课程，换一节课也会保留。");
    const chosen = new Set();
    const transcripts = new Map();
    const videoChoices = new Map();
    let queuedVideos = [];
    let selectionPage = "";
    let scanning = false;
    let stopRequested = false;
    let failedAddresses = [];
    let retryText = false;
    let generation = 0;
    let submitting = false;
    const batchStatus = notice();
    const queueStatus = notice();
    const queueList = node("ul", "klass-queue");
    const batchRequest = async (type, values = {}) => {
      const address = location.href;
      const result = await chrome.runtime.sendMessage({ target: "klass-media", type, ...values });
      if (address !== location.href) throw new Error("已切换课时，请重新打开课程与录像。");
      if (!result?.ok) throw new Error(result?.error || "批量下载服务未响应。");
      return result;
    };
    const selectFiltered = button("选择筛选结果", () => {
      for (const row of filteredLessons()) if (row.replay) chosen.add(row.replay);
      renderList();
    }, "quiet");
    const clear = button("取消全部选择", () => { chosen.clear(); renderList(); }, "quiet");
    const collect = button("读取所选课时", () => collectLessons(false), "primary");
    const format = node("select", "klass-format");
    format.setAttribute("aria-label", "批量转录格式");
    format.add(new Option("转录 TXT", "txt"));
    format.add(new Option("字幕 SRT", "srt"));
    format.add(new Option("TXT + SRT", "both"));
    format.addEventListener("change", syncLessonSelection);
    const collectText = button("批量下载转录 TXT", () => collectLessons(true), "quiet");
    const stopScan = button("读完本节后停止", () => {
      stopRequested = true;
      stopScan.disabled = true;
      stopScan.textContent = "正在完成本节…";
    }, "quiet");
    const retryScan = button("重试失败课时", () => collectLessons(retryText, failedAddresses), "quiet");
    const scanProgress = node("progress", "klass-progress");
    scanProgress.setAttribute("aria-label", "读取课时进度");
    const startBatch = button("下载队列中的视频", async () => {
      generation++;
      submitting = true;
      showQueue({ items: queuedVideos });
      tone(queueStatus, "正在加入 App 下载…");
      try {
        const result = await batchRequest("queue-start", { selection: queuedVideos
          .filter(item => videoChoices.get(item.id).checked)
          .map(item => ({ id: item.id, label: videoChoices.get(item.id).label })) });
        showQueue(result);
        tone(queueStatus, result.messageText + " 已加入 App 下载，可在右上角「下载」查看进度。", "ok");
      } catch (error) {
        tone(queueStatus, error.message, "error");
      } finally {
        submitting = false;
        showQueue({ items: queuedVideos });
      }
    }, "primary");
    const presets = ["屏幕画面", "教师画面", "学生画面", "全部画面", "全不选"].map(label => {
      const control = button(label, () => {
        for (const choice of videoChoices.values()) {
          choice.checked = label === "全部画面" || choice.label === label;
        }
        showQueue({ items: queuedVideos });
      }, "quiet");
      if (label.endsWith("画面") && label !== "全部画面") control.setAttribute("aria-label", "仅勾选所有" + label);
      return { label, control };
    });
    const clearQueue = button("清空本课队列", async () => {
      if (!confirm("清空当前课程队列里的全部视频？其他课程的队列不受影响。")) return;
      generation++;
      submitting = true;
      showQueue({ items: queuedVideos });
      try {
        const result = await batchRequest("queue-clear");
        transcripts.clear();
        renderList();
        showQueue(result);
        tone(queueStatus, result.messageText, "ok");
      } catch (error) {
        tone(queueStatus, error.message, "error");
      } finally {
        submitting = false;
        showQueue({ items: queuedVideos });
      }
    }, "quiet");
    clearQueue.setAttribute("aria-label", "清空本课队列（只影响当前课程）");
    startBatch.disabled = true;
    const search = node("input");
    search.type = "search";
    search.placeholder = "搜索当前页的课程或课时";
    search.setAttribute("aria-label", search.placeholder);
    const selectionBar = node("div", "klass-selection");
    const week = node("select", "klass-format");
    week.setAttribute("aria-label", "按周筛选课时");
    week.addEventListener("change", renderList);
    const filters = node("div", "klass-lesson-filters");
    filters.append(search, week);
    const allLabel = node("label", "klass-check");
    const all = node("input");
    all.type = "checkbox";
    allLabel.append(all, document.createTextNode("全选课时"));
    const selectionCount = node("span", "klass-count");
    selectionCount.setAttribute("aria-live", "polite");
    selectionBar.append(allLabel, selectionCount, selectFiltered, clear);
    all.addEventListener("change", () => {
      chosen.clear();
      if (all.checked) for (const address of selectableLessons()) chosen.add(address);
      renderList();
    });
    const list = node("ul", "lesson-options");
    const empty = node("p", "group-note");
    const stepOne = step(1, "勾选课时");
    stepOne.append(filters, selectionBar, list, empty);
    const stepTwo = step(2, "读取所选课时");
    const readActions = node("div", "klass-actions");
    const exportGroup = node("div", "klass-export-group");
    exportGroup.append(format, collectText);
    readActions.append(collect, exportGroup, stopScan, retryScan);
    const textHint = node("p", "group-note");
    stepTwo.append(textHint,
      readActions, scanProgress, batchStatus);
    const stepThree = step(3, "挑选画面并保存");
    const queueHint = node("p", "group-note", "默认勾选线路 2（屏幕画面）。来源未标注时可在下拉框改成教师、屏幕或学生画面。");
    const queueTools = node("div", "klass-actions");
    queueTools.append(...presets.map(item => item.control), clearQueue);
    const queueEmpty = node("p", "klass-empty", "队列为空。完成第 2 步后，读取到的视频会出现在这里。");
    function jumpToStep(step) {
      const heading = step.querySelector("h4");
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
      content.scrollTop += heading.getBoundingClientRect().top - content.getBoundingClientRect().top - 10;
      markJump();
    }
    const viewQueue = button("查看队列", () => jumpToStep(stepThree), "quiet");
    viewQueue.hidden = true;
    readActions.append(viewQueue);
    const commit = node("div", "klass-actions klass-queue-commit");
    commit.append(startBatch, button("返回选课", () => jumpToStep(stepOne), "quiet"));
    stepThree.append(queueHint, queueTools, commit, queueStatus, queueList, queueEmpty);
    batch.append(batchLead, stepOne, stepTwo, stepThree);

    const footer = node("footer", "settings-footer");
    footer.append(
      button("重新读取本页", refresh, "quiet"),
      button("打开在线课堂", () => location.assign(catalog), "primary"),
    );
    const sections = [
      ["info", "本节", info], ["videos", "分路视频", materials.sections.videos], ["slides", "课件", materials.sections.slides],
      ["transcript", "转录", transcript], ["study", "教辅", materials.sections.study], ["multi", "多节批量", batch],
    ];
    const jumpButtons = new Map();
    for (const [key, text, section] of sections) {
      const control = button(text, () => show(key), "klass-jump-item");
      control.setAttribute("aria-controls", section.id);
      jumpButtons.set(key, control);
      jump.append(control);
      content.append(section);
    }
    dialog.append(heading, jump, content, footer);
    dialog.addEventListener("close", () => {
      partialReady = false;
      materials.close();
    });
    content.addEventListener("scroll", markJump, { passive: true });
    let available = [];

    function show(key) {
      const section = sections.find(([name]) => name === key)?.[2];
      if (!section || section.hidden) return;
      if (key === "study") materials.openStudy();
      content.scrollTop = section.offsetTop - content.offsetTop - 8;
      const label = section.querySelector("h3");
      label.tabIndex = -1;
      label.focus({ preventScroll: true });
      markJump();
    }

    function markJump() {
      let active = sections.find(([, , section]) => !section.hidden)?.[0];
      for (const [key, , section] of sections) {
        if (!section.hidden && section.offsetTop - content.offsetTop - 24 <= content.scrollTop) active = key;
      }
      if (content.scrollTop + content.clientHeight >= content.scrollHeight - 4) {
        active = sections.filter(([, , section]) => !section.hidden).at(-1)?.[0] || active;
      }
      for (const [key, control] of jumpButtons) {
        control.hidden = sections.find(([name]) => name === key)[2].hidden;
        if (key === active) control.setAttribute("aria-current", "true");
        else control.removeAttribute("aria-current");
      }
    }

    function time(seconds) {
      const minutes = Math.floor(seconds / 60);
      return minutes ? `${minutes} 分 ${Math.floor(seconds % 60)} 秒` : `${Math.floor(seconds)} 秒`;
    }

    function filteredLessons() {
      const terms = search.value.toLocaleLowerCase().trim().split(/\s+/);
      return available.filter(row => {
        const text = (row.weekLabel + row.title).toLocaleLowerCase().replace(/\s+/g, "");
        return (!week.value || row.weekLabel === week.value) && terms.every(term => text.includes(term));
      });
    }

    function selectableLessons() {
      return new Set(available.map(row => row.replay).filter(Boolean));
    }

    function syncLessonSelection() {
      const addresses = selectableLessons();
      const count = [...addresses].filter(address => chosen.has(address)).length;
      all.checked = addresses.size > 0 && count === addresses.size;
      all.indeterminate = count > 0 && !all.checked;
      all.disabled = scanning || submitting || !addresses.size;
      clear.disabled = scanning || submitting || !count;
      selectFiltered.hidden = !search.value.trim() && !week.value;
      selectFiltered.disabled = scanning || submitting ||
        !filteredLessons().some(row => row.replay && !chosen.has(row.replay));
      selectionCount.textContent = `已选 ${count} / ${addresses.size} 节`;
      collect.disabled = scanning || submitting || !count;
      format.disabled = scanning || submitting;
      collectText.disabled = collect.disabled;
      stopScan.hidden = scanProgress.hidden = !scanning;
      retryScan.hidden = scanning || !failedAddresses.length;
      retryScan.disabled = submitting;
      retryScan.textContent = `重试失败课时（${failedAddresses.length}）`;
      collect.textContent = count ? `读取所选课时（${count}）` : "读取所选课时";
      const ready = [...chosen].filter(url => transcripts.has(url)).length;
      const type = format.value === "srt" ? "字幕 SRT" : format.value === "both" ? " TXT + SRT" : "转录 TXT";
      textHint.textContent = ready ? `转录已就绪 ${ready} / ${count} 节，${ready === count ? "可直接保存" + type + "。" : "仅需补读 " + (count - ready) + " 节。"}` :
        "读取课时会同时获取视频和转录。只需转录或字幕时，可直接选择格式并批量下载。";
      collectText.textContent = "批量下载" + type + (count ? `（${count}）` : "");
    }

    function renderList() {
      list.replaceChildren();
      const rows = filteredLessons();
      syncLessonSelection();
      for (const { title: name, control, current, directory, replay, weekLabel } of rows) {
        const item = node("li", "lesson-row");
        const action = button(name, () => {
          if (!control.isConnected || (!directory && !visible(control))) {
            refresh();
            return;
          }
          dialog.close();
          control.click();
        }, "lesson-option");
        action.disabled = current || scanning || submitting;
        if (weekLabel) action.prepend(node("span", "klass-chip", weekLabel));
        if (current) {
          action.setAttribute("aria-current", "true");
          action.append(node("span", "klass-chip accent", "正在播放"));
        } else action.title = "切换到这节课";
        if (route() === "detail" && replay) {
          const check = node("input");
          check.type = "checkbox";
          check.checked = chosen.has(replay);
          check.disabled = scanning || submitting;
          check.setAttribute("aria-label", `选择 ${name}`);
          check.addEventListener("change", () => {
            if (check.checked) chosen.add(replay);
            else chosen.delete(replay);
            item.classList.toggle("chosen", check.checked);
            syncLessonSelection();
          });
          item.classList.toggle("chosen", check.checked);
          item.append(check);
        }
        item.append(action);
        if (replay && transcripts.has(replay)) item.append(node("span", "klass-chip accent", "转录就绪"));
        if (failedAddresses.includes(replay)) item.append(node("span", "klass-chip warn", "读取失败"));
        list.append(item);
      }
      empty.textContent = rows.length ? "" : search.value.trim() ? "本页没有匹配项。" : route() === "detail"
        ? "左侧目录里还没有可选的课时。展开目录后点「重新读取本页」。" : "本页暂无可选课程。可先使用网站的筛选或翻页，再重新读取。";
    }

    function showQueue({ items }) {
      queuedVideos = items;
      viewQueue.hidden = commit.hidden = !items.length;
      viewQueue.textContent = `查看队列（${items.length}）`;
      queueList.replaceChildren();
      const currentIds = new Set(items.map(item => item.id));
      for (const id of videoChoices.keys()) if (!currentIds.has(id)) videoChoices.delete(id);
      const groups = new Map();
      for (const item of items) {
        if (!videoChoices.has(item.id)) {
          videoChoices.set(item.id, { checked: item.label === "屏幕画面", label: item.label });
        }
        const choice = videoChoices.get(item.id);
        let group = groups.get(item.lessonKey);
        if (!group) {
          group = node("fieldset", "klass-batch-group");
          group.append(node("legend", "", item.lessonTitle));
          const section = node("li");
          section.append(group);
          queueList.append(section);
          groups.set(item.lessonKey, group);
        }
        const row = node("div", "klass-queue-row");
        row.classList.toggle("chosen", choice.checked);
        const check = node("input");
        check.type = "checkbox";
        check.checked = choice.checked;
        check.disabled = scanning || submitting;
        check.setAttribute("aria-label", `下载 ${item.lessonTitle} ${choice.label}`);
        check.addEventListener("change", () => {
          choice.checked = check.checked;
          row.classList.toggle("chosen", check.checked);
          updateDownloadCount();
        });
        const name = node("span", "klass-queue-label", choice.label);
        const file = node("small", "klass-file-name", fileFor(item, choice.label));
        if (item.label.startsWith("第 ")) {
          const role = node("select");
          role.disabled = scanning || submitting;
          role.setAttribute("aria-label", `${item.lessonTitle} ${item.label}的画面类型`);
          for (const label of [item.label, "教师画面", "学生画面", "屏幕画面"]) role.add(new Option(label, label));
          role.value = choice.label;
          role.addEventListener("change", () => {
            choice.label = role.value;
            if (choice.label === "屏幕画面") check.checked = choice.checked = true;
            row.classList.toggle("chosen", check.checked);
            check.setAttribute("aria-label", `下载 ${item.lessonTitle} ${choice.label}`);
            file.textContent = fileFor(item, choice.label);
            updateDownloadCount();
          });
          row.append(check, role);
        } else row.append(check, name);
        const remove = button("移除", async () => {
          generation++;
          try { showQueue(await batchRequest("queue-remove", { id: item.id })); }
          catch (error) { tone(queueStatus, error.message, "error"); }
        }, "quiet small");
        remove.disabled = scanning || submitting;
        remove.setAttribute("aria-label", `移除 ${item.filename}`);
        row.append(remove, file);
        if (item.error) row.append(node("small", "klass-row-error", item.error));
        group.append(row);
      }
      queueEmpty.hidden = items.length > 0;
      clearQueue.disabled = !items.length || scanning || submitting;
      syncLessonSelection();
      updateDownloadCount();
    }

    // 队列里的文件名来自后台（worker.js），换画面时只替换末尾的画面名称。
    function fileFor(item, label) {
      return item.filename.replace(/_[^_]+(\.[a-z0-9]+)$/i, `_${label}$1`);
    }

    function updateDownloadCount() {
      const count = queuedVideos.filter(item => videoChoices.get(item.id)?.checked).length;
      for (const { label, control } of presets) {
        const matching = queuedVideos.filter(item => label === "全部画面" || videoChoices.get(item.id)?.label === label);
        const selected = matching.every(item => videoChoices.get(item.id).checked);
        control.disabled = scanning || submitting || !queuedVideos.length || (!matching.length && label !== "全不选");
        control.setAttribute("aria-pressed", String(!control.disabled && selected && count === matching.length));
      }
      startBatch.disabled = !count || scanning || submitting;
      startBatch.textContent = count ? `下载已勾选的 ${count} 个视频` : "下载已勾选的视频";
    }

    async function collectLessons(transcriptOnly, requested = [...chosen]) {
      if (scanning || submitting) return;
      const run = ++generation;
      const selectionAddress = location.href;
      const lessons = new Map(available.map(item => [item.replay, item.title]));
      const addresses = [...lessons.keys()].filter(url => url && requested.includes(url));
      const output = format.value;
      failedAddresses = [];
      retryText = transcriptOnly;
      stopRequested = false;
      stopScan.disabled = false;
      stopScan.textContent = "读完本节后停止";
      scanProgress.max = addresses.length || 1;
      scanProgress.value = 0;
      scanning = true;
      renderList();
      showQueue({ items: queuedVideos });
      const failures = [];
      const files = [];
      let collected = 0;
      for (const [index, url] of addresses.entries()) {
        if (run !== generation) return;
        if (stopRequested || location.href !== selectionAddress) break;
        tone(batchStatus, `正在读取 ${index + 1} / ${addresses.length} · ${lessons.get(url)}`);
        try {
          const cached = transcriptOnly && transcripts.get(url);
          const result = cached ? { file: cached } :
            await batchRequest(transcriptOnly ? "transcript-scan" : "queue-scan", { url });
          if (run !== generation) return;
          if (result.file?.text && !result.file.name.endsWith("_部分转录.txt")) transcripts.set(url, result.file);
          if (result.videoError) throw new Error(result.videoError);
          if (transcriptOnly) {
            const subtitle = output !== "txt" && replayFiles.subtitle(result.file);
            const group = output === "srt" ? [subtitle] : output === "both" ? [result.file, subtitle] : [result.file];
            files.push(group);
          }
          else {
            collected += result.added;
            queuedVideos = result.items;
          }
        } catch (error) {
          if (run !== generation) return;
          failedAddresses.push(url);
          failures.push(`${lessons.get(url)}：${error.message}`);
        }
        scanProgress.value = index + 1;
      }
      if (location.href !== selectionAddress) {
        scanning = false;
        showQueue({ items: queuedVideos });
        return;
      }
      let opened = false;
      const partial = files.filter(group => /_部分转录\.(txt|srt)$/.test(group[0].name)).length;
      const accepted = !partial || confirm(`选中的转录中有 ${partial} 节缺少时间戳或正文。仍要保存可用段落吗？文件名会注明「部分转录」。`);
      if (transcriptOnly && files.length && accepted) {
        try {
          await batchRequest("transcript-save", { files: files.flat() });
          opened = true;
        }
        catch (error) { failures.push("加入下载失败：" + error.message); }
      }
      if (run !== generation) return;
      try {
        const result = await batchRequest("queue-list");
        if (run === generation) queuedVideos = result.items;
      }
      catch (error) { failures.push(error.message); }
      if (run !== generation) return;
      scanning = false;
      const remaining = addresses.slice(scanProgress.value);
      if (remaining.length) {
        chosen.clear();
        for (const address of remaining) chosen.add(address);
      }
      renderList();
      showQueue({ items: queuedVideos });
      const summary = transcriptOnly
        ? (files.length ? `已读取 ${files.length} 节课的转录${partial ? `，其中 ${partial} 节不完整（文件名带「部分转录」）` : ""}。` : "没有读到转录。")
        : `已从 ${scanProgress.value - failedAddresses.length} 节课读取 ${collected} 个视频，见下方队列。`;
      const stopped = remaining.length ? `已停止，剩余 ${remaining.length} 节已勾选。 ` : "";
      tone(batchStatus, stopped + summary + (opened ? "已加入 App 下载。" : accepted ? "" : "已取消保存。") + (failures.length ? ` 读取失败：${failures.join("；")}` : ""),
        failures.length ? (files.length || collected ? "warn" : "error") : "ok");
    }

    function refreshInfo() {
      info.replaceChildren(info.querySelector("h3") || node("h3", "", "本节回放"));
      const current = metadata();
      materials.refresh(current);
      subtitle.textContent = current?.title || "";
      if (!current) {
        info.append(node("p", "group-note", "选择一个课程，再在学校页面选择要保存的课时。"));
        return;
      }
      const facts = node("dl", "klass-facts");
      const fact = (term, value) => {
        if (!value) return;
        facts.append(node("dt", "", term), node("dd", "", value));
      };
      fact("课程", current.course);
      fact("上课日期", current.date);
      const section = new URL(location.href).searchParams.get("realSection");
      fact("节次", section ? `第 ${section} 节` : "");
      fact("时长", current.duration ? `${time(current.duration)}，按当前速度还需约 ${time(current.remaining)}` : "播放器载入后显示");
      info.append(facts);
      const direct = downloadLink();
      if (direct) {
        info.append(button("使用网站下载入口", () => {
          if (!direct.isConnected || !visible(direct)) {
            refreshInfo();
            return;
          }
          dialog.close();
          direct.click();
        }, "primary"));
      }
    }

    function refresh() {
      if (selectionPage !== location.href) {
        generation++;
        scanning = false;
        failedAddresses = [];
        selectionPage = location.href;
        transcripts.clear();
        week.value = "";
        chosen.clear();
        showQueue({ items: [] });
        tone(batchStatus, "");
        tone(queueStatus, "");
        partialReady = false;
      }
      available = entries();
      const detail = route() === "detail";
      const weeks = new Set(available.map(row => row.weekLabel).filter(Boolean));
      const currentWeek = week.value;
      week.replaceChildren(new Option("全部周次", ""));
      for (const name of weeks) week.add(new Option(name, name));
      week.value = weeks.has(currentWeek) ? currentWeek : "";
      week.hidden = !detail || !weeks.size;
      batch.querySelector("h3").textContent = detail ? "批量下载多节课" : "选择课程";
      batchLead.hidden = stepTwo.hidden = stepThree.hidden = !detail;
      search.placeholder = detail ? "搜索课时，如 周五 第3节" : "搜索当前页的课程";
      search.setAttribute("aria-label", search.placeholder);
      selectionBar.hidden = !detail;
      transcript.hidden = !detail;
      stepOne.querySelector("h4").hidden = !detail;
      renderList();
      refreshInfo();
      if (detail) renderTranscript();
      markJump();
    }

    async function refreshQueue() {
      if (!dialog.open || scanning || submitting || route() !== "detail") return;
      const request = ++generation;
      try {
        const result = await batchRequest("queue-list");
        if (request === generation && !submitting) showQueue(result);
      } catch (error) {
        if (request === generation) tone(queueStatus, error.message, "error");
      }
    }

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void refreshQueue();
    });
    search.addEventListener("input", renderList);
    document.addEventListener("loadedmetadata", () => { if (dialog.open) refreshInfo(); }, true);
    return {
      dialog,
      open(section) {
        if (!dialog.isConnected) return;
        if (!dialog.open) {
          search.value = "";
          refresh();
          dialog.showModal();
          content.scrollTop = 0;
          if (route() === "detail") void refreshQueue();
        }
        if (section) show(section);
        else {
          title.focus();
          markJump();
        }
      },
      close() { if (dialog.open) dialog.close(); },
    };
  }

  return { route, metadata, mount };
})();
