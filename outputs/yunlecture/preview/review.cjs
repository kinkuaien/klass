// 以用户双击打开的 file: 页面验收离线复习，切断所有网络。
const assert = require("node:assert/strict");
const { readFile, cp } = require("node:fs/promises");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");
const { fixture } = require("./fixture.cjs");

async function run() {
  const dir = fixture();
  const href = pathToFileURL(join(dir, "复习.html")).href;
  const browser = await chromium.launch({ executablePath: process.env.KLASS_CHROME || undefined });
  try {
    const context = await browser.newContext({ offline: true, viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(href);
    await page.locator("#bookmark:enabled").waitFor();
    assert.ok(await page.locator("#study-collection-link").isHidden(), "应隐藏不存在的分段汇总");
    assert.ok(await page.locator("#study-link").isVisible());
    const search = page.locator("#search");
    await search.fill("数组 有序");
    assert.equal(await page.locator(".segment").count(), 1);
    assert.equal(await page.locator(".segment mark").count(), 2);
    await search.fill(".*[]");
    assert.equal(await page.locator(".segment").count(), 0);
    await page.locator("#locate-caption").click();
    assert.equal(await search.inputValue(), "");
    await page.locator("#caption-toggle").click();
    assert.equal(await page.locator("video").evaluate(v => v.textTracks[0].mode), "showing");
    await page.locator("video").evaluate(async v => {
      v.currentTime = 13;
      await v.play();
      v.pause();
    });
    await page.waitForFunction(() => document.querySelector(".segment[aria-current=true]")?.textContent.includes("右端"));
    await page.locator("#bookmark").click();
    await page.locator("#bookmark").click();
    assert.equal(await page.locator("#bookmark-list li").count(), 1);
    await page.reload();
    await page.locator("#resume").waitFor();
    await page.locator("#bookmarks summary").click();
    const [download] = await Promise.all([page.waitForEvent("download"), page.locator("#bookmark-download").click()]);
    const exported = await readFile(await download.path(), "utf8");
    assert.match(exported, /\[00:00:13\].+右端/);
    await page.locator("#resume").click();
    const time = await page.locator("video").evaluate(v => { v.pause(); return v.currentTime; });
    assert.ok(time >= 13 && time < 15);
    const other = join(dir, "另一节");
    for (const name of ["复习.html", "review.css", "review.js", "录像.mp4", "slides"]) {
      await cp(join(dir, name), join(other, name), { recursive: true });
    }
    await page.goto(pathToFileURL(join(other, "复习.html")).href);
    await page.locator("#bookmark:enabled").waitFor();
    assert.ok(await page.locator("#bookmarks").isHidden() && await page.locator("#resume").isHidden());
    await page.goto(href + "#t=35");
    await page.waitForFunction(() => document.querySelector("video").currentTime === 35);
    assert.ok(await page.locator("#resume").isHidden());
    await page.locator("#remember").uncheck();
    await page.locator("#bookmarks summary").click();
    await page.locator("#bookmark-list button").last().click();
    await page.goto(href);
    await page.reload();
    await page.locator("#bookmark:enabled").waitFor();
    assert.ok(await page.locator("#bookmarks").isHidden() && await page.locator("#resume").isHidden());
    assert.ok(!await page.locator("#remember").isChecked());
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", { get() { throw new Error("本地存储不可用"); } });
    });
    await page.reload();
    await page.locator("#playback-notice").waitFor();
    await page.locator("#bookmark").click();
    assert.ok(await page.locator("#bookmark-download").isVisible());
    assert.deepEqual(errors, []);
    console.log("通过 离线搜索、字幕、回看重点、导出、播放进度、课时隔离、禁用存储与时间锚点");
  } finally { await browser.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
