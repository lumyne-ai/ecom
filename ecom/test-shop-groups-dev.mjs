// Copyright 2026 Ecom Authors. MPL-2.0.
// Only use a disposable, ordinary Ecom Dev profile created by this test.
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {nativeCall} from './cli.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const exe = path.join(root, '.brave-build/mac-dev/Ecom Dev.app/Contents/MacOS/Ecom Dev');
fs.accessSync(exe, fs.constants.X_OK);
const profile = fs.mkdtempSync(path.join(root, '.brave-build/group-test-'));
console.log('Temporary Dev profile', profile);
let app;
async function start() {
  app = spawn(exe, ['--user-data-dir=' + profile, '--no-first-run',
    '--no-default-browser-check', 'ecom://shops/'], {stdio:'ignore'});
  const endpoint = path.join(profile, 'Default/.ecom-native-cli/endpoint.json');
  for (let i = 0; i < 150; ++i) {
    assert.equal(app.exitCode, null);
    if (fs.existsSync(endpoint) && JSON.parse(fs.readFileSync(endpoint)).pid === app.pid) return;
    await delay(200);
  }
  throw new Error('Dev endpoint unavailable');
}
async function stop() {
  if (app && app.exitCode === null && !app.signalCode) {
    const done = once(app, 'exit');
    app.kill('SIGINT');
    await done;
  }
}
function shops(action, ...args) {
  const result = spawnSync(process.execPath, [path.join(root,'ecom/cli.mjs'),
    'shops', action, '--profile', profile, ...args], {encoding:'utf8'});
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}
try {
  await start();
  assert.deepEqual(shops('list').groups, []);
  const create = name => shops('create', '--name', name, '--platform', 'custom',
    '--custom-platform-name', 'Test', '--entry-url', 'https://example.invalid/').createdContainerId;
  const a = create('Fixture A'), b = create('Fixture B');
  const original = shops('list').shops.map(row => row.id);
  const first = shops('group-save', '--name', 'Team A', '--members', [a,b].join(','));
  const second = shops('group-save', '--name', 'Team B', '--members', b);
  assert.deepEqual(second.groups.map(g => g.members), [[a,b],[b]]);
  const save = {method:'shops.group-save', members:[a], expectedGroups:second.groups};
  for (const [changes, code] of [
    [{name:'全部账号'}, 'INVALID_GROUP_NAME'],
    [{name:'未分类'}, 'INVALID_GROUP_NAME'],
    [{name:'team a'}, 'DUPLICATE_GROUP'],
    [{name:'Team C',members:['missing']}, 'INVALID_GROUP_MEMBER'],
    [{name:'Team C',expectedGroups:first.groups}, 'GROUPS_CHANGED'],
    [{method:'shops.group-delete',groupId:first.groupId}, 'GROUP_DELETE_CONFIRMATION_REQUIRED'],
  ]) {
    await assert.rejects(nativeCall(profile, {...save,...changes}), {code});
  }
  await stop();
  await start();
  assert.deepEqual(shops('list').groups, second.groups);
  console.log('Persistence and invalid input checks passed', app.pid);
  if (process.argv.includes('--inspect-menu')) await delay(90000);
  const changed = shops('group-assign','--container',a,'--groups',second.groupId);
  assert.deepEqual(changed.groups.map(g => g.members), [[b],[b,a]]);
  const renamed = shops('group-save','--group-id',first.groupId,'--name','Renamed','--members',b);
  assert.equal(renamed.groups[0].name,'Renamed');
  const removed = shops('group-delete','--group-id',first.groupId,'--confirm');
  assert.deepEqual(removed.shops.map(row => row.id), original);
  assert.deepEqual(removed.groups.map(g => g.members), [[b,a]]);
  console.log('Membership, rename and delete checks passed');
} finally {
  await stop();
  assert.equal(fs.realpathSync(profile), profile);
  fs.rmSync(profile, {recursive:true});
  assert.ok(!fs.existsSync(profile));
}
