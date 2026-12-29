import ApplicationServices
import Carbon.HIToolbox
import Cocoa
import ScreenCaptureKit

/// Reads and works the windows of other apps, through macOS Accessibility: the
/// same names and buttons a screen reader is given.
///
/// One JSON object per line in, one per line out. It judges nothing. What may be
/// pressed is decided in bridge/web-rules.mjs from the facts reported here.

typealias Dict = [String: Any]

// MARK: reading attributes

func get(_ e: AXUIElement, _ name: String) -> AnyObject? {
  var v: CFTypeRef?
  return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil
}
func text(_ e: AXUIElement, _ name: String) -> String { (get(e, name) as? String) ?? "" }
func element(_ e: AXUIElement, _ name: String) -> AXUIElement? {
  guard let v = get(e, name), CFGetTypeID(v) == AXUIElementGetTypeID() else { return nil }
  return (v as! AXUIElement)
}
func children(_ e: AXUIElement) -> [AXUIElement] { (get(e, kAXChildrenAttribute) as? [AXUIElement]) ?? [] }
func frame(_ e: AXUIElement) -> CGRect {
  var p = CGPoint.zero, s = CGSize.zero
  if let v = get(e, kAXPositionAttribute), CFGetTypeID(v) == AXValueGetTypeID() { AXValueGetValue(v as! AXValue, .cgPoint, &p) }
  if let v = get(e, kAXSizeAttribute), CFGetTypeID(v) == AXValueGetTypeID() { AXValueGetValue(v as! AXValue, .cgSize, &s) }
  return CGRect(origin: p, size: s)
}
func tidy(_ s: String, _ n: Int) -> String {
  let hidden = CharacterSet(charactersIn: "\u{200b}\u{200e}\u{200f}\u{202a}\u{202b}\u{202c}\u{202d}\u{202e}\u{2066}\u{2067}\u{2068}\u{2069}")
  let clean = s.components(separatedBy: hidden).joined()
  return String(clean.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ").prefix(n))
}

/// A conversation in a messaging app's own list of them. Told by where it is,
/// never by its words: a chat can be called anything, "Delete" included.
/// Asking macOS for an app's name is slow, and it was asked for every control.
var names: [pid_t: String] = [:]
func appName(_ pid: pid_t) -> String {
  if let n = names[pid] { return n }
  let n = NSRunningApplication(processIdentifier: pid)?.bundleURL?.deletingPathExtension().lastPathComponent ?? ""
  if !n.isEmpty { names[pid] = n }
  return n
}
func isChat(_ e: AXUIElement, _ role: String) -> Bool {
  guard role == "AXButton" || role == "AXStaticText" || role == "AXGroup" || role == "AXCell" else { return false }
  let app = appName(owner(e))
  guard ["WhatsApp", "Messages", "Telegram"].contains(app) else { return false }
  let f = frame(e)
  guard f.width >= 180, f.height >= 40, f.height <= 120 else { return false }
  if app == "WhatsApp", role == "AXButton", ["ChatListSearchView_ChatResult", "ChatListView_archiveCell"].contains(text(e, "AXIdentifier")) { return true }
  if app != "WhatsApp", f.height < 50 { return false }
  var up = element(e, kAXParentAttribute)
  if app == "Telegram" {
    guard role == "AXButton", let list = up, text(list, kAXRoleAttribute) == "AXList", let w = element(e, kAXWindowAttribute) else { return false }
    return f.height >= 60 && f.minX - frame(w).minX < 100 && frame(list).height > 200
  }
  if app == "Messages" && role == "AXButton" { return false }
  if app == "WhatsApp" && role != "AXButton" { return false }
  for _ in 0..<5 {
    guard let u = up else { return false }
    let id = text(u, "AXIdentifier")
    if app == "WhatsApp" ? id == "ChatListSearchView_ChatResult" || (id == "ChatListView_TableView" && f.height >= 50) : id == "ConversationList" { return true }
    up = element(u, kAXParentAttribute)
  }
  return false
}

/// One message in WhatsApp. It gives them all as plain text, pictures included,
/// and says what each is in the words before the first comma.
let bubble = "WAMessageBubbleTableViewCell"
func address(_ e: AXUIElement) -> String? {
  let t = text(e, kAXDescriptionAttribute)
  let found = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue).matches(in: t, range: NSRange(t.startIndex..., in: t))
  return found?.compactMap { $0.url }.first { ["http", "https"].contains($0.scheme ?? "") }?.absoluteString
}
func media(_ e: AXUIElement) -> String? {
  let what = tidy(text(e, kAXDescriptionAttribute).components(separatedBy: ",").first ?? "", 80).lowercased()
  if !what.contains("call") {
    for (word, sort) in [("photo", "photo"), ("image", "photo"), ("album", "photo"), ("sticker", "photo"), ("gif", "video"), ("video", "video"), ("document", "document")] where what.range(of: "\\b\(word)s?\\b", options: .regularExpression) != nil && !what.hasPrefix("message") { return sort }
  }
  return address(e) == nil ? nil : "link"
}

func kind(_ e: AXUIElement) -> String? {
  let role = text(e, kAXRoleAttribute), sub = text(e, kAXSubroleAttribute)
  if isChat(e, role) { return "chat" }
  if role == "AXStaticText" || role == "AXButton" {
    let id = text(e, "AXIdentifier")
    if id == bubble { return media(e) == nil ? nil : "media" }
    if id == "NavigationBar_HeaderViewButton" { return "details" }
  }
  switch role {
  case "AXTextField", "AXComboBox": return sub == "AXSearchField" ? "search" : "text"
  case "AXTextArea": return "text"
  case "AXCheckBox": return sub == "AXSwitch" || sub == "AXToggle" ? "switch" : "tick"
  case "AXRadioButton": return sub == "AXTabButton" ? "tab" : "radio"
  case "AXPopUpButton": return "choice"
  case "AXButton" where sub == "AXSwitch" || sub == "AXToggle": return "switch"
  case "AXButton", "AXMenuButton", "AXDisclosureTriangle": return "button"
  case "AXDateTimeArea": return "date"
  // Clock's hours and minutes are these, as are volumes and little up and down arrows.
  case "AXSlider", "AXIncrementor": return "dial"
  case "AXLink": return "link"
  case "AXRow", "AXCell": return "row"
  case "AXMenuItem", "AXMenuBarItem": return "button"
  default: return nil
  }
}

func words(_ e: AXUIElement, depth: Int = 4) -> String {
  if depth == 0 { return "" }
  var out: [String] = []
  for c in children(e).prefix(12) {
    let r = text(c, kAXRoleAttribute)
    if r == "AXStaticText" || r == "AXHeading" {
      let v = text(c, kAXValueAttribute); out.append(v.isEmpty ? text(c, kAXTitleAttribute) : v)
    } else { out.append(words(c, depth: depth - 1)) }
    if out.joined().count > 120 { break }
  }
  return out.filter { !$0.isEmpty }.joined(separator: " ")
}

func label(_ e: AXUIElement) -> String {
  for a in [kAXTitleAttribute, kAXDescriptionAttribute] { let t = tidy(text(e, a), 120); if !t.isEmpty { return t } }
  if let l = element(e, kAXTitleUIElementAttribute) { let t = tidy(text(l, kAXValueAttribute), 120); if !t.isEmpty { return t } }
  let holder = tidy(text(e, kAXPlaceholderValueAttribute), 120)
  if !holder.isEmpty { return holder }
  let k = kind(e)
  if k == "dial" {
    // "0 hours" says what it is for as well as what it is at.
    let unit = text(e, kAXValueAttribute).components(separatedBy: CharacterSet.letters.inverted).joined(separator: " ")
    let over = element(e, kAXParentAttribute).map { tidy(text($0, kAXDescriptionAttribute), 60) } ?? ""
    let both = tidy(over + " " + unit, 120)
    if !both.isEmpty { return both }
  }
  if k != "text" && k != "search" { let w = tidy(words(e), 120); if !w.isEmpty { return w } }
  return tidy(text(e, kAXHelpAttribute), 120)
}
let moment: DateFormatter = { let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd HH:mm"; return f }()
func isSecret(_ e: AXUIElement) -> Bool { text(e, kAXSubroleAttribute) == "AXSecureTextField" }
func value(_ e: AXUIElement) -> String {
  if isSecret(e) { return text(e, kAXValueAttribute).isEmpty ? "" : "(hidden)" }
  let v = get(e, kAXValueAttribute)
  if let d = v as? Date { return moment.string(from: d) }
  switch kind(e) {
  case "tick", "switch", "radio": return (v as? NSNumber)?.intValue == 1 ? "yes" : ""
  default: return (v as? String) ?? (v as? NSNumber)?.stringValue ?? ""
  }
}

// MARK: which app, which window

func running(_ name: String) -> NSRunningApplication? {
  let mine = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }
  return mine.first { ($0.bundleURL?.deletingPathExtension().lastPathComponent ?? "") == name } ?? mine.first { $0.localizedName == name }
}
func window(_ app: AXUIElement) -> AXUIElement? {
  let all = (get(app, kAXWindowsAttribute) as? [AXUIElement]) ?? []
  // "An update is available" can wait, and is theirs to answer.
  let nag = { (w: AXUIElement) in text(w, "AXIdentifier") == "SUUpdateAlert" }
  // Acrobat floats empty windows of its own over the real one, and names those.
  let ghost = { (w: AXUIElement) in ["AXUnknown", ""].contains(text(w, kAXSubroleAttribute)) && children(w).isEmpty }
  for name in [kAXFocusedWindowAttribute, kAXMainWindowAttribute] {
    if let w = element(app, name), (!nag(w) && !ghost(w)) || all.count < 2 { return w }
  }
  return all.first { !nag($0) && !ghost($0) } ?? all.first { !nag($0) } ?? all.first
}
/// A document from a chat opens in the Mac's own preview, and WhatsApp shows
/// nothing of itself until that is closed. There is nothing in it to lose.
func closePreview(_ app: AXUIElement) {
  let looks = { ((get(app, kAXWindowsAttribute) as? [AXUIElement]) ?? []).filter { text($0, kAXSubroleAttribute) == "Quick Look" } }
  for w in looks() { if let b = element(w, kAXCloseButtonAttribute) { AXUIElementPerformAction(b, kAXPressAction as CFString) } }
  for _ in 0..<15 { if looks().isEmpty { break }; usleep(150_000) }
}
/// A sheet or dialog on top of the window is what needs answering first.
func front(_ w: AXUIElement) -> AXUIElement { children(w).first { text($0, kAXRoleAttribute) == "AXSheet" } ?? w }

/// Walk down from `root`, giving up politely on enormous windows.
/// False if it had to stop before the end.
/// Of a long table, only the rows that can be seen. There may be thousands.
var hidden = false
func shown(_ e: AXUIElement) -> [AXUIElement] {
  let role = text(e, kAXRoleAttribute)
  guard role == "AXTable" || role == "AXOutline", let rows = get(e, kAXVisibleRowsAttribute) as? [AXUIElement], !rows.isEmpty else { return children(e) }
  var all: CFIndex = 0
  AXUIElementGetAttributeValueCount(e, kAXRowsAttribute as CFString, &all)
  if all > rows.count { hidden = true }
  return rows
}
@discardableResult
func walk(_ root: AXUIElement, seconds: Double = 1.5, most: Int = 4000, seen: Bool = false, _ visit: (AXUIElement) -> Bool) -> Bool {
  let end = Date().addingTimeInterval(seconds)
  var line = [root], n = 0
  while let e = line.popLast() {
    if n >= most || Date() >= end { return false }
    n += 1
    if visit(e) { line.append(contentsOf: (seen ? shown(e) : children(e)).reversed()) }
  }
  return true
}

// MARK: numbers that stay put

struct Key: Hashable {
  let e: AXUIElement
  static func == (a: Key, b: Key) -> Bool { CFEqual(a.e, b.e) }
  func hash(into h: inout Hasher) { h.combine(CFHash(e)) }
}
var ids: [Key: Int] = [:], at: [Int: AXUIElement] = [:]
func number(_ e: AXUIElement) -> Int {
  if let n = ids[Key(e: e)] { return n }
  let n = at.count + 1
  ids[Key(e: e)] = n; at[n] = e
  return n
}

