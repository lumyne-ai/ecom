// Copyright 2026 Ecom Authors. MPL-2.0.
// Standalone macOS helper; it uses no Node runtime or browser credentials.
import AppKit
import CryptoKit
import Darwin

enum UpdateFailure: Error { case invalid(String) }
func processHasExited(_ process: NSRunningApplication) -> Bool {
    // AppKit can keep a stale running state after a normally reaped process.
    process.isTerminated || (kill(process.processIdentifier, 0) == -1 && errno == ESRCH)
}
func updateMenuAction(token: String, action: String, controller: String?) -> String? {
    guard let controller, UUID(uuidString: controller) != nil, token == controller,
          ["show", "restart"].contains(action) else { return nil }
    return action
}
func allowedOrigin(_ value: String?) -> String? {
    guard let value, let url = URLComponents(string: value), url.scheme == "https", url.host != nil,
          url.user == nil, url.password == nil, url.query == nil, url.fragment == nil,
          url.path.isEmpty || url.path == "/" else { return nil }
    return url.url?.absoluteString
}
func relaunchArguments(profile: String, origin: String? = nil) -> [String] {
    var arguments = ["--user-data-dir=" + profile, "--restore-last-session"]
    if let origin = allowedOrigin(origin) { arguments.append("--ecom-native-cli-origin=" + origin) }
    return arguments
}
func require(_ condition: Bool, _ reason: String) throws {
    if !condition { throw UpdateFailure.invalid(reason) }
}
func stableVersion(_ value: String) throws -> [Int] {
    let parts = value.split(separator: ".", omittingEmptySubsequences: false)
    try require(parts.count == 3 && parts.allSatisfy { !$0.isEmpty && $0.allSatisfy { $0.isASCII && $0.isNumber } }, "version")
    let numbers = parts.compactMap { Int($0) }
    try require(numbers.count == 3, "version overflow")
    return numbers
}
func newer(_ candidate: String, than current: String) throws -> Bool {
    let a = try stableVersion(candidate), b = try stableVersion(current)
    return b.lexicographicallyPrecedes(a)
}
func safeArchivePaths(_ paths: String, prefix: String) throws {
    let entries = paths.split(separator: "\n").map(String.init)
    try require(!entries.isEmpty, "empty archive")
    for entry in entries {
        try require(entry.hasPrefix(prefix) && !entry.contains("\\") && !entry.split(separator: "/").contains(".."), "archive path")
    }
}
func validateBundleLinks(_ candidate: URL) throws {
    guard let items = FileManager.default.enumerator(at: candidate, includingPropertiesForKeys: [.isSymbolicLinkKey]) else { throw UpdateFailure.invalid("bundle enumeration") }
    for case let item as URL in items {
        try require(item.resolvingSymlinksInPath().path.hasPrefix(candidate.path + "/"), "external bundle symlink")
    }
}
// Called on the verified candidate in the private, same-volume staging directory.
// Do not apply this treatment to website downloads, the running app or its profile.
private func prepareAuthenticatedCandidate(_ candidate: URL) throws {
    let root = candidate.resolvingSymlinksInPath()
    try require(root.path == candidate.path && root.lastPathComponent == "Ecom.app" &&
        root.deletingLastPathComponent().lastPathComponent.hasPrefix(".ecom-stage-"), "staged application path")
    var failedEnumeration = false
    guard let items = FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil, errorHandler: { _, _ in
        failedEnumeration = true
        return false
    }) else { throw UpdateFailure.invalid("staged application enumeration") }
    func clear(_ item: URL) throws {
        let status = removexattr(item.path, "com.apple.quarantine", XATTR_NOFOLLOW)
        try require(status == 0 || errno == ENOATTR, "could not prepare authenticated application")
    }
    try clear(root)
    for case let item as URL in items { try clear(item) }
    try require(!failedEnumeration, "staged application enumeration failed")
}
// Only used for an authenticated in-app update. Finder/DMG installs retain
// the system's normal first-open assessment.
private func prepareFormalUpdate(_ candidate: URL) throws {
    try verifyFormalBundle(candidate)
    try prepareAuthenticatedCandidate(candidate)
    try verifyFormalBundle(candidate)
}
func activateBundle(app: URL, candidate: URL, backup: URL) throws {
    let fm = FileManager.default
    try require(fm.fileExists(atPath: app.path) && !fm.fileExists(atPath: backup.path), "replacement preflight")
    try fm.moveItem(at: app, to: backup)
    do { try fm.moveItem(at: candidate, to: app) }
    catch { try fm.moveItem(at: backup, to: app); throw error }
}
func restoreBundle(app: URL, backup: URL, failed: URL) throws {
    let fm = FileManager.default
    try require(fm.fileExists(atPath: backup.path) && !fm.fileExists(atPath: failed.path), "recovery preflight")
    if fm.fileExists(atPath: app.path) { try fm.moveItem(at: app, to: failed) }
    try fm.moveItem(at: backup, to: app)
}
func transactionSelfTest() throws {
    let fm = FileManager.default
    let dir = fm.temporaryDirectory.appendingPathComponent("ecom-transaction-test-" + UUID().uuidString)
    try fm.createDirectory(at: dir, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
    defer { try? fm.removeItem(at: dir) }
    let app = dir.appendingPathComponent("Ecom.app"), candidate = dir.appendingPathComponent("candidate.app")
    let backup = dir.appendingPathComponent("previous.app"), failed = dir.appendingPathComponent("failed.app")
    try Data("old".utf8).write(to: app, options: .withoutOverwriting)
    try Data("new".utf8).write(to: candidate, options: .withoutOverwriting)
    try activateBundle(app: app, candidate: candidate, backup: backup)
    try require(try Data(contentsOf: app) == Data("new".utf8) && Data(contentsOf: backup) == Data("old".utf8), "activation")
    try restoreBundle(app: app, backup: backup, failed: failed)
    try require(try Data(contentsOf: app) == Data("old".utf8) && Data(contentsOf: failed) == Data("new".utf8), "rollback")
    do { try activateBundle(app: app, candidate: candidate, backup: backup); throw UpdateFailure.invalid("missing candidate accepted") }
    catch { try require(try Data(contentsOf: app) == Data("old".utf8) && !fm.fileExists(atPath: backup.path), "failed replacement preserved original") }
    try require(try digest(app) == "cba06b5736faf67e54b07b561eae94395e774c517a7d910a54369e1263ccfbd4", "sha256")
}
func digest(_ url: URL, sha512: Bool = false) throws -> String {
    let handle = try FileHandle(forReadingFrom: url)
    defer { try? handle.close() }
    var a = SHA256(), b = SHA512()
    while let data = try handle.read(upToCount: 1024 * 1024), !data.isEmpty {
        if sha512 { b.update(data: data) } else { a.update(data: data) }
    }
    if sha512 { return Data(b.finalize()).base64EncodedString() }
    return a.finalize().map { String(format: "%02x", $0) }.joined()
}
@discardableResult
func run(_ executable: String, _ arguments: [String], output: URL? = nil) throws -> String {
    let process = Process(), pipe = Pipe()
    process.executableURL = URL(fileURLWithPath: executable); process.arguments = arguments
    var file: FileHandle?
    if let output {
        try require(!FileManager.default.fileExists(atPath: output.path), "output exists")
        try Data().write(to: output, options: .withoutOverwriting)
        file = try FileHandle(forWritingTo: output); process.standardOutput = file
    } else { process.standardOutput = pipe }
    process.standardError = FileHandle.nullDevice
    try process.run()
    let data = output == nil ? pipe.fileHandleForReading.readDataToEndOfFile() : Data()
    process.waitUntilExit(); try file?.close()
    try require(process.terminationStatus == 0, "tool failed: " + executable)
    return String(data: data, encoding: .utf8) ?? ""
}
func verifyArm64(_ executable: URL) throws {
    try run("/usr/bin/lipo", [executable.path, "-verify_arch", "arm64"])
}
func knownInstalledPackage(_ name: String) -> Bool {
    ["@petercjl/ecom-macos-arm64", "@lumyne/ecom-macos-arm64"].contains(name)
}

private let developerIDRequirement = "anchor apple generic and certificate leaf[subject.OU] = \"7HP2DK4V7U\" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists"

func validMacSigning(_ signing: String, _ notarized: Bool) -> Bool {
    (signing == "ad-hoc" && !notarized) || (signing == "developer-id" && notarized)
}

func verifyFormalBundle(_ app: URL) throws {
    try run("/usr/bin/codesign", ["--verify", "--deep", "--strict", "-R=" + developerIDRequirement, app.path])
    let ticket = try app.appendingPathComponent("Contents/CodeResources")
        .resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
    try require(ticket.isRegularFile == true && ticket.isSymbolicLink == false && (ticket.fileSize ?? 0) > 0,
                "attached notarization ticket")
    if #available(macOS 14.0, *) {
        try run("/usr/bin/syspolicy_check", ["distribution", app.path])
    }
    try run("/usr/sbin/spctl", ["--assess", "--type", "execute", app.path])
}

