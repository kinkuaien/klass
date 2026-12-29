// 运行实际 worker；用虚拟的课时标签和内存队列复现慢加载、过期地址等情形。
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

async function run() {
  const storage = {};
  const on = { addListener() {} };
  const events = { onClicked: on };
  let opened = 0, closed = 0;
  const tabs = {
    async create() { return { id: ++opened }; },
    async remove() { closed++; },
  };
  const chrome = {
    runtime: { getURL: name => name, onMessage: on, onInstalled: on },
    action: events, contextMenus: events, tabCapture: { onStatusChanged: on },
    downloads: { onDeterminingFilename: on, onChanged: on, onErased: on }, tabs,
    storage: { session: {
      get: async key => ({ [key]: storage[key] }),
      set: async changes => Object.assign(storage, changes),
    } },
  };
  const context = vm.createContext({
    chrome, URL, URLSearchParams, crypto: { randomUUID }, TextEncoder,
    setTimeout: callback => queueMicrotask(callback),
    importScripts: (...names) => names.forEach(load),
  });
  function load(file) {
    vm.runInContext(readFileSync(join(__dirname, "../extension", file), "utf8"), context, { filename: file });
  }
  load("worker.js");
  const { title, subtitle } = vm.runInContext("replayFiles", context);
  const lesson = { course: "数据结构", date: "11月27日", section: 3 };
  assert.equal(title(lesson), "11 月 27 日 第 3 节 数据结构");
  assert.throws(() => title({ ...lesson, date: "2月30日" }), /有效的上课日期/);
  assert.ok(Buffer.byteLength(title({ ...lesson, course: "🖥️课".repeat(150) })) < 214);
  const srt = subtitle({ name: "转录.txt", text: "[00:01] 甲\n[00:01] 乙\n[01:00:01] 丙", duration: 3602.125 });
  assert.match(srt.text, /甲 乙/);
  assert.match(srt.text, /01:00:01,000 --> 01:00:02,125/);
  assert.equal(srt.text.split("-->").length, 3);
  assert.match(subtitle({ name: "转录.txt", text: "[00:01] 句子" }).text, /00:00:06,000/);
  assert.throws(() => subtitle({ name: "转录.txt", text: "[00:02] 甲\n[00:01] 乙" }), /时间戳顺序/);

  const address = "https://course.ynu.edu.cn/learn/videoreview/demo?id=4&semester=秋季&week=13&weekDay=周五&realSection=3";
  const sender = { url: address, tab: { windowId: 4 } };
  const scan = (url, text) => context.scanReplayLesson(url, sender, text);
  const update = (message, url = address) => context.updateReplayQueue(message, url);
  const camera = (label, path) => ({ ...lesson, label, extension: "mp4", url: "https://media.invalid/" + path });
  const video = camera("屏幕画面", "old.mp4");
  const room = camera("教师画面", "room.mp4");
  let readCount = 0;
  const partial = "[00:01] 甲";
  const full = partial + "\n[00:02] 乙";
  tabs.sendMessage = async (_, { target }) => target === "klass-batch-source" ? { items: [video, room] } :
    { ...lesson, text: ++readCount < 3 ? partial : full };
  const result = await scan(address, false);
  assert.equal(result.file.text, full);
  assert.equal(result.items.length, 2);
  const refreshed = camera("屏幕画面", "new.mp4");
  const queue = await update({ type: "queue-add", items: [refreshed] }, address + "&from=mock");
  assert.equal(queue.items.length, 2);
  assert.equal(queue.items.filter(row => row.label === "屏幕画面").length, 1);
  assert.ok(!JSON.stringify(storage).includes("old.mp4"));
  const spring = address.replace("秋季", "春季");
  assert.equal((await update({ type: "queue-list" }, spring)).items.length, 0);
  await assert.rejects(scan(spring, true), /当前课程/);
  tabs.sendMessage = async (_, { target }) => target === "klass-batch-source" ? null : { ...lesson, text: full };
  const noVideo = await scan(address, false);
  assert.ok(noVideo.videoError && noVideo.file.text === full);
  tabs.sendMessage = async () => ({ ...lesson, text: partial, partial: true });
  assert.match((await scan(address, true)).file.name, /_部分转录\.txt$/);
  tabs.sendMessage = async () => ({ ...lesson, text: String(++readCount) });
  await assert.rejects(scan(address, true), /仍在加载/);
  assert.equal(opened, closed);
  console.log("通过 日期、超长文件名、重复时间戳、慢转录、缺失录像、跨学期隔离与换源去重");
}
run().catch(error => { console.error(error); process.exitCode = 1; });
