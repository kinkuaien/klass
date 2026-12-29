import json
import os
from pathlib import Path
from queue import Empty, Queue
import re
import signal
import subprocess
import sys
from hashlib import sha256
from threading import Event, Thread
import tkinter as tk
from tkinter import filedialog, font, messagebox, ttk
from tkinter.scrolledtext import ScrolledText
from zipfile import BadZipFile

from desktop_media import CropPreview, RecentRecordings, matching_transcript, recording_title
from study_api import API_KEY_ENV, chat_endpoint

ROOT = Path(__file__).resolve().parent
CAPTION_MODES = ("稍后添加", "导入 SRT", "Whisper 本地转录", "导入转录 TXT")
SLIDE_MODES = ("稍后添加", "Vision（macOS）", "Tesseract", "导入逐页文字 JSON", "导入投影片校对单")
STUDY_PROVIDERS = ("本地 Ollama", "自定义 API")


def job_commands(values):
    def required_file(key, label):
        path = Path(values[key]).expanduser().resolve()
        if not path.is_file():
            raise ValueError(f"请选择{label}文件。")
        return str(path)

    commands = []
    folder = Path(values["folder"]).expanduser().resolve()
    lesson = folder / "复习.html"
    mode = values["mode"]
    if mode in ("new", "slides"):
        video = required_file("source", "录像")
        if not values["folder"] or folder.exists():
            raise ValueError("请输入尚未存在的输出文件夹路径。")
        arguments = [video, str(folder)]
        if mode == "new" and values["title"]:
            arguments.extend(["--title", values["title"]])
        if values["crop"]:
            if not re.fullmatch(r"[1-9]\d*:[1-9]\d*:\d+:\d+", values["crop"]):
                raise ValueError("投影裁剪格式为 宽:高:左边距:上边距。")
            arguments.extend(["--crop", values["crop"]])
        if mode == "slides":
            return folder / "课件.pdf", [("提取课件", ["process.py", *arguments, "--slides-only"])]
        commands.append(("制作录像与课件", ["process.py", *arguments]))
    elif not values["folder"] or not (folder / "lesson.json").is_file() or not lesson.is_file():
        raise ValueError("请选择包含 lesson.json 和 复习.html 的课时文件夹。")

    if values["caption_mode"] in (CAPTION_MODES[1], CAPTION_MODES[3]):
        txt = values["caption_mode"] == CAPTION_MODES[3]
        label = "转录 TXT" if txt else "字幕 SRT"
        caption_args = ["--transcript-txt" if txt else "--srt", required_file("caption", label)]
        if start := values.get("recording_start"):
            caption_args += ["--recording-start", start]
        if mode == "new":
            commands[0][1].extend(caption_args)
        else:
            commands.append(("导入" + label, ["study.py", str(folder), *caption_args]))
    elif values["caption_mode"] == CAPTION_MODES[2]:
        if not values["caption"]:
            raise ValueError("请输入 Whisper 模型名，例如 small。")
        commands.append(("识别课堂语音", ["study.py", str(folder), "--whisper", values["caption"]]))

    if values["slide_mode"] in SLIDE_MODES[1:3]:
        engine = "vision" if values["slide_mode"] == SLIDE_MODES[1] else "tesseract"
        commands.append(("识别课件文字", ["study.py", str(folder), "--ocr", engine]))
    elif values["slide_mode"] == SLIDE_MODES[3]:
        commands.append(("导入课件文字", ["study.py", str(folder), "--slide-text",
                                        required_file("slide_text", "逐页文字")]))
    elif values["slide_mode"] == SLIDE_MODES[4]:
        if values["mode"] != "existing":
            raise ValueError("请切到「补做已有课时」，再应用投影片校对单。")
        commands.append(("应用投影片校对单", ["study.py", str(folder), "--slide-plan",
                                              required_file("slide_text", "投影片校对单")]))
    custom_api = values.get("study_provider") == STUDY_PROVIDERS[1]
    model = values.get("api_model", "") if custom_api else values["model"]
    if model:
        if values["questions"] not in tuple(map(str, range(1, 9))):
            raise ValueError("题量请输入 1 至 8。")
        arguments = ["study.py", str(folder), "--model", model,
                     "--questions", values["questions"]]
        if custom_api:
            base = values.get("api_base", "")
            if not base:
                raise ValueError("请填写 API 地址（Base URL）。")
            arguments.extend(["--api-base", chat_endpoint(base)])
        start, end = values.get("study_start", ""), values.get("study_end", "")
        minutes = values.get("chapter_minutes", "")
        automatic = values.get("auto_chapters", False)
        if sum(bool(mode) for mode in (minutes, start or end, automatic)) > 1:
            raise ValueError("自动分段、固定分钟数和起止时间只能选一种。")
        if bool(start) != bool(end):
            raise ValueError("请同时填写教辅的开始和结束时间。")
        if start:
            arguments.extend(["--start", start, "--end", end])
        if minutes:
            arguments.extend(["--chapter-minutes", minutes])
        if automatic:
            arguments.append("--auto-chapters")
        label = "分段生成教辅" if minutes or automatic else "生成教辅"
        commands.append((f"{label}（自定义 API）" if custom_api else label, arguments))
    if not commands:
        raise ValueError("请选择要补做的转录或课件文字，或填入教辅模型。")
    return lesson, commands


