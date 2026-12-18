import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { devRequirement, devSigningIdentity } from '../build-dev.mjs';
import { macDevSigningIdentity } from '../mac-dev-signing.mjs';

function run(file, args, input) {
  const result = spawnSync(file, args, { encoding: 'utf8', input, timeout: 15000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return result.stderr;
}

test('two rebuilt Dev binaries share a designated requirement and retain access to the same test keychain item', {
  skip: process.platform !== 'darwin',
}, () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'ecom-dev-signing-test-'));
  const directory = path.join(scratch, 'signing');
  const keychain = path.join(directory, 'signing.keychain');
  const source = path.join(scratch, 'probe.c');
  const service = 'Ecom Dev isolated signing test';
  fs.writeFileSync(source, `
    #include <Security/Security.h>
    #include <stdio.h>
    #include <string.h>

    int main(int argc, char **argv) {
      if (argc != 3) return 1;
      SecKeychainRef keychain;
      if (SecKeychainOpen(argv[1], &keychain) != errSecSuccess) return 2;
      if (SecKeychainSetUserInteractionAllowed(false) != errSecSuccess) return 3;
      const char service[] = "${service}";
      const char account[] = "fixture";
      const char fixture[] = "sample";
      OSStatus status;
      if (strcmp(argv[2], "write") == 0) {
        status = SecKeychainAddGenericPassword(keychain, sizeof(service) - 1,
          service, sizeof(account) - 1, account, sizeof(fixture) - 1, fixture, NULL);
      } else {
        UInt32 length = 0;
        void *value = NULL;
        status = SecKeychainFindGenericPassword(keychain, sizeof(service) - 1,
          service, sizeof(account) - 1, account, &length, &value, NULL);
        if (status == errSecSuccess) {
          if (length != sizeof(fixture) - 1 || memcmp(value, fixture, length) != 0)
            status = errSecDecode;
          SecKeychainItemFreeContent(NULL, value);
        }
      }
      CFRelease(keychain);
      if (status != errSecSuccess) fprintf(stderr, "%d, build %d\\n", status, BUILD_NUMBER);
      return status == errSecSuccess ? 0 : 4;
    }
  `, { flag: 'wx' });
  try {
    const first = macDevSigningIdentity(directory);
    const second = macDevSigningIdentity(directory);
    assert.equal(first.created, true);
    assert.equal(second.created, false);
    assert.equal(first.requirement, second.requirement);
    const builds = ['write', 'read'].map((action, i) => {
      const executable = path.join(scratch, 'probe-' + i);
      const signing = devSigningIdentity();
      run('/usr/bin/xcrun', ['clang', '-DBUILD_NUMBER=' + i, '-Wno-deprecated-declarations',
        '-framework', 'Security', '-framework', 'CoreFoundation', source, '-o', executable]);
      run('/usr/bin/codesign', ['--force', ...signing.signArgs,
        '--identifier', 'app.ecom.browser.dev', executable]);
      run('/usr/bin/codesign', ['--verify', '-R=' + devRequirement, executable]);
      run(executable, [keychain, action]);
      const details = run('/usr/bin/codesign', ['-d', '--verbose=4', executable]);
      return /^CDHash=(\w+)$/m.exec(details)?.[1];
    });
    assert.ok(builds.every(Boolean));
    assert.notEqual(builds[0], builds[1]);
  } finally {
    if (fs.existsSync(keychain)) spawnSync('/usr/bin/security', ['delete-keychain', keychain]);
    fs.rmSync(scratch, { recursive: true });
  }
});
