from datetime import datetime
from io import BytesIO
import math
from pathlib import Path
from queue import Empty, Queue
import re
import subprocess
from threading import Thread
import tkinter as tk
from tkinter import filedialog, messagebox, ttk

from PIL import Image, ImageTk


VIDEO_SUFFIXES = {".webm", ".mp4", ".mov", ".mkv", ".m4v"}
RECORDING_STAMP = re.compile(r"-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z(?=(?:-部分录制)?(?: \(\d+\))?$)")


def recording_title(path):
    return RECORDING_STAMP.sub("", path.stem, count=1).strip() or path.stem


def matching_transcript(video):
    """仅按完整的课时文件名匹配，优先完整 TXT，再选完整 SRT。"""
    match = re.fullmatch(r"(.+)_(?:教师|学生|屏幕)画面(?: \(\d+\))?", video.stem)
    if not match:
        return None
    for kind in ("转录", "部分转录"):
        for suffix in ("txt", "srt"):
            candidate = video.with_name(f"{match[1]}_{kind}.{suffix}")
            if candidate.is_file():
                return candidate
    return None


def recent_recordings(folder, limit=50):
    videos = []
    if folder.is_dir():
        for path in folder.iterdir():
            if path.suffix.lower() not in VIDEO_SUFFIXES:
                continue
            try:
                if path.is_file():
                    info = path.stat()
                    if info.st_size:
                        videos.append((path, info.st_mtime))
            except FileNotFoundError:
                # Chrome may rename a file while the list is being refreshed.
                continue
    videos.sort(key=lambda item: (item[1], item[0].name), reverse=True)
    return videos[:limit]


class RecentRecordings:
    def __init__(self, root, folder, select, change_folder):
        self.window = window = tk.Toplevel(root)
        window.title("最近录制")
        window.transient(root)
        window.geometry("640x355")
        window.minsize(530, 270)
        panel = ttk.Frame(window, padding=14)
        panel.pack(fill="both", expand=True)
        self.folder = folder
        self.select = select
        self.change_folder = change_folder
        self.path_text = tk.StringVar(master=window)
        ttk.Label(panel, textvariable=self.path_text, wraplength=580).pack(anchor="w", pady=(0, 8))

        listing = ttk.Frame(panel)
        listing.pack(fill="both", expand=True)
        self.tree = ttk.Treeview(listing, columns=("title", "time"), show="headings", selectmode="browse")
        self.tree.heading("title", text="录像")
        self.tree.heading("time", text="最后修改")
        self.tree.column("title", width=367)
        self.tree.column("time", width=147, stretch=False)
        scrollbar = ttk.Scrollbar(listing, orient="vertical", command=self.tree.yview)
        self.tree.configure(yscrollcommand=scrollbar.set)
        self.tree.pack(side="left", fill="both", expand=True)
        scrollbar.pack(side="right", fill="y")
        self.tree.bind("<Double-1>", self.open)
        self.tree.bind("<Return>", self.open)

        self.status = tk.StringVar(master=window)
        ttk.Label(panel, textvariable=self.status).pack(anchor="w", pady=(6, 4))
        controls = ttk.Frame(panel)
        controls.pack(fill="x")
        ttk.Button(controls, text="更换录像目录…", command=self.choose_folder).pack(side="left")
        ttk.Button(controls, text="刷新", command=self.refresh).pack(side="left", padx=6)
        ttk.Button(controls, text="使用所选录像", command=self.open).pack(side="right")
        window.bind("<Escape>", lambda _event: window.destroy())
        window.grab_set()
        self.refresh()
        self.tree.focus_set()

    def choose_folder(self):
        initial = self.folder if self.folder.is_dir() else self.folder.parent
        selected = filedialog.askdirectory(parent=self.window, initialdir=initial, title="选择 Chrome 录像目录")
        if selected:
            self.folder = Path(selected)
            self.change_folder(self.folder)
            self.refresh()

    def refresh(self):
        self.path_text.set(str(self.folder))
        self.tree.delete(*self.tree.get_children())
        try:
            self.rows = recent_recordings(self.folder)
        except OSError as error:
            self.rows = []
            self.status.set(f"无法读取录像目录。{error.strerror or error}")
            return
        for index, (path, mtime) in enumerate(self.rows):
            self.tree.insert("", "end", iid=str(index), values=(
                recording_title(path), datetime.fromtimestamp(mtime).strftime("%Y-%m-%d %H:%M"),
            ))
        if self.rows:
            self.tree.selection_set("0")
            self.tree.focus("0")
        self.status.set(f"显示 {len(self.rows)} 个最近修改的录像。" if self.rows else "此目录还没有可用录像。")

    def open(self, event=None):
        if event and event.type == tk.EventType.ButtonPress and not self.tree.identify_row(event.y):
            return
        if selected := self.tree.selection():
            path = self.rows[int(selected[0])][0]
            if path.is_file():
                self.select(path)
                self.window.destroy()
                return
            self.refresh()
            self.status.set("此录像已移动。请选择另一项。")


def read_frame(path, seconds):
    result = subprocess.run(
        ["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-ss", str(seconds),
         "-i", str(path), "-map", "0:v:0", "-frames:v", "1", "-c:v", "png", "-f", "image2pipe", "-"],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False, timeout=30,
    )
    if result.returncode or not result.stdout:
        raise ValueError("未能读取这一秒的画面。请检查录像，或换一个较早的时间。")
    with Image.open(BytesIO(result.stdout)) as frame:
        size = frame.size
        frame.thumbnail((760, 470), Image.Resampling.LANCZOS)
        return frame.copy(), size


