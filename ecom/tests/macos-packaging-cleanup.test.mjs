import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { packageMacos } from '../package-macos.mjs';
import { sha256 } from '../release-contract.mjs';

for (const withInstaller of [false, true]) {
  test('macOS delivery cleanup and resume, installer=' + withInstaller, {
    skip: process.platform !== 'darwin' || process.arch !== 'arm64',
  }, async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ecom-packaging-'));
    const original = process.env.ECOM_MACOS_RELEASE_KEY_FILE;
    t.after(() => {
      if (original === undefined) delete process.env.ECOM_MACOS_RELEASE_KEY_FILE;
      else process.env.ECOM_MACOS_RELEASE_KEY_FILE = original;
      fs.rmSync(root, { recursive: true });
    });
    const write = (file, value) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, value, { flag: 'wx', mode: 0o600 });
    };
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    process.env.ECOM_MACOS_RELEASE_KEY_FILE = path.join(root, 'fixture.pem');
    write(process.env.ECOM_MACOS_RELEASE_KEY_FILE, privateKey.export({ type: 'pkcs8', format: 'pem' }));
    const config = JSON.parse(fs.readFileSync(new URL('../release-config.json', import.meta.url)));
    config.updatePublicKey = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64');
    write(path.join(root, 'ecom/release-config.json'), JSON.stringify(config));
    const output = path.join(root, 'artifacts');
    const scratch = path.join(output, '.packaging-scratch.noindex');
    fs.mkdirSync(scratch, { recursive: true, mode: 0o700 });
    const stage = path.join(scratch, withInstaller ? 'dmg-root' : 'app-stage');
    const app = path.join(stage, 'Ecom.app/Contents/Info.plist');
    write(app, 'fixture');
    fs.symlinkSync(root, path.join(stage, 'Applications'));
    const { dev, ino } = fs.statSync(scratch, { bigint: true });
    const sourceRevision = '1'.repeat(40);
    write(path.join(output, 'packaging-state.json'), JSON.stringify({
      config, withInstaller, sourceRevision, scratchId: dev + ':' + ino,
    }));
    const delivery = path.join(output, 'delivery');
    const archive = path.join(delivery, 'npm/Ecom.tar.xz');
    const tarball = path.join(delivery, config.packageName.slice(1).replace('/', '-') + '-' + config.version + '.tgz');
    const dmg = path.join(delivery, 'Ecom-' + config.version + '-macos-arm64.dmg');
    write(archive, 'archive');
    write(tarball, 'tarball');
    if (withInstaller) write(dmg, 'installer');
    write(path.join(delivery, 'release-receipt.json'), JSON.stringify({
      version: config.version, sourceRevision, npmInstallVerified: true,
      archiveSha256: await sha256(archive), tarballSha256: await sha256(tarball),
      ...(withInstaller && { dmgInstallVerified: true, dmgSha256: await sha256(dmg) }),
    }));
    const resume = () => packageMacos({ sourceRoot: root, sourceRevision, output, withInstaller, resume: true });
    const checked = withInstaller ? dmg : tarball;
    fs.renameSync(checked, checked + '.original');
    write(checked, 'changed');
    await assert.rejects(resume(), /Finalized release bytes/);
    assert.ok(fs.existsSync(app));
    fs.unlinkSync(checked);
    fs.renameSync(checked + '.original', checked);
    fs.renameSync(scratch, scratch + '.original');
    fs.symlinkSync(root, scratch);
    await assert.rejects(resume(), /Unsafe packaging scratch/);
    fs.unlinkSync(scratch);
    fs.renameSync(scratch + '.original', scratch);
    const mount = path.join(scratch, 'dmg-mount-fixture');
    write(path.join(mount, 'busy'), 'busy');
    await assert.rejects(resume(), /Detach packaging image/);
    fs.rmSync(mount, { recursive: true });
    assert.equal((await resume()).archive, archive);
    assert.ok(!fs.existsSync(scratch));
    assert.equal((await resume()).tarball, tarball);
    assert.ok(fs.existsSync(archive));
  });
}
