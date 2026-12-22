import Foundation
import Vision
import CoreML

func readSlides() throws -> [String] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.revision = VNRecognizeTextRequestRevision3
    if #available(macOS 14.0, *) {
        if let devices = try? request.supportedComputeStageDevices {
            for (stage, choices) in devices {
                if let cpu = choices.first(where: {
                    if case .cpu = $0 { return true }
                    return false
                }) {
                    request.setComputeDevice(cpu, for: stage)
                }
            }
        }
    }
    request.recognitionLanguages = ["zh-Hans", "en-US"]
    request.usesLanguageCorrection = false
    return try CommandLine.arguments.dropFirst().map { path in
        let handler = VNImageRequestHandler(url: URL(fileURLWithPath: path))
        try handler.perform([request])
        return (request.results ?? []).compactMap {
            $0.topCandidates(1).first?.string
        }.joined(separator: "\n")
    }
}

do {
    let output = try JSONEncoder().encode(readSlides())
    FileHandle.standardOutput.write(output)
} catch {
    FileHandle.standardError.write(Data("OCR: \(String(reflecting: error))\n".utf8))
    exit(1)
}
