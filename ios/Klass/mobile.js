// iOS 专属网页逻辑：在 klass 内容世界里运行，不改动桌面扩展共享的脚本。
// 1. 全屏播放：把选中的一路画面移到铺满窗口的播放器，默认等比铺满，可切换「显示完整画面」，控制条避开安全区。
// 2. 分层返回：左缘右滑或顶栏「返回」时，依次退出全屏、关闭弹窗和菜单，最后才交给原生层返回上一页。
// 3. 页面状态：把页面类型、标题、登录和空列表状态通过 pageState 告诉原生顶栏。
// 4. 回放页小屏布局辅助：课时目录变成可横滑的课时条，自动滚到当前课时。
// 5. 课程列表空状态：本学期没有「我参与的」回放时给出说明和下一步。

let klassFull;
const klassFeedName = video => video.closest("[data-ynlv-feed-label]")?.dataset.ynlvFeedLabel
  || video.closest(".video_item")?.textContent.match(/教师画面|屏幕画面|学生画面/)?.[0] || "";

function klassDockPlacement(player, preferences, defaultInline) {
  const catalog = /^\/learn\/videoreview\/?$/.test(location.pathname);
  const compactReplay = /^\/learn\/videoreview\/.+/.test(location.pathname)
    && matchMedia("(max-width: 1000px)").matches;
  const inline = compactReplay
    ? preferences.enabled && player?.isConnected && preferences.dockMode !== "hidden"
    : defaultInline;
  const sibling = player?.nextElementSibling;
  const anchor = sibling?.matches(".klass-feed-toggle") ? sibling : player;
  return { anchor, inline, hideFloating: catalog || compactReplay };
}

// The site's smaller preview videos can also be playing. Prefer the actual playback surface.
function klassMainVideo(player) {
  const visible = [...player.querySelectorAll("video")].filter(video => video.offsetWidth > 0);
  visible.sort((first, second) => second.offsetWidth - first.offsetWidth
    || Number(first.paused) - Number(second.paused)
    || first.getBoundingClientRect().top - second.getBoundingClientRect().top);
  return visible[0] ?? null;
}