class BackgroundJob:
    def __init__(self, messages):
        self.messages = messages
        self.cancelled = Event()
        self.preview_answer = Queue()

    def stop(self):
        self.cancelled.set()

    def run(self, commands, api_key=None):
        failures = []
        source_failed = False
        for index, (label, arguments) in enumerate(commands):
            if self.cancelled.is_set():
                break
            is_study = arguments[0] == "study.py"
            if is_study and "--model" in arguments and source_failed:
                failures.append(label)
                self.messages.put(("log", f"{label}已跳过。先修复上方的资料处理错误，再生成教辅。\n"))
                continue
            self.messages.put(("stage", label))
            if is_study and "--auto-chapters" in arguments:
                self.messages.put(("chapter_preview", Path(arguments[1])))
                while not self.cancelled.is_set():
                    try:
                        approved = self.preview_answer.get(timeout=0.2)
                    except Empty:
                        continue
                    if not approved:
                        self.stop()
                    else:
                        arguments = [*arguments, "--chapter-source-check", approved]
                    break
                if self.cancelled.is_set():
                    break
            try:
                env = None
                if api_key is not None and is_study and "--api-base" in arguments:
                    env = {**os.environ, API_KEY_ENV: api_key}
                with subprocess.Popen(
                    [sys.executable, "-u", str(ROOT / arguments[0]), *arguments[1:]],
                    env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                    text=True, encoding="utf-8", errors="replace", start_new_session=True,
                ) as process:
                    def forward_log():
                        for line in process.stdout:
                            self.messages.put(("log", line))

                    reader = Thread(target=forward_log, daemon=True)
                    reader.start()
                    interrupted = False
                    while process.poll() is None:
                        if self.cancelled.is_set() and not interrupted:
                            try:
                                os.killpg(process.pid, signal.SIGINT)
                            except ProcessLookupError:
                                pass
                            interrupted = True
                        try:
                            process.wait(timeout=0.2)
                        except subprocess.TimeoutExpired:
                            continue
                    reader.join()
                    status = process.returncode
            except OSError as error:
                self.messages.put(("log", f"{error}\n"))
                status = 1
            if status and not self.cancelled.is_set():
                failures.append(label)
                if is_study and "--model" not in arguments:
                    source_failed = True
                if ((index == 0 and arguments[0] == "process.py")
                        or "--slide-plan" in arguments):
                    break
        self.messages.put(("done", (failures, self.cancelled.is_set())))


