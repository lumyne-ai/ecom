import assert from 'node:assert/strict';
import test from 'node:test';
import {openDesktopShop} from '../lib/login/open-shop.mjs';
import {desktopFiles, ecomDesktop, selectDesktopInstance} from '../lib/login/desktop-runtime.mjs';
import {parse} from '../lib/cli.mjs';
import {fail} from '../lib/common.mjs';

const name = '示例店铺';
const window = {id: 'w-fixture', pid: 41, process_instance: 'process-one', accessible: true, is_focused: true};
const node = (role, name, children = [], fields = {}) => ({role, name, children, ...fields});
const button = (name, ref_id) => node('button', name, [], {ref_id});
const row = (name, ref = '@table:open') => node('row', '', [
  node('cell', name, [node('statictext', name)]), node('cell', '', [button('打开', ref)]),
]);
const manager = title => [title, 'ecom://shops', node('table', '', [row(name)])];
const backend = ['天猫商家中心', 'myseller.taobao.com/home.htm/?access_token=secret'];
const qianniuForm = (account = 'fixture-account', submit = button('登录', '@form:login'), role = 'form') =>
  ['登录','loginmyseller.taobao.com/',node(role,'登录',[
    node('textfield','账号',[],{value:account}),
    node('textfield','密码',[],{states:['secure'],bounds:{x:30,y:40,width:80,height:20}}),
    submit,
  ])];
const login = qianniuForm();
const challenge = ['身份验证', 'loginmyseller.taobao.com/', node('heading', '安全验证')];
const pddLogin = 'mms.pinduoduo.com/login/';
const pddBackend = ['拼多多 商家后台', 'mms.pinduoduo.com/home/'];
const pddQr = ['拼多多商家后台', pddLogin, node('group', '', [
  node('group', '', [node('statictext', '扫码登录')]),
  node('group', '', [node('statictext', '账号登录')], {ref_id: '@pdd:account', available_actions: ['Click']}),
])];
const pddForm = (account = 'fixture-account') => ['拼多多商家后台', pddLogin, node('group', '', [
  node('textfield', '', [], {value: account}),
  node('textfield', '请输入密码', [], {states: ['secure'], bounds: {x: 30, y: 40, width: 80, height: 20}}),
  button('登录', '@form:login'),
])];
const alibaba1688Url = new URL('https://login.taobao.com/');
alibaba1688Url.searchParams.set('from', '1688web');
alibaba1688Url.searchParams.set('redirect_url', 'https://login.1688.com/member/jump.htm');
const alibaba1688Form = (address = alibaba1688Url.href, secure = true) => ['1688 登录', address, node('group', '', [
  node('textfield', '账号名/邮箱/手机号'),
  node('textfield', '请输入登录密码', [], {states: secure ? ['secure'] : []}),
  button('登录', '@form:login'),
])];

