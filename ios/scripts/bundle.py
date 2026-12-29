"""Build the iOS web bundle from the existing klass extension."""
import json
import shutil
from pathlib import Path

root = Path(__file__).resolve().parents[2]
source = root / "outputs/yunlecture/extension"
out = root / "ios/Klass/Web"
out.mkdir(parents=True, exist_ok=True)
ignore = shutil.ignore_patterns(".DS_Store", "._*", "*.log", "*.map")
shutil.copytree(source, out, dirs_exist_ok=True, ignore=ignore)
shutil.copytree(source.parent / "review", out / "review", dirs_exist_ok=True, ignore=ignore)
manifest = json.loads((source / "manifest.json").read_text(encoding="utf-8"))
# The format helper belongs in the outer worker scope shared by both injection routes.
for route in manifest["content_scripts"]:
    route["js"] = [name for name in route["js"] if name != "replay-files.js"]
(out / "injection.json").write_text(newline="\n", encoding="utf-8", data=json.dumps(manifest["content_scripts"]))
worker = (source / "worker.js").read_text(encoding="utf-8")

save = 'return saveTickets.open(kind + ":" + crypto.randomUUID(), files);'
if worker.count(save) != 1:
    raise ValueError("无法适配扩展的文件保存逻辑")
worker = worker.replace(save, 'return klassNative("files", { files });')


def between(start, end):
    return worker[worker.index(start):worker.index(end)]

(out / "mobile-worker.js").write_text(newline="\n", encoding="utf-8", data=
    (source / "replay-files.js").read_text(encoding="utf-8")
    + 'const replayQueueKey = "klassReplayQueue"; let queueOperation = Promise.resolve();\n'
    + between("async function openNamedDownloads", "chrome.downloads.onChanged")
    + between("const replaySection =", "async function saveReplayFile")
    + between("async function scanReplayLesson", "async function replayDownloadStatus")
)
materials = out / "replay-materials.js"
js = materials.read_text(encoding="utf-8")
start = js.index('    frame.addEventListener("load", send);')
end = js.index('\n\n    function showPreview', start)
js = js[:start] + '''    frame.remove();
    readRow.replaceChildren(button("打开教辅与习题", () => klassNative("study", {
      title: resourceTitle(), transcript: transcriptExport.current(), id: location.pathname + location.search,
    }), "primary"));''' + js[end:]
js = js.replace('if (!lesson || !guide.open) return;', 'if (!lesson || !guide.open || !frame.isConnected) return;')
js = js.replace('() => link.click()', '() => klassNative("files", { files: [{ url: url.href, name: link.download || decodeURIComponent(url.pathname.split("/").at(-1)) }] })')
js = js.replace("已在新标签页打开保存页，选择文件夹后开始保存。", "已加入 App 下载，可在右上角查看。").replace("在新标签页", "在 App 内")
materials.write_text(newline="\n", encoding="utf-8", data=js)
study = out / "study-panel.js"
js = study.read_text(encoding="utf-8").replace('event.source !== window.parent || event.origin !== school || ', 'event.source !== window || ')
js = js.replace("await fetch(endpoint, {", "await klassModelFetch(endpoint, {")
study.write_text(newline="\n", encoding="utf-8", data=js)
# Online recordings are decoded with AVFoundation so the web tool never buffers a
# complete recording in memory or relies on the video server's canvas CORS policy.
slides = out / "slides-panel.js"
js = slides.read_text(encoding="utf-8")
js = js.replace("async function loadSource(openFile)", '''let online = null;
let picture = null;
const frameSource = () => online ? picture : video;
const videoDuration = () => online?.duration ?? video.duration;

async function loadNativeVideo(url, signal) {
  const id = crypto.randomUUID();
  const cancel = () => klassNative("cancelSlideVideo", { id }).catch(() => {});
  signal.throwIfAborted();
  signal.addEventListener("abort", cancel, { once: true });
  try { return await klassNative("slideVideo", { id, url }); }
  finally {
    signal.removeEventListener("abort", cancel);
    signal.throwIfAborted();
  }
}

async function onlineFrame(time) {
  const image = new Image();
  image.src = await klassNative("slideFrame", { id: online.id, time });
  await image.decode();
  picture = image;
}

async function loadSource(openFile)''')
js = js.replace("    const file = await openFile(controller.signal);\n    await loadVideo(file, controller.signal);", '''    if (online) await klassNative("releaseSlideVideo", { id: online.id });
    online = null;
    picture = null;
    video.hidden = false;
    cropPreview.hidden = true;
    const file = await openFile(controller.signal);
    if (controller.signal.aborted) throw controller.signal.reason;
    if (file.id) {
      online = file;
      await onlineFrame(0);
      video.hidden = true;
      field("workspace").hidden = false;
      step("step-crop");
      status(`在线录像已读取 · 时长 ${clock(file.duration)}`, "ok");
    } else await loadVideo(file, controller.signal);''')
