import argparse
import html
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import wave
from hashlib import sha256
from pathlib import Path
from uuid import uuid4

from PIL import Image
from pptx import Presentation
from pptx.util import Inches
from reportlab.pdfgen import canvas

ROOT = Path(__file__).resolve().parent
SAMPLE_WIDTH = 160
SAMPLE_HEIGHT = 90
SAMPLE_PERIOD = 0.5
STUDY_COLLECTION = "教辅汇总.html"


def ffmpeg(*args):
    subprocess.run(
        ["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", *map(str, args)],
        check=True,
    )


def video_duration(video):
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "csv=p=0", str(video)],
        check=True, stdout=subprocess.PIPE, text=True,
    )
    try:
        duration = float(result.stdout)
    except ValueError:
        duration = 0
    if not math.isfinite(duration) or duration <= 0:
        raise ValueError("无法读取录像时长")
    return duration


def compatible_mp4(source):
    """优先保留浏览器已能播放的 H.264 录像，其他格式使用原转码流程。"""
    if source.suffix.lower() not in {".mp4", ".m4v"}:
        return False
    probe = subprocess.run([
        "ffprobe", "-v", "error", "-show_entries",
        "stream=codec_type,codec_name,width,height,pix_fmt:stream_tags=rotate:stream_side_data=rotation",
        "-of", "json", str(source),
    ], capture_output=True, text=True)
    if probe.returncode:
        return False
    try:
        streams = json.loads(probe.stdout)["streams"]
        video = next(item for item in streams if item["codec_type"] == "video")
        audio = next((item for item in streams if item["codec_type"] == "audio"), None)
        return (video["codec_name"] == "h264" and video.get("pix_fmt") == "yuv420p"
                and all(video.get(key, 0) > 0 and not video[key] % 2 for key in ("width", "height"))
                and not int(video.get("tags", {}).get("rotate", 0))
                and not any(item.get("rotation", 0) for item in video.get("side_data_list", []))
                and (audio is None or audio["codec_name"] == "aac"))
    except (ValueError, KeyError, TypeError, StopIteration):
        return False


def prepare_video(source, output, *, transcode=False):
    if output.exists() or output.is_symlink():
        raise FileExistsError("目标录像已存在，请选择新的输出位置")
    inputs = ("-i", source, "-map", "0:v:0", "-map", "0:a:0?", "-map_metadata", "-1", "-map_chapters", "-1")
    if not transcode and compatible_mp4(source):
        print("正在无损封装 MP4，保留原画质", flush=True)
        try:
            ffmpeg(*inputs, "-c", "copy", "-movflags", "+faststart", output)
            if abs(video_duration(source) - video_duration(output)) <= 0.5:
                return "copy"
        except (subprocess.CalledProcessError, ValueError):
            pass
        output.unlink(missing_ok=True)
        print("直接封装未成功，改用兼容转码", flush=True)
    print("正在转换录像", flush=True)
    ffmpeg(*inputs, "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2",
           "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
           "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", output)
    return "transcode"


def distance(first, second):
    changed = sum(abs(left - right) >= 20 for left, right in zip(first, second))
    return changed / len(first)


