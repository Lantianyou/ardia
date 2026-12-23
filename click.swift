import AppKit
let pid = pid_t(CommandLine.arguments[1])!
let dx = Double(CommandLine.arguments[2])!, dy = Double(CommandLine.arguments[3])!
NSRunningApplication(processIdentifier: pid)?.activate()
Thread.sleep(forTimeInterval: 1.5)
let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as! [[String: Any]]
let front = list.filter { ($0[kCGWindowOwnerPID as String] as? pid_t) == pid && ($0[kCGWindowLayer as String] as? Int) == 0 && ((($0[kCGWindowBounds as String] as? [String: Double])?["Width"]) ?? 0) == 700 }.min { (($0[kCGWindowBounds as String] as! [String: Double])["Y"]!) < (($1[kCGWindowBounds as String] as! [String: Double])["Y"]!) }
guard let front, let b = front[kCGWindowBounds as String] as? [String: Double] else { print("no window"); exit(1) }
let at = CGPoint(x: b["X"]! + dx, y: b["Y"]! + dy)
for _ in 0..<2 {
for kind in [CGEventType.mouseMoved, .leftMouseDown, .leftMouseUp] {
  CGEvent(mouseEventSource: nil, mouseType: kind, mouseCursorPosition: at, mouseButton: .left)?.post(tap: .cghidEventTap)
  Thread.sleep(forTimeInterval: 0.15)
}
Thread.sleep(forTimeInterval: 1)
}
print("clicked \(at) in \(b)")
