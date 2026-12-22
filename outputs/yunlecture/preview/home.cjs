const assert = require("node:assert/strict");
const { openReplay, school } = require("./harness.cjs");

const home = school + "/learn/";
const catalog = school + "/learn/videoreview";
const recordings = school + "/unifiedplatform/#/learn/onlineClassroom";
const courses = school + "/unifiedplatform/#/learn/mycourse";
const nav = '<a class="my_study" href="/unifiedplatform/#/learn/mycourse">我的学习</a>';
const discoverCards = '<div class="course_block"><div class="el-row"><div><article class="course_card"><a class="cover_box" href="/learn/course/1">封面</a><div class="course_content"><a class="item_title" href="/learn/course/1">公开推荐课</a></div></article></div></div></div>';

function casePage(url) {
  let body;
  if (url.pathname === "/learn/") {
    body = `<div id="app"><header class="tabs_view">${nav}
      ${url.searchParams.has("signedin") ? '<div class="user_info_dropdown">示例账号</div>' : '<a class="login_icon">登录</a>'}
      </header>${discoverCards}</div>`;
  } else if (url.pathname === "/learn/videoreview") {
    const type = url.searchParams.get("type") || "-1";
    body = `<div id="app"><header class="tabs_view"><div class="user_info_dropdown">示例账号</div>
      <div class="nav_view"><div class="parent_box"><div class="menu_view">
        <div class="menu_item"><a href="/learn/">首页</a></div>
        <div class="menu_item"><a href="/learn/videoreview">在线课堂</a></div>
        <div class="menu_item"><a href="/learn/search">课程中心</a></div>
      </div></div></div></header>
      <main id="main" class="container"><div class="search_panel"><div class="search_row">
        <button class="value ${type === "-1" ? "active" : ""}" onclick="pick(this, '-1')">全部</button>
        <button class="value ${type === "1" ? "active" : ""}" onclick="pick(this, '1')">我参与的</button>
      </div><select aria-label="所属学期"><option selected>本学期</option></select></div>
      <div class="course_list"><div class="el-row"><div class="el-col"><article class="course_back_card">
        <div class="course_name"><a class="title" href="/learn/videoreview/test?id=1">录播示例课</a></div>
        <div class="item_content"><div class="course_back_info">上课信息</div></div>
      </article></div></div></div></main></div>
      <script>
        function pick(button, type) {
          const url = new URL(location.href);
          url.searchParams.set("type", type);
          history.replaceState(null, "", url);
          for (const item of button.parentElement.children) item.classList.toggle("active", item === button);
        }
      </script>`;
  } else if (url.pathname === "/unifiedplatform/") {
    body = `<section class="learn_course_container"><div class="ant-tabs"><div class="stu_course_info_wrapper">
      <div class="cd_course_container"><article class="my_course_box">
        <div class="img-container"><a href="/learn/course/2"><img alt="" style="width:100%;height:100%"></a></div>
        <div class="detail_box"><a class="course_title" href="/learn/course/2">已参与的示例课</a></div>
      </article></div></div></div></section>
      <section class="onlineClassroom">
        <div><input type="search" aria-label="课程名"><select aria-label="所属学期">
          <option selected>本学期</option><option>上学期</option>
        </select></div>
        <div class="courseList"><article class="courseCard">
          <div class="header"><div class="title"><div class="name">已参与的录播</div></div></div>
          <div class="item_content"><a href="/learn/videoreview/sample?id=1">打开原站回放</a></div>
        </article></div>
      </section>`;
  }
  if (body) return { contentType: "text/html; charset=utf-8",
    body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' + body };
}

async function run() {
  const session = await openReplay({ extraFixture: casePage, viewport: { width: 390, height: 820 } });
  try {
    const { page, context } = session;
    await page.goto(home);
    await page.locator('html[data-klass-home="discover"]').waitFor();
    await page.getByRole("link", { name: "公开推荐课" }).waitFor();
    assert.equal(page.url(), home);
    assert.equal(await page.locator(".el-row").evaluate(el => getComputedStyle(el).display), "grid");

    await page.evaluate(() => {
      document.querySelector(".my_study").href = "/unifiedplatform/";
      const signedIn = document.createElement("div");
      signedIn.className = "user_info_dropdown";
      document.querySelector(".tabs_view").append(signedIn);
    });
    await page.waitForURL(catalog + "?type=1");
    await page.getByRole("heading", { name: "课堂直录播" }).waitFor();
    assert.equal(await page.locator(".value.active").textContent(), "我参与的");
    const navigation = page.getByRole("navigation", { name: "云大学堂导航" });
    await navigation.getByRole("link", { name: "课堂直录播" }).waitFor();
    await navigation.getByText("站点", { exact: true }).click();
    assert.deepEqual(await navigation.getByRole("link").allTextContents(), ["课堂直录播", "课程中心", "我的课程", "首页"]);
    assert.equal(await navigation.getByRole("link", { name: "首页", exact: true }).getAttribute("href"), "/learn/?klass=discover");
    await navigation.getByText("站点", { exact: true }).click();
    const tools = navigation.getByRole("button", { name: "klass 工具栏" });
    const dock = page.getByRole("navigation", { name: "播放工具栏" });
    assert.equal(await dock.isVisible(), false);
    await tools.click();
    await dock.waitFor({ state: "visible" });
    await tools.click();
    await dock.waitFor({ state: "hidden" });
    const filters = page.getByRole("button", { name: "筛选", exact: true });
    const quickTypes = page.getByRole("group", { name: "课程类型" });
    assert.equal(await quickTypes.getByRole("button", { name: "我参与的" }).getAttribute("aria-pressed"), "true");
    assert.equal(await filters.getAttribute("aria-expanded"), "false");
    assert.equal(await page.locator(".search_panel").isVisible(), false);
    await filters.press("Enter");
    await page.getByRole("combobox", { name: "所属学期" }).waitFor();
    assert.equal(await filters.getAttribute("aria-expanded"), "true");
    assert.equal(await page.getByRole("combobox", { name: "所属学期" }).inputValue(), "本学期");
    assert.equal(await page.locator(".course_back_card").evaluate(el => getComputedStyle(el).display), "grid");
    await quickTypes.getByRole("button", { name: "全部" }).click();
    await page.waitForURL(catalog + "?type=-1");
    assert.equal(await page.locator(".value.active").textContent(), "全部");
    await page.reload();
    await page.getByRole("heading", { name: "课堂直录播" }).waitFor();
    assert.equal(await page.locator(".value.active").textContent(), "全部");
    assert.equal(await filters.getAttribute("aria-expanded"), "false");
    await page.goto(catalog);
    await page.waitForURL(catalog + "?type=1");
    assert.equal(await page.locator(".value.active").textContent(), "我参与的");

    await page.goto(recordings);
    await page.getByRole("heading", { name: "课堂直录播" }).waitFor();
    assert.equal(await page.getByRole("combobox", { name: "所属学期" }).inputValue(), "本学期");
    assert.equal(await page.getByRole("link", { name: "打开原站回放" }).getAttribute("href"), "/learn/videoreview/sample?id=1");
    assert.equal(await page.locator(".courseCard").evaluate(element => getComputedStyle(element).display), "grid");
    assert.equal(await page.locator(".courseCard").evaluate(element => parseFloat(getComputedStyle(element, "::before").height) > 60), true);
    await page.getByRole("combobox", { name: "所属学期" }).selectOption("上学期");
    assert.equal(await page.getByRole("combobox", { name: "所属学期" }).inputValue(), "上学期");
    await page.getByRole("link", { name: "我的课程" }).click();
    await page.waitForURL(courses);
    await page.getByRole("heading", { name: "我的课程" }).waitFor();
    assert.equal(await page.getByRole("link", { name: "已参与的示例课" }).getAttribute("href"), "/learn/course/2");
    assert.equal(await page.locator(".stu_course_info_wrapper").evaluate(el => getComputedStyle(el).display), "grid");
    assert.equal(await page.locator(".my_course_box").evaluate(el => el.getBoundingClientRect().right <= innerWidth), true);
    const layout = await page.locator(".my_course_box").evaluate(card => {
      const cover = card.querySelector(".img-container");
      const details = card.querySelector(".detail_box");
      const bounds = cover.getBoundingClientRect();
      return { ratio: getComputedStyle(cover).aspectRatio,
        horizontal: bounds.right < details.getBoundingClientRect().left,
        visible: bounds.height >= bounds.width * 0.55 && bounds.bottom <= card.getBoundingClientRect().bottom };
    });
    assert.deepEqual(layout, { ratio: "16 / 9", horizontal: true, visible: true });

    await page.emulateMedia({ colorScheme: "dark" });
    await page.locator("html[data-klass-home-dark]").waitFor({ state: "attached" });
    const discoverPath = await page.getByRole("link", { name: "发现课程" }).getAttribute("href");
    await page.goto(school + discoverPath + "&signedin=1");
    await page.locator('html[data-klass-home="discover"]').waitFor({ state: "attached" });
    assert.equal(new URL(page.url()).searchParams.get("klass"), "discover");

    await page.goto(courses);
    await page.getByRole("heading", { name: "我的课程" }).waitFor();
    await page.evaluate(() => { location.hash = "/learn/mynotes"; });
    await page.locator("html[data-klass-home]").waitFor({ state: "detached" });
    assert.equal(await page.getByRole("heading", { name: "我的课程" }).count(), 0);

    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    await worker.evaluate(() => chrome.storage.local.set({ "viewing.enabled": false }));
    await page.goto(home + "?signedin=1");
    await page.getByRole("link", { name: "公开推荐课" }).waitFor();
    assert.equal(await page.locator(".el-row").evaluate(el => getComputedStyle(el).display), "block");
    assert.equal(page.url(), home + "?signedin=1");
    console.log("通过：首页登录前后、发现页、手机宽度、深色、单页路由及关闭外观");
  } finally {
    await session.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
