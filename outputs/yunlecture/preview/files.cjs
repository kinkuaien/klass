// 校验保存页对失效链接、暂停、取消和大批量转录的处理。只写临时浏览器的 OPFS。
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
      // 加速无进展计时，验证暂停跨过超时阈值后仍可继续。
      const timeout = window.setTimeout.bind(window);
      window.setTimeout = (callback, delay, ...args) =>
        timeout(callback, delay === 120_000 && window.stalling ? 250 : delay, ...args);
      window.fetch = async (url, { signal, headers }) => {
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
        window.stalling = (name === "stall" || name === "pause") && attempt === 1;
        if (["pause", "range", "mismatch"].includes(name)) {
          const meta = { "content-length": "8", "accept-ranges": "bytes", etag: name === "pause" ? 'W/"v1"' : '"v1"' };
          if (attempt === 1) return new Response(new ReadableStream({
            start(controller) {
              controller.enqueue(binary);
              window.finishStream = () => {
                controller.enqueue(new Uint8Array([5, 6, 7, 8]));
                controller.close();
              };
            },
            cancel() { window.cancelled = true; },
          }), { headers: meta });
          const request = new Headers(headers);
          window.range = [request.get("Range"), request.get("If-Range")];
          return new Response(new Uint8Array([5, 6, 7, 8]), {
            status: 206, headers: { ...meta, "content-length": "4",
              "content-range": name === "range" ? "bytes 4-7/8" : "bytes 0-3/8" },
          });
        }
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
    await video.locator("#pause").click();
    await video.getByText("已暂停", { exact: true }).waitFor();
    await video.locator("#cancel").click();
    await video.locator("#retry:enabled").waitFor();
    assert.equal(await video.locator("#pause").isVisible(), false);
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
    const start = async (...names) => {
      const page = await create(names.map(name => ({ name: name + ".mp4", url: "https://preview.invalid/" + name })), "klassSave");
      assert.equal(await page.locator("#pause").isVisible(), false);
      await page.locator("#save").click();
      await page.waitForFunction(() => document.querySelector(".file progress").position === 0.5);
      await page.getByRole("button", { name: "暂停保存" }).click();
      await page.getByText("已暂停", { exact: true }).waitFor();
      return page;
    };
    const read = (page, name) => page.evaluate(async name => {
      const root = await navigator.storage.getDirectory();
      const file = await (await root.getFileHandle(name + ".mp4")).getFile();
      return Array.from(new Uint8Array(await file.arrayBuffer()));
    }, name);
    const paused = await start("pause", "after");
    await paused.evaluate(() => finishStream());
    // 另一标签页仍能保存同名文件，且不会覆盖已暂停任务的写入目标。
    const separate = await create([{ name: "pause.mp4", url: "https://preview.invalid/other" }], "klassSave");
    await separate.locator("#save").click();
    await separate.getByText("1 / 1 已保存", { exact: true }).waitFor();
    assert.deepEqual(await read(separate, "pause (1)"), [1, 2, 3, 4]);
    await paused.waitForTimeout(350);
    assert.equal(await paused.locator(".file progress").first().evaluate(bar => bar.position), 0.5);
    assert.deepEqual(await paused.evaluate(() => tries), { pause: 1 });
    await paused.getByText("0 / 2 已保存", { exact: true }).waitFor();
    await paused.evaluate(() => {
      const button = document.querySelector("#pause");
      button.click();
      button.click();
    });
    await paused.getByText("已暂停", { exact: true }).waitFor();
    await paused.getByRole("button", { name: "继续保存" }).click();
    await paused.getByText("2 / 2 已保存", { exact: true }).waitFor();
    await paused.locator("#pause").waitFor({ state: "hidden" });
    assert.deepEqual(await read(paused, "pause"), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.deepEqual(await paused.evaluate(() => tries), { pause: 1, after: 1 });
    const ranged = await start("range");
    await ranged.waitForFunction(() => window.cancelled);
    await ranged.getByRole("button", { name: "继续保存" }).click();
    await ranged.getByText("1 / 1 已保存", { exact: true }).waitFor();
    assert.deepEqual(await ranged.evaluate(() => window.range), ["bytes=4-", '"v1"']);
    assert.deepEqual(await read(ranged, "range"), [1, 2, 3, 4, 5, 6, 7, 8]);
    const mismatch = await start("mismatch");
    await mismatch.locator("#pause").click();
    await mismatch.locator('.file[data-state="failed"]').waitFor();
    assert.equal((await lengths())["mismatch.mp4"], undefined);
    const transcript = await create([{ name: "时间.txt", text: "[00:03] 示例" },
      { name: "时间.srt", text: "1\r\n00:00:03,000 --> 00:00:04,000\r\n示例" }], "klassText");
    // 在首次创建写入器时暂停，避免依赖小文件的写入耗时。
    await transcript.evaluate(() => {
      const createWriter = FileSystemFileHandle.prototype.createWritable;
      FileSystemFileHandle.prototype.createWritable = function (...args) {
        if (this.name === "时间.txt") document.querySelector("#pause").click();
        return createWriter.apply(this, args);
      };
    });
    await transcript.locator("#save").click();
    await transcript.getByText("已暂停", { exact: true }).waitFor();
    await transcript.getByText("等待保存", { exact: true }).waitFor();
    await transcript.getByRole("button", { name: "继续保存" }).press("Space");
    await transcript.getByText("2 / 2 已保存", { exact: true }).waitFor();
    assert.deepEqual(await transcript.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      return Promise.all(["时间.txt", "时间.srt"].map(async name => (await (await root.getFileHandle(name)).getFile()).text()));
    }), ["[00:03] 示例", "1\r\n00:00:03,000 --> 00:00:04,000\r\n示例"]);
    console.log("通过 暂停跨超时、队列冻结、多页同名、同一连接继续、分段续传、错误偏移拒写与转录暂停");
    console.log("通过 大批量转录压缩、关闭回收、多任务、短文件、空文件、错误页、卡住后跳到下一项、停止与重试");
  } finally {
    await close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
