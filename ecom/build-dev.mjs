import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { canonicalRepository, git, assertCommittedBuildEntries } from './workspace.mjs';
import { macosReleaseBuildArgs } from './build-macos.mjs';
import { retainSimplifiedChinese, signMacBundle } from './package-macos.mjs';
import { developerIDRequirement, macReleaseIdentity } from './macos-release-signing.mjs';

const root = canonicalRepository(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
const profile = path.join(root, '.brave-build/profiles/Ecom-Dev');
export function macosDevExecutables(repo, arch = process.arch) {
  const component = arch === 'x64' ? 'Component' : 'Component_' + arch;
  const relative = 'Ecom Dev.app/Contents/MacOS/Ecom Dev';
  return [
    path.join(repo, '.brave-build/mac-dev', relative),
    path.join(repo, '.brave-build/src/out', component, relative),
  ];
}
const [executable, legacyExecutable] = macosDevExecutables(root);
const app = path.resolve(executable, '../../..');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { if (error.code === 'ESRCH') return false; throw error; } };
const query = (file, args) => { const r = spawnSync(file, args, { encoding: 'utf8' }); if (r.error || r.status !== 0) throw r.error || new Error(r.stderr.trim()); return r.stdout.trim(); };

// Process identity is independent of a browser debugging endpoint.
export function findDevProcess(listing, expected) {
  const matches = [];
  for (const line of listing.split('\n')) {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+(.+)$/);
    if (!match) continue;
    const [, rawPid, rawUid, command] = match;
    if (!command.startsWith(expected.executable + ' ') || !command.split(' ').includes('--user-data-dir=' + expected.profile) || Number(rawUid) !== expected.uid) continue;
    const pid = Number(rawPid);
    if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error('Dev 进程 ID 无效');
    matches.push({ pid, command });
  }
  if (matches.length > 1) throw new Error('发现多个相同工作区 Dev 主进程，已停止重启');
  return matches[0] || null;
}
function runningDev() {
  const listing = query('ps', ['-axo', 'pid=,uid=,command=', '-ww']);
  const instances = [executable, legacyExecutable].flatMap(candidate => {
    const result = findDevProcess(listing, { executable: candidate, profile, uid: process.getuid() });
    if (!result) return [];
    if (query('ps', ['-p', String(result.pid), '-o', 'comm=']) !== candidate) {
      throw new Error('Dev 可执行文件身份不匹配，已保留原进程');
    }
    return [{ ...result, executable: candidate }];
  });
  if (instances.length > 1) throw new Error('发现多个使用固定 Dev Profile 的进程');
  return instances[0] || null;
}

async function quitDev(instance) {
  const current = runningDev();
  if (current?.pid !== instance.pid || current.command !== instance.command) throw new Error('Dev 实例已改变，已停止退出操作');
  // Chromium's POSIX handler routes SIGINT through its normal Exit() path.
  process.kill(instance.pid, 'SIGINT');
  for (let n = 0; n < 80 && alive(instance.pid); n++) await pause(250);
  if (alive(instance.pid)) throw new Error('Ecom Dev 尚未正常退出；请关闭该 Dev 窗口后重试');
}

