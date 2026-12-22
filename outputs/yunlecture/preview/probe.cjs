// 调试用：打开模拟回放并在页面里执行一段表达式。node probe.cjs "<js>" [宽] [高] [dark]
const { openReplay } = require("./harness.cjs");

(async () => {
  let [expression, width = "1440", height = "900", scheme] = process.argv.slice(2);
  if (expression.startsWith("@")) expression = require("node:fs").readFileSync(expression.slice(1), "utf8");
  const session = await openReplay({ viewport: { width: Number(width), height: Number(height) }, colorScheme: scheme });
  try {
    await session.page.getByRole("navigation", { name: "播放工具栏" }).waitFor();
    await session.page.waitForTimeout(600);
    console.log(JSON.stringify(await session.page.evaluate(expression), null, 1));
  } finally {
    await session.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