def find_pages(video, crop, threshold):
    frame_size = SAMPLE_WIDTH * SAMPLE_HEIGHT
    filters = f"fps=2,scale={SAMPLE_WIDTH}:{SAMPLE_HEIGHT},format=gray"
    if crop:
        filters = f"crop={crop},{filters}"
    command = [
        "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-i", str(video),
        "-map", "0:v:0", "-an", "-vf", filters, "-f", "rawvideo", "-pix_fmt", "gray", "pipe:1",
    ]
    with subprocess.Popen(command, stdout=subprocess.PIPE) as process:
        runs = []
        index = 0
        reference = None
        while frame := process.stdout.read(frame_size):
            if len(frame) != frame_size:
                raise ValueError("画面采样中断")
            if reference is None or distance(frame, reference) >= threshold:
                runs.append([index, index, frame])
                reference = frame
            else:
                runs[-1][1:] = [index, frame]
            index += 1
        if process.wait():
            raise ValueError("无法读取投影画面，请检查视频与裁剪范围")
    if not runs:
        raise ValueError("视频没有可用的投影画面")

    stable = [run for run in runs if run[1] > run[0]]
    if not stable:
        stable = runs
    pages = []
    for first, last, frame in stable:
        start = first * SAMPLE_PERIOD
        end = (last + 1) * SAMPLE_PERIOD
        match = next((page for page in pages if distance(frame, page["frame"]) < threshold / 2), None)
        if match is not None:
            if start <= match["ranges"][-1][1]:
                match["ranges"][-1][1] = end
            else:
                match["ranges"].append([start, end])
        else:
            pages.append({
                "frame": frame, "ranges": [[start, end]],
                "snapshot": (first + (last - first) // 2) * SAMPLE_PERIOD,
            })
    return pages


def capture_slide(video, snapshot, crop, path):
    filters = ["-vf", f"crop={crop}"] if crop else []
    ffmpeg("-ss", snapshot, "-i", video, "-map", "0:v:0", *filters, "-frames:v", "1", "-q:v", "2", path)
    if not path.is_file():
        raise ValueError(f"无法读取 {timestamp(snapshot)} 的投影画面")


def write_decks(project, paths):
    deck = Presentation()
    pdf = canvas.Canvas(str(project / "课件.pdf"))
    for number, path in enumerate(paths, 1):
        with Image.open(path) as image:
            width, height = image.size
        if number == 1:
            deck.slide_width = Inches(12)
            deck.slide_height = Inches(12 * height / width)
        slide = deck.slides.add_slide(deck.slide_layouts[6])
        slide.shapes.add_picture(str(path), 0, 0, deck.slide_width, deck.slide_height)
        pdf.setPageSize((width, height))
        pdf.drawImage(str(path), 0, 0, width=width, height=height)
        pdf.showPage()
    deck.save(str(project / "课件.pptx"))
    pdf.save()


def export_pages(project, pages, crop, video):
    images = project / "slides"
    images.mkdir()
    paths = []
    for number, page in enumerate(pages, 1):
        path = images / f"{number:03d}.jpg"
        capture_slide(video, page["snapshot"], crop, path)
        paths.append(path)
        page["image"] = f"slides/{path.name}"
        if crop:
            page["crop"] = crop
        del page["frame"]
    write_decks(project, paths)


def slide_revision(title, pages):
    # OCR text can be updated between making and applying a slide plan.
    layout = [{key: value for key, value in page.items() if key != "text"} for page in pages]
    payload = json.dumps([title, layout], sort_keys=True, ensure_ascii=False).encode("utf-8")
    return sha256(payload).hexdigest()


def apply_slide_plan(folder, lesson, plan):
    pages = lesson["pages"]
    if not isinstance(plan, dict) or plan.get("revision") != slide_revision(lesson["title"], pages):
        raise ValueError("投影片校对单与当前课件不匹配，请刷新复习页后再下载")
    selection = plan.get("pages")
    if not isinstance(selection, list) or not selection:
        raise ValueError("至少保留或补录一张投影片")
    revised = []
    seen = set()
    added = set()
    duration = None
    video = folder / "录像.mp4"
    for item in selection:
        if not isinstance(item, dict):
            raise ValueError("投影片校对单格式有误")
        if item.get("add") is True:
            snapshot = item.get("snapshot")
            if type(snapshot) not in (float, int) or not math.isfinite(snapshot) or snapshot < 0:
                raise ValueError("补页时间无效")
            if duration is None:
                duration = video_duration(video)
            if snapshot >= duration or snapshot in added:
                raise ValueError("补页时间超出录像范围或重复")
            added.add(snapshot)
            page = {"ranges": [[snapshot, min(snapshot + 1, duration)]]}
            if crop := pages[0].get("crop"):
                page["crop"] = crop
            revised.append((page, snapshot))
            continue
        number = item.get("number")
        if type(number) is not int or not 1 <= number <= len(pages) or number in seen:
            raise ValueError("投影片页码无效或重复")
        seen.add(number)
        page = pages[number - 1].copy()
        snapshot = item.get("snapshot")
        if snapshot is not None and (
            type(snapshot) not in (float, int)
            or not any(left <= snapshot < right for left, right in page["ranges"])
        ):
            raise ValueError(f"第 {number} 页的换帧时间不在这页的讲解片段内")
        revised.append((page, snapshot))

    if added:
        revised.sort(key=lambda item: item[0]["ranges"][0][0])

    with tempfile.TemporaryDirectory(prefix=".slide-edit-", dir=folder) as temp:
        staging = Path(temp)
        replacements = staging / "replacements"
        replacements.mkdir()
        paths = []
        image_prefix = f"slides/revised-{uuid4().hex[:12]}"
        for index, (page, snapshot) in enumerate(revised, 1):
            current = folder / page.get("image", pages[0]["image"])
            if snapshot is None or snapshot == page.get("snapshot"):
                paths.append(current)
                continue
            image = replacements / f"{index:03d}.jpg"
            capture_slide(video, snapshot, page.get("crop"), image)
            with Image.open(current) as original, Image.open(image) as updated:
                if original.size != updated.size:
                    raise ValueError("新截图尺寸与原页不一致。早期裁剪过的课时可用新版重新提页后再换帧")
            paths.append(image)
            page["image"] = f"{image_prefix}/{image.name}"
            page["snapshot"] = snapshot
            page.pop("text", None)
        write_decks(staging, paths)
        selected_pages = [page for page, _ in revised]
        export_review(staging, lesson["title"], selected_pages, lesson["segments"])
        if any(replacements.iterdir()):
            replacements.rename(folder / image_prefix)
        for name in ("课件.pptx", "课件.pdf", "lesson.json", "review.css", "review.js", "复习.html"):
            (staging / name).replace(folder / name)


def timestamp(seconds):
    millis = round(seconds * 1000)
    hours, rest = divmod(millis, 3600000)
    minutes, rest = divmod(rest, 60000)
    whole_seconds, fraction = divmod(rest, 1000)
    return f"{hours:02d}:{minutes:02d}:{whole_seconds:02d},{fraction:03d}"


def seconds(stamp):
    hours, minutes, second, fraction = re.split(r"[:,.]", stamp)
    return int(hours) * 3600 + int(minutes) * 60 + int(second) + int(fraction) / 1000


def parse_media_time(value):
    if not re.fullmatch(r"(?:(?:[0-9]{1,3}:)?[0-5]?[0-9]:)?[0-9]{1,6}(?:[.,][0-9]{1,3})?", value):
        raise ValueError("时间格式为 秒、分:秒 或 时:分:秒")
    parts = value.replace(",", ".").split(":")
    if len(parts) > 1 and float(parts[-1]) >= 60:
        raise ValueError("分:秒和时:分:秒格式的秒数应小于 60")
    return sum(float(part) * 60 ** power for power, part in enumerate(reversed(parts)))


def import_srt(path, video=None, recording_start=0):
    segments = []
    clock = r"\d{2,}:[0-5]\d:[0-5]\d[,.]\d{3}"
    timing = re.compile(rf"^({clock})\s+-->\s+({clock})(?:\s+.*)?$")
    for block in re.split(r"\n\s*\n", path.read_text(encoding="utf-8-sig").strip()):
        lines = block.splitlines()
        for index, line in enumerate(lines):
            if match := timing.fullmatch(line.strip()):
                start, end = map(seconds, match.groups())
                content = " ".join(lines[index + 1:]).strip()
                if content and end > start:
                    segments.append(dict(start=start, end=end, text=content))
                break
    if not segments:
        raise ValueError("SRT 没有可用字幕")
    if video is not None:
        duration = math.floor(video_duration(video) * 1000) / 1000
        selected = []
        for row in segments:
            start = max(0, round(row["start"] - recording_start, 3))
            end = min(duration, round(row["end"] - recording_start, 3))
            if start < end:
                selected.append(dict(start=start, end=end, text=row["text"]))
        if not selected:
            raise ValueError("录像范围内没有可用字幕，请核对课时和录像起点")
        if omitted := len(segments) - len(selected):
            print(f"已略过录像范围外的 {omitted} 段字幕。", flush=True)
        return sorted(selected, key=lambda row: row["start"])
    return segments


def import_transcript_txt(path, video, recording_start=0):
    clock = r"(?:[0-9]{1,3}:)?[0-5]?[0-9]:[0-5][0-9](?:[,.][0-9]{1,3})?"
    line_pattern = re.compile(rf"^\[({clock})\]\s+(.+)$")
    lines = [line.strip() for line in path.read_text(encoding="utf-8-sig").splitlines() if line.strip()]
    if len(lines) >= 3 and lines[1] == "云大学堂语音文本":
        expected = re.fullmatch(r"本页已加载 ([0-9]+) 段(?:，已导出 ([0-9]+) 段)?", lines[2])
        lines = lines[3:]
        if expected and expected[2] is not None:
            if not lines or not lines[0].startswith("未导出：") or int(expected[2]) >= int(expected[1]):
                raise ValueError("部分转录的文件头不完整，请重新导出")
            print(f"正在导入部分转录，原页面 {expected[1]} 段，文件含 {expected[2]} 段。{lines.pop(0)}", flush=True)
        if not expected or (expected[2] or expected[1]) != str(len(lines)):
            raise ValueError("TXT 的段数与文件头不一致，请重新导出")

    rows = []
    for number, line in enumerate(lines, 1):
        match = line_pattern.fullmatch(line)
        if not match:
            raise ValueError(f"第 {number} 段缺少时间戳，请选择 klass 导出的转录 TXT")
        start = round(parse_media_time(match[1]) - recording_start, 3)
        if rows and start < rows[-1]["start"]:
            raise ValueError(f"第 {number} 段的时间戳顺序有误")
        if rows and start == rows[-1]["start"]:
            rows[-1]["text"] += " " + match[2]
        else:
            rows.append({"start": start, "text": match[2]})
    if not rows:
        raise ValueError("TXT 没有可用的转录")

    duration = math.floor(video_duration(video) * 1000) / 1000
    segments = []
    for index, row in enumerate(rows):
        if not 0 <= row["start"] < duration:
            continue
        next_start = rows[index + 1]["start"] if index + 1 < len(rows) else duration
        segments.append({**row, "end": min(next_start, duration), "estimated_end": True})
    if not segments:
        raise ValueError("录像范围内没有可用转录，请核对课时和录像起点")
    if omitted := len(rows) - len(segments):
        print(f"已略过录像范围外的 {omitted} 段转录。", flush=True)
    return segments


def transcript_segments(rows, duration):
    segments = []
    for row in rows:
        text = row["text"].strip()
        start = row["start"]
        end = min(row["end"], duration)
        if text and 0 <= start < end and math.isfinite(row["end"]):
            segments.append(dict(start=start, end=end, text=text))
    return segments


def transcribe(video, model):
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "a:0",
         "-show_entries", "stream=index", "-of", "csv=p=0", str(video)],
        check=True, stdout=subprocess.PIPE, text=True,
    )
    if not probe.stdout.strip():
        raise ValueError("这段录像没有音轨，可导入 SRT 或带时间戳的 TXT")
    try:
        import whisper
    except ModuleNotFoundError as error:
        raise ValueError("请先安装 openai-whisper，或导入已有 SRT 或带时间戳的 TXT") from error
    try:
        recognizer = whisper.load_model(model, download_root=os.environ.get("YUNLECTURE_WHISPER_CACHE"))
        with tempfile.TemporaryDirectory(prefix="lecture-audio-") as directory:
            audio = Path(directory) / "audio.wav"
            ffmpeg("-i", video, "-map", "0:a:0", "-vn", "-ac", "1",
                   "-af", "aresample=16000:async=1:min_hard_comp=0.01:first_pts=0",
                   "-c:a", "pcm_s16le", audio)
            with wave.open(str(audio)) as decoded:
                duration = decoded.getnframes() / decoded.getframerate()
            result = recognizer.transcribe(str(audio), language="zh", fp16=False, verbose=False)
    except (RuntimeError, OSError) as error:
        raise ValueError(f"Whisper 无法完成识别：{error}") from error
    segments = transcript_segments(result["segments"], duration)
    if not segments:
        raise ValueError("Whisper 没有识别到可用语音，可尝试其他模型或导入转录")
    return segments


