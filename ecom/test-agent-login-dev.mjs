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
  const task = await call('task.open', {containerId, url, taskId, sessionLogin:true});
  const after = await inventory();
  const tab = after.find(entry => entry.tabId === task.tabId);
  assert.equal(tab.containerId, containerId);
  assert.ok(!before.some(entry => entry.windowId === tab.windowId));
  assert.deepEqual(visibility(after.filter(e => e.tabId !== task.tabId)), visibility(before));
  assert.equal(front(), original);
  return {containerId, taskId, tabId:task.tabId};
}

async function inspect(target, waitForForm = false, method = 'task.dev-buyer-login') {
  for (let n = 0; n < 30; n++) {
    await delay(500);
    try {
      const result = await call(method, target);
      if (n < 7 && (result.loginProbe === 'prefill-required' ||
          (waitForForm && result.loginProbe === 'form-unavailable'))) continue;
      return result.loginProbe;
    } catch (error) {
      if (error.code !== 'TASK_PAGE_NOT_READY') throw error;
    }
  }
  return 'not-ready';
}

async function fixture() {
  const events = [];
  let accountClicks = 0;
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const mode = url.searchParams.get('mode');
    if (url.pathname === '/account-click') {
      accountClicks++;
      res.writeHead(204).end();
      return;
    }
    if (url.pathname === '/clicked') {
      events.push(mode);
      res.writeHead(204).end();
      return;
    }
    if (url.pathname !== '/ecom-login-fixture') return res.writeHead(404).end();
    res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
    if (mode === 'seller') {
      res.end(`<!doctype html><title>Seller login fixture</title>
        <button onclick="fetch('/clicked?mode=wrong')">登录</button>
        <iframe style="display:block;border:none;margin:65px 100px;width:510px;height:420px"
          src="/ecom-login-fixture?mode=embedded"></iframe>`);
      return;
    }
    res.end(`<!doctype html><title>Local sign-in fixture</title>
      <main style="margin:10vh auto;width:320px">
      <label>测试账号<input value="demo" autocomplete="off"></label>
      <label>密码<input type="password" value="${mode === 'empty' ? '' : 'fixture'}"></label>
      ${mode === 'challenge' ? '<p>安全验证</p>' : ''}
      ${mode === 'ambiguous' ? '<button>登录</button>' : ''}
      <button style="display:block;margin:40px;width:200px;height:50px">登 录</button>
      <section hidden role="dialog">
        <a href="#platform">《淘宝平台服务协议》</a><a href="#privacy">《隐私权政策》</a>
        <a href="#client">《支付宝及客户端服务协议》</a>
        <button id="no">不同意</button><button id="yes">同意</button>
      </section>
      <script>document.addEventListener('click', event => {
        if (event.target.tagName === 'BUTTON') {
          fetch('/clicked?mode='+(event.target.id || 'filled'));
          if (!event.target.id) document.querySelector('section').hidden = false;
        }
        if (event.target.type === 'text') fetch('/account-click');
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
        if (mode === 'challenge') {
          await assert.rejects(call('task.open', {taskId:randomUUID(), containerId,
            sessionLogin:true, url:'https://example.com/'}), {code:'SESSION_LOGIN_IN_PROGRESS'});
          await assert.rejects(call('task.session-login', target), {code:'LOGIN_TARGET_UNAVAILABLE'});
        }
        assert.equal(await inspect(target), expected);
        if (mode === 'empty') {
          const focus = () => call('task.dev-buyer-login', {...target, focusAccount:true});
          assert.equal((await focus()).loginProbe, 'account-clicked');
          await assert.rejects(focus(), {code:'LOGIN_FOCUS_UNAVAILABLE'});
          for (let n=0; n<20 && !accountClicks; n++) await delay(100);
          assert.equal(accountClicks, 1);
        }
        await assert.rejects(call('task.dev-buyer-login', {...target, tabId:-1, submit:true}));
        const dispatch = () => call('task.dev-buyer-login', {...target, submit:true});
        const agree = () => call('task.dev-buyer-login', {...target, acceptBuyerAgreement:true});
        await assert.rejects(agree());
        const result = await dispatch();
        assert.equal(result.loginProbe, mode === 'filled' ? 'dispatched' : expected);
        if (mode === 'filled') {
          await assert.rejects(dispatch(), {code:'LOGIN_ALREADY_DISPATCHED'});
          for (let n=0; n<20 && !events.length; n++) await delay(100);
        }
        assert.deepEqual(events, mode === 'filled' ? ['filled'] : []);
        if (mode === 'filled') {
          await delay(300);
          assert.equal((await agree()).loginProbe, 'agreement-dispatched');
          await assert.rejects(agree(), {code:'LOGIN_ALREADY_DISPATCHED'});
          for (let n=0; n<20 && events.length < 2; n++) await delay(100);
          assert.deepEqual(events, ['filled', 'yes']);
        }
        assert.equal(front(), original);
        console.log(mode, result.loginProbe, 'received clicks', events.length);
      } finally {
        await call('task.close', {taskId}).catch(e => { if (e.code !== 'TASK_NOT_FOUND') throw e; });
        await delay(350);
      }
    }
    events.length = 0;
    const taskId = randomUUID();
    try {
      const target = await start(containerId,
        'http://127.0.0.1:' + server.address().port + '/ecom-login-fixture?mode=seller', taskId);
      const method = 'task.dev-seller-login';
      assert.equal(await inspect(target, true, method), 'ready');
      await assert.rejects(call(method, {...target, acceptBuyerAgreement:true}));
      const dispatch = () => call(method, {...target, submit:true});
      assert.equal((await dispatch()).loginProbe, 'dispatched');
      await assert.rejects(dispatch(), {code:'LOGIN_ALREADY_DISPATCHED'});
      for (let n=0; n<20 && !events.length; n++) await delay(100);
      assert.deepEqual(events, ['filled']);
      assert.equal(front(), original);
      console.log('Seller iframe received one click, top page received none');
    } finally {
      await call('task.close', {taskId}).catch(e => { if (e.code !== 'TASK_NOT_FOUND') throw e; });
      await delay(350);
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

async function buyer(containerId, taskId, allowAgreement) {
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
  let state;
  try {
    state = await attemptLogin(target, verify, allowAgreement, 'task.session-login');
  } catch (error) {
    if (!['LOGIN_PAGE_CHANGED', 'LOGIN_TARGET_UNAVAILABLE'].includes(error.code) ||
        error.executed !== false) throw error;
    state = error.code;
  }
  console.log('Observed:', state);
  if (state === 'authenticated') {
    await call('task.finish', {taskId});
    await call('task.close', {taskId});
  } else {
    await call('task.handoff', {taskId, deferActivation:true});
  }
}

async function attemptLogin(target, verify, allowAgreement, method = 'task.dev-buyer-login') {
  let state = await inspect(target, true, method);
  console.log('Preflight:', state, 'tab', target.tabId);
  if (state === 'prefill-required') {
    const original = front();
    state = (await call(method, {...target, focusAccount:true})).loginProbe;
    console.log('Account field:', state, 'same foreground app:', front() === original);
    if (state === 'account-clicked') state = await inspect(target, false, method);
    console.log('Prefill check:', state);
  }
  if (state === 'ready') {
    const original = front();
    state = (await call(method, {...target, submit:true})).loginProbe;
    console.log('Native input:', state, 'same foreground app:', front() === original);
    if (state === 'dispatched') {
      if (allowAgreement) {
        await delay(1500);
        try {
          const receipt = await call(method, {...target, acceptBuyerAgreement:true});
          console.log('Agreement:', receipt.loginProbe, 'same foreground app:', front() === original);
          if (receipt.loginProbe === 'verification-required') return receipt.loginProbe;
        } catch (error) {
          if (!['LOGIN_PAGE_CHANGED', 'TASK_PAGE_NOT_READY'].includes(error.code)) throw error;
          console.log('Agreement not dispatched:', error.code);
        }
      }
      await delay(6000);
      state = (await verify()).authenticationState;
    }
  }
  return state;
}

async function seller(containerId, taskId) {
  const {container} = await inspectInConnection(connection, containerId);
  assert.ok(container.id === containerId && container.platform === 'taobao' &&
    container.login.service === 'sycm' && container.login.identityBound);
  const target = await start(containerId, 'https://myseller.taobao.com/', taskId);
  console.log('Seller task', taskId, 'tab', target.tabId);
  const status = () => call('shops.login-status', {containerId, service:'qianniu'});
  const verify = async () => {
    const page = await status();
    console.log('Qianniu:', page.status);
    if (page.status !== 'backend-page') return {authenticationState:page.status};
    const {container: checked} = await verifyInConnection(connection, containerId);
    console.log('Bound identity confirmed:', checked.login.identityConfirmed);
    return {authenticationState:checked.login.identityConfirmed ? 'authenticated' : 'identity-unconfirmed'};
  };
  let state;
  try {
    await delay(3500);
    const page = await status();
    console.log('Initial:', page.status);
    state = page.status === 'login-page'
      ? await attemptLogin(target, verify, false, 'task.session-login')
      : (await verify()).authenticationState;
    console.log('Seller result:', state);
  } finally {
    if (state === 'authenticated') {
      await call('task.finish', {taskId});
      await call('task.close', {taskId});
    } else {
      await call('task.handoff', {taskId, deferActivation:true});
    }
  }
}

const args = process.argv.slice(2);
if (!args.length) await fixture();
else if (args.length === 3 && args[0] === '--seller-once') await seller(args[1], args[2]);
else if (args[0] === '--submit-once' && (args.length === 3 ||
    (args.length === 4 && args[3] === '--accept-buyer-agreement'))) {
  await buyer(args[1], args[2], args.length === 4);
} else throw new Error('Use no arguments for local fixtures. With explicit consent, use --seller-once SELLER_ID NEW_TASK_UUID or --submit-once BUYER_ID NEW_TASK_UUID [--accept-buyer-agreement].');