/// Only the chats that can be seen. Lists keep others above and below the window,
/// and WhatsApp keeps its whole list beneath the results of a search.
func inView(_ all: [(AXUIElement, String)], _ root: AXUIElement) -> [(AXUIElement, String)] {
  let w = frame(root)
  let bar = all.first { $0.1 == "search" }.map { frame($0.0).maxY } ?? w.minY
  let searching = clearer(root) != nil
  return all.filter { e, k in
    guard k == "chat" else { return true }
    let f = frame(e)
    if !w.contains(CGPoint(x: f.midX, y: f.midY)) || f.midY < bar { return false }
    return !searching || fromSearch(e)
  }
}
/// WhatsApp's button for ending a search, there only while one is open.
func clearer(_ root: AXUIElement) -> AXUIElement? {
  var found: AXUIElement?
  walk(root, seconds: 1) { x in if text(x, "AXIdentifier") == "TokenizedSearchBar_DeleteButton" { found = x }; return found == nil }
  return found
}
func fromSearch(_ e: AXUIElement) -> Bool {
  var x: AXUIElement? = e
  for _ in 0..<4 { if let y = x { if text(y, "AXIdentifier") == "ChatListSearchView_ChatResult" { return true }; x = element(y, kAXParentAttribute) } }
  return false
}

/// Whose chat is open in WhatsApp, from the button at its head.
func openChat(_ w: AXUIElement) -> String {
  var name = ""
  walk(w, seconds: 1.5) { x in if text(x, "AXIdentifier") == "NavigationBar_HeaderViewButton" { name = tidy(label(x), 80) }; return name.isEmpty }
  return name
}

func controls(in root: AXUIElement, max: Int, seen: Bool = false) -> [(AXUIElement, String)] {
  var out: [(AXUIElement, String)] = []
  walk(root, seconds: 3, most: 12000, seen: seen) { e in
    guard let k = kind(e) else { return true }
    let f = frame(e)
    if (get(e, kAXEnabledAttribute) as? Bool) == false || f.width < 2 || f.height < 2 { return k == "row" }
    // Table cells with nothing in them are only clutter.
    if k == "row", label(e).isEmpty { return true }
    out.append((e, k))
    return k == "row" || k == "text"
  }
  if out.contains(where: { $0.1 == "chat" }) { out = inView(out, root) }
  // Some apps make buttons of plain pictures and words, and call them neither.
  else if out.count < 40 {
    var more = 0
    walk(root, seconds: 0.5, most: 1500, seen: seen) { e in
      if kind(e) != nil { return false }
      guard more < 25, ["AXGroup", "AXImage", "AXStaticText"].contains(text(e, kAXRoleAttribute)) else { return true }
      var names: CFArray?
      AXUIElementCopyActionNames(e, &names)
      guard (names as? [String])?.contains(kAXPressAction) == true, !label(e).isEmpty else { return true }
      let f = frame(e)
      if f.width > 2, f.height > 2 { spots.insert(number(e)); out.append((e, "place")); more += 1 }
      return false
    }
  }
  if out.count <= max { return out }
  // A long sidebar must not crowd out the box to write in, or what is beside it.
  return out.enumerated().filter { i, o in o.1 == "text" || o.1 == "search" || i < max / 2 || i >= out.count - max / 2 }.map { $0.element }
}

func look(_ q: Dict) -> Dict {
  guard let a = running(q["app"] as? String ?? "") else { return ["failed": "that app is not open"] }
  let ax = AXUIElementCreateApplication(a.processIdentifier)
  AXUIElementSetMessagingTimeout(ax, 1.5)
  // Apps built on Chrome describe themselves only when asked to.
  let woke = AXUIElementSetAttributeValue(ax, "AXManualAccessibility" as CFString, kCFBooleanTrue) == .success
  // Spotify answers only to the older way of asking.
  let nudged = !woke && AXUIElementSetAttributeValue(ax, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue) == .success
  if q["front"] as? Bool != false { a.activate(); usleep(150_000) }
  guard let w = window(ax) else { return ["failed": "it has no window open"] }
  let root = front(w)
  hidden = false
  var found = controls(in: root, max: 90, seen: true)
  if (woke || nudged) && found.count < 6 { usleep(1_200_000); found = controls(in: root, max: 90, seen: true) }
  let items: [Dict] = found.map { e, k in
    var o: Dict = ["n": number(e), "k": k, "l": label(e)]
    let v = tidy(value(e), 160)
    if !v.isEmpty && !["button", "tab", "link", "row", "place"].contains(k) { o["v"] = v }
    if k == "media" { o["m"] = media(e); o["l"] = tidy(text(e, kAXDescriptionAttribute), 260); o["v"] = nil }
    if k == "row", (get(e, kAXSelectedAttribute) as? Bool) == true { o["v"] = "selected" }
    return o
  }
  var body = "", limit = q["text"] as? Int ?? 1500
  if limit > 8000 { limit = 8000 }
  walk(root, seconds: 1, seen: true) { e in
    if body.count > limit { return false }
    let r = text(e, kAXRoleAttribute)
    if r == "AXStaticText" || r == "AXButton", text(e, "AXIdentifier") == bubble { body += tidy(text(e, kAXDescriptionAttribute), 600) + "\n"; return false }
    if r == "AXStaticText" || r == "AXHeading" { let v = text(e, kAXValueAttribute); let t = v.isEmpty ? text(e, kAXTitleAttribute) : v; if !t.isEmpty { body += t + "\n" } }
    return kind(e) == nil || kind(e) == "row"
  }
  return ["title": tidy(text(w, kAXTitleAttribute), 120), "url": q["app"] as? String ?? "", "modal": !CFEqual(root, w), "more": hidden, "items": items, "text": String(body.prefix(limit))]
}

/// Search results with the address each one links to, in the order shown.
func results(_ q: Dict) -> Dict {
  guard let a = running(q["app"] as? String ?? "") else { return ["failed": "that app is not open"] }
  let ax = AXUIElementCreateApplication(a.processIdentifier)
  AXUIElementSetMessagingTimeout(ax, 1.5)
  AXUIElementSetAttributeValue(ax, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
  guard let w = window(ax) else { return ["failed": "it has no window open"] }
  let want = "/\(q["kind"] as? String ?? "track")/"
  var title = "", found: [[String: String]] = [], seen = Set<String>()
  walk(w, seconds: 3, most: 20000) { e in
    let r = text(e, kAXRoleAttribute)
    // The window's title names the song that is playing, so ask the search box.
    if title.isEmpty, r == "AXComboBox" || text(e, kAXSubroleAttribute) == "AXSearchField" { title = tidy(text(e, kAXValueAttribute), 200) }
    if r == "AXLink", let u = (get(e, "AXURL") as? URL)?.absoluteString {
      let id = u.components(separatedBy: "/").last?.components(separatedBy: "?").first ?? ""
      if u.contains(want), !label(e).isEmpty, seen.insert(id).inserted { found.append(["id": id, "title": label(e)]) }
      else if u.contains("/artist/"), !found.isEmpty, found[found.count - 1]["by"] == nil { found[found.count - 1]["by"] = label(e) }
      return false
    }
    return found.count < 25
  }
  return ["asked": title, "found": found]
}

func facts(_ n: Int) -> Dict {
  guard let e = at[n] else { return ["gone": true] }
  var pid: pid_t = 0
  guard AXUIElementGetPid(e, &pid) == .success, let k = kind(e) ?? (spots.contains(n) ? "spot" : nil), let a = NSRunningApplication(processIdentifier: pid) else { return ["gone": true] }
  let app = AXUIElementCreateApplication(pid)
  let w = element(e, kAXWindowAttribute) ?? window(app)
  var fields: [[String]] = [], secretFilled = false, chat = "", whole = true, waiting = false
  if let w {
    // The message box marks the chat's own column. A Send button may sit far to
    // the right of the name, so measure from the box beside it.
    var mine = frame(e)
    if k != "text" {
      let row = mine
      walk(front(w), seconds: 0.4) { x in
        let f = frame(x)
        if kind(x) == "text", abs(f.midY - row.midY) < 60, f.midX < row.midX { mine = f }
        return kind(x) == nil
      }
    }
    var best = CGFloat.infinity, picked = ""
    let own = [tidy(text(w, kAXTitleAttribute), 80), a.localizedName ?? ""]
    let claude = a.localizedName == "Claude"
    whole = walk(claude ? w : front(w), seconds: claude ? 4 : 0.8, most: claude ? 20000 : 4000) { x in
      let r = text(x, kAXRoleAttribute), kx = kind(x)
      if isSecret(x), !text(x, kAXValueAttribute).isEmpty { secretFilled = true }
      if kx == "text", fields.count < 25 { let v = value(x); if !v.isEmpty { fields.append([label(x).isEmpty ? "Text" : label(x), String(v.prefix(4000))]) } }
      // Who a chat is with is written at the top of its own column.
      if r == "AXStaticText" || r == "AXHeading" {
        let f = frame(x), t = tidy(text(x, kAXValueAttribute).isEmpty ? text(x, kAXTitleAttribute) : text(x, kAXValueAttribute), 80)
        if !t.isEmpty, !own.contains(t), f.midX >= mine.minX - 60, f.minY < mine.minY - 40, f.minY < best { best = f.minY; chat = t }
      }
      if picked.isEmpty, kx == "row" || kx == "chat", (get(x, kAXSelectedAttribute) as? Bool) == true { picked = tidy(label(x), 80) }
      if claude, kx == "button" || kx == "row" || kx == "link", label(x).range(of: "^(always )?(allow|deny|approve|reject|accept)\\b", options: [.regularExpression, .caseInsensitive]) != nil { waiting = true }
      return claude || kx == nil || kx == "row"
    }
    if a.bundleURL?.lastPathComponent == "WhatsApp.app" { chat = openChat(w) }
    // The name at the top and the chat picked in the list should agree. Where
    // they do not, show both rather than choose.
    if chat.isEmpty { chat = picked } else if !picked.isEmpty, !picked.contains(chat), !chat.contains(picked) { chat = "\(chat) (picked in the list: \(picked))" }
  }
  let f = frame(e)
  return ["host": a.bundleURL?.deletingPathExtension().lastPathComponent ?? a.localizedName ?? "", "path": w.map { tidy(text($0, kAXTitleAttribute), 120) } ?? "", "kind": leaves(e) ? "back" : k, "media": k == "media" ? media(e) ?? "" : "", "href": k == "media" ? address(e) ?? "" : "", "label": k == "media" ? tidy(text(e, kAXDescriptionAttribute), 400) : label(e), "name": "", "secret": isSecret(e),
    "value": String(value(e).prefix(4000)), "dialog": w.map { ["AXDialog", "AXSystemDialog", "AXSheet"].contains(text($0, kAXSubroleAttribute)) || isOn($0, kAXModalAttribute) } ?? false, "chat": chat, "waiting": waiting || !whole, "long": text(e, kAXRoleAttribute) == "AXTextArea",
    "form": ["fields": fields, "secretFilled": secretFilled, "search": false, "canSubmit": false], "x": f.midX, "y": f.midY]
}

// MARK: doing

func owner(_ e: AXUIElement) -> pid_t { var p: pid_t = 0; AXUIElementGetPid(e, &p); return p }
func bring(_ e: AXUIElement) {
  NSRunningApplication(processIdentifier: owner(e))?.activate()
  if let w = element(e, kAXWindowAttribute) { AXUIElementPerformAction(w, kAXRaiseAction as CFString) }
  usleep(180_000)
}
func inFront(_ e: AXUIElement) -> Bool { NSWorkspace.shared.frontmostApplication?.processIdentifier == owner(e) }

func topmost(at p: CGPoint) -> pid_t? {
  let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [Dict] ?? []
  // Ask macOS who would get a click there. Grammarly and its like lay clear
  // sheets over other apps that clicks pass straight through.
  if let tall = NSScreen.screens.first?.frame.height {
    let hit = NSWindow.windowNumber(at: NSPoint(x: p.x, y: tall - p.y), belowWindowWithWindowNumber: 0)
    if hit > 0, let w = all.first(where: { $0[kCGWindowNumber as String] as? Int == hit }) { return (w[kCGWindowOwnerPID as String] as? Int).map { pid_t($0) } }
  }
  for w in all where w[kCGWindowOwnerName as String] as? String != "Window Server" {  // front to back
    guard let b = w[kCGWindowBounds as String], let r = CGRect(dictionaryRepresentation: b as! CFDictionary), r.contains(p), (w[kCGWindowAlpha as String] as? Double ?? 1) > 0 else { continue }
    return (w[kCGWindowOwnerPID as String] as? Int).map { pid_t($0) }
  }
  return nil
}

/// Whose window is in the way, by name, so that they can be told.
func covered(_ p: CGPoint) -> String {
  guard let pid = topmost(at: p) else { return "nothing can be clicked there" }
  return "\(NSRunningApplication(processIdentifier: pid)?.localizedName ?? "another app") is in front of it there; move that aside, or press it by its number"
}

func click(_ e: AXUIElement, times: Int) -> String? {
  bring(e)
  guard inFront(e) else { return "that app would not come to the front" }
  let f = frame(e), p = CGPoint(x: f.midX, y: f.midY)
  // Something may be lying on top of it. Press only what is really there.
  var hit: AXUIElement?
  AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(p.x), Float(p.y), &hit)
  // Telegram never answers that, so ask macOS whose window is on top there.
  guard hit.map({ owner($0) == owner(e) }) ?? (topmost(at: p) == owner(e)) else { return covered(p) }
  if let w = element(e, kAXWindowAttribute), !frame(w).contains(p) { return "it is scrolled out of sight; use find" }
  let was = CGEvent(source: nil)?.location
  for i in 1...times {
    for t in [CGEventType.leftMouseDown, .leftMouseUp] {
      let ev = CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: p, mouseButton: .left)
      ev?.setIntegerValueField(.mouseEventClickState, value: Int64(i)); ev?.post(tap: .cghidEventTap); usleep(25_000)
    }
  }
  if let was { CGWarpMouseCursorPosition(was) }
  return nil
}

