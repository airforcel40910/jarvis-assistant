// Jarvis's voice model on Apple's own chips, several times quicker than on the
// processor. The model code beside it (mac/kokoro) is kokoro-coreml by Matt
// Mireles, Apache-2.0. It reads files and nothing else: no network, no microphone.
//
//   mac/build/voice <models folder> <folder for compiled models>
//
// Started by bridge/quick-voice.mjs, which sends jobs down the pipe, all numbers
// little-endian and 4 bytes: id, how many sounds, the speed, the sounds (whole
// numbers), then 256 for the voice. Back comes the id, how many samples (-1 if it
// could not), and the samples at 24kHz. One empty answer with id 0 means ready.
import Foundation

// Whatever the libraries print must not land among the samples: main() points
// the usual output at the error one, and this keeps the real one.
let out = FileHandle(fileDescriptor: dup(1), closeOnDealloc: false)

func take(_ n: Int) -> Data? {
  var d = Data()
  while d.count < n {
    guard let more = try? FileHandle.standardInput.read(upToCount: n - d.count), !more.isEmpty else { return nil }
    d.append(more)
  }
  return d
}
func words<T>(_ d: Data, _: T.Type) -> [T] {
  d.withUnsafeBytes { raw in (0..<d.count / 4).map { raw.loadUnaligned(fromByteOffset: $0 * 4, as: T.self) } }
}
func answer(_ id: Int32, _ samples: [Float]?) {
  var d = Data()
  for n in [id, Int32(samples?.count ?? -1)] { withUnsafeBytes(of: n) { d.append(contentsOf: $0) } }
  samples?.withUnsafeBytes { d.append(contentsOf: $0) }
  try? out.write(contentsOf: d)
}

struct Weights: Decodable { let linear_weights: [Float], linear_bias: Float }

@main
struct Voice {
  static func main() {
    // If whoever started this goes, so does this, even half way through opening.
    let boss = getppid()
    let watch = Thread { while getppid() == boss { usleep(500_000) }; _exit(0) }
    watch.start()
    // Its quickest way with longer sentences puts a hundred programs on the Neural
    // Engine, which holds a limited number and is shared with his hearing.
    setenv("KOKORO_HYBRID_GENERATOR", "0", 1)
    _ = out // made on first use, which must be before the next line
    dup2(2, 1)
    let folder = URL(fileURLWithPath: CommandLine.arguments[1])
    let compiled = URL(fileURLWithPath: CommandLine.arguments[2])
    do {
      let w = try JSONDecoder().decode(Weights.self, from: Data(contentsOf: folder.appendingPathComponent("hnsf_weights.json")))
      let model = try KokoroPipeline(
        modelsDirectory: folder, buckets: [3, 7, 10], linearWeights: w.linear_weights, linearBias: w.linear_bias,
        compiledModelCache: compiled)
      func say(_ ids: [Int32], _ style: [Float], _ speed: Float, seconds: Double? = nil) throws -> [Float] {
        // The model takes 128 sounds; the rest of the row is marked as empty.
        guard ids.count <= 128 else { throw PipelineError.noBucketAvailable }
        let blank = [Int32](repeating: 0, count: 128 - ids.count)
        var dump: TensorDumpWriter? = nil
        let r = try executeKokoroSynthesis(
          request: KokoroSynthesisRequest(
            inputIds: ids + blank, attentionMask: ids.map { _ in 1 } + blank, refS: style, speed: speed,
            bucketDurationOverrideSeconds: seconds),
          modelProvider: model, linearWeights: w.linear_weights, linearBias: w.linear_bias, tensorDump: &dump)
        guard r.audio.allSatisfy(\.isFinite) else { throw PipelineError.noBucketAvailable }
        return r.audio
      }
      // Opening each size takes a moment; spend it before anyone is waiting.
      for s in [10.0, 7, 3] { for _ in 0..<2 { _ = try say([0, 50, 47, 54, 0], [Float](repeating: 0.01, count: 256), 1, seconds: s) } }
      answer(0, [])
      while let head = take(12) {
        let n = words(head, Int32.self), speed = words(head, Float.self)[2]
        guard n[1] > 0, n[1] < 1000, let a = take(Int(n[1]) * 4), let b = take(1024) else { break }
        answer(n[0], try? say(words(a, Int32.self), words(b, Float.self), speed))
      }
    } catch {
      fputs("voice: \(error)\n", stderr)
      exit(1)
    }
  }
}
