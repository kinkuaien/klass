// npm run preview：打开可交互的模拟回放。npm test：无界面回归检查。
const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { openReplay, lessons, lessonAddress } = require("./harness.cjs");

const smoke = process.argv.includes("--smoke");

// 把任意 CSS 颜色（含 color-mix / oklab）转成 sRGB，再算 WCAG 对比度。
const contrastScript = `(() => {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const rgb = color => {
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = "#000";
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
  };
  const luminance = color => {
    const [r, g, b] = rgb(color).map(value => {
      const channel = value / 255;
      return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  window.klassContrast = (foreground, background) => {
    const [high, low] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
    return (high + 0.05) / (low + 0.05);
  };
})()`;

function overlaps(a, b) {
  return a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
}

async function rects(page) {
  return page.evaluate(() => {
    const box = element => {
      const { left, top, right, bottom } = element.getBoundingClientRect();
      return { left: left + scrollX, top: top + scrollY, right: right + scrollX, bottom: bottom + scrollY };
    };
    const dock = document.querySelector("klass-dock");
    return {
      dock: dock && box(dock),
      after: dock?.previousElementSibling?.className || "",
      player: box(document.querySelector(".player_box_container")),
      sidebar: box(document.querySelector(".right_panel_container")),
      tabs: box(document.querySelector(".left-tabs")),
      directory: box(document.querySelector(".menu_drawer")),
      scrollable: document.scrollingElement.scrollHeight > innerHeight,
    };
  });
}

async function timestampContrast(page) {
  await page.evaluate(contrastScript);
  return page.evaluate(() => [...document.querySelectorAll("[data-ynlv-timecode]")].map(element => {
    const style = getComputedStyle(element);
    let background = style.backgroundColor;
    for (let node = element.parentElement; /rgba\(0, 0, 0, 0\)|transparent/.test(background) && node; node = node.parentElement) {
      background = getComputedStyle(node).backgroundColor;
    }
    return klassContrast(style.color, background);
  }));
}

// 扩展用 chrome.tabs.create 打开的页面，触发 page 事件时地址可能还是空白，载入后再按地址匹配。
async function newExtensionPage(context, action, pattern) {
  const found = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      context.off("page", check);
      reject(new Error("没有打开 " + pattern));
    }, 60_000);
    async function check(page) {
      await page.waitForLoadState().catch(() => {});
      if (!pattern.test(decodeURIComponent(page.url()))) return;
      clearTimeout(timer);
      context.off("page", check);
      resolve(page);
    }
    context.on("page", check);
  });
  await action();
  return found;
}

async function checkLayout(width, height, colorScheme) {
  const session = await openReplay({ headless: true, viewport: { width, height }, colorScheme });
  try {
    const { page } = session;
    await page.getByRole("navigation", { name: "播放工具栏" }).waitFor();
    await page.waitForTimeout(400);
    const layout = await rects(page);
    assert.ok(layout.dock, `${width}px：工具栏应嵌在页面中`);
    assert.match(layout.after, /player_box_container/, `${width}px：工具栏应紧跟播放器`);
    for (const name of ["player", "sidebar", "tabs", "directory"]) {
      assert.ok(!overlaps(layout.dock, layout[name]), `${width}px：工具栏不应遮挡 ${name}`);
    }
    const contrast = await timestampContrast(page);
    assert.ok(contrast.length >= 2 && contrast.every(value => value >= 4.5),
      `${width}px ${colorScheme || "light"}：时间戳对比度 ${contrast.map(value => value.toFixed(2)).join(", ")}`);
    if (width < 1000) assert.ok(layout.scrollable, `${width}px：窄窗口应可纵向滚动`);
    if (width <= 510) {
      await page.locator("klass-dock").getByRole("button", { name: "课程与录像" }).click();
      const tabs = page.locator(".klass-jump");
      await tabs.waitFor();
      assert.equal(await tabs.locator("button:visible").count(), 6);
      assert.ok(await tabs.evaluate(nav => nav.scrollWidth <= nav.clientWidth + 1), "所有分区都应完整可见");
      await tabs.getByRole("button", { name: "多节批量" }).click();
      const batch = page.locator("#klass-multi");
      assert.ok(await batch.evaluate(card => card.scrollWidth <= card.clientWidth + 1), "批量面板有横向溢出");
    }
    return { width, contrast: Math.min(...contrast).toFixed(2) };
  } finally {
    await session.close();
  }
}

