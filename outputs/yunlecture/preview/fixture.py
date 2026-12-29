"""Build deterministic, silent course materials in an empty test directory."""
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from process import export_pages, export_review, ffmpeg, find_pages
from study import export_study, lesson_sources


def build(folder):
    folder.mkdir(parents=True, exist_ok=True)
    if any(folder.iterdir()):
        raise ValueError("请指定空的模拟课时目录")
    video = folder / "录像.mp4"
    # Three synthetic slides illustrate the narrowing range of a binary search.
    filters = []
    for index in range(7):
        filters.append(f"drawbox=x={60 + index * 122}:y={400 - 35 * index}:w=108:h={54 + 35 * index}:color=0xb4c8dd:t=fill")
    for start, left, width in [(0, 0, 7), (20, 4, 3), (40, 4, 1)]:
        for i in range(left, left + width):
            filters.append(f"drawbox=x={60 + i * 122}:y={400 - 35 * i}:w=108:h={54 + 35 * i}:"
                           f"color=0x006776:t=fill:enable='between(t,{start},{start + 19.99})'")
    ffmpeg("-f", "lavfi", "-i", "color=c=0xf2f6fa:s=960x540:d=60:r=4", "-vf", ",".join(filters),
           "-an", "-c:v", "libx264", "-g", "8", "-pix_fmt", "yuv420p", "-movflags", "+faststart", video)
    pages = find_pages(video, None, 0.035)
    export_pages(folder, pages, None, video)
    template = Path(__file__).with_name("replay.html").read_text(encoding="utf-8")
    rows = re.findall(r'class="point_in">(\d+):(\d+)</span>.*?data-id="\d+">([^<]+)<', template)
    segments = [{"start": int(m) * 60 + int(s), "text": text} for m, s, text in rows]
    for i, row in enumerate(segments):
        row["end"] = segments[i + 1]["start"] if i + 1 < len(segments) else 60
    title = "数据结构 · 二分查找"
    sources = lesson_sources({"pages": pages, "segments": segments})
    guide = {
        "notes": [{"heading": "先确认有序", "body": "比较目标与中间元素，每轮排除一半候选范围。", "sources": ["T1", "T2"]}],
        "exercises": [{"question": "中间值大于目标时应怎样更新右边界？", "answer": "移到中点左侧。",
                       "explanation": "升序排列时，中点及其右侧都比目标大。", "sources": ["T3"]}],
    }
    export_study(folder, title, sources, guide, 1, "本地模拟课程")
    export_review(folder, title, pages, segments, has_study=True)


if __name__ == "__main__":
    build(Path(sys.argv[1]))