def add_page_text(pages, texts):
    if not isinstance(texts, list) or len(texts) != len(pages) or not all(
        isinstance(text, str) for text in texts
    ):
        raise ValueError("课件文字应为 JSON 字符串数组，条数与投影片页数一致")
    for page, text in zip(pages, texts):
        page["text"] = text.strip()


def recognize_pages(project, pages, engine="vision"):
    images = [str(project / page["image"]) for page in pages]
    if engine == "tesseract":
        if not shutil.which("tesseract"):
            raise ValueError("未安装 Tesseract，请安装 tesseract 和简体中文语言包")
        texts = [
            subprocess.run(
                ["tesseract", image, "stdout", "-l", "chi_sim+eng"],
                check=True, stdout=subprocess.PIPE, text=True,
            ).stdout for image in images
        ]
    else:
        if sys.platform != "darwin" or not shutil.which("swift"):
            raise ValueError("Vision OCR 需要 macOS 和 Swift 命令行工具")
        with tempfile.TemporaryDirectory(prefix="lecture-swift-") as cache:
            try:
                result = subprocess.run(
                    ["swift", "-module-cache-path", cache, str(ROOT / "ocr.swift"), *images],
                    check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                )
            except subprocess.CalledProcessError as error:
                raise ValueError(
                    f"Vision OCR 失败，可改用 --ocr tesseract 或 --slide-text。{error.stderr.strip()}"
                ) from error
        texts = json.loads(result.stdout)
    add_page_text(pages, texts)