func migrateLegacy(from source: URL, to installed: URL) throws -> URL {
    let fm = FileManager.default
    let app = installed.standardizedFileURL
    try require(source != app && source.lastPathComponent == "Ecom.app" && app.lastPathComponent == "Ecom.app" &&
                app.resolvingSymlinksInPath().path == app.path && !app.path.hasPrefix("/Volumes/"), "application path")
    let lockPath = app.path + ".update-lock"
    let fd = open(lockPath, O_CREAT | O_RDWR | O_NOFOLLOW, 0o600)
    try require(fd >= 0, "could not open the Ecom update lock")
    defer { close(fd) }
    try require(flock(fd, LOCK_EX | LOCK_NB) == 0, "quit Ecom and wait for its updater to exit")
    func running() -> Bool {
        NSRunningApplication.runningApplications(withBundleIdentifier: "app.ecom.browser").contains {
            $0.bundleURL?.resolvingSymlinksInPath().path == app.path && !processHasExited($0)
        }
    }
    try require(!running(), "quit the installed Ecom before migrating")
    func metadata(_ root: URL) throws -> [String: Any] {
        let plist = root.appendingPathComponent("Contents/Info.plist")
        guard let values = try PropertyListSerialization.propertyList(from: Data(contentsOf: plist),
                                                                       format: nil) as? [String: Any] else {
            throw UpdateFailure.invalid("application information")
        }
        try require(values["CFBundleIdentifier"] as? String == "app.ecom.browser" &&
                    knownInstalledPackage(values["EcomUpdatePackage"] as? String ?? "") &&
                    values["EcomUpdateTestSeed"] as? Bool != true, "application identity")
        return values
    }
    let previous = try metadata(app)
    let next = try metadata(source)
    try require(try newer(next["EcomReleaseVersion"] as? String ?? "",
                          than: previous["EcomReleaseVersion"] as? String ?? ""), "candidate must be newer")
    try run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app.path])
    let parent = app.deletingLastPathComponent()
    let staging = parent.appendingPathComponent(".ecom-stage-" + UUID().uuidString)
    try fm.createDirectory(at: staging, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
    defer { try? fm.removeItem(at: staging) }
    let candidate = staging.appendingPathComponent("Ecom.app")
    try run("/usr/bin/ditto", [source.path, candidate.path])
    try validateBundleLinks(candidate)
    try verifyFormalBundle(candidate)
    try verifyArm64(candidate.appendingPathComponent("Contents/MacOS/Ecom"))
    try require(!running() && (try metadata(app)["EcomSourceRevision"] as? String ==
                              previous["EcomSourceRevision"] as? String), "installed application changed")
    let backup = parent.appendingPathComponent("Ecom.previous-" + UUID().uuidString + ".app")
    try activateBundle(app: app, candidate: candidate, backup: backup)
    do {
        try verifyFormalBundle(app)
    } catch {
        try restoreBundle(app: app, backup: backup, failed: staging.appendingPathComponent("failed.app"))
        throw error
    }
    return backup
}

