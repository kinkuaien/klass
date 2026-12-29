// 使用真实扩展的教辅 iframe，模型请求由本地函数应答，无需密钥。
const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { openReplay } = require("./harness.cjs");

async function run() {
  const { page, close } = await openReplay();
  try {
    await page.getByRole("button", { name: "语音文本", exact: true }).click();
    await page.locator("klass-dock").getByRole("button", { name: "教辅与习题" }).click();
    const target = page.frameLocator('iframe[title="klass 教辅与习题"]');
    const field = id => target.locator("#" + id);
    await field("transcript").waitFor();
    const frame = page.frames().find(frame => frame.url().includes("/study-panel.html"));
    await frame.waitForFunction(() => document.querySelector("#transcript").value.includes("先检查数组是否有序"), null, {timeout: 3500});
    await frame.evaluate(() => {
      window.calls = [];
      chrome.permissions.request = async () => true;
      window.fetch = async (url, { body, signal }) => {
        const params = JSON.parse(body);
        const data = JSON.parse(params.messages.at(-1).content).资料;
        const source = Object.keys(data)[0];
        calls.push({ source, data, url: String(url) });
        if (window.block) return new Promise((resolve, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
        if (calls.length === 2) return new Response("busy", { status: 429 });
        const sources = [window.badCitation ? "UNKNOWN" : source];
        const result = {
          notes: [{ heading: "模拟讲义", body: "解决问题", sources }],
          exercises: [{ question: "怎样查找 " + source + "？", answer: "参考答案", explanation: "示例解析", sources }],
        };
        return Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] });
      };
    });
    await field("endpoint").fill("https://api.invalid/v1");
    await field("model").fill("local-sample");
    const large = "[00:01] 第一段" + "课😀".repeat(8000) + "结尾";
    await field("transcript").fill(large);
    await field("slides").fill("有序表");
    await field("part").selectOption("all");
    assert.equal(await field("part").locator("option").count(), 4);
    await field("generate").click();
    await field("retry-generation").waitFor();
    assert.match(await field("status").textContent(), /429.*1 \/ 3/);
    const answers = field("result").locator("textarea");
    await answers.first().fill("我的思路");
    await field("retry-generation").click();
    await target.locator('#status[data-tone="ok"]').waitFor();
    assert.equal(await answers.count(), 3);
    assert.equal(await answers.first().inputValue(), "我的思路");
    const calls = await frame.evaluate(() => window.calls);
    assert.deepEqual(calls.map(c => c.source), ["T1", "T2", "T2", "T3"]);
    assert.ok(calls.every(c => c.data.P1 === "有序表" && c.url === "https://api.invalid/v1/chat/completions"));
    assert.equal(calls.filter((c, i) => i !== 1).map(c => c.data[c.source]).join(""), large);
    const download = async id => {
      const [item] = await Promise.all([page.waitForEvent("download"), field(id).click()]);
      return readFile(await item.path(), "utf8");
    };
    const practice = await download("practice");
    assert.ok(practice.includes("怎样查找 T3") && !/参考答案|我的思路|解析|示例讲义/.test(practice));
    const notes = await download("export");
    assert.ok(notes.includes("我的思路") && notes.includes("参考答案") && notes.includes("引用原文") && notes.includes("T1 [00:01]"));
    await field("part").selectOption("0");
    await frame.evaluate(() => { window.badCitation = true; });
    await field("generate").click();
    await target.getByText(/出处有误/).waitFor();
    assert.equal(await answers.count(), 3, "模型返回有误时应保留原有结果");
    await frame.evaluate(() => { window.block = true; });
    await field("generate").click();
    await frame.waitForFunction(() => calls.length === 6, null, {timeout: 3500});
    await field("cancel-generation").click();
    await target.getByText("已停止生成。").waitFor();
    assert.ok(await field("generate").isEnabled());
    console.log("通过 教辅资料注入、长行切段、按段续做、引用校验、保留作答、分开导出和取消");
  } finally { await close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
