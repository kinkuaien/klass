const viewingInterface = (() => {
  const { colors, wallpapers, dockLabels, choices, ranges, defaults } = viewingPreferences;
  // 有短标签的项目直接显示在工具栏上，其余收进「更多」。
  const shortLabels = {
    lessons: "课程与录像", transcript: "转录", slides: "课件", study: "教辅", batch: "批量下载",
    settings: "外观", theme: "明暗", focus: "专注", layout: "宽屏",
  };
  const studyTools = new Set(["lessons", "transcript", "slides", "study", "batch"]);
  const tips = {
    lessons: "查看本节信息和分路录像，按课程名保存",
    batch: "选择多节课，下载视频或带时间戳的转录",
    transcript: "打开语音文本，下载带时间戳的 TXT 或 SRT 字幕",
    slides: "下载原课件，或从屏幕录像提取 PPTX",
    study: "用转录和课件生成讲义与练习",
    settings: "主题、壁纸、布局和工具栏",
    theme: "在跟随系统、浅色、深色之间切换",
    focus: "隐藏页眉和侧栏，只留播放器",
    layout: "播放器占满主区域",
    home: "打开云大学堂首页",
    top: "回到页面顶部",
    refresh: "重新载入这节回放",
  };
  const themeNames = { auto: "跟随系统", light: "浅色", dark: "深色" };
  const themeIcons = { auto: "auto", light: "sun", dark: "theme" };
  const iconPaths = {
    batch: "M4 4h9M4 9h6M4 14h3M15 7v10m-4-4 4 4 4-4M8 20h13",
    transcript: "M4 6h3m3 0h10M4 12h3m3 0h10M4 18h3m3 0h6",
    slides: "M3 4h18M5 4v11h14V4M12 15v4m-4 2 4-2 4 2M9 9h6",
    study: "M5 5.5A2.5 2.5 0 0 1 7.5 3H19v15H7.5A2.5 2.5 0 0 0 5 20.5Zm0 15A2.5 2.5 0 0 1 7.5 18H19v3H7.5M9 7.5h6M9 11h4",
    sun: "M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7ZM12 3v2m0 14v2M3 12h2m14 0h2M5.6 5.6 7 7m10 10 1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4",
    auto: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 0v18m0-14h4.5M12 11h6m-6 4h4.5",
    settings: "M5 5v14m7-14v14m7-14v14M2 9h6m1 6h6m1-7h6",
    theme: "M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11Z",
    focus: "M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5m5-3h6m-3-3v6",
    home: "M3 10l9-6 9 6v2H3Zm2 9h14M7 12v5m5-5v5m5-5v5",
    top: "M5 5h14m-7 14V9m-5 5 5-5 5 5",
    refresh: "M20 11a8 8 0 1 0-2 6m2-12v6h-6",
    layout: "M4 6h16v12H4Zm3 6h10m-8-2-2 2 2 2m6-4 2 2-2 2",
    lessons: "M4 5h16v14H4Zm6 4 5 3-5 3Z",
    close: "M6 6l12 12M18 6 6 18",
    up: "m6 15 6-6 6 6",
    down: "m6 9 6 6 6-6",
    photo: "M4 5h16v14H4Zm0 11 5-5 4 4 2-2 5 5M15 9h1",
    arrow: "m9 6 6 6-6 6",
    more: "M5 12h.1m6.9 0h.1m6.9 0h.1",
  };

  function node(tag, className, contents) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (contents) element.textContent = contents;
    return element;
  }

  function icon(name) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", iconPaths[name]);
    svg.append(path);
    return svg;
  }

  function button(label, action, className, graphic) {
    const result = node("button", className, graphic ? "" : label);
    result.type = "button";
    if (graphic) {
      result.append(icon(graphic));
      result.setAttribute("aria-label", label);
      result.title = label;
    }
    result.addEventListener("click", action);
    return result;
  }

  async function convertImage(file) {
    if (!/^image\/(jpeg|png|webp|gif|avif)$/.test(file.type) || file.size > 20 * 1024 * 1024) {
      throw new Error("请选择 20 MB 以内的 JPG、PNG、WebP、GIF 或 AVIF 图片。");
    }
    const bitmap = await createImageBitmap(file);
    try {
      const scale = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height));
      const canvas = node("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const result = viewingPreferences.safeWallpaper(canvas.toDataURL("image/webp", 0.82));
      if (!result) throw new Error("图片太大，请换一张较小的图片。");
      return result;
    } finally {
      bitmap.close();
    }
  }

  function mount({ sheet, change, preview, reset }) {
    const host = node("div");
    host.id = "ynlv-interface";
    const shadow = host.attachShadow({ mode: "open" });
    shadow.adoptedStyleSheets = [sheet];
    // 「播放器下方 + 常驻」时，工具栏放进页面文档流，紧跟在播放器后面，不再浮在画面或右栏上。
    const inlineHost = document.createElement("klass-dock");
    inlineHost.dataset.position = "inline";
    const inlineShadow = inlineHost.attachShadow({ mode: "open" });
    inlineShadow.adoptedStyleSheets = [sheet];
    const hosts = [host, inlineHost];
    const controls = new Map();
    const choicesUI = {};
    let current = defaults;
    let isDark = false;
    let liveRecord = false;
    let previousDock;
    let previousDockEditor;
    let previousPlayerFound;
    let opener;
    let dockAnchor;
    let directory;
    let drawerBody;

    const dockArea = node("div", "dock-area");
    const handle = button("展开播放工具栏", () => dock.focus(), "dock-handle", "arrow");
    const dock = node("nav", "dock");
    dock.setAttribute("aria-label", "播放工具栏");
    dock.tabIndex = -1;
    const more = node("details", "dock-more");
    const disclosure = node("summary", "dock-button");
    disclosure.append(icon("more"), node("span", "dock-label", "更多"));
    const extraActions = node("div", "dock-more-actions");
    more.append(disclosure, extraActions);
    dockArea.addEventListener("keydown", event => {
      if (event.key === "Escape" && more.open) {
        more.open = false;
        disclosure.focus();
        return;
      }
      // 工具栏内用方向键、Home、End 在按钮之间移动，Tab 仍按正常顺序离开。
      const keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"];
      if (!keys.includes(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
      const inMenu = event.composedPath().includes(extraActions);
      const items = inMenu ? [...extraActions.querySelectorAll("button")]
        : [...dock.querySelectorAll(":scope > .dock-group > .dock-button, :scope > .dock-group > .dock-more > summary")];
      const index = items.indexOf(event.composedPath()[0]);
      if (index < 0) return;
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
        : (index + (["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 1) + items.length) % items.length;
      items[next].focus();
    });
    dockArea.addEventListener("focusout", event => {
      if (!dockArea.contains(event.relatedTarget)) more.open = false;
    });
    document.addEventListener("pointerdown", event => {
      if (more.open && !event.composedPath().includes(more)) more.open = false;
    }, true);
    dockArea.append(dock, handle);
    const dialog = node("dialog", "settings");
    dialog.setAttribute("aria-labelledby", "viewing-title");
    const rail = node("nav", "rail");
    rail.setAttribute("aria-label", "外观设置分组");
    const railTitle = node("div", "rail-title");
    const logo = node("img", "logo");
    logo.src = chrome.runtime.getURL("appearance/assets/klass.svg");
    logo.alt = "";
    railTitle.append(logo, node("span", "", "回放外观"));
    rail.append(railTitle);
    const body = node("div", "settings-body");
    const heading = node("header", "settings-header");
    const title = node("h2", "", "外观");
    title.id = "viewing-title";
    const close = button("关闭设置", () => dialog.close(), "icon-button", "close");
    heading.append(title, close);
    const scroll = node("div", "settings-content");
    scroll.tabIndex = 0;
    const foot = node("footer", "settings-footer");
    const status = node("span", "save-status");
    status.setAttribute("role", "status");
    foot.append(status, button("恢复默认", () => {
      if (confirm("恢复全部回放外观设置？")) reset();
    }, "quiet"), button("完成", () => dialog.close(), "primary"));
    body.append(heading, scroll, foot);
    dialog.append(rail, body);
    const picker = lecturePicker.mount({ node, button, icon });
    shadow.append(dockArea, dialog, picker.dialog);

    function activeControl() {
      return inlineShadow.activeElement || shadow.activeElement;
    }

    function open() {
      if (!host.isConnected || dialog.open) return;
      picker.close();
      opener = activeControl();
      dialog.showModal();
      close.focus();
    }

    function openLessons(section) {
      if (!host.isConnected) return;
      if (dialog.open) dialog.close();
      if (!picker.dialog.open) opener = activeControl();
      picker.open(section);
    }

    for (const element of [dialog, picker.dialog]) {
      element.addEventListener("close", () => {
        if (opener?.isConnected) opener.focus();
        opener = null;
      });
    }

    // 「转录」按钮：切到学校右栏的「语音文本」，再把焦点放到下载按钮上。
    function openTranscript() {
      const sidebar = document.querySelector("#main > .review_student .right_panel_container");
      const tab = sidebar && getComputedStyle(sidebar).display !== "none" &&
        [...sidebar.querySelectorAll(".tab-item, [role=tab], button, li, span, div")]
          .find(item => item.childElementCount === 0 && item.textContent.trim() === "语音文本");
      if (!tab) {
        openLessons("transcript");
        return;
      }
      tab.click();
      sidebar.scrollIntoView({ block: "nearest", behavior: current.reduceMotion ? "instant" : "smooth" });
      let tries = 0;
      const focusDownload = () => {
        transcriptExport.sync(true);
        const target = sidebar.querySelector(".klass-transcript-actions > button");
        if (target) target.focus({ preventScroll: false });
        else if (++tries < 12) setTimeout(focusDownload, 120);
      };
      setTimeout(focusDownload, 60);
    }
    dialog.addEventListener("click", event => {
      if (event.target === dialog) dialog.close();
    });

    const tabs = new Map();
    const labels = { theme: "外观", wallpaper: "壁纸", video: "播放", desktop: "桌面与 Dock", advanced: "高级" };
    function switchTab(key) {
      for (const [name, { control, panel }] of tabs) {
        control.setAttribute("aria-current", name === key ? "true" : "false");
        panel.hidden = name !== key;
      }
      title.textContent = labels[key];
      scroll.scrollTop = 0;
    }
    for (const [key, label] of Object.entries(labels)) {
      const control = button(label, () => switchTab(key), "rail-item");
      const panel = node("div", "tab");
      tabs.set(key, { control, panel });
      rail.append(control);
      scroll.append(panel);
    }
    switchTab("theme");

    function group(tab, label) {
      const section = node("section", "group");
      section.append(node("h3", "", label));
      tabs.get(tab).panel.append(section);
      return section;
    }

    function row(section, titleText, input, description) {
      const line = node("label", "row");
      const label = node("span", "row-label", titleText);
      if (description) label.append(node("small", "", description));
      line.append(label, input);
      section.append(line);
      return line;
    }

    function field(section, key, label, description) {
      let input;
      const control = node("span", "field");
      if (Object.hasOwn(choices, key)) {
        input = node("select");
        for (const [value, text] of Object.entries(choices[key])) {
          const option = node("option", "", text);
          option.value = value;
          input.append(option);
        }
      } else {
        input = node(key === "customCss" ? "textarea" : "input");
        if (typeof defaults[key] === "boolean") {
          input.type = "checkbox";
          input.className = "switch";
        } else if (Object.hasOwn(ranges, key)) {
          input.type = "range";
          [input.min, input.max] = ranges[key];
          const output = node("span", "range-value");
          output.setAttribute("aria-hidden", "true");
          control.append(output);
          input.addEventListener("input", () => preview({ [key]: input.valueAsNumber }));
        } else if (key === "customCss") {
          input.rows = 8;
          input.maxLength = 50_000;
          input.spellcheck = false;
          input.placeholder = "/* 在这里填写 CSS */";
        } else {
          input.type = "text";
          input.placeholder = "例如 PingFang SC, sans-serif";
          input.maxLength = 180;
        }
      }
      control.prepend(input);
      input.setAttribute("aria-label", label);
      input.addEventListener("change", () => {
        const value = input.type === "checkbox" ? input.checked : input.type === "range" ? input.valueAsNumber : input.value;
        change({ [key]: value });
      });
      const line = row(section, label, control, description);
      if (description) {
        line.querySelector("small").id = "viewing-help-" + key;
        input.setAttribute("aria-describedby", "viewing-help-" + key);
      }
      if (key === "customCss") line.classList.add("stacked");
      controls.set(key, { input, line, output: control.querySelector(".range-value") });
    }

    const themeGroup = group("theme", "色彩");
    field(themeGroup, "enabled", "启用回放外观");
    const themeButtons = node("div", "themes");
    for (const [value, label] of Object.entries(choices.theme)) {
      const tile = button(label, () => change({ theme: value }), "theme-tile");
      const card = node("span", "theme-preview " + value);
      card.append(node("i"), node("i"));
      tile.prepend(card);
      themeButtons.append(tile);
      choicesUI[value] = tile;
    }
    themeGroup.append(themeButtons);
    const swatches = node("div", "swatches");
    const colorButtons = colors.map(color => {
      const chip = button("", () => change({ color }), "swatch");
      chip.setAttribute("aria-label", `主题色 ${color}`);
      chip.title = color;
      chip.style.setProperty("--swatch", color);
      swatches.append(chip);
      return chip;
    });
    const colorPicker = node("input", "color-picker");
    colorPicker.type = "color";
    colorPicker.setAttribute("aria-label", "自定义主题色");
    colorPicker.title = "自定义主题色";
    colorPicker.addEventListener("input", () => preview({ color: colorPicker.value }));
    colorPicker.addEventListener("change", () => change({ color: colorPicker.value }));
    swatches.append(colorPicker);
    themeGroup.append(node("div", "inline-caption", "主题强调色"), swatches);
    field(themeGroup, "gradient", "主题色渐变背景");
    const textGroup = group("theme", "字体");
    field(textGroup, "font", "字体方案");
    field(textGroup, "customFont", "本机字体名称");
    field(textGroup, "fontScale", "文字大小");
    field(textGroup, "punctuation", "紧凑中文标点");
    field(textGroup, "overlayFont", "字幕与弹幕使用设定字体");
    const effects = group("theme", "界面效果");
    field(effects, "glass", "毛玻璃");
    field(effects, "shadows", "卡片与悬浮栏阴影");
    field(effects, "reduceMotion", "减少动画");
    field(effects, "touch", "增大触屏操作区域");

    const art = group("wallpaper", "背景图片");
    const wallpaperGrid = node("div", "wallpapers");
    const wallpaperButtons = new Map();
    for (const [value, label] of [["", "无壁纸"], ...Object.entries(wallpapers)]) {
      const tile = button(label, () => change({ wallpaper: value, masking: true }), "wallpaper-tile");
      if (value) {
        const img = node("img");
        img.alt = "";
        img.loading = "lazy";
        img.src = chrome.runtime.getURL(`appearance/assets/${value}-thumb.webp`);
        tile.prepend(img);
      } else {
        const placeholder = node("span", "wallpaper-empty");
        placeholder.append(icon("photo"));
        tile.prepend(placeholder);
      }
      wallpaperButtons.set(value, tile);
      wallpaperGrid.append(tile);
    }
    art.append(wallpaperGrid);
    const wallpaperURL = node("input");
    wallpaperURL.type = "url";
    wallpaperURL.placeholder = "https://…";
    wallpaperURL.setAttribute("aria-label", "壁纸图片地址");
    const urlControls = node("div", "url-fields");
    function useURL() {
      const url = viewingPreferences.safeWallpaper(wallpaperURL.value.trim());
      if (url.startsWith("https://")) change({ wallpaper: url, masking: true });
      else message("请输入可访问的 HTTPS 图片地址。", true);
    }
    wallpaperURL.addEventListener("keydown", event => {
      if (event.key === "Enter") useURL();
    });
    urlControls.append(wallpaperURL, button("应用网址", useURL, "quiet"));
    const file = node("input");
    file.type = "file";
    file.accept = "image/jpeg,image/png,image/webp,image/gif,image/avif";
    file.hidden = true;
    file.addEventListener("change", async () => {
      const image = file.files[0];
      file.value = "";
      if (!image) return;
      try {
        change({ wallpaper: await convertImage(image), masking: true });
      } catch (error) {
        message(error.name === "Error" ? error.message : "无法读取图片，请选择另一张。", true);
      }
    });
    const upload = button("上传本机图片", () => file.click(), "quiet");
    art.append(urlControls, file, upload);
    const maskGroup = group("wallpaper", "阅读遮罩");
    field(maskGroup, "masking", "启用遮罩");
    field(maskGroup, "mask", "遮罩强度");
    field(maskGroup, "blur", "背景模糊");

    const layoutGroup = group("video", "播放器布局");
    const playerStatus = node("p", "group-note");
    layoutGroup.append(playerStatus);
    field(layoutGroup, "layout", "播放器宽度");
    field(layoutGroup, "focus", "专注播放", "临时隐藏页眉和课程侧栏。");
    field(layoutGroup, "radius", "播放器与卡片圆角");
    const picture = group("video", "播放画面");
    field(picture, "brightness", "亮度");
    field(picture, "contrast", "对比度");
    field(picture, "saturation", "饱和度");
    picture.append(button("恢复画面默认值", () => change({ brightness: 100, contrast: 100, saturation: 100 }), "quiet"));

    const bar = group("desktop", "顶部栏与侧栏");
    field(bar, "header", "顶部导航");
    field(bar, "headerGradient", "顶部栏主题色渐变");
    field(bar, "badge", "顶部通知标记");
    field(bar, "panel", "课程侧栏");
    field(bar, "panelSide", "课程侧栏位置");
    field(bar, "chapters", "课时列表布局", "适用于可识别的课时列表。");
    const dockGroup = group("desktop", "播放工具栏");
    field(dockGroup, "dockMode", "显示方式");
    field(dockGroup, "dockPosition", "位置", "「播放器下方」配合「常驻」时，工具栏排在播放器下面，不盖住画面和侧栏。");
    field(dockGroup, "dockGlow", "图标辉光");
    field(dockGroup, "dockHomeNewTab", "云大学堂在新标签页打开");
    field(dockGroup, "separateRefresh", "分开顶部与刷新按钮", "关闭后，点一下回到顶部，在顶部点按可刷新。");
    field(dockGroup, "hideDuringCapture", "录制时隐藏播放工具栏");
    const dockEditor = node("div", "dock-editor");
    dockGroup.append(dockEditor);

    const compatibility = group("advanced", "兼容");
    field(compatibility, "siteWide", "同时美化云大学堂学习页", "适用于同一网站的 /learn/ 页面。");
    const css = group("advanced", "自定义 CSS");
    field(css, "cssEnabled", "启用自定义样式");
    field(css, "customCss", "样式规则", "修改后离开输入框会应用到当前网页。");

    function message(text, error = false) {
      status.textContent = text;
      status.classList.toggle("error", error);
    }

    function syncEditor() {
      const fingerprint = JSON.stringify(current.dockItems);
      if (fingerprint === previousDockEditor) return;
      previousDockEditor = fingerprint;
      dockEditor.replaceChildren();
      for (const [index, item] of current.dockItems.entries()) {
        const line = node("div", "dock-edit-row");
        const label = node("label", "dock-edit-label", dockLabels[item.id]);
        const visible = node("input", "switch");
        visible.type = "checkbox";
        visible.checked = item.visible;
        visible.setAttribute("aria-label", `显示${dockLabels[item.id]}`);
        visible.addEventListener("change", () => change({ dockItems: current.dockItems.map(value =>
          value.id === item.id ? { ...value, visible: visible.checked } : value) }));
        label.prepend(visible);
        line.append(label);
        for (const [direction, step, text] of [["up", -1, "上移"], ["down", 1, "下移"]]) {
          const target = index + step;
          const control = button(`${text}${dockLabels[item.id]}`, () => {
            const items = [...current.dockItems];
            [items[index], items[target]] = [items[target], items[index]];
            change({ dockItems: items });
            dockEditor.children[target]?.querySelectorAll("button")[step === -1 ? 0 : 1]?.focus();
          }, "icon-button order", direction);
          control.disabled = target < 0 || target >= current.dockItems.length;
          line.append(control);
        }
        dockEditor.append(line);
      }
    }

    function syncDock() {
      const detail = lecturePicker.route() === "detail";
      const items = current.dockItems.filter(({ id, visible }) =>
        visible && (id !== "refresh" || current.separateRefresh) && (detail || !studyTools.has(id) || id === "lessons"));
      const fingerprint = items.map(({ id }) => id).join(",");
      if (fingerprint !== previousDock) {
        previousDock = fingerprint;
        const actions = {
          settings: open,
          theme: () => change({ theme: { auto: "light", light: "dark", dark: "auto" }[current.theme] || "auto" }),
          transcript: openTranscript,
          slides: () => openLessons("slides"),
          study: () => openLessons("study"),
          focus: () => change({ focus: !current.focus }),
          home: () => current.dockHomeNewTab
            ? window.open("https://course.ynu.edu.cn/learn/", "_blank", "noopener,noreferrer")
            : location.assign("https://course.ynu.edu.cn/learn/"),
          top: () => scrollY < 2 && !current.separateRefresh ? location.reload()
            : window.scrollTo({ top: 0, behavior: current.reduceMotion || matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" }),
          refresh: () => location.reload(),
          layout: () => change({ layout: current.layout === "cinema" ? "original" : "cinema" }),
          batch: () => openLessons("multi"),
          lessons: () => openLessons(),
        };
        const groups = [];
        const secondary = [];
        for (const { id } of items) {
          const control = button(dockLabels[id], () => {
            more.open = false;
            actions[id]();
          }, "dock-button", id);
          control.removeAttribute("title");
          control.dataset.id = id;
          control.dataset.tip = tips[id];
          const caption = node("span", "dock-label", shortLabels[id] || dockLabels[id]);
          if (detail && id === "lessons") {
            caption.textContent = "录像下载";
            control.setAttribute("aria-label", "课程与录像下载");
          }
          caption.setAttribute("aria-hidden", "true");
          control.append(caption);
          if (id === "focus" || id === "layout") {
            const state = node("span", "dock-state");
            state.setAttribute("aria-hidden", "true");
            control.append(state);
          }
          if (!shortLabels[id]) {
            control.dataset.tip = "";
            secondary.push(control);
            continue;
          }
          const kind = studyTools.has(id) ? "study" : "view";
          if (groups.at(-1)?.kind !== kind) {
            const group = node("div", "dock-group " + kind);
            group.setAttribute("role", "group");
            group.setAttribute("aria-label", kind === "study" ? "课堂资料" : "外观与播放");
            groups.push({ kind, group });
          }
          groups.at(-1).group.append(control);
        }
        extraActions.replaceChildren(...secondary);
        if (secondary.length) {
          if (!groups.length) groups.push({ kind: "view", group: node("div", "dock-group view") });
          groups.at(-1).group.append(more);
        }
        dock.replaceChildren(...groups.map(({ group }) => group));
      }
      for (const [id, on] of [["focus", current.focus], ["layout", current.layout === "cinema"]]) {
        const control = dock.querySelector(`[data-id="${id}"]`);
        if (!control) continue;
        control.setAttribute("aria-pressed", String(on));
        control.querySelector(".dock-state").textContent = on ? "开" : "关";
      }
      const themeControl = dock.querySelector('[data-id="theme"]');
      if (themeControl) {
        const name = themeNames[current.theme] || themeNames.auto;
        themeControl.setAttribute("aria-label", `${dockLabels.theme}，当前${name}`);
        themeControl.querySelector(".dock-label").textContent = name;
        themeControl.querySelector("svg").replaceWith(icon(themeIcons[current.theme] || "auto"));
        themeControl.dataset.tip = `当前${name}${current.theme === "auto" ? (isDark ? "（深色）" : "（浅色）") : ""}，点按切换`;
      }
      dockArea.hidden = !current.enabled || current.dockMode === "hidden" || !items.length
        || (liveRecord && current.hideDuringCapture);
      placeDock();
    }

    function inlineWanted() {
      return current.enabled && current.dockPosition === "player" && current.dockMode === "show" &&
        Boolean(dockAnchor?.isConnected && dockAnchor.parentElement);
    }

    function placeDock() {
      const { anchor, inline, hideFloating } = klassDockPlacement(dockAnchor, current, inlineWanted());
      host.toggleAttribute("data-no-floating-dock", hideFloating);
      if (inline) {
        if (inlineHost.previousElementSibling !== anchor) anchor.after(inlineHost);
        if (dockArea.parentNode !== inlineShadow) inlineShadow.append(dockArea);
      } else {
        inlineHost.remove();
        if (dockArea.parentNode !== shadow) shadow.prepend(dockArea);
      }
      host.dataset.position = current.dockPosition === "player" ? "bottom" : current.dockPosition;
      for (const element of hosts) element.dataset.mode = current.dockMode;
    }

    function positionDock() {
      if (dockArea.parentNode === inlineShadow) return;
      const box = current.dockPosition === "player" ? dockAnchor?.getBoundingClientRect() : null;
      if (!box?.width) {
        host.style.removeProperty("--dock-x");
        host.style.removeProperty("--dock-bottom");
        return;
      }
      const width = document.documentElement.clientWidth;
      const height = document.documentElement.clientHeight;
      const edge = Math.min(width / 2, dock.offsetWidth / 2 + 12);
      const midpoint = box.left + box.width / 2;
      let center = Math.max(edge, Math.min(width - edge, midpoint));
      if (directory?.classList.contains("active") && drawerBody?.offsetWidth) {
        const drawerEnd = Math.max(box.left, drawerBody.getBoundingClientRect().right,
          box.left + drawerBody.offsetWidth);
        const end = Math.min(width, box.right);
        if (end - drawerEnd >= edge * 2) center = (drawerEnd + end) / 2;
      }
      host.style.setProperty("--dock-x", `${Math.round(center)}px`);
      const gap = height - box.bottom - dock.offsetHeight - 24;
      const lift = current.dockMode === "show" && gap >= 12 && box.bottom > height / 4 ? gap : 0;
      host.style.setProperty("--dock-bottom", `${Math.round(lift)}px`);
    }

    const dockResize = new ResizeObserver(positionDock);
    const directoryState = new MutationObserver(positionDock);
    dockResize.observe(dock);
    addEventListener("resize", () => { placeDock(); positionDock(); }, { passive: true });
    addEventListener("scroll", positionDock, { passive: true });

    function anchorDock(element) {
      if (dockAnchor !== element) {
        if (dockAnchor) dockResize.unobserve(dockAnchor);
        dockAnchor = element;
        if (dockAnchor) dockResize.observe(dockAnchor);
      }
      const nextDirectory = element?.closest("[data-ynlv-stage]")?.querySelector("[data-ynlv-directory]");
      const nextBody = nextDirectory?.querySelector(".menu_drawer_body");
      if (directory !== nextDirectory || drawerBody !== nextBody) {
        directoryState.disconnect();
        if (drawerBody) dockResize.unobserve(drawerBody);
        directory = nextDirectory;
        drawerBody = nextBody;
        if (directory) directoryState.observe(directory, { attributes: true, attributeFilter: ["class"] });
        if (drawerBody) dockResize.observe(drawerBody);
      }
      placeDock();
      positionDock();
    }

    function update(next, dark) {
      current = next;
      isDark = dark;
      for (const element of hosts) {
        element.toggleAttribute("data-dark", dark);
        element.toggleAttribute("data-shadowless", !next.shadows);
        element.toggleAttribute("data-glow", next.dockGlow);
        element.toggleAttribute("data-calm", next.reduceMotion);
        element.toggleAttribute("data-touch", next.touch);
        element.dataset.glass = next.glass;
        element.style.setProperty("--accent", next.color);
        element.style.setProperty("--radius", `${next.radius}px`);
      }
      for (const [key, { input, output }] of controls) {
        const value = next[key];
        if (input.type === "checkbox") input.checked = value;
        else if (input.value !== String(value) && (shadow.activeElement !== input || input.type === "range")) input.value = value;
        if (output) output.textContent = value + ranges[key][2];
      }
      controls.get("customFont").line.hidden = next.font !== "custom";
      controls.get("mask").line.hidden = !next.masking;
      controls.get("blur").line.hidden = !next.masking;
      controls.get("customCss").line.hidden = !next.cssEnabled;
      for (const [value, tile] of Object.entries(choicesUI)) tile.setAttribute("aria-pressed", String(next.theme === value));
      for (const [index, chip] of colorButtons.entries()) chip.setAttribute("aria-pressed", String(next.color === colors[index]));
      if (colorPicker !== shadow.activeElement) colorPicker.value = next.color;
      for (const [value, tile] of wallpaperButtons) tile.setAttribute("aria-pressed", String(next.wallpaper === value));
      if (wallpaperURL !== shadow.activeElement) wallpaperURL.value = next.wallpaper.startsWith("https://") ? next.wallpaper : "";
      upload.textContent = next.wallpaper.startsWith("data:") ? "更换本机图片" : "上传本机图片";
      syncEditor();
      syncDock();
    }

    function capture(active) {
      liveRecord = active;
      if (active && current.hideDuringCapture) {
        if (dialog.open) dialog.close();
        picker.close();
      }
      syncDock();
    }

    function playerFound(found) {
      if (found === previousPlayerFound) return;
      previousPlayerFound = found;
      playerStatus.textContent = found ? "" : "等待页面载入播放器，画面设置将在识别到播放器后应用。";
      playerStatus.hidden = found;
    }

    return {
      host, open, openLessons,
      close: () => { if (dialog.open) dialog.close(); picker.close(); },
      remove: () => { host.remove(); inlineHost.remove(); },
      update, capture, message, playerFound, anchorDock,
    };
  }

  return { mount };
})();
