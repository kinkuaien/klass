import argparse
import errno
import json
import os
import shutil
import stat
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from unicodedata import normalize
from zipfile import BadZipFile, ZIP_DEFLATED, ZIP_STORED, ZipFile
from zlib import error as ZipCompressionError

from process import STUDY_COLLECTION
from study import chapter_study_links, linked_study_outputs

CORE_FILES = ("lesson.json", "复习.html", "review.css", "review.js", "录像.mp4", "课件.pptx", "课件.pdf")
ALREADY_COMPRESSED = {".mp4", ".pptx", ".pdf", ".jpg", ".jpeg", ".png"}


def lesson_files(folder):
    folder = folder.resolve()
    files = {}

    def include(relative):
        entry = Path(relative)
        if entry.is_absolute() or ".." in entry.parts:
            raise ValueError(f"课时素材路径无效 {relative}")
        path = folder / entry
        resolved = path.resolve()
        if not resolved.is_relative_to(folder):
            raise ValueError(f"课时素材指向课时文件夹之外 {relative}")
        if not resolved.is_file():
            raise ValueError(f"找不到课时文件 {relative}")
        files[entry.as_posix()] = resolved
        return resolved

    for name in CORE_FILES:
        include(name)
    lesson = json.loads(files["lesson.json"].read_text(encoding="utf-8"))
    if not isinstance(lesson, dict) or not isinstance(lesson.get("pages"), list) or not lesson["pages"]:
        raise ValueError("课时数据缺少投影片")
    for page in lesson["pages"]:
        if not isinstance(page, dict) or not isinstance(page.get("image"), str):
            raise ValueError("课时资料中缺少投影片图片的路径")
        include(page["image"])
    if lesson.get("segments"):
        include("转录.txt")
        include("转录.srt")

    guides = linked_study_outputs(folder)
    if STUDY_COLLECTION in guides:
        collection = include(STUDY_COLLECTION)
        for stem in ("整课讲义", "整课练习", "整课解析"):
            include(f"{stem}.txt")
        if (folder / ".study-chapters/collection.json").is_file():
            include(".study-chapters/collection.json")
        guides.update(chapter_study_links(collection.read_text(encoding="utf-8")))

    for name in sorted(guides - {STUDY_COLLECTION}):
        include(name)
        suffix = Path(name).stem.removeprefix("教辅")
        for stem in ("复习讲义", "课后练习", "答案解析"):
            include(f"{stem}{suffix}.txt")
        draft = f"教辅草稿{suffix}.json"
        if (folder / draft).is_file():
            include(draft)
        checkpoint = f".study-chapters/{suffix.removeprefix('-')}.sha256"
        if suffix and (folder / checkpoint).is_file():
            include(checkpoint)
    return files


def file_stamp(path):
    info = path.stat()
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns


def publish_archive(temporary, output):
    try:
        os.link(temporary, output)
        return
    except OSError as error:
        if error.errno not in {errno.ENOTSUP, errno.EPERM, errno.EXDEV}:
            raise
    # Some removable disks do not support hard links. Exclusive creation still
    # prevents overwriting a file if the destination appeared during export.
    with temporary.open("rb") as source:
        destination = output.open("xb")
        try:
            with destination:
                shutil.copyfileobj(source, destination, length=1024 * 1024)
        except BaseException:
            output.unlink(missing_ok=True)
            raise


def archive_lesson(folder, output):
    folder = folder.expanduser().resolve()
    if not folder.is_dir() or not folder.name:
        raise ValueError("请选择有效的课时文件夹")
    output = output.expanduser().absolute()
    if output.suffix.lower() != ".zip":
        raise ValueError("输出文件须使用 .zip 扩展名")
    if output.exists() or output.is_symlink():
        raise FileExistsError("输出 ZIP 已存在，请换一个名称")
    files = lesson_files(folder)
    before = {name: file_stamp(path) for name, path in files.items()}
    with TemporaryDirectory(prefix=".lesson-archive-", dir=output.parent) as tmp:
        temporary = Path(tmp) / "archive.zip"
        with ZipFile(temporary, "w", compression=ZIP_DEFLATED, compresslevel=3) as zipped:
            for name, path in files.items():
                compression = ZIP_STORED if path.suffix.lower() in ALREADY_COMPRESSED else ZIP_DEFLATED
                zipped.write(path, (Path(folder.name) / name).as_posix(), compress_type=compression)
        current = lesson_files(folder)
        stamps = {name: file_stamp(path) for name, path in current.items()}
        if current != files or stamps != before:
            raise ValueError("课时资料在打包期间发生变化，请等编辑完成后再导出")
        publish_archive(temporary, output)
    return len(files)


