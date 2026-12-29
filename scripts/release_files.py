"""Create versioned local downloads without overwriting existing releases."""
import os
import re
import shutil
from pathlib import Path


def destinations(directory, version, suffix):
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise ValueError("版本号必须为三段数字")
    title = f"klass {version}"
    paths = [directory / f"klass-{version}.{suffix}", directory / title / f"{title}.{suffix}"]
    for path in paths:
        if path.exists() or path.is_symlink() or path.parent.is_symlink():
            raise FileExistsError(f"无法写入 {path}，请检查目录或递增版本号。")
    return paths


def publish(packages):
    """Both local naming conventions refer to the same build. No symlink or replace."""
    made = []
    try:
        for source, targets in packages:
            for path in targets:
                path.parent.mkdir(parents=True, exist_ok=True)
                try:
                    os.link(source, path)
                    made.append(path)
                except FileExistsError:
                    raise
                except OSError:
                    # 外置存储和部分云盘不支持硬链接。
                    with source.open("rb") as stream, path.open("xb") as destination:
                        made.append(path)
                        shutil.copyfileobj(stream, destination)
    except BaseException:
        for path in reversed(made):
            path.unlink(missing_ok=True)
        raise
    for path in made:
        print(path)
