import AVKit
import Combine
import QuickLook
import SwiftUI

// MARK: - 颜色与标识

extension Color {
    /// 与网页层默认主题色 #00a1d6 同色相、加深后的强调色，浅色下白字对比度约 5.9:1，深色下改用提亮版本。
    static let klassAccent = Color(uiColor: UIColor { trait in
        trait.userInterfaceStyle == .dark
            ? UIColor(red: 0.42, green: 0.78, blue: 0.90, alpha: 1)
            : UIColor(red: 0.04, green: 0.44, blue: 0.56, alpha: 1)
    })
}

struct KlassMark: View {
    var body: some View {
        Image("KlassMark")
            .resizable()
            .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
            .accessibilityHidden(true)
    }
}

/// 原生顶栏：左侧返回与课堂首页，中间是当前页面标题，右侧是录制、全屏和下载。
/// 紧凑宽度（iPhone 竖屏、iPad 窄分屏）只显示图标，其余宽度显示图标加文字；每个按钮至少 44×44 pt。
struct KlassTopBar: View {
    @ObservedObject var browser: Browser
    @ObservedObject var transfers: Transfers
    let openDownloads: () -> Void
    @Environment(\.horizontalSizeClass) private var sizeClass

    private var wide: Bool { sizeClass == .regular }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: wide ? 6 : 2) {
                if browser.tool != nil || (!browser.atRoot && browser.canGoBack) {
                    BarButton(browser.tool == nil ? "返回" : "关闭工具",
                          systemImage: browser.tool == nil ? "chevron.backward" : "xmark",
                          showsTitle: wide, action: browser.back)
                    .accessibilityHint("也可以从屏幕左边缘向右滑")
                }
                BarButton("课堂首页", systemImage: "house", showsTitle: wide, action: browser.goHome)
                    .accessibilityHint("回到本学期「我参与的」课程。长按可打开云大学堂原站首页")
                    .contextMenu {
                        Button("课堂直录播（我参与的）", systemImage: "play.rectangle.on.rectangle", action: browser.goHome)
                        Button("云大学堂原站首页", systemImage: "building.columns", action: browser.openSchoolSite)
                        Button("重新载入本页", systemImage: "arrow.clockwise", action: browser.reload)
                    }
                heading
                if browser.recording {
                    RecordingPill(started: browser.recordingStarted, saving: browser.recordingSaving,
                                  action: browser.toggleRecording)
                } else if browser.replay && browser.tool == nil {
                    BarButton("录制", systemImage: "record.circle", showsTitle: wide, action: browser.toggleRecording)
                        .accessibilityHint("用系统录屏保存当前播放画面，结束后存入下载")
                }
                if browser.replay && browser.tool == nil {
                    BarButton("全屏", systemImage: "arrow.up.left.and.arrow.down.right", showsTitle: wide,
                              action: browser.enterFull)
                        .accessibilityLabel("全屏播放")
                        .accessibilityHint("默认显示完整画面，可切换为铺满屏幕")
                }
                DownloadButton(transfers: transfers, showsTitle: wide, action: openDownloads)
            }
            .padding(.horizontal, 6)
            .frame(minHeight: 52)
            Divider()
        }
        .background(.bar)
        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
    }

    private var heading: some View {
        HStack(spacing: 8) {
            if browser.page.title.isEmpty && browser.tool == nil {
                KlassMark().frame(width: 26, height: 26)
            }
            VStack(alignment: .leading, spacing: 0) {
                Text(browser.title)
                    .font(.headline)
                    .lineLimit(1)
                if !browser.page.subtitle.isEmpty && browser.tool == nil {
                    Text(browser.page.subtitle)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.leading, 4)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

struct BarButton: View {
    let title: String
    let systemImage: String
    let showsTitle: Bool
    let action: () -> Void

    init(_ title: String, systemImage: String, showsTitle: Bool, action: @escaping () -> Void) {
        self.title = title
        self.systemImage = systemImage
        self.showsTitle = showsTitle
        self.action = action
    }

    var body: some View {
        Button(action: action) {
            Group {
                if showsTitle {
                    Label(title, systemImage: systemImage).labelStyle(.titleAndIcon)
                } else {
                    Label(title, systemImage: systemImage).labelStyle(.iconOnly)
                }
            }
            .font(.body.weight(.medium))
            .padding(.horizontal, showsTitle ? 10 : 0)
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .tint(.primary)
        .help(title)
    }
}

/// 下载入口：有进行中的任务时显示数量角标和整体进度环，有失败任务时显示提醒点。
struct DownloadButton: View {
    @ObservedObject var transfers: Transfers
    let showsTitle: Bool
    let action: () -> Void

    private var active: [Transfer] { transfers.items.filter(\.isActive) }
    private var failed: Int { transfers.items.filter(\.isFailed).count }

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                ZStack {
                    if active.isEmpty {
                        Image(systemName: "arrow.down.circle")
                    } else {
                        Circle().stroke(.quaternary, lineWidth: 2.5)
                        Circle()
                            .trim(from: 0, to: max(0.04, overall))
                            .stroke(Color.klassAccent, style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
                            .rotationEffect(.degrees(-90))
                        Image(systemName: "arrow.down").font(.caption.weight(.bold))
                    }
                }
                .frame(width: 22, height: 22)
                .overlay(alignment: .topTrailing) {
                    if failed > 0 {
                        Circle().fill(.red).frame(width: 9, height: 9).offset(x: 3, y: -3)
                    } else if active.count > 1 {
                        Text("\(active.count)")
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 4)
                            .background(Capsule().fill(Color.klassAccent))
                            .offset(x: 8, y: -7)
                    }
                }
                if showsTitle { Text("下载") }
            }
            .font(.body.weight(.medium))
            .padding(.horizontal, showsTitle ? 10 : 0)
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .tint(.primary)
        .accessibilityLabel("下载")
        .accessibilityValue(accessibilityValue)
    }

    private var overall: Double {
        guard !active.isEmpty else { return 0 }
        return active.map { min($0.fraction, 1) }.reduce(0, +) / Double(active.count)
    }

    private var accessibilityValue: String {
        var parts: [String] = []
        if !active.isEmpty { parts.append("\(active.count) 个进行中，完成 \(Int(overall * 100))%") }
        if failed > 0 { parts.append("\(failed) 个失败") }
        return parts.isEmpty ? "没有进行中的任务" : parts.joined(separator: "，")
    }
}

/// 录制中的状态胶囊：显示已录时长，点按停止并保存；保存期间显示进度。
struct RecordingPill: View {
    let started: Date?
    let saving: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if saving {
                    ProgressView().controlSize(.small).tint(.white)
                    Text("正在保存")
                } else {
                    Image(systemName: "stop.fill").font(.caption)
                    TimelineView(.periodic(from: started ?? Date(), by: 1)) { context in
                        Text(elapsed(at: context.date)).monospacedDigit()
                    }
                }
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(.white)
            .padding(.horizontal, 12)
            .frame(minHeight: 34)
            .background(Capsule().fill(Color.red))
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(saving)
        .accessibilityLabel(saving ? "正在保存录制" : "停止录制")
        .accessibilityValue(saving ? "" : "已录 " + elapsed(at: Date()))
    }

    private func elapsed(at date: Date) -> String {
        let seconds = max(0, Int(date.timeIntervalSince(started ?? date)))
        return String(format: "%02d:%02d", seconds / 60, seconds % 60)
    }
}

// MARK: - 底部导航和设置

enum KlassDestination: CaseIterable {
    case onlineClassroom, courseCenter, settings

    var title: String {
        switch self {
        case .onlineClassroom: "在线课堂"
        case .courseCenter: "课程中心"
        case .settings: "设置"
        }
    }

    var icon: String {
        switch self {
        case .onlineClassroom: "play.rectangle.on.rectangle"
        case .courseCenter: "books.vertical"
        case .settings: "gearshape"
        }
    }
}

struct KlassBottomBar: View {
    let selection: KlassDestination
    let liquidGlass: Bool
    let select: (KlassDestination) -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.layoutDirection) private var direction
    @GestureState private var touch: CGPoint?
    private let tabs = KlassDestination.allCases

    var body: some View {
        Group {
            if liquidGlass {
                labels
                    .foregroundStyle(Color.primary)
                    .mask { outsideLens }
                    .background { indicator }
                    .overlay { magnifiedLabels }
                    .padding(5)
                    .background { Capsule().fill(.clear).glassEffect(.regular, in: Capsule()) }
                    .overlay { gestureSurface }
                    .accessibilityRepresentation { buttons }
            } else {
                buttons
                    .padding(5)
                    .background(Color(uiColor: .secondarySystemGroupedBackground), in: Capsule())
                    .overlay(Capsule().strokeBorder(Color(uiColor: .separator).opacity(0.35)))
            }
        }
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .frame(maxWidth: 420)
        .padding(.horizontal, 16)
        .padding(.top, 5)
        .padding(.bottom, 4)
        .frame(maxWidth: .infinity)
    }

    private func label(_ item: KlassDestination) -> some View {
        VStack(spacing: 4) {
            Image(systemName: item.icon).font(.system(size: 21, weight: .medium))
            Text(item.title).font(.caption.weight(.semibold))
                .lineLimit(1).minimumScaleFactor(0.75)
        }
        .frame(maxWidth: .infinity, minHeight: 48)
        .contentShape(Rectangle())
    }

    private var labels: some View {
        HStack(spacing: 0) {
            ForEach(tabs, id: \.self) { label($0) }
        }
    }

    private var buttons: some View {
        HStack(spacing: 0) {
            ForEach(tabs, id: \.self) { item in
                Button { select(item) } label: {
                    label(item)
                        .foregroundStyle(item == selection ? Color.klassAccent : Color.primary)
                        .background {
                            if item == selection { Capsule().fill(Color.klassAccent.opacity(0.13)) }
                        }
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(item == selection ? .isSelected : [])
            }
        }
    }

    private func center(in width: CGFloat) -> CGFloat {
        let step = width / CGFloat(tabs.count)
        let index = tabs.firstIndex(of: selection) ?? 0
        let logical = (CGFloat(index) + 0.5) * step
        let resting = direction == .rightToLeft ? width - logical : logical
        guard let touch else { return resting }
        return min(width - step / 2, max(step / 2, touch.x - 5))
    }

    private var lifted: Bool { touch != nil && !reduceMotion }
    private var settle: Animation? {
        reduceMotion ? nil : .spring(duration: 0.29, bounce: 0.16)
    }

    // Animate pickup and release only. Finger movement uses the current coordinate directly.
    private func lens(in size: CGSize) -> some View {
        Capsule()
            .frame(width: size.width / CGFloat(tabs.count) * (lifted ? 1.10 : 1),
                   height: size.height + (lifted ? 16 : 0))
    }

    private var outsideLens: some View {
        GeometryReader { proxy in
            let size = proxy.size
            Rectangle().overlay {
                lens(in: size)
                    .position(x: center(in: size.width), y: size.height / 2)
                    .blendMode(.destinationOut)
                    .animation(settle, value: touch == nil)
                    .animation(settle, value: selection)
            }.compositingGroup()
        }
    }

    private var indicator: some View {
        GeometryReader { proxy in
            let size = proxy.size
            lens(in: size)
                .foregroundStyle(Color.primary.opacity(lifted ? 0.025 : 0.085))
                .glassEffect(lifted && !reduceTransparency ? .clear : .identity, in: Capsule())
                .shadow(color: .black.opacity(lifted ? 0.13 : 0), radius: 6, y: 3)
                .position(x: center(in: size.width), y: size.height / 2)
                .animation(settle, value: touch == nil)
                .animation(settle, value: selection)
        }
    }

    private var magnifiedLabels: some View {
        GeometryReader { proxy in
            let size = proxy.size
            let x = center(in: size.width)
            labels
                .foregroundStyle(Color.klassAccent)
                .frame(width: size.width, height: size.height)
                .scaleEffect(lifted ? 1.11 : 1, anchor: UnitPoint(x: x / max(1, size.width), y: 0.5))
                .mask { lens(in: size).position(x: x, y: size.height / 2) }
                .animation(settle, value: touch == nil)
                .animation(settle, value: selection)
        }
        .allowsHitTesting(false)
    }

    private var gestureSurface: some View {
        GeometryReader { proxy in
            Color.clear.contentShape(Capsule())
                .gesture(DragGesture(minimumDistance: 0)
                    .updating($touch) { value, point, _ in
                        point = value.location
                    }
                    .onEnded { value in
                        guard abs(value.translation.height) < proxy.size.height else { return }
                        let width = max(1, proxy.size.width - 10)
                        let position = (value.location.x - 5) / width
                        let fraction = direction == .rightToLeft ? 1 - position : position
                        let index = min(tabs.count - 1, max(0, Int(fraction * CGFloat(tabs.count))))
                        if tabs[index] != selection || abs(value.translation.width) < 8 {
                            select(tabs[index])
                        }
                    })
        }
    }
}

struct KlassSettings: View {
    @ObservedObject var browser: Browser
    @Binding var liquidGlass: Bool
    let close: () -> Void

    private var signedIn: Bool { browser.page.signedIn == true }

    var body: some View {
        NavigationStack {
            Form {
                Section("账号") {
                    LabeledContent {
                        Text(browser.page.signedIn == nil ? "状态未知" : signedIn ? "已登录" : "未登录")
                    } label: {
                        Label("云大学堂", systemImage: "person.crop.circle")
                    }
                    Button(role: signedIn ? .destructive : nil) {
                        close()
                        browser.manageAccount(signIn: !signedIn)
                    } label: {
                        Label(signedIn ? "退出登录" : "登录云大学堂",
                              systemImage: signedIn ? "rectangle.portrait.and.arrow.right" : "person.badge.plus")
                    }
                }
                Section("外观") {
                    Picker(selection: Binding(get: { browser.appearanceTheme }, set: browser.setAppearance)) {
                        Text("跟随系统").tag("auto")
                        Text("浅色").tag("light")
                        Text("深色").tag("dark")
                    } label: {
                        Label("主题", systemImage: "circle.lefthalf.filled")
                    }
                    Toggle(isOn: $liquidGlass) {
                        Label("底栏液态玻璃", systemImage: "sparkles")
                    }
                    Button {
                        close()
                        browser.openAppearance()
                    } label: {
                        Label("更多外观选项", systemImage: "slider.horizontal.3")
                    }
                    .disabled(!browser.canOpenAppearance)
                }
            }
            .navigationTitle("设置")
            .navigationBarTitleDisplayMode(.inline)
        }
        .background(Color(uiColor: .systemGroupedBackground))
    }
}

// MARK: - 页面状态

/// 顶栏下方的一行状态提示：未登录、正在登录统一身份认证、空列表。
struct StatusBanner: View {
    @ObservedObject var browser: Browser

    var body: some View {
        if let message {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Image(systemName: message.icon).foregroundStyle(Color.klassAccent)
                Text(message.text).font(.subheadline).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .background(Color.klassAccent.opacity(0.1))
            .accessibilityElement(children: .combine)
        }
    }

    private var message: (icon: String, text: String)? {
        guard browser.tool == nil, browser.loadFailure == nil else { return nil }
        if !browser.onSchoolSite {
            return ("person.crop.circle.badge.checkmark", "登录统一身份认证后回到云大学堂，klass 会打开本学期「我参与的」课程。")
        }
        if browser.page.signedIn == false && browser.page.kind != "replay" {
            return ("person.crop.circle", "还没有登录云大学堂。登录后 klass 会直接打开本学期「我参与的」课程。")
        }
        return nil
    }
}

/// 整页加载失败：说明原因，提供重试、课堂首页两条出路。
struct LoadFailureView: View {
    let message: String
    let retry: () -> Void
    let home: () -> Void

    var body: some View {
        ContentUnavailableView {
            Label("没能打开云大学堂", systemImage: "wifi.exclamationmark")
        } description: {
            Text(message)
        } actions: {
            Button("重试", action: retry)
                .buttonStyle(.borderedProminent)
                .tint(.klassAccent)
                .controlSize(.large)
            Button("回到课堂首页", action: home)
                .controlSize(.large)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(uiColor: .systemBackground))
    }
}

/// 底部操作反馈（加入下载、保存完成、录制已保存），可直接跳到下载。
struct NoticeToast: View {
    let notice: Notice
    let open: () -> Void

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.klassAccent)
            Text(notice.text).font(.subheadline.weight(.medium)).lineLimit(2)
            if notice.opensDownloads {
                Button("查看", action: open)
                    .font(.subheadline.weight(.semibold))
                    .frame(minHeight: 44)
            }
        }
        .padding(.horizontal, 16)
        .background(.regularMaterial, in: Capsule())
        .overlay(Capsule().strokeBorder(.quaternary))
        .shadow(color: .black.opacity(0.12), radius: 12, y: 4)
        .padding(.horizontal, 16)
        .padding(.bottom, 12)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.updatesFrequently)
    }
}

