// Pass a newly completed or failed, unattended Dev task UUID. This test
// observes the real five-minute deadline without sending heartbeats or close.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {discover} from '../packages/ecom-cli/lib/browser/session.mjs';
import {main} from '../packages/ecom-cli/lib/cli.mjs';

const profile = fileURLToPath(new URL('../.brave-build/profiles/Ecom-Dev', import.meta.url));
const {channel, endpoint} = discover({profile});
assert.equal(channel, 'dev');
assert.equal(endpoint.shopTaskLifetimeProtocol, 1);
const id = process.argv[2];
assert.ok(id, 'Expected an unattended terminal task UUID');
const read = async (action, ...args) => {
  const receipt = await main(['task', action, '--profile', profile, '--json', ...args]);
  assert.equal(receipt.instanceId, endpoint.instanceId, 'Dev restarted during observation');
  return receipt;
};
const status = () => read('status', '--task-id', id);
const initial = await status();
assert.ok(['completed', 'failed'].includes(initial.panelState));
assert.equal(initial.tabOpen, true);
assert.equal(initial.archived, false);
const elapsed = () => Date.now() - initial.updatedAt;
assert.ok(elapsed() >= 0 && elapsed() < 295000, 'Start before the last five seconds');
let lastOpenMs = elapsed();
let closedMs;
while (elapsed() < 310000) {
  await delay(Math.max(100, Math.min(15000, 298000 - elapsed())));
  const state = await status();
  assert.equal(state.panelState, initial.panelState);
  assert.equal(state.updatedAt, initial.updatedAt);
  assert.equal(state.containerId, initial.containerId);
  if (!state.tabOpen) {
    closedMs = elapsed();
    assert.equal(state.tabs.length, 0);
    break;
  }
  lastOpenMs = elapsed();
}
assert.ok(lastOpenMs >= 298000, 'Closed before the retention interval');
assert.ok(closedMs >= 300000 && closedMs <= 310000, 'Missing or premature automatic close');
const row = (await read('list')).tasks.find(task => task.taskId === id);
assert.equal(row?.panelState, initial.panelState);
assert.equal(row.tabOpen, false);
console.log(JSON.stringify({ok:true, state:row.panelState, lastOpenMs, closedMs}));
