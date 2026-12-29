// 在真实扩展工具页解码 60 秒模拟录像，再用 python-pptx 读回导出文件。
const assert = require("node:assert/strict");
const { join } = require("node:path");
const { execFileSync } = require("node:child_process");
const { openReplay } = require("./harness.cjs");
const { fixture } = require("./fixture.cjs");

async function run() {
  const { context, close } = await openReplay();
  try {
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker", { timeout: 6000 });
    const tool = await context.newPage();
    tool.setDefaultTimeout(12000);
    await tool.goto(new URL("slides-panel.html", worker.url()).href);
    await tool.locator("#file").setInputFiles(join(fixture(), "录像.mp4"));
    await tool.locator("#workspace").waitFor();
    await tool.locator("#scan-start").fill("1:62");
    await tool.locator("#extract").click();
    await tool.getByText(/时间格式无效/).waitFor();
    await tool.locator("#scan-start").fill("00:04");
    await tool.locator("#scan-end").fill("0:55");
    await tool.locator("#sensitivity").selectOption("fine");
    await tool.locator("#preview-start").click();
    await tool.getByText(/正在预览 00:00:04/).waitFor();
    assert.equal(await tool.locator("#video").evaluate(video => video.currentTime), 4);
    await tool.evaluate(() => {
      const observer = new MutationObserver(() => {
        if (!document.querySelector("#frames li")) return;
        observer.disconnect();
        document.querySelector("#cancel").click();
      });
      observer.observe(document.querySelector("#frames"), { childList: true });
    });
    await tool.locator("#extract").click();
    await tool.locator("#continue-scan").waitFor();
    await tool.locator("#frames input").first().uncheck();
    await tool.locator("#continue-scan").click();
    await tool.getByText(/已识别 3 页/).waitFor();
    assert.equal(await tool.locator("#frame-count").textContent(), "已选 2 / 3 页");
    assert.match(await tool.locator("#frames label").first().textContent(), /00:00:05/);
    await tool.locator("#frames .enlarge").first().click();
    await tool.locator("#toggle-frame").click();
    await tool.keyboard.press("ArrowRight");
    assert.match(await tool.locator("#toggle-frame").textContent(), /第 2 页/);
    await tool.locator("#toggle-frame").click();
    await tool.keyboard.press("Escape");
    assert.equal(await tool.locator("#frame-count").textContent(), "已选 2 / 3 页");
    const [item] = await Promise.all([tool.waitForEvent("download"), tool.locator("#export").click()]);
    assert.equal(item.suggestedFilename(), "录像_课件.pptx");
    const python = process.env.KLASS_PYTHON || (process.platform === "win32" ? "python" : "python3");
    execFileSync(python, ["-I", "-c", [
      "import sys", "from pptx import Presentation", "doc = Presentation(sys.argv[1])",
      "assert len(doc.slides) == 2", "photos = [slide.shapes[0].image for slide in doc.slides]",
      "assert all(pic.size == (960, 540) for pic in photos)", "assert photos[0].blob != photos[1].blob",
    ].join("\n"), await item.path()]);
    await tool.locator("#scan-start").fill("22");
    await tool.locator("#scan-end").fill("35");
    await tool.locator("#extract").click();
    await tool.getByText(/已识别 1 页/).waitFor();
    assert.match(await tool.locator("#frames label").first().textContent(), /00:00:23/);
    console.log("通过 截取时段、灵敏度、取消后续扫、保留选页、放大预览和 PPTX 内容检查");
  } finally { await close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