function scenario({initial = manager('Ecom · 账号管理'), landing = login, after = backend, clickError, wrongContainer, initiallyClosed = false, activeContainer = false, duplicateOpenRef = false, agreed, accountForm, prefill, onLoginDelay, focused = true, focusError, nativeNavigation = false, windowsPointer = false, boundedPage} = {}) {
  let page = initial;
  let stage = initiallyClosed ? 'closed' : activeContainer ? 'opened' : 'initial';
  const clicks = [];
  let loginClicks = 0;
  const desktop = {
    listWindows: () => stage === 'closed' ? [] : [{...window, is_focused: focused, title: page[0], bounds: {x: -200, y: 0, width: 400, height: 300}}],
    launch: () => {stage = 'initial';},
    snapshot(_window, _depth, bounds) {
      const [title, url, ...content] = bounds && boundedPage ? boundedPage : page;
      const toolbar = node('toolbar', '', [
        node('textfield', '地址和搜索栏', [], {value: url}),
        button('账号管理', '@toolbar:manager'),
        ...(stage !== 'initial' ? [button(wrongContainer ?? name, '@toolbar:container')] : []),
      ]);
      return {complete: true, window: {...window, title}, tree: node('window', title, [toolbar, node('webarea', title, content)])};
    },
    click(ref, headed = false) {
      clicks.push([ref, headed]);
      if (ref === '@toolbar:manager') page = manager('Ecom · 账号管理');
      if (ref === '@table:open') {
        if (duplicateOpenRef) throw fail('FIXTURE', 'Unaddressable repeated UIA button', {executed: false, desktopCode: 'AMBIGUOUS_TARGET'});
        stage = 'opened';page = landing;
      }
      if (ref === '@terms' && agreed) page = agreed;
      if (ref === '@pdd:account') page = accountForm;
      if (ref === '@form:login') {
        loginClicks++;
        const error = typeof clickError === 'function' ? clickError(loginClicks) : clickError;
        if (error) throw error;
        page = after;
        return {disposition: {delivery: 'delivered'}};
      }
    },
  };
  if (prefill || landing[1] === login[1]) desktop.securePrefill = (_window, point) => {
    assert.deepEqual(point, [70, 50]);
    return typeof prefill === 'function' ? prefill() : prefill ?? 'filled';
  };
  let focusCalls = 0;
  if (duplicateOpenRef || focusError || windowsPointer) {
    desktop.focus = () => {
      focusCalls++;
      const error = typeof focusError === 'function' ? focusError(focusCalls) : focusError;
      if (error) throw error;
      focused = true;
    };
  }
  if (duplicateOpenRef || windowsPointer) {
    desktop.clickPoint = (x, y) => {
      clicks.push([x, y]);
      if (stage === 'opened') {
        loginClicks++;
        const error = typeof clickError === 'function' ? clickError(loginClicks) : clickError;
        if (error) throw error;
        page = after;
        return {disposition: {delivery: 'delivered_unverified'}};
      }
      stage = 'opened';
      page = landing;
    };
  }
  const navigate = nativeNavigation ? async target => {
    assert.equal(target, name);
    stage = 'opened';
    page = landing;
  } : undefined;
  const loginWaits = [];
  const focusWaits = [];
  const run = () => openDesktopShop({container: name}, {desktop, navigate, wait: async check => check() ?? null,
    loginDelay:async ms=>{loginWaits.push(ms);onLoginDelay?.(ms);},
    focusDelay:async ms=>{focusWaits.push(ms);}});
  return {run, clicks, loginWaits, focusWaits};
}

test('1688 reuses the verified container login page and sends one click after waiting for autofill', async () => {
  const landing = alibaba1688Form();
  const s = scenario({initial: landing, landing, activeContainer: true,
    after: ['登录-身份验证', 'https://login.taobao.com/member/login_unusual.htm']});
  const result = await s.run();
  assert.equal(result.navigation, 'reused');
  assert.equal(result.loginClick, 'delivered');
  assert.equal(result.status, 'verification-required');
  assert.deepEqual(s.loginWaits, [500]);
  assert.deepEqual(s.clicks, [['@form:login', true]]);
});

test('1688 leaves an existing identity verification page open without another login click', async () => {
  const s = scenario({initial: ['登录-身份验证', 'https://login.taobao.com/member/login_unusual.htm'],
    activeContainer: true});
  const result = await s.run();
  assert.equal(result.status, 'verification-required');
  assert.equal(result.loginClick, 'not-attempted');
  assert.deepEqual(s.clicks, []);
});

test('1688 requires the exact HTTPS jump route and a top-document password form', async () => {
  const unrelated = new URL(alibaba1688Url);
  unrelated.searchParams.set('redirect_url', 'https://login.1688.com.example.com/member/jump.htm');
  const [title, address, form] = alibaba1688Form();
  const embedded = [title, address, node('webarea', 'Embedded page', [form])];
  for (const landing of [alibaba1688Form(unrelated.href), alibaba1688Form(address, false), embedded]) {
    const s = scenario({landing});
    assert.equal((await s.run()).loginClick, 'not-attempted');
    assert.ok(!s.clicks.some(([ref]) => ref === '@form:login'));
  }
});

test('1688 never repeats a login click with unknown delivery', async () => {
  const s = scenario({landing: alibaba1688Form(),
    clickError: fail('FIXTURE', 'Unknown delivery', {executed: 'unknown'})});
  await assert.rejects(s.run(), {code: 'LOGIN_CLICK_FAILED', executed: 'unknown'});
  assert.equal(s.clicks.filter(([ref]) => ref === '@form:login').length, 1);
});

