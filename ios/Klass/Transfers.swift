import Foundation
import WebKit

struct Transfer: Identifiable, Codable {
    let id: UUID
    let name: String
    var source: URL?
    var state = "等待"
    var fraction: Double = 0
    var saved: URL?
    var queueID: String?
}

@MainActor final class Transfers: NSObject, ObservableObject, URLSessionDownloadDelegate {
    @Published private(set) var items: [Transfer] = []
    private let store = URL.applicationSupportDirectory.appending(path: "klass-transfers.json")
    private lazy var session = URLSession(configuration: .background(withIdentifier: "app.klass.transfers"),
                                          delegate: self, delegateQueue: nil)
    private var backgroundCompletion: (() -> Void)?

    override init() {
        super.init()
        // 下载记录可能包含仍在用的临时地址，和用户能直接分享的课堂文件分开保存。
        let previous = URL.documentsDirectory.appending(path: "klass-transfers.json")
        try? FileManager.default.createDirectory(at: store.deletingLastPathComponent(), withIntermediateDirectories: true)
        if !FileManager.default.fileExists(atPath: store.path), FileManager.default.fileExists(atPath: previous.path),
           let data = try? Data(contentsOf: previous), (try? JSONDecoder().decode([Transfer].self, from: data)) != nil {
            try? FileManager.default.moveItem(at: previous, to: store)
        }
        let existing = FileManager.default.fileExists(atPath: store.path) ? store : previous
        items = (try? JSONDecoder().decode([Transfer].self, from: Data(contentsOf: existing))) ?? []
        for index in items.indices where items[index].saved != nil {
            items[index].saved = URL.documentsDirectory.appending(path: "klass/" + items[index].name)
            items[index].source = nil
        }
        checkLocalFiles()
        if !items.isEmpty { persist() }
        _ = session
    }

    /// 只在能正常列出用户目录时更新，避免锁屏期间把受保护文件误判为丢失。
    func checkLocalFiles() {
        let folder = URL.documentsDirectory.appending(path: "klass", directoryHint: .isDirectory)
        guard let names = try? FileManager.default.contentsOfDirectory(atPath: folder.path) else { return }
        let local = Set(names)
        let missing = "失败 · 文件已移走，请从原课时重新保存。"
        var changed = false
        for i in items.indices {
            if items[i].saved != nil && !local.contains(items[i].name) {
                items[i].saved = nil
                items[i].state = missing
                changed = true
            } else if items[i].state == missing && local.contains(items[i].name) {
                items[i].saved = folder.appending(path: items[i].name)
                items[i].state = "完成"
                changed = true
            }
        }
        if changed { persist() }
    }

    func reconnect(_ completion: @escaping () -> Void) { backgroundCompletion = completion }

    func enqueue(_ files: [[String: Any]], cookies: [HTTPCookie], referer: URL) throws -> Int {
        var added = 0
        for file in files {
            guard let rawName = file["name"] as? String else { throw KlassError("缺少保存文件名。") }
            if let content = file["text"] as? String {
                let text = content.hasPrefix("\u{feff}") ? content : "\u{feff}" + content
                if try save(Data(text.utf8), name: rawName) { added += 1 }
                continue
            }
            let url = try httpsURL(file["url"])
            let queueID = file["id"] as? String
            if let queueID, items.contains(where: { $0.queueID == queueID && !$0.state.hasPrefix("失败") }) { continue }
            let item = Transfer(id: UUID(), name: uniqueName(rawName), source: url, queueID: queueID)
            items.insert(item, at: 0)
            persist()
            start(item, cookies: cookies, referer: referer)
            added += 1
        }
        return added
    }

    func retry(_ item: Transfer, cookies: [HTTPCookie], referer: URL) {
        guard item.source != nil, item.saved == nil, item.state.hasPrefix("失败") else { return }
        update(item.id) { $0.state = "等待"; $0.fraction = 0 }
        start(item, cookies: cookies, referer: referer)
    }

    private func start(_ item: Transfer, cookies: [HTTPCookie], referer: URL) {
        guard let url = item.source else { return }
        let task = session.downloadTask(with: mediaRequest(url, cookies: cookies, referer: referer))
        task.taskDescription = item.id.uuidString
        task.resume()
    }

    private func save(_ data: Data, name: String) throws -> Bool {
        guard !data.isEmpty else { throw KlassError("转录内容为空。") }
        let path = try temporaryFile()
        defer { try? FileManager.default.removeItem(at: path) }
        try data.write(to: path)
        return try saveFile(path, name: name)
    }

    @discardableResult
    func saveFile(_ file: URL, name: String) throws -> Bool {
        let (stem, suffix) = LessonFiles.nameParts(name)
        if [".txt", ".srt"].contains(suffix.lowercased()) {
            for existing in items where existing.name == stem + suffix ||
                (existing.name.hasPrefix(stem + " (") && existing.name.hasSuffix(")" + suffix)) {
                if let saved = existing.saved, FileManager.default.contentsEqual(atPath: file.path, andPath: saved.path) {
                    return false
                }
            }
        }
        let item = Transfer(id: UUID(), name: uniqueName(name), source: nil)
        let destination = try Self.destination(item.name)
        try FileManager.default.moveItem(at: file, to: destination)
        var finished = item
        finished.saved = destination
        finished.state = "完成"
        finished.fraction = 1
        items.insert(finished, at: 0)
        persist()
        return true
    }

