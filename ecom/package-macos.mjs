import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { artifactManifest, payloadPackage, sha256, signReleaseManifest, validateRelease } from './release-contract.mjs';
import { git } from './workspace.mjs';
import { developerIDRequirement, macReleaseIdentity, notarize, verifyNotarizedApp, verifyNotarizedDmg } from './macos-release-signing.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options });
  if (result.error || result.status !== 0) throw new Error(result.stderr || result.error?.message || command + ' failed');
  return result.stdout.trim();
}
function writeNew(file, contents) {
  if (fs.existsSync(file)) throw new Error('Output already exists: ' + file);
  fs.writeFileSync(file, contents, { flag: 'wx' });
}
export function packNativePayload(payload, output) {
  const npm = fs.realpathSync(run('/usr/bin/which', ['npm']));
  run(process.execPath, [npm, 'pack', '--ignore-scripts', '--json', '--pack-destination', output], { cwd: payload });
}
export function verifyMacArchitecture(executable) {
  run('/usr/bin/lipo', [executable, '-verify_arch', 'arm64']);
}
export async function auditMacBundle(app) {
  const forbidden = new Set(['.git', '.npmrc', '.env', 'Cookies', 'Login Data', 'Local State', 'Preferences', 'History', 'DevToolsActivePort']);
  const privatePaths = [...new Set([os.homedir() + '/', root + '/'])].map(value => Buffer.from(value));
  const overlap = Math.max(...privatePaths.map(value => value.length)) - 1;
  async function visit(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (forbidden.has(entry.name)) throw new Error('Runtime/private file in application: ' + path.relative(app, file));
      if (entry.isSymbolicLink()) {
        if (!fs.realpathSync(file).startsWith(app + path.sep)) throw new Error('External application symlink');
      } else if (entry.isDirectory()) await visit(file);
      else if (entry.isFile()) {
        let tail = Buffer.alloc(0);
        for await (const chunk of fs.createReadStream(file)) {
          const data = Buffer.concat([tail, chunk]);
          if (privatePaths.some(value => data.includes(value))) throw new Error('Private build path embedded in application: ' + path.relative(app, file));
          tail = data.subarray(Math.max(0, data.length - overlap));
        }
      } else throw new Error('Unsupported application file type');
    }
  }
  await visit(app);
}
export function signMacBundle(app, sourceRoot = root, signing = {}) {
  const chromiumApp = fs.existsSync(path.join(sourceRoot, '../chrome/app/app-entitlements.plist')) ? path.resolve(sourceRoot, '../chrome/app') : path.join(sourceRoot, '.brave-build/src/chrome/app');
  const signArgs = signing.signArgs ?? ['--sign', '-'];
  const preserve = signing.hardened ? 'entitlements' : 'entitlements,flags,runtime';
  const entries = [];
  function visit(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) { visit(file); entries.push({ file, directory: true }); }
      else if (entry.isFile()) entries.push({ file, directory: false });
    }
  }
  visit(app);
  const machoMagic = new Set(['cffaedfe', 'cefaedfe', 'feedfacf', 'feedface', 'cafebabe', 'bebafeca']);
  for (const entry of entries) {
    if (entry.directory) {
      if (!/\.(app|framework|xpc)$/.test(entry.file)) continue;
    } else {
      const fd = fs.openSync(entry.file, 'r'); const bytes = Buffer.alloc(4);
      try { if (fs.readSync(fd, bytes, 0, 4, 0) !== 4 || !machoMagic.has(bytes.toString('hex'))) continue; }
      finally { fs.closeSync(fd); }
    }
    const args = ['--force', ...signArgs, '--preserve-metadata=' + preserve];
    if (entry.directory && entry.file.endsWith('.app')) {
      const template = /(?:\(| )Renderer\)\.app$/.test(entry.file) ? 'helper-renderer-entitlements.plist' : /(?:\(| )GPU\)\.app$/.test(entry.file) ? 'helper-gpu-entitlements.plist' : null;
      if (template) args.push('--entitlements', path.join(chromiumApp, template));
    }
    run('/usr/bin/codesign', [...args, entry.file]);
  }
  const requirement = signing.requirement ? ['-r=designated => ' + signing.requirement] : [];
  run('/usr/bin/codesign', ['--force', ...signArgs, ...requirement, '--entitlements', path.join(chromiumApp, 'app-entitlements.plist'), app]);
  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
  if (signing.requirement) {
    run('/usr/bin/codesign', ['--verify', '-R=' + signing.requirement, app]);
  }
}
async function shareHelperResources(app, output, version) {
  const framework = path.join(app, 'Contents/Frameworks/Ecom Framework.framework/Versions', version);
  const resource = 'brave_resources.pak';
  const canonical = path.join(framework, 'Resources', resource);
  const helpers = path.join(framework, 'Helpers');
  const original = fs.lstatSync(canonical);
  const hash = await sha256(canonical);
  for (const helper of fs.readdirSync(helpers)) {
    if (!/^Ecom Helper \(Aperitif(?: Alerts| GPU| Renderer)?\)\.app$/.test(helper)) continue;
    const copy = path.join(helpers, helper, 'Contents/Resources', resource);
    const info = fs.lstatSync(copy);
    if (!original.isFile() || !info.isFile() || info.size !== original.size ||
        info.mode !== original.mode || await sha256(copy) !== hash) {
      throw new Error('Unexpected helper resource: ' + helper);
    }
    if (info.ino === original.ino && info.dev === original.dev) continue;
    // Keep the helper's bundle-relative path while sharing the sealed bytes.
    fs.renameSync(copy, path.join(output, helper + '.' + resource));
    fs.linkSync(canonical, copy);
  }
}