func press(_ e: AXUIElement, double: Bool) -> String? {
  if kind(e) == "chat" {
    // Telegram takes a press and does nothing with it.
    let telegram = NSRunningApplication(processIdentifier: owner(e))?.bundleURL?.lastPathComponent == "Telegram.app"
    if telegram { return click(e, times: 1) }
    if let w = element(e, kAXWindowAttribute), NSRunningApplication(processIdentifier: owner(e))?.bundleURL?.lastPathComponent == "WhatsApp.app" {
      let want = label(e), archive = text(e, "AXIdentifier") == "ChatListView_archiveCell"
      var row = e
      if fromSearch(e) {
        guard let found = scrollTo(want, w).row else { return "it is in the search results but not in the list of chats, so it could not be opened" }
        row = found
      }
      let before = openChat(w)
      if AXUIElementPerformAction(row, kAXPressAction as CFString) != .success { return "it would not open" }
      if archive { return nil }
      // Say it is open only if its name is at the top. A chat called "Papa" is not
      // the group "Papa and the boys", so where the names only overlap, what is
      // open must at least have changed.
      for i in 0..<14 {
        usleep(200_000)
        let now = openChat(w)
        if same(now, want) { return nil }
        let x = bare(now).joined(), y = bare(want).joined()
        if now != before, !x.isEmpty, !y.isEmpty, x.hasPrefix(y) || y.hasPrefix(x), min(x.count, y.count) >= 10 { return nil }
        // Now and then the first press goes to a list still settling.
        if i == 6, let again = scrollTo(want, w).row { AXUIElementPerformAction(again, kAXPressAction as CFString) }
      }
      return "it was pressed, but the chat that is open is not that one"
    }
  } else if double { return click(e, times: 2) }
  var names: CFArray?
  AXUIElementCopyActionNames(e, &names)
  if ((names as? [String]) ?? []).contains(kAXPressAction) {
    if text(e, kAXRoleAttribute) == "AXMenuItem" { AXUIElementSetMessagingTimeout(e, 2) }
    let r = AXUIElementPerformAction(e, kAXPressAction as CFString)
    // An app that opens a dialog answers late; the press has still happened.
    guard r == .success || r == .cannotComplete else { return "it would not be pressed" }
    if kind(e) == "media", ["photo", "video"].contains(media(e) ?? ""), let w = element(e, kAXWindowAttribute) {
      for _ in 0..<12 { usleep(200_000); if viewing(w) { return nil } }
      return "it was pressed, but WhatsApp did not show it"
    }
    return nil
  }
  if kind(e) == "row", AXUIElementSetAttributeValue(e, kAXSelectedAttribute as CFString, kCFBooleanTrue) == .success { return nil }
  return click(e, times: 1)
}

func key(_ code: CGKeyCode, _ flags: CGEventFlags = [], to pid: pid_t) {
  for down in [true, false] { let k = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down); k?.flags = flags; k?.postToPid(pid); usleep(8_000) }
}
func type(_ words: String, to pid: pid_t) {
  var rest = Substring(words)
  while !rest.isEmpty {
    let bit = Array(String(rest.prefix(16)).utf16); rest = rest.dropFirst(16)
    for down in [true, false] { let k = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: down); k?.flags = []; k?.keyboardSetUnicodeString(stringLength: bit.count, unicodeString: bit); k?.postToPid(pid) }
    usleep(12_000)
  }
}
func focused(_ e: AXUIElement) -> Bool {
  bring(e)
  AXUIElementSetAttributeValue(e, kAXFocusedAttribute as CFString, kCFBooleanTrue); usleep(80_000)
  return holds(e)
}
/// Would the keyboard reach it now?
func holds(_ e: AXUIElement) -> Bool {
  guard inFront(e), let now = element(AXUIElementCreateApplication(owner(e)), kAXFocusedUIElementAttribute) else { return false }
  if CFEqual(now, e) { return true }
  var p: AXUIElement? = now
  for _ in 0..<6 { p = p.flatMap { element($0, kAXParentAttribute) }; if let p, CFEqual(p, e) { return true } }
  return false
}

/// The first number in what it says: "16 minutes", "0.5", "-3".
func figure(_ s: String) -> Double? {
  s.range(of: "-?[0-9]+(?:[.][0-9]+)?", options: .regularExpression).flatMap { Double(s[$0]) }
}
/// Put a dial at a number. Apps differ in how they take one, and some, Clock
/// among them, answer "done" to a way they ignore. So each way is tried in turn,
/// and only what the dial then says counts.
func turnDial(_ e: AXUIElement, _ new: String) -> String? {
  guard let want = figure(new) else { return "a dial takes a number" }
  let now = { figure(value(e)) }, there = { () -> Bool in now().map { abs($0 - want) < 0.011 * max(1, abs(want)) } ?? false }
  let settled = { (ms: Int) -> Bool in for _ in 0..<(ms / 40) { if there() { return true }; usleep(40_000) }; return there() }
  if there() { return nil }
  let low = (get(e, kAXMinValueAttribute) as? NSNumber)?.doubleValue, high = (get(e, kAXMaxValueAttribute) as? NSNumber)?.doubleValue
  let real = low != nil && high != nil && high! > low!
  if real, want < low! || want > high! { return "it goes from \(low!) to \(high!)" }
  // Told outright.
  if get(e, kAXValueAttribute) is NSNumber, AXUIElementSetAttributeValue(e, kAXValueAttribute as CFString, want as CFNumber) == .success, settled(250) { return nil }
  // Clicked and typed into, as a hand does. On a real slider a click would move it.
  if !real, click(e, times: 1) == nil {
    for _ in 0..<8 where !holds(e) { usleep(40_000) }
    if holds(e), !IsSecureEventInputEnabled() {
      type(want == want.rounded() ? String(Int(want)) : String(want), to: owner(e))
      if settled(900) { return nil }
    }
  }
  // One step at a time, for as long as each brings it nearer.
  let end = Date().addingTimeInterval(6)
  while let was = now(), Date() < end {
    AXUIElementPerformAction(e, (was < want ? kAXIncrementAction : kAXDecrementAction) as CFString)
    for _ in 0..<10 where now() == was { usleep(30_000) }
    if there() { return nil }
    guard let n = now(), abs(n - want) < abs(was - want) else { break }
  }
  return "it is at “\(tidy(value(e), 40))” and would not go to \(new)"
}

/// "07:30", "2027-01-05" or both. What is not said stays as it is.
func setDate(_ e: AXUIElement, _ new: String) -> String? {
  let part = { (p: String) in new.range(of: p, options: .regularExpression).map { String(new[$0]) } }
  let day = part("[0-9]{4}-[0-9]{2}-[0-9]{2}"), hour = part("[0-9]{1,2}:[0-9]{2}")
  guard day != nil || hour != nil else { return "a date is written like 2027-01-05, a time like 07:30, on the 24-hour clock" }
  let was = value(e).components(separatedBy: " ")
  guard was.count == 2, let d = moment.date(from: "\(day ?? was[0]) \(hour ?? was[1])") else { return "that is not a date or time" }
  AXUIElementSetAttributeValue(e, kAXValueAttribute as CFString, d as CFDate)
  for _ in 0..<10 { if value(e) == moment.string(from: d) { return nil }; usleep(40_000) }
  return "it is at \(value(e)) and would not change; click the part to change and type it"
}

func fill(_ e: AXUIElement, _ new: String) -> String? {
  if kind(e) == "date" { return setDate(e, new) }
  if isSecret(e) { return "that is a password box" }
  if kind(e) == "dial" { return turnDial(e, new) }
  if kind(e) == "choice" {
    guard press(e, double: false) == nil else { return "the list would not open" }
    usleep(250_000)
    var pick: AXUIElement?
    walk(e, seconds: 1) { x in if pick == nil, text(x, kAXRoleAttribute) == "AXMenuItem", label(x).lowercased() == new.lowercased() { pick = x }; return true }
    guard let pick else { key(53, to: owner(e)); return "there is no such choice" }
    return AXUIElementPerformAction(pick, kAXPressAction as CFString) == .success ? nil : "it would not be chosen"
  }
  // Typing comes first: many apps show words placed straight into a box but
  // never notice them, and then send nothing.
  let area = text(e, kAXRoleAttribute) == "AXTextArea"
  // Return in a one-line box would submit it, so it gets a space instead.
  let new = area ? new : new.components(separatedBy: .newlines).joined(separator: " ")
  let plain = { (s: String) in s.trimmingCharacters(in: .whitespacesAndNewlines) }
  let landed = { plain(value(e)) == plain(new) }
  let place = { () -> Bool in
    var can: DarwinBoolean = false
    AXUIElementIsAttributeSettable(e, kAXValueAttribute as CFString, &can)
    guard can.boolValue, AXUIElementSetAttributeValue(e, kAXValueAttribute as CFString, new as CFString) == .success else { return false }
    usleep(60_000)
    return landed()
  }
  if area, new.contains("\n") || new.count > 1500, place() { return nil }
  guard focused(e) else { return place() ? nil : "that box would not take the cursor" }
  let pid = owner(e)
  key(0, .maskCommand, to: pid)  // select what is there, to be replaced
  for (i, line) in new.components(separatedBy: "\n").enumerated() {
    // Shift with it: Return alone would send the message in most chats.
    if i > 0 { key(36, .maskShift, to: pid) }
    type(line, to: pid)
  }
  if new.isEmpty { key(51, to: pid) }
  usleep(150_000)
  if landed() || place() { return nil }
  // Some boxes never say what is in them. Only a wrong answer is a failure.
  return plain(value(e)).isEmpty ? nil : "the words did not go in properly; look before going on"
}

func bare(_ s: String) -> [String] {
  s.lowercased().folding(options: .diacriticInsensitive, locale: nil).components(separatedBy: CharacterSet.alphanumerics.inverted).filter { !$0.isEmpty }
}
/// Is a picture filling WhatsApp's window? The chats are not there until it goes.
func viewing(_ w: AXUIElement) -> Bool {
  var yes = false
  walk(w, seconds: 1.5) { x in if text(x, "AXIdentifier").hasPrefix("MediaBrowser_") { yes = true }; return !yes }
  return yes
}
/// "Done" on an open picture only puts it away.
func leaves(_ e: AXUIElement) -> Bool {
  guard ["Done", "Back"].contains(label(e)), owner(e) == running("WhatsApp")?.processIdentifier, let w = element(e, kAXWindowAttribute) else { return false }
  return viewing(w)
}
/// Goes back from a photo, a document or a chat's details to the chats. Where
/// something is being edited, with a Cancel, it is theirs and is left as it is.
func leaveViewer(_ w: AXUIElement) {
  for _ in 0..<7 {
    var there = false, editing = false, back: AXUIElement?, done: AXUIElement?
    walk(w, seconds: 2) { x in
      let id = text(x, "AXIdentifier")
      if id == "ChatListView_TableView" { there = true; return false }
      if id == "BackButton" { back = x }
      if text(x, kAXRoleAttribute) == "AXButton", text(x, kAXSubroleAttribute) != "AXCloseButton" {
        let l = label(x)
        if l == "Cancel" { editing = true }
        if done == nil, ["Back", "Done", "Close"].contains(l) { done = x }
      }
      return true
    }
    if there || editing { return }
    // Nothing at all yet: it is still being drawn after a preview was closed.
    guard let out = back ?? done else { usleep(350_000); continue }
    AXUIElementPerformAction(out, kAXPressAction as CFString)
    usleep(900_000)
  }
}