struct Artifact: Decodable {
    let schemaVersion: Int, updateProtocol: Int
    let packageName: String, version: String, channel: String, platform: String, arch: String
    let bundleId: String, appName: String, signing: String, notarized: Bool
    let sourceRevision: String, archive: String, archiveSha256: String, archiveBytes: Int
    let updatePublicKey: String?, releaseSignature: String?
    func validate(version expected: String) throws {
        try require(schemaVersion == 1 && updateProtocol == 1 && packageName == "@lumyne/ecom-macos-arm64" && version == expected && channel == "latest" && platform == "darwin" && arch == "arm64" && bundleId == "app.ecom.browser" && appName == "Ecom.app" && archive == "Ecom.tar.xz" && validMacSigning(signing, notarized) && sourceRevision.range(of: "^[a-f0-9]{40}$", options: .regularExpression) != nil && archiveSha256.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil && archiveBytes > 0, "artifact contract")
    }
    func verifyReleaseSignature(pinnedKey: String) throws {
        guard updatePublicKey == pinnedKey,
              let rawKey = Data(base64Encoded: pinnedKey), rawKey.count == 32,
              let encoded = releaseSignature, let signature = Data(base64Encoded: encoded),
              signature.count == 64 else { throw UpdateFailure.invalid("missing release signature or wrong update key") }
        let key = try Curve25519.Signing.PublicKey(rawRepresentation: rawKey)
        let fields = ["Ecom macOS update v1", String(schemaVersion), String(updateProtocol),
            packageName, version, channel, platform, arch, bundleId, appName, signing,
            String(notarized), pinnedKey, sourceRevision, archive, archiveSha256, String(archiveBytes)]
        try require(key.isValidSignature(signature, for: Data(fields.joined(separator: "\0").utf8)), "invalid Ecom release signature")
    }
}
final class RegistrySession: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(Self.allowed(request.url) ? request : nil)
    }
    static func allowed(_ url: URL?) -> Bool {
        url?.scheme == "https" && url?.host == "registry.npmjs.org" && url?.user == nil && url?.password == nil && (url?.port == nil || url?.port == 443)
    }
}
@MainActor
final class Updater: NSObject {
    let app: URL, owner: NSRunningApplication, current: String, currentSource: String, profile: String, channel: String, origin: String?
    let fm = FileManager.default
    let delegate = RegistrySession()
    let updatePublicKey: String?
    var downloadRequested = false
    enum FailureStage {
        case download, verification, directory, replacement, startup, restored
        var message: String {
            switch self {
            case .download: return "未能下载完整的更新包，请检查网络和可用空间后重试。"
            case .verification: return "更新包未通过校验或准备失败。当前版本未替换，请重新下载更新。"
            case .directory: return "无法创建更新目录。请确认 Ecom 位于可写的应用程序目录，且磁盘空间充足。"
            case .replacement: return "无法退出或替换当前版本。请正常退出 Ecom 后从「应用程序」重新打开。"
            case .startup: return "无法确认新版已正常启动，自动恢复未完成。请保留现有应用并联系支持。"
            case .restored: return "未能确认新版从安装位置正常启动，已恢复上一版本。请退出 Ecom 后从「应用程序」重新打开。"
            }
        }
    }
    var failureStage = FailureStage.download
    var manualCheckRequested = false
    let controller: String?
    var requestedAction: String?
    var updatePhase = "none"
    var progressWindow: NSPanel?
    func publishPhase(_ phase: String) {
        updatePhase = phase
        if phase != "downloading" { progressWindow?.orderOut(nil) }
        guard let controller else { return }
        DistributedNotificationCenter.default().postNotificationName(
            Notification.Name("app.ecom.update.status.\(owner.processIdentifier)"),
            object: app.path, userInfo: ["controller": controller, "phase": phase],
            deliverImmediately: true)
    }
    @objc nonisolated func receiveMenuCommand(_ notice: Notification) {
        guard let token = notice.userInfo?["controller"] as? String,
              let action = notice.userInfo?["action"] as? String,
              ["show", "restart"].contains(action) else { return }
        Task { @MainActor [weak self] in
            guard let self, let accepted = updateMenuAction(token: token, action: action, controller: self.controller) else { return }
            if self.updatePhase == "downloading" { self.showDownloadProgress(); return }
            self.requestedAction = accepted
        }
    }
    func showDownloadProgress() {
        if progressWindow == nil {
            let window = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 420, height: 140),
                styleMask: [.titled, .closable], backing: .buffered, defer: false)
            window.title = "Ecom 更新"; window.isReleasedWhenClosed = false
            let label = NSTextField(labelWithString: "正在下载并校验更新，完成后可从菜单选择重启。")
            label.frame = NSRect(x: 20, y: 75, width: 380, height: 40)
            let meter = NSProgressIndicator(frame: NSRect(x: 20, y: 40, width: 380, height: 16))
            meter.style = .bar; meter.isIndeterminate = true; meter.startAnimation(nil)
            window.contentView?.addSubview(label); window.contentView?.addSubview(meter)
            window.center(); progressWindow = window
        }
        progressWindow?.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true)
    }
    func nextMenuAction() async throws -> String? {
        while !processHasExited(owner) {
            if let action = requestedAction { requestedAction = nil; return action }
            try await Task.sleep(nanoseconds: 250_000_000)
        }
        return nil
    }
    func requestDownload(_ version: String) async throws -> Bool {
        if controller == nil { return ask("Ecom 有新版本 " + version, "当前版本 " + current + "。下载完成后会再次询问是否退出并安装。", "下载更新") }
        publishPhase("available")
        while let _ = try await nextMenuAction() {
            if ask("Ecom 有新版本 " + version, "下载将在后台执行，完成后可从菜单选择重启更新。", "下载更新") { return true }
        }
        return false
    }
    func requestRestart(_ version: String) async throws -> Bool {
        if controller == nil { return ask("更新已准备完成", "退出 Ecom 并安装 " + version + "？账号和容器数据保留。", "退出并安装") }
        publishPhase("ready")
        while let action = try await nextMenuAction() {
            if action == "restart" { return true }
            if ask("更新已准备完成", "退出 Ecom 并安装 " + version + "？账号和容器数据保留。", "重启并更新") { return true }
        }
        return false
    }
    lazy var session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil; config.urlCredentialStorage = nil
        config.timeoutIntervalForRequest = 60; config.timeoutIntervalForResource = 3600
        return URLSession(configuration: config, delegate: delegate, delegateQueue: nil)
    }()
    init(path: String, pid: pid_t, profilePath: String, cliOrigin: String?, controller: String? = nil) throws {
        if let controller { try require(UUID(uuidString: controller) != nil, "controller token") }
        self.controller = controller
        app = URL(fileURLWithPath: path).standardizedFileURL.resolvingSymlinksInPath()
        guard let bundle = Bundle(url: app), let process = NSRunningApplication(processIdentifier: pid),
              let version = bundle.object(forInfoDictionaryKey: "EcomReleaseVersion") as? String,
              let source = bundle.object(forInfoDictionaryKey: "EcomSourceRevision") as? String else { throw UpdateFailure.invalid("application") }
        try require(app.lastPathComponent == "Ecom.app" && bundle.bundleIdentifier == "app.ecom.browser" && process.bundleIdentifier == "app.ecom.browser" && process.bundleURL?.resolvingSymlinksInPath() == app && knownInstalledPackage(bundle.object(forInfoDictionaryKey: "EcomUpdatePackage") as? String ?? ""), "application identity")
        let selectedChannel = bundle.object(forInfoDictionaryKey: "EcomUpdateChannel") as? String ?? "latest"
        try require(selectedChannel == "latest" || (selectedChannel == "next" && bundle.object(forInfoDictionaryKey: "EcomUpdateTestSeed") as? Bool == true), "update channel")
        try require(profilePath.hasPrefix("/") && !profilePath.contains("\0"), "profile path")
        _ = try stableVersion(version); current = version; currentSource = source; owner = process
        profile = profilePath; channel = selectedChannel; origin = allowedOrigin(cliOrigin)
        updatePublicKey = bundle.object(forInfoDictionaryKey: "EcomUpdatePublicKey") as? String
        super.init()
        if controller != nil {
            DistributedNotificationCenter.default().addObserver(self, selector: #selector(receiveMenuCommand(_:)),
                name: Notification.Name("app.ecom.update.request.\(pid)"), object: app.path,
                suspensionBehavior: .deliverImmediately)
        }
    }
    func ask(_ title: String, _ message: String, _ action: String) -> Bool {
        let alert = NSAlert(); alert.messageText = title; alert.informativeText = message
        alert.addButton(withTitle: action); alert.addButton(withTitle: "稍后")
        NSApp.activate(ignoringOtherApps: true)
        return alert.runModal() == .alertFirstButtonReturn
    }
    func checkResponse(_ response: URLResponse, maxBytes: Int = 1_500_000_000) throws {
        try require((response as? HTTPURLResponse)?.statusCode == 200 && RegistrySession.allowed(response.url) && response.expectedContentLength <= maxBytes, "registry response")
    }
    func installedIdentityMatches() throws -> Bool {
        // Read directly from disk because Bundle caches values across replacements.
        let url = app.appendingPathComponent("Contents/Info.plist")
        let installed = try PropertyListSerialization.propertyList(from: Data(contentsOf: url), format: nil) as? [String: Any]
        return installed?["EcomReleaseVersion"] as? String == current &&
            installed?["EcomSourceRevision"] as? String == currentSource
    }
    func runningInstalledApplications() -> [NSRunningApplication] {
        NSRunningApplication.runningApplications(withBundleIdentifier: "app.ecom.browser").filter {
            $0.bundleURL?.resolvingSymlinksInPath() == app && !processHasExited($0)
        }
    }
    func waitForUpdatedApplication() async throws {
        var readyPid: pid_t?
        for _ in 0..<30 {
            try await Task.sleep(nanoseconds: 1_000_000_000)
            guard let running = runningInstalledApplications().first(where: {
                $0.isFinishedLaunching && $0.executableURL?.resolvingSymlinksInPath() ==
                    app.appendingPathComponent("Contents/MacOS/Ecom")
            }) else { readyPid = nil; continue }
            if readyPid == running.processIdentifier { return }
            readyPid = running.processIdentifier
        }
        throw UpdateFailure.invalid("updated application did not finish launching")
    }
    func check(targetVersion: String? = nil) async throws -> Bool {
        downloadRequested = false
        failureStage = .download
        manualCheckRequested = requestedAction != nil
        requestedAction = nil
        if let targetVersion { _ = try stableVersion(targetVersion) }
        let url = URL(string: "https://registry.npmjs.org/@lumyne%2fecom-macos-arm64/" + (targetVersion ?? channel))!
        let (data, response) = try await session.data(from: url)
        // An unpublished first version is an ordinary no-update result.
        if (response as? HTTPURLResponse)?.statusCode == 404 { publishPhase("none"); return false }
        try checkResponse(response, maxBytes: 1_000_000)
        try require(data.count <= 1_000_000, "metadata size")
        guard let metadata = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              metadata["name"] as? String == "@lumyne/ecom-macos-arm64",
              let version = metadata["version"] as? String,
              let dist = metadata["dist"] as? [String: Any],
              let tarball = dist["tarball"] as? String, let downloadURL = URL(string: tarball),
              let integrity = dist["integrity"] as? String else { throw UpdateFailure.invalid("registry metadata") }
        try require(RegistrySession.allowed(downloadURL) && integrity.hasPrefix("sha512-"), "registry integrity")
        try require(targetVersion == nil || targetVersion == version, "unexpected repair target")
        if processHasExited(owner) { return false }
        if !(try newer(version, than: current)) {
            publishPhase("none")
            if manualCheckRequested {
                let alert = NSAlert(); alert.messageText = "Ecom 已是最新版本"
                alert.informativeText = "当前版本 \(current)，更新渠道 \(channel)。"
                alert.addButton(withTitle: "知道了"); NSApp.activate(ignoringOtherApps: true); alert.runModal()
            }
            return false
        }
        if manualCheckRequested { requestedAction = "show" }
        if !(try await requestDownload(version)) { return false }
        downloadRequested = true
        publishPhase("downloading")
        let work = fm.temporaryDirectory.appendingPathComponent("ecom-update-" + UUID().uuidString)
        try fm.createDirectory(at: work, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        defer { try? fm.removeItem(at: work) }
        let (download, downloadResponse) = try await session.download(from: downloadURL)
        try checkResponse(downloadResponse)
        let tgz = work.appendingPathComponent("payload.tgz"); try fm.moveItem(at: download, to: tgz)
        let size = try tgz.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        failureStage = .verification
        try require(size > 0 && size <= 1_500_000_000 && "sha512-" + (try digest(tgz, sha512: true)) == integrity, "tarball checksum")
        let entries = try run("/usr/bin/tar", ["-tzf", tgz.path]).split(separator: "\n").map(String.init)
        let expected = Set(["package/package.json", "package/artifact.json", "package/Ecom.tar.xz", "package/LICENSE"])
        try require(Set(entries) == expected && entries.count == expected.count, "package contents")
        for name in ["artifact.json", "Ecom.tar.xz", "package.json"] {
            try run("/usr/bin/tar", ["-xOzf", tgz.path, "package/" + name], output: work.appendingPathComponent(name))
        }
        let manifest = try JSONDecoder().decode(Artifact.self, from: Data(contentsOf: work.appendingPathComponent("artifact.json")))
        try manifest.validate(version: version)
        let installedIsFormal = Bundle(url: app)?.object(forInfoDictionaryKey: "EcomReleaseSigning") as? String == "developer-id"
        try require(!installedIsFormal || manifest.notarized, "refusing to replace the Developer ID installation with a legacy payload")
        if let updatePublicKey {
            try manifest.verifyReleaseSignature(pinnedKey: updatePublicKey)
        } else {
            // A legacy standalone repair can still perform its original transaction.
            try require(targetVersion != nil && !manifest.notarized, "missing installed Ecom update key")
        }
        let packed = try JSONSerialization.jsonObject(with: Data(contentsOf: work.appendingPathComponent("package.json"))) as? [String: Any]
        try require(packed?["name"] as? String == manifest.packageName && packed?["version"] as? String == version, "packed identity")
        let archive = work.appendingPathComponent("Ecom.tar.xz")
        try require(try digest(archive) == manifest.archiveSha256 && archive.resourceValues(forKeys: [.fileSizeKey]).fileSize == manifest.archiveBytes, "archive checksum")
        try safeArchivePaths(run("/usr/bin/tar", ["-tf", archive.path]), prefix: "Ecom.app/")
        let parent = app.deletingLastPathComponent()
        failureStage = .directory
        try require(fm.isWritableFile(atPath: parent.path) && !app.path.hasPrefix("/Volumes/"), "install Ecom into a writable Applications directory")
        let staging = parent.appendingPathComponent(".ecom-stage-" + UUID().uuidString)
        try fm.createDirectory(at: staging, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        defer { try? fm.removeItem(at: staging) }
        failureStage = .verification
        try run("/usr/bin/tar", ["-xf", archive.path, "-C", staging.path])
        let candidate = staging.appendingPathComponent("Ecom.app")
        try validateBundleLinks(candidate)
        guard let bundle = Bundle(url: candidate) else { throw UpdateFailure.invalid("candidate bundle") }
        try require(bundle.bundleIdentifier == manifest.bundleId && bundle.object(forInfoDictionaryKey: "EcomReleaseVersion") as? String == version && bundle.object(forInfoDictionaryKey: "EcomSourceRevision") as? String == manifest.sourceRevision && bundle.object(forInfoDictionaryKey: "EcomUpdateProtocol") as? Int == 1 && bundle.object(forInfoDictionaryKey: "EcomUpdatePackage") as? String == manifest.packageName, "candidate identity")
        try require(bundle.object(forInfoDictionaryKey: "EcomUpdateChannel") as? String == "latest" && bundle.object(forInfoDictionaryKey: "EcomUpdateTestSeed") as? Bool != true, "production candidate channel")
        try run("/usr/bin/codesign", ["--verify", "--deep", "--strict", candidate.path])
        try verifyArm64(candidate.appendingPathComponent("Contents/MacOS/Ecom"))
        if let updatePublicKey {
            try require(bundle.object(forInfoDictionaryKey: "EcomUpdatePublicKey") as? String == updatePublicKey,
                        "candidate update key changed")
            if manifest.notarized {
                try require(bundle.object(forInfoDictionaryKey: "EcomReleaseSigning") as? String == manifest.signing,
                            "candidate signing policy")
                try prepareFormalUpdate(candidate)
            } else {
                try prepareAuthenticatedCandidate(candidate)
            }
        }
        if processHasExited(owner) { return false }
        if !(try await requestRestart(version)) { return false }
        failureStage = .replacement
        try require(owner.bundleURL?.resolvingSymlinksInPath() == app && owner.bundleIdentifier == "app.ecom.browser", "owner changed")
        let backup = parent.appendingPathComponent("Ecom.previous-" + current + "-" + UUID().uuidString + ".app")
        do {
            try require(owner.terminate() || processHasExited(owner), "normal quit refused")
            for _ in 0..<120 {
                if processHasExited(owner) { break }
                try await Task.sleep(nanoseconds: 500_000_000)
            }
            try require(processHasExited(owner), "quit timed out; application preserved")
            try require(try installedIdentityMatches(), "installed application changed")
            try require(runningInstalledApplications().isEmpty, "application reopened")
            try activateBundle(app: app, candidate: candidate, backup: backup)
        } catch {
            if processHasExited(owner), (try? installedIdentityMatches()) == true,
               runningInstalledApplications().isEmpty {
                _ = try? run("/usr/bin/open", ["-n", app.path, "--args"] + relaunchArguments(profile: profile, origin: origin))
            }
            throw error
        }
        failureStage = .startup
        do {
            try run("/usr/bin/open", ["-n", app.path, "--args"] + relaunchArguments(profile: profile, origin: origin))
            try await waitForUpdatedApplication()
        } catch {
            // Keep both artifacts. Recovery never writes website profile data.
            let started = runningInstalledApplications()
            for process in started { _ = process.terminate() }
            for _ in 0..<120 {
                if started.allSatisfy(processHasExited) { break }
                try await Task.sleep(nanoseconds: 500_000_000)
            }
            try require(started.allSatisfy(processHasExited), "recovery awaits normal quit; previous application retained")
            try restoreBundle(app: app, backup: backup, failed: parent.appendingPathComponent("Ecom.failed-" + UUID().uuidString + ".app"))
            failureStage = .restored
            _ = try? run("/usr/bin/open", ["-n", app.path, "--args"] + relaunchArguments(profile: profile, origin: origin))
            throw error
        }
        return true
    }
}

#if !ECOM_REPAIR
@main
struct Main {
    @MainActor static func main() {
        if CommandLine.arguments == [CommandLine.arguments[0], "--self-test"] {
            do {
                try require(try newer("0.2.0", than: "0.1.99"), "comparison")
                try require(try !newer("0.1.0", than: "0.1.0"), "equal")
                let controller = UUID().uuidString
                try require(updateMenuAction(token: controller, action: "restart", controller: controller) == "restart", "menu restart consent")
                try require(updateMenuAction(token: UUID().uuidString, action: "restart", controller: controller) == nil && updateMenuAction(token: controller, action: "apply", controller: controller) == nil && updateMenuAction(token: controller, action: "restart", controller: nil) == nil, "menu control boundary")
                for invalid in ["1.0", "1.0.0-next.1", "-1.0.0", "1.0.0/../../"] {
                    do { _ = try stableVersion(invalid); fatalError("accepted invalid version") } catch {}
                }
                try safeArchivePaths("Ecom.app/Contents/MacOS/Ecom\n", prefix: "Ecom.app/")
                for invalid in ["/tmp/Ecom.app/x", "Ecom.app/../outside", "Other.app/x"] {
                    do { try safeArchivePaths(invalid, prefix: "Ecom.app/"); fatalError("accepted unsafe archive") } catch {}
                }
                try require(!RegistrySession.allowed(URL(string: "https://registry.npmjs.org.evil.test/x")), "host check")
                try require(relaunchArguments(profile: "/tmp/Ecom 账号") == ["--user-data-dir=/tmp/Ecom 账号", "--restore-last-session"], "profile restoration")
                try require(relaunchArguments(profile: "/tmp/profile", origin: "https://sycm.taobao.com/").last == "--ecom-native-cli-origin=https://sycm.taobao.com/", "CLI origin restoration")
                try require(allowedOrigin("https://user:password@example.com/") == nil && allowedOrigin("http://example.com/") == nil && allowedOrigin("https://example.com/path") == nil, "CLI origin restriction")
                try require(knownInstalledPackage("@petercjl/ecom-macos-arm64") && knownInstalledPackage("@lumyne/ecom-macos-arm64") && !knownInstalledPackage("@other/ecom-macos-arm64"), "migration package boundary")
                try transactionSelfTest()
                try verifyArm64(URL(fileURLWithPath: CommandLine.arguments[0]))
                print("Ecom updater contract self-test passed")
            } catch { fputs("Updater self-test failed\n", stderr); exit(1) }
            return
        }
        if CommandLine.arguments.count == 4 && CommandLine.arguments[1] == "--migrate-legacy" &&
            CommandLine.arguments[3] == "--yes" {
            do {
                let helper = URL(fileURLWithPath: CommandLine.arguments[0]).standardizedFileURL.resolvingSymlinksInPath()
                let source = helper.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
                let installed = CommandLine.arguments[2]
                try require(installed.hasPrefix("/"), "use an absolute Ecom.app installation path")
                let backup = try migrateLegacy(from: source, to: URL(fileURLWithPath: installed))
                print("Ecom migrated. Previous application: " + backup.path)
            } catch { fputs("Ecom migration stopped: \(error)\n", stderr); exit(1) }
            return
        }
        let controls = CommandLine.arguments.dropFirst().filter { $0.hasPrefix("--controller=") }
        let arguments = CommandLine.arguments.filter { !$0.hasPrefix("--controller=") }
        guard controls.count <= 1, (4...5).contains(arguments.count), let pid = Int32(arguments[2]) else { exit(2) }
        let controller = controls.first.map { String($0.dropFirst("--controller=".count)) }
        _ = NSApplication.shared; NSApp.setActivationPolicy(.accessory)
        do {
            let updater = try Updater(path: arguments[1], pid: pid, profilePath: arguments[3], cliOrigin: arguments.count == 5 ? arguments[4] : nil, controller: controller)
            NSApp.applicationIconImage = NSWorkspace.shared.icon(forFile: updater.app.path)
            // Process-scoped lock avoids duplicate helpers without persisting a stale PID.
            let lockPath = updater.app.path + ".update-lock"
            let fd = open(lockPath, O_CREAT | O_RDWR | O_NOFOLLOW, 0o600)
            guard fd >= 0 else { exit(0) }
            var acquired = false
            // The prior helper can still be checking startup after an update.
            for _ in 0..<100 {
                if flock(fd, LOCK_EX | LOCK_NB) == 0 { acquired = true; break }
                usleep(200_000)
            }
            guard acquired else { close(fd); exit(0) }
            Task { @MainActor in
                while !processHasExited(updater.owner) {
                    do { if try await updater.check() { break } }
                    catch {
                        NSLog("Ecom update check failed: %@", String(describing: error))
                        updater.publishPhase(updater.downloadRequested ? "available" : "none")
                        if updater.downloadRequested || updater.manualCheckRequested {
                            let alert = NSAlert(); alert.messageText = "Ecom 更新未完成"
                            alert.informativeText = updater.downloadRequested
                                ? updater.failureStage.message
                                : "无法连接更新服务。请检查网络或代理设置后，从帮助菜单重试。当前版本 \(updater.current)。"
                            alert.addButton(withTitle: "知道了"); NSApp.activate(ignoringOtherApps: true); alert.runModal()
                        }
                    }
                    // Wake periodically to stop alongside the owning browser.
                    for _ in 0..<21600 {
                        if processHasExited(updater.owner) || updater.requestedAction != nil { break }
                        try? await Task.sleep(nanoseconds: 1_000_000_000)
                    }
                }
                close(fd); NSApp.terminate(nil)
            }
            NSApp.run()
        } catch { exit(2) }
    }
}
#endif