test('discovers the desktop command and the pinned platform executable layouts', () => {
  assert.deepEqual(parse(['shops', 'open-login', '--container', name, '--window-id', window.id]).options,
    {container: name, 'window-id': window.id});
  assert.throws(() => parse(['shops', 'open-login', '--container', '  ']), {code: 'INVALID_ARGUMENT'});
  assert.equal(parse(['shops', 'open-login', '--container', name, '--profile', 'dev']).options.profile, 'dev');
  assert.equal(parse(['shops', 'open-login', '--container', name, '--instance', 'dev-id']).options.instance, 'dev-id');
  assert.equal(desktopFiles('win32', 'x64').bin, 'bin/agent-desktop-win32-x64.exe');
  assert.equal(desktopFiles('win32', 'arm64').bin, 'bin/agent-desktop-win32-arm64.exe');
  assert.equal(desktopFiles('darwin', 'arm64').helper, 'bin/agent-desktop-macos-helper-darwin-arm64');
  assert.equal(desktopFiles('linux', 'x64'), null);
});

test('desktop selectors reuse explicit discovery and pin the app and window PID', async () => {
  const selectors = {profile: '/example/dev-profile', instance: 'dev-id'};
  const instance = selectDesktopInstance(selectors, 'darwin', (options, flags) => {
    assert.deepEqual(options, selectors);
    assert.deepEqual(flags, {allowFixedDevCdp: true});
    return {channel: 'dev', endpoint: {pid: 42, instanceId: 'dev-id'}};
  });
  assert.equal(selectDesktopInstance({}, 'win32'), null);
  assert.throws(() => selectDesktopInstance(selectors, 'linux'), {code: 'PLATFORM_UNSUPPORTED'});
  const windows = [{...window, id: 'different-pid'}, {...window, id: 'selected-dev', pid: 42}];
  const calls = [];
  const desktop = ecomDesktop((...args) => {
    calls.push(args);
    assert.equal(args[0], 'list-windows');
    return windows;
  }, {instance, platform: 'darwin'});
  assert.deepEqual(desktop.listWindows(), [windows[1]]);
  assert.deepEqual(calls[0], ['list-windows', '--app', 'app.ecom.browser.dev']);
  assert.deepEqual(ecomDesktop((...args) => args, {platform: 'darwin'}).listWindows(),
    ['list-windows', '--app', 'app.ecom.browser']);
  await assert.rejects(openDesktopShop({container: name, 'window-id': 'different-pid'}, {
    desktop, wait: async check => check() ?? null,
  }), {code: 'DESKTOP_WINDOW_UNAVAILABLE'});
  windows.pop();
  await assert.rejects(openDesktopShop({container: name}, {
    desktop, wait: async check => check() ?? null,
  }), {code: 'DESKTOP_WINDOW_UNAVAILABLE'});
});

test('Windows desktop login targets the verified executable and PID for formal and Dev instances', async () => {
  const other = {...window, id: 'other-window', pid: 41};
  const pinned = {...window, id: 'pinned-window', pid: 42};
  const options = {instance: 'windows-instance'};
  for (const [channel, application] of [
    ['stable', 'Ecom.exe'], ['dev', 'Ecom Dev.exe'], ['dev', 'Ecom.exe'],
  ]) {
    const instance = selectDesktopInstance(options, 'win32', (selected, flags) => {
      assert.equal(selected, options);
      assert.deepEqual(flags, {allowFixedDevCdp: false});
      return {channel, endpoint: {instanceId: options.instance, pid: 42,
        executable: 'C:\\Ecom\\' + application}};
    });
    const calls = [];
    const desktop = ecomDesktop((...args) => {
      calls.push(args);
      if (args[0] === 'list-windows') return [other, pinned];
    }, {instance, platform: 'win32'});
    assert.deepEqual(desktop.instance, {id: options.instance, pid: 42, channel});
    assert.deepEqual(desktop.listWindows(), [pinned]);
    desktop.focus(pinned);
    desktop.snapshot(pinned);
    assert.deepEqual(calls.map(([method, flag, app]) => [method, flag, app]), [
      ['list-windows', '--app', application],
      ['focus-window', '--app', application],
      ['snapshot', '--app', application],
    ]);
    await assert.rejects(openDesktopShop({...options, container: name, 'window-id': other.id}, {
      desktop, wait: async check => check() ?? null,
    }), {code: 'DESKTOP_WINDOW_UNAVAILABLE'});
  }
});

