import SwiftUI
import WebKit

final class AppDelegate: NSObject, UIApplicationDelegate {
    let transfers = Transfers()
    func application(_ application: UIApplication, handleEventsForBackgroundURLSession identifier: String,
                     completionHandler: @escaping () -> Void) {
        transfers.reconnect(completionHandler)
    }
}

@main struct KlassApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var app
    var body: some Scene {
        WindowGroup { KlassWindow(transfers: app.transfers) }
    }
}

/// 整个 App 只有一个窗口：原生顶栏 + 状态提示 + 课程网页（工具页叠在上面）+ 底部操作反馈。
/// 全屏播放时顶栏、状态栏和系统指示条全部隐藏，播放器铺到安全区外，控制按钮由 mobile.css 避开安全区。
private struct KlassWindow: View {
    @StateObject private var browser: Browser
    @ObservedObject var transfers: Transfers
    @State private var showDownloads = false
    @State private var showSettings = false
    @State private var returnOffset: CGFloat = 0
    @AppStorage("klass.navigation.liquidGlass") private var liquidGlass = true

    private var destination: KlassDestination {
        if showSettings { return .settings }
        return browser.inCourseCenter ? .courseCenter : .onlineClassroom
    }

    private var appColorScheme: ColorScheme? {
        switch browser.appearanceTheme {
        case "light": .light
        case "dark": .dark
        default: nil
        }
    }

    private var usesWebKeyboardLayout: Bool {
        UIDevice.current.userInterfaceIdiom == .pad
            && !browser.onSchoolSite && browser.tool == nil && !showSettings
    }

    private func select(_ destination: KlassDestination) {
        let closingSettings = showSettings && destination != .settings
        let currentTab: KlassDestination = browser.inCourseCenter ? .courseCenter : .onlineClassroom
        showSettings = destination == .settings
        if closingSettings && destination == currentTab { return }
        switch destination {
        case .onlineClassroom: browser.goHome()
        case .courseCenter: browser.openCourseCenter()
        case .settings: break
        }
    }

    init(transfers: Transfers) {
        self.transfers = transfers
        #if DEBUG && targetEnvironment(simulator)
        let entry = ProcessInfo.processInfo.environment["KLASS_PREVIEW_URL"].flatMap(URL.init(string:)) ?? Browser.home
        #else
        let entry = Browser.home
        #endif
        _browser = StateObject(wrappedValue: Browser(transfers: transfers, entry: entry))
    }

