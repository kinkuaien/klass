// iOS 网页层验收：node check.cjs [截图目录]
// 在 Chrome 里按 iPhone / iPad 窗口尺寸跑主要路径并断言；给出截图目录时同时保存代表性截图。
// 截图里的状态栏和原生顶栏是按 Interface.swift 用 HTML 画的示意，网页部分是实际渲染结果。
// 这不能代替 Xcode 模拟器：WebKit 差异、SwiftUI 界面、真实下载和录制仍需在模拟器或真机确认。
const fs = require("node:fs");
const path = require("node:path");
const { open, devices } = require("./harness.cjs");

const out = process.argv[2];
const filter = process.argv[3];
if (out) fs.mkdirSync(out, { recursive: true });
const results = [];
const ok = (condition, message) => {
  if (!condition) throw new Error(message);
};

// 原生层占用的高度（与 Interface.swift 一致）：状态栏、顶栏 52pt + 分隔线、底部 Home 指示条。
const chrome = {
  "iphone": { status: 59, bar: 53, bottom: 34, side: 0 },
  "iphone-landscape": { status: 0, bar: 53, bottom: 21, side: 59 },
  "ipad": { status: 24, bar: 53, bottom: 20, side: 0 },
  "ipad-portrait": { status: 24, bar: 53, bottom: 20, side: 0 },
  "ipad-split": { status: 24, bar: 53, bottom: 20, side: 0 },
};
const webViewport = (device, full) => {
  const { width, height } = devices[device].viewport;
  if (full) return { width, height };
  const c = chrome[device];
  return { width: width - c.side * 2, height: height - c.status - c.bar - c.bottom };
};

const icons = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  home: '<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>',
  record: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5" fill="currentColor"/>',
  full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  download: '<circle cx="12" cy="12" r="9"/><path d="M12 7v9M8 12.5l4 4 4-4"/>',
};
const icon = name => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`;

async function compose(session, device, { full = false, dark = false, title, subtitle = "", replay = false, tool = false, banner = "", toast = "", target } = {}) {
  const shot = await (target || session.page).screenshot({ type: "png" });
  if (!out) return;
  const spec = devices[device];
  const c = chrome[device];
  const wide = spec.viewport.width >= 700;
  const button = (name, label) => `<span class="b">${icon(name)}${wide ? `<em>${label}</em>` : ""}</span>`;
  const state = session.native.pageState || {};
  const heading = title ?? (state.title || "klass");
  const sub = subtitle || (tool ? "" : state.subtitle || "");
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>
    *{box-sizing:border-box}body{margin:0;width:${spec.viewport.width}px;height:${spec.viewport.height}px;overflow:hidden;
      font:15px/1.3 -apple-system,"PingFang SC","Microsoft YaHei",system-ui,sans-serif;color:${dark ? "#f2f4f7" : "#111827"};background:${dark ? "#000" : "#fff"}}
    .status{height:${c.status}px;display:flex;align-items:flex-end;justify-content:space-between;padding:0 28px 8px;font-size:12px;font-weight:600}
    .status small{font-weight:500;opacity:.7}
    .bar{height:${c.bar}px;display:flex;align-items:center;gap:${wide ? 6 : 2}px;padding:0 ${6 + c.side}px;background:${dark ? "#121417f2" : "#f7f8faf2"};border-bottom:1px solid ${dark ? "#ffffff24" : "#0000001f"}}
    .b{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-width:44px;height:44px;padding:0 ${wide ? 10 : 0}px;font-weight:500}
    .b em{font-style:normal}.title{flex:1;min-width:0;padding-left:4px;display:flex;align-items:center;gap:8px}
    .title b{display:block;font-size:17px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .title small{display:block;font-size:12px;color:${dark ? "#a1a7b3" : "#6b7280"};white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .mark{width:26px;height:26px;flex:none;border-radius:6px;background:#153e36}
    .banner{padding:10px 16px;font-size:14px;background:${dark ? "#0e2f3a" : "#e5f1f5"}}
    .web{display:block;margin:0 ${c.side}px}
    .home{position:absolute;left:50%;bottom:8px;width:134px;height:5px;margin-left:-67px;border-radius:3px;background:${full || dark ? "#fff" : "#111"};opacity:.85}
    .toast{position:absolute;left:16px;right:16px;bottom:${c.bottom + 12}px;margin:auto;max-width:420px;display:flex;align-items:center;gap:12px;padding:0 16px;height:50px;border-radius:25px;
      background:${dark ? "#2a2d33f0" : "#ffffffee"};box-shadow:0 6px 20px #0000002a;border:1px solid #0000001a;font-size:14px;font-weight:500}
    .toast i{color:#0b7090;font-style:normal;font-weight:700}.toast span{flex:1}
    .tag{position:absolute;right:8px;${full ? `bottom:${c.bottom + 46}px` : `top:${Math.max(2, c.status - 18)}px`};font-size:10px;padding:1px 6px;border-radius:6px;background:#f5b70033;color:${dark ? "#ffd56b" : "#7a5600"}}
  </style>
  ${full ? "" : `<div class="status"><span>9:41</span><small></small></div>
  <div class="bar">${button(tool ? "close" : "back", tool ? "关闭工具" : "返回")}${button("home", "课堂首页")}
    <div class="title">${state.title || tool ? "" : '<span class="mark"></span>'}<div style="min-width:0"><b>${heading}</b>${sub ? `<small>${sub}</small>` : ""}</div></div>
    ${replay ? button("record", "录制") + button("full", "全屏") : ""}${button("download", "下载")}</div>
  ${banner ? `<div class="banner">${banner}</div>` : ""}`}
  <img class="web" src="data:image/png;base64,${shot.toString("base64")}" width="${webViewport(device, full).width}">
  ${toast ? `<div class="toast"><i>✓</i><span>${toast}</span><i>查看</i></div>` : ""}
  <div class="home"></div><div class="tag">网页层实测 · 原生栏为示意</div>`;
  const page = await session.context.newPage();
  await page.setViewportSize(spec.viewport);
  await page.setContent(html);
  return page;
}

