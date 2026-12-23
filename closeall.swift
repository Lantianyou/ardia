import AppKit
let pid = pid_t(CommandLine.arguments[1])!
func open() -> Int {
  let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as! [[String: Any]]
  return list.filter { ($0[kCGWindowOwnerPID as String] as? pid_t) == pid && ($0[kCGWindowLayer as String] as? Int) == 0 && ((($0[kCGWindowBounds as String] as? [String: Double])?["Width"]) ?? 0) >= 400 }.count
}
let before = open()
guard AXIsProcessTrusted() || CommandLine.arguments.contains("--any") else { print("\(before) \(before)"); exit(2) }
for _ in 0..<8 where open() > 0 {
  NSRunningApplication(processIdentifier: pid)?.activate()
  Thread.sleep(forTimeInterval: 0.4)
  for down in [true, false] {
    let key = CGEvent(keyboardEventSource: nil, virtualKey: 13, keyDown: down)
    key?.flags = [.maskCommand, .maskShift]
    key?.postToPid(pid)
  }
  Thread.sleep(forTimeInterval: 0.5)
}
print("\(before) \(open())")