    var body: some View {
        VStack(spacing: 0) {
            if !browser.fullscreen && !showSettings {
                KlassTopBar(browser: browser, transfers: transfers) { showDownloads = true }
                StatusBanner(browser: browser)
            }
            ZStack {
                schoolSurface(browser.classroomWeb, selected: !browser.inCourseCenter && !browser.showingReplay,
                              behindReplay: returnOffset > 0)
                schoolSurface(browser.courseCenterWeb, selected: browser.inCourseCenter)
                ZStack {
                    schoolSurface(browser.replayWeb, selected: browser.showingReplay && !browser.inCourseCenter)
                    if browser.showingReplay && !browser.inCourseCenter, let title = browser.pendingReplayTitle,
                       !showSettings && browser.tool == nil && browser.loadFailure == nil {
                        VStack(spacing: 14) {
                            Image(systemName: "play.rectangle")
                                .font(.system(size: 30))
                                .foregroundStyle(Color.klassAccent)
                            Text(title).font(.headline)
                            Text("正在打开回放").font(.subheadline).foregroundStyle(.secondary)
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background(Color(uiColor: .systemBackground))
                        .allowsHitTesting(false)
                    }
                }
                .offset(x: returnOffset)
                if let tool = browser.tool {
                    WebSurface(view: tool, back: browser.back, expanded: false, historyGestures: false, overlayBack: true)
                        .id(ObjectIdentifier(tool))
                }
                if let failure = browser.loadFailure, browser.tool == nil {
                    LoadFailureView(message: failure, retry: browser.reload, home: browser.goHome)
                }
                if showSettings {
                    KlassSettings(browser: browser, liquidGlass: $liquidGlass) { showSettings = false }
                }
            }
        }
        .overlay(alignment: .bottom) {
            if let notice = browser.notice, !browser.fullscreen && !showSettings {
                NoticeToast(notice: notice) {
                    browser.notice = nil
                    showDownloads = true
                }
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if !browser.fullscreen && browser.tool == nil && (browser.onSchoolSite || showSettings) {
                KlassBottomBar(selection: destination, liquidGlass: liquidGlass, select: select)
            }
        }
        // On iPad, WebKit handles keyboard occlusion and scrolls the focused form field.
        .ignoresSafeArea(.keyboard, edges: usesWebKeyboardLayout ? .bottom : [])
        .animation(.snappy, value: browser.notice)
        .tint(.klassAccent)
        .preferredColorScheme(appColorScheme)
        .background(Color(uiColor: .systemBackground).ignoresSafeArea())
        .statusBarHidden(browser.fullscreen)
        .persistentSystemOverlays(browser.fullscreen ? .hidden : .visible)
        .sheet(isPresented: $showDownloads) {
            DownloadsView(browser: browser, transfers: transfers)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        }
        .alert("klass", isPresented: Binding(get: { browser.error != nil }, set: { if !$0 { browser.error = nil } })) {
            Button("好") { browser.error = nil }
        } message: { Text(browser.error ?? "") }
    }

    private func schoolSurface(_ view: WKWebView, selected: Bool, behindReplay: Bool = false) -> some View {
        let visible = selected && !showSettings && browser.tool == nil && browser.loadFailure == nil
        let overlayBack = visible && (browser.fullscreen || browser.webPanelOpen)
        let catalogBack = visible && !overlayBack && browser.canReturnToCatalog
        return WebSurface(view: view, back: browser.back, expanded: visible && browser.fullscreen,
                          historyGestures: visible && !overlayBack && !catalogBack && !browser.atRoot && browser.canGoBack,
                          overlayBack: overlayBack || catalogBack,
                          dragBack: catalogBack ? trackCatalogReturn : nil)
            .fullScreenInsets()
            .opacity(visible || behindReplay ? 1 : 0)
            .allowsHitTesting(visible)
            .accessibilityHidden(!visible)
    }

    private func trackCatalogReturn(_ distance: CGFloat, _ completed: Bool?) {
        if let completed {
            if completed {
                browser.returnToCatalog()
                returnOffset = 0
            } else {
                withAnimation(.easeOut(duration: 0.16)) { returnOffset = 0 }
            }
        } else {
            returnOffset = max(0, distance)
        }
    }
}

/// 网页历史由 WebKit 实现交互式返回，工具页与弹层使用单独的边缘手势关闭。
private struct WebSurface: UIViewRepresentable {
    let view: WKWebView
    let back: () -> Void
    let expanded: Bool
    let historyGestures: Bool
    let overlayBack: Bool
    var dragBack: ((CGFloat, Bool?) -> Void)? = nil

    func makeCoordinator() -> Coordinator { Coordinator(back: back) }

    func makeUIView(context: Context) -> UIView {
        let container = UIView()
        container.clipsToBounds = true
        view.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(view)
        NSLayoutConstraint.activate([
            view.topAnchor.constraint(equalTo: container.topAnchor),
            view.bottomAnchor.constraint(equalTo: container.bottomAnchor),
            view.leadingAnchor.constraint(equalTo: container.leadingAnchor),
            view.trailingAnchor.constraint(equalTo: container.trailingAnchor),
        ])
        let gesture = UIScreenEdgePanGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.swipe(_:)))
        gesture.edges = .left
        gesture.isEnabled = overlayBack
        view.addGestureRecognizer(gesture)
        context.coordinator.gesture = gesture
        view.allowsBackForwardNavigationGestures = historyGestures
        context.coordinator.webView = view
        return container
    }

    func updateUIView(_ uiView: UIView, context: Context) {
        context.coordinator.back = back
        context.coordinator.dragBack = dragBack
        context.coordinator.gesture?.isEnabled = overlayBack
        if view.allowsBackForwardNavigationGestures != historyGestures {
            view.allowsBackForwardNavigationGestures = historyGestures
        }
    }

    static func dismantleUIView(_ uiView: UIView, coordinator: Coordinator) {
        guard let view = coordinator.webView else { return }
        if let gesture = coordinator.gesture { view.removeGestureRecognizer(gesture) }
        if view.superview === uiView { view.removeFromSuperview() }
    }

    final class Coordinator: NSObject {
        var back: () -> Void
        var dragBack: ((CGFloat, Bool?) -> Void)?
        weak var gesture: UIScreenEdgePanGestureRecognizer?
        weak var webView: WKWebView?
        private let feedback = UIImpactFeedbackGenerator(style: .light)
        init(back: @escaping () -> Void) { self.back = back }
        @objc func swipe(_ gesture: UIScreenEdgePanGestureRecognizer) {
            switch gesture.state {
            case .began:
                feedback.prepare()
            case .changed:
                dragBack?(gesture.translation(in: gesture.view?.window).x, nil)
            case .ended:
                let distance = gesture.translation(in: gesture.view?.window).x
                let speed = gesture.velocity(in: gesture.view?.window).x
                let complete = distance > 52 && speed >= 0
                if complete {
                    feedback.impactOccurred()
                }
                if let dragBack { dragBack(distance, complete) }
                else if complete { back() }
            case .cancelled, .failed:
                dragBack?(0, false)
            default:
                break
            }
        }
    }
}

private extension WebSurface {
    // The player extends under physical screen insets only in full-screen mode.
    func fullScreenInsets() -> some View { ignoresSafeArea(.container, edges: expanded ? .all : []) }
}