test('launches when needed, opens the matched row and performs exactly one headed login click', async () => {
  const flow = scenario({initiallyClosed: true, initial: ['Some page', 'example.com/']});
  const result = await flow.run();
  assert.equal(result.launched, true);
  assert.equal(result.status, 'backend-page');
  assert.equal(result.host, 'myseller.taobao.com');
  assert.equal(result.loginClick, 'delivered');
  assert.ok(!JSON.stringify(result).includes('secret'));
  assert.deepEqual(flow.clicks, [['@toolbar:manager', false], ['@table:open', false], ['@form:login', true]]);
});

test('an existing merchant session requires no login click', async () => {
  const flow = scenario({landing: backend});
  const result = await flow.run();
  assert.equal(result.status, 'backend-page');
  assert.equal(result.loginClick, 'not-attempted');
  assert.deepEqual(flow.clicks, [['@table:open', false]]);
});

test('native account opening checks the target before clicking the desktop login form', async () => {
  const flow = scenario({nativeNavigation: true});
  const result = await flow.run();
  assert.equal(result.navigation, 'native');
  assert.equal(result.status, 'backend-page');
  assert.deepEqual(flow.clicks, [['@form:login', true]]);

  const wrong = scenario({nativeNavigation: true, wrongContainer: name + ' 2'});
  await assert.rejects(wrong.run(), {code: 'CONTAINER_OPEN_UNCONFIRMED'});
  assert.deepEqual(wrong.clicks, []);
});

test('recognizes the Tmall Global merchant workbench after a single login click', async () => {
  const flow = scenario({after: ['天猫国际商家工作台', 'myseller.taobao.com/home.htm']});
  const result = await flow.run();
  assert.equal(result.status, 'backend-page');
  assert.equal(result.loginClick, 'delivered');
  assert.equal(flow.clicks.filter(([, headed]) => headed).length, 1);
});

test('switches the Pinduoduo QR page to account mode and submits only the prefilled form', async () => {
  const flow = scenario({landing: pddQr, accountForm: pddForm(), prefill: 'filled', after: pddBackend});
  const result = await flow.run();
  assert.equal(result.status, 'backend-page');
  assert.equal(result.host, 'mms.pinduoduo.com');
  assert.equal(result.loginClick, 'delivered');
  assert.ok(!JSON.stringify(result).includes('fixture-account'));
  assert.deepEqual(flow.clicks, [['@table:open', false], ['@pdd:account', true], ['@form:login', true]]);
});

test('Pinduoduo stops on missing or unverifiable prefill and does not reopen account mode', async () => {
  for (const [accountForm, prefill, code] of [
    [pddForm(''), 'filled', 'LOGIN_CREDENTIALS_MISSING'],
    [pddForm(), 'empty', 'LOGIN_CREDENTIALS_MISSING'],
    [pddForm(), undefined, 'LOGIN_PREFILL_UNVERIFIABLE'],
  ]) {
    const flow = scenario({landing: accountForm, prefill});
    await assert.rejects(flow.run(), error => error.code === code && error.diagnostics.loginClick === 'not-attempted');
    assert.deepEqual(flow.clicks, [['@table:open', false]]);
  }
});

test('Pinduoduo reports a verification challenge or an existing merchant session without clicking Login', async () => {
  for (const [landing,status] of [
    [pddBackend,'backend-page'],
    [['拼多多商家后台', pddLogin, node('heading', '短信验证')], 'verification-required'],
    [['拼多多商家后台', 'mms.pinduoduo.com.example.com/login/', ...pddQr.slice(2)], 'unconfirmed'],
  ]) {
    const flow = scenario({landing});
    const result = await flow.run();
    assert.equal(result.status, status);
    assert.deepEqual(flow.clicks, [['@table:open', false]]);
  }
});

test('Qianniu waits 500 ms and uses the login button even when AX field values are hidden', async () => {
  const landing = qianniuForm('',undefined,'group');
  let flow;
  flow = scenario({landing,prefill:()=>assert.fail('Qianniu must not inspect credential values'),
    onLoginDelay:()=>assert.deepEqual(flow.clicks,[['@table:open',false]])});
  assert.equal((await flow.run()).status,'backend-page');
  assert.deepEqual(flow.loginWaits,[500]);
  assert.deepEqual(flow.clicks,[['@table:open',false],['@form:login',true]]);
});

test('Qianniu retries confirmed non-delivery using the current login form', async () => {
  const flow = scenario({clickError:attempt=>attempt<=2 ?
    fail('FIXTURE','Login click not delivered',{executed:false}) : undefined});
  assert.equal((await flow.run()).status,'backend-page');
  assert.deepEqual(flow.loginWaits,[500,300,300]);
  assert.equal(flow.clicks.filter(([,headed])=>headed).length,3);
});