def crop_pixels(start, end, preview_size, source_size):
    def axis(first, last, preview, source):
        low, high = sorted((first, last))
        low, high = max(0, low), min(preview, high)
        if high - low < 3:
            raise ValueError("请拖出足够大的投影区域。")
        left = math.floor(low * source / preview)
        right = math.ceil(high * source / preview)
        # The normalized video is yuv420p. Use even coordinates and sizes.
        return left // 2 * 2, (right + 1) // 2 * 2

    left, right = axis(start[0], end[0], preview_size[0], source_size[0])
    top, bottom = axis(start[1], end[1], preview_size[1], source_size[1])
    return f"{right - left}:{bottom - top}:{left}:{top}"


class CropPreview:
    def __init__(self, root, path, initial, select):
        self.window = window = tk.Toplevel(root)
        window.title("框选投影区域")
        window.transient(root)
        self.path = path
        self.selection = initial
        self.select = select
        self.results = Queue()
        self.photo = None
        self.preview_size = None
        self.source_size = None
        self.start = None
        panel = ttk.Frame(window, padding=12)
        panel.pack(fill="both", expand=True)
        tools = ttk.Frame(panel)
        tools.pack(fill="x", pady=(0, 7))
        ttk.Label(tools, text="预览时间（秒）").pack(side="left")
        self.seconds = ttk.Entry(tools, width=10)
        self.seconds.insert(0, "0")
        self.seconds.pack(side="left", padx=(4, 8))
        self.seconds.bind("<Return>", lambda _event: self.load_frame())
        self.load_button = ttk.Button(tools, text="读取画面", command=self.load_frame)
        self.load_button.pack(side="left")
        self.canvas = tk.Canvas(panel, width=530, height=295, highlightthickness=0, bg="#20242a", cursor="crosshair")
        self.canvas.pack(anchor="center")
        self.canvas.bind("<ButtonPress-1>", self.begin)
        self.canvas.bind("<B1-Motion>", self.drag)
        self.canvas.bind("<ButtonRelease-1>", self.end)
        self.status = tk.StringVar(master=window)
        ttk.Label(panel, textvariable=self.status).pack(anchor="w", pady=8)
        toolbar = ttk.Frame(panel)
        toolbar.pack(fill="x")
        ttk.Button(toolbar, text="使用全画面", command=lambda: self.apply("")).pack(side="left")
        ttk.Button(toolbar, text="取消", command=window.destroy).pack(side="right")
        self.apply_button = ttk.Button(toolbar, text="应用裁剪", command=lambda: self.apply(self.selection))
        self.apply_button.pack(side="right", padx=6)
        window.bind("<Escape>", lambda _event: window.destroy())
        window.grab_set()
        self.load_frame()

    def load_frame(self):
        if self.load_button.instate(("disabled",)):
            return
        try:
            seconds = float(self.seconds.get())
            if not math.isfinite(seconds) or seconds < 0:
                raise ValueError
        except ValueError:
            self.status.set("请输入有效的秒数，例如 30 或 45.5。")
            return
        self.status.set("正在读取画面…")
        self.load_button.state(["disabled"])
        self.apply_button.state(["disabled"])
        self.start = None

        def load():
            try:
                self.results.put(read_frame(self.path, seconds))
            except (OSError, ValueError, subprocess.SubprocessError) as error:
                self.results.put(str(error))

        Thread(target=load, daemon=True).start()
        self.window.after(60, self.poll)

    def poll(self):
        try:
            result = self.results.get_nowait()
        except Empty:
            self.window.after(60, self.poll)
            return
        self.load_button.state(["!disabled"])
        if isinstance(result, str):
            self.status.set(f"预览失败。{result}")
            return
        frame, self.source_size = result
        self.preview_size = frame.size
        self.photo = ImageTk.PhotoImage(frame, master=self.window)
        self.canvas.configure(width=frame.width, height=frame.height)
        self.canvas.delete("all")
        self.canvas.create_image(0, 0, image=self.photo, anchor="nw")
        self.show_selection()

    def show_selection(self):
        self.canvas.delete("rectangle")
        match = re.fullmatch(r"(\d+):(\d+):(\d+):(\d+)", self.selection)
        if match:
            width, height, x, y = map(int, match.groups())
            padded_width, padded_height = (size + size % 2 for size in self.source_size)
            if width and height and x + width <= padded_width and y + height <= padded_height:
                sx = self.preview_size[0] / self.source_size[0]
                sy = self.preview_size[1] / self.source_size[1]
                self.rectangle(x * sx, y * sy, (x + width) * sx, (y + height) * sy)
                self.status.set(f"选区 {width} × {height} 像素")
                self.apply_button.state(["!disabled"])
                return
        self.status.set("在画面上拖选投影区域，或读取另一秒的画面。")
        self.apply_button.state(["disabled"])

    def rectangle(self, x1, y1, x2, y2):
        self.canvas.delete("rectangle")
        self.canvas.create_rectangle(x1, y1, x2, y2, outline="#3ee0ff", width=2, tags="rectangle")

    def begin(self, event):
        if self.preview_size and not self.load_button.instate(("disabled",)):
            self.start = event.x, event.y

    def drag(self, event):
        if self.start:
            x, y = min(max(0, event.x), self.preview_size[0]), min(max(0, event.y), self.preview_size[1])
            self.rectangle(*self.start, x, y)

    def end(self, event):
        if not self.start:
            return
        try:
            self.selection = crop_pixels(self.start, (event.x, event.y), self.preview_size, self.source_size)
        except ValueError as error:
            self.show_selection()
            self.status.set(str(error))
        else:
            self.show_selection()
        self.start = None

    def apply(self, crop):
        self.select(crop)
        self.window.destroy()