// MARK: - 下载

extension Transfer {
    var isFailed: Bool { saved == nil && state.hasPrefix("失败") }
    var isActive: Bool { saved == nil && !isFailed }
    var failureReason: String {
        let parts = state.components(separatedBy: " · ")
        return parts.count > 1 ? parts.dropFirst().joined(separator: " · ") : "下载没有完成。"
    }
    var fileExtension: String { (name as NSString).pathExtension.lowercased() }
    var isVideo: Bool { ["mp4", "m4v", "mov"].contains(fileExtension) }
    var isTranscript: Bool { fileExtension == "txt" && name.contains("转录") }
    var symbol: String {
        switch fileExtension {
        case "mp4", "m4v", "mov": return "film"
        case "txt": return "text.alignleft"
        case "ppt", "pptx", "key": return "rectangle.on.rectangle"
        case "pdf": return "doc.richtext"
        default: return "doc"
        }
    }
}

/// 下载中心：进行中、需要重试、已保存三组；已保存的录像可离线复习，其他文件可预览，全部可系统分享。
struct DownloadsView: View {
    @ObservedObject var browser: Browser
    @ObservedObject var transfers: Transfers
    @Environment(\.dismiss) private var dismiss
    @State private var previewFile: URL?
    @State private var offlineItem: Transfer?

