(() => {
  const media = matchMedia("(prefers-color-scheme: dark)");
  let settings = { ...viewingPreferences.defaults };
  let temporary = {};
  let ui;
  let loadingUI;
  let contextOpen = false;
  let started = false;
  let writing = Promise.resolve();
  let frame = 0;
  let capturing = false;
  let captureEvents = 0;
  let previousBody;

  const activeRoute = () => lecturePicker.route() === "detail" || settings.siteWide;
  const dark = preferences => preferences.theme === "dark" || (preferences.theme === "auto" && media.matches);

  function show() {
    if (!started || !document.body) return;
    const preferences = { ...settings, ...temporary };
    const route = lecturePicker.route();
    const live = Boolean(route || preferences.siteWide);
    const active = (route === "detail" || preferences.siteWide) && preferences.enabled;
    transcriptExport.sync(route === "detail" && !(capturing && preferences.hideDuringCapture));
    viewingPlayer.apply(active ? preferences : null, dark(preferences));
    if (live || contextOpen) {
      void ensureUI();
      if (ui) {
        if (!ui.host.isConnected) document.body.append(ui.host);
        // The context menu can open settings even if this route or the appearance itself is disabled.
        ui.update(live ? preferences : { ...preferences, dockMode: "hidden" }, dark(preferences));
        ui.playerFound(viewingPlayer.hasPlayer);
        ui.anchorDock(document.querySelector("html[data-ynlv-ynu] [data-ynlv-player]"));
      }
    } else if (ui?.host.isConnected) {
      ui.close();
      ui.remove();
    }
  }

  function persist(values) {
    temporary = {};
    const changed = Object.fromEntries(Object.entries(values).map(([key, value]) =>
      [key, viewingPreferences.normalize(key, value)]
    ));
    settings = { ...settings, ...changed };
    show();
    // Serialize commits from this tab. Other tabs can change unrelated keys independently.
    writing = writing.then(() => viewingPreferences.save(changed))
      .then(() => ui?.message("已保存"))
      .catch(async () => {
        settings = await viewingPreferences.read().catch(() => settings);
        show();
        ui?.message("保存失败，请检查 Chrome 的扩展存储空间。", true);
      });
  }

  async function ensureUI() {
    if (ui) return ui;
    loadingUI ||= (async () => {
      const response = await fetch(chrome.runtime.getURL("appearance/interface.css"));
      if (!response.ok) throw new Error("无法加载外观设置样式");
      const sheet = new CSSStyleSheet();
      await sheet.replace(await response.text());
      ui = viewingInterface.mount({
        sheet,
        change: persist,
        preview: changes => { temporary = { ...temporary, ...changes }; show(); },
        reset: () => persist(viewingPreferences.defaults),
      });
      ui.capture(capturing);
      show();
      return ui;
    })().catch(error => {
      console.error("[云大学堂回放外观]", error);
      loadingUI = null;
      return null;
    });
    return loadingUI;
  }

  function scanSoon() {
    if (frame || !started || !activeRoute()) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      transcriptExport.sync(lecturePicker.route() === "detail" && !(capturing && settings.hideDuringCapture));
      if (!settings.enabled) return;
      const found = viewingPlayer.detect();
      ui?.playerFound(found);
      ui?.anchorDock(document.querySelector("html[data-ynlv-ynu] [data-ynlv-player]"));
    });
  }

  function routeChanged() {
    if (location.href === previousAddress) return;
    previousAddress = location.href;
    contextOpen = false;
    ui?.close();
    show();
    scanSoon();
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || message.target !== "viewing") return;
    if (message.type === "lesson-metadata") {
      reply(lecturePicker.metadata());
      return;
    }
    if (message.type === "capture") {
      captureEvents++;
      capturing = Boolean(message.active);
      ui?.capture(capturing);
      scanSoon();
    }
    if (message.type === "open" || message.type === "open-lessons") {
      contextOpen = true;
      void ensureUI().then(interfaceUI => {
        show();
        if (message.type === "open") interfaceUI?.open();
        else interfaceUI?.openLessons();
      });
    }
  });

  function updateBody(records) {
    if (document.body !== previousBody) {
      previousBody = document.body;
      show();
    }
    if (records.some(record => [...record.addedNodes, ...record.removedNodes]
      .some(node => node.nodeType === Node.ELEMENT_NODE))) scanSoon();
  }

  let previousAddress = location.href;
  let changesDuringRead = {};
  chrome.storage.onChanged.addListener((changes, area) => {
    const changed = viewingPreferences.onChange(changes, area);
    if (!Object.keys(changed).length) return;
    if (!started) changesDuringRead = { ...changesDuringRead, ...changed };
    settings = { ...settings, ...changed };
    show();
    scanSoon();
  });

  viewingPreferences.read().then(saved => {
    settings = { ...saved, ...changesDuringRead };
  }).catch(error => console.error("[云大学堂回放外观]", error)).finally(() => {
    started = true;
    previousBody = document.body;
    show();
    new MutationObserver(updateBody).observe(document.documentElement, { childList: true, subtree: true });
    addEventListener("resize", scanSoon, { passive: true });
    addEventListener("loadedmetadata", scanSoon, true);
    addEventListener("hashchange", routeChanged);
    addEventListener("popstate", routeChanged);
    window.navigation?.addEventListener("currententrychange", routeChanged);
    media.addEventListener("change", show);
    const events = captureEvents;
    chrome.runtime.sendMessage({ target: "viewing-worker", type: "capture" }).then(active => {
      if (captureEvents === events) {
        capturing = Boolean(active);
        ui?.capture(capturing);
        scanSoon();
      }
    }).catch(() => {});
  });
})();
