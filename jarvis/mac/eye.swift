// Looking at Claude's own windows without disturbing anything.
//
// Used only to see whether a prompt has been answered (bridge/watch-chat.mjs).
// It cannot press, type, scroll, or bring a window forward: there is no code
// here that does. One JSON request a line in, one JSON line out, like hands.swift.
//
//   {"id":1,"app":"Claude"}  ->  {"id":1,"windows":[{title,url,busy,asks,text,links}]}
import AppKit
import ApplicationServices
import Foundation

typealias Dict = [String: Any]

func get(_ e: AXUIElement, _ a: String) -> CFTypeRef? {
  var v: CFTypeRef?
  return AXUIElementCopyAttributeValue(e, a as CFString, &v) == .success ? v : nil
}
func text(_ e: AXUIElement, _ a: String) -> String { get(e, a) as? String ?? "" }
func kids(_ e: AXUIElement) -> [AXUIElement] { get(e, kAXChildrenAttribute) as? [AXUIElement] ?? [] }
func tidy(_ s: String, _ n: Int) -> String {
  String(s.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ").prefix(n))
}
func label(_ e: AXUIElement) -> String {
  for a in [kAXDescriptionAttribute, kAXTitleAttribute] { let t = text(e, a); if !t.isEmpty { return tidy(t, 160) } }
  var words = "", left = 40
  func go(_ x: AXUIElement) {
    left -= 1
    if left < 0 || words.count > 160 { return }
    if text(x, kAXRoleAttribute) == "AXStaticText" { words += text(x, kAXValueAttribute) + " " }
    kids(x).forEach(go)
  }
  go(e)
  return tidy(words, 160)
}

func see(_ w: AXUIElement, until end: Date) -> Dict {
  var url = "", busy = false, asks: [String] = [], links: [[String: String]] = [], lines: [String] = [], whole = true, seen = 0
  func go(_ e: AXUIElement, _ depth: Int) {
    seen += 1
    if seen > 25_000 || Date() > end || depth > 120 { whole = false; return }
    let r = text(e, kAXRoleAttribute)
    switch r {
    case "AXWebArea":
      // The outermost one with an address of its own is the page.
      let u = (get(e, "AXURL") as? URL)?.absoluteString ?? ""
      if url.isEmpty || !url.contains("claude.ai") { url = u }
    case "AXButton", "AXMenuButton", "AXPopUpButton", "AXCheckBox", "AXRadioButton":
      let l = label(e)
      if l.range(of: "^stop( response| generating| claude)?$", options: [.regularExpression, .caseInsensitive]) != nil { busy = true }
      if l.range(of: "^(yes, )?(always )?(allow|deny|approve|reject)\\b", options: [.regularExpression, .caseInsensitive]) != nil { asks.append(l) }
      return
    case "AXLink":
      if let u = (get(e, "AXURL") as? URL)?.absoluteString, links.count < 120 { links.append(["l": label(e), "u": u]) }
    case "AXTextArea", "AXTextField", "AXComboBox":
      return  // what they are typing is theirs
    case "AXHeading":
      let t = text(e, kAXTitleAttribute).isEmpty ? label(e) : text(e, kAXTitleAttribute)
      if !t.isEmpty { lines.append("# " + t) }
      return
    case "AXStaticText":
      let t = text(e, kAXValueAttribute)
      if !t.isEmpty { lines.append(t) }
      return
    default: break
    }
    for k in kids(e) { go(k, depth + 1) }
  }
  go(w, 0)
  // The newest words stand at the bottom.
  return ["title": tidy(text(w, kAXTitleAttribute), 200), "url": url, "busy": busy, "asks": asks, "links": links, "whole": whole, "text": String(lines.joined(separator: "\n").suffix(16_000))]
}

func look(_ q: Dict) -> Dict {
  guard AXIsProcessTrusted() else { return ["failed": "not allowed"] }
  let name = q["app"] as? String ?? ""
  guard ["Claude", "Google Chrome"].contains(name) else { return ["failed": "that is not one it looks at"] }
  let apps = NSWorkspace.shared.runningApplications.filter { $0.localizedName == name && $0.activationPolicy == .regular }
  if apps.isEmpty { return ["closed": true, "windows": []] }
  let end = Date().addingTimeInterval(4)
  var out: [Dict] = []
  for a in apps {
    let ax = AXUIElementCreateApplication(a.processIdentifier)
    AXUIElementSetMessagingTimeout(ax, 1.5)
    if name == "Claude" { AXUIElementSetAttributeValue(ax, "AXManualAccessibility" as CFString, kCFBooleanTrue) }
    for w in (get(ax, kAXWindowsAttribute) as? [AXUIElement] ?? []).prefix(8) {
      let title = text(w, kAXTitleAttribute)
      // In a browser, only windows showing Claude are any business of his.
      if name != "Claude", !title.contains("Claude") { continue }
      out.append(see(w, until: end))
    }
  }
  return ["windows": out]
}

while let line = readLine() {
  guard let q = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? Dict else { continue }
  var out = autoreleasepool { look(q) }
  out["id"] = q["id"]
  if let d = try? JSONSerialization.data(withJSONObject: out), let s = String(data: d, encoding: .utf8) { print(s); fflush(stdout) }
}
