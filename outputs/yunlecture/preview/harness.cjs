// 预览与测试共用：用临时浏览器配置加载 extension/，把 course.ynu.edu.cn 的回放请求路由到本地样例。
const { mkdtemp, readFile, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { execFileSync } = require("node:child_process");
const { createHash, X509Certificate } = require("node:crypto");
const { createServer } = require("node:https");
const { chromium } = require("playwright");

const { fixture } = require("./fixture.cjs");
const school = "https://course.ynu.edu.cn";
const replayPath = "/learn/videoreview/klass-preview";
const extension = join(__dirname, "../extension");

// 模拟目录：两周、五节课。最后一节默认打开。
const lessons = [
  { week: 12, range: "2026.11.16 - 2026.11.22", day: "周三", section: 1, date: "11月18日", topic: "线性表回顾" },
  { week: 12, range: "2026.11.16 - 2026.11.22", day: "周五", section: 3, date: "11月20日", topic: "顺序查找" },
  { week: 13, range: "2026.11.23 - 2026.11.29", day: "周三", section: 1, date: "11月25日", topic: "查找表" },
  { week: 13, range: "2026.11.23 - 2026.11.29", day: "周五", section: 3, date: "11月27日", topic: "二分查找" },
  { week: 13, range: "2026.11.23 - 2026.11.29", day: "周五", section: 4, date: "11月27日", topic: "二分查找练习" },
];

function lessonFor(url) {
  const week = Number(url.searchParams.get("week"));
  const day = url.searchParams.get("weekDay");
  const section = Number(url.searchParams.get("realSection"));
  return lessons.find(item => item.week === week && item.day === day && item.section === section) || lessons[3];
}

function lessonAddress(lesson, extra = {}) {
  const url = new URL(school + replayPath);
  url.searchParams.set("id", "1");
  url.searchParams.set("week", String(lesson.week));
  url.searchParams.set("weekDay", lesson.day);
  url.searchParams.set("realSection", String(lesson.section));
  for (const [key, value] of Object.entries(extra)) url.searchParams.set(key, value);
  return url.href;
}

function escape(text) {
  return String(text).replace(/[&<>"]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]);
}

function renderMenu(active, feeds) {
  const weeks = new Map();
  for (const lesson of lessons) {
    if (!weeks.has(lesson.week)) weeks.set(lesson.week, []);
    weeks.get(lesson.week).push(lesson);
  }
  return [...weeks].map(([week, items]) => `
            <li class="el-submenu is-opened">
              <div class="el-submenu__title">第${week}周 ${items[0].range}</div>
              <ul class="el-menu el-menu--inline">${items.map(item => `
                <li class="el-menu-item${item === active ? " is-active" : ""}" tabindex="0"
                  data-url="${escape(lessonAddress(item, feeds === "2" ? { feeds } : {}))}">${item.day} 第${item.section}节 ${item.date}</li>`).join("")}
              </ul>
            </li>`).join("");
}

async function openReplay({ headless = true, viewport = { width: 1440, height: 930 }, colorScheme, feeds = "1",
  lesson = lessons[3], profilePrefix = "klass-preview-", extraFixture } = {}) {
  const [html, video, slides] = await Promise.all([
    readFile(join(__dirname, "replay.html"), "utf8"),
    readFile(join(fixture(), "录像.mp4")),
    readFile(join(fixture(), "课件.pptx")),
  ]);
  const profile = await mkdtemp(join(tmpdir(), profilePrefix));
  let context;
  let server;
  async function close() {
    await context?.close().catch(() => {});
    if (server?.listening) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
    await rm(profile, { recursive: true, force: true });
  }

  function serveFixture(url, range, send) {
    const extra = extraFixture?.(url);
    if (extra) return send(extra);
    if (url.pathname === "/learn/klass-preview.mp4") {
      const bytes = /^bytes=(\d+)-(\d*)$/.exec(range || "");
      if (!bytes) return send({ contentType: "video/mp4", body: video });
      const start = Number(bytes[1]);
      const end = bytes[2] ? Math.min(Number(bytes[2]), video.length - 1) : video.length - 1;
      return send({
        status: 206,
        contentType: "video/mp4",
        headers: { "content-range": `bytes ${start}-${end}/${video.length}`, "accept-ranges": "bytes" },
        body: video.subarray(start, end + 1),
      });
    }
    if (url.pathname === "/learn/files/二分查找.pptx" || url.pathname === "/learn/files/%E4%BA%8C%E5%88%86%E6%9F%A5%E6%89%BE.pptx") {
      return send({
        contentType: "application/vnd.openxmlformats-officedocument.presentationml.presentation", body: slides,
      });
    }
    if (url.pathname === "/learn/klass-preview-controls.js") {
      return send({
        contentType: "text/javascript",
        body: `document.querySelector(".left-tabs").addEventListener("click", event => {
          const tab = event.target.closest("[data-panel]");
          if (!tab) return;
          for (const item of document.querySelectorAll(".left-tabs .tab-item")) item.classList.toggle("active", item === tab);
          for (const panel of document.querySelectorAll("[data-view]"))
            panel.hidden = panel.dataset.view !== tab.dataset.panel;
        });
        document.querySelector(".left_menu_sufe").addEventListener("click", event => {
          const item = event.target.closest(".el-menu-item[data-url]");
          if (item) location.assign(item.dataset.url);
        });
        document.querySelector(".left_menu_sufe").addEventListener("keydown", event => {
          const item = event.target.closest(".el-menu-item[data-url]");
          if (item && event.key === "Enter") location.assign(item.dataset.url);
        });
        document.querySelector(".toggle-collapse-btn").addEventListener("click", () => {
          document.querySelector(".menu_drawer").classList.toggle("active");
        });
        document.querySelector(".el-switch").addEventListener("click", event => {
          const on = event.currentTarget.classList.toggle("is-checked");
          event.currentTarget.setAttribute("aria-checked", String(on));
        });`,
      });
    }
    if (url.pathname !== replayPath) return send({ status: 404, contentType: "text/plain", body: "Preview fixture not found" });
    const current = lessonFor(url);
    const dual = url.searchParams.get("feeds") === "2";
    return send({
      contentType: "text/html; charset=utf-8",
      body: html
        .replaceAll("__TOPIC__", escape(current.topic))
        .replaceAll("__SECTION__", String(current.section))
        .replace("__MENU__", renderMenu(current, dual ? "2" : "1"))
        .replace("__FEEDS__", dual ? "dual" : "single"),
    });
  }

  try {
    const keyFile = join(profile, "localhost-key.pem");
    const certFile = join(profile, "localhost-cert.pem");
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
      "-subj", "/CN=course.ynu.edu.cn", "-keyout", keyFile, "-out", certFile], { stdio: "ignore" });
    const [key, cert] = await Promise.all([readFile(keyFile), readFile(certFile)]);
    const pin = createHash("sha256").update(new X509Certificate(cert).publicKey.export({
      type: "spki", format: "der",
    })).digest("base64");
    server = createServer({ key, cert }, (request, response) => {
      serveFixture(new URL(request.url, school), request.headers.range, ({ contentType, body, status = 200, headers }) => {
        response.writeHead(status, { "content-type": contentType, ...headers });
        response.end(body);
      });
    });
    // Browser-level loopback mapping applies to the very first navigation in background tabs too.
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const { port } = server.address();
    context = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      executablePath: process.env.KLASS_CHROME || undefined,
      headless,
      acceptDownloads: true,
      viewport,
      colorScheme,
      args: [
        "--enable-unsafe-extension-debugging", "--no-proxy-server",
        "--host-resolver-rules=MAP course.ynu.edu.cn 127.0.0.1:" + port,
        "--ignore-certificate-errors-spki-list=" + pin,
      ],
      ignoreDefaultArgs: ["--disable-extensions"],
    });
    const devtools = await context.browser().newBrowserCDPSession();
    await devtools.send("Extensions.loadUnpacked", { path: extension });
    const page = context.pages()[0] || await context.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(lessonAddress(lesson, feeds === "2" ? { feeds } : {}));
    return { context, page, close };
  } catch (error) {
    await close();
    throw error;
  }
}

module.exports = { openReplay, lessons, lessonAddress, school };
