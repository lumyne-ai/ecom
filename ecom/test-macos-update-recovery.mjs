import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { verifyNotarizedApp } from './macos-release-signing.mjs';

// Development-only integration test. Production updater definitions are read
// from their canonical source; the test entry never enters the application.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [source, requestedOutput, actualPredecessor] = process.argv.slice(2);
function run(file, args) {
  const result = spawnSync(file, args, { encoding: 'utf8' });
  if (result.error || result.status !== 0) throw new Error(result.stderr || result.error?.message || 'Recovery test failed');
  return result.stdout;
}
try {
  if (process.platform !== 'darwin' || process.arch !== 'arm64' || !source || !requestedOutput) throw new Error('Usage: node ecom/test-macos-update-recovery.mjs <verified Ecom.app> <new output directory> [<actual legacy Ecom.app>]');
  const app = fs.realpathSync(source), output = path.resolve(requestedOutput);
  if (fs.existsSync(output)) throw new Error('Existing output preserved; choose a new directory');
  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
  const info = JSON.parse(run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path.join(app, 'Contents/Info.plist')]));
  if (info.CFBundleIdentifier !== 'app.ecom.browser' || info.EcomUpdateChannel !== 'latest' || info.EcomUpdateTestSeed) throw new Error('Expected the verified production bundle');
  fs.mkdirSync(output, { mode: 0o700 });
  const formal = info.EcomReleaseSigning === 'developer-id';
  if (formal) verifyNotarizedApp(app);
  const work = path.join(output, '.recovery.noindex');
  fs.mkdirSync(work, { mode: 0o700 });
  const seed = path.join(work, 'predecessor');
  let predecessor = actualPredecessor && fs.realpathSync(actualPredecessor);
  let predecessorInfo;
  if (predecessor) {
    run('/usr/bin/codesign', ['--verify', '--deep', '--strict', predecessor]);
    predecessorInfo = JSON.parse(run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path.join(predecessor, 'Contents/Info.plist')]));
    if (predecessorInfo.EcomReleaseSigning === 'developer-id') verifyNotarizedApp(predecessor);
  } else {
    run(process.execPath, [path.join(root, 'ecom/create-update-seed.mjs'), app, seed]);
    predecessor = path.join(seed, 'Ecom.app');
  }
  const canonical = fs.readFileSync(path.join(root, 'ecom/updater/EcomUpdater.swift'), 'utf8');
  const entry = '\n#if !ECOM_REPAIR\n@main\nstruct Main {';
  if (canonical.split(entry).length !== 2) throw new Error('Updater test entry boundary changed');
  const testSource = canonical.slice(0, canonical.indexOf(entry)) + `
@main struct RecoveryTest {
    static func main() throws {
        let fm = FileManager.default
        let source = URL(fileURLWithPath: CommandLine.arguments[1])
        let old = URL(fileURLWithPath: CommandLine.arguments[2])
        let work = URL(fileURLWithPath: CommandLine.arguments[3])
        let app = work.appendingPathComponent("Ecom.app")
        let staging = work.appendingPathComponent(".ecom-stage-" + UUID().uuidString)
        try fm.createDirectory(at: staging, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        let candidate = staging.appendingPathComponent("Ecom.app")
        let store = RollbackStore(app: app)
        let failed = staging.appendingPathComponent("failed.app")
        try fm.copyItem(at: old, to: app)
        let profile = work.appendingPathComponent("isolated-profile")
        try fm.createDirectory(at: profile, withIntermediateDirectories: false)
        let sentinel = profile.appendingPathComponent("retained-data")
        try Data("isolated-profile-preserved".utf8).write(to: sentinel, options: .withoutOverwriting)
        let expected = try digest(sentinel)
        func version(_ bundle: URL) throws -> String? {
            let data = try Data(contentsOf: bundle.appendingPathComponent("Contents/Info.plist"))
            let info = try PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any]
            return info?["EcomReleaseVersion"] as? String
        }
        let targetVersion = try version(source)
        let previousVersion = try version(old)
        try require(try newer(targetVersion ?? "", than: previousVersion ?? "") && version(app) == previousVersion,
                    "predecessor version")
        let migrate = CommandLine.arguments[4] == "migrate"
        let backup = try store.destination(version: previousVersion ?? "")
        let previous: URL
        if migrate {
            previous = try migrateLegacy(from: source, to: app)
            try verifyFormalBundle(app)
        } else {
            try fm.copyItem(at: source, to: candidate)
            if CommandLine.arguments[4] == "formal" {
                let binary = candidate.appendingPathComponent("Contents/MacOS/Ecom")
                let key = "com.apple.quarantine"
                for item in [candidate, binary] {
                    try run("/usr/bin/xattr", ["-w", key, "0081;00000000;Ecom;", item.path])
                    try require(try run("/usr/bin/xattr", [item.path]).contains(key), "missing test attribute")
                }
                try validateBundleLinks(candidate)
                try prepareFormalUpdate(candidate)
                for item in [candidate, binary] {
                    try require(try !run("/usr/bin/xattr", [item.path]).contains(key), "quarantine retained")
                }
                try require(try digest(binary) == digest(source.appendingPathComponent("Contents/MacOS/Ecom")), "binary changed")
            }
            try activateBundle(app: app, candidate: candidate, backup: backup)
            previous = backup
        }
        try require(try version(app) == targetVersion && version(previous) == previousVersion, "real bundle activation")
        try run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app.path])
        let legacy = work.appendingPathComponent("Ecom.previous-" + UUID().uuidString + ".app")
        let rejected = work.appendingPathComponent("Ecom.failed-" + UUID().uuidString + ".app")
        let unrelated = work.appendingPathComponent("Ecom.previous-" + UUID().uuidString + ".app")
        try fm.createSymbolicLink(at: unrelated, withDestinationURL: profile)
        try fm.copyItem(at: previous, to: legacy)
        try fm.copyItem(at: app, to: rejected)
        store.reconcile(current: targetVersion!, preferred: previous)
        try require(try fm.contentsOfDirectory(atPath: store.directory.path) == [previous.lastPathComponent] &&
                    !fm.fileExists(atPath: legacy.path) && !fm.fileExists(atPath: rejected.path) &&
                    fm.fileExists(atPath: unrelated.path), "bounded rollback and legacy cleanup")
        try fm.moveItem(at: previous, to: legacy)
        store.reconcile(current: targetVersion!)
        store.reconcile(current: targetVersion!)
        let retained = try fm.contentsOfDirectory(at: store.directory, includingPropertiesForKeys: nil)
        try require(try retained.count == 1 && version(retained[0]) == previousVersion &&
                    !fm.fileExists(atPath: legacy.path), "legacy adoption and repeat cleanup")
        try restoreBundle(app: app, backup: retained[0], failed: failed)
        try require(try version(app) == previousVersion && version(failed) == targetVersion, "real bundle rollback")
        try run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app.path])
        do {
            try activateBundle(app: app, candidate: work.appendingPathComponent("missing.app"), backup: backup)
            throw UpdateFailure.invalid("missing candidate accepted")
        } catch {
            try require(try version(app) == previousVersion && !fm.fileExists(atPath: backup.path), "failed activation preserved original")
        }
        try fm.removeItem(at: staging)
        try require(!fm.fileExists(atPath: failed.path), "failed candidate cleanup")
        try require(try digest(sentinel) == expected, "profile preservation")
        print("Actual signed Ecom bundle activation, rollback and failed activation passed")
    }
}
`;
  const swift = path.join(output, 'RecoveryTest.swift');
  fs.writeFileSync(swift, testSource, { flag: 'wx', mode: 0o600 });
  const executable = path.join(output, 'RecoveryTest');
  if (fs.existsSync(executable)) throw new Error('Existing test executable preserved');
  run('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-O', '-warnings-as-errors', '-parse-as-library', '-target', 'arm64-apple-macos13.0', swift, '-o', executable]);
  const migration = Boolean(actualPredecessor && formal && predecessorInfo.EcomReleaseSigning !== 'developer-id');
  run(executable, [app, predecessor, work, migration ? 'migrate' : formal ? 'formal' : 'transaction']);
  fs.rmSync(work, { recursive: true });
  const evidence = { ok: true, sourceRevision: info.EcomSourceRevision, version: info.EcomReleaseVersion, previousVersion: predecessorInfo?.EcomReleaseVersion ?? null, actualSignedBundle: true, actualPredecessor: Boolean(actualPredecessor), developerIDMigration: migration, productionTransactionFunctions: true, activation: true, boundedRollback: true, legacyCleanup: true, rollback: true, failedActivationPreservesOriginal: true, isolatedProfilePreserved: true, browserLaunched: false, networkUpdateTest: false };
  fs.writeFileSync(path.join(output, 'recovery-evidence.json'), JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify({ ...evidence, output }));
} catch (error) { console.error(error.message); process.exitCode = 1; }