async function run() {
  const session = await openReplay({ headless: smoke });
  const { context, page } = session;
  try {
    const dock = page.getByRole("navigation", { name: "播放工具栏" });
    await dock.waitFor();
    console.log("已加载 klass 回放预览");
    if (!smoke) {
      console.log("在预览窗口体验页面，关闭窗口结束。地址栏加 &feeds=2 可看双画面。");
      await new Promise(resolve => context.once("close", resolve));
      return;
    }
    page.on("dialog", dialog => dialog.accept());
    await page.locator(".menu_drawer[data-ynlv-directory]").waitFor();
    await page.locator(".right_panel_container[data-ynlv-stage-side]").waitFor();

    // 工具栏：文字标签、提示、键盘、开关状态
    for (const name of ["课程与录像", "语音转录", "课件", "教辅与习题", "外观设置", "专注播放", "切换播放宽度"]) {
      await dock.getByRole("button", { name }).first().waitFor();
    }
    assert.equal(await dock.getByRole("button", { name: "语音转录" }).getAttribute("data-tip"),
      "打开语音文本，下载带时间戳的 TXT 或 SRT 字幕");
    await dock.getByRole("button", { name: "课程与录像" }).focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.evaluate(() => document.querySelector("klass-dock").shadowRoot.activeElement?.dataset.id), "transcript");
    const focusButton = dock.getByRole("button", { name: "专注播放" });
    assert.equal(await focusButton.getAttribute("aria-pressed"), "false");
    await focusButton.click();
    await page.locator("html[data-ynlv-focus]").waitFor({ state: "attached" });
    assert.equal(await focusButton.getAttribute("aria-pressed"), "true");
    assert.equal(await focusButton.locator(".dock-state").textContent(), "开");
    await focusButton.click();
    await page.locator("html:not([data-ynlv-focus])").waitFor({ state: "attached" });

    // 目录当前课时
    const marker = await page.evaluate(() => getComputedStyle(document.querySelector(".el-menu-item.is-active"), "::after").content);
    assert.match(marker, /正在播放/);

    // 原有检查：外观设置、深色、课程与录像入口、全选课时
    await dock.getByRole("button", { name: "外观设置" }).click();
    await page.getByRole("button", { name: "深色", exact: true }).click();
    await page.locator("html[data-ynlv-dark]").waitFor({ state: "attached" });
    await page.keyboard.press("Escape");
    assert.ok((await timestampContrast(page)).every(value => value >= 4.5), "深色时间戳对比度");
    await dock.getByRole("button", { name: "课程与录像" }).click();
    const tools = page.getByRole("dialog", { name: "课程与录像" });
    await tools.getByRole("heading", { name: "课件下载" }).waitFor();
    await tools.getByText("生成教辅与课后习题", { exact: true }).waitFor();
    await tools.getByLabel("全选课时").check();
    assert.equal(await tools.getByLabel("全选课时").isChecked(), true);
    await tools.getByText(`已选 ${lessons.length} / ${lessons.length} 节`).waitFor();
    await tools.getByRole("button", { name: "取消全部选择" }).click();

    // 分路视频命名、原课件附件
    await tools.getByText("保存为 11 月 27 日 第 3 节 数据结构_屏幕画面.mp4").waitFor();
    await tools.getByRole("button", { name: "下载原课件：二分查找.pptx" }).waitFor();

    // 本节转录（弹窗内）：先提示打开语音文本，再下载
    await tools.getByRole("button", { name: "关闭课程与录像" }).click();
    await page.getByRole("button", { name: "语音文本", exact: true }).click();
    await dock.getByRole("button", { name: "课程与录像" }).click();
    await tools.getByText("已读到 8 段，全部带时间戳。").waitFor();
    const [single] = await Promise.all([
      page.waitForEvent("download"),
      tools.getByRole("button", { name: "下载本节转录 TXT" }).click(),
    ]);
    assert.equal(single.suggestedFilename(), "11 月 27 日 第 3 节 数据结构_转录.txt");
    const [srt] = await Promise.all([
      page.waitForEvent("download"),
      tools.getByRole("button", { name: "下载本节字幕 SRT" }).click(),
    ]);
    assert.equal(srt.suggestedFilename(), "11 月 27 日 第 3 节 数据结构_转录.srt");
    const body = await readFile(await srt.path(), "utf8");
    assert.match(body, /00:00:01,000 --> 00:00:06,000/);
    assert.equal(body.split(" --> ").length, 9);
    await tools.getByRole("button", { name: "关闭课程与录像" }).click();

    // 语音文本里的下载按钮（原有检查）
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "下载转录 TXT", exact: true }).click(),
    ]);
    assert.match(download.suggestedFilename(), /转录\.txt$/);
    const text = await readFile(await download.path(), "utf8");
    assert.match(text, /先检查数组是否有序/);
    const [sideSrt] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "下载字幕 SRT", exact: true }).click(),
    ]);
    assert.equal(await readFile(await sideSrt.path(), "utf8"), body);
    assert.match(text, /\[00:01\] 先检查数组是否有序。/);

    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(page.url()).origin });
    await page.getByRole("button", { name: "复制转录" }).click();
    await page.getByText("已复制 8 段，含时间戳。").waitFor();
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^\[00:01\]/);

    // 「转录」工具栏按钮：切到语音文本并聚焦下载按钮
    await page.getByRole("button", { name: "本节概要", exact: true }).click();
    await dock.getByRole("button", { name: "语音转录" }).click();
    await page.waitForFunction(() => document.activeElement?.textContent === "下载转录 TXT");

    // 批量：两节课读入队列，默认只勾选屏幕画面
    await dock.getByRole("button", { name: "批量下载" }).click();
    const filter = tools.getByRole("searchbox");
    const week = tools.getByRole("combobox", { name: "按周筛选课时" });
    await week.selectOption("第12周");
    assert.equal(await tools.locator(".lesson-row").count(), 2);
    await week.selectOption("");
    await filter.fill("第13周 周五");
    assert.equal(await tools.locator(".lesson-row").count(), 2);
    await tools.getByRole("button", { name: "选择筛选结果" }).click();
    await filter.clear();
    await tools.getByRole("button", { name: "读取所选课时（2）" }).click();
    await tools.getByRole("button", { name: "读完本节后停止" }).click();
    await tools.getByText(/已停止，剩余 1 节已勾选/).waitFor({ timeout: 60000 });
    await tools.getByRole("button", { name: "读取所选课时（1）" }).click();
    await tools.getByText(/已从 1 节课读取 2 个视频/).waitFor({ timeout: 60000 });
    await tools.getByLabel("选择 周五 第3节 11月27日").check();
    const jump = tools.getByRole("button", { name: "查看队列（4）" });
    await jump.click();
    const queueTitle = tools.getByRole("heading", { name: /挑选画面并保存/ });
    assert.ok(await queueTitle.evaluate(h => h.matches(":focus")));
    await tools.getByRole("button", { name: "返回选课" }).click();
    assert.ok(await tools.getByRole("heading", { name: /勾选课时/ }).evaluate(h => h.matches(":focus")));
    await jump.click();
    const screen = tools.getByLabel(/下载 11 月 27 日 第 3 节 数据结构 屏幕画面/);
    const teacher = tools.getByLabel(/下载 11 月 27 日 第 3 节 数据结构 教师画面/);
    assert.equal(await screen.isChecked(), true);
    assert.equal(await teacher.isChecked(), false);
    await tools.getByRole("button", { name: "仅勾选所有教师画面" }).click();
    assert.equal(await teacher.isChecked(), true);
    assert.equal(await screen.isChecked(), false);
    await tools.getByRole("button", { name: "全部画面", exact: true }).click();
    assert.equal(await tools.locator(".klass-queue-row input:checked").count(), 4);
    await tools.getByRole("button", { name: "仅勾选所有屏幕画面" }).click();
    await tools.getByText("11 月 27 日 第 4 节 数据结构_屏幕画面.mp4").waitFor();
    const savePage = await newExtensionPage(context,
      () => tools.getByRole("button", { name: "下载已勾选的 2 个视频" }).click(), /named-downloads\.html#klassSave:/);
    await savePage.getByText("11 月 27 日 第 3 节 数据结构_屏幕画面.mp4").waitFor();
    await savePage.getByText("11 月 27 日 第 4 节 数据结构_屏幕画面.mp4").waitFor();
    assert.equal(await savePage.locator(".file").count(), 2);
    await savePage.close();

    // 批量转录 TXT
    await tools.getByLabel("选择 周三 第1节 11月25日").check();
    await tools.getByText(/转录已就绪 2 .*仅需补读 1 节/).waitFor();
    const opened = [];
    const trackPage = tab => opened.push(tab);
    context.on("page", trackPage);
    const textPage = await newExtensionPage(context,
      () => tools.getByRole("button", { name: /批量下载转录 TXT（3）/ }).click(), /named-downloads\.html#klassText:/);
    await textPage.getByText("11 月 25 日 第 1 节 数据结构_转录.txt").waitFor();
    context.off("page", trackPage);
    assert.equal(opened.length, 2, "只打开缺失的一节和保存页");
    assert.equal(await textPage.locator(".file").count(), 3);
    // 用浏览器的本地测试文件系统模拟选择文件夹，第二个文件首次写入失败。
    await textPage.evaluate(() => {
      window.showDirectoryPicker = async () => {
        const root = await navigator.storage.getDirectory();
        let created = 0;
        return {
          getFileHandle(name, options) {
            if (options?.create && ++created === 2) throw new Error("模拟写入失败");
            return root.getFileHandle(name, options);
          },
        };
      };
    });
    await textPage.locator("#save").click();
    await textPage.getByText("2 / 3 已保存", { exact: true }).waitFor();
    await textPage.locator("#save:enabled").waitFor();
    await textPage.locator("#pending").click();
    assert.equal(await textPage.locator(".file:visible").count(), 1);
    assert.equal(await textPage.locator(".file:visible .file-state").textContent(), "失败");
    await textPage.reload();
    await textPage.getByText("2 / 3 已保存", { exact: true }).waitFor();
    await textPage.evaluate(() => { window.showDirectoryPicker = () => navigator.storage.getDirectory(); });
    await textPage.locator("#save").click();
    await textPage.getByText("3 / 3 已保存", { exact: true }).waitFor();
    const saved = await textPage.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const entries = [];
      for await (const file of root.values()) entries.push(await (await file.getFile()).text());
      return entries;
    });
    assert.equal(saved.length, 3);
    assert.ok(saved.every(text => text.includes("[00:01]")));
    await textPage.close();
    await tools.getByLabel("批量转录格式").selectOption("both");
    opened.length = 0;
    context.on("page", trackPage);
    const pairPage = await newExtensionPage(context,
      () => tools.getByRole("button", { name: "批量下载 TXT + SRT（3）" }).click(), /named-downloads\.html#klassText:/);
    await pairPage.getByText("11 月 25 日 第 1 节 数据结构_转录.srt").waitFor();
    context.off("page", trackPage);
    assert.equal(opened.length, 1, "已读取的课时不应因切换格式而重复打开");
    assert.equal(await pairPage.locator(".file").count(), 6);
    await pairPage.evaluate(async () => {
      // 同名但已手改的笔记必须保留。其他两份 TXT 按内容跳过。
      const root = await navigator.storage.getDirectory();
      const original = await root.getFileHandle("11 月 25 日 第 1 节 数据结构_转录.txt");
      const write = await original.createWritable();
      await write.write("个人笔记");
      await write.close();
      window.showDirectoryPicker = async () => root;
    });
    await pairPage.locator("#save").click();
    await pairPage.getByText("6 / 6 已保存", { exact: true }).waitFor();
    assert.equal(await pairPage.getByText("已存在", { exact: true }).count(), 2);
    const actual = await pairPage.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const files = {};
      for await (const entry of root.values()) files[entry.name] = await (await entry.getFile()).text();
      return files;
    });
    assert.equal(Object.keys(actual).length, 7);
    assert.equal(actual["11 月 25 日 第 1 节 数据结构_转录.txt"], "个人笔记");
    assert.match(actual["11 月 25 日 第 1 节 数据结构_转录 (1).txt"], /先检查数组是否有序/);
    assert.equal(Object.entries(actual).filter(([k, v]) => k.endsWith(".srt") && v.includes(" --> ")).length, 3);
    await pairPage.close();
    await tools.getByRole("button", { name: "关闭课程与录像" }).click();

    // 队列按课程隔离：另一门课（id=2）看不到也清不掉 id=1 的队列
    await page.goto(lessonAddress(lessons[4]).replace("id=1", "id=2"));
    await dock.getByRole("button", { name: "课程与录像" }).click();
    await tools.getByText("队列为空。完成第 2 步后，读取到的视频会出现在这里。").waitFor();
    await tools.getByLabel("选择 周五 第4节 11月27日").check();
    await tools.getByRole("button", { name: "读取所选课时（1）" }).click();
    await tools.getByText(/已从 1 节课读取 2 个视频/).waitFor({ timeout: 60_000 });
    await tools.getByRole("button", { name: "清空本课队列（只影响当前课程）" }).click();
    await tools.getByText(/已清空本课队列中的 2 项/).waitFor();
    await tools.getByRole("button", { name: "关闭课程与录像" }).click();
    await page.goto(lessonAddress(lessons[2]));
    await dock.getByRole("button", { name: "课程与录像" }).click();
    await tools.getByRole("button", { name: "仅勾选所有教师画面" }).click();
    assert.equal(await teacher.isChecked(), true);
    assert.equal(await screen.isChecked(), false);
    await tools.getByRole("button", { name: "全部画面", exact: true }).click();
    assert.equal(await tools.locator(".klass-queue-row input:checked").count(), 4);
    await tools.getByRole("button", { name: "仅勾选所有屏幕画面" }).click();
    await tools.getByText("11 月 27 日 第 4 节 数据结构_屏幕画面.mp4").waitFor();
    assert.equal(await tools.locator(".klass-queue-row").count(), 4, "id=1 的队列切换课时后仍保留 4 项");
    await tools.getByRole("button", { name: "关闭课程与录像" }).click();

    // 模拟原站换掉播放器，并插入没有原生键盘行为的标签。
    await page.evaluate(() => {
      const player = document.querySelector(".player_box_container");
      player.replaceWith(player.cloneNode(true));
      const tab = document.createElement("div");
      tab.className = "tab-item";
      tab.textContent = "验收用标签";
      tab.addEventListener("click", () => { tab.dataset.clicked = "yes"; });
      document.querySelector(".left-tabs").append(tab);
    });
    await page.waitForFunction(() => document.querySelectorAll("klass-dock").length === 1 &&
      document.querySelector("klass-dock").previousElementSibling?.matches(".player_box_container"));
    const fixtureTab = page.locator(".left-tabs .tab-item").filter({ hasText: "验收用标签" });
    await fixtureTab.locator('xpath=self::*[@tabindex="0"]').waitFor({ state: "attached" });
    await fixtureTab.press("Space");
    assert.equal(await fixtureTab.getAttribute("data-clicked"), "yes");

    // 关闭外观后恢复原布局
    await dock.getByRole("button", { name: "外观设置" }).click();
    await page.getByRole("checkbox", { name: "启用回放外观" }).uncheck();
    await page.waitForFunction(() => !document.querySelector("klass-dock") && !document.documentElement.hasAttribute("data-ynlv-ynu"));
    assert.equal(await fixtureTab.getAttribute("tabindex"), null);
    await page.getByRole("checkbox", { name: "启用回放外观" }).check();
    await page.keyboard.press("Escape");
    await page.locator("klass-dock").waitFor({ state: "attached" });

    console.log("通过 工具栏标签与键盘、专注开关、当前课时、深色、课件和教辅入口、分路命名、单节与批量转录、默认屏幕画面队列、按课程隔离、关闭外观");
  } finally {
    await session.close();
  }
  if (!smoke) return;
  const results = [];
  for (const [width, height, scheme] of [[1440, 900], [1280, 800, "dark"], [1024, 700], [768, 1024], [390, 844, "dark"]]) {
    results.push(await checkLayout(width, height, scheme));
  }
  console.log("通过 布局检查（工具栏不遮挡、窄窗口滚动、时间戳对比度 ≥ 4.5）：" +
    results.map(item => `${item.width}px ${item.contrast}`).join("，"));
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