js = js.replace('return await fetchVideo(source.url, signal);', 'return await loadNativeVideo(source.url, signal);')
start = js.index("async function fetchVideo(")
end = js.index("let online =", start)
js = js[:start] + js[end:]
js = js.replace("const width = video.videoWidth;", "const width = online ? picture.naturalWidth : video.videoWidth;")
js = js.replace("const height = video.videoHeight;", "const height = online ? picture.naturalHeight : video.videoHeight;")
js = js.replace("if (!video.videoWidth || active) return;", "if ((!online && !video.videoWidth) || active) return;")
js = js.replace("cropPreview.hidden = selections.every", "cropPreview.hidden = !online && selections.every")
js = js.replace(".drawImage(video,", ".drawImage(frameSource(),")
js = js.replace("  if (Math.abs(video.currentTime", "  if (online) { await onlineFrame(seconds); return; }\n  if (Math.abs(video.currentTime")
js = js.replace("const duration = video.duration;", "const duration = videoDuration();")
js = js.replace("(stop - start) / 1600", "(stop - start) / (online ? 650 : 1600)")
js = js.replace("    active = null;\n    setBusy(false);\n  }\n}\n\nfield(\"load\")", "    active = null;\n    setBusy(false);\n    showCrop();\n  }\n}\n\nfield(\"load\")")
js = js.replace('await pptx.writeFile({ fileName: filename + "_课件.pptx" });', '''const blob = await pptx.write({ outputType: "blob" });
    const anchor = document.createElement("a");
    anchor.href = URL.createObjectURL(blob);
    anchor.download = filename + "_课件.pptx";
    try { await klassExport(anchor); }
    finally { URL.revokeObjectURL(anchor.href); }''')
slides.write_text(newline="\n", encoding="utf-8", data=js)
for filename in ["study-panel.html", "study-panel.js", "appearance/start.js", "lessons.js"]:
    path = out / filename
    updated = path.read_text(encoding="utf-8").replace("密钥只保存到关闭 Chrome 为止。", "密钥保存在此设备的系统钥匙串。")
    updated = updated.replace("仅在本次 Chrome 会话内保存", "保存在系统钥匙串")
    updated = updated.replace("请检查 Chrome 的扩展存储空间", "请检查 App 的存储空间")
    updated = updated.replace("完成后会从队列移除。", "下载完成后会从队列移除。")
    path.write_text(newline="\n", encoding="utf-8", data=updated)