export function retainSimplifiedChinese(app, removedLocales) {
  function visit(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const child = path.join(directory, entry.name);
      if (entry.name.endsWith('.lproj') && entry.name !== 'Base.lproj' &&
          !/^zh_CN(?:_(?:FEMININE|MASCULINE|NEUTER))?\.lproj$/.test(entry.name)) {
        const backup = path.join(removedLocales, path.relative(app, child));
        fs.mkdirSync(path.dirname(backup), { recursive: true });
        if (fs.existsSync(backup)) throw new Error('Locale backup already exists');
        fs.renameSync(child, backup);
      } else {
        visit(child);
      }
    }
  }
  visit(app);
}
function scratchIdentity(directory) {
  const stat = fs.lstatSync(directory, { bigint: true });
  if (!stat.isDirectory() || stat.uid !== BigInt(process.getuid()) || (stat.mode & 0o077n))
    throw new Error('Unsafe packaging scratch directory');
  return stat.dev + ':' + stat.ino;
}

export async function packageMacos({ sourceApp, output, sourceRevision, sourceRoot = root, withInstaller = false, resume = false }) {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new Error('Currently verified target: macOS arm64');
  const config = validateRelease(JSON.parse(fs.readFileSync(path.join(sourceRoot, 'ecom/release-config.json'), 'utf8')));
  if (config.signing !== 'developer-id') throw new Error('Formal macOS packaging requires Developer ID');
  const stateFile = path.join(output, 'packaging-state.json');
  const scratch = path.join(output, '.packaging-scratch.noindex');
  const stage = path.join(scratch, withInstaller ? 'dmg-root' : 'app-stage');
  const app = path.join(stage, 'Ecom.app');
  const journal = path.join(output, 'notarization');
  let state;
  if (resume) {
    state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    if (state.sourceRevision !== sourceRevision || state.withInstaller !== withInstaller ||
        JSON.stringify(state.config) !== JSON.stringify(config)) throw new Error('Packaging source or configuration changed');
  }
  let releaseKey;
  if (config.updatePublicKey) {
    const keyPath = process.env.ECOM_MACOS_RELEASE_KEY_FILE || path.join(os.homedir(), '.local/state/ecom-release/macos-update-ed25519.pem');
    const revision = '0'.repeat(40);
    const fixture = artifactManifest(config, revision, '0'.repeat(64), 1);
    const keyInfo = fs.lstatSync(keyPath);
    if (!keyInfo.isFile() || keyInfo.uid !== process.getuid() || (keyInfo.mode & 0o077))
      throw new Error('The Ecom release key must be a private file owned by the current user');
    releaseKey = fs.readFileSync(keyPath);
    signReleaseManifest(fixture, releaseKey);
  }
  if (!resume) {
    if (fs.existsSync(output)) throw new Error('Choose a new output directory; existing artifacts are preserved');
    const infoFile = path.join(sourceApp, 'Contents/Info.plist');
    const metadata = JSON.parse(run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', infoFile]));
    if (metadata.CFBundleIdentifier !== config.bundleId || metadata.CFBundleExecutable !== 'Ecom') throw new Error('Expected a standalone Ecom release bundle, not Dev');
    if (git(sourceRoot, ['status', '--porcelain']) || git(sourceRoot, ['rev-parse', 'HEAD']) !== sourceRevision) throw new Error('Source must remain at the clean build revision');
    verifyMacArchitecture(path.join(sourceApp, 'Contents/MacOS/Ecom'));
    fs.mkdirSync(output, { recursive: true, mode: 0o700 });
    fs.mkdirSync(scratch, { mode: 0o700 });
    fs.mkdirSync(journal, { mode: 0o700 });
    fs.mkdirSync(stage);
    run('/usr/bin/ditto', [sourceApp, app]);
    retainSimplifiedChinese(app, path.join(scratch, 'excluded-locales'));
    await shareHelperResources(app, scratch, metadata.CFBundleShortVersionString);
    const resources = path.join(app, 'Contents/Frameworks/Ecom Framework.framework/Versions',
                                metadata.CFBundleShortVersionString, 'Resources');
    const locales = fs.readdirSync(resources).filter(name =>
      name.endsWith('.lproj') && fs.existsSync(path.join(resources, name, 'locale.pak')));
    if (!locales.includes('zh_CN.lproj') ||
        locales.some(name => !/^zh_CN(?:_(?:FEMININE|MASCULINE|NEUTER))?\.lproj$/.test(name))) {
      throw new Error('Expected only the Simplified Chinese interface locale');
    }
    const plist = path.join(app, 'Contents/Info.plist');
    fs.copyFileSync(plist, path.join(output, 'original-Info.plist'), fs.constants.COPYFILE_EXCL);
    // This is a newly created packaging copy; the build output stays intact.
    const packagedInfo = { ...metadata, CFBundleDevelopmentRegion: 'zh_CN', EcomReleaseVersion: config.version, EcomSourceRevision: sourceRevision, EcomUpdateProtocol: config.updateProtocol, EcomUpdatePackage: config.packageName, EcomUpdateChannel: config.channel, EcomReleaseSigning: config.signing };
    if (config.updatePublicKey) packagedInfo.EcomUpdatePublicKey = config.updatePublicKey;
    fs.writeFileSync(plist, JSON.stringify(packagedInfo));
    run('/usr/bin/plutil', ['-convert', 'xml1', plist]);
    const helpers = path.join(app, 'Contents/Helpers'); fs.mkdirSync(helpers, { recursive: true });
    const helper = path.join(helpers, 'EcomUpdater');
    if (fs.existsSync(helper)) throw new Error('Unexpected updater in build output');
    run('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-O', '-parse-as-library', '-target', 'arm64-apple-macos13.0', path.join(sourceRoot, 'ecom/updater/EcomUpdater.swift'), '-o', helper]);
    run(helper, ['--self-test']);
    const identity = macReleaseIdentity();
    signMacBundle(app, sourceRoot, { signArgs: ['--sign', identity, '--options', 'runtime', '--timestamp'], hardened: true });
    run('/usr/bin/codesign', ['--verify', '-R=' + developerIDRequirement, app]);
    await auditMacBundle(app);
    state = { sourceRevision, withInstaller, config, scratchId: scratchIdentity(scratch), buildEnvironment: {
      node: process.version, xcode: run('/usr/bin/xcodebuild', ['-version']).split('\n')[0],
      sdk: run('/usr/bin/xcrun', ['--sdk', 'macosx', '--show-sdk-version']),
      argsSha256: await sha256(path.resolve(sourceRoot, '../out/Release_arm64/args_generated.gni')),
    } };
    writeNew(stateFile, JSON.stringify(state));
  }
  return finalizeMacos({ output, stage, app, scratch, journal, state, releaseKey, sourceRoot });
}

