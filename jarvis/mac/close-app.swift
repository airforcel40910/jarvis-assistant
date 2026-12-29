import Cocoa

/// Ask an app to quit, the way its own Quit menu would: anything unsaved gets
/// its usual "do you want to save?" and nothing is forced.
///
///   close-app Notes     prints closed, open (it is asking something) or absent
///
/// A tiny program of its own because the usual route, AppleScript, makes macOS
/// ask permission separately for every app there is.

guard CommandLine.arguments.count == 2 else { exit(64) }
let wanted = CommandLine.arguments[1] + ".app"
let running = NSWorkspace.shared.runningApplications.filter {
  $0.activationPolicy != .prohibited && $0.bundleURL?.lastPathComponent == wanted
}
guard !running.isEmpty else { print("absent"); exit(0) }
running.forEach { $0.terminate() }
let limit = Date().addingTimeInterval(3)
while Date() < limit, running.contains(where: { !$0.isTerminated }) {
  RunLoop.current.run(until: Date().addingTimeInterval(0.05))
}
let left = running.filter { !$0.isTerminated }
// Bring it forward, so whatever it is asking can be answered.
left.first?.activate()
print(left.isEmpty ? "closed" : "open")