async function verifyInteractiveDev(instance, endpointFile) {
  if (/--(?:remote-debugging|headless|enable-automation|auto-open-devtools-for-tabs)/.test(instance.command)) {
    throw new Error('Dev 普通启动参数包含调试或自动化开关');
  }

  // The browser process appears before Chromium asynchronously starts CDP.
  for (let attempt = 0; attempt < 80 && !fs.existsSync(endpointFile); attempt++) {
    if (!alive(instance.pid)) throw new Error('Dev 在调试端点就绪前退出');
    await pause(250);
  }

  const listeners = spawnSync('lsof', ['-nP', '-a', '-p', String(instance.pid), '-iTCP', '-sTCP:LISTEN', '-Fn'], { encoding: 'utf8' });
  if (!fs.existsSync(endpointFile)) {
    if (listeners.status === 1 && !listeners.stdout.trim()) return null;
    throw new Error('Dev 有 TCP 监听但未发布可验证的调试端点记录');
  }
  if (!fs.lstatSync(endpointFile).isFile()) throw new Error('Dev 调试端点记录不是普通文件');
  const [port, browserPath] = fs.readFileSync(endpointFile, 'utf8').trim().split(/\r?\n/);
  const addresses = listeners.stdout.split('\n').filter(line => line.startsWith('n')).map(line => line.slice(1));
  const address = '127.0.0.1:' + port;
  if (!/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535 ||
      !/^\/devtools\/browser\/[\da-f-]+$/i.test(browserPath ?? '') ||
      listeners.status !== 0 || addresses.length !== 1 || addresses[0] !== address) {
    throw new Error('Dev 未在端点记录指定的本机地址监听');
  }
  const response = await fetch('http://' + address + '/json/version', { redirect: 'error', signal: AbortSignal.timeout(3000) });
  if (!response.ok || (await response.json()).webSocketDebuggerUrl !== 'ws://' + address + browserPath) {
    throw new Error('Dev 的实际 CDP 端点与当前 Profile 记录不符');
  }
  return Number(port);
}

export const devRequirement = 'identifier "app.ecom.browser.dev" and ' + developerIDRequirement;

export function devSigningIdentity() {
  // A local self-signed certificate can get a different Keychain partition
  // after every relink. Keep the Apple team and the Dev identifier stable.
  return {
    signArgs: ['--sign', macReleaseIdentity(), '--options', 'runtime', '--timestamp=none'],
    hardened: true,
  };
}

function stageReleaseDev(runDir, signing) {
  const output = process.arch === 'x64' ? 'Release' : 'Release_' + process.arch;
  const releaseApp = path.join(root, '.brave-build/src/out', output, 'Ecom.app');
  const staged = path.join(runDir, 'Ecom Dev.app');
  query('/bin/cp', ['-cRp', releaseApp, staged]);
  const plist = path.join(staged, 'Contents/Info.plist');
  const id = query('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', plist]);
  if (id !== 'app.ecom.browser') throw new Error('Release 构建产物的应用标识不匹配');
  for (const [key, value] of Object.entries({
    CFBundleIdentifier: 'app.ecom.browser.dev',
    CFBundleExecutable: 'Ecom Dev',
    CFBundleName: 'Ecom Dev',
    CFBundleDisplayName: 'Ecom Dev',
    CFBundleDevelopmentRegion: 'zh_CN',
  })) {
    query('/usr/bin/plutil', ['-replace', key, '-string', value, plist]);
  }
  const binary = path.join(staged, 'Contents/MacOS/Ecom Dev');
  fs.renameSync(path.join(staged, 'Contents/MacOS/Ecom'), binary);
  fs.accessSync(binary, fs.constants.X_OK);
  retainSimplifiedChinese(staged, path.join(runDir, 'excluded-locales'));
  signMacBundle(staged, root, signing);
  query('/usr/bin/codesign', ['--verify', '--strict', '-R=' + devRequirement, staged]);
  return staged;
}

export function devBuildJobs(args) {
  const flags = args.filter(arg => arg === '--jobs' || arg.startsWith('--jobs='));
  if (!flags.length) return { args, jobs: undefined, ninjaArgs: [] };
  const value = flags[0].slice('--jobs='.length);
  if (flags.length !== 1 || !/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) > 256) {
    throw new Error('请用 --jobs=<1 至 256 的整数> 指定本次编译并发');
  }
  return { args: args.filter(arg => !flags.includes(arg)), jobs: Number(value), ninjaArgs: ['--ninja', 'j:' + value] };
}

