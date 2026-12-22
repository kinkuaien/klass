const viewingPlayer = (() => {
  const root = document.documentElement;
  const applied = new Map();
  const variableNames = ["accent", "radius", "wallpaper-mask", "wallpaper-blur", "font-scale", "font-size",
    "custom-font", "picture-filter"];
  const selector = {
    header: "header, [role=banner], .el-header, .ant-layout-header, .header-wrap, .global-header, .top-bar, .site-header, #header",
    sidebar: "aside, [role=complementary], .el-aside, .ant-layout-sider, .chapter-list, .play-list, .playlist, .record-list, .course-list, .right-panel, .right-content, .video-list, .videoList, .video_list",
    player: ".video-js, .vjs-player, .dplayer, .xgplayer, .prism-player, .h5player, .video-player, .player-wrapper, .player-container, .video-container, #player",
    frame: "iframe[allowfullscreen], iframe[allow*='fullscreen'], iframe[title*='播放']",
  };
  let config;
  let customSheet;
  let previousCss = "";
  let backdrop;
  let wallpaperSource;
  let foundPlayer = false;
  let fontsLoaded = false;
  const timestampSelector = "span, time, a, button, div";
  const feedNames = ["教师画面", "屏幕画面", "学生画面"];
  const feedLabels = new Map();
  const keyboardItems = new Map();
  let feedPlayer;

  function studyCard(timecode, panel) {
    for (let item = timecode.parentElement; item !== panel; item = item.parentElement) {
      if (item.textContent.trim().length < 24) continue;
      const painted = getComputedStyle(item).backgroundColor;
      if (item.hasAttribute("data-ynlv-study-card") || !/^rgba\(0, 0, 0, 0\)$/.test(painted)) return item;
    }
    return null;
  }

  function adaptReplay(add) {
    const stage = document.querySelector("#main > .review_student");
    const main = stage?.querySelector(":scope > .left_content");
    const player = main?.querySelector(":scope > .player_box_container");
    if (!player) return null;
    const directory = stage.querySelector(":scope > .menu_drawer");
    const sidebar = stage.querySelector(":scope > .right_panel_container");
    add(stage, "stage");
    add(main, "stage-main");
    add(document.querySelector("#app > .tabs_view"), "header");
    add(directory, "directory");
    add(directory?.querySelector(".left_menu_sufe > .el-menu"), "chapter-list");
    add(sidebar, "sidebar");
    add(sidebar, "stage-side");
    const title = document.title.split(/\s*[-－–|]\s*云大学堂/)[0].trim();
    if (title) {
      const nativeTitle = [...main.querySelectorAll(".header_box :is(div, span, h1, h2)")]
        .find(item => !item.children.length && item.textContent.trim() === title);
      add(nativeTitle, "course-title");
    }
    labelFeeds(player);
    syncKeyboardItems([
      ...sidebar?.querySelectorAll(".left-tabs .tab-item") || [],
      ...directory?.querySelectorAll(".el-menu-item") || [],
    ]);
    for (const item of sidebar?.querySelectorAll(timestampSelector) || []) {
      if (item.children.length || !/^\d{1,2}:\d{2}(?::\d{2})?$/.test(item.textContent.trim())) continue;
      add(item, "timecode");
      const panel = item.closest(".panel-container");
      if (panel) add(studyCard(item, panel), "study-card");
    }
    return player;
  }

  function syncKeyboardItems(items) {
    const current = new Set(items.filter(item => !item.matches("button, a[href]")));
    for (const [item, listener] of keyboardItems) {
      if (current.has(item)) continue;
      item.removeEventListener("keydown", listener);
      if (item.getAttribute("tabindex") === "0") item.removeAttribute("tabindex");
      keyboardItems.delete(item);
    }
    for (const item of current) {
      if (item.hasAttribute("tabindex") || keyboardItems.has(item)) continue;
      const listener = event => {
        if (event.defaultPrevented || event.target !== item || !["Enter", " "].includes(event.key)) return;
        event.preventDefault();
        item.click();
      };
      item.tabIndex = 0;
      item.addEventListener("keydown", listener);
      keyboardItems.set(item, listener);
    }
  }

  // 同时显示两路及以上画面时，在每路上方标出「线路 N · 画面名称」。顺序与 replay-materials.js 一致。
  function labelFeeds(player) {
    const videos = player ? [...player.querySelectorAll("video")] : [];
    const shown = videos.filter(video => video.getClientRects().length);
    const next = new Map();
    if (shown.length >= 2) {
      for (const video of shown) {
        const wrapper = video.parentElement;
        if (!wrapper || wrapper === player || next.has(wrapper)) continue;
        const index = videos.indexOf(video);
        next.set(wrapper, `线路 ${index + 1} · ${feedNames[index] || "画面"}`);
      }
    }
    for (const element of feedLabels.keys()) {
      if (!next.has(element)) element.removeAttribute("data-ynlv-feed-label");
    }
    for (const [element, text] of next) {
      if (element.getAttribute("data-ynlv-feed-label") !== text) element.setAttribute("data-ynlv-feed-label", text);
    }
    feedLabels.clear();
    for (const pair of next) feedLabels.set(...pair);
    if (feedPlayer && feedPlayer !== player) feedPlayer.removeAttribute("data-ynlv-feeds");
    feedPlayer = player;
    if (player) {
      if (next.size) player.setAttribute("data-ynlv-feeds", String(shown.length));
      else player.removeAttribute("data-ynlv-feeds");
    }
  }

  function data(element, name, value) {
    const attribute = "data-ynlv-" + name;
    if (value === false || value === null) element.removeAttribute(attribute);
    else element.setAttribute(attribute, value === true ? "" : value);
  }

  function mark(elements) {
    for (const [element, roles] of applied) {
      for (const role of roles) if (!elements.get(element)?.has(role)) data(element, role, false);
    }
    for (const [element, roles] of elements) {
      for (const role of roles) if (!applied.get(element)?.has(role)) data(element, role, true);
    }
    applied.clear();
    for (const pair of elements) applied.set(...pair);
  }

  function detect() {
    if (!config) return false;
    const elements = new Map();
    const add = (element, role) => {
      if (!element) return;
      if (!elements.has(element)) elements.set(element, new Set());
      elements.get(element).add(role);
    };
    const score = element => {
      const { width, height } = element.getBoundingClientRect();
      return width >= 180 && height >= 100 ? width * height : 0;
    };
    const candidates = Array.from(document.querySelectorAll(`video, ${selector.frame}`))
      .map(element => ({ element, score: score(element) })).filter(candidate => candidate.score > 0)
      .sort((a, b) => b.score - a.score);
    const main = candidates[0]?.element;
    const replay = adaptReplay(add);
    if (!replay) {
      labelFeeds(null);
      syncKeyboardItems([]);
    }
    const player = replay || main?.closest(selector.player) || main || document.querySelector(selector.player);
    for (const { element } of candidates) {
      if (main && score(element) >= score(main) * 0.12) add(element, "picture");
    }
    add(player, "player");
    data(root, "ynu", Boolean(replay));
    if (replay) {
      mark(elements);
      foundPlayer = Boolean(replay.querySelector("video, iframe"));
      return foundPlayer;
    }
    const header = Array.from(document.querySelectorAll(selector.header)).find(element => {
      const box = element.getBoundingClientRect();
      return !element.contains(player) && (element.hasAttribute("data-ynlv-header")
        || box.width >= Math.min(root.clientWidth * 0.62, 640) && box.height > 0 && box.height < 156 && box.top < 110);
    });
    add(header, "header");
    const sidebar = player && Array.from(document.querySelectorAll(selector.sidebar)).find(element => {
      return !element.contains(player) && !player.contains(element) && !header?.contains(element)
        && (element.hasAttribute("data-ynlv-sidebar") || score(element));
    });
    add(sidebar, "sidebar");
    if (sidebar) {
      const list = sidebar.querySelector("[role=list], ul, ol, .el-menu, .chapter-items, .playlist-items");
      if (list?.children.length > 1) add(list, "chapter-list");
    }
    if (sidebar && player && sidebar.getRootNode() === player.getRootNode()) {
      for (let branch = player; branch.parentElement && branch.parentElement !== document.body; branch = branch.parentElement) {
        const group = branch.parentElement;
        const side = [...group.children].find(child => child !== branch && child.contains(sidebar));
        if (!side) continue;
        add(group, "stage");
        add(branch, "stage-main");
        add(side, "stage-side");
        // Preserve complex grids. Simple two-column layouts can switch sides without moving nodes.
        const other = [...group.children].some(child => child !== branch && child !== side && child.getClientRects().length);
        if (!other) add(group, "reorder");
        break;
      }
    }
    mark(elements);
    foundPlayer = Boolean(player);
    return foundPlayer;
  }

  function wallpaper(value) {
    if (wallpaperSource === value && (!value || backdrop?.isConnected)) return;
    wallpaperSource = value;
    if (!value) {
      backdrop?.remove();
      return;
    }
    if (!backdrop) {
      backdrop = document.createElement("div");
      backdrop.id = "ynlv-wallpaper";
      backdrop.setAttribute("aria-hidden", "true");
    }
    const img = document.createElement("img");
    img.alt = "";
    img.referrerPolicy = "no-referrer";
    if (Object.hasOwn(viewingPreferences.wallpapers, value)) {
      void klassWallpaperURL(value).then(address => {
        if (wallpaperSource === value && address) img.src = address;
      }).catch(() => {});
    } else img.src = value;
    backdrop.replaceChildren(img);
    document.body.prepend(backdrop);
  }

  function customCss(text) {
    if (text === previousCss) return;
    previousCss = text;
    if (text) {
      customSheet ||= new CSSStyleSheet();
      customSheet.replaceSync(text);
      if (!document.adoptedStyleSheets.includes(customSheet)) document.adoptedStyleSheets.push(customSheet);
    } else if (customSheet) {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => sheet !== customSheet);
    }
  }

  function apply(next, dark) {
    if (!next) {
      config = null;
      for (const attribute of root.getAttributeNames()) if (attribute.startsWith("data-ynlv-")) root.removeAttribute(attribute);
      for (const name of variableNames) root.style.removeProperty("--ynlv-" + name);
      mark(new Map());
      labelFeeds(null);
      syncKeyboardItems([]);
      wallpaper("");
      customCss("");
      foundPlayer = false;
      return;
    }
    const first = !config;
    config = next;
    if ((next.font === "recommended" || next.overlayFont) && !fontsLoaded) {
      fontsLoaded = true;
      for (const font of ["Geist", "ZhudouSans"]) {
        const face = new FontFace("Ynl" + font, `url("${chrome.runtime.getURL(`appearance/assets/${font}.woff2`)}")`, { weight: "100 900" });
        document.fonts.add(face);
      }
    }
    for (const [key, value] of Object.entries({
      active: true, dark, gradient: next.gradient, glass: next.glass, shadowless: !next.shadows,
      headerMode: next.header, headerGradient: next.headerGradient, badgeMode: next.badge,
      sidebarMode: next.panel, sidebarSide: next.panelSide, chapters: next.chapters,
      focus: next.focus, cinema: next.layout === "cinema",
      font: next.font, scalable: next.fontScale !== 100, punctuation: next.punctuation,
      overlayFont: next.overlayFont, calm: next.reduceMotion, touch: next.touch,
      adjustPicture: next.brightness !== 100 || next.contrast !== 100 || next.saturation !== 100,
    })) data(root, key.replace(/[A-Z]/g, letter => "-" + letter.toLowerCase()), value);
    const variables = {
      accent: next.color, radius: `${next.radius}px`, "wallpaper-mask": (next.masking ? next.mask : 0) + "%",
      "wallpaper-blur": (next.masking ? next.blur : 0) + "px",
      "font-scale": next.fontScale + "%",
      "font-size": (14 * next.fontScale / 100).toFixed(2) + "px",
      "custom-font": next.customFont || "system-ui, sans-serif",
      "picture-filter": `brightness(${next.brightness}%) contrast(${next.contrast}%) saturate(${next.saturation}%)`,
    };
    for (const [key, value] of Object.entries(variables)) root.style.setProperty("--ynlv-" + key, value);
    wallpaper(next.wallpaper);
    customCss(next.cssEnabled ? next.customCss : "");
    if (first) detect();
  }

  return { apply, detect, get hasPlayer() { return foundPlayer; } };
})();
