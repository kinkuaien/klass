// 批量转录只在 Chrome 本次会话中传递。正文压缩后保存，进度单独读写。
const saveTickets = (() => {
  const indexKey = "klassSaveTasks";
  const url = key => chrome.runtime.getURL("named-downloads.html") + "#" + key;

  async function pack(files) {
    if (files.reduce((n, file) => n + (file.text?.length || 0), 0) < 65536) return files;
    const input = new Blob([JSON.stringify(files)]).stream().pipeThrough(new CompressionStream("gzip"));
    const bytes = new Uint8Array(await new Response(input).arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return { gzip: btoa(binary) };
  }

  async function read(payload) {
    if (!payload?.gzip) return payload;
    const bytes = Uint8Array.from(atob(payload.gzip), char => char.charCodeAt(0));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Response(stream).json();
  }

  // 新任务开始前回收已关闭的保存页。不影响正在刷新或复制到另一标签页的任务。
  async function remaining() {
    const index = (await chrome.storage.session.get(indexKey))[indexKey] || {};
    if (!Object.keys(index).length) return index;
    const contexts = await chrome.runtime.getContexts({ contextTypes: ["TAB"] });
    const remove = [];
    for (const [key, id] of Object.entries(index)) {
      if (contexts.some(page => page.documentUrl === url(key))) continue;
      if (!contexts.some(page => page.tabId === id) && await chrome.tabs.get(id).catch(() => null)) continue;
      remove.push(key, key + ":saved");
      delete index[key];
    }
    if (remove.length) await chrome.storage.session.remove(remove);
    return index;
  }

  async function open(key, files) {
    const payload = await pack(files);
    await navigator.locks.request("klass-open-save", async () => {
      const index = await remaining();
      const progressKey = key + ":saved";
      try {
        await chrome.storage.session.set({ [key]: payload, [progressKey]: {}, [indexKey]: index });
      } catch (error) {
        if (/quota|bytes/i.test(error.message)) throw new Error("本次保存内容过多，请先关闭不用的保存页，或按周分批导出。");
        throw error;
      }
      try {
        const tab = await chrome.tabs.create({ url: url(key) });
        index[key] = tab.id;
        await chrome.storage.session.set({ [indexKey]: index }).catch(() => {});
      } catch (error) {
        await chrome.storage.session.remove([key, progressKey]);
        throw error;
      }
    });
  }
  return { read, open };
})();