def export_review(project, title, pages, segments, has_study=False, study_outputs=None):
    downloads = {}
    if segments:
        downloads["txt"] = "\n".join(
            f"[{timestamp(row['start'])}] {row['text']}" for row in segments
        ) + "\n"
        downloads["srt"] = "\n".join(
            f"{index}\n{timestamp(row['start'])} --> {timestamp(row['end'])}\n{row['text']}\n"
            for index, row in enumerate(segments, 1)
        )
        for extension, content in downloads.items():
            (project / f"转录.{extension}").write_text(content, encoding="utf-8")
    lesson = {"title": title, "pages": pages, "segments": segments}
    (project / "lesson.json").write_text(json.dumps(lesson, ensure_ascii=False, indent=2), encoding="utf-8")
    browser_segments = [
        {**row, "startStamp": timestamp(row["start"]), "endStamp": timestamp(row["end"])}
        for row in segments
    ]
    payload = json.dumps(
        {**lesson, "segments": browser_segments, "downloads": downloads,
         "slideRevision": slide_revision(title, pages)}, ensure_ascii=False,
    ).replace("<", "\\u003c")
    template = (ROOT / "review" / "index.html").read_text(encoding="utf-8")
    title = html.escape(title).replace("{", "&#123;")
    template = template.replace("<title>课时复习</title>", f"<title>{title}</title>")
    # Replace only in the template, since lecture text may resemble a placeholder.
    template = template.replace('<h1 id="lesson"></h1>', f'<h1 id="lesson">{title}</h1>', 1)
    if has_study:
        if (project / "教辅.html").is_file() and (study_outputs is None or "教辅.html" in study_outputs):
            template = template.replace('id="study-link" hidden', 'id="study-link"')
        if (project / STUDY_COLLECTION).is_file() and (study_outputs is None or STUDY_COLLECTION in study_outputs):
            template = template.replace('id="study-collection-link" hidden', 'id="study-collection-link"')
        ranges = []
        for path in project.glob("教辅-*-*.html"):
            match = re.fullmatch(r"教辅-([0-9]{1,10})-([0-9]{1,10})\.html", path.name)
            if match and path.is_file() and (study_outputs is None or path.name in study_outputs):
                start, end = map(int, match.groups())
                if start < end:
                    ranges.append((start, end, path.name))
        links = []
        for start, end, name in sorted(ranges):
            first, last = (timestamp(value / 1000).removesuffix(",000").replace(",", ".")
                           for value in (start, end))
            links.append(f'<a href="{name}">教辅 {first}–{last}</a>')
        template = template.replace("<!-- study-ranges -->", "".join(links))
    (project / "复习.html").write_text(template.replace("{{PAYLOAD}}", payload, 1), encoding="utf-8")
    for asset in ("review.css", "review.js"):
        shutil.copyfile(ROOT / "review" / asset, project / asset)


