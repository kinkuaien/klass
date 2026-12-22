import json
import subprocess
import tkinter as tk
from tkinter import messagebox, ttk

from process import replace_transcript, timestamp


def save_captions(folder, original, replacements):
    lesson = json.loads(original)
    segments = [{**row, "text": replacements.get(index, row["text"])}
                for index, row in enumerate(lesson["segments"])]
    replace_transcript(folder, original, lesson, segments)


class CaptionEditor:
    def __init__(self, root, review, on_save):
        self.folder = review.parent
        self.original = (self.folder / "lesson.json").read_bytes()
        self.rows = json.loads(self.original).get("segments") or []
        if not self.rows:
            raise ValueError("此课时还没有字幕。请先导入转录或运行本地识别。")
        self.review = review
        self.on_save = on_save
        self.selected = None
        self.changes = {}
        self.window = window = tk.Toplevel(root)
        window.title("校对课堂字幕")
        window.geometry("755x560")
        window.minsize(570, 450)
        window.transient(root)
        panel = ttk.Frame(window, padding=14)
        panel.pack(fill="both", expand=True)
        search_bar = ttk.Frame(panel)
        search_bar.pack(fill="x", pady=(0, 8))
        self.query = tk.StringVar(master=window)
        ttk.Label(search_bar, text="搜索转录").pack(side="left")
        query_field = ttk.Entry(search_bar, textvariable=self.query)
        query_field.pack(side="left", fill="x", expand=True, padx=9)
        query_field.bind("<Return>", lambda _event: self.filter_rows())
        ttk.Button(search_bar, text="搜索", command=self.filter_rows).pack(side="right")

        listing = ttk.Frame(panel)
        listing.pack(fill="both", expand=True)
        self.tree = ttk.Treeview(listing, columns=("time", "text"), show="headings", selectmode="browse")
        self.tree.heading("time", text="起始时间")
        self.tree.heading("text", text="转录")
        self.tree.column("time", width=115, stretch=False)
        scrollbar = ttk.Scrollbar(listing, orient="vertical", command=self.tree.yview)
        self.tree.configure(yscrollcommand=scrollbar.set)
        self.tree.pack(side="left", fill="both", expand=True)
        scrollbar.pack(side="right", fill="y")
        self.tree.bind("<<TreeviewSelect>>", self.select_row)

        self.edit_label = tk.StringVar(master=window, value="选择要校对的字幕")
        ttk.Label(panel, textvariable=self.edit_label).pack(anchor="w", pady=(10, 3))
        self.editor = tk.Text(panel, height=3, wrap="word", undo=True, font="TkDefaultFont")
        self.editor.pack(fill="x")
        self.status = tk.StringVar(master=window, value="切换字幕可保留修改。完成后点「保存到课时」。")
        ttk.Label(panel, textvariable=self.status, wraplength=530).pack(anchor="w", pady=7)
        controls = ttk.Frame(panel)
        controls.pack(fill="x")
        ttk.Button(controls, text="打开复习页并回听", command=self.listen).pack(side="left")
        ttk.Button(controls, text="关闭", command=self.close).pack(side="right")
        ttk.Button(controls, text="保存到课时", command=self.save).pack(side="right", padx=6)
        window.protocol("WM_DELETE_WINDOW", self.close)
        window.bind("<Escape>", lambda _event: self.close())
        window.grab_set()
        self.filter_rows()
        query_field.focus_set()

    def text_at(self, index):
        return self.changes.get(index, self.rows[index]["text"])

    def editor_text(self):
        return self.editor.get("1.0", "end-1c")

    def remember(self):
        if self.selected is None:
            return True
        index = self.selected
        raw = self.editor_text()
        if raw == self.text_at(index):
            return True
        text = " ".join(line.strip() for line in raw.splitlines() if line.strip())
        if not text:
            self.status.set("请输入这一段的字幕文字。")
            return False
        if text == self.rows[index]["text"]:
            self.changes.pop(index, None)
        else:
            self.changes[index] = text
        if self.tree.exists(str(index)):
            self.tree.set(str(index), "text", text)
        self.status.set(f"待保存 {len(self.changes)} 段。" if self.changes else "尚无修改。")
        return True

    def show_row(self, index):
        self.selected = index
        self.editor.configure(state="normal")
        self.editor.delete("1.0", "end")
        if index is None:
            self.editor.configure(state="disabled")
            self.edit_label.set("选择要校对的字幕")
        else:
            self.editor.insert("1.0", self.text_at(index))
            self.edit_label.set(f"字幕 {index + 1} · {timestamp(self.rows[index]['start'])}")
        self.editor.edit_reset()

    def select_row(self, _event):
        selected = self.tree.selection()
        index = int(selected[0]) if selected else None
        if index == self.selected:
            return
        if not self.remember():
            self.tree.selection_set(str(self.selected))
            return
        self.show_row(index)

    def filter_rows(self):
        if not self.remember():
            return
        query = self.query.get().strip().casefold()
        self.tree.delete(*self.tree.get_children())
        for index, row in enumerate(self.rows):
            text = self.text_at(index)
            if query in text.casefold():
                self.tree.insert("", "end", iid=str(index), values=(timestamp(row["start"]), text))
        shown = self.tree.get_children()
        if shown:
            item = str(self.selected) if str(self.selected) in shown else shown[0]
            self.tree.selection_set(item)
            self.tree.focus(item)
            self.tree.see(item)
            self.show_row(int(item))
        else:
            self.show_row(None)
            self.status.set("没有匹配的字幕。")

    def listen(self):
        if self.selected is None:
            return
        url = self.review.resolve().as_uri() + f"#t={self.rows[self.selected]['start']}"
        try:
            subprocess.Popen(["open", url])
        except OSError as error:
            self.status.set(f"无法打开复习页。{error}")

    def save(self):
        if not self.remember() or not self.changes:
            return
        count = len(self.changes)
        try:
            save_captions(self.folder, self.original, self.changes)
        except (OSError, ValueError) as error:
            messagebox.showerror("字幕保存失败", str(error), parent=self.window)
            return
        self.window.destroy()
        self.on_save(count)

    def close(self):
        current_dirty = self.selected is not None and self.editor_text() != self.text_at(self.selected)
        if self.changes or current_dirty:
            if not messagebox.askyesno("关闭字幕校对", "要关闭并放弃尚未保存的修改吗？", parent=self.window):
                return
        self.window.destroy()
