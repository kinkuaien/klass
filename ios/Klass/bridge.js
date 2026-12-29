// Loaded in a named WebKit content world on school pages and in the local tool page.
const klassNative = (action, payload = {}) => window.webkit.messageHandlers.klass.postMessage({ action, ...payload });
const klassListeners = new Set();
const klassChanges = new Set();
const klassWallpapers = new Map();
const klassWallpaperURL = name => {
  const bundled = klassAssets[`appearance/assets/${name}.webp`];
  if (bundled) return Promise.resolve(bundled);
  if (!klassWallpapers.has(name)) {
    klassWallpapers.set(name, klassNative("wallpaperAsset", { name }).catch(error => {
      klassWallpapers.delete(name);
      throw error;
    }));
  }
  return klassWallpapers.get(name);
};
globalThis.klassPreferenceChanged = changes => {
  for (const listener of klassChanges) listener(changes, "local");
};
const klassStorage = area => ({
  get: keys => klassNative("storageGet", { area, keys: Array.isArray(keys) ? keys : [keys] }),
  set: async values => {
    const oldValues = await klassNative("storageSet", { area, values });
    const changes = Object.fromEntries(Object.entries(values).map(([key, newValue]) =>
      [key, { oldValue: oldValues[key], newValue }]));
    for (const listener of klassChanges) listener(changes, area);
  },
  remove: keys => klassNative("storageRemove", { area, keys: Array.isArray(keys) ? keys : [keys] }),
});
globalThis.chrome = {
  storage: { local: klassStorage("local"), session: klassStorage("session"),
    onChanged: { addListener: listener => klassChanges.add(listener) } },
  permissions: { request: async () => true, contains: async () => true },
  runtime: {
    id: "klass-ios",
    getURL: path => klassAssets[path] || new URL(path, "klass-local://bundle/").href,
    onMessage: { addListener: listener => klassListeners.add(listener) },
    sendMessage: async message => {
      if (message.target === "viewing-worker") return klassNative("recordingState");
      if (message.target !== "klass-media") return { ok: false, error: "无法识别此操作。" };
      try {
        const result = await klassMedia(message);
        return { ok: true, ...result };
      } catch (error) { return { ok: false, error: error.message || String(error) }; }
    },
  },
  tabs: {
    create: async ({ url, active = true }) => {
      if (!active) return { id: await klassNative("scanOpen", { url }) };
      await klassNative("tool", { url });
    },
    sendMessage: (id, message) => klassNative("scanRead", { id, message }),
    remove: id => klassNative("scanClose", { id }),
  },
};

function klassReceive(message) {
  return new Promise(resolve => {
    for (const listener of klassListeners) {
      if (listener(message, { id: chrome.runtime.id }, resolve) === true) return;
    }
    resolve(null);
  });
}

async function klassMedia(message) {
  const address = location.href;
  switch (message.type) {
    case "save-named":
      return openNamedDownloads([{ spec: { ...message, section: replaySection(address) } }]);
    case "open-slides": return openSlidesTool(message);
    case "transcript-save": return openSavePage(message.files, "klassText");
    case "transcript-scan":
    case "queue-scan":
      return scanReplayLesson(message.url, { url: address, tab: {} }, message.type === "transcript-scan");
    default:
      if (message.type.startsWith("queue-")) return updateReplayQueue(message, address);
      throw new Error("无法识别课程操作。");
  }
}

async function klassModelFetch(endpoint, options) {
  const id = crypto.randomUUID();
  const cancel = () => klassNative("cancelModel", { id }).catch(() => {});
  options.signal.throwIfAborted();
  options.signal.addEventListener("abort", cancel, { once: true });
  try {
    const result = await klassNative("model", {
      id, url: String(endpoint), body: options.body, authorization: options.headers.Authorization || "",
    });
    return new Response(result.body, { status: result.status });
  } finally {
    options.signal.removeEventListener("abort", cancel);
    options.signal.throwIfAborted();
  }
}

async function klassExport(anchor) {
  const blob = await fetch(anchor.href).then(response => response.blob());
  const id = await klassNative("exportStart", { name: anchor.download });
  try {
    for (let offset = 0; offset < blob.size; offset += 262144) {
      const buffer = new Uint8Array(await blob.slice(offset, offset + 262144).arrayBuffer());
      let binary = "";
      for (const byte of buffer) binary += String.fromCharCode(byte);
      await klassNative("exportAppend", { id, data: btoa(binary) });
    }
    await klassNative("exportFinish", { id });
  } catch (error) {
    await klassNative("exportCancel", { id });
    throw error;
  }
}

const klassClick = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function () {
  if (this.download && this.href.startsWith("blob:")) {
    klassExport(this).catch(error => alert("保存失败：" + error.message));
    return;
  }
  return klassClick.call(this);
};