async function finalizeMacos({ output, stage, app, scratch, journal, state, releaseKey, sourceRoot }) {
  const { config, sourceRevision, withInstaller, buildEnvironment } = state;
  const lock = path.join(output, 'finalization.lock');
  writeNew(lock, String(process.pid));
  try {
    const delivery = path.join(output, 'delivery');
    const archiveName = config.packageName.slice(1).replace('/', '-') + '-' + config.version + '.tgz';
    const dmgName = `Ecom-${config.version}-macos-arm64.dmg`;
    // Only retire this job's own unpacked copies after the delivery is durable.
    // A restart between rename and cleanup takes the same path.
    const finish = async () => {
      const receipt = JSON.parse(fs.readFileSync(path.join(delivery, 'release-receipt.json'), 'utf8'));
      const archive = path.join(delivery, 'npm', 'Ecom.tar.xz');
      if (receipt.sourceRevision !== sourceRevision || receipt.version !== config.version ||
          !receipt.npmInstallVerified || receipt.archiveSha256 !== await sha256(archive) ||
          receipt.tarballSha256 !== await sha256(path.join(delivery, archiveName)) ||
          (withInstaller && (!receipt.dmgInstallVerified || receipt.dmgSha256 !== await sha256(path.join(delivery, dmgName))))) {
        throw new Error('Finalized release bytes changed or verification missing');
      }
      if (fs.lstatSync(scratch, { throwIfNoEntry: false })) {
        if (scratchIdentity(scratch) !== state.scratchId) throw new Error('Packaging scratch directory changed');
        for (const name of fs.readdirSync(scratch).filter(name => name.startsWith('dmg-mount-'))) {
          const mount = path.join(scratch, name);
          if (!fs.lstatSync(mount).isDirectory() || fs.statSync(mount).dev !== fs.statSync(scratch).dev ||
              fs.readdirSync(mount).length) throw new Error('Detach packaging image before cleanup');
        }
        fs.rmSync(scratch, { recursive: true });
      }
      return { output: delivery, payload: path.join(delivery, 'npm'), archive,
        ...(withInstaller && { dmg: path.join(delivery, dmgName) }),
        tarball: path.join(delivery, archiveName), receipt };
    };
    if (fs.existsSync(delivery)) return await finish();
    if (scratchIdentity(scratch) !== state.scratchId) throw new Error('Packaging scratch directory changed');

    const jobName = config.version + '-' + path.basename(path.dirname(output));
    const submissionDir = kind => {
      const dir = path.join(journal, kind);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      return dir;
    };
    const appJournal = submissionDir('app');
    const zip = path.join(appJournal, 'Ecom-app-' + jobName + '.zip');
    if (!fs.existsSync(zip)) {
      const temporary = fs.mkdtempSync(path.join(scratch, 'zip-'));
      run('/usr/bin/ditto', ['-c', '-k', '--keepParent', app, path.join(temporary, 'upload.zip')]);
      fs.renameSync(path.join(temporary, 'upload.zip'), zip);
    }
    const appNotary = await notarize(zip, appJournal);
    run('/usr/bin/xcrun', ['stapler', 'staple', app]);
    verifyNotarizedApp(app);
    const deliveryStage = fs.mkdtempSync(path.join(scratch, 'delivery-'));
    let installer = {};
    if (withInstaller) {
      const dmgJournal = submissionDir('dmg');
      const upload = path.join(dmgJournal, 'Ecom-dmg-' + jobName + '.dmg');
      const applications = path.join(stage, 'Applications');
      if (!fs.existsSync(applications)) fs.symlinkSync('/Applications', applications);
      if (!fs.existsSync(upload)) {
        const temporary = path.join(deliveryStage, 'upload.dmg');
        run('/usr/bin/hdiutil', ['create', '-volname', 'Ecom', '-srcfolder', stage, '-format', 'UDZO', temporary]);
        run('/usr/bin/codesign', ['--sign', macReleaseIdentity(), '--timestamp', temporary]);
        fs.renameSync(temporary, upload);
      }
      const dmgNotary = await notarize(upload, dmgJournal);
      const dmg = path.join(deliveryStage, dmgName);
      fs.copyFileSync(upload, dmg, fs.constants.COPYFILE_EXCL);
      run('/usr/bin/xcrun', ['stapler', 'staple', dmg]);
      verifyNotarizedDmg(dmg);
      const mount = fs.mkdtempSync(path.join(scratch, 'dmg-mount-'));
      run('/usr/bin/hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mount, dmg]);
      try {
        const installed = path.join(deliveryStage, 'dmg-installed/Ecom.app');
        run('/usr/bin/ditto', [path.join(mount, config.appName), installed]);
        verifyNotarizedApp(installed);
        fs.rmSync(path.dirname(installed), { recursive: true });
      } finally {
        run('/usr/bin/hdiutil', ['detach', mount]);
      }
      installer = { dmg: dmgName, dmgSha256: await sha256(dmg), dmgNotary, dmgInstallVerified: true };
    }

    const payload = path.join(deliveryStage, 'npm');
    fs.mkdirSync(payload);
    const archive = path.join(payload, 'Ecom.tar.xz');
    run('/usr/bin/tar', ['-cJf', archive, '-C', stage, config.appName]);
    const manifest = signReleaseManifest(artifactManifest(config, sourceRevision,
      await sha256(archive), fs.statSync(archive).size), releaseKey);
    writeNew(path.join(payload, 'artifact.json'), JSON.stringify(manifest, null, 2) + '\n');
    writeNew(path.join(payload, 'package.json'), JSON.stringify(payloadPackage(config), null, 2) + '\n');
    fs.copyFileSync(path.join(sourceRoot, 'LICENSE'), path.join(payload, 'LICENSE'), fs.constants.COPYFILE_EXCL);
    packNativePayload(payload, deliveryStage);
    const tarball = path.join(deliveryStage, archiveName);
    if (!fs.statSync(tarball).isFile() || fs.statSync(tarball).size > 390_000_000) {
      throw new Error('Missing npm tarball or payload exceeds publication size budget');
    }
    const verification = fs.mkdtempSync(path.join(scratch, 'verify-npm-'));
    run('/usr/bin/tar', ['-xf', tarball, '-C', verification]);
    const extracted = path.join(verification, 'package/Ecom.tar.xz');
    if (await sha256(extracted) !== manifest.archiveSha256) throw new Error('Packed application archive differs');
    run('/usr/bin/tar', ['-xf', extracted, '-C', verification, '--no-same-owner']);
    verifyNotarizedApp(path.join(verification, config.appName));
    fs.rmSync(verification, { recursive: true });
    const receipt = { ...manifest, ...installer, appNotary, npmInstallVerified: true,
      tarball: archiveName, tarballSha256: await sha256(tarball), buildEnvironment, updaterSelfTest: true,
      codesignVerified: true, nativeSmokeTest: false, localUpdateRecoveryVerified: false,
      updateRoundTripVerified: false, published: false };
    writeNew(path.join(deliveryStage, 'release-receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
    fs.renameSync(deliveryStage, delivery);
    return await finish();
  } finally {
    fs.unlinkSync(lock);
  }
}