/// The latest photo, video, document or link in the open chat, or one further
/// back, brought within reach. It is only found here; opening is judged apart.
func item(_ q: Dict) -> Dict {
  guard q["app"] as? String == "WhatsApp", let a = running("WhatsApp") else { return ["failed": "item is only for WhatsApp; in other apps press what app_look shows"] }
  let ax = AXUIElementCreateApplication(a.processIdentifier)
  AXUIElementSetMessagingTimeout(ax, 1.5)
  if a.bundleURL?.lastPathComponent == "WhatsApp.app" { closePreview(ax) }
  a.activate(); usleep(150_000)
  guard let w = window(ax) else { return ["failed": "it has no window open"] }
  leaveViewer(w)
  let want = q["media"] as? String ?? "any", nth = max(1, min(30, q["nth"] as? Int ?? 1))
  if !["any", "photo", "video", "document", "link"].contains(want) { return ["failed": "value must be photo, video, document, link or any"] }
  func cells() -> [AXUIElement] {
    var table: AXUIElement?
    walk(w, seconds: 2) { x in if text(x, "AXIdentifier") == "ChatMessagesTableView" { table = x }; return table == nil }
    return (table.map { children($0) } ?? []).filter { text($0, "AXIdentifier") == bubble }.sorted { frame($0).minY > frame($1).minY }
  }
  let sign = { (c: [AXUIElement]) in c.map { "\(text($0, kAXDescriptionAttribute).prefix(40))\(Int(frame($0).minY))" }.joined() }
  let end = Date().addingTimeInterval(26)
  // A chat just opened fills in a little late, so the end is the end only when
  // it has stayed the same for a few looks.
  var last = "", still = 0
  while Date() < end, still < 3 {
    let c = cells(), now = sign(c)
    still = now == last ? still + 1 : 0
    last = now
    if let low = c.first { AXUIElementPerformAction(low, "AXScrollDownByPage" as CFString) }
    usleep(200_000)
  }
  // Pictures sent together read exactly alike, so count how many alike are seen
  // at once rather than taking them for the same one.
  var counted: [String: Int] = [:], total = 0
  last = ""
  still = 0
  while Date() < end {
    let c = cells(), now = sign(c)
    if c.isEmpty { return ["failed": "no chat is open"] }
    still = now == last ? still + 1 : 0
    if still >= 3 { break }
    last = now
    var here: [String: Int] = [:]
    for x in c {
      guard let m = media(x), want == "any" || m == want else { continue }
      let key = text(x, kAXDescriptionAttribute) + "\(Int(frame(x).height))"
      here[key, default: 0] += 1
      if here[key]! > counted[key, default: 0] { counted[key] = here[key]!; total += 1
        if total == nth {
          // Rows are used again for other messages as the list moves. Let it come
          // to rest, then be sure this one still holds what was found.
          usleep(400_000)
          let was = text(x, kAXDescriptionAttribute), y = frame(x).minY
          usleep(150_000)
          if media(x) == m, text(x, kAXDescriptionAttribute) == was, key.hasPrefix(was), abs(frame(x).minY - y) < 2 { return ["ok": true, "n": number(x), "m": m, "l": tidy(was, 400)] }
          return ["failed": "the chat moved while it was being read; try once more"]
        }
      }
    }
    AXUIElementPerformAction(c.last!, "AXScrollUpByPage" as CFString); usleep(350_000)
  }
  let what = want == "any" ? "photo, video, document or link" : want
  return ["failed": total == 0 ? "there is no \(what) in this chat, as far back as could be read" : "there are only \(total) of those, as far back as could be read"]
}

/// Is this chat the one they named? "The family group" may be called "Family".
func fits(_ chat: String, _ name: String) -> Bool {
  let said = bare(name), few = said.filter { !["the", "my", "group", "chat"].contains($0) }
  let want = few.isEmpty ? said : few, has = bare(chat)
  return want.allSatisfy { x in has.contains { $0.hasPrefix(x) } } || (want.joined().count > 3 && has.joined().contains(want.joined()))
}
/// The chats WhatsApp has drawn, straight from its list: reading the whole window
/// at every step of a long scroll takes far too long.
func rows(_ table: AXUIElement) -> [(AXUIElement, String)] {
  children(table).filter { text($0, kAXRoleAttribute) == "AXButton" }.map { ($0, label($0)) }.filter { !$0.1.isEmpty }
}
func same(_ a: String, _ b: String) -> Bool { let x = bare(a), y = bare(b); return x.isEmpty ? a == b : x == y }

/// Go down WhatsApp's own list to a chat. Its search finds chats too, but nothing
/// we can do opens one from there. The names that fit, if it is not plain which.
func scrollTo(_ name: String, _ w: AXUIElement) -> (row: AXUIElement?, name: String, others: [String]) {
  leaveViewer(w)
  if let c = clearer(w) { AXUIElementPerformAction(c, kAXPressAction as CFString); usleep(600_000) }
  var table: AXUIElement?
  walk(w, seconds: 2) { x in if text(x, "AXIdentifier") == "ChatListView_TableView" { table = x }; return table == nil }
  guard let table, !bare(name).isEmpty || !name.isEmpty else { return (nil, "", []) }
  let end = Date().addingTimeInterval(25)
  var near: [String] = []
  func go(down: Bool, until stop: (String) -> Bool) -> AXUIElement? {
    var last = "", still = 0
    while Date() < end {
      let now = rows(table)
      for (_, l) in now where fits(l, name) && !near.contains(l) { near.append(l) }
      if now.contains(where: { stop($0.1) }) {
        usleep(250_000)  // rows are made anew as the list settles
        return rows(table).first { stop($0.1) }?.0
      }
      let seen = now.map { "\($0.1)\(Int(frame($0.0).minY))" }.joined()
      still = seen == last ? still + 1 : 0
      guard still < 3, let row = down ? now.last : now.first else { return nil }
      last = seen
      AXUIElementPerformAction(row.0, (down ? "AXScrollDownByPage" : "AXScrollUpByPage") as CFString)
      usleep(110_000)
    }
    return nil
  }
  let exact = { (l: String) in same(l, name) }
  if let r = go(down: false, until: exact) ?? go(down: true, until: exact) { return (r, name, []) }
  // Nothing by exactly that name. One that nearly is will do; several will not.
  guard near.count == 1 else { return (nil, "", near) }
  let only = near[0]
  return (go(down: false, until: { $0 == only }), only, [])
}

/// Open a chat by name, and say it is open only if its name is at the top.
func openChat(named name: String, app: String) -> Dict {
  guard let a = running(app) else { return ["failed": "that app is not open"] }
  let ax = AXUIElementCreateApplication(a.processIdentifier)
  AXUIElementSetMessagingTimeout(ax, 1.5)
  if a.bundleURL?.lastPathComponent == "WhatsApp.app" { closePreview(ax) }
  a.activate(); usleep(150_000)
  guard let w = window(ax) else { return ["failed": "it has no window open"] }
  let several = { (n: [String]) -> Dict in ["failed": "more than one could be meant: \(n.prefix(8).joined(separator: "; ")). Ask which"] }
  if a.bundleURL?.lastPathComponent != "WhatsApp.app" {
    let seen = controls(in: w, max: 400).filter { $0.1 == "chat" && fits(label($0.0), name) }.map { $0.0 }
    let whole = seen.filter { same(label($0), name) }
    guard let row = whole.first ?? (seen.count == 1 ? seen[0] : nil) else { return seen.isEmpty ? ["failed": "it is not in view; use find for it, then press it"] : several(seen.map { String(label($0).prefix(40)) }) }
    let l = label(row)
    return press(row, double: false).map { ["failed": $0] } ?? ["ok": true, "opened": String(l.prefix(60))]
  }
  leaveViewer(w)
  let up = openChat(w)
  if same(up, name) { return ["ok": true, "opened": up] }
  let hit = scrollTo(name, w)
  guard let row = hit.row else { return hit.others.isEmpty ? ["failed": "no chat by that name is in the list"] : several(hit.others) }
  return press(row, double: false).map { ["failed": $0] } ?? ["ok": true, "opened": hit.name]
}

/// Search the app the way a person would, with Command-F. The cursor has to land
/// in a search box: these words must never end up in a message.
func find(_ q: Dict) -> Dict {
  guard let a = running(q["app"] as? String ?? "") else { return ["failed": "that app is not open"] }
  let ax = AXUIElementCreateApplication(a.processIdentifier)
  if a.bundleURL?.lastPathComponent == "WhatsApp.app" { return ["failed": "use chat with the name instead"] }
  a.activate()
  if let w = window(ax) { AXUIElementPerformAction(w, kAXRaiseAction as CFString); AXUIElementSetAttributeValue(w, kAXMainAttribute as CFString, kCFBooleanTrue) }
  usleep(250_000)
  key(3, .maskCommand, to: a.processIdentifier)
  for _ in 0..<10 {
    usleep(150_000)
    let focus = element(ax, kAXFocusedUIElementAttribute)
    guard let box = focus else { continue }
    var named = label(box) + " " + text(box, kAXPlaceholderValueAttribute) + " " + text(box, "AXIdentifier")
    // Some name only what is around the box. Two steps up, no further.
    var up = element(box, kAXParentAttribute)
    for _ in 0..<2 { if let u = up { named += " " + text(u, "AXIdentifier"); for c in children(u).prefix(8) { named += " " + text(c, "AXIdentifier") }; up = element(u, kAXParentAttribute) } }
    named = named.lowercased()
    guard ["AXTextField", "AXTextArea", "AXComboBox"].contains(text(box, kAXRoleAttribute)), !named.contains("compos"), kind(box) == "search" || named.contains("search") else { continue }
    if let why = fill(box, q["value"] as? String ?? "") { return ["failed": why] }
    usleep(900_000)
    return ["ok": true]
  }
  return ["failed": "it has no search box that opens with Command-F"]
}

