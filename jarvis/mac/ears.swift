// Speech to text with the recogniser built into macOS 26, on this Mac only.
//
// Started by bridge/apple-ears.mjs, which sends clips down the pipe: an id and a
// length (4 bytes each, little-endian), then that many bytes of 16kHz mono
// 16-bit sound. One JSON line comes back for each: {"id":1,"text":"...","sure":0.93}
// or {"id":1,"failed":"..."}. `sure` is how confident it is of its worst word. A line {"ready":true} comes first, or {"failed":...}.
// It never opens the microphone and never downloads anything.
import AVFoundation
import Foundation
import Speech

func say(_ o: [String: Any]) {
  guard var d = try? JSONSerialization.data(withJSONObject: o) else { return }
  d.append(10)
  FileHandle.standardOutput.write(d)
}

func take(_ n: Int) -> Data? {
  var d = Data()
  while d.count < n {
    guard let more = try? FileHandle.standardInput.read(upToCount: n - d.count), !more.isEmpty else { return nil }
    d.append(more)
  }
  return d
}

struct Problem: Error { let why: String }

@available(macOS 26, *)
struct Ears {
  let locale: Locale
  let format: AVAudioFormat

  /// The dictation model, not SpeechTranscriber: with people talking in the
  /// background that one lost a lone "Stop" altogether, and his name 6 times in 30.
  static func listener(_ locale: Locale) -> DictationTranscriber {
    DictationTranscriber(
      locale: locale, contentHints: [.shortForm], transcriptionOptions: [.punctuation],
      reportingOptions: [], attributeOptions: [.transcriptionConfidence])
  }

  init() async throws {
    let have = await DictationTranscriber.installedLocales
    guard let l = ["en_GB", "en_US"].compactMap({ id in have.first { $0.identifier == id } }).first else {
      throw Problem(why: "the English model is not installed")
    }
    locale = l
    let plain = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true)!
    let best = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [Ears.listener(l)], considering: plain)
    guard let best, best.sampleRate == 16000, best.channelCount == 1, best.commonFormat == .pcmFormatInt16 else {
      throw Problem(why: "it wants another kind of sound")
    }
    format = best
  }

  func hear(_ pcm: Data) async throws -> (text: String, sure: Double) {
    let n = pcm.count / 2
    guard n > 0, let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(n)) else { return ("", 1) }
    buffer.frameLength = AVAudioFrameCount(n)
    _ = pcm.withUnsafeBytes { memcpy(buffer.int16ChannelData![0], $0.baseAddress!, n * 2) }
    let words = Ears.listener(locale)
    // Kept in memory: loading it again would be the slow part.
    let analyzer = SpeechAnalyzer(modules: [words], options: .init(priority: .userInitiated, modelRetention: .processLifetime))
    async let heard: (String, Double) = {
      var all = ""
      var sure = 1.0
      // This model does not mark its results as final. Only finished ones are asked for.
      for try await r in words.results {
        all += String(r.text.characters)
        for run in r.text.runs { sure = min(sure, run.transcriptionConfidence ?? 1) }
      }
      return (all, sure)
    }()
    let (clips, feed) = AsyncStream<AnalyzerInput>.makeStream()
    feed.yield(AnalyzerInput(buffer: buffer))
    feed.finish()
    if let end = try await analyzer.analyzeSequence(clips) {
      try await analyzer.finalizeAndFinish(through: end)
    } else {
      await analyzer.cancelAndFinishNow()
    }
    return try await heard
  }
}

@main struct Main {
  static func main() async {
    guard #available(macOS 26, *) else { return say(["failed": "needs macOS 26"]) }
    let ears: Ears
    do {
      ears = try await Ears()
      _ = try await ears.hear(Data(count: 32000))  // the first is slower; spend it now
    } catch {
      return say(["failed": (error as? Problem)?.why ?? String(describing: error)])
    }
    say(["ready": true])
    while let head = take(8) {
      let (id, size) = head.withUnsafeBytes { (Int(UInt32(littleEndian: $0.loadUnaligned(as: UInt32.self))), Int(UInt32(littleEndian: $0.loadUnaligned(fromByteOffset: 4, as: UInt32.self)))) }
      guard size <= 4 << 20, let pcm = take(size) else { return }
      do {
        let (text, sure) = try await ears.hear(pcm)
        say(["id": id, "text": text, "sure": sure])
      } catch { say(["id": id, "failed": String(describing: error)]) }
    }
  }
}
