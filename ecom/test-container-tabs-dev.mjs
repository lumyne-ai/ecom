// Copyright 2026 Ecom Authors. MPL-2.0.
// macOS only. Use the built Dev application with an empty throwaway profile.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {nativeCall} from './cli.mjs';
import {discover} from '../packages/ecom-cli/lib/browser/session.mjs';
import {readMemoryInConnection} from '../packages/ecom-cli/lib/browser/memory.mjs';

const build = fileURLToPath(new URL('../.brave-build/', import.meta.url));
const exe = path.join(build, 'mac-dev/Ecom Dev.app/Contents/MacOS/Ecom Dev');
fs.accessSync(exe, fs.constants.X_OK);
const profile = fs.mkdtempSync(path.join(build, 'container-tabs-test-'));
const app = spawn(exe, ['--user-data-dir=' + profile, '--no-first-run',
  '--no-default-browser-check', 'ecom://shops/'], {stdio:'ignore'});
const call = (method, params) => nativeCall(profile, {method, ...params});
const create = async (name, color, customPlatformName) =>
  (await call('shops.create', {name, color, platform:'custom', customPlatformName,
    entryUrl:'https://example.invalid/'})).createdContainerId;
const open = (containerId, background = false) =>
  call('shops.open', {containerId, service:'home', background});
try {
  const endpoint = path.join(profile, 'Default/.ecom-native-cli/endpoint.json');
  for (let i = 0; i < 150 && !fs.existsSync(endpoint); ++i) {
    assert.equal(app.exitCode, null);
    await sleep(200);
  }
  const connection = discover({profile});
  assert.equal(connection.endpoint.pid, app.pid);
  const a = await create('Shop A', '#3366dd', 'Alpha');
  const b = await create('Shop B', '#e74747', 'Beta');
  const snapshot = async () => {
    await sleep(550);
    const {tabs} = await readMemoryInConnection(connection);
    assert(tabs.every(t => t.containerId || !t.tabGroupId));
    return tabs.filter(t => t.containerId === a || t.containerId === b)
      .sort((x,y) => x.index - y.index);
  };
  await open(a);
  const [first] = await snapshot();
  assert(first.tabGroupId);
  assert.equal(first.tabGroupTitle, 'Shop A');
  assert.equal(first.tabGroupColor, 1);
  await open(b);
  await open(a);
  const before = await snapshot();
  assert.deepEqual(before.map(t => t.containerId), [a,a,b]);
  assert.equal(before[0].tabId, first.tabId);
  assert.equal(before[1].index, before[0].index + 1);
  assert.equal(before[1].selected, true);
  assert.equal(before[1].tabGroupId, first.tabGroupId);
  assert.notEqual(before[2].tabGroupId, first.tabGroupId);
  assert.equal(before[2].tabGroupColor, 2);
  await open(b, true);
  const after = await snapshot();
  assert.deepEqual(after.map(t => t.containerId), [a,a,b,b]);
  assert.equal(after[3].tabGroupId, after[2].tabGroupId);
  assert.equal(after.find(t => t.selected).tabId, before[1].tabId);
  await call('shops.update', {containerId:a, name:'Shop B', color:'#009940'});
  const changed = await snapshot();
  assert.deepEqual(changed.map(t => t.tabId), after.map(t => t.tabId));
  assert.deepEqual(changed.map(t => t.tabGroupId), after.map(t => t.tabGroupId));
  assert(changed.every(t => t.tabGroupTitle === 'Shop B'));
  assert.deepEqual(changed.map(t => t.tabGroupColor), [4,4,2,2]);
  console.log('Passed: singleton, A/B/A, background insertion, same names, rename and color.');
} finally {
  if (app.exitCode === null && !app.signalCode) {
    const done = once(app, 'exit');
    app.kill('SIGINT');
    await done;
  }
  assert.equal(fs.realpathSync(profile), profile);
  fs.rmSync(profile, {recursive:true});
}