func actions(_ e: AXUIElement) -> [String] {
  var names: CFArray?
  AXUIElementCopyActionNames(e, &names)
  return (names as? [String]) ?? []
}
/// Everything in a window that scrolls: a list, a sidebar, a page. Most apps say
/// so outright. In apps brought over from the iPad, only the rows know.
func areas(_ w: AXUIElement) -> [(e: AXUIElement, native: Bool)] {
  var found: [(e: AXUIElement, native: Bool)] = []
  let pages = { (e: AXUIElement) in actions(e).contains { $0.hasPrefix("AXScrollUpBy") || $0.hasPrefix("AXScrollDownBy") } }
  walk(w, seconds: 2.5) { x in
    // Telegram has its bars beside its lists, belonging to neither.
    if text(x, kAXRoleAttribute) == "AXScrollBar", frame(x).height > 80, let up = element(x, kAXParentAttribute), text(up, kAXRoleAttribute) != "AXScrollArea" { if beside(x) != nil { found.append((x, true)) }; return false }
    let role = text(x, kAXRoleAttribute), f = frame(x)
    // Rows are what is scrolled, and there can be thousands.
    if ["AXRow", "AXCell", "AXColumn"].contains(role) { return false }
    guard f.width > 60, f.height > 80 else { return !["AXButton", "AXStaticText", "AXMenuButton"].contains(role) }
    if role == "AXScrollArea" { found.append((x, true)); return true }
    let id = text(x, "AXIdentifier")
    if id.hasSuffix("TableView") || ["AXGroup", "AXTable", "AXList", "AXOutline", "AXCollection"].contains(role), !found.contains(where: { $0.native && frame($0.e) == f }) {
      let kids = children(x)
      if kids.prefix(4).contains(where: pages) {
        // The box around a list says the same as the list. It is the list that moves.
        if kids.prefix(8).contains(where: { frame($0).height > 80 && children($0).prefix(4).contains(where: pages) }) { return true }
        found.append((x, false)); return false
      }
    }
    return true
  }
  return found
}
/// Where it stands now, to tell whether it moved.
func standing(_ a: (e: AXUIElement, native: Bool)) -> String {
  if a.native, let bar = bar(a.e), let v = get(bar, kAXValueAttribute) as? NSNumber { return String(format: "%.5f", v.doubleValue) + "/\(Int(contents(a.e).height))" }
  var s = "", n = 0
  if !a.native {
    let kids = children(a.e)
    return "\(kids.count)" + (kids.prefix(3) + kids.suffix(3)).map { "\(text($0, kAXDescriptionAttribute).prefix(24))\(Int(frame($0).minY))" }.joined()
  }
  walk(text(a.e, kAXRoleAttribute) == "AXScrollBar" ? beside(a.e) ?? a.e : a.e, seconds: 0.4, most: 160) { x in
    let l = text(x, kAXDescriptionAttribute) + text(x, kAXTitleAttribute) + text(x, kAXValueAttribute)
    if !l.isEmpty { s += "\(l.prefix(24))\(Int(frame(x).minY));"; n += 1 }
    return n < 40
  }
  return s
}
func bar(_ area: AXUIElement) -> AXUIElement? { text(area, kAXRoleAttribute) == "AXScrollBar" ? area : element(area, kAXVerticalScrollBarAttribute) }
/// The list a loose scroll bar stands at the right of.
func beside(_ bar: AXUIElement) -> AXUIElement? {
  guard let up = element(bar, kAXParentAttribute) else { return nil }
  let b = frame(bar)
  return children(up).filter { let f = frame($0); return !CFEqual($0, bar) && f.height > 80 && f.minX < b.minX && abs(f.maxX - b.maxX) < 30 && text($0, kAXRoleAttribute) == "AXList" }.min { frame($0).width < frame($1).width }
}
/// As much of it as is on the screen.
func box(_ area: AXUIElement) -> CGRect {
  guard text(area, kAXRoleAttribute) == "AXScrollBar", let list = beside(area) else { return frame(area) }
  let b = frame(area), l = frame(list)
  return CGRect(x: l.minX, y: b.minY, width: l.width, height: b.height)
}
func contents(_ area: AXUIElement) -> CGRect {
  if text(area, kAXRoleAttribute) == "AXScrollBar" { return beside(area).map { frame($0) } ?? .zero }
  return  ((get(area, kAXContentsAttribute) as? [AXUIElement])?.first ?? children(area).first).map { frame($0) } ?? .zero
}
func wheel(_ area: AXUIElement, _ points: Int32) -> String? {
  bring(area)
  guard inFront(area) else { return "that app would not come to the front" }
  let f = box(area), p = CGPoint(x: f.midX, y: f.midY)
  guard topmost(at: p) == owner(area) else { return "something else is in front of it" }
  let was = CGEvent(source: nil)?.location
  CGWarpMouseCursorPosition(p)
  for _ in 0..<4 {
    let ev = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: points / 4, wheel2: 0, wheel3: 0)
    ev?.location = p; ev?.post(tap: .cghidEventTap); usleep(15_000)
  }
  if let was { CGWarpMouseCursorPosition(was) }
  return nil
}
/// Turn the wheel at a place, down the page and across it, in small steps as a hand does.
func spin(_ p: CGPoint, _ down: CGFloat, _ across: CGFloat) {
  let was = CGEvent(source: nil)?.location
  CGWarpMouseCursorPosition(p); usleep(20_000)
  let n = max(4, min(40, Int(max(abs(down), abs(across)) / 120)))
  for _ in 0..<n {
    let ev = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: Int32(down) / Int32(n), wheel2: Int32(across) / Int32(n), wheel3: 0)
    ev?.location = p; ev?.post(tap: .cghidEventTap); usleep(8_000)
  }
  usleep(60_000)
  if let was { CGWarpMouseCursorPosition(was) }
}
/// Which way a turn of the wheel goes differs with the user's settings and with
/// the app. A small turn shows it: what is on the page goes down as the view goes up.
var turned: [pid_t: Int32] = [:]
func turn(_ a: (e: AXUIElement, native: Bool), up: Bool, by points: CGFloat) -> String? {
  let size = Int32(min(points, 60_000)), ahead: Int32 = up ? 1 : -1
  if turned[owner(a.e)] == nil {
    func places() -> [String: Int] {
      var all: [String: Int] = [:]
      walk(text(a.e, kAXRoleAttribute) == "AXScrollBar" ? beside(a.e) ?? a.e : a.e, seconds: 0.3, most: 200) { x in
        let l = text(x, kAXDescriptionAttribute) + text(x, kAXTitleAttribute) + text(x, kAXValueAttribute)
        if !l.isEmpty, all[l] == nil { all[l] = Int(frame(x).minY) }
        return all.count < 60
      }
      return all
    }
    let was = places()
    if let why = wheel(a.e, ahead * 120) { return why }
    usleep(300_000)
    let went = places().compactMap { l, y in was[l].map { y - $0 } }.filter { $0 != 0 }.sorted()
    if !went.isEmpty { turned[owner(a.e)] = (went[went.count / 2] > 0) == up ? 1 : -1 }
  }
  return wheel(a.e, ahead * size * (turned[owner(a.e)] ?? 1))
}
/// Move once, by about a window's height, or all the way where that can be asked.
func move(_ a: (e: AXUIElement, native: Bool), up: Bool, whole: Bool) -> String? {
  if a.native {
    if let bar = bar(a.e), let v = (get(bar, kAXValueAttribute) as? NSNumber)?.doubleValue {
      let h = box(a.e).height, beyond = contents(a.e).height - h
      if whole || beyond > 0 {
        let to = whole ? (up ? 0 : 1) : max(0, min(1, v + (up ? -1 : 1) * Double(h * 0.85 / max(beyond, 1))))
        if AXUIElementSetAttributeValue(bar, kAXValueAttribute as CFString, NSNumber(value: to)) == .success { usleep(120_000); if abs(((get(bar, kAXValueAttribute) as? NSNumber)?.doubleValue ?? v) - to) < 0.02 { return nil } }
      }
    }
  } else {
    let want = up ? "AXScrollUpByPage" : "AXScrollDownByPage", all = children(a.e)
    for row in (up ? all : all.reversed()).prefix(4) where actions(row).contains(want) {
      if AXUIElementPerformAction(row, want as CFString) == .success { return nil }
    }
  }
  return turn(a, up: up, by: box(a.e).height * (whole ? 20 : 0.85))
}
func scroll(_ q: Dict) -> Dict {
  guard let app = running(q["app"] as? String ?? "") else { return ["failed": "that app is not open"] }
  let ax = AXUIElementCreateApplication(app.processIdentifier)
  AXUIElementSetMessagingTimeout(ax, 1.5)
  app.activate(); usleep(150_000)
  let to = q["to"] as? String ?? "down", place = q["place"] as? String ?? "", times = max(1, min(20, q["times"] as? Int ?? 1))
  let up = to == "up" || to == "top", whole = to == "top" || to == "bottom"
  let whatsapp = app.bundleURL?.lastPathComponent == "WhatsApp.app"
  if whatsapp, place == "side" { closePreview(ax) }
  guard let w = window(ax) else { return ["failed": "it has no window open"] }
  if whatsapp, place == "side" { leaveViewer(w) }
  let all = areas(front(w))
  // Acrobat and its like say nothing about themselves. The wheel works all the same.
  let sideways = to == "left" || to == "right", part = CGFloat(q["part"] as? Double ?? 0.85)
  if all.isEmpty || sideways || q["x"] is Double {
    let f = frame(front(w)), p = CGPoint(x: f.minX + f.width * CGFloat(q["x"] as? Double ?? 50) / 100, y: f.minY + f.height * CGFloat(q["y"] as? Double ?? 50) / 100)
    guard inFront(w), topmost(at: p) == app.processIdentifier else { return ["failed": "something else is in front of it"] }
    let size = (sideways ? f.width : f.height) * (whole ? 12 : part)
    // "Natural" scrolling turns the wheel round, though not sideways. Where the app has shown which way it goes, that counts.
    let natural = UserDefaults.standard.object(forKey: "com.apple.swipescrolldirection") as? Bool ?? true
    let way: CGFloat = natural ? -1 : 1, ahead = (up ? 1 : -1) * way
    for _ in 0..<(whole ? 6 : times) {
      spin(p, sideways ? 0 : ahead * way * size * CGFloat(turned[app.processIdentifier] ?? Int32(way)), sideways ? (to == "left" ? 1 : -1) * size : 0)
      usleep(whole ? 90_000 : 160_000)
    }
    return ["ok": true, "what": "the window", "blind": true]
  }
  let size = { (a: (e: AXUIElement, native: Bool)) in box(a.e).width * box(a.e).height }
  let inner = { (l: [(e: AXUIElement, native: Bool)]) in l.min { size($0) < size($1) } }
  let largest = all.max { size($0) < size($1) }!
  var a = largest
  if let n = q["n"] as? Int {
    guard let e = at[n] else { return ["failed": "it has changed since you looked; look again"] }
    let f = frame(e)
    guard let over = inner(all.filter { box($0.e).contains(CGPoint(x: f.midX, y: f.midY)) }) ?? inner(all.filter { box($0.e).minX <= f.midX && f.midX <= box($0.e).maxX }) else { return ["failed": "that is not in anything that scrolls"] }
    a = over
  } else if place == "side" {
    // The list on the left that is taller than it is wide, or simply the leftmost.
    let named = all.first { text($0.e, "AXIdentifier") == "ChatListView_TableView" }
    let left = all.filter { box($0.e).midX < frame(w).midX && box($0.e).height > frame(w).height * 0.3 }.min { box($0.e).minX < box($1.e).minX }
    guard let side = named ?? left ?? (all.count == 1 ? all[0] : nil) else { return ["failed": "there is no sidebar or list on the left here"] }
    a = side
  } else if place == "list" {
    // Whichever has most in it: the notes, the files, the messages.
    a = all.first { text($0.e, "AXIdentifier") == "ChatListView_TableView" } ?? all.max { contents($0.e).height < contents($1.e).height }!
  } else if place == "main" {
    a = all.first { text($0.e, "AXIdentifier") == "ChatMessagesTableView" } ?? largest
  }
  let began = standing(a), end = Date().addingTimeInterval(20)
  if !whole, part != 0.85 {
    if let why = turn(a, up: up, by: box(a.e).height * part * CGFloat(times)) { return ["failed": why] }
    usleep(300_000)
    return ["ok": true, "what": "it", "moved": standing(a) != began, "reached": false]
  }
  var last = began, still = 0, went = 0, flicks = 0
  // A long list goes by in a flick or two. Paging then finds out if that is the
  // end, and does the whole of it where a flick is not possible.
  if whole, !a.native {
    for _ in 0..<12 {
      let was = standing(a)
      if turn(a, up: up, by: 60_000) != nil { break }
      usleep(300_000)
      flicks += 1
      if standing(a) == was { break }
    }
    last = standing(a)
  }
  while Date() < end, whole ? still < 3 : went < times {
    if let why = move(a, up: up, whole: whole) { return ["failed": why] }
    went += 1
    usleep(whole ? (a.native ? 130_000 : 70_000) : 260_000)
    let now = standing(a)
    still = now == last ? still + 1 : 0
    last = now
    if !whole, still >= 2 { break }
  }
  usleep(200_000)
  let f = box(a.e), id = text(a.e, "AXIdentifier")
  let what = id == "ChatListView_TableView" ? "the chat list" : id == "ChatMessagesTableView" ? "the messages" : f.midX < frame(w).midX && f.width < frame(w).width * 0.5 ? "the list on the left" : "the main part"
  return ["ok": true, "what": what, "moved": standing(a) != began, "reached": still >= 2, "others": all.count - 1]
}

