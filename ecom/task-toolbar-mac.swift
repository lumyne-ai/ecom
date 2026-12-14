// Dev-only toolbar acceptance. Never traverse web content or move the pointer.
import Cocoa
let args = CommandLine.arguments
guard args.count == 4, let pid = Int32(args[1]), let count = Int(args[2]),
      let app = NSRunningApplication(processIdentifier: pid),
      app.executableURL?.lastPathComponent == "Ecom Dev",
      AXIsProcessTrusted() else { exit(2) }
func read(_ node: AXUIElement, _ key: String) -> AnyObject? {
    var result: CFTypeRef?
    AXUIElementCopyAttributeValue(node, key as CFString, &result)
    return result
}
let labels = ["Agent 任务（\(count) 项待接管）", "Agent tasks (\(count) waiting for takeover)"]
func find(_ node: AXUIElement, _ depth: Int) -> AXUIElement? {
    guard depth < 18, let role = read(node,"AXRole") as? String,
          role != "AXWebArea" else { return nil }
    if role == "AXButton" {
        for key in ["AXTitle","AXDescription","AXHelp"] {
            if let title = read(node,key) as? String, labels.contains(title) { return node }
        }
    }
    for child in read(node,"AXChildren") as? [AXUIElement] ?? [] {
        if let match = find(child,depth+1) { return match }
    }
    return nil
}
let windows = read(AXUIElementCreateApplication(pid),"AXWindows") as? [AXUIElement] ?? []
func agentWindow(_ window: AXUIElement, minimized: Bool) -> Bool {
    guard let title = read(window, "AXTitle") as? String else { return false }
    return ["Ecom Agent", "Ecom Agent - Ecom"].contains(title) &&
        read(window, "AXMinimized") as? Bool == minimized
}
if args[3] == "dismiss-fixture" {
    let matches = windows.filter { agentWindow($0, minimized: false) }
    guard matches.count == 1, let window = matches.first,
          read(window,"AXMain") as? Bool == true,
          let button = read(window,"AXCloseButton"),
          CFGetTypeID(button) == AXUIElementGetTypeID(),
          AXUIElementPerformAction(button as! AXUIElement,kAXPressAction as CFString) == .success
          else { exit(4) }
    exit(0)
}
if ["visible-agents", "minimized-agents"].contains(args[3]) {
    print(windows.filter { agentWindow($0, minimized: args[3] == "minimized-agents") }.count)
    exit(0)
}
for window in windows {
    if read(window,"AXMinimized") as? Bool == true { continue }
    if let button = find(window,0) {
        if args[3] == "press" && AXUIElementPerformAction(button,kAXPressAction as CFString) != .success { exit(3) }
        print("matched")
        exit(0)
    }
}
print("pending")
