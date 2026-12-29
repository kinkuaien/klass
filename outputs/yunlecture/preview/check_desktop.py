"""桌面回归检查。只使用生成的临时材料，不读取浏览器数据或模型配置。"""
import json
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "preview")]
import process
from archive_lesson import archive_lesson, import_lesson, lesson_files
from fixture import build


def bitstream(source, media="v"):
    fmt = "h264" if media == "v" else "adts"
    return subprocess.check_output(["ffmpeg", "-v", "error", "-i", str(source), "-map", "0:" + media + ":0",
                                    "-c", "copy", "-f", fmt, "pipe:1"])


class DesktopTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temporary = tempfile.TemporaryDirectory(prefix="klass-desktop-")
        cls.addClassCleanup(temporary.cleanup)
        cls.root = Path(temporary.name)
        cls.folder = cls.root / "演示课时"
        build(cls.folder)
        cls.video = cls.folder / "录像.mp4"

    def test_prepare(self):
        output = self.root / "新录像.mp4"
        started = time.perf_counter()
        self.assertEqual(process.prepare_video(self.video, output), "copy")
        copy_time = time.perf_counter() - started
        self.assertEqual(bitstream(output), bitstream(self.video))
        with self.assertRaises(FileExistsError):
            process.prepare_video(self.video, output)
        started = time.perf_counter()
        fallback = self.root / "重新编码.mp4"
        self.assertEqual(process.prepare_video(self.video, fallback, transcode=True), "transcode")
        transcode_time = time.perf_counter() - started
        self.assertEqual(process.video_duration(fallback), 60)
        print(f"60 秒无声样片，直接封装 {copy_time:.2f} 秒，重新编码 {transcode_time:.2f} 秒")
        with patch("process.video_duration", side_effect=[60, 3]):
            self.assertEqual(process.prepare_video(self.video, self.root / "自动回退.mp4"), "transcode")

    def test_sound(self):
        source = self.root / "含声音轨.mp4"
        output = self.root / "保留声音轨.mp4"
        process.ffmpeg("-i", self.video, "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo",
                       "-t", "5", "-c:v", "copy", "-c:a", "aac", source)
        self.assertEqual(process.prepare_video(source, output), "copy")
        self.assertEqual(bitstream(source, "a"), bitstream(output, "a"))

    def test_subtitles(self):
        txt = self.folder / "转录.txt"
        srt = self.folder / "转录.srt"
        rows = process.import_srt(srt, self.video)
        self.assertEqual(len(rows), 8)
        self.assertEqual([r["text"] for r in rows],
                         [r["text"] for r in process.import_transcript_txt(txt, self.video)])
        clipped = process.import_srt(srt, self.video, 13)
        self.assertEqual((clipped[0]["start"], clipped[0]["end"]), (0, 6))
        with self.assertRaises(ValueError):
            process.import_srt(srt, self.video, 120)
        original = process.import_srt(srt)
        self.assertEqual(original, rows)

    def test_zip(self):
        export = self.root / "课时.zip"
        imported = self.root / "导入"
        archive_lesson(self.folder, export)
        count = import_lesson(export, imported)
        self.assertEqual(count, len(lesson_files(self.folder)))
        for name, path in lesson_files(self.folder).items():
            self.assertEqual(path.read_bytes(), (imported / name).read_bytes(), name)
        with self.assertRaises(FileExistsError):
            import_lesson(export, imported)
        with self.assertRaises(FileExistsError):
            archive_lesson(self.folder, export)
        with ZipFile(export, "a") as archive:
            archive.writestr("演示课时/额外资料.txt", "测试")
        with self.assertRaises(ValueError):
            import_lesson(export, self.root / "应拒绝")
        self.assertFalse((self.root / "应拒绝").exists())

    def test_cli(self):
        output = self.root / "整课"
        srt = self.folder / "转录.srt"
        subprocess.run([sys.executable, "-I", str(ROOT / "process.py"), str(self.video), str(output),
                        "--title", "示例 <课>", "--srt", str(srt), "--recording-start", "00:13"], check=True)
        self.assertIn("示例 &lt;课&gt;", (output / "复习.html").read_text(encoding="utf-8"))
        data = json.loads((output / "lesson.json").read_text(encoding="utf-8"))
        self.assertEqual((len(data["pages"]), len(data["segments"])), (3, 6))
        subprocess.run([sys.executable, str(ROOT / "study.py"), str(output), "--srt", str(srt)], check=True)
        self.assertEqual(len(process.import_srt(output / "转录.srt")), 8)

    def test_desktop_selection(self):
        try:
            from desktop import CAPTION_MODES, SLIDE_MODES, job_commands
            from desktop_media import matching_transcript
        except ImportError as error:
            if error.name in ("tkinter", "_tkinter"):
                self.skipTest("此 Python 未启用 Tk")
            raise
        lesson = self.root / "11 月 27 日 第 3 节 数据结构_专题"
        video = Path(str(lesson) + "_屏幕画面 (1).mp4")
        video.touch()
        self.assertIsNone(matching_transcript(video))
        for ending in ("_部分转录.txt", "_转录.srt", "_转录.txt"):
            candidate = Path(str(lesson) + ending)
            candidate.touch()
            self.assertEqual(matching_transcript(video), candidate)
        values = {"mode": "new", "folder": str(self.root / "新课"), "source": str(video), "title": "",
                  "crop": "", "model": "", "caption_mode": CAPTION_MODES[1], "caption": str(self.folder / "转录.srt"),
                  "recording_start": "00:03", "slide_mode": SLIDE_MODES[0]}
        _, commands = job_commands(values)
        self.assertEqual(commands[0][1][-4:], ["--srt", str((self.folder / "转录.srt").resolve()), "--recording-start", "00:03"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