test('Qianniu does not retry when the original login button stops being available', async () => {
  const landing = qianniuForm();
  const flow = scenario({landing,
    clickError:fail('FIXTURE','Login click not delivered',{executed:false}),
    onLoginDelay:ms=>{if (ms === 300) landing[2].children.at(-1).states = ['disabled'];}});
  await assert.rejects(flow.run(),{code:'LOGIN_CLICK_FAILED',executed:false});
  assert.deepEqual(flow.loginWaits,[500,300]);
  assert.deepEqual(flow.clicks,[['@table:open',false],['@form:login',true]]);
});

test('Qianniu retries transient focus failures before submitting the login once', async () => {
  const transient = fail('DESKTOP_OPERATION_FAILED','Fixture focus interrupted',{desktopCode:'ACTION_FAILED'});
  const flow = scenario({focused:false,focusError:attempt=>attempt<=2 ? transient : undefined});
  const result = await flow.run();
  assert.equal(result.status,'backend-page');
  assert.equal(result.focusAttempts,3);
  assert.deepEqual(flow.focusWaits,[300,600]);
  assert.deepEqual(flow.clicks,[['@table:open',false],['@form:login',true]]);
  const exhausted = scenario({focused:false,focusError:transient});
  await assert.rejects(exhausted.run(),error=>error.code==='LOGIN_FOCUS_FAILED' &&
    error.executed===false && error.diagnostics.focusAttempts===3 &&
    error.diagnostics.loginClick==='not-attempted' && error.recovery.retryable===true);
  assert.deepEqual(exhausted.clicks,[['@table:open',false]]);
});

test('Qianniu reuses a verified active tab', async () => {
  const flow = scenario({initial:login,activeContainer:true});
  const result = await flow.run();
  assert.equal(result.status,'backend-page');
  assert.equal(result.navigation,'reused');
  assert.deepEqual(flow.loginWaits,[500]);
  assert.deepEqual(flow.clicks,[['@form:login',true]]);
});

test('an undelivered Windows UIA Open click can use the matching row’s live bounds', async () => {
  const initial = manager('Ecom · 账号管理');
  initial[2].children[0].children[1].children[0].bounds = {x: -160, y: 100, width: 40, height: 20};
  const flow = scenario({initial, duplicateOpenRef: true, landing: backend, focused: false});
  assert.equal((await flow.run()).status, 'backend-page');
  assert.deepEqual(flow.clicks, [['@table:open', false], [-140, 110]]);

  initial[2].children[0].children[1].children[0].bounds.x = -260;
  const outside = scenario({initial, duplicateOpenRef: true, landing: backend});
  await assert.rejects(outside.run(), {code: 'CONTAINER_OPEN_UNAVAILABLE'});
  assert.deepEqual(outside.clicks, [['@table:open', false]]);
});

test('Windows only clicks fresh foreground bounds for the form-scoped Login button', async () => {
  const focusError = fail('DESKTOP_OPERATION_FAILED', 'Windows denied foreground focus', {executed: false});
  const boundedPage = qianniuForm('fixture-account',
    node('button', '登录', [], {ref_id: '@fresh:login', bounds: {x: -80, y: 90, width: 40, height: 20}}));
  const options = {focused: false, windowsPointer: true, nativeNavigation: true, boundedPage};
  const flow = scenario(options);
  const result = await flow.run();
  assert.equal(result.status, 'backend-page');
  assert.equal(result.loginClick, 'delivered');
  assert.deepEqual(flow.clicks, [[-60, 100]]);

  const blocked = scenario({...options, focusError});
  const noBounds = scenario({...options, boundedPage: login});
  for (const attempt of [blocked, noBounds]) {
    await assert.rejects(attempt.run(), {code: 'LOGIN_CLICK_FAILED', executed: false});
    assert.deepEqual(attempt.clicks, []);
  }

  const challenged = scenario({...options, boundedPage: challenge});
  assert.equal((await challenged.run()).status, 'verification-required');
  assert.deepEqual(challenged.clicks, []);

  const unknown = scenario({...options, clickError: fail('FIXTURE', 'Pointer outcome unknown', {executed: 'unknown'})});
  await assert.rejects(unknown.run(), error => error.code === 'LOGIN_CLICK_FAILED' &&
    error.executed === 'unknown' && error.diagnostics.loginClick === 'unknown');
  assert.deepEqual(unknown.clicks, [[-60, 100]]);
});