function klassIcon(pathData) {
  const namespace = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(namespace, "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(namespace, "path");
  path.setAttribute("d", pathData);
  icon.append(path);
  return icon;
}

const klassEnterFull = () => {
  if (klassFull) return;
  const player = document.querySelector(".player_box_container");
  const main = player && klassMainVideo(player);
  const videos = main ? [...player.querySelectorAll("video")]
    .filter(video => !video.closest(".player_tabs") && video.videoWidth && video.offsetWidth >= main.offsetWidth * 0.4) : [];
  if (!videos.length) return alert("请先打开并加载一节录像。");
  // 已在观看时延续当前画面，初次打开优先选屏幕画面。
  const original = videos.find(video => video === main && (!video.paused || video.currentTime > 0))
    || videos.find(video => !video.paused && !video.muted)
    || videos.find(video => klassFeedName(video).includes("屏幕")) || videos[0];
  const view = document.createElement("section");
  view.className = "klass-full klass-contain";
  view.setAttribute("role", "dialog");
  view.setAttribute("aria-label", "全屏播放");
  const bar = document.createElement("div");
  bar.className = "klass-full-actions";
  const button = (text, label, action, className = "") => {
    const item = document.createElement("button");
    item.type = "button";
    item.className = className;
    item.textContent = text;
    if (label) item.setAttribute("aria-label", label);
    item.addEventListener("click", event => { event.stopPropagation(); wake(); action(); });
    return item;
  };
  const placeholders = videos.map(video => ({ video, marker: document.createComment("klass-video"), controls: video.controls }));
  const active = placeholders.find(item => item.video === original);
  let displayed;
  let idle;
  const feeds = document.createElement("div");
  feeds.className = "klass-full-feeds";
  feeds.setAttribute("role", "group");
  feeds.setAttribute("aria-label", "切换画面");
  const select = item => {
    const playing = !(displayed || item).video.paused;
    if (displayed) {
      try { item.video.currentTime = displayed.video.currentTime; } catch (_) {}
      displayed.video.pause();
      displayed.marker.replaceWith(displayed.video);
      displayed.video.controls = displayed.controls;
    }
    item.video.before(item.marker);
    view.prepend(item.video);
    displayed = item;
    item.video.controls = true;
    if (playing && item.video.paused) void item.video.play().catch(() => {});
    for (const choice of feeds.children) choice.setAttribute("aria-pressed", String(choice.klassFeed === item));
  };
  // 播放时 3 秒无操作自动隐藏顶部按钮；轻点画面或暂停时重新出现。
  function wake() {
    view.classList.remove("klass-full-idle");
    clearTimeout(idle);
    idle = setTimeout(() => { if (!displayed?.video.paused) view.classList.add("klass-full-idle"); }, 3000);
  }
  klassFull = () => {
    clearTimeout(idle);
    displayed.marker.replaceWith(displayed.video);
    displayed.video.controls = displayed.controls;
    view.remove();
    document.documentElement.classList.remove("klass-full-open");
    klassFull = null;
    void klassNative("fullChanged", { active: false });
  };
  const exit = button("退出全屏", "退出全屏（也可从左边缘右滑）", () => klassFull(), "klass-full-exit");
  const fit = button("铺满屏幕", "", () => {
    const contain = view.classList.toggle("klass-contain");
    fit.setAttribute("aria-pressed", String(contain));
    fit.textContent = contain ? "铺满屏幕" : "显示完整画面";
  }, "klass-full-fit");
  fit.setAttribute("aria-pressed", "true");
  for (const [index, item] of placeholders.entries()) {
    const name = klassFeedName(item.video).replace(/^线路\s*\d\s*·\s*/, "") || `画面 ${index + 1}`;
    const choice = button(name, `切换到${name}`, () => { if (displayed !== item) select(item); });
    choice.klassFeed = item;
    feeds.append(choice);
  }
  const spacer = document.createElement("span");
  spacer.className = "klass-full-spacer";
  bar.append(exit, spacer);
  if (placeholders.length > 1) bar.append(feeds);
  bar.append(fit);
  view.append(bar);
  view.addEventListener("pointerdown", wake);
  view.addEventListener("play", wake, true);
  view.addEventListener("pause", () => view.classList.remove("klass-full-idle"), true);
  document.body.append(view);
  document.documentElement.classList.add("klass-full-open");
  select(active);
  wake();
  exit.focus({ preventScroll: true });
  void klassNative("fullChanged", { active: true });
};

// 返回顺序：全屏 → klass 弹窗（课程与录像、外观设置）→ 工具栏「更多」菜单 → 页面自身弹窗 → 原生返回上一页。
function klassBackPanel() {
  const shadow = document.querySelector("#ynlv-interface")?.shadowRoot;
  return shadow?.querySelector("dialog[open]")
    || document.querySelector("klass-dock")?.shadowRoot?.querySelector("details[open]")
    || shadow?.querySelector("details.dock-more[open]")
    || document.querySelector("dialog[open]")
    || [...document.querySelectorAll(".el-dialog__wrapper .el-dialog__headerbtn")]
      .find(button => button.getClientRects().length);
}

function klassMobileBack(closePanels = true) {
  if (klassFull) { klassFull(); return true; }
  if (!closePanels) return false;
  const panel = klassBackPanel();
  if (!panel) return false;
  if (panel.matches("dialog")) panel.close();
  else if (panel.matches("details")) panel.open = false;
  else panel.click();
  return true;
}

(() => {
  if (window.top !== window) return;
  const root = document.documentElement;
  let scheduled = false;
  let last = "";
  let lastPanelState;
  const observedShadows = new WeakSet();
  const panelObserver = new MutationObserver(reportPanel);
  const panelAttributes = { subtree: true, attributes: true, attributeFilter: ["open"] };

  function reportPanel() {
    const open = Boolean(klassBackPanel());
    if (open === lastPanelState) return;
    lastPanelState = open;
    void klassNative("panelState", { open }).catch(() => {});
  }
  let centered = "";
  let activeMaterialTab;
  let feedTray;
  let feedSection;
  let feedToggle;

  function updateFeedPicker(player) {
    const tabs = player.querySelector(".player_tabs");
    const tray = tabs || player.querySelector(".player_group");
    const choices = [...(tray?.querySelectorAll(tabs ? ".player_tabs_item" : ".player_item[data-sort]:not([data-sort='-1'])") || [])];
    if (choices.length < 2) {
      feedTray?.removeAttribute("data-klass-feeds-collapsed");
      feedToggle?.remove();
      feedTray = null;
      return;
    }
    if (feedTray !== tray) {
      feedTray?.removeAttribute("data-klass-feeds-collapsed");
      feedToggle?.remove();
      feedTray = tray;
      feedSection = null;
      feedToggle = document.createElement("button");
      feedToggle.type = "button";
      feedToggle.className = "klass-feed-toggle";
      feedToggle.append(document.createElement("span"), klassIcon("m6 9 6 6 6-6"));
      function expand(open) {
        if (open) tray.removeAttribute("data-klass-feeds-collapsed");
        else tray.setAttribute("data-klass-feeds-collapsed", tabs ? "tabs" : "group");
        feedToggle.setAttribute("aria-expanded", String(open));
      }
      expand(false);
      feedToggle.addEventListener("click", () => expand(tray.hasAttribute("data-klass-feeds-collapsed")));
      player.after(feedToggle);
    }
    const name = choice => choice.querySelector(tabs ? ".tab_name" : ".screen_select > .selected")?.textContent.trim() || "";
    const main = () => choices.find(choice => choice.matches(tabs ? ".active" : "[data-sort='0']"));
    const section = location.pathname + "#" + (new URLSearchParams(location.search).get("realSection") || "");
    const active = main();
    if (active && choices.every(choice => name(choice)) && feedSection !== section && player.querySelector("video")) {
      feedSection = section;
      tray.setAttribute("data-klass-feeds-collapsed", tabs ? "tabs" : "group");
      feedToggle.setAttribute("aria-expanded", "false");
      const screen = choices.find(choice => /屏幕|投屏|投影|PPT|课件画面/i.test(name(choice)));
      if (screen && screen !== active) (tabs ? screen : screen.querySelector(".video_container"))?.click();
    }
    const selected = main() || active;
    const label = selected && name(selected) || "切换画面";
    if (feedToggle.firstElementChild.textContent !== label) feedToggle.firstElementChild.textContent = label;
  }

  function hideDuplicateDirectory(stage) {
    const controls = stage.querySelectorAll("button, a, summary, [role='button'], [title], div, span, i");
    const isDirectory = label => /^(?:(?:打开|展开|收起)(?:课程|课时)?|课程|课时)?目录$/
      .test((label || "").replace(/[\s"'\uE000-\uF8FF]/g, ""));
    for (const control of controls) {
      if (control.closest(".klass-replay-heading, .header_box, .menu_drawer_body, .player_box_container, .right_panel_container, [data-klass-duplicate-directory]")) continue;
      const labels = [control.getAttribute("aria-label"), control.getAttribute("title"), control.textContent];
      if (control.matches("button, a, [role='button'], [class*='menu'], [class*='directory']")) {
        labels.push(getComputedStyle(control, "::before").content, getComputedStyle(control, "::after").content);
      }
      if (labels.some(isDirectory)) {
        control.setAttribute("data-klass-duplicate-directory", "");
      }
    }
  }

  function updateHeading(stage) {
    const main = stage.querySelector(":scope > .left_content");
    const headers = main?.querySelectorAll(".header_box");
    if (!headers?.length) return;
    const native = main.querySelector(".header_box [data-ynlv-course-title]")
      || main.querySelector(".header_box :is(h1, h2, [class*='title'])");
    const title = native?.textContent.trim()
      || document.title.split(/\s*[-－–|｜]\s*云大学堂/)[0].trim() || "课堂回放";
    let row = main.querySelector(":scope > .klass-replay-heading");
    if (!row) {
      row = document.createElement("div");
      row.className = "klass-replay-heading";
      const directory = document.createElement("button");
      directory.type = "button";
      directory.append(klassIcon("M4 6h2m3 0h11M4 12h2m3 0h11M4 18h2m3 0h11"), "目录");
      directory.addEventListener("click", () => {
        const drawer = stage.querySelector(":scope > .menu_drawer");
        if (!drawer) return;
        if (!drawer.querySelector(".menu_drawer_body")?.getClientRects().length) {
          const original = drawer.querySelector(".toggle-collapse-btn")
            || stage.querySelector("[data-klass-duplicate-directory]")
            || main.querySelector(".header_box :is(.toggle-collapse-btn, button[aria-label*='目录'], [title*='目录'])");
          original?.click();
        }
        requestAnimationFrame(() => {
          drawer.setAttribute("data-klass-directory-open", "");
          centered = "";
          centerLesson();
          drawer.querySelector(".menu_drawer_body")?.scrollIntoView({ block: "nearest" });
        });
      });
      const heading = document.createElement("h1");
      heading.className = "klass-course-title";
      row.append(directory, heading);
      main.prepend(row);
    }
    for (const header of headers) {
      if (header.style.display !== "none" || header.style.getPropertyPriority("display") !== "important") {
        header.style.setProperty("display", "none", "important");
      }
    }
    const hideDirectory = !stage.querySelector(":scope > .menu_drawer");
    if (row.firstElementChild.hidden !== hideDirectory) row.firstElementChild.hidden = hideDirectory;
    if (row.lastElementChild.textContent !== title) {
      row.lastElementChild.textContent = title;
      row.lastElementChild.title = title;
    }
  }

  function updateReplay() {
    const stage = document.querySelector("#main > .review_student");
    if (!stage) return;
    updateHeading(stage);
    hideDuplicateDirectory(stage);
    const active = stage.querySelector(".right_panel_container .left-tabs .tab-item.active");
    if (active && active !== activeMaterialTab) {
      activeMaterialTab = active;
      const strip = active.closest(".left-tabs");
      const tab = active.getBoundingClientRect();
      const track = strip.getBoundingClientRect();
      if (tab.right > track.right) strip.scrollLeft += tab.right - track.right + 4;
      else if (tab.left < track.left) strip.scrollLeft += tab.left - track.left - 4;
    }
    const player = stage.querySelector(".left_content > .player_box_container");
    if (!player || klassFull) return;
    updateFeedPicker(player);
    for (const item of player.querySelectorAll(".video_item")) {
      const caption = [...item.querySelectorAll("span, p, div, button, label")]
        .find(node => !node.children.length && /^(教师|屏幕|学生)画面$/.test(node.textContent.trim()));
      if (caption) {
        item.setAttribute("data-klass-feed-preview", "");
        caption.setAttribute("data-klass-feed-caption", "");
      }
    }
  }

  document.addEventListener("click", event => {
    if (!event.target.closest?.(".klass-catalog-nav > button")) return;
    event.stopPropagation();
    void klassReceive({ target: "viewing", type: "open" });
  }, true);

  function replayLink(node) {
    const link = node?.closest(".course_back_card")?.querySelector(".course_name a.title[href]");
    const live = node?.closest(".course_back_card")?.querySelector(".live_status");
    return !live && link?.origin === location.origin && link.pathname.startsWith("/learn/videoreview/") ? link : null;
  }

  let offeredReplay = false;

  function pageState() {
    const path = location.pathname.replace(/\/$/, "");
    const signedIn = document.querySelector(".user_info_dropdown, .user-info, .user_info") ? true
      : document.querySelector(".login_icon, .login_btn") ? false : null;
    const text = node => node?.textContent.replace(/\s+/g, " ").trim() || "";
    if (path.startsWith("/learn/videoreview/")) {
      const course = text(document.querySelector(".klass-course-title"))
        || text(document.querySelector("[data-ynlv-course-title], .header_box h1, .header_box [class*='title']"));
      const lesson = text(document.querySelector("[data-ynlv-directory] .el-menu-item.is-active, .el-menu-item.is-active"));
      const ready = Boolean(document.querySelector("#main > .review_student .player_box_container"));
      return { kind: "replay", title: course || "课堂回放", subtitle: lesson, signedIn, empty: false, ready, url: location.href };
    }
    if (path === "/learn/videoreview") {
      const type = text(document.querySelector(".klass-catalog-types [aria-pressed='true']"))
        || text(document.querySelector(".search_panel .search_row:first-child .value.active"));
      const semester = text(document.querySelector(".klass-catalog-semester"));
      const list = document.querySelector("#main .course_list");
      const empty = Boolean(list) && !list.querySelector(".course_back_card") && !document.querySelector(".el-loading-mask:not([style*='none'])");
      return { kind: "catalog", title: "课堂直录播", subtitle: [type, semester].filter(Boolean).join(" · "), signedIn, empty };
    }
    if (path === "/learn") return { kind: "discover", title: "云大学堂", subtitle: "", signedIn, empty: false };
    if (path === "/learn/search") return { kind: "course-center", title: "课程中心", subtitle: "", signedIn, empty: false };
    if (path === "/unifiedplatform") {
      const route = location.hash.split("?", 1)[0];
      if (route.startsWith("#/learn/mycourse")) return { kind: "courses", title: "我的课程", subtitle: "", signedIn, empty: false };
      if (route.startsWith("#/learn/onlineClassroom")) return { kind: "recordings", title: "课堂直录播", subtitle: "", signedIn, empty: false };
    }
    return { kind: "other", title: document.title.replace(/\s*[-|｜].*$/, "") || "云大学堂", subtitle: "", signedIn, empty: false };
  }

  // 课程列表为空时，在列表位置说明原因，并给出「查看全部」「展开筛选」两条出路。
  function emptyState(state) {
    let note = document.querySelector(".klass-empty-list");
    if (state.kind !== "catalog" || !state.empty || !state.signedIn) { note?.remove(); return; }
    const list = document.querySelector("#main .course_list");
    if (!list) return;
    if (!note) {
      note = document.createElement("section");
      note.className = "klass-empty-list";
      note.setAttribute("role", "status");
      const title = document.createElement("h2");
      const detail = document.createElement("p");
      const actions = document.createElement("div");
      const all = document.createElement("button");
      all.type = "button";
      all.textContent = "查看全部课程";
      all.addEventListener("click", () => [...document.querySelectorAll(".search_panel .search_row:first-child .value")]
        .find(item => item.textContent.trim() === "全部")?.click());
      const filters = document.createElement("button");
      filters.type = "button";
      filters.textContent = "展开筛选";
      filters.addEventListener("click", () => {
        const toggle = document.querySelector(".klass-catalog-filter-toggle");
        if (toggle?.getAttribute("aria-expanded") !== "true") toggle?.click();
        toggle?.scrollIntoView({ block: "center", behavior: "smooth" });
      });
      actions.append(all, filters);
      note.append(title, detail, actions);
    }
    const mine = /我参与的/.test(state.subtitle);
    const title = mine ? "这个学期还没有你参与的课程回放" : "没有找到符合条件的课程";
    const detail = mine
      ? "可能是老师还没有上传录像，或课程属于其他学期。可以查看全部课程，或展开筛选切换学期。"
      : "换一个关键词，或展开筛选调整学期和类型。";
    if (note.firstElementChild.textContent !== title) note.firstElementChild.textContent = title;
    if (note.children[1].textContent !== detail) note.children[1].textContent = detail;
    const all = note.querySelector("button");
    if (all.hidden === mine) all.hidden = !mine;
    if (note.parentElement !== list) list.prepend(note);
  }

  // 小屏和 iPad 竖屏时课时目录显示为横向课时条（mobile.css），这里把当前课时滚到可见位置。
  function centerLesson() {
    const current = document.querySelector("[data-ynlv-directory] .el-menu-item.is-active");
    if (!current || matchMedia("(min-width: 1001px)").matches) return;
    const key = location.href + current.textContent;
    if (key === centered) return;
    centered = key;
    current.setAttribute("aria-current", "page");
    // 只横向滚动课时条本身，不带动整页上下滚动。
    const strip = current.closest(".left_menu_sufe > .el-menu");
    if (strip && strip.scrollWidth > strip.clientWidth) {
      const offset = current.getBoundingClientRect().left - strip.getBoundingClientRect().left + strip.scrollLeft;
      strip.scrollLeft = Math.max(0, offset - (strip.clientWidth - current.offsetWidth) / 2);
    }
  }

  function refresh() {
    scheduled = false;
    for (const host of document.querySelectorAll("#ynlv-interface, klass-dock")) {
      const shadow = host.shadowRoot;
      if (!shadow || observedShadows.has(shadow)) continue;
      observedShadows.add(shadow);
      panelObserver.observe(shadow, panelAttributes);
    }
    reportPanel();
    const state = pageState();
    if (root.dataset.klassMobile !== state.kind) root.dataset.klassMobile = state.kind;
    emptyState(state);
    if (state.kind === "replay") {
      updateReplay();
      centerLesson();
    }
    const tools = document.querySelector(".klass-catalog-nav > button");
    if (tools && tools.textContent !== "外观") {
      tools.textContent = "外观";
      tools.setAttribute("aria-label", "外观设置");
      tools.setAttribute("aria-haspopup", "dialog");
      tools.removeAttribute("aria-expanded");
    }
    const key = JSON.stringify(state);
    if (key !== last) {
      last = key;
      void klassNative("pageState", state).catch(() => {});
    }
    if (!offeredReplay && state.kind === "catalog" && state.signedIn) {
      const link = replayLink(document.querySelector("#main .course_list .course_back_card"));
      if (link) {
        offeredReplay = true;
        void klassNative("prepareReplay", { url: link.href }).catch(() => {});
      }
    }
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(refresh);
  }

  // Media progress, subtitles and the scrolling transcript update independently of the page chrome.
  const frequentContent = "video, .xgplayer, .player_group, .voice_text_list_content, .danmu_container";
  new MutationObserver(records => {
    if (records.some(record => record.attributeName === "data-sort"
        || !record.target.closest?.(frequentContent))) schedule();
  }).observe(root, {
    childList: true, subtree: true, attributes: true, attributeFilter: ["class", "aria-pressed", "data-sort", "data-ynlv-course-title"],
  });
  addEventListener("hashchange", schedule);
  addEventListener("popstate", schedule);
  addEventListener("pageshow", () => { last = ""; lastPanelState = undefined; schedule(); });
  addEventListener("resize", schedule, { passive: true });
  addEventListener("loadedmetadata", schedule, true);
  document.addEventListener("click", schedule, true);
  panelObserver.observe(root, panelAttributes);
  schedule();
})();