/// "Go to page...", "Go To Page…" and "go to page" are one name.
func plainly(_ s: String) -> String { bare(s.replacingOccurrences(of: "&", with: " and ")).joined(separator: " ") }
func below(_ e: AXUIElement) -> [AXUIElement] {
  children(e).flatMap { text($0, kAXRoleAttribute) == "AXMenu" ? children($0) : [$0] }.filter { !text($0, kAXTitleAttribute).isEmpty }
}
/// Every choice in the menus, with the way to it. False if there was no time for all.
func choices(_ bar: AXUIElement, _ visit: (AXUIElement, [String]) -> Bool) -> Bool {
  let end = Date().addingTimeInterval(3)
  var line = below(bar).map { ($0, [text($0, kAXTitleAttribute)]) }
  while let (e, way) = line.popLast() {
    if Date() > end { return false }
    // Neither is the app's own, and both can be endless.
    if ["Services", "Open Recent"].contains(way.last!) { continue }
    let more = below(e)
    if more.isEmpty { if !visit(e, way) { return true } } else if way.count < 6 { line.append(contentsOf: more.map { ($0, way + [text($0, kAXTitleAttribute)]) }) }
  }
  return true
}
func menu(_ q: Dict) -> Dict {
  guard let a = running(q["app"] as? String ?? "") else { return ["failed": "that app is not open"] }
  let path = (q["path"] as? [String] ?? []).filter { !plainly($0).isEmpty }
  guard !path.isEmpty else { return ["failed": "menu needs the way to it in value, like “File > New Note”"] }
  // Behind another app, its menus can be out of date and its dialogs out of sight.
  if !a.isActive { a.activate(); _ = wait(1) { a.isActive }; usleep(150_000) }
  let ax = AXUIElementCreateApplication(a.processIdentifier)
  AXUIElementSetMessagingTimeout(ax, 2)
  guard let bar = element(ax, kAXMenuBarAttribute) else { return ["failed": "it has no menus"] }
  let off = { (e: AXUIElement) in (get(e, kAXEnabledAttribute) as? Bool) == false }
  var here = bar, way: [String] = []
  for (i, want) in path.enumerated() {
    let options = below(here)
    guard let next = options.first(where: { text($0, kAXTitleAttribute) == want }) ?? options.first(where: { plainly(text($0, kAXTitleAttribute)) == plainly(want) }) else {
      // Remembered from another version, perhaps. If only one choice anywhere has
      // that name, it is the one; it is judged by its own name all the same.
      var found: [(AXUIElement, [String])] = []
      let last = plainly(path.last!)
      let all = choices(bar) { e, w in if plainly(w.last!) == last { found.append((e, w)) }; return true }
      if all, found.count == 1 { here = found[0].0; way = found[0].1; break }
      if found.count > 1 { return ["failed": "there are several called that: " + found.prefix(8).map { $0.1.joined(separator: " > ") }.joined(separator: "; ")] }
      return ["failed": "there is no “\(want)”\(way.isEmpty ? "" : " in " + way.joined(separator: " > ")). There is: " + options.map { text($0, kAXTitleAttribute) }.joined(separator: ", ")]
    }
    if i > 0, off(next) { return ["failed": "“\(want)” is greyed out"] }
    here = next; way.append(text(next, kAXTitleAttribute))
  }
  if off(here) { return ["failed": "“\(way.last ?? "")” is greyed out"] }
  if way.count > 0, !below(here).isEmpty { return ["failed": "“\(way.last!)” opens more choices: " + below(here).map { text($0, kAXTitleAttribute) }.joined(separator: ", ")] }
  return ["n": number(here), "way": way.joined(separator: " > ")]
}

// MARK: cookie pop-ups

/// Press the button that accepts cookies on the page from `host` that is showing
/// in Chrome. Sees into frames that code in the page cannot.
func cookies(_ q: Dict) -> Dict {
  guard AXIsProcessTrusted() else { return ["failed": "accessibility not allowed"] }
  guard let a = running("Google Chrome"), let host = q["host"] as? String, !host.isEmpty,
    let yes = q["accept"] as? String, let soft = q["soft"] as? String, let about = q["about"] as? String else { return ["pressed": ""] }
  let ax = AXUIElementCreateApplication(a.processIdentifier)
  AXUIElementSetMessagingTimeout(ax, 1.5)
  let was = isOn(ax, "AXEnhancedUserInterface")
  if !was { set(ax, "AXEnhancedUserInterface", true) }
  defer { if !was { set(ax, "AXEnhancedUserInterface", false) } }
  let fits = { (s: String, r: String) in s.range(of: r, options: [.regularExpression, .caseInsensitive]) != nil }
  let bare = { (h: String) in h.hasPrefix("www.") ? String(h.dropFirst(4)) : h }
  let at = { (e: AXUIElement) -> String in bare((get(e, "AXURL") as? URL)?.host ?? "") }
  func said(_ e: AXUIElement) -> String {
    var t = ""
    walk(e, seconds: 0.5, most: 1500) { x in
      if ["AXStaticText", "AXHeading"].contains(text(x, kAXRoleAttribute)) { t += text(x, kAXValueAttribute) + text(x, kAXTitleAttribute) + " " }
      return t.count < 9000
    }
    return t
  }
  // Chrome describes a page only once asked, and takes a moment over it.
  for _ in 0..<6 {
    for w in windows(ax) {
      var page: AXUIElement?
      walk(w, seconds: 1) { e in
        if page != nil { return false }
        if text(e, kAXRoleAttribute) == "AXWebArea" { page = e; return false }
        return true
      }
      guard let page, at(page) == bare(host) || at(page).hasSuffix("." + bare(host)) || bare(host).hasSuffix("." + at(page)) && at(page).contains(".") else { continue }
      var found: [(e: AXUIElement, rank: Int)] = []
      walk(page, seconds: 2.5, most: 12000) { e in
        guard ["AXButton", "AXLink"].contains(text(e, kAXRoleAttribute)) else { return true }
        let l = label(e), strong = fits(l, yes)
        guard strong || fits(l, soft) else { return false }
        // What it stands in: its own frame, or the box around it.
        var p = element(e, kAXParentAttribute)
        for _ in 0..<14 {
          guard let q = p, !CFEqual(q, page) else { break }
          let frame = text(q, kAXRoleAttribute) == "AXWebArea"
          let dialog = text(q, kAXSubroleAttribute).hasPrefix("AXApplication") && text(q, kAXSubroleAttribute).hasSuffix("Dialog")
          let t = said(q)
          if t.count >= 9000 { break }
          if fits(t, about) {
            if frame || dialog || (strong && t.count < 3000 && fits(t, "\\bcookies?\\b")) { found.append((e, (fits(l, "\\b(all|everything)\\b") ? 0 : 2) + (strong ? 0 : 4))) }
            if frame || dialog || !strong { break }
          }
          if frame { break }
          p = element(q, kAXParentAttribute)
        }
        return false
      }
      if let best = found.min(by: { $0.rank < $1.rank }) {
        let l = label(best.e)
        return AXUIElementPerformAction(best.e, kAXPressAction as CFString) == .success ? ["pressed": l] : ["failed": "it would not be pressed"]
      }
    }
    usleep(350_000)
  }
  return ["pressed": ""]
}

// MARK: Chrome profiles

/// The windows Chrome has, by title, front first, and which profile its own
/// Profiles menu has ticked. With `raise`, brings that window forward.
/// Titles and menu names only: nothing in a page is read.
func profiles(_ q: Dict) -> Dict {
  guard AXIsProcessTrusted() else { return ["failed": "accessibility not allowed"] }
  guard let a = running("Google Chrome") else { return ["closed": true, "windows": [], "menu": []] }
  let ax = AXUIElementCreateApplication(a.processIdentifier)
  AXUIElementSetMessagingTimeout(ax, 2)
  let all = windows(ax)
  if let n = q["raise"] as? Int, all.indices.contains(n) {
    if isOn(all[n], kAXMinimizedAttribute) { set(all[n], kAXMinimizedAttribute, false); _ = wait(1.5) { !isOn(all[n], kAXMinimizedAttribute) } }
    set(all[n], kAXMainAttribute, true)
    AXUIElementPerformAction(all[n], kAXRaiseAction as CFString)
    a.activate()
    usleep(300_000)
  }
  var menu: [Dict] = []
  if let bar = element(ax, kAXMenuBarAttribute), let top = children(bar).first(where: { text($0, kAXTitleAttribute) == "Profiles" }), let list = children(top).first {
    menu = children(list).map { ["title": text($0, kAXTitleAttribute), "on": !text($0, "AXMenuItemMarkChar").isEmpty] }.filter { !($0["title"] as! String).isEmpty }
  }
  return ["windows": windows(ax).map { text($0, kAXTitleAttribute) }, "front": window(ax).map { text($0, kAXTitleAttribute) } ?? "", "menu": menu]
}

// MARK: which screen a window is on