test('Windows reports an untrusted interaction lock without retrying desktop input', async () => {
  const message = 'agent-desktop rejected the Windows interaction lock directory before desktop input.';
  const leaseError = command => fail('DESKTOP_OPERATION_FAILED', message, {
    executed: false, diagnostics: {command, desktopCode: 'INTERNAL', desktopKind: 'lease_directory_untrusted'},
  });
  const boundedPage = qianniuForm('fixture-account',
    node('button', '登录', [], {ref_id: '@fresh:login', bounds: {x: 20, y: 90, width: 40, height: 20}}));
  const options = {windowsPointer: true, nativeNavigation: true, boundedPage};
  const focus = scenario({...options, focused: false, focusError: leaseError('focus-window')});
  const click = scenario({...options, clickError: leaseError('mouse-click')});
  for (const [flow, command, pointers] of [[focus, 'focus-window', []], [click, 'mouse-click', [[40, 100]]]]) {
    await assert.rejects(flow.run(), error => error.code === 'LOGIN_CLICK_FAILED' &&
      error.message === message && error.executed === false &&
      error.diagnostics.command === command && error.diagnostics.desktopKind === 'lease_directory_untrusted');
    assert.deepEqual(flow.clicks, pointers);
  }
});

test('account name is exact and duplicate matches stop before opening', async () => {
  const initial = ['Ecom · 账号管理', 'ecom://shops', node('table', '', [row(name), row(name, '@table:other')])];
  const duplicated = scenario({initial});
  await assert.rejects(duplicated.run(), {code: 'CONTAINER_AMBIGUOUS'});
  assert.deepEqual(duplicated.clicks, []);
  initial[2] = node('table', '', [row(name + ' 2')]);
  const missing = scenario({initial});
  await assert.rejects(missing.run(), {code: 'CONTAINER_NOT_FOUND'});
  assert.deepEqual(missing.clicks, []);
});

test('requires the target container and a form-scoped button', async () => {
  const wrong = scenario({wrongContainer: name + ' 2'});
  await assert.rejects(wrong.run(), {code: 'CONTAINER_OPEN_UNCONFIRMED'});
  assert.deepEqual(wrong.clicks, [['@table:open', false]]);
  const noForm = scenario({landing: ['首页', 'example.com/', button('登录', '@unrelated')]});
  assert.equal((await noForm.run()).status, 'unconfirmed');
  assert.deepEqual(noForm.clicks, [['@table:open', false]]);
});

test('distinguishes verification, a remaining login form and an unconfirmed destination', async () => {
  for (const [after, expected] of [
    [challenge, 'verification-required'],
    [login, 'login-pending'],
    [['天猫商家中心', 'myseller.taobao.com.example.com/'], 'unconfirmed'],
  ]) {
    const flow = scenario({after});
    assert.equal((await flow.run()).status, expected);
    assert.equal(flow.clicks.filter(([, headed]) => headed).length, 1);
  }
  const pending = scenario({landing: challenge});
  assert.equal((await pending.run()).status, 'verification-required');
  assert.equal(pending.clicks.filter(([, headed]) => headed).length, 0);
});

test('reports failed delivery and a crashed tab separately without retrying login', async () => {
  const missed = scenario({clickError: fail('FIXTURE', 'Click could not reach the control', {executed: false})});
  await assert.rejects(missed.run(), error => error.code === 'LOGIN_CLICK_FAILED' &&
    error.executed === false && error.diagnostics.loginClick === 'not-delivered');
  const crashed = scenario({after: ['Aw, Snap!', 'loginmyseller.taobao.com/']});
  await assert.rejects(crashed.run(), error => error.code === 'TAB_CRASHED' && error.diagnostics.loginClick === 'delivered');
  assert.equal(missed.clicks.filter(([, headed]) => headed).length, 3);
  assert.equal(crashed.clicks.filter(([, headed]) => headed).length, 1);
});

const terms = (value, label = '我已阅读并同意用户协议和隐私政策') =>
  node('checkbox',label,[],{ref_id:'@terms',value});
function agreementPage(page, ...boxes) {
  const copy = structuredClone(page);
  const children = copy[2].children;
  if (boxes[0]?.value === '0') children.at(-1).states = ['disabled'];
  children.unshift(...boxes);
  return copy;
}

