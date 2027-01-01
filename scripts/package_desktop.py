"""从 Git 暂存区制作 klass 桌面 ZIP 和独立 Chrome 扩展 ZIP。"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from release_files import destinations, publish

DESKTOP = Path("outputs/yunlecture")
CORE = {"archive_lesson.py", "desktop.py", "desktop_media.py", "desktop_transcript.py", "ocr.swift",
        "process.py", "requirements.txt", "study.py", "study_api.py", "使用说明.md", "打开课时整理.command",
        "references/klass-replay.md"}
SUFFIXES = {
    "extension": {".js", ".json", ".html", ".css", ".md", ".txt", ".png", ".webp", ".woff2", ".svg"},
    "preview": {".py", ".cjs", ".html", ".json"},
    "review": {".js", ".css", ".html"},
}


def snapshot(stage):
    raw = subprocess.check_output(["git", "ls-files", "-z", "--", str(DESKTOP), "CHANGELOG.md"], cwd=ROOT)
    names = []
    for name in raw.decode("utf-8").split("\0"):
        if not name:
            continue
        if name != "CHANGELOG.md":
            item = Path(name).relative_to(DESKTOP)
            if item.as_posix() not in CORE and item.suffix not in SUFFIXES.get(item.parts[0], set()):
                raise ValueError(f"未列入发行范围，请核查 {name}")
            if any(part.startswith(".") or part in ("node_modules", "__pycache__") for part in item.parts):
                raise ValueError(f"发行清单包含本地文件 {name}")
        names.append(name)
    subprocess.run(["git", "checkout-index", "-z", "--stdin", f"--prefix={stage.as_posix()}/"],
                   cwd=ROOT, input=("\0".join(names) + "\0").encode("utf-8"), check=True)
    for name in names:
        path = stage / name
        if path.is_symlink() or not path.is_file() or path.resolve() != path:
            raise ValueError(f"文件类型或路径异常 {name}")
    project = stage / DESKTOP
    for name in CORE:
        if not (project / name).is_file():
            raise ValueError(f"缺少发行文件 {name}")
    shutil.copyfile(stage / "CHANGELOG.md", project / "CHANGELOG.md")
    return project


def versions(project):
    manual = (project / "使用说明.md").read_text(encoding="utf-8")
    log = (project / "CHANGELOG.md").read_text(encoding="utf-8")
    header = re.match(r"# klass (\d+\.\d+\.\d+)\n", manual)
    if not header:
        raise ValueError("使用说明首行须标注 klass 和桌面版本号")
    desktop = header.group(1)
    manifest = json.loads((project / "extension/manifest.json").read_text(encoding="utf-8"))
    chrome = manifest["version"]
    if manifest["name"] != "klass" or f"Chrome 扩展 {chrome}。" not in manual:
        raise ValueError("扩展版本与使用说明不一致")
    for version, platform in ((desktop, "桌面课时工具"), (chrome, "Chrome 扩展")):
        pattern = rf"^## klass {re.escape(version)} · \d{{4}}-\d{{2}}-\d{{2}} · {platform}$"
        if len(re.findall(pattern, log, re.MULTILINE)) != 1:
            raise ValueError(f"请核对 {platform} {version} 更新日志")
    assets = set(manifest["icons"].values()) | {manifest["background"]["service_worker"], "save-tickets.js"}
    for route in manifest["content_scripts"]:
        assets.update(route["css"] + route["js"])
    for name in assets:
        if not (project / "extension" / name).is_file():
            raise ValueError(f"扩展缺少 {name}")
    return desktop, chrome


def make_zip(folder, version, output):
    with ZipFile(output, "x", ZIP_DEFLATED, compresslevel=6) as archive:
        for item in sorted(folder.rglob("*")):
            if item.is_file():
                if item.is_symlink() or item.name.startswith("."):
                    raise ValueError(f"异常的发行文件 {item.name}")
                archive.write(item, f"klass {version}/{item.relative_to(folder).as_posix()}")
    with ZipFile(output) as archive:
        if archive.testzip():
            raise ValueError("ZIP 文件校验失败")
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "outputs", help="输出目录")
    parser.add_argument("--only", choices=["desktop", "chrome"], help="只生成指定的发行包")
    args = parser.parse_args()
    directory = args.output.expanduser().resolve()
    directory.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=directory) as temp:
        stage = Path(temp).resolve()
        project = snapshot(stage)
        desktop, chrome = versions(project)
        jobs = []
        if args.only != "desktop":
            targets = destinations(directory, chrome, "zip")
            jobs.append((make_zip(project / "extension", chrome, stage / "extension.zip"), targets))
        if args.only != "chrome":
            from pptx import Presentation

            targets = destinations(directory, desktop, "zip")
            sample = project / "演示课时"
            subprocess.run([sys.executable, "-I", "-B", str(project / "preview/fixture.py"), str(sample)], check=True)
            # 发行样例不沿用 python-pptx 空白模板中的个人署名。
            slides = sample / "课件.pptx"
            deck = Presentation(slides)
            deck.core_properties.last_modified_by = ""
            deck.save(slides)
            lesson = json.loads((sample / "lesson.json").read_text(encoding="utf-8"))
            if len(lesson["pages"]) != 3 or len(lesson["segments"]) != 8:
                raise ValueError("模拟课时内容不完整")
            os.chmod(project / "打开课时整理.command", 0o755)
            jobs.append((make_zip(project, desktop, stage / "desktop.zip"), targets))
        publish(jobs)


if __name__ == "__main__":
    main()