    var body: some View {
        NavigationStack {
            List {
                if transfers.items.isEmpty {
                    ContentUnavailableView {
                        Label("还没有下载", systemImage: "arrow.down.circle")
                    } description: {
                        Text("在回放页打开「课程与录像」，选择分路视频、转录或课件。文件会出现在这里，可以离线复习或存到「文件」。")
                    }
                    .listRowBackground(Color.clear)
                }
                group("进行中", items: transfers.items.filter(\.isActive))
                group("需要重试", items: transfers.items.filter(\.isFailed))
                group("已保存", items: transfers.items.filter { $0.saved != nil })
            }
            .listStyle(.insetGrouped)
            .navigationTitle("下载")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() } }
            }
            .quickLookPreview($previewFile)
            .sheet(item: $offlineItem) { item in
                if let file = item.saved {
                    OfflineLesson(file: file, transcripts: transfers.items.filter { $0.saved != nil && $0.isTranscript })
                }
            }
        }
    }

    @ViewBuilder
    private func group(_ title: String, items: [Transfer]) -> some View {
        if !items.isEmpty {
            Section {
                ForEach(items) { item in row(item) }
            } header: {
                Text("\(title) · \(items.count)")
            } footer: {
                if title == "已保存" {
                    Text("文件保存在 App 的「klass」文件夹，也可以在「文件」App 的「我的 iPhone › klass」中找到。")
                }
            }
        }
    }

    private func row(_ item: Transfer) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: item.symbol)
                    .font(.title3)
                    .foregroundStyle(item.isFailed ? Color.red : Color.klassAccent)
                    .frame(width: 28)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 3) {
                    Text(item.name).font(.subheadline.weight(.medium)).fixedSize(horizontal: false, vertical: true)
                    Text(detail(item)).font(.caption).foregroundStyle(item.isFailed ? Color.red : Color.secondary)
                }
            }
            if item.isActive {
                if item.fraction > 0 {
                    ProgressView(value: min(item.fraction, 1)).tint(.klassAccent)
                } else {
                    ProgressView().progressViewStyle(.linear).tint(.klassAccent)
                }
            }
            HStack(spacing: 8) {
                if item.isFailed {
                    Button("重试", systemImage: "arrow.clockwise") { Task { await browser.retry(item) } }
                        .buttonStyle(.borderedProminent)
                        .tint(.klassAccent)
                }
                if let file = item.saved {
                    if item.isVideo {
                        Button("离线复习", systemImage: "play.rectangle") { offlineItem = item }
                            .buttonStyle(.borderedProminent)
                            .tint(.klassAccent)
                    } else {
                        Button("打开", systemImage: "eye") { previewFile = file }
                            .buttonStyle(.bordered)
                    }
                    ShareLink(item: file) { Label("分享", systemImage: "square.and.arrow.up") }
                        .buttonStyle(.bordered)
                }
            }
            .controlSize(.small)
            .padding(.leading, 40)
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .contain)
    }

    private func detail(_ item: Transfer) -> String {
        if item.isFailed { return "失败：" + item.failureReason }
        if item.saved != nil { return item.name.contains("部分转录") ? "已保存 · 转录不完整" : "已保存" }
        if item.fraction > 0 { return "下载中 \(Int(min(item.fraction, 1) * 100))%" }
        return "排队中"
    }
}