/// Screens as windows see them: measured from the top left of the main one.
struct Screen { let id: Int, name: String, builtin: Bool, all: CGRect, room: CGRect }
func screens() -> [Screen] {
  let top = NSScreen.screens.first?.frame.maxY ?? 0
  let flip = { (r: CGRect) in CGRect(x: r.minX, y: top - r.maxY, width: r.width, height: r.height) }
  return NSScreen.screens.map { s in
    let id = (s.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.intValue ?? 0
    return Screen(id: id, name: s.localizedName, builtin: CGDisplayIsBuiltin(CGDirectDisplayID(id)) != 0, all: flip(s.frame), room: flip(s.visibleFrame))
  }
}
func home(_ f: CGRect, _ all: [Screen]) -> Screen? {
  let part = { (s: Screen) -> CGFloat in let r = s.all.intersection(f); return r.isNull ? 0 : r.width * r.height }
  return all.max { part($0) < part($1) }.flatMap { part($0) > 0 ? $0 : nil } ?? all.first
}
func windows(_ app: AXUIElement) -> [AXUIElement] {
  ((get(app, kAXWindowsAttribute) as? [AXUIElement]) ?? []).filter { text($0, kAXSubroleAttribute) == "AXStandardWindow" }
}
func owns(_ q: Dict) -> NSRunningApplication? {
  let name = q["app"] as? String ?? ""
  return name.isEmpty ? NSWorkspace.shared.frontmostApplication : running(name)
}
func seeScreens(_ q: Dict) -> Dict {
  let all = screens()
  var out: Dict = ["screens": all.map { ["id": $0.id, "name": $0.name, "builtin": $0.builtin, "x": $0.all.minX, "y": $0.all.minY, "w": $0.all.width, "h": $0.all.height] as Dict }]
  if let a = owns(q) {
    out["app"] = a.bundleURL?.deletingPathExtension().lastPathComponent ?? a.localizedName ?? ""
    if let w = window(AXUIElementCreateApplication(a.processIdentifier)) { out["on"] = home(frame(w), all)?.id }
  }
  return out
}
func set(_ w: AXUIElement, _ name: String, _ on: Bool) { AXUIElementSetAttributeValue(w, name as CFString, on ? kCFBooleanTrue : kCFBooleanFalse) }
func isOn(_ w: AXUIElement, _ name: String) -> Bool { (get(w, name) as? NSNumber)?.boolValue ?? false }
func wait(_ seconds: Double, _ ok: () -> Bool) -> Bool {
  let end = Date().addingTimeInterval(seconds)
  while Date() < end { if ok() { return true }; usleep(60_000) }
  return ok()
}
func put(_ w: AXUIElement, at p: CGPoint, size z: CGSize?) {
  var p = p
  if let v = AXValueCreate(.cgPoint, &p) { AXUIElementSetAttributeValue(w, kAXPositionAttribute as CFString, v) }
  if var z, let v = AXValueCreate(.cgSize, &z) { AXUIElementSetAttributeValue(w, kAXSizeAttribute as CFString, v) }
}
/// Move one window to a screen. Returns why not, or nil once it is really there.
func carry(_ w: AXUIElement, to: Screen, _ all: [Screen]) -> String? {
  if isOn(w, kAXMinimizedAttribute) { set(w, kAXMinimizedAttribute, false); _ = wait(1.5) { !isOn(w, kAXMinimizedAttribute) }; usleep(300_000) }
  let there = { home(frame(w), all)?.id == to.id }
  if there() { return nil }
  // A window filling the screen cannot be moved until it lets go of it.
  let full = isOn(w, "AXFullScreen")
  if full { set(w, "AXFullScreen", false); if !wait(4, { !isOn(w, "AXFullScreen") }) { return "it would not leave full screen" }; usleep(700_000) }
  let f = frame(w), from = (home(f, all) ?? to).room, room = to.room
  let filled = f.width >= from.width * 0.9 && f.height >= from.height * 0.88
  let size = filled ? room.size : CGSize(width: min(f.width, room.width), height: min(f.height, room.height))
  let share = { (mid: CGFloat, low: CGFloat, long: CGFloat) in long > 0 ? min(1, max(0, (mid - low) / long)) : 0.5 }
  let x = room.minX + share(f.midX, from.minX, from.width) * room.width - size.width / 2
  let y = room.minY + share(f.midY, from.minY, from.height) * room.height - size.height / 2
  let p = CGPoint(x: min(max(x, room.minX), room.maxX - size.width), y: min(max(y, room.minY), room.maxY - size.height))
  // Moved first, as a window may only grow to the screen it is on; then again,
  // as growing can shift it.
  for _ in 0..<3 {
    put(w, at: p, size: nil); usleep(120_000)
    put(w, at: p, size: size); usleep(120_000)
    put(w, at: p, size: nil)
    if wait(0.8, there) { break }
  }
  guard there() else { return "it would not move" }
  if full { set(w, "AXFullScreen", true); _ = wait(3) { isOn(w, "AXFullScreen") }; usleep(500_000); if !there() { return "it went back when it filled the screen" } }
  return nil
}
func place(_ q: Dict) -> Dict {
  guard AXIsProcessTrusted() else { return ["failed": "accessibility not allowed"] }
  guard let a = owns(q) else { return ["failed": "that app is not open"] }
  let all = screens()
  guard let to = all.first(where: { $0.id == q["to"] as? Int }) else { return ["failed": "that screen has gone"] }
  let ax = AXUIElementCreateApplication(a.processIdentifier)
  AXUIElementSetMessagingTimeout(ax, 3)
  // Just opened, it may not have a window yet.
  _ = wait(q["wait"] as? Double ?? 0.5) { window(ax) != nil }
  // A note over a window, such as Chrome's about an extension, is not the window.
  let these = q["all"] as? Bool == true ? windows(ax) : [q["standard"] as? Bool == true ? windows(ax).first ?? window(ax) : window(ax)].compactMap { $0 }
  if these.isEmpty { return ["failed": "it has no window open"] }
  // Left on, this makes windows glide, and miss.
  let glides = isOn(ax, "AXEnhancedUserInterface")
  if glides { set(ax, "AXEnhancedUserInterface", false) }
  defer { if glides { set(ax, "AXEnhancedUserInterface", true) } }
  let already = these.allSatisfy { !isOn($0, kAXMinimizedAttribute) && home(frame($0), all)?.id == to.id }
  let why = these.compactMap { carry($0, to: to, all) }
  a.activate(); if let w = these.first { AXUIElementPerformAction(w, kAXRaiseAction as CFString) }
  let f = these.first.map(frame) ?? .zero
  return ["moved": these.count - why.count, "of": these.count, "why": why.first ?? "", "already": already, "screen": to.name, "at": [f.minX, f.minY, f.width, f.height]]
}

// MARK: the pointer, and marking words

/// Places pointed at that are no control we know. They are always asked about.
var spots = Set<Int>()
/// What a click here would really reach: the control, or failing that the thing itself.
func under(_ p: CGPoint, _ pid: pid_t) -> AXUIElement? {
  guard topmost(at: p) == pid else { return nil }
  var hit: AXUIElement?
  let ax = AXUIElementCreateApplication(pid)
  AXUIElementCopyElementAtPosition(ax, Float(p.x), Float(p.y), &hit)
  // Acrobat never answers that. Its window is certainly what is there, and a
  // place in it with no name, which is always asked about.
  guard let first = hit else { return window(ax).map(front).flatMap { frame($0).contains(p) ? $0 : nil } }
  guard owner(first) == pid else { return nil }
  var e: AXUIElement? = first
  for _ in 0..<8 {
    guard let x = e, !["AXWindow", "AXApplication", "AXSheet"].contains(text(x, kAXRoleAttribute)) else { break }
    if kind(x) != nil { return x }
    e = element(x, kAXParentAttribute)
  }
  return first
}
/// The largest box of writing in the window that is not a password: the note.
func writing(_ q: Dict) -> Dict {
  guard let a = running(q["app"] as? String ?? "") else { return ["failed": "that app is not open"] }
  let ax = AXUIElementCreateApplication(a.processIdentifier)
  AXUIElementSetMessagingTimeout(ax, 1.5)
  AXUIElementSetAttributeValue(ax, "AXManualAccessibility" as CFString, kCFBooleanTrue)
  a.activate(); usleep(150_000)
  guard let w = window(ax) else { return ["failed": "it has no window open"] }
  var best: AXUIElement?, size: CGFloat = 0
  walk(front(w), seconds: 3, most: 12000, seen: true) { x in
    if text(x, kAXRoleAttribute) == "AXTextArea" || text(x, kAXRoleAttribute) == "AXTextField", !isSecret(x) {
      let f = frame(x), much = f.width * f.height
      if much > size, !text(x, kAXValueAttribute).isEmpty { best = x; size = much }
      return false
    }
    return true
  }
  guard let e = best else { return ["failed": "there is no writing open in that window that can be marked"] }
  return ["n": number(e), "text": text(e, kAXValueAttribute)]
}
func bounds(_ e: AXUIElement, _ at: Int, _ long: Int) -> CGRect? {
  var r = CFRange(location: at, length: long), out: CFTypeRef?, b = CGRect.zero
  guard let v = AXValueCreate(.cfRange, &r), AXUIElementCopyParameterizedAttributeValue(e, kAXBoundsForRangeParameterizedAttribute as CFString, v, &out) == .success, let o = out, CFGetTypeID(o) == AXValueGetTypeID(), AXValueGetValue(o as! AXValue, .cgRect, &b), b.width > 0, b.height > 0 else { return nil }
  return b
}
/// How the words look, for the menu's own tick is stale until somebody opens it.
/// `lit`: how many of the letters are highlighted.
func shade(_ e: AXUIElement, _ q: Dict) -> Dict {
  var r = CFRange(location: q["at"] as? Int ?? 0, length: q["long"] as? Int ?? 0), out: CFTypeRef?
  guard let v = AXValueCreate(.cfRange, &r), AXUIElementCopyParameterizedAttributeValue(e, kAXAttributedStringForRangeParameterizedAttribute as CFString, v, &out) == .success, let s = out as? NSAttributedString else { return ["known": false] }
  // Notes says it in words: "Title, Mint highlight".
  var lit = 0
  s.enumerateAttribute(NSAttributedString.Key("AXStyleName"), in: NSRange(location: 0, length: s.length)) { v, range, _ in
    if ((v as? String) ?? "").range(of: "highlight", options: .caseInsensitive) != nil { lit += range.length }
  }
  return ["known": s.length > 0, "lit": lit, "of": s.length]
}
func setRange(_ e: AXUIElement, _ name: String, _ at: Int, _ long: Int) {
  var r = CFRange(location: at, length: long)
  if let v = AXValueCreate(.cfRange, &r) { AXUIElementSetAttributeValue(e, name as CFString, v) }
}
func seen(_ e: AXUIElement, _ b: CGRect) -> Bool {
  var f = frame(e), up = element(e, kAXParentAttribute)
  for _ in 0..<6 { guard let u = up else { break }; if ["AXScrollArea", "AXWindow"].contains(text(u, kAXRoleAttribute)) { f = f.intersection(frame(u)) }; up = element(u, kAXParentAttribute) }
  return f.contains(CGPoint(x: b.midX, y: b.midY))
}
func reveal(_ e: AXUIElement, _ at: Int, _ long: Int) {
  if let b = bounds(e, at, min(long, 1)), seen(e, b) { return }
  setRange(e, kAXVisibleCharacterRangeAttribute, at, long); usleep(200_000)
}
/// Select exactly these words, and say so only once the app says so too.
func mark(_ e: AXUIElement, _ q: Dict) -> String? {
  let at = q["at"] as? Int ?? 0, long = q["long"] as? Int ?? 0, want = q["expect"] as? String ?? ""
  let now = { text(e, kAXValueAttribute) as NSString }
  if isSecret(e) { return "that is a password box" }
  guard at >= 0, long > 0, at + long <= now().length, now().substring(with: NSRange(location: at, length: long)) == want else { return "the writing changed while it was being read; try once more" }
  guard focused(e) else { return "the note would not take the cursor" }
  let right = { () -> Bool in
    var r = CFRange()
    guard let v = get(e, kAXSelectedTextRangeAttribute), CFGetTypeID(v) == AXValueGetTypeID(), AXValueGetValue(v as! AXValue, .cfRange, &r) else { return false }
    return r.location == at && r.length == long
  }
  setRange(e, kAXSelectedTextRangeAttribute, at, long); usleep(90_000)
  reveal(e, at, long)
  if right() { return nil }
  // It will not be told, so draw the pointer across the words, as a hand would.
  guard let a = bounds(e, at, 1), let b = bounds(e, at + long - 1, 1), seen(e, a), seen(e, b) else { return "those words could not be selected" }
  if let why = pointer(from: CGPoint(x: a.minX + 1, y: a.midY), to: CGPoint(x: b.maxX - 1, y: b.midY), act: "drag") { return why }
  usleep(150_000)
  return right() ? nil : "those words could not be selected exactly"
}
/// Where to point, and what is really there. Nothing is moved or pressed yet.
func spot(_ q: Dict) -> Dict {
  guard let a = running(q["app"] as? String ?? "") else { return ["failed": "that app is not open"] }
  let ax = AXUIElementCreateApplication(a.processIdentifier)
  AXUIElementSetMessagingTimeout(ax, 1.5)
  a.activate(); usleep(150_000)
  guard let w = window(ax) else { return ["failed": "it has no window open"] }
  AXUIElementPerformAction(w, kAXRaiseAction as CFString); usleep(100_000)
  var p = CGPoint.zero
  if let x = q["x"] as? Double, let y = q["y"] as? Double {
    let f = frame(w); p = CGPoint(x: f.minX + f.width * min(max(x, 0.5), 99.5) / 100, y: f.minY + f.height * min(max(y, 0.5), 99.5) / 100)
  } else if let n = q["n"] as? Int {
    guard let e = at[n], owner(e) == a.processIdentifier else { return ["failed": "it has changed since you looked; look again"] }
    if let start = q["at"] as? Int {
      reveal(e, start, 1)
      guard let b = bounds(e, start, q["long"] as? Int ?? 1), seen(e, b) else { return ["failed": "those words could not be brought into view"] }
      p = CGPoint(x: b.midX, y: b.midY)
    } else {
      let f = frame(e); p = CGPoint(x: f.midX, y: f.midY)
      guard f.width > 1, frame(w).contains(p) || kind(e) == "button" else { return ["failed": "it is scrolled out of sight; scroll to it first"] }
    }
  } else { return ["failed": "it needs somewhere to point"] }
  guard let e = under(p, a.processIdentifier) else { return ["failed": topmost(at: p) == a.processIdentifier ? "that app will not say what is there" : covered(p)] }
  let n = number(e)
  if kind(e) == nil { spots.insert(n) }
  return ["n": n, "x": p.x, "y": p.y]
}
func pointer(from p: CGPoint, to: CGPoint?, act: String) -> String? {
  let post = { (t: CGEventType, at: CGPoint, b: CGMouseButton, clicks: Int64) in
    let ev = CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: at, mouseButton: b)
    ev?.flags = []; ev?.setIntegerValueField(.mouseEventClickState, value: clicks); ev?.post(tap: .cghidEventTap)
  }
  post(.mouseMoved, p, .left, 0); usleep(60_000)
  switch act {
  case "move": break
  case "right": post(.rightMouseDown, p, .right, 1); usleep(30_000); post(.rightMouseUp, p, .right, 1)
  case "drag":
    guard let to else { return "a drag needs somewhere to end" }
    post(.leftMouseDown, p, .left, 1); usleep(140_000)
    for i in 1...24 { let t = CGFloat(i) / 24; post(.leftMouseDragged, CGPoint(x: p.x + (to.x - p.x) * t, y: p.y + (to.y - p.y) * t), .left, 1); usleep(14_000) }
    usleep(160_000); post(.leftMouseUp, to, .left, 1)
  default:
    for i in 1...(act == "double" ? 2 : 1) { post(.leftMouseDown, p, .left, Int64(i)); usleep(25_000); post(.leftMouseUp, p, .left, Int64(i)); usleep(25_000) }
  }
  return nil
}
/// A menu left open lies over everything, and stops the app answering the pointer.
var hanging: [AXUIElement] = []
func putAway() {
  if hanging.isEmpty { return }
  for m in hanging { AXUIElementPerformAction(m, kAXCancelAction as CFString) }
  hanging = []
  usleep(350_000)
}
/// Use the pointer where `spot` said, if what was judged is still what is there.
func mouse(_ q: Dict) -> Dict {
  let place = { (n: String, x: String, y: String) -> (AXUIElement, CGPoint)? in
    guard let e = (q[n] as? Int).flatMap({ at[$0] }), let px = q[x] as? Double, let py = q[y] as? Double else { return nil }
    return (e, CGPoint(x: px, y: py))
  }
  let act = q["act"] as? String ?? "move", moved: Dict = ["failed": "it moved, or something came in front of it; look again"]
  guard let (e, p) = place("n", "x", "y") else { return ["failed": "it has gone"] }
  let end = place("n2", "x2", "y2")
  if !inFront(e) { bring(e) }
  guard inFront(e), let now = under(p, owner(e)), CFEqual(now, e) else { return moved }
  if act == "drag" { guard let end, let there = under(end.1, owner(e)), CFEqual(there, end.0) else { return moved } }
  if let why = pointer(from: p, to: end?.1, act: act) { return ["failed": why] }
  guard act == "right" else { return ["ok": true] }
  // The menu that came up, to choose from by number.
  let ax = AXUIElementCreateApplication(owner(e))
  var found: [Dict] = []
  for _ in 0..<8 where found.isEmpty {
    usleep(150_000)
    var menus: [AXUIElement] = []
    let look = { (root: AXUIElement) in _ = walk(root, seconds: 0.8, most: 3000) { x in
      let r = text(x, kAXRoleAttribute)
      if r == "AXMenuBar" { return false }
      if r == "AXMenu" { menus.append(x); return false }
      return true
    } }
    look(e); if menus.isEmpty { look(ax) }
    hanging = menus
    found = menus.flatMap { children($0) }.filter { !text($0, kAXTitleAttribute).isEmpty && (get($0, kAXEnabledAttribute) as? Bool) != false }.prefix(40).map { ["n": number($0), "l": text($0, kAXTitleAttribute)] }
  }
  return ["ok": true, "choices": found]
}

