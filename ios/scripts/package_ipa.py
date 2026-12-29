"""Package a device build using its verified release version."""
import argparse
import json
import plistlib
import re
import shutil
import sys
from zipfile import ZipFile
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
from release_files import destinations, publish


def main():
    ios = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("app", type=Path, help="Path to a built klass.app for iPhone or iPad")
    parser.add_argument("--output", type=Path, default=ios.parent / "outputs", help="输出目录")
    args = parser.parse_args()

    release = json.loads((ios / "version.json").read_text(encoding="utf-8"))
    version = release["version"]
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        parser.error("版本号必须为三段数字。")

    with (args.app / "Info.plist").open("rb") as source:
        info = plistlib.load(source)
    if info.get("CFBundleIdentifier") != "app.klass.lecture" or info.get("DTPlatformName") != "iphoneos":
        parser.error("请选择为 iPhone 或 iPad 真机构建的 klass.app。")
    if (info.get("CFBundleShortVersionString"), info.get("CFBundleVersion")) != (version, release["build"]):
        parser.error("构建产物的版本号与 ios/version.json 不一致，请重新构建。")

    if info.get("MinimumOSVersion") != "27.3" or set(info.get("UIDeviceFamily", [])) != {1, 2}:
        parser.error("需为 iPhone 和 iPad 构建，最低系统版本为 27.3。")
    changelog = (ios.parent / "CHANGELOG.md").read_text(encoding="utf-8")
    if not re.search(rf"^## klass {re.escape(version)} · [0-9-]+ · iPhone 和 iPad$", changelog, re.MULTILINE):
        parser.error("请先补齐 iPhone 和 iPad 的版本更新日志。")
    # 不发布未重新同步的共享资源、旧构建中的残留文件或本地缓存。
    assets = {"mobile.js", "bridge.js", "mobile.css"}
    assets.update(p.relative_to(ios / "Klass").as_posix() for p in (ios / "Klass/Web").rglob("*") if p.is_file())
    web_files = {p.relative_to(args.app).as_posix() for p in (args.app / "Web").rglob("*") if p.is_file()}
    if web_files != {p for p in assets if p.startswith("Web/")}:
        parser.error("App 内网页文件与工程不符，请清理后重新构建。")
    for name in assets:
        if (args.app / name).read_bytes() != (ios / "Klass" / name).read_bytes():
            parser.error(f"{name} 与工程不符，请重新构建。")
    output = args.output.expanduser().resolve()
    output.mkdir(parents=True, exist_ok=True)
    targets = destinations(output, version, "ipa")
    with TemporaryDirectory(dir=output) as staging:
        payload = Path(staging) / "Payload"
        payload.mkdir()
        shutil.copytree(args.app, payload / "klass.app", symlinks=True)
        archive = Path(staging) / targets[0].name
        subprocess.run(["/usr/bin/ditto", "-c", "-k", "--norsrc", "--noextattr", "--noqtn",
                        "--keepParent", str(payload), str(archive)], check=True)
        with ZipFile(archive) as package:
            if package.testzip() or any(not item.startswith("Payload/") or Path(item).name.startswith(".")
                                        for item in package.namelist()):
                parser.error("IPA 验证失败，包内存在多余的文件或损坏的条目。")
        publish([(archive, targets)])


if __name__ == "__main__":
    main()
