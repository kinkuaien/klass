#!/bin/bash
set -u
cd -- "$(dirname -- "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
export PYTHONDONTWRITEBYTECODE=1

if [[ -x .venv/bin/python ]]; then
  lecture_python="$PWD/.venv/bin/python"
elif command -v python3 >/dev/null && python3 -c 'import tkinter, PIL, pptx, reportlab' 2>/dev/null; then
  lecture_python="$(command -v python3)"
else
  lecture_python="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3"
fi

if [[ ! -x "$lecture_python" ]] || ! "$lecture_python" -c 'import tkinter, PIL, pptx, reportlab' 2>/dev/null; then
  printf '%s\n' '请先按「使用说明」创建 Python 环境并安装依赖。'
  read -r -p '按回车关闭…'
  exit 1
fi

"$lecture_python" desktop.py
if [[ $? -ne 0 ]]; then
  read -r -p '启动失败。按回车关闭…'
  exit 1
fi