# ---- iOS 前端改版（2026-12）----
# 桌面版提到「新标签页」「Chrome」的提示，在 App 里改成对应的 App 说法。
ios_text = {
    "lessons.js": [
        (" 在新标签页选择文件夹即可开始保存。", " 已加入 App 下载，可在右上角「下载」查看进度。"),
        ("已打开保存页。", "已加入 App 下载。"),
        ("正在打开保存页…", "正在加入 App 下载…"),
        ("打开保存页失败", "加入下载失败"),
    ],
    "replay-materials.js": [("Chrome 无法播放所选文件。", "无法播放所选文件。"),
                            ("正在打开保存页…", "正在加入 App 下载…")],
    "slides-panel.js": [("Chrome 无法解码这个视频文件。", "无法解码这个视频文件。")],
}
for filename, pairs in ios_text.items():
    path = out / filename
    updated = path.read_text(encoding="utf-8")
    for old, new in pairs:
        updated = updated.replace(old, new)
    path.write_text(newline="\n", encoding="utf-8", data=updated)

# 移动端样式覆盖放在 ios/MobileWeb/，每次生成时追加到共享样式末尾，所以重新同步桌面扩展不会丢失移动端改版。
# 回放页、首页的轻量 DOM 样式在 ios/Klass/mobile.css，由 Browser.swift 直接注入，不经过本脚本。
mobile_web = root / "ios/MobileWeb"
for name, target in [("interface.css", "appearance/interface.css"), ("pages.css", "pages.css")]:
    extra = (mobile_web / name).read_text(encoding="utf-8")
    path = out / target
    path.write_text(newline="\n", encoding="utf-8", data=path.read_text(encoding="utf-8").rstrip("\n") + "\n" + extra)

interface = out / "appearance/interface.js"
js = interface.read_text(encoding="utf-8")
for original, replacement in [
    ('const inline = inlineWanted();',
     'const { anchor, inline, hideFloating } = klassDockPlacement(dockAnchor, current, inlineWanted());\n'
     '      host.toggleAttribute("data-no-floating-dock", hideFloating);'),
    ('if (inlineHost.previousElementSibling !== dockAnchor) dockAnchor.after(inlineHost);',
     'if (inlineHost.previousElementSibling !== anchor) anchor.after(inlineHost);'),
    ('addEventListener("resize", positionDock, { passive: true });',
     'addEventListener("resize", () => { placeDock(); positionDock(); }, { passive: true });'),
]:
    if js.count(original) != 1:
        raise ValueError(f"找不到要适配的工具栏逻辑：{original}")
    js = js.replace(original, replacement, 1)
interface.write_text(newline="\n", encoding="utf-8", data=js)

player = out / "appearance/player.js"
js = player.read_text(encoding="utf-8")
original = '    img.src = Object.hasOwn(viewingPreferences.wallpapers, value)\n      ? chrome.runtime.getURL(`appearance/assets/${value}.webp`) : value;'
replacement = '    if (Object.hasOwn(viewingPreferences.wallpapers, value)) {\n      void klassWallpaperURL(value).then(address => {\n        if (wallpaperSource === value && address) img.src = address;\n      }).catch(() => {});\n    } else img.src = value;'
if js.count(original) != 1:
    raise ValueError("找不到要适配的壁纸加载逻辑")
player.write_text(js.replace(original, replacement), encoding="utf-8", newline="\n")

# 共享源码改版时须同步更新移动端适配，防止工具静默退回 Chrome 专用路径。
for path, required, forbidden in [
    ("mobile-worker.js", ['const replayFiles =', 'return klassNative("files", { files })'], ["saveTickets.open("]),
    ("study-panel.js", ["await klassModelFetch(endpoint,"], ["await fetch(endpoint,"]),
    ("slides-panel.js", ["await loadNativeVideo(source.url", "await klassExport(anchor)", "frameSource()",
                         "const duration = videoDuration();", "await onlineFrame(seconds)", "await onlineFrame(0)"],
                        ["const duration = video.duration;", "await pptx.writeFile(", "drawImage(video,"]),
    ("replay-materials.js", ['klassNative("study"', 'klassNative("files"'], ['() => link.click()']),
]:
    generated = (out / path).read_text(encoding="utf-8")
    if any(item not in generated for item in required) or any(item in generated for item in forbidden):
        raise ValueError(f"{path} 移动端适配未完成，请检查共享源码与 bundle.py 是否匹配")
