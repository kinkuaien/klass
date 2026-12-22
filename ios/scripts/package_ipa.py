"""Package a device build using its verified release version."""
import argparse
import json
import plistlib
import re
import shutil
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory


def main():
    ios = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("app", type=Path, help="Path to a built klass.app for iPhone or iPad")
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

    output = ios.parent / "outputs" / f"klass-{version}.ipa"
    if output.exists():
        parser.error(f"安装包已存在：{output.name}。请递增版本号后再发布。")
    with TemporaryDirectory(dir=output.parent) as staging:
        payload = Path(staging) / "Payload"
        payload.mkdir()
        shutil.copytree(args.app, payload / "klass.app", symlinks=True)
        archive = Path(staging) / output.name
        subprocess.run(["/usr/bin/ditto", "-c", "-k", "--keepParent", str(payload), str(archive)], check=True)
        output.hardlink_to(archive)
    print(output)


if __name__ == "__main__":
    main()