class Desktop:
    def __init__(self, root):
        self.root = root
        self.root.title("云大学堂课时整理")
        self.root.geometry("760x755")
        self.root.minsize(650, 740)
        self.messages = Queue()
        self.job = None
        self.lesson = None
        self.job_lesson = None
        self.close_requested = False
        self.recordings_folder = Path.home() / "Downloads" / "课程录像"
        self.suggested_folder = None
        self.values = {name: tk.StringVar(value=value) for name, value in {
            "mode": "new", "source": "", "folder": "", "title": "", "crop": "",
            "caption_mode": CAPTION_MODES[0], "caption": "", "recording_start": "",
            "slide_mode": SLIDE_MODES[0], "slide_text": "",
            "study_provider": STUDY_PROVIDERS[0], "model": "", "api_model": "", "api_base": "", "api_key": "",
            "questions": "3", "study_start": "", "study_end": "", "chapter_minutes": "",
        }.items()}
        self.status = tk.StringVar(value="选择录像或已有课时。")
        self.study_sources_status = tk.StringVar()
        self.auto_chapters = tk.BooleanVar(master=root)
        self.source_preview_job = None

        panel = ttk.Frame(root, padding=16)
        panel.pack(fill="both", expand=True)
        panel.columnconfigure(0, weight=1)
        panel.rowconfigure(4, weight=1)
        self.heading_font = font.nametofont("TkDefaultFont").copy()
        self.heading_font.configure(size=22, weight="bold")
        ttk.Label(panel, text="课时整理", font=self.heading_font).grid(sticky="w")

        choice = ttk.Frame(panel)
        choice.grid(row=1, sticky="w", pady=(5, 7))
        for mode, text in (("new", "从录像制作"), ("slides", "只提取课件"), ("existing", "补做已有课时")):
            ttk.Radiobutton(choice, text=text, value=mode, variable=self.values["mode"],
                            command=self.update_mode).pack(side="left", padx=(0, 15))
        self.recent_button = ttk.Button(choice, text="最近录制…", command=self.choose_recent)
        self.recent_button.pack(side="left")
        self.correction_button = ttk.Button(choice, text="校对字幕…", state="disabled", command=self.edit_captions)
        self.correction_button.pack(side="left", padx=(6, 0))

        source = ttk.LabelFrame(panel, text="课时", padding=(10, 6))
        source.grid(row=2, sticky="ew", pady=(0, 10))
        source.columnconfigure(1, weight=1)
        self.source_field = self.path_row(source, 0, "录像文件", "source", self.choose_video)
        self.folder_field = self.path_row(source, 1, "课时文件夹", "folder", self.choose_folder)
        self.title_field = self.entry_row(source, 2, "课时名称", "title")
        crop = self.crop_options = ttk.Frame(source)
        crop.grid(row=3, column=0, columnspan=3, sticky="w")
        self.entry_row(crop, 0, "投影裁剪", "crop", width=13)
        self.crop_button = ttk.Button(crop, text="预览并框选…", command=self.choose_crop)
        self.crop_button.grid(row=0, column=2, sticky="w", padx=8)
        ttk.Label(crop, text="留空使用全画面").grid(
            row=0, column=3, sticky="w",
        )

        options = self.materials = ttk.LabelFrame(panel, text="制作资料", padding=(10, 6))
        options.grid(row=3, sticky="ew", pady=(0, 10))
        options.columnconfigure(1, weight=1)
        self.select_row(options, 0, "课堂转录", "caption_mode", CAPTION_MODES, self.update_caption)
        self.match_button = ttk.Button(options, text="匹配同课转录", command=self.match_caption)
        self.match_button.grid(row=0, column=2, sticky="e", padx=(6, 0))
        self.caption_options = ttk.Frame(options)
        self.caption_options.grid(row=1, column=0, columnspan=3, sticky="ew")
        self.caption_options.columnconfigure(1, weight=1)
        self.caption_field = self.path_row(self.caption_options, 0, "字幕文件", "caption", self.choose_caption)
        offset = ttk.Frame(self.caption_options)
        offset.grid(row=1, column=0, columnspan=3, sticky="w", pady=(1, 3))
        self.entry_row(offset, 0, "录像起点", "recording_start", width=12)
        ttk.Label(offset, text="在原回放中的时间，留空为 0").grid(row=0, column=2, padx=(8, 0))
        self.caption_offset = offset
        self.select_row(options, 2, "课件处理", "slide_mode", SLIDE_MODES, self.update_slide_text)
        self.slide_field = self.path_row(options, 3, "逐页文字", "slide_text", self.choose_slide_text)
        service = ttk.Frame(options)
        service.grid(row=4, column=0, columnspan=3, sticky="ew")
        service.columnconfigure(3, weight=1)
        self.select_row(service, 0, "教辅服务", "study_provider", STUDY_PROVIDERS,
                        self.update_study_provider, width=13)
        self.study_model = self.entry_row(service, 0, "Ollama 模型", "model", column=2)
        self.study_model[0].grid_configure(padx=(12, 8))
        self.api_base = self.entry_row(options, 5, "API 地址", "api_base")
        self.api_key = self.entry_row(options, 6, "API 密钥", "api_key", show="*")
        self.api_hint = ttk.Label(options, text="生成时会把所选课时的可用文字资料发送给该服务。")
        self.api_hint.grid(row=7, column=1, columnspan=2, sticky="w", pady=(0, 4))
        ttk.Label(options, text="教辅时段").grid(row=8, column=0, sticky="w", pady=2)
        span = ttk.Frame(options)
        span.grid(row=8, column=1, columnspan=2, sticky="w", pady=2)
        for key, label in (("study_start", "开始"), ("study_end", "结束")):
            ttk.Label(span, text=label).pack(side="left")
            ttk.Entry(span, width=10, textvariable=self.values[key]).pack(side="left", padx=(4, 10))
        ttk.Label(span, text="题量").pack(side="left", padx=(4, 0))
        ttk.Spinbox(span, from_=1, to=8, width=4, textvariable=self.values["questions"]).pack(side="left", padx=(4, 0))
        self.entry_row(options, 9, "教辅分段（分钟）", "chapter_minutes", width=12)
        ttk.Checkbutton(options, text="自动分段", variable=self.auto_chapters).grid(
            row=9, column=2, sticky="w", padx=(8, 0),
        )
        ttk.Label(options, textvariable=self.study_sources_status).grid(
            row=10, column=1, columnspan=2, sticky="w", pady=(0, 4),
        )

        self.log = ScrolledText(panel, height=6, wrap="word", state="disabled", takefocus=True)
        self.log.grid(row=4, sticky="nsew")
        ttk.Label(panel, textvariable=self.status, wraplength=600).grid(row=5, sticky="w", pady=(8, 5))
        actions = ttk.Frame(panel)
        actions.grid(row=6, sticky="ew")
        self.run_button = ttk.Button(actions, text="开始制作", command=self.start)
        self.run_button.pack(side="left")
        self.stop_button = ttk.Button(actions, text="停止", state="disabled", command=self.stop)
        self.stop_button.pack(side="left", padx=6)
        self.open_button = ttk.Button(actions, text="打开复习页", state="disabled", command=self.open_lesson)
        self.open_button.pack(side="right")
        self.archive_button = ttk.Button(actions, text="导出课时 ZIP", state="disabled", command=self.export_lesson)
        self.archive_button.pack(side="right", padx=(0, 6))
        self.import_button = ttk.Button(actions, text="导入课时 ZIP", command=self.import_lesson)
        self.import_button.pack(side="right", padx=(0, 6))
        self.root.protocol("WM_DELETE_WINDOW", self.close)
        self.root.after(100, self.poll)
        self.update_mode()
        self.update_caption()
        self.update_slide_text()
        self.update_study_provider()
        for field in ("mode", "folder", "caption_mode", "slide_mode", "study_start", "study_end", "chapter_minutes"):
            self.values[field].trace_add("write", self.queue_sources_preview)
        self.auto_chapters.trace_add("write", self.queue_sources_preview)
        self.preview_study_sources()

    def queue_sources_preview(self, *_):
        if self.source_preview_job is not None:
            self.root.after_cancel(self.source_preview_job)
        self.source_preview_job = self.root.after(200, self.preview_study_sources)

    def preview_study_sources(self):
        self.source_preview_job = None
        if self.values["mode"].get() == "slides":
            return
        if (self.values["caption_mode"].get() != CAPTION_MODES[0]
                or self.values["slide_mode"].get() != SLIDE_MODES[0]):
            self.study_sources_status.set("生成前会在日志显示准备完成后的资料来源。")
            return
        if self.values["mode"].get() == "new":
            self.study_sources_status.set("先选课件识别或课堂转录，即可生成教辅。")
            return
        folder = self.values["folder"].get().strip()
        if not folder:
            self.study_sources_status.set("选择已有课时后可查看资料来源。")
            return
        from study import lesson_sources, parse_study_range, source_label
        try:
            start, end = (self.values[key].get().strip() for key in ("study_start", "study_end"))
            minutes = self.values["chapter_minutes"].get().strip()
            if sum(bool(mode) for mode in (minutes, start or end, self.auto_chapters.get())) > 1:
                raise ValueError("请选择分段或起止时间。")
            span = parse_study_range(start, end)
        except ValueError:
            self.study_sources_status.set("请检查教辅时段或分段设置。")
            return
        try:
            lesson = json.loads((Path(folder).expanduser() / "lesson.json").read_text(encoding="utf-8"))
            label = source_label(lesson_sources(lesson, span))
        except (OSError, ValueError, KeyError, TypeError):
            self.study_sources_status.set("此文件夹的课时资料暂不可读。")
            return
        if label:
            hint = " · 生成前预览分段" if self.auto_chapters.get() else ""
            self.study_sources_status.set(f"可用资料  {label}{hint}")
        elif span:
            self.study_sources_status.set("此时段缺少课件文字和转录。请调整时段或补充资料。")
        else:
            self.study_sources_status.set("请先识别课件文字、导入字幕或转录。")

    def path_row(self, parent, row, label, key, action):
        widgets = self.entry_row(parent, row, label, key)
        button = ttk.Button(parent, text="选择…", command=action)
        button.grid(row=row, column=2, sticky="e", padx=(6, 0))
        return (*widgets, button)

    def entry_row(self, parent, row, label, key, *, column=0, **entry_options):
        title = ttk.Label(parent, text=label)
        title.grid(row=row, column=column, sticky="w", padx=(0, 10), pady=2)
        entry = ttk.Entry(parent, textvariable=self.values[key], **entry_options)
        entry.grid(row=row, column=column + 1, sticky="ew", pady=2)
        return title, entry

    def select_row(self, parent, row, label, key, choices, action, **menu_options):
        ttk.Label(parent, text=label).grid(row=row, column=0, sticky="w", padx=(0, 10))
        menu = ttk.Combobox(parent, textvariable=self.values[key], values=choices, state="readonly", **menu_options)
        menu.grid(row=row, column=1, sticky="ew", pady=2)
        menu.bind("<<ComboboxSelected>>", lambda _event: action())

    @staticmethod
    def show(widgets, visible):
        for widget in widgets:
            widget.grid() if visible else widget.grid_remove()

    def update_mode(self):
        mode = self.values["mode"].get()
        self.show((*self.source_field, self.crop_options), mode != "existing")
        self.show(self.title_field, mode == "new")
        self.show((self.match_button,), mode == "new")
        self.show((self.materials,), mode != "slides")
        self.folder_field[0].configure(text="已有课时" if mode == "existing" else "输出文件夹")
        labels = {"new": "开始制作", "slides": "开始提取课件", "existing": "补做资料"}
        self.run_button.configure(text=labels[mode])
        source = self.values["source"].get().strip()
        if (mode != "existing" and source and self.suggested_folder
                and self.values["folder"].get() == str(self.suggested_folder)):
            self.suggest_output(self.suggested_folder.parent, recording_title(Path(source)) or "课堂录像")
        self.set_lesson(None)

    def update_caption(self):
        caption = self.values["caption_mode"].get()
        self.show((self.caption_options,), caption != CAPTION_MODES[0])
        self.show(self.caption_field[2:], caption in (CAPTION_MODES[1], CAPTION_MODES[3]))
        self.show((self.caption_offset,), caption in (CAPTION_MODES[1], CAPTION_MODES[3]))
        self.caption_field[0].configure(text={
            CAPTION_MODES[2]: "Whisper 模型", CAPTION_MODES[3]: "转录文件",
        }.get(caption, "字幕文件"))
        self.values["caption"].set("small" if caption == CAPTION_MODES[2] else "")

    def update_slide_text(self):
        mode = self.values["slide_mode"].get()
        self.show(self.slide_field, mode in SLIDE_MODES[3:])
        self.slide_field[0].configure(text="投影片校对单" if mode == SLIDE_MODES[4] else "逐页文字")

    def update_study_provider(self):
        custom = self.values["study_provider"].get() == STUDY_PROVIDERS[1]
        self.study_model[0].configure(text="API 模型" if custom else "Ollama 模型")
        self.study_model[1].configure(textvariable=self.values["api_model" if custom else "model"])
        self.show((*self.api_base, *self.api_key, self.api_hint), custom)

    def choose_video(self):
        if self.job:
            return
        path = filedialog.askopenfilename(title="选择课堂录像", filetypes=[
            ("视频", "*.webm *.mp4 *.mov *.mkv *.m4v"), ("所有文件", "*"),
        ])
        if path:
            self.set_video(Path(path))

    def set_video(self, video):
        if self.values["mode"].get() == "existing":
            self.values["mode"].set("new")
        self.update_mode()
        self.values["source"].set(str(video))
        self.values["recording_start"].set("")
        title = recording_title(video)
        self.values["title"].set(title)
        self.values["crop"].set("")
        self.suggest_output(video.parent, title or "课堂录像")

    def suggest_output(self, parent, title):
        suffix = "课件" if self.values["mode"].get() == "slides" else "课时资料"
        name = f"{title} {suffix}"
        folder = parent / name
        number = 2
        while folder.exists() or folder.is_symlink():
            folder = parent / f"{name} {number}"
            number += 1
        self.suggested_folder = folder
        self.values["folder"].set(str(folder))

    def choose_recent(self):
        if not self.job:
            RecentRecordings(self.root, self.recordings_folder, self.set_video, self.set_recordings_folder)

    def set_recordings_folder(self, folder):
        self.recordings_folder = folder

    def choose_crop(self):
        if self.job:
            return
        video = Path(self.values["source"].get().strip()).expanduser()
        if not video.is_file():
            messagebox.showinfo("框选投影区域", "请先选择录像文件。", parent=self.root)
            return
        CropPreview(self.root, video.resolve(), self.values["crop"].get().strip(), self.values["crop"].set)

    def choose_folder(self):
        new = self.values["mode"].get() != "existing"
        path = filedialog.askdirectory(title="选择输出位置" if new else "选择已有课时文件夹")
        if path:
            folder = Path(path)
            if new:
                source = self.values["source"].get()
                title = recording_title(Path(source)) or "课堂录像"
                self.suggest_output(folder, title)
                return
            if str(folder) != self.values["folder"].get():
                self.values["recording_start"].set("")
            self.values["folder"].set(str(folder))
            self.set_lesson(folder / "复习.html")

    def match_caption(self):
        video = Path(self.values["source"].get().strip()).expanduser()
        if not video.is_file():
            messagebox.showinfo("匹配同课转录", "请先选择录像文件。", parent=self.root)
            return
        path = matching_transcript(video)
        if path is None:
            messagebox.showinfo("匹配同课转录", "未找到同课文件。请把 klass 导出的转录与录像放在同一文件夹，或手动选择。", parent=self.root)
            return
        self.values["caption_mode"].set(CAPTION_MODES[3 if path.suffix == ".txt" else 1])
        self.update_caption()
        self.values["caption"].set(str(path))

    def choose_caption(self):
        if self.values["caption_mode"].get() == CAPTION_MODES[3]:
            path = filedialog.askopenfilename(parent=self.root, title="选择 klass 转录 TXT",
                                              initialdir=Path.home() / "Downloads", filetypes=[("TXT", "*.txt")])
        else:
            path = filedialog.askopenfilename(parent=self.root, title="选择 SRT 字幕", filetypes=[("SRT", "*.srt")])
        if path:
            self.values["caption"].set(path)

    def choose_slide_text(self):
        path = filedialog.askopenfilename(title="选择课件处理 JSON", filetypes=[("JSON", "*.json")])
        if path:
            self.values["slide_text"].set(path)

    def set_lesson(self, path):
        self.lesson = path
        ready = bool(path and path.is_file())
        slides = path.suffix == ".pdf" if path else self.values["mode"].get() == "slides"
        lesson_ready = ready and not slides and not self.job
        self.open_button.configure(text="打开课件文件夹" if slides else "打开复习页")
        self.open_button.configure(state="normal" if ready else "disabled")
        self.archive_button.configure(state="normal" if lesson_ready else "disabled")
        self.correction_button.configure(state="normal" if lesson_ready else "disabled")

    def edit_captions(self):
        if self.job or not self.lesson or self.lesson.suffix != ".html" or not self.lesson.is_file():
            return
        from desktop_transcript import CaptionEditor
        try:
            CaptionEditor(self.root, self.lesson, self.caption_saved)
        except (OSError, ValueError) as error:
            messagebox.showinfo("校对课堂字幕", str(error), parent=self.root)

    def caption_saved(self, count):
        self.status.set(f"已保存 {count} 段字幕。重新打开或刷新复习页可查看更新。")

    def open_lesson(self):
        if self.lesson and self.lesson.is_file():
            target = self.lesson.parent if self.lesson.suffix == ".pdf" else self.lesson
            subprocess.Popen(["open", str(target)])

    def import_lesson(self):
        if self.job:
            return
        from archive_lesson import suggested_import_folder

        choice = filedialog.askopenfilename(
            parent=self.root, title="选择课时 ZIP", filetypes=[("ZIP 压缩包", "*.zip")],
        )
        if not choice:
            return
        archive = Path(choice)
        destination = filedialog.askdirectory(
            parent=self.root, title="选择课时的存放位置", initialdir=archive.parent,
        )
        if not destination:
            return
        try:
            folder = suggested_import_folder(archive, Path(destination))
        except (BadZipFile, OSError, ValueError) as error:
            messagebox.showerror("无法导入课时 ZIP", str(error), parent=self.root)
            return
        self.start_job(
            folder / "复习.html",
            [("导入课时 ZIP", ["archive_lesson.py", "--import-zip", str(archive), str(folder)])],
            imported_folder=folder,
        )

    def export_lesson(self):
        if self.job or not self.lesson or self.lesson.suffix != ".html" or not self.lesson.is_file():
            return
        folder = self.lesson.parent
        output = filedialog.asksaveasfilename(
            parent=self.root, title="导出课时 ZIP", initialdir=folder.parent,
            initialfile=f"{folder.name}.zip", filetypes=[("ZIP 压缩包", "*.zip")],
            defaultextension=".zip", confirmoverwrite=False,
        )
        if output:
            self.start_job(self.lesson, [("导出课时 ZIP", ["archive_lesson.py", str(folder), output])])

    def start(self):
        if self.job:
            return
        values = {name: value.get().strip() for name, value in self.values.items()}
        values["auto_chapters"] = self.auto_chapters.get()
        api_key = values.pop("api_key")
        try:
            lesson, commands = job_commands(values)
        except ValueError as error:
            messagebox.showerror("检查课时设置", str(error), parent=self.root)
            return
        self.start_job(lesson, commands, api_key=api_key if values["study_provider"] == STUDY_PROVIDERS[1] else None)

    def preview_chapters(self, folder):
        from study import MATERIAL_LIMIT, automatic_spans, chapter_materials, missing_sources, study_span_names
        try:
            metadata = (folder / "lesson.json").read_bytes()
            lesson = json.loads(metadata)
            rows = []
            ready = 0
            for start, end in automatic_spans(lesson):
                source, size = chapter_materials(lesson, start, end)
                state = "可生成"
                if not source:
                    state = "缺少资料"
                elif size > MATERIAL_LIMIT:
                    state = "资料超长"
                else:
                    ready += 1
                label, _ = study_span_names("时段", (start / 1000, end / 1000))
                rows.append((label.split("｜", 1)[1], source, f"{size:,}" if source else "", state))
        except (OSError, ValueError, KeyError, TypeError) as error:
            messagebox.showerror("无法预览分段", str(error), parent=self.root)
            return None
        if not ready:
            message = ("资料超长，请缩短该页课件文字或重叠字幕后重试。"
                       if any(row[1] for row in rows) else missing_sources())
            messagebox.showinfo("没有可生成的分段", message, parent=self.root)
            return None
        window = tk.Toplevel(self.root)
        window.title("自动分段预览")
        window.transient(self.root)
        window.geometry("650x380")
        window.minsize(600, 280)
        panel = ttk.Frame(window, padding=12)
        panel.pack(fill="both", expand=True)
        ttk.Label(panel, text=f"计划分 {len(rows)} 段，其中 {ready} 段有可用资料。").pack(anchor="w", pady=(0, 8))
        listing = ttk.Frame(panel)
        listing.pack(fill="both", expand=True)
        tree = ttk.Treeview(listing, columns=("range", "source", "size", "state"), show="headings")
        for key, text, width in (("range", "时段", 180), ("source", "资料来源", 165),
                                 ("size", "资料字符", 86), ("state", "状态", 82)):
            tree.heading(key, text=text)
            tree.column(key, width=width)
        scrollbar = ttk.Scrollbar(listing, orient="vertical", command=tree.yview)
        tree.configure(yscrollcommand=scrollbar.set)
        scrollbar.pack(side="right", fill="y")
        tree.pack(side="left", fill="both", expand=True)
        for row in rows:
            tree.insert("", "end", values=row)
        buttons = ttk.Frame(panel)
        buttons.pack(fill="x", pady=(9, 0))
        confirmed = False

        def accept():
            nonlocal confirmed
            confirmed = True
            window.destroy()

        ttk.Button(buttons, text="开始生成教辅", command=accept).pack(side="right")
        ttk.Button(buttons, text="取消生成", command=window.destroy).pack(side="right", padx=6)
        window.bind("<Escape>", lambda _event: window.destroy())
        window.grab_set()
        self.root.wait_window(window)
        return sha256(metadata).hexdigest() if confirmed else None

    def start_job(self, lesson, commands, imported_folder=None, *, api_key=None):
        self.job_lesson = lesson
        self.imported_folder = imported_folder
        if imported_folder is None:
            self.set_lesson(lesson)
        self.archive_button.configure(state="disabled")
        self.correction_button.configure(state="disabled")
        self.recent_button.configure(state="disabled")
        self.crop_button.configure(state="disabled")
        self.import_button.configure(state="disabled")
        self.log.configure(state="normal")
        self.log.delete("1.0", "end")
        self.log.configure(state="disabled")
        self.run_button.configure(state="disabled")
        self.stop_button.configure(state="normal")
        self.job = BackgroundJob(self.messages)
        Thread(target=self.job.run, args=(commands, api_key), daemon=True).start()

    def stop(self):
        if self.job:
            self.job.stop()
            self.status.set("正在停止当前任务…")
            self.stop_button.configure(state="disabled")

    def append_log(self, line):
        self.log.configure(state="normal")
        self.log.insert("end", line)
        self.log.see("end")
        self.log.configure(state="disabled")

    def poll(self):
        try:
            for _ in range(100):
                kind, value = self.messages.get_nowait()
                if kind == "log":
                    self.append_log(value)
                elif kind == "stage":
                    self.status.set(f"正在{value}…")
                    self.append_log(f"\n{value}\n")
                elif kind == "chapter_preview":
                    if not self.job.cancelled.is_set():
                        self.job.preview_answer.put(self.preview_chapters(value))
                else:
                    failures, stopped = value
                    self.job = None
                    if self.close_requested:
                        self.root.destroy()
                        return
                    self.status.set(
                        "已停止。" if stopped else
                        f"以下步骤未完成：{'、'.join(failures)}。详情见上方。" if failures else
                        "课件已就绪，可打开文件夹查看 PDF 和 PPTX。" if self.job_lesson.suffix == ".pdf" else
                        "资料已就绪，可打开复习页。"
                    )
                    self.run_button.configure(state="normal")
                    self.recent_button.configure(state="normal")
                    self.crop_button.configure(state="normal")
                    self.stop_button.configure(state="disabled")
                    self.import_button.configure(state="normal")
                    if self.imported_folder is None:
                        self.set_lesson(self.job_lesson)
                    elif not failures and not stopped:
                        self.values["mode"].set("existing")
                        self.update_mode()
                        self.values["folder"].set(str(self.imported_folder))
                        self.set_lesson(self.job_lesson)
                    else:
                        self.set_lesson(self.lesson)
                    self.queue_sources_preview()
        except Empty:
            pass
        self.root.after(100, self.poll)

    def close(self):
        if not self.job:
            self.root.destroy()
        elif messagebox.askyesno("停止并关闭", "要停止当前任务并关闭窗口吗？", parent=self.root):
            self.close_requested = True
            self.stop()


if __name__ == "__main__":
    try:
        window = tk.Tk()
    except tk.TclError as error:
        print(f"无法打开课时整理窗口。请在 Mac 图形桌面启动，并确认 Python 包含可用的 Tk。\n{error}",
              file=sys.stderr)
        raise SystemExit(1)
    desktop = Desktop(window)
    window.mainloop()
