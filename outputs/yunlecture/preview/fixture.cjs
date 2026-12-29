// 每个测试进程共用一节临时课。无需读取用户下载目录或提交录像。
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { execFileSync } = require("node:child_process");

let folder;
function fixture() {
  if (!folder) {
    const path = mkdtempSync(join(tmpdir(), "klass-synthetic-"));
    process.once("exit", () => rmSync(path, { recursive: true, force: true }));
    const python = process.env.KLASS_PYTHON || (process.platform === "win32" ? "python" : "python3");
    execFileSync(python, ["-I", join(__dirname, "fixture.py"), path], { stdio: "inherit" });
    folder = path;
  }
  return folder;
}
module.exports = { fixture };