test('confirms required terms before one headed click across account forms', async () => {
  const pages = [pddForm(), qianniuForm(), alibaba1688Form()];
  for (const host of ['fxg.jinritemai.com','ark.xiaohongshu.com','passport.jd.com','login.huice.com',
    'www.douyin.com','www.xiaohongshu.com','login.taobao.com/member/login.jhtml']) {
    const page = pddForm();
    page[1] = 'https://' + host;
    if (host === 'login.huice.com') page[2].children.unshift(node('textfield','商家',[],{value:'shop'}));
    pages.push(page);
  }
  for (const page of pages) {
    const flow = scenario({landing:agreementPage(page,terms('0')),agreed:agreementPage(page,terms('1')),
      prefill:'filled',after:challenge});
    const result = await flow.run();
    assert.equal(result.agreementClick,'delivered');
    assert.equal(result.status,'verification-required');
    assert.deepEqual(flow.clicks.slice(1),[['@terms',true],['@form:login',true]]);
  }
});

test('leaves prechecked, optional and password visibility controls alone', async () => {
  const flow = scenario({landing:agreementPage(pddForm(),terms('1'),terms('0','显示密码'),
    terms('0','同意营销协议（可选）')),prefill:'filled'});
  assert.equal((await flow.run()).agreementClick,'already-checked');
  assert.deepEqual(flow.clicks.slice(1),[['@form:login',true]]);
});

test('never submits on ambiguous terms, lost checkbox, or changed login origin', async () => {
  for (const boxes of [[terms('0'),terms('0')],[terms('mixed')],[terms('0')]]) {
    const flow = scenario({landing:agreementPage(pddForm(),...boxes),prefill:'filled',agreed:pddForm()});
    await assert.rejects(flow.run(),{code:'LOGIN_AGREEMENT_UNCONFIRMED'});
    assert.equal(flow.clicks.filter(([ref])=>ref==='@form:login').length,0);
  }
  const spoof = agreementPage(pddForm(),terms('0'));
  spoof[1] = 'https://passport.jd.com.example.org/';
  const flow = scenario({landing:spoof,prefill:'filled'});
  assert.equal((await flow.run()).loginClick,'not-attempted');
  assert.deepEqual(flow.clicks,[['@table:open',false]]);
});

test('merchant agreement in separate groups is confirmed with a fresh form snapshot', async () => {
  function page(value) {
    const form = pddForm();
    form[1] = 'https://fxg.jinritemai.com/login/common';
    const submit = form[2].children.at(-1);
    if (value === '0') submit.states = ['disabled'];
    form[2].children.push(node('group','',[terms(value,'')]),
      node('group','',[node('statictext','登录即代表同意')]),
      node('group','',[node('statictext','用户协议'),node('statictext','隐私条款')]));
    return form;
  }
  let checks = 0;
  const flow = scenario({landing:page('0'),agreed:page('1'),prefill:()=>++checks<=2?'filled':'unknown',
    after:['首页','https://fxg.jinritemai.com/ffa/mshop/homepage/index']});
  assert.equal((await flow.run()).status,'backend-page');
  assert.deepEqual(flow.clicks.slice(1),[['@terms',true],['@form:login',true]]);
});

test('Huice accepts the exact post-login service and privacy dialog and stops at product selection', async () => {
  const url = 'https://login.huice.com/';
  const landing = pddForm();
  landing[1] = url;
  landing[2].children.unshift(node('textfield','商家',[],{value:'shop'}));
  const after = ['慧策登录',url,node('dialog','',[button('el.messagebox.close','@close'),
    node('statictext','《服务协议》 '),node('statictext','《隐私政策》'),
    button('不同意','@reject'),button('同意','@terms')])];
  const agreed = ['慧策登录',url,node('statictext','请选择您需要进入的产品线')];
  const flow = scenario({landing,prefill:'filled',after,agreed});
  const result = await flow.run();
  assert.equal(result.status,'product-selection');
  assert.equal(result.agreementClick,'delivered');
  assert.deepEqual(flow.clicks.slice(1),[['@form:login',true],['@terms',true]]);
  after[2].children[1].name = '营销协议';
  const unrelated = scenario({landing,prefill:'filled',after,agreed});
  assert.equal((await unrelated.run()).agreementClick,'not-attempted');
  assert.deepEqual(unrelated.clicks.slice(1),[['@form:login',true]]);
});
