// Accent presets adapted from BewlyBewly. See LICENSE-BewlyBewly.txt.
const viewingPreferences = (() => {
  const prefix = "viewing.";
  const colors = [
    "#22c55e", "#34d399", "#14b8a6", "#06b6d4", "#00a1d6", "#60a5fa",
    "#3b82f6", "#6366f1", "#818cf8", "#a78bfa", "#f46d43", "#fb923c",
    "#f59e0b", "#eab308", "#f43f5e", "#fb7299", "#fda4af",
  ];
  const wallpapers = {
    mountains: "莲宝叶则", cloudscape: "云海山脊", stars: "山间星空",
  };
  // 顺序即新用户的默认顺序。已保存的旧顺序保持不变，新增项目追加在末尾（见 normalize）。
  const dockLabels = {
    lessons: "课程与录像", transcript: "语音转录", slides: "课件", study: "教辅与习题", batch: "批量下载",
    settings: "外观设置", theme: "切换明暗", focus: "专注播放", layout: "切换播放宽度",
    home: "云大学堂", top: "回到顶部", refresh: "刷新回放",
  };
  const dockIds = Object.keys(dockLabels);
  const choices = {
    theme: { auto: "跟随系统", light: "浅色", dark: "深色" },
    font: { original: "网站原有", recommended: "推荐字体", custom: "自定义字体" },
    glass: { full: "标准", low: "减少模糊", off: "关闭" },
    layout: { original: "网站原有", cinema: "宽屏" },
    header: { styled: "毛玻璃", native: "网站原有", hover: "自动隐藏", hidden: "始终隐藏" },
    panel: { show: "显示", hover: "自动隐藏", hidden: "隐藏" },
    panelSide: { original: "网站原有", right: "右侧", left: "左侧" },
    chapters: { original: "网站原有", grid: "网格", strip: "横向滚动" },
    badge: { number: "数字", dot: "圆点", off: "隐藏" },
    dockPosition: { player: "播放器下方", left: "左侧", right: "右侧", bottom: "窗口底部" },
    dockMode: { show: "常驻", edge: "半隐藏", hover: "自动隐藏", hidden: "关闭" },
  };
  const ranges = {
    mask: [0, 100, "%"], blur: [0, 60, " px"], radius: [0, 28, " px"],
    fontScale: [85, 125, "%"], brightness: [60, 145, "%"], contrast: [65, 145, "%"],
    saturation: [0, 150, "%"],
  };
  const defaults = {
    enabled: true, siteWide: false, theme: "auto", color: "#00a1d6", gradient: false,
    wallpaper: "", masking: true, mask: 72, blur: 0,
    font: "recommended", customFont: "", fontScale: 100, punctuation: false, overlayFont: false,
    glass: "full", shadows: true, reduceMotion: false, touch: false,
    layout: "original", focus: false, radius: 12, brightness: 100, contrast: 100, saturation: 100,
    header: "styled", headerGradient: true, badge: "number", panel: "show", panelSide: "original", chapters: "original",
    dockMode: "show", dockPosition: "player", dockGlow: true, dockHomeNewTab: false, separateRefresh: true,
    hideDuringCapture: true,
    dockItems: dockIds.map(id => ({ id, visible: true })),
    cssEnabled: false, customCss: "",
  };
  const keyFor = key => prefix + key;

  function safeWallpaper(value) {
    if (typeof value !== "string") return "";
    if (Object.hasOwn(wallpapers, value)) return value;
    if (value.length < 3_500_000 && /^data:image\/webp;base64,[a-zA-Z0-9+/]+=*$/.test(value)) return value;
    if (value.length <= 2048 && value.startsWith("https://")) {
      try {
        const url = new URL(value);
        if (url.hostname && !url.username && !url.password) return url.href;
      } catch {}
    }
    return "";
  }

  function normalize(key, value) {
    const fallback = defaults[key];
    if (Object.hasOwn(choices, key)) return Object.hasOwn(choices[key], value) ? value : fallback;
    if (Object.hasOwn(ranges, key)) {
      const [min, max] = ranges[key];
      return typeof value === "number" && Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : fallback;
    }
    if (typeof fallback === "boolean") return typeof value === "boolean" ? value : fallback;
    if (key === "color") return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : fallback;
    if (key === "wallpaper") return safeWallpaper(value);
    if (key === "customFont") return typeof value === "string" && /^[\p{L}\p{M}\p{N}\s,'"-]{0,180}$/u.test(value) ? value.trim() : fallback;
    if (key === "customCss") return typeof value === "string" ? value.slice(0, 50_000) : fallback;
    if (key === "dockItems" && Array.isArray(value)) {
      const items = new Map();
      for (const item of value) {
        if (dockIds.includes(item?.id) && !items.has(item.id)) items.set(item.id, item.visible !== false);
      }
      const addBatch = !items.has("batch");
      for (const id of dockIds) if (!items.has(id) && id !== "batch") items.set(id, true);
      const ordered = Array.from(items, ([id, visible]) => ({ id, visible }));
      if (addBatch) {
        const after = ordered.findIndex(item => item.id === "study");
        ordered.splice(after + 1, 0, { id: "batch", visible: items.get("lessons") });
      }
      return ordered;
    }
    return fallback;
  }

  async function read() {
    const keys = Object.keys(defaults);
    const saved = await chrome.storage.local.get(keys.map(keyFor));
    return Object.fromEntries(keys.map(key => [key, normalize(key, saved[keyFor(key)])]));
  }

  async function save(changes) {
    await chrome.storage.local.set(Object.fromEntries(Object.entries(changes).map(([key, value]) =>
      [keyFor(key), normalize(key, value)]
    )));
  }

  function onChange(changes, area) {
    if (area !== "local") return {};
    return Object.fromEntries(Object.keys(defaults)
      .filter(key => Object.hasOwn(changes, keyFor(key)))
      .map(key => [key, normalize(key, changes[keyFor(key)].newValue)]));
  }

  return { colors, wallpapers, dockLabels, choices, ranges, defaults, safeWallpaper, normalize, read, save, onChange };
})();
