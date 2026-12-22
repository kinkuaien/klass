"""Serve the existing mock replay and a locally generated or synthetic test video.

可选参数：
  --empty       「我参与的」返回空列表，用于检查空状态。
  --signed-out  页面不带登录账号，用于检查未登录提示。
"""
import argparse
import html
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlparse

parser = argparse.ArgumentParser()
parser.add_argument("video", type=Path)
parser.add_argument("--port", type=int, default=18763)
parser.add_argument("--empty", action="store_true")
parser.add_argument("--signed-out", action="store_true")
args = parser.parse_args()
fixture = Path(__file__).resolve().parents[2] / "outputs/yunlecture/preview/replay.html"
video = args.video.read_bytes()

# 虚构课程，仅供本地预览。
COURSES = (
    ("数据结构", "王老师", "周三 第 3-4 节", "呈贡校区 格物楼 3201"),
    ("大学英语（三）", "李老师", "周一 第 1-2 节", "呈贡校区 文汇楼 2105"),
    ("线性代数", "赵老师", "周五 第 5-6 节", "东陆校区 至公堂 101"),
)
LOGO = ("data:image/svg+xml;utf8," + re.sub(r"\s+", " ", """
<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><rect width='32' height='32' rx='8' fill='%231f5fa8'/>
<text x='16' y='21' font-size='13' text-anchor='middle' fill='white' font-family='sans-serif'>云</text></svg>"""))


