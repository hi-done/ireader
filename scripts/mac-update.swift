// 助手只交换已暂存的相邻应用，不请求提权。退出、交换与启动分别确认。
import AppKit
import Darwin

let fm = FileManager.default
let args = CommandLine.arguments
guard args.count == 6, let parent = Int32(args[1]), parent == getppid() else { exit(1) }
let app = URL(fileURLWithPath: args[2])
let stage = URL(fileURLWithPath: args[0]).deletingLastPathComponent()
let other = stage.appendingPathComponent("IReader.app")
let image = URL(fileURLWithPath: args[3])
let version = args[4]
let journal = URL(fileURLWithPath: args[5])
let receipt = stage.appendingPathComponent("started")
let bundleId = "com.ireader.reader"

func valid(_ url: URL) -> Bool {
    guard let bundle = Bundle(url: url) else { return false }
    return url.resolvingSymlinksInPath().path == url.path && bundle.bundleIdentifier == bundleId
}

func idle() -> Bool {
    return NSRunningApplication.runningApplications(withBundleIdentifier: bundleId).allSatisfy { $0.isTerminated }
}

func swap() -> Bool {
    return renameatx_np(AT_FDCWD, app.path, AT_FDCWD, other.path, UInt32(RENAME_SWAP)) == 0
}

func cleanup() {
    _ = unlink(journal.path)
    try? fm.removeItem(at: stage)
}

func launch() -> Bool {
    let task = Process()
    task.executableURL = URL(fileURLWithPath: "/usr/bin/open")
    task.arguments = ["-n", app.path]
    do {
        try task.run()
        task.waitUntilExit()
        return task.terminationStatus == 0
    } catch { return false }
}

func manual() {
    let ui = NSApplication.shared
    ui.setActivationPolicy(.accessory)
    ui.activate(ignoringOtherApps: true)
    let alert = NSAlert()
    alert.messageText = "未能自动完成更新"
    alert.informativeText = "请退出 IReader 后打开安装包，将 IReader 拖入「应用程序」并替换旧版。"
    alert.addButton(withTitle: "打开安装包")
    alert.addButton(withTitle: "稍后")
    if alert.runModal() == .alertFirstButtonReturn {
        NSWorkspace.shared.activateFileViewerSelecting([image])
        NSWorkspace.shared.open(image)
    }
}

guard journal.lastPathComponent == "active-install.json",
      image.pathExtension == "dmg",
      app.lastPathComponent == "IReader.app",
      stage.lastPathComponent.hasPrefix(".ireader-update-"),
      stage.deletingLastPathComponent().path == app.deletingLastPathComponent().path,
      stage.resolvingSymlinksInPath().path == stage.path,
      valid(app), valid(other),
      Bundle(url: other)?.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String == version,
      !fm.fileExists(atPath: receipt.path) else { exit(2) }
let lock = open(stage.path, O_RDONLY)
guard lock >= 0, flock(lock, LOCK_EX | LOCK_NB) == 0 else { exit(3) }
let original = try fm.attributesOfItem(atPath: app.path)[.systemFileNumber] as? NSNumber
let incoming = try fm.attributesOfItem(atPath: other.path)[.systemFileNumber] as? NSNumber
guard original != nil, incoming != nil else { exit(4) }
func unchanged(_ url: URL, _ expected: NSNumber?) -> Bool {
    return (try? fm.attributesOfItem(atPath: url.path)[.systemFileNumber] as? NSNumber) == expected
}

// 主进程仅在收到接管确认之后才退出。
FileHandle.standardOutput.write(Data("READY\n".utf8))
for _ in 0..<300 {
    if kill(parent, 0) != 0 && idle() { break }
    usleep(100000)
}
guard kill(parent, 0) != 0, idle(), unchanged(app, original), unchanged(other, incoming), swap() else {
    cleanup()
    manual()
    exit(5)
}
if launch() {
    for _ in 0..<600 {
        if (try? String(contentsOf: receipt, encoding: .utf8)) == version {
            cleanup()
            exit(0)
        }
        usleep(100000)
    }
}
// 超时不等于启动失败。任何实例仍在运行时保留两份应用，避免覆盖活跃进程。
if idle(), unchanged(app, incoming), unchanged(other, original), swap() {
    cleanup()
    _ = launch()
}
manual()
