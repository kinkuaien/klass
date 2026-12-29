// 校验保存页对失效链接、中途取消和大批量转录的处理。只写临时浏览器的 OPFS。
const assert = require("node:assert/strict");
const { openReplay } = require("./harness.cjs");

async function run() {
  const { context, close } = await openReplay();
  try {
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker", { timeout: 5000 });
    const create = async (files, kind) => {
      const opened = context.waitForEvent("page", { timeout: 6000 });
      await worker.evaluate(([data, name]) => openSavePage(data, name), [files, kind]);
      const page = await opened;
      page.setDefaultTimeout(6000);
      await page.waitForURL(/named-downloads\.html#klass/);
      await page.locator(".file").first().waitFor();
      return page;
    };
    const large = "[00:01] 一份完全虚构的课堂转录。\r\n".repeat(8000);
    const text = await create([{ name: "示例.txt", text: large }], "klassText");
    const key = new URL(text.url()).hash.slice(1);
    assert.ok(await worker.evaluate(async key => Boolean((await chrome.storage.session.get(key))[key].gzip), key));
    const other = await create([{ name: "另一课.txt", text: large }], "klassText");
    const otherKey = new URL(other.url()).hash.slice(1);
    await other.close();
    await text.reload();
    await text.locator("#save:enabled").waitFor();
    await text.evaluate(() => { window.showDirectoryPicker = () => navigator.storage.getDirectory(); });
    await text.locator("#save").click();
    await text.getByText("1 / 1 已保存", { exact: true }).waitFor();
    assert.equal(await text.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      return (await (await root.getFileHandle("示例.txt")).getFile()).text();
    }), large);
    await text.close();

    // 模拟用户已经授权了一台录像服务器，无需对真实来源授权或建立连接。
    await context.addInitScript(() => {
      if (location.protocol !== "chrome-extension:") return;
      chrome.permissions.contains = async () => true;
      window.showDirectoryPicker = () => navigator.storage.getDirectory();
      window.tries = {};
      // 只快进故意让响应正文卡住的那一次，真实任务仍使用两分钟的无进展阈值。
      const timeout = window.setTimeout.bind(window);
      window.setTimeout = (callback, delay, ...args) =>
        timeout(callback, delay === 120_000 && window.stalling ? 250 : delay, ...args);
      window.fetch = async (url, { signal }) => {
        const name = new URL(url).pathname.slice(1);
        const attempt = tries[name] = (tries[name] || 0) + 1;
        const binary = new Uint8Array([1, 2, 3, 4]);
        if (name === "retry") {
          if (attempt === 1) return new Response("busy", { status: 503 });
        }
        if (name === "short" && attempt === 1) return new Response(binary, { headers: { "content-length": "9" } });
        if (name === "empty" && attempt === 1) return new Response(new Uint8Array());
        if (name === "expired" && attempt === 1) return new Response("expired", { status: 403 });
        if (name === "login" && attempt === 1) return new Response("<html>", { headers: { "content-type": "text/html" } });
        window.stalling = name === "stall" && attempt === 1;
        if ((name === "stop" || name === "stall") && attempt === 1) return new Response(new ReadableStream({
          start(controller) {
            controller.enqueue(binary);
            signal.addEventListener("abort", () => controller.error(signal.reason), { once: true });
          },
        }));
        return new Response(binary, { headers: { "content-length": "4" } });
      };
    });
    const items = ["retry", "short", "empty", "expired", "login", "stall", "next", "stop"].map(name =>
      ({ name: name + ".mp4", url: "https://preview.invalid/" + name }));
    const video = await create(items, "klassSave");
    assert.equal(await worker.evaluate(async key => Object.hasOwn(await chrome.storage.session.get(key), key), otherKey), false);
    await video.locator("#save").click();
    await video.waitForFunction(() => tries.stop === 1);
    await video.locator("#cancel").click();
    await video.locator("#retry:enabled").waitFor();
    assert.equal(await video.locator('.file[data-state="failed"]').count(), 5);
    await video.getByText(/录像传输 2 分钟无进展/).waitFor();
    assert.equal(await video.locator('.file[data-state="stopped"]').count(), 1);
    const lengths = () => video.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const result = {};
      for await (const entry of root.values()) if (entry.name.endsWith(".mp4")) result[entry.name] = (await entry.getFile()).size;
      return result;
    });
    assert.deepEqual(await lengths(), { "retry.mp4": 4, "next.mp4": 4 });
    await video.getByRole("button", { name: "只重试此项 stall.mp4" }).click();
    await video.getByText("3 / 8 已保存", { exact: true }).waitFor();
    assert.deepEqual(await lengths(), { "retry.mp4": 4, "next.mp4": 4, "stall.mp4": 4 });
    assert.equal(await video.evaluate(() => tries.short), 1);
    await video.locator("#retry").click();
    await video.getByText("8 / 8 已保存", { exact: true }).waitFor();
    assert.deepEqual(await lengths(), Object.fromEntries(items.map(file => [file.name, 4])));
    assert.deepEqual(await video.evaluate(() => tries), { retry: 2, short: 2, empty: 2, expired: 2, login: 2, stall: 2, next: 1, stop: 2 });
    console.log("通过 大批量转录压缩、关闭回收、多任务、短文件、空文件、错误页、卡住后跳到下一项、停止与重试");
  } finally {
    await close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