def header(signed_in):
    user = ('<div class="user_info_dropdown">示例账号<a hidden href="/learn/klass-logout">退出登录</a></div>'
            if signed_in else '<a class="login_btn" href="/learn/klass-login">登录</a>')
    return f"""
    <header class="tabs_view"><div id="head_container">
      <div class="logo_box"><img class="logo_img" src="{LOGO}" alt=""><span class="web_name">云大学堂</span></div>
      <div class="nav_view"><div class="parent_box"><div class="menu_view">
        <div class="menu_item"><a href="/learn/?klass=discover">首页</a></div>
        <div class="menu_item"><a href="/learn/videoreview">课堂直录播</a></div>
        <div class="menu_item"><a href="/learn/space" target="_blank">学习空间</a></div>
      </div></div></div>
      <div class="right_view"><div class="search_box"><form action="/learn/videoreview"><input name="keyword" type="search"
        placeholder="搜索课程" aria-label="搜索课程"></form></div>{user}</div>
    </div></header>"""


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        address = urlparse(self.path)
        path = address.path
        query = parse_qs(address.query)
        if path in ("/learn/klass-login", "/learn/klass-logout"):
            self.send_response(303)
            self.send_header("Set-Cookie", f"klass-fixture-auth={'in' if path.endswith('login') else 'out'}; Path=/")
            self.send_header("Location", "/learn/")
            self.end_headers()
            return
        if path == "/learn/klass-preview.mp4":
            match = re.fullmatch(r"bytes=(\d+)-(\d*)", self.headers.get("Range", ""))
            start, end = (int(match[1]), min(int(match[2] or len(video)-1), len(video)-1)) if match else (0, len(video)-1)
            if start > end:
                self.send_error(416)
                return
            self.send_response(206 if match else 200)
            self.send_header("Content-Type", "video/mp4")
            self.send_header("Accept-Ranges", "bytes")
            if match:
                self.send_header("Content-Range", f"bytes {start}-{end}/{len(video)}")
            content = video[start:end+1]
        elif path in ("/learn/", "/learn/videoreview", "/learn/search"):
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            mine = query.get("type") == ["1"]
            keyword = query.get("keyword", [""])[0].strip()
            cookies = self.headers.get("Cookie", "")
            signed_in = "klass-fixture-auth=in" in cookies or ("klass-fixture-auth=out" not in cookies and not args.signed_out)
            if path == "/learn/":
                hero = "" if signed_in else '<main id="main" class="container"><p class="login_tip">登录后查看你参与的课程。</p></main>'
                body = f'<div id="app">{header(signed_in)}{hero}</div>'
            elif path == "/learn/search":
                body = f'<div id="app">{header(signed_in)}<main id="main" class="container"><h1>课程中心</h1></main></div>'
            else:
                def link(**changes):
                    values = {"type": "1" if mine else "-1", **({"keyword": keyword} if keyword else {}), **changes}
                    return "?" + urlencode(values)
                courses = [] if (args.empty and mine) else [
                    course for course in COURSES if keyword in course[0]
                ]
                cards = "".join(
                    f'<div class="el-col"><article class="course_back_card">'
                    f'<div class="course_name"><a class="title" href="/learn/videoreview/demo?id=1&amp;realSection={i}">{html.escape(title)}</a></div>'
                    f'<div class="item_content"><div class="course_back_info">'
                    f'<div class="info_row"><span class="info_col">{teacher}</span><span class="info_col">{time}</span></div>'
                    f'<div class="info_row"><span class="info_col">{place}</span></div></div>'
                    f'<span class="educational_icon">2026-2027 学年秋季学期</span></div>'
                    f'</article></div>'
                    for i, (title, teacher, time, place) in enumerate(courses, 1)
                )
                body = f"""
                <div id="app">{header(signed_in)}
                <main id="main" class="container"><div class="search_panel">
                <div class="search_row"><span class="label">类型</span>
                <button class="value {'' if mine else 'active'}" onclick="location.assign('{link(type='-1')}')">全部</button>
                <button class="value {'active' if mine else ''}" onclick="location.assign('{link(type='1')}')">我参与的</button></div>
                <div class="search_row"><span class="label">学期</span><button class="value active">2026-2027 秋季</button>
                <button class="value">2025-2026 春季</button></div></div>
                <div class="course_list"><div class="el-row">{cards}</div></div></main></div>"""
            body += '<nav class="mobile_navigation"><a href="/learn/">首页</a> 教学督导 更多</nav>'
            content = ('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
                       '<title>云大学堂</title><style>body{margin:0;font:15px/1.6 system-ui,sans-serif}'
                       '#head_container{display:flex;align-items:center;gap:16px;padding:8px 16px}'
                       '.menu_view{display:flex;gap:12px}.logo_img{width:30px;height:30px}.right_view{margin-left:auto;display:flex;gap:12px}'
                       '.course_back_card{border:1px solid #e4e7ed;margin:8px}.search_row{display:flex;gap:8px;padding:6px 16px}'
                       '</style>' + body).encode()
        elif path.endswith("klass-preview-controls.js"):
            self.send_response(200)
            self.send_header("Content-Type", "text/javascript")
            content = b"""
            document.querySelector(".left-tabs").addEventListener("click", event => {
              const tab = event.target.closest("[data-panel]");
              if (!tab) return;
              for (const item of document.querySelectorAll(".left-tabs .tab-item"))
                item.classList.toggle("active", item === tab);
              for (const panel of document.querySelectorAll("[data-view]"))
                panel.hidden = panel.dataset.view !== tab.dataset.panel;
            });
            for (const time of document.querySelectorAll(".point_in")) time.addEventListener("click", () => {
              const [m, s] = time.textContent.split(":").map(Number);
              const video = document.querySelector(".player_box_container video");
              if (video) video.currentTime = m * 60 + s;
            });"""
        else:
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            section = query.get("realSection", ["3"])[0]
            if section not in {"1", "2", "3"}: section = "3"
            menu = '<li class="el-submenu is-opened"><div class="el-submenu__title">第13周</div><ul class="el-menu">' + "".join(
                f"""<li class="el-menu-item{' is-active' if str(i) == section else ''}" data-url="?id=1&amp;realSection={i}" onclick="location.assign('?id=1&amp;realSection={i}')">周三 第{i}节 11月27日</li>"""
                for i in range(1, 4)
            ) + '</ul></li>'
            content = fixture.read_text(encoding="utf-8").replace("__TOPIC__", "模拟课").replace("__SECTION__", section).replace("__MENU__", menu).replace("__FEEDS__", "dual").encode()
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def log_message(self, format, *values):
        pass


ThreadingHTTPServer(("127.0.0.1", args.port), Handler).serve_forever()
