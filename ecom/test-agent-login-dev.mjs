// Local Dev acceptance only. No desktop automation or remote debugging.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {callMailbox, discover, inspectInConnection, verifyInConnection} from '../packages/ecom-cli/lib/browser/session.mjs';

const profile = fileURLToPath(new URL('../.brave-build/profiles/Ecom-Dev', import.meta.url));
const connection = discover({profile}, {allowFixedDevCdp:true});
assert.equal(connection.channel, 'dev');
const call = (method, fields = {}) => callMailbox(connection, {method, ...fields}, 15000);
const front = () => execFileSync('/usr/bin/lsappinfo', ['front'], {encoding:'utf8'}).trim();
const inventory = async () => (await call('memory.snapshot')).tabs;
const visibility = tabs => tabs.map(({tabId, windowId, selected}) => [tabId, windowId, selected]).sort();

async function start(containerId, url, taskId) {
  const before = await inventory();
  const original = front();
  const task = await call('task.open', {containerId, url, taskId});
  const after = await inventory();
  const tab = after.find(entry => entry.tabId === task.tabId);
  assert.equal(tab.containerId, containerId);
  assert.ok(!before.some(entry => entry.windowId === tab.windowId));
  assert.deepEqual(visibility(after.filter(e => e.tabId !== task.tabId)), visibility(before));
  assert.equal(front(), original);
  return {containerId, taskId, tabId:task.tabId};
}

async function inspect(target) {
  for (let n = 0; n < 8; n++) {
    await delay(500);
    try {
      const result = await call('task.dev-buyer-login', target);
      if (result.loginProbe === 'prefill-required' && n < 7) continue;
      return result.loginProbe;
    } catch (error) {
      if (error.code !== 'TASK_PAGE_NOT_READY') throw error;
    }
  }
  return 'not-ready';
}

async function fixture() {
  const events = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const mode = url.searchParams.get('mode');
    if (url.pathname === '/clicked') {
      events.push(mode);
      res.writeHead(204).end();
      return;
    }
    if (url.pathname !== '/ecom-login-fixture') return res.writeHead(404).end();
    res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
    res.end(`<!doctype html><title>Local sign-in fixture</title>
      <main style="margin:10vh auto;width:320px">
      <label>测试账号<input value="demo" autocomplete="off"></label>
      <label>密码<input type="password" value="${mode === 'empty' ? '' : 'fixture'}"></label>
      ${mode === 'challenge' ? '<p>安全验证</p>' : ''}
      ${mode === 'ambiguous' ? '<button>登录</button>' : ''}
      <button style="display:block;margin:40px;width:200px;height:50px">登 录</button>
      <script>document.addEventListener('click', event => {
        if (event.target.tagName === 'BUTTON') fetch('/clicked'+location.search);
      })</script></main>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let containerId;
  const original = front();
  try {
    containerId = (await call('shops.create', {name:'Login fixture ' + randomUUID(),
      platform:'custom', customPlatformName:'Local fixture', entryUrl:'https://example.com/'})).createdContainerId;
    assert.ok(containerId);
    for (const [mode, expected] of Object.entries({challenge:'verification-required',
      ambiguous:'form-unavailable', empty:'prefill-required', filled:'ready'})) {
      const taskId = randomUUID();
      try {
        const target = await start(containerId,
          'http://127.0.0.1:' + server.address().port + '/ecom-login-fixture?mode=' + mode, taskId);
        assert.equal(await inspect(target), expected);
        await assert.rejects(call('task.dev-buyer-login', {...target, tabId:-1, submit:true}));
        const dispatch = () => call('task.dev-buyer-login', {...target, submit:true});
        const result = await dispatch();
        assert.equal(result.loginProbe, mode === 'filled' ? 'dispatched' : expected);
        if (mode === 'filled') {
          await assert.rejects(dispatch(), {code:'LOGIN_ALREADY_DISPATCHED'});
          for (let n=0; n<20 && !events.length; n++) await delay(100);
        }
        assert.deepEqual(events, mode === 'filled' ? ['filled'] : []);
        assert.equal(front(), original);
        console.log(mode, result.loginProbe, 'received clicks', events.length);
      } finally {
        await call('task.close', {taskId}).catch(e => { if (e.code !== 'TASK_NOT_FOUND') throw e; });
        await delay(350);
      }
    }
  } finally {
    server.close();
    server.closeAllConnections();
    if (containerId) {
      const {deletion} = await call('shops.delete-preview', {containerId});
      assert.equal(deletion.openTabs, 0);
      const {shops} = await call('shops.delete', {containerId, confirmationId:deletion.confirmationId});
      assert.ok(!shops.some(s => s.id === containerId));
      console.log('Fixture closed and removed');
    }
  }
}

async function buyer(containerId, taskId) {
  const account = (await inspectInConnection(connection, containerId)).container;
  assert.ok(account.id === containerId && account.login.service === 'taobao');
  const verify = async () => (await verifyInConnection(connection, containerId)).container.login;
  const before = await verify();
  if (before.authenticationState !== 'signed-out') {
    console.log('No login attempted:', before.authenticationState);
    return;
  }
  console.log('Dev login task', taskId);
  const target = await start(containerId, 'https://login.taobao.com/member/login.jhtml', taskId);
  let state = await inspect(target);
  if (state === 'ready') {
    state = (await call('task.dev-buyer-login', {...target, submit:true})).loginProbe;
    if (state === 'dispatched') {
      await delay(6000);
      state = (await verify()).authenticationState;
    }
  }
  console.log('Observed:', state);
  if (state === 'authenticated') {
    await call('task.finish', {taskId});
    await call('task.close', {taskId});
  } else {
    await call('task.handoff', {taskId, deferActivation:true});
  }
}

const args = process.argv.slice(2);
if (!args.length) await fixture();
else if (args.length === 3 && args[0] === '--submit-once') await buyer(args[1], args[2]);
else throw new Error('Use no arguments for local fixtures or --submit-once BUYER_ID NEW_TASK_UUID for authorized Dev sign-in.');