    nonisolated private static func destination(_ name: String) throws -> URL {
        let folder = URL.documentsDirectory.appending(path: "klass", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder.appending(path: name, directoryHint: .notDirectory)
    }

    private func uniqueName(_ value: String) -> String {
        let (stem, suffix) = LessonFiles.nameParts(value)
        var candidate = stem + suffix
        var index = 2
        while items.contains(where: { $0.name == candidate }) ||
                FileManager.default.fileExists(atPath: URL.documentsDirectory.appending(path: "klass/" + candidate).path) {
            candidate = "\(stem) (\(index))\(suffix)"
            index += 1
        }
        return candidate
    }

    private func update(_ id: UUID, persistChange: Bool = true, _ change: (inout Transfer) -> Void) {
        guard let index = items.firstIndex(where: { $0.id == id }) else { return }
        change(&items[index])
        if persistChange { persist() }
    }

    private func persist() {
        try? JSONEncoder().encode(items).write(to: store, options: .atomic)
    }

    nonisolated func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask,
                                didWriteData bytesWritten: Int64, totalBytesWritten: Int64,
                                totalBytesExpectedToWrite: Int64) {
        guard let id = downloadTask.taskDescription.flatMap(UUID.init(uuidString:)) else { return }
        Task { @MainActor in
            update(id, persistChange: false) {
                guard $0.saved == nil, !$0.state.hasPrefix("失败") else { return }
                $0.state = "下载中"
                $0.fraction = totalBytesExpectedToWrite > 0 ? Double(totalBytesWritten) / Double(totalBytesExpectedToWrite) : 0
            }
        }
    }

    nonisolated func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask,
                                didFinishDownloadingTo location: URL) {
        guard let id = downloadTask.taskDescription.flatMap(UUID.init(uuidString:)) else { return }
        do {
            try verifyDownload(downloadTask.response, file: location)
            let staged = try temporaryFile()
            try FileManager.default.moveItem(at: location, to: staged)
            Task { @MainActor in
                defer { try? FileManager.default.removeItem(at: staged) }
                update(id) { item in
                    do {
                        let destination = try Self.destination(item.name)
                        try FileManager.default.moveItem(at: staged, to: destination)
                        item.saved = destination
                        item.source = nil
                        item.state = "完成"
                        item.fraction = 1
                    } catch { item.state = "失败 · " + error.localizedDescription }
                }
            }
        } catch {
            Task { @MainActor in update(id) { $0.state = "失败 · " + error.localizedDescription } }
        }
    }

    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let error, let id = task.taskDescription.flatMap(UUID.init(uuidString:)) else { return }
        let detail = error.localizedDescription
        Task { @MainActor in update(id) { $0.state = "失败 · " + detail } }
    }

    nonisolated func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        Task { @MainActor in backgroundCompletion?(); backgroundCompletion = nil }
    }
}

struct KlassError: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

func temporaryFile() throws -> URL {
    let folder = URL.cachesDirectory.appending(path: "klass-staging", directoryHint: .isDirectory)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    return folder.appending(path: UUID().uuidString)
}

func httpsURL(_ value: Any?) throws -> URL {
    guard let value = value as? String, let url = URL(string: value),
          url.scheme == "https", url.host != nil, url.user == nil, url.password == nil else {
        throw KlassError("该地址需要使用有效的 HTTPS 链接。")
    }
    return url
}

func mediaRequest(_ url: URL, cookies: [HTTPCookie], referer: URL) -> URLRequest {
    var request = URLRequest(url: url)
    let host = url.host?.lowercased() ?? ""
    let matchingCookies = cookies.filter { cookie in
        let domain = cookie.domain.lowercased()
        return (domain.hasPrefix(".") ? host.hasSuffix(domain) || host == String(domain.dropFirst()) : host == domain)
            && (url.path == cookie.path || url.path.hasPrefix(cookie.path.hasSuffix("/") ? cookie.path : cookie.path + "/"))
            && (cookie.expiresDate ?? .distantFuture) > Date()
    }
    request.allHTTPHeaderFields = HTTPCookie.requestHeaderFields(with: matchingCookies)
    request.setValue(referer.scheme.flatMap { scheme in referer.host.map { "\(scheme)://\($0)/" } }, forHTTPHeaderField: "Referer")
    return request
}

func verifyDownload(_ response: URLResponse?, file: URL) throws {
    guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
        throw KlassError("服务器未返回完整文件。请确认登录状态后重试。")
    }
    let length = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
    guard length > 0 else { throw KlassError("下载的文件为空，请重新读取课时。") }
    if http.value(forHTTPHeaderField: "Content-Encoding") == nil, http.expectedContentLength > 0,
       Int64(length) != http.expectedContentLength {
        throw KlassError("下载的文件不完整，请重试。")
    }
    let mime = http.mimeType ?? ""
    if mime.hasPrefix("text/") || ["application/json", "application/xml"].contains(mime) {
        throw KlassError("服务器返回了网页或错误信息。")
    }
}
