import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {releaseSource, buildWebsiteInstaller, websiteInstallerName} from '../windows-installer.mjs';

const fixture = JSON.parse(fs.readFileSync(new URL('../releases/windows-x64/0.1.33.json',import.meta.url)));
test('website uses the standard versioned filename independently of the update archive', () => {
  assert.equal(websiteInstallerName(fixture), 'Ecom-0.1.33-windows-x64.exe');
  assert.equal(websiteInstallerName({...fixture,version:'1.2.3'}), 'Ecom-1.2.3-windows-x64.exe');
  assert.equal(fixture.archive, 'EcomSetup.exe');
});
test('wizard pins the exact archive and installed components', () => {
  const source = releaseSource(fixture);
  for (const key of ['version','sourceRevision','archiveSha256','exeSha256','frameworkSha256','updaterSha256']) {
    assert.ok(source.includes(fixture[key]));
    assert.throws(() => releaseSource({...fixture,[key]:'invalid'}));
  }
});
test('reject substituted input before compilation or signing', async () => {
  const source = new URL(import.meta.url);
  await assert.rejects(buildWebsiteInstaller('.',source,'.',{...fixture,archiveBytes:fs.statSync(source).size}),/Unexpected signed installer/);
});
