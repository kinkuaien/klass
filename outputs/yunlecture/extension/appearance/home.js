(() => {
  if (window.top !== window) return;
  const root = document.documentElement;
  const coursePath = "/unifiedplatform/";
  const courseHash = "#/learn/mycourse";
  const replayHash = "#/learn/onlineClassroom";
  const catalogPath = "/learn/videoreview";
  const replayURL = catalogPath + "?type=1";
  const initialURL = new URL(performance.getEntriesByType("navigation")[0]?.name || location.href);
  let participationPending = initialURL.pathname.replace(/\/$/, "") === catalogPath &&
    !initialURL.searchParams.has("type");
  const discoverURL = "/learn/?klass=discover";
  const system = matchMedia("(prefers-color-scheme: dark)");
  let preferences = viewingPreferences.defaults;
  let heading;
  let scheduled = false;
  let pageObserver;
  let catalogNav;
  let toolsOpen = false;
  let filterBar;
  let filtersOpen = false;

  function pageKind() {
    if (/^\/learn\/?$/.test(location.pathname)) return "discover";
    if (location.pathname.replace(/\/$/, "") === catalogPath) return "catalog";
    if (location.pathname === coursePath) {
      const route = location.hash.split("?", 1)[0].replace(/\/$/, "");
      if (route === replayHash) return "recordings";
      if (route === courseHash) return "courses";
    }
    return "";
  }

  function updateHeading(container, kind) {
    if (!container) {
      heading?.remove();
      return;
    }
    if (!heading) {
      heading = document.createElement("div");
      heading.className = "klass-home-heading";
      const title = document.createElement("h1");

      const links = document.createElement("nav");
      links.setAttribute("aria-label", "课程导航");
      const courses = document.createElement("a");
      courses.href = coursePath + courseHash;
      courses.textContent = "我的课程";
      courses.className = "klass-home-courses";
      const discover = document.createElement("a");
      discover.href = discoverURL;
      discover.textContent = "发现课程";
      links.append(courses, discover);
      heading.append(title, links);
    }
    const title = kind === "courses" ? "我的课程" : "课堂直录播";
    if (heading.firstElementChild.textContent !== title) heading.firstElementChild.textContent = title;
    heading.lastElementChild.hidden = kind === "catalog";
    heading.querySelector(".klass-home-courses").hidden = kind === "courses";
    if (heading.parentElement !== container) container.prepend(heading);
  }

  function updateCatalog(container, header) {
    if (!container) {
      catalogNav?.remove();
      filterBar?.remove();
      delete root.dataset.klassCatalogNav;
      delete root.dataset.klassFiltersOpen;
      delete root.dataset.klassHomeTools;
      return;
    }

    const menu = header?.querySelector(".parent_box .menu_view");
    if (menu && !catalogNav) {
      const nativeLinks = [...menu.querySelectorAll(".menu_item > a[href]")];
      if (nativeLinks.some(link => new URL(link.href).pathname.replace(/\/$/, "") === catalogPath)) {
        catalogNav = document.createElement("nav");
        catalogNav.className = "klass-catalog-nav";
        catalogNav.setAttribute("aria-label", "云大学堂导航");
        const replay = document.createElement("a");
        replay.href = replayURL;
        replay.textContent = "课堂直录播";
        replay.setAttribute("aria-current", "page");
        const sites = document.createElement("details");
        const trigger = document.createElement("summary");
        trigger.textContent = "站点";
        const links = document.createElement("div");
        links.className = "klass-catalog-sites";
        for (const original of nativeLinks) {
          const url = new URL(original.href);
          if (!["http:", "https:"].includes(url.protocol)) continue;
          if (url.origin === location.origin && ["/learn", catalogPath].includes(url.pathname.replace(/\/$/, ""))) continue;
          const link = document.createElement("a");
          link.href = url.href;
          link.textContent = original.textContent.trim();
          if (original.target === "_blank") {
            link.target = "_blank";
            link.rel = "noopener";
          }
          links.append(link);
        }
        const courses = document.createElement("a");
        courses.href = coursePath + courseHash;
        courses.textContent = "我的课程";
        const discover = document.createElement("a");
        discover.href = discoverURL;
        discover.textContent = "首页";
        links.append(courses, discover);
        sites.append(trigger, links);
        sites.addEventListener("keydown", event => {
          if (event.key !== "Escape" || !sites.open) return;
          event.preventDefault();
          sites.open = false;
          trigger.focus();
        });
        sites.addEventListener("focusout", event => {
          if (!sites.contains(event.relatedTarget)) sites.open = false;
        });
        const tools = document.createElement("button");
        tools.type = "button";
        tools.textContent = "工具";
        tools.setAttribute("aria-label", "klass 工具栏");
        tools.addEventListener("click", () => {
          toolsOpen = !toolsOpen;
          schedule();
        });
        catalogNav.append(replay, sites, tools);
      }
    }
    if (menu && catalogNav) {
      if (catalogNav.parentElement !== menu.parentElement) menu.after(catalogNav);
      root.dataset.klassCatalogNav = "";
      catalogNav.lastElementChild.setAttribute("aria-expanded", String(toolsOpen));
    }
    root.toggleAttribute("data-klass-home-tools", toolsOpen);

    const panels = [...container.querySelectorAll(":scope > :is(.search_panel, .search_panel_mobile)")];
    if (!panels.length) {
      filterBar?.remove();
      delete root.dataset.klassFiltersOpen;
      return;
    }
    if (!filterBar) {
      filterBar = document.createElement("div");
      filterBar.className = "klass-catalog-filter";
      const choices = document.createElement("div");
      choices.className = "klass-catalog-types";
      choices.setAttribute("role", "group");
      choices.setAttribute("aria-label", "课程类型");
      for (const name of ["我参与的", "全部", "公开课堂"]) {
        const choice = document.createElement("button");
        choice.type = "button";
        choice.textContent = name;
        choice.addEventListener("click", () => courseType(filterBar.nextElementSibling, name)?.click());
        choices.append(choice);
      }
      const button = document.createElement("button");
      button.type = "button";
      button.className = "klass-catalog-filter-toggle";
      button.textContent = "筛选";
      button.addEventListener("click", () => {
        filtersOpen = !filtersOpen;
        // 触摸和键盘操作即时更新，下一次页面重绘仍沿用此状态。
        root.dataset.klassFiltersOpen = String(filtersOpen);
        button.setAttribute("aria-expanded", String(filtersOpen));
      });
      const summary = document.createElement("span");
      summary.className = "klass-catalog-semester";
      filterBar.append(choices, button, summary);
    }
    if (filterBar.nextElementSibling !== panels[0]) panels[0].before(filterBar);
    for (const [index, panel] of panels.entries()) {
      if (!panel.id) panel.id = "klass-catalog-filter-" + (index + 1);
    }
    root.dataset.klassFiltersOpen = String(filtersOpen);
    const toggle = filterBar.querySelector(".klass-catalog-filter-toggle");
    toggle.setAttribute("aria-expanded", String(filtersOpen));
    toggle.setAttribute("aria-controls", panels.map(panel => panel.id).join(" "));
    for (const choice of filterBar.querySelectorAll(".klass-catalog-types button")) {
      const original = courseType(panels[0], choice.textContent);
      choice.hidden = !original;
      choice.setAttribute("aria-pressed", String(Boolean(original?.classList.contains("active"))));
    }
    const semester = panels[0].querySelectorAll(".search_row")[1]?.querySelector(".value.active")?.textContent.trim()
      || panels[0].querySelector('select[aria-label="所属学期"] option:checked')?.textContent.trim() || "";
    const summary = filterBar.lastElementChild;
    if (summary.textContent !== semester) summary.textContent = semester;
  }

  function courseType(panel, name) {
    return [...panel?.querySelectorAll(".search_row:first-child .value") || []]
      .find(element => element.textContent.trim() === name);
  }

  function refresh() {
    const kind = preferences.enabled ? pageKind() : "";
    if (!kind) {
      pageObserver?.disconnect();
      pageObserver = undefined;
      delete root.dataset.klassHome;
      delete root.dataset.klassHomeDark;
      root.style.removeProperty("--klass-home-accent");
      root.style.removeProperty("--klass-home-radius");
      updateHeading(null);
      updateCatalog(null);
      return;
    }
    if (!pageObserver) {
      pageObserver = new MutationObserver(schedule);
      pageObserver.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "href"] });
    }
    // v-cloak separates the server template from the signed-in navigation rendered by Vue.
    const header = document.querySelector("#app:not([v-cloak]) .tabs_view");
    const signedIn = Boolean(header?.querySelector(".user_info_dropdown"));
    if (signedIn && kind === "discover" && new URLSearchParams(location.search).get("klass") !== "discover") {
      location.replace(replayURL);
      return;
    }
    if (signedIn && kind === "catalog" && participationPending) {
      const option = courseType(document.querySelector("#main .search_panel"), "我参与的");
      if (option) {
        participationPending = false;
        if (!option.classList.contains("active")) option.click();
      }
    }
    root.dataset.klassHome = kind;
    root.toggleAttribute("data-klass-home-dark", preferences.theme === "dark" || preferences.theme === "auto" && system.matches);
    root.style.setProperty("--klass-home-accent", preferences.color);
    root.style.setProperty("--klass-home-radius", preferences.radius + "px");
    const container = kind === "recordings" ? document.querySelector(".onlineClassroom")
      : kind === "courses" ? document.querySelector(".learn_course_container")
      : kind === "catalog" ? document.querySelector("#main.container:has(.course_list)") : null;
    updateHeading(container, kind);
    updateCatalog(kind === "catalog" ? container : null, header);
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      refresh();
    });
  }

  // SPA routes in the learning portal share one document.
  if (!pageKind() && location.pathname !== coursePath) return;
  addEventListener("hashchange", schedule);
  addEventListener("popstate", schedule);
  system.addEventListener("change", schedule);
  chrome.storage.onChanged.addListener((changes, area) => {
    const changed = viewingPreferences.onChange(changes, area);
    if (!Object.keys(changed).some(key => ["enabled", "theme", "color", "radius"].includes(key))) return;
    preferences = { ...preferences, ...changed };
    schedule();
  });
  viewingPreferences.read().then(saved => {
    preferences = saved;
    schedule();
  }).catch(() => {});
})();
