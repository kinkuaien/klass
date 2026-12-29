import AVFoundation
import Foundation
import ReplayKit
import Security
import SwiftUI
import WebKit

@MainActor final class Browser: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate,
                               WKScriptMessageHandlerWithReply {
    nonisolated static let home = URL(string: "https://course.ynu.edu.cn/learn/")!
    private static let themeKey = "viewing.theme"
    private static let preferencePrefix = "klass.preference."
    private let world = WKContentWorld.world(name: "klass")
    private let webRoot = Bundle.main.resourceURL!.appending(path: "Web")
    private let websiteData = WKWebsiteDataStore.default()
    let transfers: Transfers
    private(set) lazy var classroomWeb = makeWebView()
    private(set) lazy var courseCenterWeb = makeWebView()
    private(set) lazy var replayWeb = makeWebView()
    var web: WKWebView { inCourseCenter ? courseCenterWeb : showingReplay ? replayWeb : classroomWeb }
    @Published private(set) var showingReplay = false
    @Published private(set) var pendingReplayTitle: String?
    var canReturnToCatalog: Bool {
        showingReplay && !inCourseCenter
            && (replayWeb.backForwardList.currentItem === replayEntry || !replayWeb.canGoBack)
    }
    @Published var tool: WKWebView?
    @Published private(set) var toolName: String?
    @Published var canGoBack = false
    @Published var replay = false
    @Published var fullscreen = false
    @Published var recording = false
    @Published var error: String?
    @Published var loading = false
    @Published var loadFailure: String?
    @Published var page = PageState()
    @Published private(set) var inCourseCenter = false
    @Published private(set) var atRoot = true
    @Published private(set) var webPanelOpen = false
    @Published private(set) var appearanceTheme = UserDefaults.standard.string(forKey: Browser.preferencePrefix + Browser.themeKey) ?? "auto"
    @Published var notice: Notice?
    @Published var recordingStarted: Date?
    @Published var recordingSaving = false
    private var observations: [NSKeyValueObservation] = []
    private var noticeTask: Task<Void, Never>?
    private var scans: [String: WKWebView] = [:]
    private var exports: [String: (URL, String)] = [:]
    private var temporaryVideos: [String: URL] = [:]
    private var frameReaders: [String: AVAssetImageGenerator] = [:]
    private var slideLoaders: [String: URLSession] = [:]
    private var modelSessions: [String: URLSession] = [:]
    private var storage: [String: Any] = [:]
    private let entry: URL
    private var pendingAccountAction: Bool?
    private var pages: [ObjectIdentifier: PageState] = [:]
    private var panelStates: [ObjectIdentifier: Bool] = [:]
    private var accountRefresh: Set<ObjectIdentifier> = []
    private var signedIn: Bool?
    private var courseCenterOpened = false
    private var courseCenterWarmup: Task<Void, Never>?
    private var preparedReplay: URL?
    private var backgroundReplay: WKNavigation?
    private var replayMediaSuspended = false
    private var replayWarmup: Task<Void, Never>?
    private var replayReady = false
    private var replayEntry: WKBackForwardListItem?
    private var replayEntryNavigation: WKNavigation?
    private lazy var schoolScripts = makeSchoolScripts()
    private let bundledWallpapers = ["cloudscape", "mountains", "stars"]
    private var wallpaperURLs: [String: String] = [:]

    private var classroomURL: URL {
        guard entry.path == "/learn/" || entry.path == "/learn" else { return entry }
        return URL(string: "/learn/videoreview?type=1", relativeTo: entry)!.absoluteURL
    }

    private var courseCenterURL: URL {
        URL(string: "/learn/search", relativeTo: entry)!.absoluteURL
    }

    init(transfers: Transfers, entry: URL = Browser.home) {
        self.transfers = transfers
        self.entry = entry
        super.init()
        storage["klassReplayQueue"] = UserDefaults.standard.array(forKey: "klass.mobile.queue")
        for view in [classroomWeb, courseCenterWeb, replayWeb] {
            observations.append(view.observe(\.isLoading, options: [.new]) { [weak self, weak view] _, _ in
                Task { @MainActor [weak self, weak view] in
                    if let self, let view, view === self.web, self.loading != view.isLoading { self.loading = view.isLoading }
                }
            })
        }
        classroomWeb.load(URLRequest(url: classroomURL))
    }

    /// 当前页面所在站点。非课程站点（例如统一身份认证）显示登录提示。
    var onSchoolSite: Bool {
        guard let host = web.url?.host else { return true }
        guard host == Self.home.host || host == entry.host else { return false }
        return web.url?.path.hasPrefix("/unifiedlogin") != true
    }

    /// 顶栏标题：工具页优先，其次是网页层上报的标题。
    var title: String {
        if tool != nil { return toolName.flatMap { Self.toolTitles[$0] } ?? "klass 工具" }
        if web === replayWeb, let pendingReplayTitle { return pendingReplayTitle }
        if !onSchoolSite { return "登录云大学堂" }
        return page.title.isEmpty ? (inCourseCenter ? "课程中心" : "在线课堂") : page.title
    }

    static let toolTitles = ["study-panel.html": "教辅与习题", "slides-panel.html": "从录像提取课件"]

    func reload() {
        loadFailure = nil
        if web === replayWeb, let preparedReplay, pendingReplayTitle != nil {
            openReplay(URLRequest(url: preparedReplay), title: pendingReplayTitle ?? "课堂回放", force: true)
        } else if web.url == nil {
            web.load(URLRequest(url: inCourseCenter ? courseCenterURL : classroomURL))
        } else { web.reload() }
    }

    func announce(_ text: String, downloads: Bool = false) {
        notice = Notice(text: text, opensDownloads: downloads)
        noticeTask?.cancel()
        noticeTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled else { return }
            self?.notice = nil
        }
    }

    private func read(_ root: URL, _ path: String) -> String {
        (try? String(contentsOf: root.appending(path: path), encoding: .utf8)) ?? ""
    }

    private func makeWebView(localTool: Bool = false, setup: String = "") -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = websiteData
        config.allowsInlineMediaPlayback = true
        config.allowsPictureInPictureMediaPlayback = true
        config.preferences.isElementFullscreenEnabled = true
        let content = config.userContentController
        let scriptWorld = localTool ? WKContentWorld.page : world
        content.addScriptMessageHandler(self, contentWorld: scriptWorld, name: "klass")
        if localTool {
            let bridge = read(Bundle.main.resourceURL!, "bridge.js")
            let source = "if (location.protocol === 'file:') { var klassAssets = {};" + bridge + "\nglobalThis.klassNative = klassNative; globalThis.klassModelFetch = klassModelFetch; globalThis.klassExport = klassExport;\n" + setup + "}"
            content.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentStart,
                                               forMainFrameOnly: true, in: scriptWorld))
        } else {
            schoolScripts.forEach(content.addUserScript)
        }
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = self
        view.uiDelegate = self
        view.allowsBackForwardNavigationGestures = false
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.isOpaque = false
        view.backgroundColor = .systemBackground
        view.underPageBackgroundColor = .systemBackground
        return view
    }

    private func makeSchoolScripts() -> [WKUserScript] {
        let resources = Bundle.main.resourceURL!
        let bridge = read(resources, "bridge.js")
        let routes = (try? JSONSerialization.jsonObject(with: Data(read(webRoot, "injection.json").utf8))) as? [[String: Any]] ?? []
        let worker = read(webRoot, "mobile-worker.js")
        let mobile = read(resources, "mobile.js")
        let assetFolder = webRoot.appending(path: "appearance/assets")
        let assetItems = (try? FileManager.default.contentsOfDirectory(at: assetFolder, includingPropertiesForKeys: nil)) ?? []
        var assets = ["appearance/interface.css": dataURL(webRoot.appending(path: "appearance/interface.css"), type: "text/css")]
        for item in assetItems {
            if item.pathExtension == "webp", bundledWallpapers.contains(item.deletingPathExtension().lastPathComponent) { continue }
            let types = ["svg": "image/svg+xml", "woff2": "font/woff2", "webp": "image/webp"]
            if let type = types[item.pathExtension] { assets["appearance/assets/" + item.lastPathComponent] = dataURL(item, type: type) }
        }
        let css = read(resources, "mobile.css")
        var injection = ""
        for route in routes {
            guard let match = (route["matches"] as? [String])?.first,
                  let prefix = URL(string: String(match.dropLast()))?.path(percentEncoded: false) else { continue }
            let styles = ((route["css"] as? [String]) ?? []).map { read(webRoot, $0) }.joined(separator: "\n")
            let scripts = ((route["js"] as? [String]) ?? []).map { read(webRoot, $0) }.joined(separator: "\n;\n")
            injection += """
            if (location.pathname.startsWith(\(json(prefix.hasSuffix("/") ? prefix : prefix + "/")))) {
                const style = new CSSStyleSheet();
                style.replaceSync(\(json(styles + "\n" + css)));
                document.adoptedStyleSheets = [...document.adoptedStyleSheets, style];
                if (!document.querySelector('meta[name="viewport"]')) {
                    const viewport = document.createElement("meta");
                    viewport.name = "viewport";
                    viewport.content = "width=device-width, initial-scale=1, viewport-fit=cover";
                    document.head.append(viewport);
                }
                \(scripts)
            }
            """
        }
        let fixtureOrigin = entry.host == "127.0.0.1" ? " || location.origin === " + json("http://127.0.0.1:\(entry.port ?? 80)") : ""
        let hideSiteNavigation = """
        if (location.origin === "https://course.ynu.edu.cn"\(fixtureOrigin)) {
          const selector = ".mobile_navigation, #mobile_navigation";
          const hide = bar => {
            if (bar.style.getPropertyValue("display") !== "none" || bar.style.getPropertyPriority("display") !== "important") {
              bar.style.setProperty("display", "none", "important");
            }
          };
          const styles = new CSSStyleSheet();
          styles.replaceSync(selector + " { display: none !important; }");
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, styles];
          new MutationObserver(records => {
            for (const record of records) {
              if (record.type === "attributes" && record.target.matches(selector)) hide(record.target);
              for (const node of record.addedNodes) {
                if (node.nodeType !== Node.ELEMENT_NODE) continue;
                if (node.matches(selector)) hide(node);
                node.querySelectorAll(selector).forEach(hide);
              }
            }
          }).observe(document, {
            subtree: true, childList: true, attributes: true, attributeFilter: ["class", "id", "style"]
          });
          document.querySelectorAll(selector).forEach(hide);
        }
        """
        // Stringified styles live only in the klass world and apply to the shared DOM.
        let source = """
        if (location.origin === "https://course.ynu.edu.cn"\(fixtureOrigin)) {
          var klassAssets = \(json(assets));
          \(bridge)
          const klassFetch = globalThis.fetch;
          globalThis.fetch = (input, options) => input === klassAssets["appearance/interface.css"]
              ? Promise.resolve(new Response(atob(input.split(",")[1])))
              : klassFetch(input, options);
          \(worker)
          \(mobile)
          globalThis.klassNative = klassNative;
          globalThis.klassExport = klassExport;
          globalThis.klassReceive = klassReceive;
          globalThis.klassEnterFull = klassEnterFull;
          globalThis.klassMobileBack = klassMobileBack;
          \(injection)
        }
        """
        return [
            WKUserScript(source: hideSiteNavigation, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: world),
            WKUserScript(source: source, injectionTime: .atDocumentEnd, forMainFrameOnly: true, in: world),
        ]
    }

    func back() {
        if tool != nil { closeTool(); return }
        let current = web
        current.evaluateJavaScript("typeof klassMobileBack === 'function' && klassMobileBack()", in: nil, in: world) { [weak self] result in
            guard let self, current === self.web, (try? result.get() as? Bool) != true else { return }
            if self.canReturnToCatalog { self.returnToCatalog() }
            else if !self.atRoot && current.canGoBack { current.goBack() }
        }
    }

    func goHome() {
        if showingReplay {
            pendingAccountAction = nil
            closeTool()
            returnToCatalog()
            return
        }
        selectWeb(courseCenter: false)
        let currentPath = classroomWeb.url?.path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let rootPath = classroomURL.path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        if loadFailure != nil || (currentPath != nil && currentPath != rootPath) {
            loadFailure = nil
            if let root = classroomWeb.backForwardList.backList.last(where: { $0.url.path == classroomURL.path }) {
                classroomWeb.go(to: root)
            } else {
                classroomWeb.load(URLRequest(url: classroomURL))
            }
        }
    }

    func openCourseCenter() {
        courseCenterWarmup?.cancel()
        selectWeb(courseCenter: true)
        if !courseCenterOpened || loadFailure != nil || (courseCenterWeb.url == nil && !courseCenterWeb.isLoading) {
            courseCenterOpened = true
            loadFailure = nil
            courseCenterWeb.load(URLRequest(url: courseCenterURL))
        }
    }

    private func isReplayAddress(_ url: URL) -> Bool {
        url.scheme == entry.scheme && url.host == entry.host && url.port == entry.port
            && url.path.hasPrefix("/learn/videoreview/")
    }

    private func suspendReplayMedia(_ suspended: Bool) {
        guard suspended != replayMediaSuspended else { return }
        replayMediaSuspended = suspended
        replayWeb.setAllMediaPlaybackSuspended(suspended, completionHandler: nil)
    }

    private func warmReplay(_ address: URL) {
        guard signedIn == true, preparedReplay == nil, replayWarmup == nil, !showingReplay else { return }
        replayWarmup = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(350))
            guard let self, !Task.isCancelled else { return }
            self.replayWarmup = nil
            guard self.web === self.classroomWeb, self.page.kind == "catalog",
                  self.signedIn == true, self.preparedReplay == nil else { return }
            self.suspendReplayMedia(true)
            self.preparedReplay = address
            self.backgroundReplay = self.replayWeb.load(URLRequest(url: address))
            self.replayEntryNavigation = self.backgroundReplay
        }
    }

    private func openReplay(_ request: URLRequest, title: String = "课堂回放", force: Bool = false) {
        guard let address = request.url else { return }
        replayWarmup?.cancel()
        replayWarmup = nil
        let reuse = !force && preparedReplay == address
            && (replayWeb.url == address || replayWeb.isLoading || backgroundReplay != nil)
        if !reuse {
            replayReady = false
            replayEntry = nil
            pages.removeValue(forKey: ObjectIdentifier(replayWeb))
            preparedReplay = address
        }
        backgroundReplay = nil
        pendingReplayTitle = replayReady || (reuse && !replayWeb.isLoading) ? nil : title
        showingReplay = true
        restoreSelectedPage()
        if !reuse { replayEntryNavigation = replayWeb.load(request) }
        suspendReplayMedia(false)
    }

    func returnToCatalog() {
        guard showingReplay else { return }
        inCourseCenter = false
        pendingReplayTitle = nil
        showingReplay = false
        fullscreen = false
        suspendReplayMedia(true)
        restoreSelectedPage()
    }

    private func warmCourseCenter() {
        guard !courseCenterOpened, courseCenterWarmup == nil else { return }
        courseCenterWarmup = Task { [weak self] in
            // Let the classroom paint before starting the other tab's network requests.
            try? await Task.sleep(for: .milliseconds(250))
            guard let self, !Task.isCancelled else { return }
            self.courseCenterWarmup = nil
            guard !self.courseCenterOpened, !self.inCourseCenter, self.page.kind == "catalog" else { return }
            self.courseCenterOpened = true
            self.courseCenterWeb.load(URLRequest(url: self.courseCenterURL))
        }
    }

    private func selectWeb(courseCenter: Bool) {
        pendingAccountAction = nil
        closeTool()
        guard inCourseCenter != courseCenter else { return }
        inCourseCenter = courseCenter
        if showingReplay { suspendReplayMedia(courseCenter) }
        restoreSelectedPage()
    }

    private func restoreSelectedPage() {
        loadFailure = nil
        var restoredPage = pages[ObjectIdentifier(web)] ?? PageState()
        restoredPage.signedIn = signedIn ?? restoredPage.signedIn
        page = restoredPage
        webPanelOpen = panelStates[ObjectIdentifier(web)] ?? false
        loading = web.isLoading
        metrics()
        if accountRefresh.remove(ObjectIdentifier(web)) != nil { web.reload() }
    }

    func manageAccount(signIn: Bool) {
        closeTool()
        if onSchoolSite, !loading {
            Task {
                if !(await performAccountAction(signIn: signIn)) { openAccountPage(signIn: signIn) }
            }
        } else {
            openAccountPage(signIn: signIn)
        }
    }

    private func openAccountPage(signIn: Bool) {
        pendingAccountAction = signIn
        openSchoolSite()
    }

    private func performAccountAction(signIn: Bool) async -> Bool {
        let selector = signIn ? "a.login_icon[href], a.login_btn[href]"
            : ".user_info_dropdown a, .right_view_dropdown a"
        let result = try? await web.callAsyncJavaScript("""
            const action = [...document.querySelectorAll(selector)].find(link =>
              signIn || link.textContent.trim() === "退出登录" || link.textContent.trim() === "Log out");
            if (!action) return false;
            action.click();
            return true;
            """, arguments: ["selector": selector, "signIn": signIn], in: nil, contentWorld: world)
        return result as? Bool == true
    }

    func setAppearance(_ theme: String) {
        let old = appearanceTheme
        guard old != theme else { return }
        UserDefaults.standard.set(theme, forKey: Self.preferencePrefix + Self.themeKey)
        appearanceTheme = theme
        Task {
            for view in [classroomWeb, courseCenterWeb, replayWeb] where view.url != nil {
                _ = try? await view.callAsyncJavaScript("""
                    globalThis.klassPreferenceChanged?.({ "viewing.theme": { oldValue: old, newValue: theme } });
                    """, arguments: ["old": old, "theme": theme], in: nil, contentWorld: world)
            }
        }
    }

    func openAppearance() {
        Task {
            _ = try? await web.callAsyncJavaScript("""
                return await globalThis.klassReceive?.({ target: "viewing", type: "open" });
                """, arguments: [:], in: nil, contentWorld: world)
        }
    }

    var canOpenAppearance: Bool {
        onSchoolSite && !loading && web.url?.path.hasPrefix("/learn") == true
    }

    /// 打开学校原站页面（不经 klass 的自动跳转），用于「原站入口」。
    func openSchoolSite() {
        closeTool()
        loadFailure = nil
        var address = URLComponents(url: URL(string: "/learn/", relativeTo: entry)!.absoluteURL, resolvingAgainstBaseURL: false)!
        address.queryItems = [URLQueryItem(name: "klass", value: "discover")]
        if let url = address.url { web.load(URLRequest(url: url)) }
    }

    func enterFull() {
        web.evaluateJavaScript("klassEnterFull()", in: nil, in: world) { [weak self] result in
            if case .failure(let error) = result { self?.error = error.localizedDescription }
        }
    }

    #if DEBUG && targetEnvironment(simulator)
    private func smoke() async {
        var report: [String: Any] = [:]
        do {
            try await Task.sleep(for: .seconds(3))
            let result = try await web.callAsyncJavaScript("""
                const dock = document.querySelector("klass-dock")?.shadowRoot;
                const button = dock?.querySelector('button[data-id="lessons"]');
                button?.click();
                const panel = document.querySelector("#ynlv-interface")?.shadowRoot?.querySelector("dialog[open]");
                const batch = !!panel?.querySelector('[aria-label="批量下载多节课"]');
                const subtitle = !!panel?.textContent.includes("下载本节字幕 SRT");
                const settings = await chrome.storage.local.get("viewing.theme");
                await klassExport({href: URL.createObjectURL(new Blob(["课堂转录"], {type:"text/plain"})), download:"模拟课堂_转录.txt"});
                klassMobileBack();
                const videos = [...document.querySelectorAll("video")];
                for (let retry = 0; retry < 60 && !videos.some(video => video.videoWidth); retry++) {
                    await new Promise(resolve => setTimeout(resolve, 500));
                }
                if (videos.some(video => video.videoWidth)) klassEnterFull();
                await new Promise(resolve => setTimeout(resolve, 650));
                const full = document.querySelector(".klass-full video");
                const fullscreenWidth = full?.getBoundingClientRect().width || 0;
                const fullscreenHeight = full?.getBoundingClientRect().height || 0;
                const fitted = full ? getComputedStyle(full).objectFit : "";
                const backed = full ? klassMobileBack() && !document.querySelector(".klass-full") : false;
                await klassNative("study", { title: "模拟课", transcript: "[00:01] 二分查找", id: "preview" });
                return { dock: !!dock, panel: !!panel, batch, subtitle, width: innerWidth, height: innerHeight,
                  fullscreenWidth, fullscreenHeight, fitted, backed, videos: videos.filter(video => video.videoWidth).length };
                """, arguments: [:], in: nil, contentWorld: world)
            report["web"] = result
            for _ in 0..<40 {
                try await Task.sleep(for: .milliseconds(500))
                let transcript = try? await tool?.evaluateJavaScript("document.querySelector('#transcript')?.value")
                if let transcript = transcript as? String, !transcript.isEmpty {
                    report["study"] = transcript
                    break
                }
            }
            report["toolPage"] = tool?.url?.lastPathComponent
            report["saved"] = transfers.items.first?.saved.flatMap { try? String(contentsOf: $0, encoding: .utf8) }
        } catch {
            report["error"] = (error as NSError).userInfo["WKJavaScriptExceptionMessage"] ?? error.localizedDescription
        }
        try? JSONSerialization.data(withJSONObject: report).write(to: URL.documentsDirectory.appending(path: "smoke.json"))
    }
    #endif

    private func metrics() {
        canGoBack = web.canGoBack || (showingReplay && !inCourseCenter)
        let path = (web.url?.path ?? "").trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        atRoot = !(showingReplay && !inCourseCenter)
            && onSchoolSite && (path.isEmpty || path == "learn/videoreview" || path == "learn/search" || path == "learn")
        replay = web === replayWeb ? pendingReplayTitle == nil && path.hasPrefix("learn/videoreview/")
            : path.hasPrefix("learn/videoreview/")
        if !replay { fullscreen = false }
        if !onSchoolSite { page = PageState() }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if webView === replayWeb {
            if let navigation, navigation === backgroundReplay { backgroundReplay = nil }
            if pendingReplayTitle != nil {
                // The site's player may be mounted after the document finishes, or the site may show its own error page.
                Task { [weak self, weak navigation] in
                    try? await Task.sleep(for: .milliseconds(900))
                    guard let self, let navigation, navigation === self.replayEntryNavigation,
                          self.pendingReplayTitle != nil else { return }
                    self.pendingReplayTitle = nil
                    if self.web === self.replayWeb { self.metrics() }
                }
            }
        }
        if webView === web {
            metrics()
            if let signIn = pendingAccountAction, onSchoolSite {
                pendingAccountAction = nil
                Task {
                    if !(await performAccountAction(signIn: signIn)) {
                        if page.signedIn == signIn { return }
                        error = signIn ? "找不到学校登录入口，请重新载入后再试。" : "找不到学校退出入口，请重新载入后再试。"
                    }
                }
            }
            #if DEBUG && targetEnvironment(simulator)
            if entry.host == "127.0.0.1", ProcessInfo.processInfo.environment["KLASS_SMOKE"] == "1" {
                Task { await smoke() }
            }
            #endif
        }
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        panelStates.removeValue(forKey: ObjectIdentifier(webView))
        if webView === replayWeb {
            if let navigation, navigation === replayEntryNavigation { replayEntry = replayWeb.backForwardList.currentItem }
            if let url = webView.url, !isReplayAddress(url) { pendingReplayTitle = nil }
        }
        if webView === web {
            fullscreen = false
            loadFailure = nil
            webPanelOpen = false
            metrics()
        }
    }

    // 主页面打不开时显示整页失败状态（可重试），不再只弹一次提示框。
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if webView === replayWeb, let navigation, navigation === backgroundReplay {
            preparedReplay = nil
            backgroundReplay = nil
        }
        pageFailed(webView, error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if webView === replayWeb, let navigation, navigation === backgroundReplay {
            preparedReplay = nil
            backgroundReplay = nil
        }
        pageFailed(webView, error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if webView === replayWeb {
            replayReady = false
            backgroundReplay = nil
            if webView !== web { preparedReplay = nil }
        }
        if webView === web, tool == nil { reload() }
    }

    private func pageFailed(_ webView: WKWebView, _ error: Error) {
        let failure = error as NSError
        guard webView === web, failure.code != NSURLErrorCancelled else { return }
        // 只有网络层错误才换成整页失败状态；WebKit 自身的中断（例如附件转为下载）仍按原来的提示框处理。
        if failure.domain == NSURLErrorDomain { loadFailure = failureText(error) }
        else { self.error = error.localizedDescription }
    }

    private func failureText(_ error: Error) -> String {
        switch (error as NSError).code {
        case NSURLErrorNotConnectedToInternet, NSURLErrorNetworkConnectionLost:
            return "网络未连接。连上网络后点「重试」。"
        case NSURLErrorTimedOut:
            return "云大学堂响应超时，可以稍后重试。"
        case NSURLErrorCannotFindHost, NSURLErrorCannotConnectToHost:
            return "暂时连不上云大学堂，请确认校园网或 VPN 状态后重试。"
        default:
            return error.localizedDescription
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.targetFrame?.isMainFrame == true,
           let url = action.request.url, webView === replayWeb, !showingReplay,
           backgroundReplay != nil, !isReplayAddress(url) {
            decisionHandler(.cancel)
            return
        }
        if action.targetFrame?.isMainFrame == true, routeCatalogReplay(webView, request: action.request) {
            decisionHandler(.cancel)
            return
        }
        if webView === classroomWeb, action.targetFrame?.isMainFrame == true,
           action.request.httpMethod == "GET", let url = action.request.url,
           url.scheme == entry.scheme, url.host == entry.host, url.port == entry.port,
           (url.path == "/learn/" || url.path == "/learn"), url.query == nil {
            decisionHandler(.cancel)
            classroomWeb.load(URLRequest(url: classroomURL))
        } else {
            decisionHandler(.allow)
        }
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if navigationAction.targetFrame == nil,
           !routeCatalogReplay(webView, request: navigationAction.request),
           webView === classroomWeb || webView === courseCenterWeb || webView === replayWeb {
            webView.load(navigationAction.request)
        }
        return nil
    }

    private func routeCatalogReplay(_ source: WKWebView, request: URLRequest) -> Bool {
        guard source === classroomWeb, source === web,
              source.url?.path.trimmingCharacters(in: CharacterSet(charactersIn: "/")) == "learn/videoreview",
              request.httpMethod == "GET", let url = request.url, isReplayAddress(url) else { return false }
        openReplay(request)
        return true
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        if webView === replayWeb, webView !== web { completionHandler(); return }
        let alert = UIAlertController(title: "klass", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "好", style: .default) { _ in completionHandler() })
        if let presenter = presenter() { presenter.present(alert, animated: true) }
        else { completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        if webView === replayWeb, webView !== web { completionHandler(false); return }
        let alert = UIAlertController(title: "klass", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "继续", style: .default) { _ in completionHandler(true) })
        if let presenter = presenter() { presenter.present(alert, animated: true) }
        else { completionHandler(false) }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        let owner = message.webView
        let page = message.frameInfo.request.url
        let school = page?.scheme == "https" && page?.host == Self.home.host
        let preview = entry.host == "127.0.0.1" && page?.host == entry.host && page?.port == entry.port
        let local = owner === tool && page?.isFileURL == true && page?.deletingLastPathComponent().lastPathComponent == "Web"
        guard message.frameInfo.isMainFrame, school || preview || local,
              let data = message.body as? [String: Any], let action = data["action"] as? String else {
            replyHandler(nil, "当前页面无法使用 klass 工具。")
            return
        }
        Task {
            do { replyHandler(try await handle(action, data: data, owner: owner, local: local), nil) }
            catch { replyHandler(nil, error.localizedDescription) }
        }
    }

    private func handle(_ action: String, data: [String: Any], owner: WKWebView?, local: Bool) async throws -> Any {
        switch action {
        case "storageGet", "storageSet", "storageRemove":
            return try storageAction(action, data: data, local: local)
        case "wallpaperAsset":
            guard let name = data["name"] as? String, bundledWallpapers.contains(name) else { return NSNull() }
            if let cached = wallpaperURLs[name] { return cached }
            let asset = dataURL(webRoot.appending(path: "appearance/assets/\(name).webp"), type: "image/webp")
            wallpaperURLs[name] = asset
            return asset
        case "recordingState": return recording
        case "fullChanged":
            if owner === web { fullscreen = data["active"] as? Bool ?? false }
        case "prepareReplay":
            if owner === classroomWeb, let raw = data["url"] as? String,
               let url = URL(string: raw), isReplayAddress(url) { warmReplay(url) }
        case "pageState":
            if let owner, owner === classroomWeb || owner === courseCenterWeb || owner === replayWeb {
                if owner === web, let account = data["signedIn"] as? Bool, account != signedIn {
                    if signedIn != nil {
                        for view in [classroomWeb, courseCenterWeb] where view !== owner {
                            accountRefresh.insert(ObjectIdentifier(view))
                        }
                        if owner !== replayWeb {
                            replayWeb.stopLoading()
                            preparedReplay = nil
                            backgroundReplay = nil
                            replayReady = false
                        }
                    }
                    signedIn = account
                }
                let state = PageState(kind: data["kind"] as? String ?? "", title: data["title"] as? String ?? "",
                                      subtitle: data["subtitle"] as? String ?? "",
                                      signedIn: data["signedIn"] as? Bool ?? signedIn, empty: data["empty"] as? Bool ?? false)
                pages[ObjectIdentifier(owner)] = state
                if owner === replayWeb, state.kind == "replay", data["ready"] as? Bool == true,
                   owner.url?.absoluteString == data["url"] as? String {
                    replayReady = true
                    if showingReplay {
                        pendingReplayTitle = nil
                        if owner === web { metrics() }
                    }
                }
                if owner === web {
                    if page != state { page = state }
                    if owner === classroomWeb, state.kind == "catalog" { warmCourseCenter() }
                }
            }
        case "panelState":
            if let owner, owner === classroomWeb || owner === courseCenterWeb || owner === replayWeb {
                let open = data["open"] as? Bool ?? false
                panelStates[ObjectIdentifier(owner)] = open
                if owner === web { webPanelOpen = open }
            }
        case "scanOpen":
            guard let address = try? httpsURL(data["url"]), address.host == Self.home.host,
                  address.path.hasPrefix("/learn/videoreview/") else { throw KlassError("只能读取云大学堂的回放。") }
            let id = UUID().uuidString
            let scan = makeWebView()
            scan.frame = CGRect(x: -1500, y: 0, width: 1200, height: 800)
            scan.accessibilityElementsHidden = true
            scans[id] = scan
            web.addSubview(scan)
            scan.load(URLRequest(url: address))
            return id
        case "scanRead":
            if let id = data["id"] as? String, let scan = scans[id] {
                return try await scan.callAsyncJavaScript("return await globalThis.klassReceive(message)",
                    arguments: ["message": data["message"] ?? [:]], in: nil, contentWorld: world) ?? NSNull()
            }
        case "scanClose":
            if let id = data["id"] as? String, let scan = scans.removeValue(forKey: id) {
                scan.stopLoading()
                scan.removeFromSuperview()
                scan.configuration.userContentController.removeScriptMessageHandler(forName: "klass", contentWorld: world)
            }
        case "tool":
            guard let value = data["url"] as? String, let url = URL(string: value), let ticket = url.fragment else {
                throw KlassError("无法打开此工具。")
            }
            if url.lastPathComponent == "slides-panel.html" {
                openTool("slides-panel.html", fragment: ticket)
            } else {
                throw KlassError("无法识别此工具。")
            }
        case "study":
            let payload: [String: Any] = ["type": "klass-study-materials", "title": data["title"] ?? "",
                                         "transcript": data["transcript"] ?? "", "id": data["id"] ?? ""]
            openTool("study-panel.html", setup: "document.addEventListener('DOMContentLoaded', () => window.postMessage(" + json(payload) + ", '*'));")
        case "files":
            let files = data["files"] as? [[String: Any]] ?? []
            try await enqueue(files)
        case "model" where local:
            return try await model(data)
        case "cancelModel" where local:
            if let id = data["id"] as? String { modelSessions[id]?.invalidateAndCancel() }
        case "slideVideo" where local:
            return try await slideVideo(data)
        case "cancelSlideVideo" where local:
            if let id = data["id"] as? String { slideLoaders[id]?.invalidateAndCancel() }
        case "releaseSlideVideo" where local:
            if let id = data["id"] as? String { releaseSlideVideo(id) }
        case "slideFrame" where local:
            return try await slideFrame(data)
        case "exportStart":
            let file = try temporaryFile()
            try Data().write(to: file)
            let id = UUID().uuidString
            exports[id] = (file, data["name"] as? String ?? "课堂资料")
            return id
        case "exportAppend":
            guard let id = data["id"] as? String, let (file, _) = exports[id],
                  let encoded = data["data"] as? String, encoded.count < 400_000,
                  let bytes = Data(base64Encoded: encoded) else { throw KlassError("导出数据有误。") }
            let handle = try FileHandle(forWritingTo: file)
            defer { try? handle.close() }
            try handle.seekToEnd()
            try handle.write(contentsOf: bytes)
        case "exportFinish", "exportCancel":
            if let id = data["id"] as? String, let (file, name) = exports.removeValue(forKey: id) {
                defer { try? FileManager.default.removeItem(at: file) }
                if action == "exportFinish" {
                    let added = try transfers.saveFile(file, name: name)
                    announce(added ? "已保存「\(name)」" : "已有相同内容，已跳过", downloads: true)
                }
            }
        default: throw KlassError("此页面无法执行该操作。")
        }
        return NSNull()
    }

    private func storageAction(_ action: String, data: [String: Any], local: Bool) throws -> [String: Any] {
        let persistent = data["area"] as? String == "local"
        let prefix = Self.preferencePrefix
        let values = data["values"] as? [String: Any] ?? [:]
        let keys = data["keys"] as? [String] ?? Array(values.keys)
        var previous: [String: Any] = [:]
        for key in keys {
            let credential = key == "klass-study-service" && !persistent
            if credential && !local { continue }
            let old = credential ? readSecret() : persistent ? UserDefaults.standard.object(forKey: prefix + key) : storage[key]
            if key == "klassReplayQueue", let queue = old as? [[String: Any]] {
                let completed = Set(transfers.items.filter { $0.saved != nil }.compactMap(\.queueID))
                previous[key] = queue.filter { item in
                    guard let id = item["id"] as? String else { return true }
                    return !completed.contains(id)
                }
            } else { previous[key] = old }
            if action == "storageSet", let value = values[key] {
                if credential { try writeSecret(value) }
                else if persistent { UserDefaults.standard.set(value, forKey: prefix + key) }
                else {
                    storage[key] = value
                    if key == "klassReplayQueue" { UserDefaults.standard.set(value, forKey: "klass.mobile.queue") }
                }
            } else if action == "storageRemove" {
                if credential { try writeSecret(nil) }
                else if persistent { UserDefaults.standard.removeObject(forKey: prefix + key) }
                else { storage.removeValue(forKey: key) }
            }
            if persistent, key == Self.themeKey, action != "storageGet" {
                appearanceTheme = UserDefaults.standard.string(forKey: prefix + key) ?? "auto"
            }
        }
        return previous
    }

    private func enqueue(_ files: [[String: Any]]) async throws {
        let cookies = await websiteData.httpCookieStore.allCookies()
        let count = try transfers.enqueue(files, cookies: cookies, referer: web.url ?? Self.home)
        if count == files.count { announceQueued(count) }
        else if count == 0 { announce("文件已存在或已在下载中", downloads: true) }
        else { announce("已加入 \(count) 项，跳过 \(files.count - count) 个重复项", downloads: true) }
    }

    private func announceQueued(_ count: Int) {
        guard count > 0 else { return }
        announce(count == 1 ? "已加入下载" : "已加入下载：\(count) 个文件", downloads: true)
    }

    func retry(_ transfer: Transfer) async {
        let cookies = await websiteData.httpCookieStore.allCookies()
        transfers.retry(transfer, cookies: cookies, referer: web.url ?? Self.home)
    }

    private func openTool(_ name: String, fragment: String? = nil, setup: String = "") {
        closeTool()
        let view = makeWebView(localTool: true, setup: setup)
        var address = URLComponents(url: webRoot.appending(path: name), resolvingAgainstBaseURL: false)!
        address.fragment = fragment
        toolName = name
        tool = view
        view.loadFileURL(address.url!, allowingReadAccessTo: webRoot)
    }

    func closeTool() {
        guard tool != nil else { return }
        tool?.stopLoading()
        tool?.configuration.userContentController.removeScriptMessageHandler(forName: "klass", contentWorld: .page)
        tool = nil
        toolName = nil
        for id in Array(temporaryVideos.keys) { releaseSlideVideo(id) }
        for session in slideLoaders.values { session.invalidateAndCancel() }
        slideLoaders.removeAll()
        for session in modelSessions.values { session.invalidateAndCancel() }
        modelSessions.removeAll()
    }

    private func model(_ data: [String: Any]) async throws -> [String: Any] {
        let url = try httpsURL(data["url"])
        var request = URLRequest(url: url, timeoutInterval: 180)
        request.httpMethod = "POST"
        request.httpBody = (data["body"] as? String)?.data(using: .utf8)
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(data["authorization"] as? String, forHTTPHeaderField: "Authorization")
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        let session = URLSession(configuration: configuration, delegate: NoRedirect(), delegateQueue: nil)
        guard let id = data["id"] as? String, UUID(uuidString: id) != nil, modelSessions[id] == nil else {
            session.invalidateAndCancel()
            throw KlassError("教辅任务编号无效。")
        }
        modelSessions[id] = session
        defer {
            modelSessions.removeValue(forKey: id)
            session.finishTasksAndInvalidate()
        }
        let (bytes, response) = try await session.data(for: request)
        return ["status": (response as? HTTPURLResponse)?.statusCode ?? 500, "body": String(decoding: bytes, as: UTF8.self)]
    }

    private func slideVideo(_ data: [String: Any]) async throws -> [String: Any] {
        let source = try httpsURL(data["url"])
        guard let currentTool = tool, let requestID = data["id"] as? String,
              UUID(uuidString: requestID) != nil, slideLoaders[requestID] == nil else {
            throw KlassError("课件任务已关闭，请重新打开提取工具。")
        }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        let session = URLSession(configuration: configuration, delegate: NoRedirect(), delegateQueue: nil)
        slideLoaders[requestID] = session
        defer {
            slideLoaders.removeValue(forKey: requestID)
            session.finishTasksAndInvalidate()
        }
        let cookies = await websiteData.httpCookieStore.allCookies()
        let (file, response) = try await session.download(for: mediaRequest(source, cookies: cookies, referer: web.url ?? Self.home))
        defer { try? FileManager.default.removeItem(at: file) }
        try verifyDownload(response, file: file)
        let target = try temporaryFile()
        let asset = AVURLAsset(url: file)
        let duration = try await asset.load(.duration).seconds
        guard tool === currentTool, let track = try await asset.loadTracks(withMediaType: .video).first,
              duration.isFinite, duration > 0 else { throw KlassError("无法读取录像画面。") }
        let transform = try await track.load(.preferredTransform)
        let size = try await track.load(.naturalSize).applying(transform)
        guard tool === currentTool else { throw CancellationError() }
        try FileManager.default.moveItem(at: file, to: target)
        let id = UUID().uuidString
        temporaryVideos[id] = target
        return ["id": id, "duration": duration, "width": abs(size.width), "height": abs(size.height)]
    }

    private func releaseSlideVideo(_ id: String) {
        frameReaders.removeValue(forKey: id)?.cancelAllCGImageGeneration()
        if let url = temporaryVideos.removeValue(forKey: id) { try? FileManager.default.removeItem(at: url) }
    }

    private func slideFrame(_ data: [String: Any]) async throws -> String {
        guard let id = data["id"] as? String, let file = temporaryVideos[id],
              let seconds = data["time"] as? Double, seconds.isFinite, seconds >= 0 else {
            throw KlassError("投影片时间无效。")
        }
        // 数百次取帧共用同一个解码器。切换录像或关闭工具时释放。
        let generator: AVAssetImageGenerator
        if let reader = frameReaders[id] {
            generator = reader
        } else {
            generator = AVAssetImageGenerator(asset: AVURLAsset(url: file))
            generator.appliesPreferredTrackTransform = true
            generator.maximumSize = CGSize(width: 1280, height: 1280)
            generator.requestedTimeToleranceBefore = CMTime(seconds: 0.25, preferredTimescale: 600)
            generator.requestedTimeToleranceAfter = generator.requestedTimeToleranceBefore
            frameReaders[id] = generator
        }
        let result = try await generator.image(at: CMTime(seconds: seconds, preferredTimescale: 600))
        guard let bytes = UIImage(cgImage: result.image).jpegData(compressionQuality: 0.85) else {
            throw KlassError("无法导出投影片画面。")
        }
        return "data:image/jpeg;base64," + bytes.base64EncodedString()
    }

    func toggleRecording() {
        let recorder = RPScreenRecorder.shared()
        if recording {
            guard !recordingSaving else { return }
            do {
                let file = try temporaryFile().appendingPathExtension("mp4")
                let name = recordingName()
                recordingSaving = true
                recorder.stopRecording(withOutput: file) { [weak self] error in
                    Task { @MainActor in
                        guard let self else { return }
                        self.recording = false
                        self.recordingSaving = false
                        self.recordingStarted = nil
                        defer { try? FileManager.default.removeItem(at: file) }
                        do {
                            if let error { throw error }
                            try self.transfers.saveFile(file, name: name)
                            self.announce("录制已保存到下载", downloads: true)
                        } catch { self.error = "录制没有保存：" + error.localizedDescription }
                    }
                }
            } catch { self.error = error.localizedDescription }
        } else {
            recorder.isMicrophoneEnabled = false
            recorder.startRecording { [weak self] error in
                Task { @MainActor in
                    guard let self else { return }
                    self.recording = error == nil
                    self.recordingStarted = error == nil ? Date() : nil
                    if let error { self.error = "无法开始录制：" + error.localizedDescription }
                }
            }
        }
    }

    /// 录制文件名带上课时和课程：「周三 第3节 11月27日 数据结构_录制.mp4」；取不到课程时用「课堂录制.mp4」。
    private func recordingName() -> String {
        guard page.kind == "replay", !page.title.isEmpty else { return "课堂录制.mp4" }
        let parts = [page.subtitle, page.title].map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        return parts.joined(separator: " ") + "_录制.mp4"
    }

    private func presenter() -> UIViewController? {
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first { $0.activationState == .foregroundActive }
        var controller = scene?.keyWindow?.rootViewController
        while let presented = controller?.presentedViewController { controller = presented }
        return controller
    }

    private func dataURL(_ url: URL, type: String) -> String {
        guard let data = try? Data(contentsOf: url) else { return "" }
        return "data:\(type);base64," + data.base64EncodedString()
    }

    private func json(_ value: Any) -> String {
        let bytes = (try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed])) ?? Data("null".utf8)
        return String(decoding: bytes, as: UTF8.self)
    }

    private var secretQuery: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "app.klass.model",
         kSecAttrAccount as String: "provider"]
    }

    private func readSecret() -> Any? {
        var result: CFTypeRef?
        var query = secretQuery
        query[kSecReturnData as String] = true
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let bytes = result as? Data else { return nil }
        return try? JSONSerialization.jsonObject(with: bytes)
    }

    private func writeSecret(_ value: Any?) throws {
        let query = secretQuery
        guard let value else { SecItemDelete(query as CFDictionary); return }
        let bytes = try JSONSerialization.data(withJSONObject: value)
        let attributes = [kSecValueData as String: bytes]
        var status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            var item = query
            item[kSecValueData as String] = bytes
            item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            status = SecItemAdd(item as CFDictionary, nil)
        }
        if status != errSecSuccess { throw KlassError("系统钥匙串暂时无法保存 API 密钥。") }
    }
}

/// mobile.js 通过 `pageState` 上报的页面信息。kind：catalog / replay / discover / courses / recordings / other。
struct PageState: Equatable {
    var kind = ""
    var title = ""
    var subtitle = ""
    var signedIn: Bool?
    var empty = false
}

struct Notice: Identifiable, Equatable {
    let id = UUID()
    let text: String
    let opensDownloads: Bool
}

private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
