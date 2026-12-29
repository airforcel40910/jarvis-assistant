import AVFoundation
import Cocoa
import ServiceManagement
import WebKit

/// Jarvis as a live wallpaper.
///
/// On each screen a borderless window sits just above the desktop picture and
/// below the icons, showing the page at localhost:5173/?wallpaper. The first
/// holds the microphone; the others only mirror it. Clicks pass straight
/// through. A menu bar item holds everything you would otherwise click.
///
/// The app also starts Jarvis's own processes when they are not already
/// running, and stops the ones it started when it quits.

let page = URL(string: "http://localhost:5173/?wallpaper")!
let health = URL(string: "http://127.0.0.1:8787/health")!

final class App: NSObject, NSApplicationDelegate, NSMenuDelegate, WKNavigationDelegate, WKUIDelegate,
  WKScriptMessageHandler
{
  private var window: NSWindow!
  private var web: WKWebView!
  /// Windows on the other screens, by display.
  private var mirrors: [CGDirectDisplayID: NSWindow] = [:]
  private var loaded = false
  private var preview: PreviewWindow?
  private var item: NSStatusItem!
  private var server: Process?
  private var activity: NSObjectProtocol?
  private var phase = "offline"
  private var power = "on"
  private var problem: String?
  private var micAllowed = true
  private var muted = false
  /// Whether the first screen is covered. Asked for afresh each time: a window
  /// that starts out covered never announces it.
  private var paused: Bool { !window.occlusionState.contains(.visible) }
  private var demo = false
  private var quitting = false

  // MARK: start and stop

  func applicationDidFinishLaunching(_ note: Notification) {
    // Listening has to carry on while every window is covered.
    activity = ProcessInfo.processInfo.beginActivity(
      options: .userInitiatedAllowingIdleSystemSleep, reason: "Listening for Hey Jarvis")
    makeMenu()
    makeWindow()
    // Sleep can leave the microphone connection dead without a word. Start the
    // page afresh when the Mac wakes; he stays on, on standby or off as he was.
    NSWorkspace.shared.notificationCenter.addObserver(
      self, selector: #selector(macWoke), name: NSWorkspace.didWakeNotification, object: nil)
    let centre = NotificationCenter.default
    centre.addObserver(
      self, selector: #selector(placeWindow), name: NSApplication.didChangeScreenParametersNotification,
      object: nil)
    centre.addObserver(
      self, selector: #selector(visibilityChanged(_:)), name: NSWindow.didChangeOcclusionStateNotification,
      object: nil)
    #if TESTING
      connect(startIfNeeded: true, tries: 0)  // the test script brings its own microphone
    #else
      AVCaptureDevice.requestAccess(for: .audio) { granted in
        DispatchQueue.main.async {
          self.micAllowed = granted
          self.connect(startIfNeeded: true, tries: 0)
        }
      }
    #endif
  }

  func applicationWillTerminate(_ note: Notification) {
    quitting = true
    stopServer()
  }

  private func isUp(_ then: @escaping (Bool) -> Void) {
    var request = URLRequest(url: health)
    request.timeoutInterval = 2
    request.cachePolicy = .reloadIgnoringLocalCacheData
    URLSession.shared.dataTask(with: request) { _, response, _ in
      DispatchQueue.main.async { then((response as? HTTPURLResponse)?.statusCode == 200) }
    }.resume()
  }

  /// Wait for the engine, starting it once if nobody else has.
  private func connect(startIfNeeded: Bool, tries: Int) {
    if quitting { return }
    isUp { up in
      if up { return self.load() }
      if startIfNeeded { self.startServer() }
      if tries == 40 { self.problem = "Jarvis's engine did not start" }
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.75) {
        self.connect(startIfNeeded: false, tries: tries + 1)
      }
    }
  }

  private func startServer() {
    let info = Bundle.main.infoDictionary ?? [:]
    guard let node = info["JarvisNode"] as? String, let folder = info["JarvisFolder"] as? String,
      FileManager.default.fileExists(atPath: folder + "/scripts/start.mjs")
    else {
      problem = "Jarvis's folder has moved: rebuild the app"
      return
    }
    let p = Process()
    p.executableURL = URL(fileURLWithPath: node)
    p.arguments = ["scripts/start.mjs"]
    p.currentDirectoryURL = URL(fileURLWithPath: folder)
    var env = ProcessInfo.processInfo.environment
    // Only his own login may pay for his thinking, and nothing of ours leaks in.
    for key in env.keys where key.hasPrefix("ANTHROPIC_") || key.hasPrefix("CLAUDE") { env[key] = nil }
    env["PATH"] = info["JarvisPath"] as? String ?? env["PATH"]
    p.environment = env
    let log = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/Jarvis.log")
    FileManager.default.createFile(atPath: log.path, contents: nil)
    if let out = try? FileHandle(forWritingTo: log) {
      p.standardOutput = out
      p.standardError = out
    }
    p.terminationHandler = { [weak self] _ in
      DispatchQueue.main.async {
        guard let self, !self.quitting, self.server === p else { return }
        self.server = nil
        self.problem = "Jarvis's engine stopped: choose Restart Jarvis"
        self.refresh()
      }
    }
    do {
      try p.run()
      server = p
    } catch {
      problem = "Could not start Jarvis's engine: \(error.localizedDescription)"
    }
  }

  private func stopServer() {
    guard let p = server else { return }
    server = nil
    p.terminate()
    let limit = Date().addingTimeInterval(3)
    while p.isRunning && Date() < limit { usleep(50_000) }
  }

  // MARK: the wallpaper

  private func makeWindow() {
    (window, web) = wallpaperWindow(leads: true)
    placeWindow()
    window.orderFront(nil)
  }

  private func wallpaperWindow(leads: Bool) -> (NSWindow, WKWebView) {
    let config = WKWebViewConfiguration()
    config.mediaTypesRequiringUserActionForPlayback = []
    // Covered is not idle: WebKit must not suspend the page while he listens.
    config.preferences.inactiveSchedulingPolicy = .none
    if leads { config.userContentController.add(self, name: "jarvis") }
    #if TESTING
      if !leads { config.userContentController.add(self, name: "mirror") }
      if let script = try? String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8) {
        config.userContentController.addUserScript(
          WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
      }
    #endif
    let web = WKWebView(frame: .zero, configuration: config)
    web.navigationDelegate = self
    web.uiDelegate = self
    web.underPageBackgroundColor = .black

    let window = NSWindow(contentRect: .zero, styleMask: .borderless, backing: .buffered, defer: false)
    window.level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopWindow)) + 1)
    window.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle, .fullScreenNone]
    window.ignoresMouseEvents = true
    window.isReleasedWhenClosed = false
    window.backgroundColor = .black
    window.hasShadow = false
    window.contentView = web
    return (window, web)
  }

  /// The one screen picked in the menu, or nil for all of them.
  private func onlyScreen() -> NSScreen? {
    guard let wanted = UserDefaults.standard.string(forKey: "screen") else { return nil }
    return NSScreen.screens.first { $0.localizedName == wanted }
  }

  /// Fit the windows to the screens there are now. Runs at launch, and whenever
  /// a screen is plugged in, unplugged, moved or resized.
  @objc private func placeWindow() {
    guard let first = onlyScreen() ?? NSScreen.screens.first else { return }
    if window.frame != first.frame { window.setFrame(first.frame, display: true) }

    let others = onlyScreen() == nil ? NSScreen.screens.dropFirst() : []
    let wanted = Dictionary(others.map { ($0.display, $0) }, uniquingKeysWith: { a, _ in a })
    for (display, mirror) in mirrors where wanted[display] == nil {
      (mirror.contentView as? WKWebView)?.stopLoading()
      mirror.orderOut(nil)
      mirror.contentView = nil
      mirrors[display] = nil
    }
    for (display, screen) in wanted {
      if let mirror = mirrors[display] {
        if mirror.frame != screen.frame { mirror.setFrame(screen.frame, display: true) }
      } else {
        let (mirror, page) = wallpaperWindow(leads: false)
        mirror.setFrame(screen.frame, display: true)
        mirror.orderFront(nil)
        mirrors[display] = mirror
        if loaded { page.load(request("&mirror")) }
      }
    }
  }

  private func request(_ extra: String = "") -> URLRequest {
    let url = URL(string: page.absoluteString + extra + (demo ? "&demo" : ""))!
    return URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
  }

  private func load() {
    problem = nil
    loaded = true
    web.load(request())
    for mirror in mirrors.values { (mirror.contentView as? WKWebView)?.load(request("&mirror")) }
  }

  /// A completely covered screen needs nothing drawn. He still listens.
  @objc private func visibilityChanged(_ note: Notification) {
    guard let changed = note.object as? NSWindow, let page = changed.contentView as? WKWebView else { return }
    pause(page, !changed.occlusionState.contains(.visible))
  }

  @objc private func macWoke() {
    DispatchQueue.main.asyncAfter(deadline: .now() + 2) { self.tell("refresh?.()") }
  }

  private func pause(_ page: WKWebView, _ on: Bool) {
    page.evaluateJavaScript("window.jarvisWallpaper?.pause(\(on))", completionHandler: nil)
  }

  /// A page that has just loaded does not know it is covered.
  func webView(_ w: WKWebView, didFinish n: WKNavigation!) {
    guard let on = w.window else { return }
    pause(w, !on.occlusionState.contains(.visible))
  }

  private func tell(_ call: String) {
    web.evaluateJavaScript("window.jarvisWallpaper?.\(call)", completionHandler: nil)
  }

  func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
    guard let body = message.body as? [String: Any] else { return }
    #if TESTING
      let web = message.webView!
      if message.name == "mirror", let on = web.window { print("[mirror \(Int(on.frame.width))x\(Int(on.frame.height))]", terminator: " ") }
      if let note = body["test"] { print("TEST", note, "| drawing paused:", paused); fflush(stdout) }
      if let show = body["show"] as? Bool { show ? window.orderFront(nil) : window.orderOut(nil) }
      if let path = body["snap"] as? String {
        if path.contains("preview"), let view = preview?.contentView, let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) {
          view.cacheDisplay(in: view.bounds, to: rep)
          try? rep.representation(using: .jpeg, properties: [:])?.write(to: URL(fileURLWithPath: path))
          return
        }
        web.takeSnapshot(with: nil) { image, _ in
          guard let tiff = image?.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff) else { return }
          try? rep.representation(using: .jpeg, properties: [.compressionFactor: 0.7])?.write(
            to: URL(fileURLWithPath: path))
        }
      }
      if message.name == "mirror" { return }
    #endif
    if let shown = body["preview"] {
      preview?.close()
      preview = nil
      if let p = shown as? [String: Any] {
        preview = PreviewWindow(p) { [weak self] yes in self?.tell("answer(\(yes))") }
        preview?.orderFrontRegardless()
      }
      return
    }
    if let now = body["phase"] as? String {
      // Whenever he comes back up, put him in the state the menu shows.
      if phase == "boot" || phase == "offline", now == "dormant" {
        tell("mute(\(muted))")
        tell("pause(\(paused))")
      }
      phase = now
      power = body["power"] as? String ?? "on"
      problem = body["error"] as? String
    }
    refresh()
  }

  // MARK: what the page may do

  private func isOurs(_ url: URL?) -> Bool {
    url?.scheme == "http" && url?.host == "localhost" && url?.port == 5173
  }

  func webView(
    _ w: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    // Frames inside the page have their own rules, set by the page. The page
    // itself never goes anywhere else, since it holds the microphone.
    let main = action.targetFrame?.isMainFrame ?? true
    decisionHandler(!main || isOurs(action.request.url) ? .allow : .cancel)
  }

  func webView(
    _ w: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo,
    type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void
  ) {
    let ours = origin.protocol == "http" && origin.host == "localhost" && origin.port == 5173 && frame.isMainFrame
    decisionHandler(ours && w === web && type == .microphone ? .grant : .deny)
  }

  func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError error: Error) {
    guard w === web else { return }  // the first page reloads the others with it
    DispatchQueue.main.asyncAfter(deadline: .now() + 2) { self.connect(startIfNeeded: false, tries: 0) }
  }

  func webViewWebContentProcessDidTerminate(_ w: WKWebView) {
    guard w === web else {
      return DispatchQueue.main.asyncAfter(deadline: .now() + 2) { w.load(self.request("&mirror")) }
    }
    phase = "offline"
    DispatchQueue.main.asyncAfter(deadline: .now() + 2) { self.load() }
  }

  // MARK: menu bar

  private func makeMenu() {
    item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    let menu = NSMenu()
    menu.delegate = self
    menu.autoenablesItems = false
    item.menu = menu
    refresh()
  }

  private func refresh() {
    let icon: String
    if problem != nil || !micAllowed { icon = "exclamationmark.circle" }
    else if muted { icon = "mic.slash.circle" }
    else if resting { icon = power == "off" ? "power.circle" : "moon.circle" }
    else {
      switch phase {
      case "listening", "waking": icon = "waveform.circle.fill"
      case "thinking", "tooling": icon = "ellipsis.circle.fill"
      case "speaking": icon = "speaker.wave.2.circle.fill"
      case "dormant": icon = "circle.circle"
      default: icon = "circle.dotted"
      }
    }
    item.button?.image = NSImage(systemSymbolName: icon, accessibilityDescription: "Jarvis")
    item.button?.toolTip = "Jarvis: \(status)"
  }

  /// Shut down or on standby, and not in the middle of saying so.
  private var resting: Bool { power != "on" && phase == "dormant" && !demo }

  private var status: String {
    if let problem { return problem }
    if demo { return "Showing the demo" }
    if !micAllowed { return "No microphone: System Settings › Privacy & Security › Microphone" }
    if muted { return "Muted: he can't hear you" }
    if resting {
      return power == "off" ? "Shut down: say “Jarvis, wake up”" : "On standby: say “Jarvis”"
    }
    switch phase {
    case "dormant": return "Ready: say “Hey Jarvis”"
    case "listening", "waking": return "Listening"
    case "thinking", "tooling": return "Thinking"
    case "speaking": return "Speaking"
    default: return "Starting…"
    }
  }

  func menuNeedsUpdate(_ menu: NSMenu) {
    menu.removeAllItems()
    let head = NSMenuItem(title: status, action: nil, keyEquivalent: "")
    head.isEnabled = false
    menu.addItem(head)
    menu.addItem(.separator())
    let live = !demo && phase != "offline" && phase != "boot"
    add(menu, "Talk to Jarvis", #selector(talk), enabled: live && !muted && power != "off")
    add(menu, "Stop Talking", #selector(hush), enabled: live && phase != "dormant")
    add(menu, "Mute Microphone", #selector(toggleMute), on: muted)
    menu.addItem(.separator())
    if power == "on" {
      add(menu, "Standby", #selector(standby), enabled: live)
    } else {
      add(menu, "Wake Up", #selector(wake), enabled: live)
    }
    add(menu, "Shut Down", #selector(shutDown), enabled: live && power != "off")
    menu.addItem(.separator())
    if NSScreen.screens.count > 1 {
      let screens = NSMenu()
      screens.autoenablesItems = false
      add(screens, "All Screens", #selector(pickAll), on: onlyScreen() == nil)
      screens.addItem(.separator())
      for s in NSScreen.screens {
        add(screens, s.localizedName, #selector(pickScreen(_:)), on: s == onlyScreen())
      }
      let parent = NSMenuItem(title: "Show On", action: nil, keyEquivalent: "")
      parent.submenu = screens
      menu.addItem(parent)
    }
    add(menu, "Show Demo", #selector(toggleDemo), on: demo)
    add(menu, "Open at Login", #selector(toggleLogin), on: SMAppService.mainApp.status == .enabled)
    add(menu, "Restart Jarvis", #selector(restart))
    menu.addItem(.separator())
    add(menu, "Quit Jarvis", #selector(quit))
  }

  private func add(_ menu: NSMenu, _ title: String, _ action: Selector, on: Bool = false, enabled: Bool = true) {
    let i = NSMenuItem(title: title, action: action, keyEquivalent: "")
    i.target = self
    i.state = on ? .on : .off
    i.isEnabled = enabled
    menu.addItem(i)
  }

  @objc private func standby() { tell("power('standby')") }
  @objc private func shutDown() { tell("power('off')") }
  @objc private func wake() { tell("power('on')") }
  @objc private func talk() { tell("talk()") }
  @objc private func hush() { tell("stop()") }

  @objc private func toggleMute() {
    muted.toggle()
    tell("mute(\(muted))")
    refresh()
  }

  @objc private func pickAll() {
    UserDefaults.standard.removeObject(forKey: "screen")
    placeWindow()
  }

  @objc private func pickScreen(_ sender: NSMenuItem) {
    UserDefaults.standard.set(sender.title, forKey: "screen")
    placeWindow()
  }

  @objc private func toggleDemo() {
    demo.toggle()
    phase = "offline"
    load()
    refresh()
  }

  @objc private func restart() {
    demo = false
    phase = "offline"
    problem = nil
    stopServer()
    refresh()
    connect(startIfNeeded: true, tries: 0)
  }

  @objc private func toggleLogin() {
    let login = SMAppService.mainApp
    do {
      if login.status == .enabled { try login.unregister() } else { try login.register() }
    } catch {
      NSLog("Jarvis: could not change Open at Login: \(error)")
    }
    // macOS wants a yes of its own first; take them to where it is given.
    if login.status == .requiresApproval { SMAppService.openSystemSettingsLoginItems() }
  }

  @objc private func quit() { NSApp.terminate(nil) }
}

/// What is about to be sent or changed, above every other window, with the two
/// answers as buttons for when speaking is awkward. It never takes the keyboard,
/// so a stray Return cannot say yes.
final class PreviewWindow: NSPanel {
  private let answer: (Bool) -> Void

  init(_ p: [String: Any], answer: @escaping (Bool) -> Void) {
    self.answer = answer
    let width: CGFloat = 520
    super.init(
      contentRect: NSRect(x: 0, y: 0, width: width, height: 200), styleMask: [.borderless, .nonactivatingPanel],
      backing: .buffered, defer: false)
    level = .statusBar
    collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
    isOpaque = false
    backgroundColor = .clear
    hasShadow = true
    isReleasedWhenClosed = false
    appearance = NSAppearance(named: .darkAqua)

    let blue = NSColor(srgbRed: 0.1, green: 0.61, blue: 0.85, alpha: 1)
    let words = NSMutableAttributedString()
    func add(_ text: String, _ font: NSFont, _ color: NSColor, after: CGFloat) {
      let style = NSMutableParagraphStyle()
      style.paragraphSpacing = after
      words.append(
        NSAttributedString(string: text + "\n", attributes: [.font: font, .foregroundColor: color, .paragraphStyle: style]))
    }
    add(p["title"] as? String ?? "", .systemFont(ofSize: 18, weight: .semibold), .white, after: 2)
    add(p["site"] as? String ?? "", .systemFont(ofSize: 12), blue, after: 14)
    for row in p["rows"] as? [[String]] ?? [] where row.count == 2 {
      add(row[0].uppercased(), .systemFont(ofSize: 10, weight: .medium), blue, after: 1)
      add(row[1], .systemFont(ofSize: 14), NSColor(white: 0.93, alpha: 1), after: 10)
    }

    let text = NSTextView(frame: NSRect(x: 0, y: 0, width: width - 48, height: 10))
    text.isEditable = false
    text.isSelectable = false
    text.drawsBackground = false
    text.textContainerInset = .zero
    text.textContainer?.lineFragmentPadding = 0
    text.textStorage?.setAttributedString(words)
    text.layoutManager?.ensureLayout(for: text.textContainer!)
    let needed = text.layoutManager?.usedRect(for: text.textContainer!).height ?? 100
    text.frame.size.height = needed

    // On the screen being used, which is where the mouse is.
    let mouse = NSEvent.mouseLocation
    let area = (NSScreen.screens.first { $0.frame.contains(mouse) } ?? NSScreen.screens[0]).visibleFrame
    let body = min(needed, area.height * 0.6)
    let height = body + 24 + 76

    let scroll = NSScrollView(frame: NSRect(x: 24, y: 76, width: width - 48, height: body))
    scroll.drawsBackground = false
    scroll.hasVerticalScroller = needed > body
    scroll.documentView = text

    let back = NSView(frame: NSRect(x: 0, y: 0, width: width, height: height))
    back.wantsLayer = true
    back.layer?.backgroundColor = NSColor(srgbRed: 0.01, green: 0.04, blue: 0.07, alpha: 0.97).cgColor
    back.layer?.cornerRadius = 14
    back.layer?.borderWidth = 1
    back.layer?.borderColor = blue.withAlphaComponent(0.6).cgColor
    back.addSubview(scroll)

    let ask = NSTextField(labelWithString: "Shall I, sir?")
    ask.font = .systemFont(ofSize: 13)
    ask.textColor = blue
    ask.frame = NSRect(x: 24, y: 27, width: 160, height: 20)
    back.addSubview(ask)
    let yes = NSButton(title: "Yes, go ahead", target: self, action: #selector(sayYes))
    let no = NSButton(title: "No", target: self, action: #selector(sayNo))
    yes.frame = NSRect(x: width - 24 - 130, y: 20, width: 130, height: 34)
    no.frame = NSRect(x: width - 24 - 130 - 88, y: 20, width: 80, height: 34)
    for b in [yes, no] {
      b.bezelStyle = .regularSquare
      b.controlSize = .large
      back.addSubview(b)
    }
    contentView = back
    setFrame(NSRect(x: area.midX - width / 2, y: area.maxY - height - 60, width: width, height: height), display: true)
  }

  override var canBecomeKey: Bool { false }
  @objc private func sayYes() { answer(true) }
  @objc private func sayNo() { answer(false) }
}

extension NSScreen {
  var display: CGDirectDisplayID {
    deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID ?? 0
  }
}

// `Jarvis --open-at-login` turns that on, says how it went, and leaves.
if CommandLine.arguments.contains("--open-at-login") {
  let login = SMAppService.mainApp
  do { try login.register() } catch { print("error: \(error.localizedDescription)") }
  switch login.status {
  case .enabled: print("enabled")
  case .requiresApproval: print("needs approval in System Settings")
  case .notRegistered: print("not registered")
  case .notFound: print("not found")
  @unknown default: print("unknown")
  }
  exit(0)
}

let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
