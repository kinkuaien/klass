import Foundation

struct TranscriptLine: Identifiable {
    let id: Int
    let seconds: Double?
    let stamp: String
    let text: String
}

enum LessonFiles {
    /// 预留重名序号和扩展名的空间，避免截掉「_屏幕画面」「_部分转录」等尾缀。
    static func nameParts(_ value: String) -> (stem: String, suffix: String) {
        let safe = value.components(separatedBy: CharacterSet(charactersIn: "/\\:*?\"<>|").union(.controlCharacters))
            .joined(separator: " ").trimmingCharacters(in: CharacterSet.whitespaces.union(CharacterSet(charactersIn: ".")))
        let name = safe.isEmpty ? "课堂资料" : safe
        let ext = (name as NSString).pathExtension
        let suffix = ext.isEmpty || ext.utf8.count > 20 ? "" : "." + ext
        let base = suffix.isEmpty ? name : (name as NSString).deletingPathExtension
        let limit = 236 - suffix.utf8.count
        guard base.utf8.count > limit else { return (base, suffix) }
        var tail = ""
        if let split = base.lastIndex(of: "_"), base[split...].utf8.count <= 48 { tail = String(base[split...]) }
        var left = limit - tail.utf8.count
        var head = ""
        for char in base {
            left -= char.utf8.count
            if left < 0 { break }
            head.append(char)
        }
        return ((head.isEmpty ? "课程" : head) + tail, suffix)
    }

    /// 比较整个课时名，不能将「数据结构」配到「数据结构实验」或相邻课时。
    static func match(video: String, names: [String]) -> Int? {
        func lesson(_ name: String) -> String? {
            let stem = (name as NSString).deletingPathExtension
            guard let last = stem.lastIndex(of: "_"), last != stem.startIndex else { return nil }
            return String(stem[..<last])
        }
        guard let prefix = lesson(video) else { return nil }
        func priority(_ name: String) -> Int {
            (name.contains("_部分转录") ? 2 : 0) + (name.lowercased().hasSuffix(".srt") ? 1 : 0)
        }
        return names.indices.filter { lesson(names[$0]) == prefix }
            .min { priority(names[$0]) < priority(names[$1]) }
    }

    private static func seconds(_ stamp: String) -> Double? {
        let parts = stamp.split(separator: ":", omittingEmptySubsequences: false)
        guard (2...3).contains(parts.count) else { return nil }
        var value = 0.0
        for (index, part) in parts.enumerated() {
            guard let number = Double(part.replacingOccurrences(of: ",", with: ".")), number.isFinite,
                  number >= 0, index == 0 || number < 60 else { return nil }
            value = value * 60 + number
        }
        return value.isFinite ? value : nil
    }

    static func parse(_ raw: String, srt: Bool) -> [TranscriptLine] {
        let text = raw.trimmingCharacters(in: CharacterSet(charactersIn: "\u{feff}"))
            .replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
        if srt {
            var lines: [TranscriptLine] = []
            for block in text.components(separatedBy: "\n\n") {
                let rows = block.split(separator: "\n")
                guard let index = rows.firstIndex(where: { $0.contains("-->") }),
                      let start = rows[index].split(separator: " ").first.map(String.init),
                      let time = seconds(start) else { continue }
                let body = rows.dropFirst(index + 1).joined(separator: "\n").trimmingCharacters(in: .whitespaces)
                guard !body.isEmpty else { continue }
                let stamp = start.prefix { $0 != "," && $0 != "." }
                lines.append(TranscriptLine(id: lines.count, seconds: time, stamp: String(stamp), text: body))
            }
            return lines
        }
        return text.split(whereSeparator: \.isNewline).enumerated().map { index, line in
            if line.hasPrefix("["), let close = line.firstIndex(of: "]") {
                let stamp = String(line[line.index(after: line.startIndex)..<close])
                if let time = seconds(stamp) {
                    return TranscriptLine(id: index, seconds: time, stamp: stamp,
                                          text: line[line.index(after: close)...].trimmingCharacters(in: .whitespaces))
                }
            }
            return TranscriptLine(id: index, seconds: nil, stamp: "", text: String(line))
        }
    }
}

/// 每份已下载录像独立保存时间点。记录中不写课程名、下载地址或转录正文。
struct LessonProgress: Codable, Equatable {
    var remember = true {
        didSet { if !remember { position = nil } }
    }
    private(set) var position: Int?
    private(set) var marks: [Int] = []

    private static func key(_ id: UUID) -> String { "klass.offline." + id.uuidString }

    static func read(_ id: UUID, from storage: UserDefaults = .standard) -> Self {
        guard let data = storage.data(forKey: key(id)),
              let item = try? JSONDecoder().decode(Self.self, from: data) else { return Self() }
        return item
    }

    func save(_ id: UUID, to storage: UserDefaults = .standard) {
        if self == Self() { storage.removeObject(forKey: Self.key(id)) }
        else if let data = try? JSONEncoder().encode(self) { storage.set(data, forKey: Self.key(id)) }
    }

    mutating func record(_ seconds: Double, duration: Double) {
        guard remember else { return }
        guard seconds.isFinite, duration.isFinite, duration > 0, seconds >= 0, seconds < Double(Int.max) else { return }
        position = seconds >= 3 && seconds < duration - 2 ? Int(seconds) : nil
    }

    mutating func toggleMark(_ second: Int) {
        guard second >= 0 else { return }
        if let index = marks.firstIndex(of: second) {
            marks.remove(at: index)
        } else {
            marks.insert(second, at: marks.firstIndex(where: { $0 > second }) ?? marks.endIndex)
        }
    }

    static func time(_ seconds: Int) -> String {
        seconds >= 3600
            ? String(format: "%02lld:%02lld:%02lld", seconds / 3600, seconds / 60 % 60, seconds % 60)
            : String(format: "%02lld:%02lld", seconds / 60, seconds % 60)
    }
}