def replace_transcript(folder, original_metadata, lesson, segments):
    metadata = folder / "lesson.json"
    if metadata.read_bytes() != original_metadata:
        raise ValueError("课时已在别处更新，请重新打开后再试")
    names = ("转录.txt", "转录.srt", "review.css", "review.js", "复习.html", "lesson.json")
    with tempfile.TemporaryDirectory(prefix=".transcript-", dir=folder) as temporary:
        stage = Path(temporary)
        backups = stage / "backups"
        backups.mkdir()
        export_review(stage, lesson["title"], lesson["pages"], segments)
        for name in names:
            if (folder / name).is_file():
                shutil.copy2(folder / name, backups / name)
        if metadata.read_bytes() != original_metadata:
            raise ValueError("课时已在别处更新，请重新打开后再试")
        written = []
        try:
            for name in names:
                (stage / name).replace(folder / name)
                written.append(name)
        except (OSError, KeyboardInterrupt):
            for name in reversed(written):
                backup = backups / name
                if backup.is_file():
                    backup.replace(folder / name)
                else:
                    (folder / name).unlink(missing_ok=True)
            raise


def main():
    parser = argparse.ArgumentParser(description="从课堂回放制作离线课件和复习页")
    parser.add_argument("video", type=Path)
    parser.add_argument("output", type=Path, help="尚未存在的输出文件夹")
    parser.add_argument("--title")
    parser.add_argument("--transcode", action="store_true", help="强制重新编码，适用于原始 MP4 播放异常的情况")
    parser.add_argument("--slides-only", action="store_true", help="直接从源录像提取 PDF 和 PPTX")
    text_input = parser.add_mutually_exclusive_group()
    text_input.add_argument("--ocr", nargs="?", const="vision", choices=["vision", "tesseract"])
    text_input.add_argument("--slide-text", type=Path, help="逐页文字 JSON 数组")
    parser.add_argument("--crop", help="投影裁剪，格式 WIDTH:HEIGHT:X:Y，单位为像素")
    parser.add_argument("--threshold", type=float, default=0.035, help="翻页变化比例阈值")
    captions = parser.add_mutually_exclusive_group()
    captions.add_argument("--srt", type=Path, help="导入现有字幕")
    captions.add_argument("--transcript-txt", type=Path, help="导入带时间戳的课堂转录 TXT")
    captions.add_argument("--whisper", metavar="MODEL", help="例如 small 或 base")
    parser.add_argument("--recording-start", help="录像起点在原回放中的时间，默认 0")
    args = parser.parse_args()
    if args.slides_only and any((args.title, args.transcode, args.ocr, args.slide_text, args.srt, args.whisper,
                                 args.transcript_txt, args.recording_start is not None)):
        parser.error("--slides-only 可配合 --crop 和 --threshold，仅导出课件")
    if args.recording_start is not None and not (args.transcript_txt or args.srt):
        parser.error("--recording-start 需与 --transcript-txt 或 --srt 配合使用")
    if args.crop and not re.fullmatch(r"[1-9]\d*:[1-9]\d*:\d+:\d+", args.crop):
        parser.error("--crop 应为 WIDTH:HEIGHT:X:Y")
    if not math.isfinite(args.threshold) or not 0 < args.threshold < 1:
        parser.error("--threshold 应在 0 与 1 之间")
    if not args.video.is_file():
        parser.error("找不到录像文件")
    output = args.output.resolve()
    if args.output.is_symlink() or output.exists():
        parser.error("输出目录已存在，请换一个名称")
    output.parent.mkdir(parents=True, exist_ok=True)
    try:
        recording_start = parse_media_time(args.recording_start or "0")
        with tempfile.TemporaryDirectory(prefix=".lesson-", dir=output.parent) as directory:
            project = Path(directory) / "课时"
            project.mkdir()
            video = args.video.resolve()
            if not args.slides_only:
                source, video = video, project / "录像.mp4"
                prepare_video(source, video, transcode=args.transcode)
            segments = []
            if args.transcript_txt:
                segments = import_transcript_txt(args.transcript_txt, video, recording_start)
            if args.srt:
                segments = import_srt(args.srt, video, recording_start)
            print("正在提取投影页", flush=True)
            pages = find_pages(video, args.crop, args.threshold)
            export_pages(project, pages, args.crop, video)
            if args.ocr:
                print("正在识别课件文字", flush=True)
                recognize_pages(project, pages, args.ocr)
            if args.slide_text:
                add_page_text(pages, json.loads(args.slide_text.read_text(encoding="utf-8")))
            if args.whisper:
                print("正在识别课堂语音", flush=True)
                segments = transcribe(video, args.whisper)
            if args.slides_only:
                shutil.rmtree(project / "slides")
            else:
                export_review(project, args.title or args.video.stem, pages, segments)
            output.mkdir()
            try:
                project.rename(output)
            except (OSError, KeyboardInterrupt):
                if project.is_dir():
                    output.rmdir()
                raise
        summary = "，已导出 PDF 和 PPTX" if args.slides_only else f"和 {len(segments)} 段字幕"
        print(f"完成，共 {len(pages)} 张投影片{summary}。\n{output}")
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        print(f"处理失败：{error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