async function main() {
  if (process.argv.includes('--help')) { console.log('用法：node ecom/build-dev.mjs [--source-ref <已提交版本>] [--cdp-port=<固定端口>] [--jobs=<并发数>]\n本地增量编译成功后，正常退出并重新启动当前工作区的 Ecom Dev。本次并发覆盖不修改日常默认配置。当前验证平台：macOS。'); return; }
  const launchArgs = process.argv.slice(2);
  const concurrency = devBuildJobs(launchArgs);
  const cdpFlags = concurrency.args.filter(arg => arg.startsWith('--cdp-port='));
  const port = cdpFlags[0]?.slice('--cdp-port='.length);
  if (cdpFlags.length && (cdpFlags.length !== 1 || !/^[1-9][0-9]{0,4}$/.test(port ?? '') || Number(port) > 65535)) {
    throw new Error('请用 --cdp-port=<固定端口> 指定一个 1 至 65535 的端口');
  }
  const args = concurrency.args.filter(arg => !cdpFlags.includes(arg));
  if (args.length && (args.length !== 2 || args[0] !== '--source-ref' || args[1].startsWith('--'))) throw new Error('支持 --source-ref <已提交版本>、--cdp-port=<固定端口> 和 --jobs=<并发数>；使用 --help 查看用法');
  if (process.platform !== 'darwin') throw new Error('此入口当前用于 macOS Dev；Windows 构建与重启流程待验证');
  const validNode = file => { const version = spawnSync(file, ['--version'], { encoding: 'utf8' }).stdout || ''; const [major, minor] = version.replace(/^v/, '').split('.').map(Number); return major === 24 && minor >= 16; };
  const node = [process.env.ECOM_NODE, process.execPath, path.join(os.homedir(), '.local/share/ecom-toolchain/node_modules/node/bin/node')].filter(Boolean).find(validNode);
  if (!node) throw new Error('需要 Node >=24.16 <25；请安装或通过 ECOM_NODE 指定');
  if (fs.realpathSync(node) !== fs.realpathSync(process.execPath)) { const result = spawnSync(node, [fileURLToPath(import.meta.url), ...launchArgs], { stdio: 'inherit' }); process.exitCode = result.status ?? 1; return; }
  const env = { ...process.env, PATH: [path.dirname(node), path.join(os.homedir(), '.local/share/ecom-toolchain/node_modules/.bin'), process.env.PATH].join(path.delimiter) };
  if (concurrency.jobs) env.SISO_LIMITS = [...(env.SISO_LIMITS || '').split(',').filter(item => item && item.split('=')[0].trim() !== 'local'), 'local=' + concurrency.jobs].join(',');
  const selected = spawnSync('xcode-select', ['-p'], { encoding: 'utf8' }).stdout?.trim();
  const candidates = env.DEVELOPER_DIR ? [env.DEVELOPER_DIR] : [selected, ...fs.readdirSync('/Applications').filter(name => /^Xcode.*\.app$/.test(name)).sort().reverse().map(name => path.join('/Applications', name, 'Contents/Developer'))];
  env.DEVELOPER_DIR = candidates.find(dir => dir && fs.existsSync(path.join(dir, 'usr/bin/xcodebuild')));
  if (!env.DEVELOPER_DIR) throw new Error('需要完成首次启动的完整 Xcode；可通过 DEVELOPER_DIR 指定');
  assertCommittedBuildEntries(root);
  const sourceHead = git(root, ['rev-parse', 'HEAD']);
  const base = git(root, ['rev-parse', '--verify', '--end-of-options', (args[1] || 'HEAD') + '^{commit}']);
  const selection = ['--source-ref', base];
  const buildRoot = path.join(root, '.brave-build'); fs.mkdirSync(buildRoot, { recursive: true });
  const runDir = fs.mkdtempSync(path.join(buildRoot, 'dev-restart-'));
  const lock = path.join(buildRoot, 'build-dev.lock');
  if (fs.existsSync(lock)) {
    const info = fs.lstatSync(lock); if (!info.isFile()) throw new Error('构建锁不是普通文件，已保留现场');
    const previous = JSON.parse(fs.readFileSync(lock, 'utf8'));
    if (!Number.isSafeInteger(previous.pid) || previous.pid <= 0 || alive(previous.pid)) throw new Error('已有构建重启任务或锁身份不明确，已停止重复执行');
    fs.renameSync(lock, path.join(runDir, 'stale-lock.json'));
  }
  const identity = { pid: process.pid, id: crypto.randomUUID() };
  fs.writeFileSync(lock, JSON.stringify(identity), { flag: 'wx', mode: 0o600 });
  try {
    console.log('开始本地增量编译 Ecom Dev…');
    await new Promise((resolve, reject) => {
      const child = spawn(node, [path.join(root, 'ecom/workspace.mjs'), 'build', ...macosReleaseBuildArgs(process.arch), ...selection, ...concurrency.ninjaArgs], { cwd: root, env, stdio: 'inherit' });
      child.once('error', reject); child.once('exit', code => code === 0 ? resolve() : reject(new Error('编译未成功，未执行 Dev 退出或重启动作')));
    });
    assertCommittedBuildEntries(root);
    if (git(root, ['rev-parse', 'HEAD']) !== sourceHead) throw new Error('编译期间已提交源码版本已变化，保留当前 Dev；重新构建');
    const previous = runningDev();
    if (port) {
      const occupied = spawnSync('lsof', ['-nP', '-iTCP:' + port, '-sTCP:LISTEN', '-Fp'], { encoding: 'utf8' });
      const owners = occupied.stdout.split('\n').filter(line => line.startsWith('p'));
      const free = occupied.status === 1 && !occupied.stdout.trim() && !occupied.stderr.trim();
      const ownedByDev = occupied.status === 0 && owners.length === 1 && owners[0] === 'p' + previous?.pid;
      if (!free && !ownedByDev) {
        throw new Error('指定 CDP 端口已被占用或无法检查，保留当前 Dev');
      }
    }
    const stagedAppExists = fs.existsSync(app);
    if (stagedAppExists && (!fs.lstatSync(app).isDirectory() ||
        query('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', path.join(app, 'Contents/Info.plist')]) !== 'app.ecom.browser.dev')) {
      throw new Error('既有应用身份与工作区 Dev 不符，已保留');
    }
    const backupProfile = fs.existsSync(profile) &&
      (!stagedAppExists || previous?.executable === legacyExecutable);
    if (backupProfile && !fs.lstatSync(profile).isDirectory()) {
      throw new Error('既有 Dev Profile 路径不是普通目录，已保留');
    }
    const signing = devSigningIdentity();
    const staged = stageReleaseDev(runDir, signing);
    if (previous) {
      console.log('编译成功，正在正常退出 Ecom Dev…');
      await quitDev(previous);
    }
    if (backupProfile) {
      const profileBackup = path.join(runDir, 'profile-before-keychain-switch');
      query('/bin/cp', ['-cRp', profile, profileBackup]);
      if (!fs.statSync(profileBackup).isDirectory()) throw new Error('Dev Profile 恢复副本未创建');
      console.log(JSON.stringify({ profileBackup }));
    }
    const oldEndpoint = path.join(profile, 'DevToolsActivePort');
    if (fs.existsSync(oldEndpoint)) {
      if (!fs.lstatSync(oldEndpoint).isFile()) throw new Error('旧调试端点不是普通文件，已保留现场');
      const saved = path.join(runDir, 'previous-debug-endpoint.txt');
      if (fs.existsSync(saved)) throw new Error('调试端点归档路径已存在');
      fs.renameSync(oldEndpoint, saved); fs.chmodSync(saved, 0o600);
    }
    const installDirectory = path.dirname(app);
    fs.mkdirSync(installDirectory, { mode: 0o700, recursive: true });
    if (!fs.lstatSync(installDirectory).isDirectory()) throw new Error('Dev 应用目录无效');
    const previousApp = path.join(runDir, 'previous-Ecom-Dev.app');
    if (fs.existsSync(app)) fs.renameSync(app, previousApp);
    try {
      fs.renameSync(staged, app);
    } catch (error) {
      if (fs.existsSync(previousApp)) fs.renameSync(previousApp, app);
      throw error;
    }
    const log = path.join(runDir, 'start.log');
    if (fs.existsSync(log)) throw new Error('启动日志已存在');
    const fd = fs.openSync(log, 'wx', 0o600);
    const browserArgs = [
      '--user-data-dir=' + profile, '--restore-last-session',
      // A pinned historical build must use its own embedded resources.
      ...(args.length ? [] : ['--ecom-dev-live-ui']),
      ...(port ? ['--remote-debugging-port=' + port] : []),
    ];
    const crashpad = path.join(profile, 'Crashpad');
    fs.mkdirSync(crashpad, { mode: 0o700, recursive: true });
    const browserEnv = { ...env, BREAKPAD_DUMP_LOCATION: crashpad };
    const child = spawn(executable, browserArgs, { cwd: root, env: browserEnv, stdio: ['ignore', fd, fd], detached: true });
    child.on('error', () => {}); child.unref(); fs.closeSync(fd);
    for (let n = 0; n < 480; n++) {
      const current = runningDev();
      if (current?.executable === executable && current.pid !== previous?.pid) {
        await pause(2000);
        const ready = runningDev();
        if (!ready || ready.pid !== current.pid) throw new Error('Dev 启动后未保持运行');
        if (port) {
          const listeners = spawnSync('lsof', ['-nP', '-a', '-p', String(ready.pid), '-iTCP', '-sTCP:LISTEN', '-Fn'], { encoding: 'utf8' });
          if (listeners.status === 1 && !listeners.stdout.trim()) continue;
          const addresses = listeners.stdout.split('\n').filter(line => line.startsWith('n')).map(line => line.slice(1));
          try {
            if (listeners.status !== 0 || !addresses.length || addresses.some(address => address !== '127.0.0.1:' + port)) {
              throw new Error('CDP 未监听指定的本机端口');
            }
            const response = await fetch('http://127.0.0.1:' + port + '/json/version', { redirect: 'error', signal: AbortSignal.timeout(3000) });
            if (!response.ok) throw new Error('CDP 端点未就绪');
            const url = new URL((await response.json()).webSocketDebuggerUrl);
            if (url.origin !== 'ws://127.0.0.1:' + port || !/^\/devtools\/browser\/[\da-f-]+$/i.test(url.pathname)) {
              throw new Error('CDP WebSocket 地址校验失败');
            }
            fs.writeFileSync(oldEndpoint, port + '\n' + url.pathname + '\n', { flag: 'wx', mode: 0o600 });
          } catch (error) {
            await quitDev(ready);
            throw error;
          }
          fs.rmSync(previousApp, { recursive: true, force: true });
          fs.rmSync(path.join(runDir, 'excluded-locales'), { recursive: true, force: true });
          console.log(JSON.stringify({ ok: true, sourceRevision: base, pid: ready.pid, profile, log, launchMode: 'cdp', debugging: true, port: Number(port) }));
          return;
        }
        const configuredPort = await verifyInteractiveDev(ready, oldEndpoint);
        fs.rmSync(previousApp, { recursive: true, force: true });
        fs.rmSync(path.join(runDir, 'excluded-locales'), { recursive: true, force: true });
        console.log(JSON.stringify({ ok: true, sourceRevision: base, pid: ready.pid, profile, log, launchMode: 'interactive', debugging: configuredPort !== null, port: configuredPort })); return;
      }
      if (child.exitCode !== null) throw new Error('Dev 启动未成功，请查看启动日志：' + log);
      await pause(250);
    }
    throw new Error('Dev 尚未就绪，请查看启动日志：' + log);
  } finally {
    if (JSON.parse(fs.readFileSync(lock, 'utf8')).id === identity.id) fs.renameSync(lock, path.join(runDir, 'finished-lock.json'));
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exitCode = 1; });
