// swiftc ios/Klass/LessonFiles.swift ios/preview/LessonFilesCheck.swift -o /tmp/klass-files-check
import Foundation

@main struct LessonFilesCheck {
    static func main() {
        let lesson = "11 月 27 日 第 3 节 数据结构_专题"
        let file = lesson + "_屏幕画面 (2).mp4"
        let names = [lesson + "实验_转录.txt", lesson + "_部分转录.txt", lesson + "_转录.srt", lesson + "_转录 (2).txt"]
        precondition(LessonFiles.match(video: file, names: names) == 3)
        precondition(LessonFiles.match(video: file, names: Array(names.prefix(3))) == 2)
        precondition(LessonFiles.match(video: file, names: [names[0]]) == nil)
        precondition(LessonFiles.match(video: "另一节.mp4", names: [names[1]]) == nil)
        let long = String(repeating: "课堂🧑🏽‍🎓", count: 100) + "_屏幕画面.mp4"
        let (stem, ext) = LessonFiles.nameParts(long)
        precondition(stem.hasSuffix("_屏幕画面") && ext == ".mp4" && (stem + ext).utf8.count <= 236)
        let text = LessonFiles.parse("\u{feff}[00:01] 第一段\r\n[01:05:03] 第二段\n[00:61] 时间错误", srt: false)
        precondition(text.map(\.seconds) == [1, 3903, nil])
        let srt = "\u{feff}1\r\n00:00:01,500 --> 00:00:06,000\r\n第一行\r\n第二行\r\n\r\n2\r\n01:00:01,000 --> 01:00:05,000\r\n第二段"
        let rows = LessonFiles.parse(srt, srt: true)
        precondition(rows.count == 2 && rows[0].seconds == 1.5 && rows[0].text == "第一行\n第二行")
        precondition(rows[1].seconds == 3601 && rows[1].stamp == "01:00:01")
        let suite = UUID().uuidString
        let storage = UserDefaults(suiteName: suite)!
        defer { storage.removePersistentDomain(forName: suite) }
        let first = UUID()
        var progress = LessonProgress()
        progress.record(14.7, duration: 60)
        progress.record(0, duration: .nan)
        precondition(progress.position == 14)
        for tick in [3601, 10, 12, 12, -1] { progress.toggleMark(tick) }
        progress.save(first, to: storage)
        precondition(LessonProgress.read(first, from: storage) == progress)
        precondition(LessonProgress.read(UUID(), from: storage) == LessonProgress())
        precondition(progress.marks.map(LessonProgress.time) == ["00:10", "01:00:01"])
        progress.record(58.1, duration: 60)
        precondition(progress.position == nil)
        progress.remember = false
        progress.record(31, duration: 60)
        precondition(progress.position == nil && progress.marks.count == 2)
        print("通过 iOS 长文件名、同名课时匹配、TXT/SRT、多行毫秒字幕、续播、重点与隔离")
    }
}