async function save(session, device, name, options = {}) {
  const page = await compose(session, device, options);
  if (!page) return;
  await page.screenshot({ path: path.join(out, name + ".png") });
  await page.close();
}

async function scenario(name, settings, body) {
  if (filter && !name.includes(filter)) return;
  const started = Date.now();
  const session = await open({ ...settings, viewport: webViewport(settings.device || "iphone", settings.full) });
  try {
    await session.page.waitForTimeout(1200);
    await body(session);
    results.push(`通过 ${name}（${((Date.now() - started) / 1000).toFixed(1)}s）`);
  } catch (error) {
    results.push(`失败 ${name}：${error.message}`);
    process.exitCode = 1;
  } finally {
    await session.close();
  }
}

const shadow = (page, host, selector) => page.locator(`${host} ${selector}`);
const dock = page => page.locator("klass-dock");
const dialog = page => page.locator("#ynlv-interface dialog[open]");
const noOverflow = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
const replay = "/learn/videoreview/demo?id=1&realSection=3";

async function waitVideos(page) {
  await page.waitForFunction(() => [...document.querySelectorAll(".player_box_container video")].some(video => video.videoWidth), null, { timeout: 15000 });
}

(async () => {
  // 1. 首页：登录后自动进入「我参与的」，筛选折叠，大图单列，搜索和原站导航仍在。
  for (const scheme of ["light", "dark"]) {
    await scenario(`iPhone 首页（${scheme === "dark" ? "深色" : "浅色"}）`, { device: "iphone", colorScheme: scheme }, async ({ page, native, ...session }) => {
      await page.waitForURL(/videoreview\?type=1/);
      await page.waitForTimeout(800);
      ok(native.pageState?.kind === "catalog" && /我参与的/.test(native.pageState.subtitle), "没有上报「我参与的」页面状态");
      ok(await page.evaluate(() => document.documentElement.dataset.klassFiltersOpen) === "false", "筛选没有默认折叠");
      ok(await page.locator("#main .search_panel").isHidden(), "筛选面板没有隐藏");
      ok(await page.getByPlaceholder("搜索课程").isVisible(), "课程搜索不见了");
      ok(await page.locator(".klass-catalog-nav summary", { hasText: "站点" }).isVisible(), "原站入口「站点」不见了");
      const cards = await page.locator(".course_back_card").evaluateAll(list => list.map(card => card.getBoundingClientRect().width));
      ok(cards.length === 3 && cards.every(width => width > 330), "iPhone 上课程卡不是单列大图");
      ok(await noOverflow(page), "首页出现横向滚动");
      ok(await page.locator(".mobile_navigation").isHidden(), "网站旧底栏仍可见");
      ok(await page.locator("#ynlv-interface .dock-area").isHidden(), "列表底部出现悬浮工具栏");
      await save({ page, native, ...session }, "iphone", `0${scheme === "dark" ? 2 : 1}-iPhone-我参与的-${scheme === "dark" ? "深色" : "浅色"}`, { dark: scheme === "dark" });
      if (scheme === "light") {
        await page.getByRole("button", { name: "外观设置" }).click();
        await dialog(page).waitFor();
        ok(await page.locator("#ynlv-interface .dock-area").isHidden(), "打开外观后出现悬浮工具栏");
        await page.evaluate(() => klassMobileBack());
        await page.locator(".klass-catalog-filter-toggle").click();
        const toggle = page.locator(".klass-catalog-filter-toggle");
        ok(await toggle.getAttribute("aria-expanded") === "true" && await page.locator("#main .search_panel").isVisible(), "展开筛选后面板没有出现");
        await toggle.click();
        ok(await toggle.getAttribute("aria-expanded") === "false" && await page.locator("#main .search_panel").isHidden(), "收起筛选后面板仍可见");
        await page.getByPlaceholder("搜索课程").fill("线性");
        await page.getByPlaceholder("搜索课程").press("Enter");
        await page.waitForURL(/keyword=/);
        await page.waitForTimeout(600);
        ok(await page.locator(".course_back_card").count() === 1, "搜索没有过滤课程");
      }
    });
  }
  await scenario("iPhone 空列表", { device: "iphone", flags: ["--empty"] }, async session => {
    const { page, native } = session;
    await page.waitForURL(/type=1/);
    await page.locator(".klass-empty-list").waitFor();
    ok(native.pageState?.empty === true, "没有上报空列表");
    ok(await page.getByRole("button", { name: "查看全部课程" }).isVisible(), "空状态缺少「查看全部课程」");
    await save(session, "iphone", "03-iPhone-空列表");
    await page.getByRole("button", { name: "查看全部课程" }).click();
    await page.waitForURL(/type=-1/);
  });
  await scenario("iPhone 未登录", { device: "iphone", flags: ["--signed-out"] }, async session => {
    const { page, native } = session;
    await page.waitForTimeout(800);
    ok(/\/learn\/$/.test(page.url()), "未登录时不应自动跳转");
    ok(native.pageState?.signedIn === false, "没有上报未登录");
    await save(session, "iphone", "04-iPhone-未登录", { banner: "还没有登录云大学堂。登录后 klass 会直接打开本学期「我参与的」课程。" });
  });

  for (const mobile of [true, false]) {
    await scenario(`iPhone 机位选择（${mobile ? "缩略图" : "多画面布局"}）`, { device: "iphone", url: replay }, async session => {
      const { page } = session;
      await waitVideos(page);
      await page.evaluate(tabs => {
        const player = document.querySelector(".player_box_container");
        const video = player.querySelector("video");
        const tray = document.createElement("div");
        tray.className = tabs ? "player_tabs" : "player_group";
        const main = document.createElement("div");
        main.className = "main_player";
        main.append(video);
        player.classList.remove("dual");
        player.replaceChildren(...(tabs ? [main, tray] : [tray]));
        for (const [index, name] of ["教师画面", "屏幕画面", "学生画面"].entries()) {
          const item = document.createElement("div");
          item.className = tabs ? "player_tabs_item" : "player_item";
          if (tabs) item.classList.toggle("active", index === 0);
          else item.dataset.sort = String(index);
          const label = document.createElement("div");
          label.className = tabs ? "tab_name" : "screen_select";
          if (tabs) label.textContent = name;
          else {
            const selected = document.createElement("span");
            selected.className = "selected";
            selected.textContent = name;
            label.append(selected);
          }
          item.append(label);
          const control = tabs ? item : document.createElement("div");
          if (!tabs) {
            control.className = "video_container";
            const pane = index === 0 ? video : video.cloneNode();
            pane.controls = false;
            control.append(pane);
            item.append(control);
          }
          control.onclick = () => {
            if (tabs) {
              for (const choice of tray.children) choice.classList.toggle("active", choice === item);
            } else {
              const old = tray.querySelector('[data-sort="0"]');
              old.dataset.sort = item.dataset.sort;
              item.dataset.sort = "0";
            }
          };
          tray.append(item);
        }
      }, mobile);
      const toggle = page.locator(".klass-feed-toggle");
      const tray = page.locator(mobile ? ".player_tabs" : ".player_group");
      const student = tray.getByText("学生画面", { exact: true });
      await page.getByRole("button", { name: "屏幕画面", exact: true }).waitFor();
      ok(await toggle.getAttribute("aria-expanded") === "false" && await student.isHidden(), "选择区没有默认收起");
      await save(session, "iphone", mobile ? "机位选择-缩略图" : "机位选择-多画面布局", { replay: true });
      await toggle.tap();
      await student.waitFor();
      await (mobile ? student : tray.locator(".player_item", { hasText: "学生画面" }).locator(".video_container")).tap();
      await page.getByRole("button", { name: "学生画面", exact: true }).waitFor();
      await toggle.tap();
      ok(await toggle.getAttribute("aria-expanded") === "false", "切换后不能收起选择区");
      await page.evaluate(() => {
        const next = new URL(location.href);
        next.searchParams.set("realSection", "2");
        history.replaceState(null, "", next);
        dispatchEvent(new PopStateEvent("popstate"));
      });
      await page.getByRole("button", { name: "屏幕画面", exact: true }).waitFor();
    });
  }

  // 2. 回放：iPhone 竖屏单栏，播放器在前，课时条，资料栏；工具栏两行；全屏与分层返回。
  await scenario("iPhone 回放与全屏", { device: "iphone", url: replay }, async session => {
    const { page, native } = session;
    await waitVideos(page);
    await page.waitForTimeout(600);
    ok(native.pageState?.kind === "replay" && native.pageState.title === "数据结构", "回放页标题没有上报");
    ok(await page.evaluate(() => scrollY) === 0, "打开回放时页面被滚动了");
    const order = await page.evaluate(() => ["[data-ynlv-stage-main]", "[data-ynlv-directory]", "[data-ynlv-sidebar]"]
      .map(selector => document.querySelector(selector).getBoundingClientRect().top));
    ok(order[0] < order[1] && order[1] < order[2], "小屏顺序应为播放器、课时条、资料栏");
    const feeds = await page.locator("[data-ynlv-feed-label]").evaluateAll(list => list.map(item => [item.dataset.ynlvFeedLabel, item.getBoundingClientRect().top]));
    ok(feeds.length === 2 && feeds.find(([name]) => name.includes("屏幕"))[1] < feeds.find(([name]) => name.includes("教师"))[1], "屏幕画面没有排在上面");
    const heights = await dock(page).locator(".dock-button:visible").evaluateAll(list => list.map(button => button.getBoundingClientRect().height));
    ok(heights.length >= 6 && heights.every(height => height >= 44), "工具栏按钮触控高度不足 44");
    const strip = await page.evaluate(() => {
      const list = document.querySelector("[data-ynlv-directory] .left_menu_sufe > .el-menu");
      const current = list.querySelector(".is-active").getBoundingClientRect();
      const box = list.getBoundingClientRect();
      return current.left >= box.left - 1 && current.right <= box.right + 1;
    });
    ok(strip, "当前课时不在课时条可见范围内");
    ok(await noOverflow(page), "回放页出现横向滚动");
    await page.evaluate(() => {
      const header = document.querySelector(".header_box");
      const css = document.createElement("style");
      css.textContent = '.header_box::before, .site-directory-icon::after { content: "目录"; }';
      document.head.append(css);
      header.style.setProperty("display", "flex", "important");
      const legacy = document.createElement("div");
      legacy.textContent = "课堂反馈 点赞 0 收藏 0";
      header.append(legacy);
      const extraDirectory = document.createElement("button");
      extraDirectory.className = "site-directory-trigger";
      extraDirectory.title = "选择课时";
      extraDirectory.innerHTML = '<span aria-hidden="true">\uE675</span><span>目录</span>';
      const directoryIcon = document.createElement("button");
      directoryIcon.className = "site-directory-icon";
      header.before(extraDirectory, directoryIcon);
      const drawer = document.querySelector(".menu_drawer");
      drawer.querySelector(".toggle-collapse-btn").onclick = () => drawer.classList.add("active");
      drawer.classList.remove("active");
      const tabs = document.querySelector(".left-tabs");
      for (const label of ["知识要点", "思维图谱"]) {
        const tab = document.createElement("button");
        tab.className = "tab-item";
        tab.textContent = label;
        tabs.insertBefore(tab, tabs.children[1]);
      }
      const assistant = document.createElement("button");
      assistant.id = "chat_gpt_btn";
      document.body.append(assistant);
    });
    await page.locator(".header_box").waitFor({ state: "hidden" });
    ok(await page.getByText("课堂反馈 点赞 0 收藏 0").isHidden(), "原站回放操作仍然可见");
    ok(await page.locator("#chat_gpt_btn").isHidden(), "右侧悬浮球仍然可见");
    const aligned = await page.locator(".klass-replay-heading").evaluate(row => {
      const directory = row.firstElementChild.getBoundingClientRect();
      const title = row.lastElementChild.getBoundingClientRect();
      return directory.right <= title.left && directory.top < title.bottom && directory.bottom > title.top;
    });
    ok(aligned, "目录和课程标题没有同行");
    await page.locator(".site-directory-trigger").waitFor({ state: "hidden" });
    await page.locator(".site-directory-icon").waitFor({ state: "hidden" });
    ok(await page.getByRole("button", { name: "目录", exact: true }).count() === 1, "目录入口仍有重复");
    await page.getByRole("button", { name: "目录", exact: true }).tap();
    await page.locator(".menu_drawer.active[data-klass-directory-open] .menu_drawer_body").waitFor();
    ok(await page.evaluate(() => [...document.querySelectorAll(".player_box_container video")].every(video => video.controls)),
      "回放的原生视频控件被关闭");
    ok(await page.locator(".left-tabs").evaluate(strip => {
      const tabs = [...strip.querySelectorAll(".tab-item")];
      const rows = tabs.map(tab => tab.getBoundingClientRect());
      return strip.scrollWidth > strip.clientWidth && tabs.every((tab, index) =>
        tab.scrollWidth <= tab.clientWidth + 1 && (!index || rows[index - 1].right <= rows[index].left));
    }), "六个资料标签没有独立宽度或无法滑动");
    await page.evaluate(() => scrollTo(0, 0));
    await save(session, "iphone", "05-iPhone-回放", { replay: true });
    await page.locator("[data-ynlv-sidebar] .tab-item", { hasText: "语音文本" }).click();
    await page.locator("[data-ynlv-sidebar]").evaluate(node => scrollTo(0, node.getBoundingClientRect().top + scrollY - 8));
    await page.waitForTimeout(400);
    ok(await page.locator(".klass-transcript-actions").isVisible(), "语音文本缺少下载转录入口");
    await save(session, "iphone", "06-iPhone-语音文本", { replay: true });
    await page.evaluate(() => scrollTo(0, 0));
    await page.evaluate(() => klassEnterFull());
    await page.waitForTimeout(500);
    ok(native.full === true, "全屏没有通知原生层");
    const fit = await page.evaluate(() => getComputedStyle(document.querySelector(".klass-full > video")).objectFit);
    ok(fit === "contain", "全屏默认没有显示完整画面");
    ok(await page.getByRole("button", { name: "切换到屏幕画面" }).getAttribute("aria-pressed") === "true", "全屏默认不是屏幕画面");
    const exitBox = await page.locator(".klass-full-exit").boundingBox();
    ok(exitBox.x >= 28 && exitBox.height >= 44, "退出按钮离左边缘太近或太小");
    session.context; // keep
  });

  for (const device of ["iphone", "iphone-landscape"]) {
    await scenario(`${device === "iphone" ? "iPhone 竖屏" : "iPhone 横屏"} 全屏`, { device, url: replay, full: true }, async session => {
      const { page, native } = session;
      await waitVideos(page);
      await page.evaluate(() => klassEnterFull());
      await page.waitForTimeout(500);
      ok(await page.locator(".klass-full > video").evaluate(video => video.controls), "全屏没有启用原生播放控件");
      await save(session, device, device === "iphone" ? "07-iPhone-全屏-完整画面" : "12-iPhone横屏-全屏", { full: true });
      await page.getByRole("button", { name: "铺满屏幕" }).click();
      ok(await page.evaluate(() => getComputedStyle(document.querySelector(".klass-full > video")).objectFit) === "cover", "铺满屏幕没有生效");
      if (device === "iphone") await save(session, device, "08-iPhone-全屏-铺满", { full: true });
      await page.getByRole("button", { name: "显示完整画面" }).click();
      ok(await page.locator(".klass-full-fit").getAttribute("aria-pressed") === "true", "完整画面开关没有状态");
      ok(await page.evaluate(() => getComputedStyle(document.querySelector(".klass-full > video")).objectFit) === "contain", "完整画面没有生效");
      ok(await page.evaluate(() => klassMobileBack()) === true && native.full === false, "返回没有先退出全屏");
      ok(await page.evaluate(() => !document.querySelector(".klass-full")), "全屏层没有移除");
    });
  }

  await scenario("iPhone 横屏 回放", { device: "iphone-landscape", url: replay }, async session => {
    const { page } = session;
    await waitVideos(page);
    await page.waitForTimeout(500);
    const [main, side] = await page.evaluate(() => ["[data-ynlv-stage-main]", "[data-ynlv-sidebar]"].map(selector => document.querySelector(selector).getBoundingClientRect().left));
    ok(side > main + 200, "横屏时资料栏没有放在右侧");
    ok(await noOverflow(page), "横屏出现横向滚动");
    await save(session, "iphone-landscape", "11-iPhone横屏-回放", { replay: true });
  });

  // 3. 课程工具：入口、分路命名、批量默认屏幕画面、清空本课队列、单节转录 TXT、教辅。
  await scenario("iPhone 课程与录像、下载和教辅", { device: "iphone", url: replay }, async session => {
    const { page, native } = session;
    await waitVideos(page);
    await dock(page).getByRole("button", { name: /课程与录像/ }).click();
    await dialog(page).waitFor();
    ok(await page.evaluate(() => klassMobileBack()) === true, "返回没有先关闭课程与录像");
    ok(await dialog(page).count() === 0, "课程与录像没有关闭");
    await dock(page).getByRole("button", { name: /课程与录像/ }).click();
    await dialog(page).waitFor();
    await page.waitForTimeout(500);
    const text = await dialog(page).innerText();
    ok(/线路 1 教师画面、线路 2 屏幕画面、线路 3 学生画面/.test(text), "缺少线路说明");
    await save(session, "iphone", "09-iPhone-课程与录像", { replay: true });
    await dialog(page).getByRole("button", { name: "多节批量" }).click();
    await dialog(page).getByRole("checkbox", { name: /全选课时/ }).check();
    await dialog(page).getByRole("button", { name: /读取所选课时/ }).click();
    await dialog(page).getByText(/下载已勾选的 \d+ 个视频/).waitFor({ timeout: 30000 });
    const boxes = await dialog(page).locator(".klass-queue-row input[type=checkbox]").evaluateAll(list => list
      .map(box => [box.getAttribute("aria-label"), box.checked]));
    ok(boxes.length > 0 && boxes.every(([label, checked]) => checked === label.includes("屏幕画面")), "批量没有默认只勾选屏幕画面");
    ok(/\d+ 月 \d+ 日 第 \d+ 节 数据结构_屏幕画面\.mp4/.test(await dialog(page).innerText()), "队列没有中文文件名预览");
    await save(session, "iphone", "10-iPhone-多节批量", { replay: true });
    await dialog(page).getByText(/下载已勾选的 \d+ 个视频/).click();
    await page.waitForTimeout(800);
    ok(native.files.length >= 1 && native.files.every(file => /屏幕画面\.mp4$/.test(file.name)), "加入下载的不是屏幕画面文件");
    page.once("dialog", prompt => prompt.accept());
    await dialog(page).getByRole("button", { name: "清空本课队列（只影响当前课程）" }).click();
    await page.waitForTimeout(500);
    ok(await dialog(page).locator(".klass-queue-row").count() === 0, "清空本课队列后仍有条目");
    await dialog(page).getByRole("button", { name: "转录" }).first().click();
    await dialog(page).getByRole("button", { name: /下载本节转录 TXT/ }).click();
    await page.waitForTimeout(1200);
    const transcript = native.files.find(file => /转录\.txt$/.test(file.name));
    ok(transcript && /\[00:01\] 先检查数组是否有序。/.test(transcript.text), "单节转录 TXT 没有时间戳");
    await dialog(page).getByRole("button", { name: "下载本节字幕 SRT" }).click();
    await page.waitForTimeout(300);
    ok(native.log.includes("files") && !Object.keys(native.storage.session).some(key => /^klass(?:Save|Text):/.test(key)),
      "转录未直接送达原生下载或出现重复的会话副本");
    const subtitle = native.files.find(file => /转录\.srt$/.test(file.name));
    ok(subtitle && subtitle.text.includes("00:00:01,000 -->") &&
      subtitle.name === transcript.name.replace(/\.txt$/, ".srt"), "字幕缺少时间轴或与转录文件名不匹配");
    await dialog(page).getByRole("button", { name: "教辅" }).first().click();
    const [studyTool] = await Promise.all([
      page.context().waitForEvent("page"),
      dialog(page).getByRole("button", { name: "打开教辅与习题" }).click(),
    ]);
    await studyTool.waitForURL(/study-panel\.html/);
    await studyTool.waitForFunction(() => document.querySelector("#transcript")?.value.includes("[00:01]"));
    await save(session, "iphone", "13-iPhone-教辅", { tool: true, title: "教辅与习题", target: studyTool });
  });

  await scenario("iPhone 深色 外观设置与课件提取", { device: "iphone", url: replay, colorScheme: "dark" }, async session => {
    const { page, native } = session;
    await waitVideos(page);
    await dock(page).getByRole("button", { name: /^外观/ }).click();
    await dialog(page).waitFor();
    await page.waitForTimeout(400);
    await save(session, "iphone", "14-iPhone-深色-外观设置", { dark: true, replay: true });
    await page.keyboard.press("Escape");
    await dock(page).getByRole("button", { name: /课件/ }).click();
    await dialog(page).getByRole("button", { name: "打开提取工具" }).click();
    await page.waitForTimeout(1500);
    ok(native.tools.includes("slides-panel.html"), "课件提取工具没有打开");
    await save(session, "iphone", "15-iPhone-深色-课件提取", { dark: true, tool: true, title: "从录像提取课件", target: native.tool });
  });

  // 4. iPad：横屏三栏、竖屏和分屏单栏。
  await scenario("iPad 横屏 首页与回放", { device: "ipad" }, async session => {
    const { page } = session;
    await page.waitForURL(/type=1/);
    await page.waitForTimeout(600);
    const columns = await page.locator(".course_back_card").evaluateAll(list => new Set(list.map(card => Math.round(card.getBoundingClientRect().top))).size);
    ok(columns === 1, "iPad 横屏课程卡没有并排");
    await save(session, "ipad", "16-iPad横屏-我参与的");
    await page.goto(page.url().replace(/\/learn\/.*/, replay));
    await waitVideos(page);
    await page.locator("[data-ynlv-sidebar] .tab-item", { hasText: "语音文本" }).click();
    await page.waitForTimeout(500);
    const lefts = await page.evaluate(() => ["[data-ynlv-directory]", "[data-ynlv-stage-main]", "[data-ynlv-sidebar]"].map(selector => document.querySelector(selector).getBoundingClientRect().left));
    ok(lefts[0] < lefts[1] && lefts[1] < lefts[2], "iPad 横屏不是目录、播放器、资料栏三栏");
    await save(session, "ipad", "17-iPad横屏-回放与语音文本", { replay: true });
    await dock(page).getByRole("button", { name: /课程与录像/ }).click();
    await dialog(page).waitFor();
    await page.waitForTimeout(400);
    await save(session, "ipad", "18-iPad横屏-课程与录像", { replay: true });
  });
  for (const [device, name] of [["ipad-portrait", "19-iPad竖屏-回放"], ["ipad-split", "20-iPad分屏-回放"]]) {
    await scenario(name.slice(3), { device, url: replay }, async session => {
      const { page } = session;
      await waitVideos(page);
      await page.waitForTimeout(500);
      ok(await noOverflow(page), "出现横向滚动");
      ok(await page.evaluate(() => scrollY) === 0, "打开时页面被滚动");
      await save(session, device, name, { replay: true });
    });
  }
  await scenario("iPad 分屏 首页", { device: "ipad-split" }, async session => {
    const { page } = session;
    await page.waitForURL(/type=1/);
    await page.waitForTimeout(600);
    ok(await noOverflow(page), "分屏首页出现横向滚动");
    await save(session, "ipad-split", "21-iPad分屏-我参与的");
  });

  console.log(results.join("\n"));
})().catch(error => { console.error(error); process.exit(1); });