def import_members(zipped):
    root = None
    members = {}
    seen = set()
    for member in zipped.infolist():
        name = member.filename[:-1] if member.is_dir() else member.filename
        parts = name.split("/")
        if (
            member.filename != member.orig_filename
            or (os.name == "nt" and ("\\" in name or ":" in name))
            or any(part in ("", ".", "..") for part in parts)
        ):
            raise ValueError("ZIP 内含无效文件路径")
        if parts[0] == "__MACOSX" or parts[-1] == ".DS_Store":
            continue
        if root is None:
            root = parts[0]
        if parts[0] != root or (len(parts) == 1 and not member.is_dir()):
            raise ValueError("请选择只包含一个课时文件夹的 ZIP")
        kind = stat.S_IFMT(member.external_attr >> 16)
        expected = stat.S_IFDIR if member.is_dir() else stat.S_IFREG
        if kind not in (0, expected) or member.flag_bits & 1:
            raise ValueError("课时 ZIP 包含链接、特殊文件或加密内容")
        if member.is_dir():
            continue
        relative = "/".join(parts[1:])
        key = normalize("NFC", relative).casefold()
        if key in seen:
            raise ValueError(f"课时 ZIP 内有重名文件 {relative}")
        seen.add(key)
        members[relative] = member
    if not all(name in members for name in CORE_FILES):
        raise ValueError("这份 ZIP 缺少课时录像、课件或复习页")
    return root, members


def suggested_import_folder(source, parent):
    with ZipFile(source) as zipped:
        root, _ = import_members(zipped)
    folder = parent / root
    index = 2
    while folder.exists() or folder.is_symlink():
        folder = parent / f"{root} {index}"
        index += 1
    return folder


def import_lesson(source, output):
    output = output.expanduser().absolute()
    if output.exists() or output.is_symlink():
        raise FileExistsError("目标课时文件夹已存在，请选择新位置")

    with ZipFile(source.expanduser()) as zipped, TemporaryDirectory(
        prefix=".lesson-import-", dir=output.parent,
    ) as tmp:
        _, members = import_members(zipped)
        total_bytes = sum(member.file_size for member in members.values())
        if total_bytes > shutil.disk_usage(output.parent).free:
            raise ValueError("目标磁盘剩余空间不足，无法解压课时资料")
        staged = Path(tmp).resolve() / "lesson"
        staged.mkdir()
        for name, member in members.items():
            destination = staged / name
            destination.parent.mkdir(parents=True, exist_ok=True)
            with zipped.open(member) as entry, destination.open("xb") as extracted:
                shutil.copyfileobj(entry, extracted, length=1024 * 1024)
        expected = lesson_files(staged)
        if unexpected := set(members) - set(expected):
            filename = min(unexpected)
            raise ValueError(f"课时 ZIP 包含额外文件 {filename}")
        output.mkdir()
        try:
            staged.rename(output)
        except BaseException:
            output.rmdir()
            raise
    return len(members)


def main():
    parser = argparse.ArgumentParser(description="导入或导出可离线打开的课时 ZIP")
    parser.add_argument("--import-zip", action="store_true", help="导入课时 ZIP")
    parser.add_argument("source", type=Path, help="课时文件夹或 ZIP")
    parser.add_argument("output", type=Path, help="新建的 ZIP 或课时文件夹")
    args = parser.parse_args()
    action = "导入" if args.import_zip else "导出"
    operation = import_lesson if args.import_zip else archive_lesson
    try:
        count = operation(args.source, args.output)
    except (BadZipFile, NotImplementedError, OSError, ValueError, ZipCompressionError) as error:
        print(f"课时{action}失败。{error}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        return 130
    print(f"已将 {count} 个课时文件{action}到 {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
