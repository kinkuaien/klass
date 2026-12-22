// 生成代表性截图：node shots.cjs [输出目录] [名称过滤正则]
// 覆盖桌面、平板、手机宽度，浅色与深色，双画面，课程与录像各分区，扩展自带页面和离线复习页。
const { mkdir } = require("node:fs/promises");
const { join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");
const { openReplay } = require("./harness.cjs");

const output = resolve(process.argv[2] || join(__dirname, "screenshots"));
const only = process.argv[3] ? new RegExp(process.argv[3]) : null;

async function newPage(context, action, pattern) {
  const found = new Promise(done => {
    async function check(page) {
      await page.waitForLoadState().catch(() => {});
      if (!pattern.test(decodeURIComponent(page.url()))) return;
      context.off("page", check);
      done(page);
    }
    context.on("page", check);
  });
  await action();
  return found;
}

const tools = page => page.getByRole("dialog", { name: "课程与录像" });
const dockButton = (page, name) => page.getByRole("navigation", { name: "播放工具栏" }).getByRole("button", { name }).first();

async function fillQueue(page) {
  await dockButton(page, "课程与录像").click();
  await tools(page).getByLabel("选择 周五 第3节 11月27日").check();
  await tools(page).getByLabel("选择 周五 第4节 11月27日").check();
  await tools(page).getByRole("button", { name: "读取所选课时（2）" }).click();
  await tools(page).getByText(/已从 2 节课读取/).waitFor({ timeout: 60_000 });
}

const cases = [
  { name: "01-桌面1440-浅色", viewport: { width: 1440, height: 900 } },
  { name: "02-桌面1440-深色", viewport: { width: 1440, height: 900 }, colorScheme: "dark" },
  { name: "03-桌面1280-双画面", viewport: { width: 1280, height: 800 }, feeds: "2" },
  { name: "04-桌面1440-语音文本", viewport: { width: 1440, height: 900 }, tab: "语音文本" },
  { name: "05-桌面1440-语音文本-深色", viewport: { width: 1440, height: 900 }, colorScheme: "dark", tab: "语音文本" },
  { name: "06-桌面1280-工具栏提示与开关", viewport: { width: 1280, height: 800 },
    async flow(page) {
      await dockButton(page, "切换播放宽度").click();
      await page.waitForTimeout(300);
      await dockButton(page, "语音转录").hover();
      await page.waitForTimeout(700);
    } },
  { name: "07-桌面1280-课程与录像", viewport: { width: 1280, height: 800 }, dialog: "课程与录像" },
  { name: "08-桌面1280-课程与录像-课件与转录-深色", viewport: { width: 1280, height: 800 }, colorScheme: "dark",
    async flow(page) {
      await page.getByRole("button", { name: "语音文本", exact: true }).click();
      await dockButton(page, "课件").click();
      await page.waitForTimeout(500);
    } },
  { name: "09-桌面1280-课程与录像-批量队列", viewport: { width: 1280, height: 800 },
    async flow(page) {
      await fillQueue(page);
      await tools(page).getByRole("heading", { name: /挑选画面并保存/ }).scrollIntoViewIfNeeded();
      await page.waitForTimeout(400);
    } },
  { name: "10-桌面1280-保存页", viewport: { width: 1280, height: 800 },
    async flow(page, context) {
      await fillQueue(page);
      return newPage(context, () => tools(page).getByRole("button", { name: /下载已勾选的 2 个视频/ }).click(),
        /named-downloads\.html#klassSave:/);
    } },
  { name: "11-桌面1280-教辅与习题", viewport: { width: 1280, height: 800 },
    async flow(page) {
      await page.getByRole("button", { name: "语音文本", exact: true }).click();
      await dockButton(page, "教辅与习题").click();
      await page.waitForTimeout(1200);
    } },
  { name: "12-桌面1280-课件提取页-深色", viewport: { width: 1280, height: 800 }, colorScheme: "dark",
    async flow(page, context) {
      await dockButton(page, "课件").click();
      return newPage(context, () => tools(page).getByRole("button", { name: "打开提取工具" }).click(), /slides-panel\.html/);
    } },
  { name: "13-桌面1280-外观设置", viewport: { width: 1280, height: 800 }, dialog: "外观设置" },
  { name: "14-窄窗口1024", viewport: { width: 1024, height: 700 }, full: true },
  { name: "15-平板768", viewport: { width: 768, height: 1024 }, full: true },
  { name: "16-平板768-课程与录像", viewport: { width: 768, height: 1024 }, dialog: "课程与录像" },
  { name: "17-手机390", viewport: { width: 390, height: 844 }, full: true },
  { name: "18-手机390-深色-语音文本", viewport: { width: 390, height: 844 }, colorScheme: "dark", tab: "语音文本", full: true },
  { name: "19-手机390-深色-课程与录像", viewport: { width: 390, height: 844 }, colorScheme: "dark", dialog: "课程与录像" },
];

const reviewCases = [
  { name: "20-离线复习页-浅色", file: "中文试听课/复习.html", viewport: { width: 1280, height: 860 } },
  { name: "21-离线复习页-深色", file: "中文试听课/复习.html", viewport: { width: 1280, height: 860 }, colorScheme: "dark" },
  { name: "22-离线教辅页", file: "中文试听课/教辅.html", viewport: { width: 1280, height: 860 } },
  { name: "23-离线复习页-手机", file: "演示课时/复习.html", viewport: { width: 390, height: 844 }, full: true },
];

async function shoot(item) {
  const session = await openReplay({ viewport: item.viewport, colorScheme: item.colorScheme, feeds: item.feeds });
  const { page, context } = session;
  try {
    page.on("dialog", dialog => dialog.accept());
    await page.getByRole("navigation", { name: "播放工具栏" }).waitFor();
    await page.locator("video").first().evaluate(video => video.readyState >= 1 || new Promise(done => {
      video.addEventListener("loadeddata", done, { once: true });
      setTimeout(done, 3000);
    }));
    if (item.tab) await page.getByRole("button", { name: item.tab, exact: true }).click();
    if (item.dialog) {
      await dockButton(page, item.dialog).click();
      await page.waitForTimeout(400);
    }
    const target = (await item.flow?.(page, context)) || page;
    await target.waitForTimeout(500);
    await target.screenshot({ path: join(output, item.name + ".png"), fullPage: Boolean(item.full) });
    console.log("已保存", item.name);
  } finally {
    await session.close();
  }
}

async function shootReview(browser, item) {
  const context = await browser.newContext({ viewport: item.viewport, colorScheme: item.colorScheme || "light" });
  try {
    const page = await context.newPage();
    await page.goto(pathToFileURL(join(__dirname, "..", item.file)).href);
    await page.waitForTimeout(800);
    await page.screenshot({ path: join(output, item.name + ".png"), fullPage: Boolean(item.full) });
    console.log("已保存", item.name);
  } finally {
    await context.close();
  }
}

(async () => {
  await mkdir(output, { recursive: true });
  for (const item of cases) {
    if (only && !only.test(item.name)) continue;
    await shoot(item);
  }
  const review = reviewCases.filter(item => !only || only.test(item.name));
  if (review.length) {
    const browser = await chromium.launch({ channel: "chromium", executablePath: process.env.KLASS_CHROME || undefined });
    try {
      for (const item of review) await shootReview(browser, item);
    } finally {
      await browser.close();
    }
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
