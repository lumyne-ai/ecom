// Run after build-macos.mjs --native-only. Never start or signal an installed app.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { signMacBundle } from './package-macos.mjs';
import { developerIDRequirement, macReleaseIdentity } from './macos-release-signing.mjs';

assert.equal(process.platform, 'darwin');
assert.equal(process.arch, 'arm64');
const root = fileURLToPath(new URL('../', import.meta.url));
const build = path.join(root, '.brave-build');
const source = path.join(build, 'src/out/Release_arm64/Ecom.app');
assert(!fs.existsSync(path.join(build, 'build-dev.lock')));
const clones = path.join(path.dirname(path.resolve(execFileSync('/usr/bin/getconf',
  ['DARWIN_USER_TEMP_DIR'], {encoding: 'utf8'}).trim())), 'X/app.ecom.browser.code_sign_clone');
const snapshot = () => fs.existsSync(clones) ? fs.readdirSync(clones).sort() : [];
const initial = snapshot();
const work = fs.mkdtempSync(path.join(build, 'clone-lifecycle-'));
const app = path.join(work, 'Ecom.app');
const binary = path.join(app, 'Contents/MacOS/Ecom');
const profile = path.join(work, 'test-profile');
console.log({work, initialClones: initial.length});

function check() {
  assert.equal(fs.statSync(binary).nlink, 1, 'The browser created a signature hard link');
  assert.deepEqual(snapshot(), initial, 'The signature clone directory changed');
}

async function exercise(signal) {
  const browser = spawn(binary, ['--user-data-dir=' + profile, '--no-first-run',
    '--no-default-browser-check', 'about:blank'], {stdio:'ignore'});
  const exited = once(browser, 'exit');
  try {
    const lock = path.join(profile, 'SingletonLock');
    let ready = false;
    for (let i = 0; i < 150; i++) {
      await wait(100);
      assert.equal(browser.exitCode, null);
      assert.equal(browser.signalCode, null);
      check();
      if (fs.lstatSync(lock, {throwIfNoEntry:false})?.isSymbolicLink() &&
          fs.readlinkSync(lock).endsWith('-' + browser.pid)) {
        ready = true;
        break;
      }
    }
    assert(ready, 'Isolated browser did not acquire its profile lock');
    for (let i = 0; i < 25; i++) {
      await wait(200);
      check();
    }
    const command = execFileSync('ps', ['-ww','-p',String(browser.pid),'-o','command='],
      {encoding:'utf8'}).trim();
    assert(command.startsWith(binary + ' --user-data-dir=' + profile + ' '));
    // SIGKILL is only exercised on this newly created disposable fixture.
    assert(browser.kill(signal));
    const [code, reason] = await exited;
    if (signal === 'SIGKILL') assert.equal(reason, signal);
    else assert.equal(code, 0);
    await wait(1000);
    check();
    console.log({signal, code, reason, clonesCreated: 0});
  } finally {
    if (browser.exitCode === null && browser.signalCode === null) {
      browser.kill('SIGINT');
      await exited;
    }
  }
}

try {
  execFileSync('/bin/cp', ['-cRp', source, app]);
  assert.equal(fs.realpathSync(binary), binary);
  signMacBundle(app, root, {signArgs:['--sign',macReleaseIdentity(),'--options','runtime','--timestamp=none'],hardened:true});
  execFileSync('/usr/bin/codesign', ['--verify','--deep','--strict',
    '-R=identifier "app.ecom.browser" and ' + developerIDRequirement, app]);
  check();
  for (const signal of ['SIGINT', 'SIGKILL', 'SIGINT']) await exercise(signal);
} finally {
  assert.equal(fs.realpathSync(work), work);
  const active = () => execFileSync('ps', ['-axo','command='], {encoding:'utf8'}).includes(work);
  for (let i=0; i<50 && active(); i++) await wait(200);
  assert(!active(), 'Temporary app still in use, preserving test directory');
  console.log('Removing isolated app and test profile', execFileSync('du',['-sk',work],{encoding:'utf8'}).trim());
  fs.rmSync(work, {recursive:true});
  assert(!fs.existsSync(work));
}
