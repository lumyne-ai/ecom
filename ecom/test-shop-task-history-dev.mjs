import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {discover} from '../packages/ecom-cli/lib/browser/session.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const profile = path.join(root, '.brave-build/profiles/Ecom-Dev');
const [skillRoot] = process.argv.slice(2);
assert.ok(!skillRoot || path.isAbsolute(skillRoot), 'Specify an absolute installed Skill directory');
const cli = skillRoot ? (await import('./installed-cli-entry.mjs')).installedCliEntry(skillRoot)
  : path.join(root, 'packages/ecom-cli/bin/ecom-cli.mjs');
const execute = promisify(execFile);
const node = (file, ...args) => execute(process.execPath, [file, ...args],
  {cwd: root, maxBuffer: 16 * 1024 * 1024});
async function run(...args) {
  const {stdout} = await node(cli, ...args, '--profile', profile, '--json');
  return JSON.parse(stdout);
}
const list = async () => (await run('task', 'list')).tasks;
const terminal = task => ['completed', 'failed'].includes(task.panelState);
const cdp = (method, params, target) => run('cdp', 'call',
  '--cdp-method', method, '--params-json', JSON.stringify(params),
  ...(target ? ['--cdp-target', target] : []));
const discoverDev = () => discover({profile}, {allowFixedDevCdp:true});

const before = discoverDev();
assert.equal(before.channel, 'dev');
assert.equal(before.endpoint.shopTaskHistoryProtocol, 1);
const endpoint = await run('cdp', 'endpoint');
const {port} = new URL(endpoint.httpUrl);
assert.ok(port, 'Start the workspace Dev instance in fixed-port CDP mode first');
const existing = await list();
assert.ok(existing.every(terminal), 'Finish or hand over active Dev tasks before the restart test');
const knownIds = new Set(existing.map(task => task.taskId));
const fixture = await node('ecom/test-shop-task-dev.mjs', profile, '--failure',
  ...(skillRoot ? [skillRoot] : []));
process.stdout.write(fixture.stdout);
const written = await list();
assert.ok(written.every(terminal), 'Dev gained active tasks during the fixture; preserve them');
assert.ok(written.length <= 32);
const samples = written.filter(task => !knownIds.has(task.taskId) &&
  task.shopName.startsWith('Toolbar fixture shop '));
assert.deepEqual(samples.map(task => task.panelState).sort(), ['completed', 'failed']);
assert.ok(samples.every(task => !task.archived && !task.tabOpen &&
  Number.isInteger(task.tabId)));

await node('ecom/build-dev.mjs', '--cdp-port=' + port);
const after = discoverDev();
assert.notEqual(after.endpoint.instanceId, before.endpoint.instanceId);
const loaded = await list();
assert.ok(loaded.every(terminal));
assert.ok(loaded.length <= 32);
const retainedFields = ['containerId', 'shopName', 'tabTitle', 'panelState',
  'step', 'queryStatus', 'waitStatus', 'clickStatus', 'failureReason', 'updatedAt'];
for (const sample of samples) {
  const recovered = await run('task', 'status', '--task-id', sample.taskId);
  const listed = loaded.find(task => task.taskId === sample.taskId);
  assert.ok(listed, 'The restored task is missing from task list');
  for (const [key, value] of Object.entries(listed)) {
    assert.deepEqual(recovered[key], value, key);
  }
  assert.equal(recovered.archived, true);
  assert.equal(recovered.tabOpen, false);
  assert.equal(recovered.tabId, null);
  assert.equal(recovered.targetId, '');
  for (const field of retainedFields) assert.equal(recovered[field], sample[field], field);
  await assert.rejects(run('task', 'show', '--task-id', sample.taskId),
    error => JSON.parse(error.stdout).error.code === 'TASK_TAB_UNAVAILABLE');
}

const {result: panel} = await cdp('Target.createTarget',
  {url:'chrome://shops/tasks.html', background:true});
try {
  let view;
  for (let attempt = 0; attempt < 40; attempt++) {
    const {result} = await cdp('Runtime.evaluate', {returnByValue:true, expression:`(() => {
      const rows = ${JSON.stringify(samples.map(task => task.taskId))}.map(id => {
        const row = document.querySelector('[data-task-id="' + id + '"]');
        return row ? {state:row.dataset.state,
          label:row.querySelector('.task-tab-id').textContent,
          reason:row.querySelector('.task-failure-reason')?.textContent ?? '',
          controls:row.querySelectorAll('button').length} : null;
      });
      return {rows, pending:document.querySelector('#pending-summary')?.textContent};
    })()`}, panel.targetId);
    view = result.result.value;
    if (view?.rows.every(Boolean)) break;
    await delay(150);
  }
  assert.ok(view?.rows.every(Boolean), 'Archived entries did not appear in the task panel');
  assert.match(view.pending, /^0 /);
  for (let index = 0; index < samples.length; index++) {
    assert.equal(view.rows[index].state, samples[index].panelState);
    assert.match(view.rows[index].label, /历史记录|History/);
    assert.equal(view.rows[index].reason, samples[index].failureReason);
    assert.equal(view.rows[index].controls, 0);
  }
} finally {
  const {result} = await cdp('Target.closeTarget', {targetId:panel.targetId});
  assert.equal(result.success, true);
}
const toolbar = await execute('/usr/bin/swift', [path.join(root,'ecom/task-toolbar-mac.swift'),
  String(discoverDev().endpoint.pid),'0','check']);
assert.equal(toolbar.stdout.trim(),'matched');
console.log('Completed and failed tasks survived a Dev restart. CLI and panel retained their summaries, and the toolbar count stayed at zero.');
