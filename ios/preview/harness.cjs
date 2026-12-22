// 网页层预览：用 Chrome 按 iPhone / iPad 尺寸打开 fixture.py 的模拟课程，
// 按 Browser.swift 相同的顺序拼接注入脚本，并用 JS 模拟原生 klass 消息接口。
// 这只检查网页层（布局、交互、文案）；WebKit 差异、SwiftUI 原生界面和真实传输仍需 Xcode 模拟器或真机验证。
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "..", "..");
const klass = path.join(root, "ios", "Klass");
const web = path.join(klass, "Web");
const port = Number(process.env.KLASS_FIXTURE_PORT || 18763);
const origin = `http://127.0.0.1:${port}`;
const school = "https://course.ynu.edu.cn";

const devices = {
  "iphone": { viewport: { width: 393, height: 852 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, insets: [59, 0, 34, 0] },
  "iphone-landscape": { viewport: { width: 852, height: 393 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, insets: [0, 59, 21, 59] },
  "ipad": { viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, insets: [24, 0, 20, 0] },
  "ipad-portrait": { viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, insets: [24, 0, 20, 0] },
  "ipad-split": { viewport: { width: 504, height: 820 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, insets: [24, 0, 20, 0] },
};
const userAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 27_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";

const read = file => fs.readFileSync(file, "utf8");
const dataURL = (file, type) => `data:${type};base64,` + fs.readFileSync(file).toString("base64");

// Browser.swift makeWebView(localTool: false) 的同序拼接。
function schoolSource() {
  const routes = JSON.parse(read(path.join(web, "injection.json")));
  const assets = { "appearance/interface.css": dataURL(path.join(web, "appearance/interface.css"), "text/css") };
  const types = { svg: "image/svg+xml", woff2: "font/woff2", webp: "image/webp" };
  for (const name of fs.readdirSync(path.join(web, "appearance/assets"))) {
    const type = types[name.split(".").pop()];
    if (type) assets["appearance/assets/" + name] = dataURL(path.join(web, "appearance/assets", name), type);
  }
  const css = read(path.join(klass, "mobile.css"));
  let injection = "";
  for (const route of routes) {
    const prefix = new URL(route.matches[0].slice(0, -1)).pathname;
    const styles = (route.css || []).map(file => read(path.join(web, file))).join("\n");
    const scripts = (route.js || []).map(file => read(path.join(web, file))).join("\n;\n");
    injection += `
    if (location.pathname.startsWith(${JSON.stringify(prefix.endsWith("/") ? prefix : prefix + "/")})) {
      const style = new CSSStyleSheet();
      style.replaceSync(${JSON.stringify(styles + "\n" + css)});
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, style];
      if (!document.querySelector('meta[name="viewport"]')) {
        const viewport = document.createElement("meta");
        viewport.name = "viewport";
        viewport.content = "width=device-width, initial-scale=1, viewport-fit=cover";
        document.head.append(viewport);
      }
      ${scripts}
    }`;
  }
  return `if (location.origin === "https://course.ynu.edu.cn" || location.origin === ${JSON.stringify(origin)}) {
    var klassAssets = ${JSON.stringify(assets)};
    ${read(path.join(klass, "bridge.js"))}
    const klassFetch = globalThis.fetch;
    globalThis.fetch = (input, options) => input === klassAssets["appearance/interface.css"]
      ? Promise.resolve(new Response(atob(input.split(",")[1])))
      : klassFetch(input, options);
    ${read(path.join(web, "mobile-worker.js"))}
    ${read(path.join(klass, "mobile.js"))}
    globalThis.klassNative = klassNative;
    globalThis.klassExport = klassExport;
    globalThis.klassReceive = klassReceive;
    globalThis.klassEnterFull = klassEnterFull;
    globalThis.klassMobileBack = klassMobileBack;
    ${injection}
  }`;
}

function toolSource(setup = "") {
  return `if (location.protocol === 'file:') { var klassAssets = {};${read(path.join(klass, "bridge.js"))}
globalThis.klassNative = klassNative; globalThis.klassModelFetch = klassModelFetch; globalThis.klassExport = klassExport;
${setup}}`;
}

// 原生 handler 的 JS 替身：在每个页面里把 postMessage 转成 Node 端的 klassStub 调用。
const stubShim = `window.webkit = { messageHandlers: { klass: { postMessage: body => window.klassStub(body) } } };`;

function startFixture(video, flags = []) {
  const python = process.env.KLASS_PYTHON || (process.platform === "win32" ? "python" : "python3");
  const server = spawn(python, ["-I", "-X", "utf8", path.join(root, "ios/scripts/fixture.py"), video, "--port", String(port), ...flags],
    { stdio: ["ignore", "ignore", "inherit"] });
  return server;
}

async function waitForServer() {
  for (let attempt = 0; attempt < 60; attempt++) {
    try { if ((await fetch(origin + "/learn/")).ok) return; } catch (_) {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error("fixture.py 没有启动");
}

async function open({ device = "iphone", colorScheme = "light", url = "/learn/", video, flags = [], viewport } = {}) {
  const server = startFixture(video || process.env.KLASS_PREVIEW_VIDEO || path.join(root, "资料/模拟/示例录像.mp4"), flags);
  await waitForServer();
  const browser = await chromium.launch({ headless: true, executablePath: process.env.KLASS_CHROME || undefined,
    args: ["--host-resolver-rules=MAP course.ynu.edu.cn ~NOTFOUND", "--autoplay-policy=no-user-gesture-required"] });
  const spec = devices[device];
  const { insets, ...options } = spec;
  const context = await browser.newContext({ ...options, ...(viewport ? { viewport } : {}), userAgent, colorScheme, locale: "zh-CN" });
  // 页面以 https://course.ynu.edu.cn 打开，由 Playwright 把请求转给本地 fixture（真实域名在启动参数里已解析失败，不会联网）。
  // 这样 klass 的 HTTPS 来源检查、学校站点判断和后台批量读取都按 App 内的真实条件运行。
  await context.route(school + "/**", async route => {
    const request = route.request();
    const response = await route.fetch({ url: request.url().replace(school, origin) });
    await route.fulfill({ response });
  });
  const native = { storage: { local: {}, session: {} }, files: [], tools: [], log: [], recording: false, page: null, tool: null, scans: {} };
  const source = schoolSource();

  async function handle(page, body) {
    native.log.push(body.action);
    switch (body.action) {
      case "storageGet": case "storageSet": case "storageRemove": {
        const area = body.area === "local" ? native.storage.local : native.storage.session;
        const keys = body.keys || Object.keys(body.values || {});
        const previous = {};
        for (const key of keys) {
          previous[key] = area[key];
          if (body.action === "storageSet" && key in body.values) area[key] = body.values[key];
          if (body.action === "storageRemove") delete area[key];
        }
        return previous;
      }
      case "recordingState": return native.recording;
      case "fullChanged": native.full = body.active; return null;
      case "files": native.files.push(...(body.files || [])); return null;
      case "exportStart": native.exportName = body.name; native.exportData = []; return "export";
      case "exportAppend": native.exportData.push(Buffer.from(body.data, "base64")); return null;
      case "exportFinish": native.files.push({ name: native.exportName, text: Buffer.concat(native.exportData).toString("utf8") }); return null;
      case "exportCancel": return null;
      case "study": return openTool("study-panel.html", "", `document.addEventListener('DOMContentLoaded', () => window.postMessage(${JSON.stringify({ type: "klass-study-materials", title: body.title || "", transcript: body.transcript || "", id: body.id || "" })}, '*'));`);
      case "tool": {
        const url = new URL(body.url, "klass-local://bundle/");
        if (url.pathname.endsWith("slides-panel.html")) return openTool("slides-panel.html", url.hash.slice(1));
        if (url.pathname.endsWith("named-downloads.html")) {
          const files = native.storage.session[url.hash.slice(1)] || [];
          native.files.push(...files);
        }
        return null;
      }
      case "scanOpen": {
        const id = "scan-" + Object.keys(native.scans).length;
        const scan = await context.newPage();
        await prepare(scan);
        await scan.goto(body.url);
        native.scans[id] = scan;
        return id;
      }
      case "scanRead": {
        const scan = native.scans[body.id];
        if (!scan) return null;
        await scan.waitForFunction(() => typeof globalThis.klassReceive === "function");
        return scan.evaluate(message => globalThis.klassReceive(message), body.message || {});
      }
      case "scanClose": await native.scans[body.id]?.close(); delete native.scans[body.id]; return null;
      case "pageState": native.pageState = body; return null;
      default: throw new Error("此页面无法执行该操作。");
    }
  }

  async function prepare(page, tool = "") {
    await page.exposeFunction("klassStub", body => handle(page, body));
    await page.addInitScript(stubShim);
    if (tool !== false) {
      await page.addInitScript(tool ? toolSource(tool === true ? "" : tool) :
        `document.addEventListener("DOMContentLoaded", () => { ${source} }, { once: true });`);
    }
  }

  async function openTool(name, fragment = "", setup = "") {
    if (native.tool) await native.tool.close();
    const tool = await context.newPage();
    await prepare(tool, setup || true);
    await tool.goto("file:///" + path.join(web, name).replace(/\\/g, "/") + (fragment ? "#" + fragment : ""));
    native.tool = tool;
    native.tools.push(name);
    return null;
  }

  const page = await context.newPage();
  await prepare(page);
  native.page = page;
  await page.goto(school + url);
  return {
    page, native, context, spec,
    async close() { await browser.close(); server.kill(); },
  };
}

module.exports = { open, devices, origin, school };