// MARK: - 离线复习

private struct TranscriptLine: Identifiable {
    let id: Int
    let seconds: Double?
    let stamp: String
    let text: String
}

/// 离线复习：播放已保存录像，选择同一节课的转录，点时间戳跳转；当前播放到的段落高亮。
/// iPad 常规宽度左右分栏，iPhone 和窄分屏上下排列。
struct OfflineLesson: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var player: AVPlayer
    @State private var selection: UUID?
    @State private var lines: [TranscriptLine] = []
    @State private var query = ""
    @State private var now: Double = 0
    let file: URL
    let transcripts: [Transfer]
    private let clock = Timer.publish(every: 0.5, on: .main, in: .common).autoconnect()

    init(file: URL, transcripts: [Transfer]) {
        self.file = file
        self.transcripts = transcripts
        _player = State(initialValue: AVPlayer(url: file))
        _selection = State(initialValue: Self.match(for: file, in: transcripts))
    }

    var body: some View {
        NavigationStack {
            Group {
                if sizeClass == .regular {
                    HStack(spacing: 0) {
                        VStack(spacing: 12) {
                            video
                            Spacer(minLength: 0)
                        }
                        .padding(16)
                        .frame(maxWidth: .infinity)
                        Divider()
                        transcript.frame(width: 380)
                    }
                } else {
                    VStack(spacing: 0) {
                        video.padding(.horizontal, 12).padding(.top, 8)
                        transcript
                    }
                }
            }
            .navigationTitle(file.deletingPathExtension().lastPathComponent)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() } }
            }
            .onAppear { load(selection) }
            .onChange(of: selection) { _, id in load(id) }
            .onReceive(clock) { _ in
                let seconds = player.currentTime().seconds
                if seconds.isFinite { now = seconds }
            }
            .onDisappear { player.pause() }
        }
    }

    private var video: some View {
        VideoPlayer(player: player)
            .aspectRatio(16.0 / 9.0, contentMode: .fit)
            .clipShape(RoundedRectangle(cornerRadius: 12))
            .accessibilityLabel("已保存的录像")
    }

    private var current: Int? {
        lines.last(where: { ($0.seconds ?? .infinity) <= now + 0.25 })?.id
    }

    private var filtered: [TranscriptLine] {
        let text = query.trimmingCharacters(in: .whitespaces)
        return text.isEmpty ? lines : lines.filter { $0.text.localizedCaseInsensitiveContains(text) }
    }

    private var transcript: some View {
        List {
            Section {
                if transcripts.isEmpty {
                    Text("还没有保存转录。在回放页「课程与录像 › 转录」下载 TXT 后，就能在这里按时间戳跳转。")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                } else {
                    Picker("课堂转录", selection: $selection) {
                        Text("不显示转录").tag(nil as UUID?)
                        ForEach(transcripts) { Text($0.name).tag(Optional($0.id)) }
                    }
                    .pickerStyle(.menu)
                    if let name = transcripts.first(where: { $0.id == selection })?.name, name.contains("部分转录") {
                        Label("这份转录不完整，部分时段没有文字。", systemImage: "exclamationmark.triangle")
                            .font(.footnote)
                            .foregroundStyle(.orange)
                    }
                }
            }
            if !lines.isEmpty {
                Section {
                    ForEach(filtered) { line in transcriptRow(line) }
                } header: {
                    Text(query.isEmpty ? "共 \(lines.count) 段" : "找到 \(filtered.count) 段")
                }
            }
        }
        .listStyle(.insetGrouped)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .automatic), prompt: "搜索转录")
    }

    @ViewBuilder
    private func transcriptRow(_ line: TranscriptLine) -> some View {
        let active = line.id == current
        if let seconds = line.seconds {
            Button {
                player.seek(to: CMTime(seconds: seconds, preferredTimescale: 600))
                player.play()
            } label: {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Text(line.stamp)
                        .font(.footnote.monospacedDigit().weight(.semibold))
                        .foregroundStyle(active ? Color.white : Color.klassAccent)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2)
                        .background(Capsule().fill(active ? Color.klassAccent : Color.klassAccent.opacity(0.12)))
                    Text(line.text)
                        .font(.body)
                        .foregroundStyle(.primary)
                        .multilineTextAlignment(.leading)
                }
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .listRowBackground(active ? Color.klassAccent.opacity(0.08) : nil)
            .accessibilityLabel("\(line.stamp)，\(line.text)")
            .accessibilityHint("跳到这里播放")
            .accessibilityAddTraits(active ? .isSelected : [])
        } else {
            Text(line.text).font(.body).foregroundStyle(.secondary)
        }
    }

    private func load(_ id: UUID?) {
        let saved = transcripts.first { $0.id == id }?.saved
        let text = saved.flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? ""
        lines = text.split(whereSeparator: \.isNewline).enumerated().map { index, raw in
            Self.parse(String(raw), id: index)
        }
    }

    /// 同一节课的录像和转录共用「日期 节次 课程名」前缀，例如「11 月 27 日 第 3 节 数据结构」。
    private static func match(for file: URL, in transcripts: [Transfer]) -> UUID? {
        let stem = file.deletingPathExtension().lastPathComponent
        let prefix = stem.components(separatedBy: "_").dropLast().joined(separator: "_")
        guard !prefix.isEmpty else { return transcripts.count == 1 ? transcripts.first?.id : nil }
        return transcripts.first { $0.name.hasPrefix(prefix) }?.id
    }

    private static func parse(_ line: String, id: Int) -> TranscriptLine {
        guard line.hasPrefix("["), let close = line.firstIndex(of: "]") else {
            return TranscriptLine(id: id, seconds: nil, stamp: "", text: line)
        }
        let stamp = String(line[line.index(after: line.startIndex)..<close])
        let parts = stamp.split(separator: ":")
        let values = parts.compactMap { Double($0.replacingOccurrences(of: ",", with: ".")) }
        guard (2...3).contains(parts.count), values.count == parts.count,
              values.allSatisfy({ $0.isFinite && $0 >= 0 }) else {
            return TranscriptLine(id: id, seconds: nil, stamp: "", text: line)
        }
        let text = line[line.index(after: close)...].trimmingCharacters(in: .whitespaces)
        return TranscriptLine(id: id, seconds: values.reduce(0) { $0 * 60 + $1 }, stamp: stamp, text: text)
    }
}