// MARK: the keyboard

/// Which key makes which character, on the keyboard they have.
let layout: [String: CGKeyCode] = {
  var map: [String: CGKeyCode] = [:]
  guard let src = TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue(), let raw = TISGetInputSourceProperty(src, kTISPropertyUnicodeKeyLayoutData) else { return map }
  let data = Unmanaged<CFData>.fromOpaque(raw).takeUnretainedValue() as Data
  data.withUnsafeBytes { b in
    guard let keys = b.bindMemory(to: UCKeyboardLayout.self).baseAddress else { return }
    for code in (0..<128).reversed() where !(65...92).contains(code) {
      var dead: UInt32 = 0, n = 0, out = [UniChar](repeating: 0, count: 4)
      UCKeyTranslate(keys, UInt16(code), UInt16(kUCKeyActionDown), 0, UInt32(LMGetKbdType()), OptionBits(kUCKeyTranslateNoDeadKeysBit), &dead, 4, &n, &out)
      if n == 1, out[0] > 32, out[0] < 127 { map[String(utf16CodeUnits: out, count: 1).lowercased()] = CGKeyCode(code) }
    }
  }
  return map
}()
let named: [String: Int] = ["return": 36, "tab": 48, "space": 49, "delete": 51, "escape": 53, "forward delete": 117, "home": 115, "end": 119, "page up": 116, "page down": 121, "left": 123, "right": 124, "down": 125, "up": 126,
  "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97, "f7": 98, "f8": 100, "f9": 101, "f10": 109, "f11": 103, "f12": 111]
func code(_ k: String) -> CGKeyCode? { named[k].map { CGKeyCode($0) } ?? layout[k] }

/// What the keyboard would reach in this app now, told as `facts` tells of a control.
func focus(_ q: Dict) -> Dict {
  guard let a = running(q["app"] as? String ?? "") else { return ["failed": "that app is not open"] }
  let ax = AXUIElementCreateApplication(a.processIdentifier)
  AXUIElementSetMessagingTimeout(ax, 1.5)
  if !a.isActive { a.activate(); _ = wait(1.2) { a.isActive }; usleep(150_000) }
  guard NSWorkspace.shared.frontmostApplication?.processIdentifier == a.processIdentifier else { return ["failed": "that app would not come to the front"] }
  guard let w = window(ax) else { return ["failed": "it has no window open"] }
  let on = element(ax, kAXFocusedUIElementAttribute)
  let e = on ?? w, n = number(e), root = front(w)
  if kind(e) == nil { spots.insert(n) }
  var f = facts(n)
  var r = CFRange()
  if let v = get(e, kAXSelectedTextRangeAttribute), CFGetTypeID(v) == AXValueGetTypeID() { AXValueGetValue(v as! AXValue, .cfRange, &r) }
  f["n"] = n
  f["role"] = text(e, kAXRoleAttribute)
  f["selected"] = r.length
  // A password box says so to macOS even where the app says nothing.
  f["locked"] = IsSecureEventInputEnabled()
  f["dialog"] = !CFEqual(root, w) || ["AXDialog", "AXSystemDialog"].contains(text(w, kAXSubroleAttribute)) || isOn(w, kAXModalAttribute)
  return f
}
/// The choice in the app's own menus that a shortcut stands for.
func shortcut(_ q: Dict) -> Dict {
  guard let a = running(q["app"] as? String ?? "") else { return ["failed": "that app is not open"] }
  let ax = AXUIElementCreateApplication(a.processIdentifier)
  AXUIElementSetMessagingTimeout(ax, 1.5)
  guard let bar = element(ax, kAXMenuBarAttribute) else { return ["known": false] }
  let k = q["key"] as? String ?? "", mods = Set(q["mods"] as? [String] ?? [])
  let want = (mods.contains("shift") ? 1 : 0) | (mods.contains("option") ? 2 : 0) | (mods.contains("control") ? 4 : 0) | (mods.contains("command") ? 0 : 8)
  var found: [String]?
  let all = choices(bar) { e, way in
    let c = text(e, "AXMenuItemCmdChar").lowercased(), v = (get(e, "AXMenuItemCmdVirtualKey") as? NSNumber)?.intValue
    guard !c.isEmpty || v != nil, (get(e, "AXMenuItemCmdModifiers") as? NSNumber)?.intValue ?? 0 == want else { return true }
    if c == k || (named[k] != nil && v == named[k]) { found = way; return false }
    return true
  }
  return ["known": all, "way": found?.joined(separator: " > ") ?? "", "label": found?.last ?? ""]
}
/// Still the same app in front, with the cursor in the same place as was judged?
func still(_ q: Dict) -> (pid_t, String?) {
  guard let a = running(q["app"] as? String ?? ""), let e = (q["n"] as? Int).flatMap({ at[$0] }), owner(e) == a.processIdentifier else { return (0, "it has gone") }
  let ax = AXUIElementCreateApplication(a.processIdentifier)
  let now = element(ax, kAXFocusedUIElementAttribute) ?? window(ax)
  guard inFront(e), let now, CFEqual(now, e) else { return (0, "the cursor moved to something else; look again") }
  return (a.processIdentifier, nil)
}
func keys(_ q: Dict) -> Dict {
  let (pid, why) = still(q)
  if let why { return ["failed": why] }
  guard let c = code(q["key"] as? String ?? "") else { return ["failed": "there is no such key on this keyboard"] }
  let mods = q["mods"] as? [String] ?? []
  var flags: CGEventFlags = []
  for (m, f) in [("command", CGEventFlags.maskCommand), ("shift", .maskShift), ("option", .maskAlternate), ("control", .maskControl)] where mods.contains(m) { flags.insert(f) }
  // Sent to the app itself, so it can never land in another one.
  for _ in 0..<max(1, min(100, q["times"] as? Int ?? 1)) { key(c, flags, to: pid); usleep(35_000) }
  return ["ok": true]
}
func write(_ q: Dict) -> Dict {
  let (pid, why) = still(q)
  if let why { return ["failed": why] }
  if IsSecureEventInputEnabled() { return ["failed": "a password is being asked for, which only they may enter"] }
  let e = at[q["n"] as! Int]!, was = value(e)
  for (i, line) in (q["value"] as? String ?? "").components(separatedBy: "\n").enumerated() {
    if i > 0 { key(36, .maskShift, to: pid) }
    type(line, to: pid)
  }
  usleep(150_000)
  return ["ok": true, "seen": value(e) != was]
}

// MARK: a picture of the window

/// The app's own windows, and nothing else on the screen, cut to the one in use.
func picture(_ q: Dict) -> Dict {
  guard CGPreflightScreenCaptureAccess() else {
    if q["ask"] as? Bool == true { CGRequestScreenCaptureAccess() }
    return ["denied": true]
  }
  guard let a = running(q["app"] as? String ?? "") else { return ["failed": "that app is not open"] }
  let ax = AXUIElementCreateApplication(a.processIdentifier)
  AXUIElementSetMessagingTimeout(ax, 1.5)
  guard let w = window(ax) else { return ["failed": "it has no window open"] }
  // The whole window, so that a place in the picture is a place for the pointer.
  let f = frame(w), pid = a.processIdentifier
  final class Box { var image: CGImage?; var why = "no picture came back" }
  let out = Box(), done = DispatchSemaphore(value: 0)
  Task.detached {
    defer { done.signal() }
    do {
      let all = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
      let mine = all.windows.filter { $0.owningApplication?.processID == pid }
      let part = { (d: SCDisplay) -> CGFloat in let r = d.frame.intersection(f); return r.isNull ? 0 : r.width * r.height }
      guard !mine.isEmpty, let d = all.displays.max(by: { part($0) < part($1) }), part(d) > 0 else { out.why = "its window is not on the screen"; return }
      let c = SCStreamConfiguration(), scale = min(2, 1500 / max(f.width, f.height))
      c.sourceRect = CGRect(x: f.minX - d.frame.minX, y: f.minY - d.frame.minY, width: f.width, height: f.height)
      c.width = Int(f.width * scale); c.height = Int(f.height * scale); c.showsCursor = true
      out.image = try await SCScreenshotManager.captureImage(contentFilter: SCContentFilter(display: d, including: mine), configuration: c)
    } catch { out.why = "macOS would not give a picture of it" }
  }
  guard done.wait(timeout: .now() + 6) == .success, let image = out.image else { return ["failed": out.why] }
  guard let jpeg = NSBitmapImageRep(cgImage: image).representation(using: .jpeg, properties: [.compressionFactor: 0.72]) else { return ["failed": out.why] }
  return ["data": jpeg.base64EncodedString(), "w": image.width, "h": image.height]
}

// MARK: the conversation

func answer(_ q: Dict) -> Dict {
  let e = (q["n"] as? Int).flatMap { at[$0] }
  let done = { (why: String?) -> Dict in why.map { ["failed": $0] } ?? ["ok": true] }
  // Choosing from it closes it; anything else means it was not wanted.
  let what = q["do"] as? String ?? ""
  if what == "press" { hanging = [] } else if !["trusted", "apps", "look", "facts", "picture"].contains(what) { putAway() }
  switch q["do"] as? String {
  case "trusted":
    let ask = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: q["prompt"] as? Bool ?? false] as CFDictionary
    return ["trusted": AXIsProcessTrustedWithOptions(ask)]
  case "apps":
    return ["apps": NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }.compactMap { $0.bundleURL?.deletingPathExtension().lastPathComponent },
      "front": NSWorkspace.shared.frontmostApplication?.bundleURL?.deletingPathExtension().lastPathComponent ?? ""]
  case "look": return look(q)
  case "facts": return facts(q["n"] as? Int ?? 0)
  case "menu": return menu(q)
  case "cookies": return cookies(q)
  case "profiles": return profiles(q)
  case "screens": return seeScreens(q)
  case "place": return place(q)
  case "item": return item(q)
  case "find": return find(q)
  case "writing": return writing(q)
  case "mark": return e.map { done(mark($0, q)) } ?? ["failed": "it has gone"]
  case "shade": return e.map { shade($0, q) } ?? ["failed": "it has gone"]
  case "unmark": if let e { setRange(e, kAXSelectedTextRangeAttribute, q["at"] as? Int ?? 0, 0) }; return ["ok": true]
  case "spot": return spot(q)
  case "mouse": return mouse(q)
  case "focus": return focus(q)
  case "shortcut": return shortcut(q)
  case "keys": return keys(q)
  case "type": return write(q)
  case "picture": return picture(q)
  case "scroll": return scroll(q)
  case "chat": return openChat(named: q["value"] as? String ?? "", app: q["app"] as? String ?? "")
  case "results": return results(q)
  case "press": return e.map { done(press($0, double: q["double"] as? Bool ?? false)) } ?? ["failed": "it has gone"]
  case "fill": return e.map { x in
    if let why = fill(x, q["value"] as? String ?? "") { return ["failed": why] }
    return ["ok": true, "now": isSecret(x) ? "" : tidy(value(x), 80)]
  } ?? ["failed": "it has gone"]
  case "enter": return e.map { x in focused(x) ? { key(36, to: owner(x)); return ["ok": true] }() : ["failed": "that box would not take the cursor"] } ?? ["failed": "it has gone"]
  default: return ["failed": "unknown request"]
  }
}

// Without this macOS will not say who would get a click at a place.
_ = NSApplication.shared
setbuf(stdout, nil)
while let line = readLine() {
  RunLoop.current.run(until: Date().addingTimeInterval(0.005))  // keeps the list of running apps current
  var out: Dict = ["failed": "not understood"]
  var id: Any = 0
  if let q = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? Dict { id = q["id"] ?? 0; out = answer(q) }
  out["id"] = id
  if let d = try? JSONSerialization.data(withJSONObject: out), let s = String(data: d, encoding: .utf8) { print(s) }
}
