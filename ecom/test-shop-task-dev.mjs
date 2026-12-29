import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {lstat, mkdtemp, readFile, rmdir, unlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {createServer} from 'node:http';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {callMailbox, discover} from '../packages/ecom-cli/lib/browser/session.mjs';

const verifyGrid = process.argv.includes('--grid');
const verifyAgentWindow = process.argv.includes('--agent-window');
const revealAgentWindow = process.argv.includes('--reveal-agent');
const [profile, ...args] = process.argv.slice(2).filter(arg => !['--grid', '--agent-window', '--reveal-agent'].includes(arg));
assert.ok(!revealAgentWindow || verifyAgentWindow);
const verifyClickChecks = args.includes('--click-checks');
const verifyWait = args.includes('--wait');
const verifyMultitab = args.includes('--multitab');
const verifyDownloads = args.includes('--downloads');
const verifyFrames = args.includes('--frames');
const verifyDialogs = args.includes('--dialogs');
const verifyFailure = args.includes('--failure');
const verifyToolbar = args.includes('--toolbar') || verifyWait || verifyFailure || verifyMultitab;
const verifyPanel = verifyGrid || args.includes('--panel') || verifyToolbar || verifyClickChecks || verifyDownloads || verifyFrames || verifyDialogs;
const verifyQuery = args.includes('--query');
const [skillRoot] = args.filter(value => !['--panel', '--query', '--toolbar', '--wait', '--click-checks', '--failure', '--multitab', '--downloads', '--frames', '--dialogs'].includes(value));
if (!profile || !path.isAbsolute(profile) || (skillRoot && !path.isAbsolute(skillRoot))) {
  throw new Error('Specify an absolute Ecom Dev profile and optionally an absolute installed Skill directory');
}
const connection = discover({profile}, {allowFixedDevCdp:true});
assert.equal(connection.channel, 'dev');
assert.equal(connection.endpoint.shopTaskProtocol, 1);
if (verifyPanel) assert.equal(connection.endpoint.shopTaskPanelProtocol, 1);
if (verifyQuery || verifyToolbar) {
  assert.ok(verifyPanel, 'Query validation requires --panel or --toolbar');
  assert.equal(connection.endpoint.shopTaskQueryProtocol, 1);
}
if (verifyWait || verifyFailure) assert.equal(connection.endpoint.shopTaskWaitProtocol, 1);
if (verifyFailure) assert.equal(connection.endpoint.shopTaskFailureProtocol, 1);
if (verifyMultitab) assert.equal(connection.endpoint.shopTaskTabsProtocol, 1);
if (verifyDownloads) assert.equal(connection.endpoint.shopTaskDownloadsProtocol, 1);
if (verifyFrames) assert.equal(connection.endpoint.shopTaskFramesProtocol, 1);
if (verifyDialogs) assert.equal(connection.endpoint.shopTaskDialogsProtocol, 1);
const cli = skillRoot ? (await import('./installed-cli-entry.mjs')).installedCliEntry(skillRoot)
  : fileURLToPath(new URL('../packages/ecom-cli/bin/ecom-cli.mjs', import.meta.url));
const execute = promisify(execFile);
const cookieName = 'ecom_task_' + randomUUID().replaceAll('-', '');
const temporaryContainers = [];
const tasks = new Set();
const downloadName = shop => `ecom-task-fixture-${cookieName}-${shop}.csv`;
const downloads = new Map();
const interruptedDownloads = new Set();
const fixtureDownloadPaths = [];
let fixtureDownloadDirectory;
let fixtureDownloadSession;
let fixtureFocusMonitor;
const downloadChunk = Buffer.from('sku,stock\n' + 'fixture,100\n'.repeat(3500));
let panel;
let ownsPanel = true;

const fixture = createServer((req, res) => {
  const fixtureUrl = new URL(req.url, 'http://127.0.0.1');
  if (fixtureUrl.pathname === '/task-dialogs') {
    const shop = fixtureUrl.searchParams.get('shop') === 'B' ? 'B' : 'A';
    const tab = fixtureUrl.searchParams.get('tab') === 'child' ? 'child' : 'root';
    const label = shop + '-' + tab;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><title>Ecom task fixture - Dialogs</title>
      <button id="alert">Open alert</button>
      <button id="confirm">Open confirm</button>
      <button id="prompt">Open prompt</button>
      <output id="result">Waiting for ${label}</output>
      <script>
        const label = ${JSON.stringify(label)};
        const result = document.querySelector('#result');
        document.querySelector('#alert').onclick = () => {
          alert('Alert ' + label + ' <b>plain text</b>');
          result.textContent = 'Alert closed ' + label;
        };
        document.querySelector('#confirm').onclick = () => {
          const accepted = confirm('Confirm ' + label);
          result.textContent = 'Confirm ' + accepted + ' ' + label;
        };
        document.querySelector('#prompt').onclick = () => {
          const value = prompt('Prompt ' + label, 'fixture default');
          result.textContent = 'Prompt ' + value + ' ' + label;
        };
      </script>`);
    return;
  }
  if (fixtureUrl.pathname === '/task-frames') {
    const alternate = 'http://localhost:' + fixture.address().port;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><title>Ecom task fixture - Frames</title>
      <h1>Ecom task fixture</h1>
      <label>Frame note <input id="note"></label><button id="apply">Apply frame note</button>
      <output id="top-result">Top control untouched</output>
      <script>
        window.fixtureFrames = {};
        document.querySelector('#apply').addEventListener('click', () => {
          document.querySelector('#top-result').textContent = 'Top control clicked';
        });
        addEventListener('message', event => {
          if ([location.origin, ${JSON.stringify(alternate)}].includes(event.origin) &&
              ['same', 'cross'].includes(event.data?.name)) {
            window.fixtureFrames[event.data.name] = event.data.rev;
          }
        });
      </script>
      <iframe name="same" src="/frame-doc?name=same&rev=1"></iframe>
      <iframe name="cross" src="${alternate}/frame-doc?name=cross&rev=1"></iframe>
      <iframe name="blocked" sandbox srcdoc="<button>Blocked control</button>"></iframe>`);
    return;
  }
  if (fixtureUrl.pathname === '/frame-doc') {
    const name = fixtureUrl.searchParams.get('name') === 'cross' ? 'cross' : 'same';
    const rev = fixtureUrl.searchParams.get('rev') === '2' ? '2' : '1';
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><title>Frame fixture ${name} ${rev}</title>
      <h1>Frame ${name} revision ${rev}</h1><label>Frame note <input id="note"></label>
      <button id="apply">Apply frame note</button>
      <output id="result"></output>
      <label>Secret <input type="password" value="Fixture secret"></label>
      <script>
        const key = ${JSON.stringify(cookieName + '-' + name)};
        const output = document.querySelector('#result');
        let value = 'empty';
        let storage;
        try {
          storage = window.localStorage;
          storage.getItem(key);
        } catch {
          storage = undefined;
        }
        const access = document.createElement('output');
        access.textContent = storage ? 'Storage available' : 'Storage restricted';
        output.after(access);
        function read() {
          output.textContent = 'Stored: ' + (storage?.getItem(key) || value);
        }
        read();
        document.querySelector('#apply').addEventListener('click', () => {
          value = document.querySelector('#note').value;
          storage?.setItem(key, value);
          read();
        });
        parent.postMessage({name:${JSON.stringify(name)}, rev:${JSON.stringify(rev)}}, '*');
      </script>`);
    return;
  }
  const downloadShop = /^\/task-download(?:-popup)?\?shop=([AB])$/.exec(req.url)?.[1];
  if (downloadShop) {
    if (!req.url.includes('-popup')) {
      res.setHeader('Set-Cookie', `${cookieName}=${downloadShop}; Path=/; HttpOnly`);
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><title>Ecom task fixture - Download</title>
      <a href="/task-export">Download shop export</a>`);
    return;
  }
  if (req.url === '/task-export') {
    const shop = ['A', 'B'].find(value => req.headers.cookie?.split(/;\s*/)
      .includes(`${cookieName}=${value}`));
    if (interruptedDownloads.has(shop)) {
      res.writeHead(410).end();
      return;
    }
    if (!shop || downloads.has(shop)) {
      res.writeHead(403).end();
      return;
    }
    downloads.set(shop, res);
    res.on('close', () => downloads.delete(shop));
    res.writeHead(200, {
      'Content-Type':'text/csv',
      'Content-Disposition':`attachment; filename="${downloadName(shop)}"`,
      'Content-Length':downloadChunk.length * 2,
    });
    res.write(downloadChunk);
    return;
  }
  const popupShop = /^\/products\?popup=([AB])$/.exec(req.url)?.[1];
  if (req.url === '/products' || popupShop) {
    const matched = popupShop && req.headers.cookie?.split(/;\s*/)
      .includes(cookieName + '=' + popupShop);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><title>Ecom task fixture - Products</title>
      <h1>Shop products</h1><label>Product filter <input id="filter"></label>
      ${popupShop ? `<output>Popup shop cookie: ${matched ? popupShop : 'mismatch'}</output>` : ''}
      <button id="query" type="button">Apply product filter</button>
      <p id="query-loading" hidden>Loading products</p>
      <table id="query-results"><thead><tr><th>Product</th></tr></thead>
        <tbody><tr><td>Cached-900</td></tr></tbody></table>
      <output id="query-empty" hidden>No matching products</output>
      <section id="query-login" hidden>
        <h2>Sign in required</h2><button id="login-confirm" type="button">Finish fixture login</button>
      </section>
      <script>
        const filter = document.querySelector('#filter');
        const loading = document.querySelector('#query-loading');
        const results = document.querySelector('#query-results');
        const empty = document.querySelector('#query-empty');
        const login = document.querySelector('#query-login');
        let signedIn = false;
        document.querySelector('#login-confirm').onclick = () => {
          signedIn = true;
          login.hidden = true;
        };
        document.querySelector('#query').onclick = () => {
          const value = filter.value;
          if (value === 'slow') return; // The cached rows remain visible after dispatch.
          loading.hidden = false;
          window.finishFixtureQuery = () => {
            delete window.finishFixtureQuery;
            const needLogin = value === 'signed-out' && !signedIn;
            const noRows = value === 'nothing';
            results.hidden = needLogin || noRows;
            empty.hidden = !noRows;
            login.hidden = !needLogin;
            if (!results.hidden) results.querySelector('td').textContent =
              value === 'signed-out' ? 'After-login-200' : 'In-stock-100';
            loading.hidden = true;
          };
        };
      </script>`);
    return;
  }
  if (fixtureUrl.pathname === '/window-demo') {
    const first = fixtureUrl.searchParams.get('shop') === 'A';
    const title = first ? '理发器关键词分析' : '类目关键词分析';
    const words = first ? ['家用理发器', '静音理发器', '充电理发器', '便携理发器'] :
      ['电动理发器', '理发推剪', '理发套装', '电推剪'];
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><title>${title}</title><style>
      body{margin:0;background:#f4f6fa;color:#18243c;font:24px system-ui}
      header{padding:24px 6%;background:${first ? '#2769cb' : '#126d67'};color:white}
      main{margin:3% 6%;padding:2% 4%;background:white;border-radius:16px}
      p{display:grid;grid-template-columns:25% 1fr 12%;align-items:center;padding:14px;border-bottom:1px solid #eee}
      i{height:18px;border-radius:4px;background:${first ? '#6497ef' : '#46b5a6'}}
      button,input{font:inherit;padding:10px}</style>
      <header>ECOM　/　模拟店铺 ${first ? 'A' : 'B'}　　·　　本地测试数据</header>
      <main><h1>${title}</h1><p>搜索词<span>搜索热度</span>指数</p>
      ${words.map((word, i) => `<p>${word}<i style="width:${88-i*16}%"></i>${880-i*160}</p>`).join('')}
      <label>Task note <input id="note"></label>
      <button onclick="document.querySelector('output').textContent='Applied: '+document.querySelector('input').value">Apply note</button>
      <output>Pending</output></main>`);
    return;
  }
  const seeded = req.url === '/seed';
  const sawSeed = req.headers.cookie?.includes(cookieName + '=yes');
  if (seeded) res.setHeader('Set-Cookie', cookieName + '=yes; Path=/; HttpOnly');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><title>Ecom task fixture</title>
    <h1>Shop task fixture</h1><output>Cookie: ${sawSeed ? 'present' : 'absent'}</output>
    <label>Task note <input id="note" type="text"></label>
    <label>Secret field <input type="password" role="button" value="Fixture secret"></label>
    <label>One-time code <input autocomplete="one-time-code"></label>
    <button id="apply" type="button">Apply note</button><output id="result">Pending</output>
    <script>
      const note = document.querySelector('#note');
      document.querySelector('#apply').addEventListener('click', () => {
        document.querySelector('#result').textContent = 'Applied: ' + note.value;
      });
    </script>`);
});

async function run(...args) {
  try {
    const targetOptions = ['task', 'cdp'].includes(args[0]) ? ['--profile', profile] : [];
    const {stdout} = await execute(process.execPath, [cli, ...args, ...targetOptions, '--json']);
    return JSON.parse(stdout);
  } catch (error) {
    if (!error.stdout) throw error;
    const body = JSON.parse(error.stdout);
    throw Object.assign(new Error(body.error.code), {code:body.error.code, executed:body.error.executed});
  }
}

async function createContainer(label = 'Ecom task fixture') {
  const name = label + ' ' + ((verifyAgentWindow || verifyGrid) ? randomUUID().slice(0, 6) : randomUUID());
  const {createdContainerId} = await callMailbox(connection, {
    method:'shops.create', name, platform:'custom', customPlatformName:'Ecom fixture',
    entryUrl:'https://example.com/',
  });
  temporaryContainers.push(createdContainerId);
  return createdContainerId;
}

async function open(container, url) {
  const taskId = randomUUID();
  tasks.add(taskId);
  const opened = await run('task', 'open', '--task-id', taskId, '--container', container, '--url', url);
  assert.equal(opened.containerId, container);
  return opened;
}

async function eventually(action, codes) {
  let lastError;
  for (let attempt = 0; attempt < 40; attempt++) {
    try { return await action(); }
    catch (error) {
      if (!codes.includes(error.code)) throw error;
      lastError = error;
      await delay(100);
    }
  }
  throw new Error('Timed out waiting for fixture state', {cause:lastError});
}

const call = (task, method, params = {}) => run('cdp', 'call', '--cdp-target',
  task.targetId, '--cdp-method', method, '--params-json', JSON.stringify(params));
const browserCall = (method, params) =>
  run('cdp', 'call', '--cdp-method', method, '--params-json', JSON.stringify(params));
async function evaluatePanel(expression) {
  const {result} = await call(panel, 'Runtime.evaluate', {expression, returnByValue:true});
  assert.ok(!result.exceptionDetails, 'Panel evaluation failed');
  return result.result.value;
}

async function clickPanel(selector) {
  await call(panel, 'Page.bringToFront');
  const position = await eventually(async () => {
    const point = await evaluatePanel(`(() => {
      const button = document.querySelector(${JSON.stringify(selector)});
      if (!button || button.disabled || !button.getClientRects().length) return null;
      button.scrollIntoView({block:'nearest', inline:'nearest'});
      const rect = button.getBoundingClientRect();
      return {x:rect.left + rect.width / 2, y:rect.top + rect.height / 2};
    })()`);
    if (!point) throw Object.assign(new Error('Waiting for panel control'), {code:'PANEL_LOADING'});
    return point;
  }, ['PANEL_LOADING', 'CDP_COMMAND_FAILED']);
  for (const type of ['mousePressed', 'mouseReleased'])
    await call(panel, 'Input.dispatchMouseEvent', {type, ...position, button:'left', clickCount:1});
}

function panelRow(task, state, tabOpen = true, queryProgress) {
  const field = queryProgress?.wait ? 'waitStatus' : 'queryStatus';
  return eventually(async () => {
    const row = await evaluatePanel(`(() => {
      const row = document.querySelector('tr[data-task-id="${task.taskId}"]');
      return row ? {state:row.dataset.state, cells:[...row.cells].map(cell => cell.textContent),
        step:row.querySelector('.task-query-step')?.textContent,
        queryStatus:row.querySelector('[data-query-status]')?.dataset.queryStatus,
        waitStatus:row.querySelector('[data-wait-status]')?.dataset.waitStatus,
        instruction:row.querySelector('.task-next-action')?.textContent,
        failureReason:row.querySelector('.task-failure-reason')?.textContent,
        controls:[...row.querySelectorAll('button')].map(button => button.dataset.action)} : null;
    })()`);
    if (row?.state !== state || row.controls.includes('show') !== tabOpen)
      throw Object.assign(new Error('Waiting for panel state: '+state), {code:'PANEL_LOADING'});
    if (queryProgress && (row.step !== queryProgress.step || row[field] !== queryProgress.status)) {
      const agent = await run('task', 'status', '--task-id', task.taskId);
      throw Object.assign(new Error(
        `Waiting for ${queryProgress.step} / ${queryProgress.status}; panel ${row.step} / ${row[field]}, CLI ${agent.step} / ${agent[field]}`,
      ), {code:'PANEL_LOADING'});
    }
    assert.equal(row.cells[0], task.shopName);
    assert.ok(row.cells[1].includes(verifyAgentWindow ? '关键词分析' : 'Ecom task fixture'));
    assert.ok(row.cells[1].includes('#'+task.tabId));
    const agent = await run('task', 'status', '--task-id', task.taskId);
    assert.equal(agent.taskId, task.taskId);
    assert.equal(agent.containerId, task.containerId);
    assert.equal(agent.tabId, task.tabId);
    assert.equal(agent.panelState, row.state);
    assert.equal(agent.tabOpen, tabOpen);
    if (queryProgress) {
      assert.equal(agent.step, row.step);
      assert.equal(agent[field], row[field]);
    }
    const owner = {running:'agent', waiting:'human', human:'human', failed:'failed', completed:'completed'};
    assert.equal(agent.state, owner[row.state]);
    return row;
  }, ['PANEL_LOADING', 'CDP_COMMAND_FAILED']);
}

const snapshot = task => eventually(
  () => run('task', 'snapshot', '--task-id', task.taskId), ['TASK_PAGE_NOT_READY']);
const find = (snap, name) => {
  const item = snap.result.entries.find(entry => entry.name === name);
  assert.ok(item, 'Missing snapshot element: ' + name);
  return String(item.ref);
};
const action = (task, name, snap, ref, ...extra) => run('task', name,
  '--task-id', task.taskId, '--snapshot-id', snap.snapshotId, '--ref', ref, ...extra);

async function verifyActionableClick(task) {
  const evaluate = async expression => (await call(task, 'Runtime.evaluate',
    {expression, returnByValue:true})).result.result.value;
  const matchState = async code => {
    await eventually(async () => {
      const selector = `tr[data-task-id="${task.taskId}"] [data-click-status]`;
      const panelCode = await evaluatePanel(
        `document.querySelector(${JSON.stringify(selector)})?.dataset.clickStatus`);
      if (panelCode !== code)
        throw Object.assign(new Error('Waiting for click status: ' + code), {code:'PANEL_LOADING'});
    }, ['PANEL_LOADING', 'CDP_COMMAND_FAILED']);
    const agent = await run('task', 'status', '--task-id', task.taskId);
    assert.equal(agent.clickStatus, code);
    assert.equal(agent.panelState, 'running');
    await panelRow(task, 'running');
  };
  await evaluate(`window.fixtureClicks = 0;
    document.addEventListener('click', e => { if (e.target.id === 'apply') window.fixtureClicks++; });`);
  const button = 'Apply note';
  const click = snap => action(task, 'click', snap, find(snap, button));
  const refused = async (mutation, code) => {
    const snap = await snapshot(task);
    await evaluate(mutation);
    await assert.rejects(click(snap), {code, executed:false});
    assert.equal(await evaluate('window.fixtureClicks'), 0);
    await matchState(code);
  };
  await refused("document.querySelector('#apply').disabled = true", 'TASK_CLICK_DISABLED');
  const disabled = await snapshot(task);
  await assert.rejects(click(disabled), {code:'TASK_CLICK_DISABLED', executed:false});
  await evaluate("document.querySelector('#apply').disabled = false");
  await refused("document.querySelector('#apply').hidden = true", 'TASK_CLICK_NOT_VISIBLE');
  await evaluate("document.querySelector('#apply').hidden = false");
  await refused(`const shade = document.createElement('div');
    shade.id = 'wait-overlay';
    shade.style.cssText = 'position:fixed;inset:0;z-index:100;background:#0005';
    document.body.append(shade);`, 'TASK_CLICK_OBSCURED');
  await evaluate("document.querySelector('#wait-overlay').remove()");
  await refused(`const button = document.querySelector('#apply');
    button.replaceWith(button.cloneNode(true));`, 'TASK_ELEMENT_STALE');
  const fresh = await snapshot(task);
  const receipt = await click(fresh);
  assert.equal(receipt.result.outcome, 'dispatched');
  assert.equal(await evaluate('window.fixtureClicks'), 1);
  await matchState('dispatched');
  console.log('Click checks: disabled, hidden, overlay, and identical redraw dispatched zero clicks; the fresh ref dispatched exactly one.');
}

const markFailed = (task, reason) => run('task', 'fail', '--task-id', task.taskId,
  '--params-json', JSON.stringify({reason}));
const waitElement = (task, step, selector, state = 'visible', extra = {}) =>
  run('task', 'wait', '--task-id', task.taskId, '--params-json',
    JSON.stringify({step, selector, state, ...extra}));

async function verifyElementWait(task) {
  const evaluate = expression => call(task, 'Runtime.evaluate', {expression});
  const assertWait = async (step, selector, state, expected, effect, timeoutMs) => {
    const progress = status => ({step, status, wait:true});
    const [receipt] = await Promise.all([
      waitElement(task, step, selector, state, {timeoutMs}),
      (async () => {
        if (!effect) return;
        await panelRow(task, 'running', true, progress('waiting'));
        await effect();
      })(),
    ]);
    assert.equal(receipt.result.outcome, expected);
    assert.equal(receipt.waitStatus, expected);
    await panelRow(task, 'running', true, progress(expected));
  };
  await assertWait('等待筛选控件可见', '#query-empty', 'visible', 'matched',
    () => evaluate("document.querySelector('#query-empty').hidden = false"));
  await assertWait('查找已存在的筛选控件', '#query-empty', 'attached', 'matched');
  await assertWait('等待筛选控件移除', '#query-empty', 'detached', 'matched',
    () => evaluate("document.querySelector('#query-empty').remove()"));
  await assertWait('等待未出现的控件', '#never', 'visible', 'timeout', undefined, 900);
  await assertWait('等待时切换页面路径', '#never', 'visible', 'page-changed',
    () => evaluate("history.pushState({}, '', '#changed')"));
  const step = '用户接管前中止等待';
  const row = `tr[data-task-id="${task.taskId}"]`;
  const [interrupted] = await Promise.all([
    waitElement(task, step, '#never'),
    (async () => {
      await panelRow(task, 'running', true, {step, status:'waiting', wait:true});
      await clickPanel(row + ' [data-action="handoff"]');
    })(),
  ]);
  assert.equal(interrupted.result.outcome, 'interrupted');
  await panelRow(task, 'human', true, {step, status:'interrupted', wait:true});
  await clickPanel('#preview-control');
  await panelRow(task, 'running', true, {step, status:'resumed', wait:true});
  await clickPanel('#preview-close');
  const invalidStep = '无效的页面选择器';
  await assert.rejects(waitElement(task, invalidStep, '['), {code:'TASK_WAIT_SELECTOR_INVALID'});
  await panelRow(task, 'running', true, {step:invalidStep, status:'wait-error', wait:true});
  await assertWait('确认商品结果仍然可见', '#query-results', 'visible', 'matched');
  console.log('Element wait: visible, attached, detached, timeout, page change, handoff interruption and invalid selector match CLI and panel.');
}

async function verifyProductQueries(task, origin) {
  await call(task, 'Page.navigate', {url:origin + '/products'});
  await call(panel, 'Page.bringToFront');
  if (verifyClickChecks) {
    const before = await snapshot(task);
    await call(task, 'Runtime.evaluate', {expression:`const cover = document.createElement('div');
      cover.id = 'query-cover';
      cover.style.cssText = 'position:fixed;inset:0;z-index:100;background:#0005';
      document.body.append(cover);`});
    await assert.rejects(action(task, 'query', before, find(before, 'Apply product filter'),
      '--params-json', JSON.stringify({step:'验证遮罩阻止查询点击', results:'#query-results',
        empty:'#query-empty', login:'#query-login'})),
    {code:'TASK_CLICK_OBSCURED', executed:false});
    const agent = await run('task', 'status', '--task-id', task.taskId);
    assert.equal(agent.clickStatus, 'TASK_CLICK_OBSCURED');
    await panelRow(task, 'running', true, {step:'验证遮罩阻止查询点击', status:'query-error'});
    const {result} = await call(task, 'Runtime.evaluate', {expression:`document.querySelector('#query-cover').remove();
      typeof window.finishFixtureQuery;`, returnByValue:true});
    assert.equal(result.result.value, 'undefined');
  }
  async function filter(term, step, outcome, text) {
    const before = await snapshot(task);
    await action(task, 'fill', before, find(before, 'Product filter'),
      '--params-json', JSON.stringify({value:term}));
    const next = await snapshot(task);
    const [receipt] = await Promise.all([
      action(task, 'query', next, find(next, 'Apply product filter'), '--params-json',
        JSON.stringify({
          step, results:'#query-results', empty:'#query-empty', login:'#query-login',
          loading:'#query-loading', timeoutMs:term === 'slow' ? 3600 : 8500,
        })),
      (async () => {
        await panelRow(task, 'running', true, {step, status:'waiting'});
        if (term !== 'slow') {
          await eventually(async () => {
            const {result} = await call(task, 'Runtime.evaluate', {
              expression:"typeof window.finishFixtureQuery === 'function' && (window.finishFixtureQuery(), true)",
              returnByValue:true,
            });
            if (!result.result.value)
              throw Object.assign(new Error('Waiting for fixture query dispatch'), {code:'FIXTURE_LOADING'});
          }, ['FIXTURE_LOADING']);
        }
      })(),
    ]);
    assert.equal(receipt.result.outcome, outcome);
    assert.equal(receipt.queryStatus, outcome);
    assert.equal(receipt.containerId, task.containerId);
    if (text) assert.ok(receipt.result.text.includes(text));
    await panelRow(task, outcome === 'login-required' ? 'waiting' : 'running',
      true, {step, status:outcome});
  }
  await filter('in-stock', '筛选在售商品', 'results', 'In-stock-100');
  await filter('slow', '等待慢查询', 'timeout');
  await filter('nothing', '筛选无匹配商品', 'empty', 'No matching products');
  const loginStep = '筛选需要登录的商品';
  await filter('signed-out', loginStep, 'login-required');
  await assert.rejects(snapshot(task), {code:'TASK_HUMAN_CONTROL'});
  await clickPanel(`tr[data-task-id="${task.taskId}"] [data-action="handoff"]`);
  await panelRow(task, 'human', true, {step:loginStep, status:'login-required'});
  await call(task, 'Runtime.evaluate', {expression:"document.querySelector('#login-confirm').click()"});
  await clickPanel('#preview-control');
  await panelRow(task, 'running', true, {step:loginStep, status:'resumed'});
  await filter('signed-out', '登录后重新筛选', 'results', 'After-login-200');
  await run('task', 'finish', '--task-id', task.taskId);
  await panelRow(task, 'completed', true, {step:'登录后重新筛选', status:'results'});
  console.log('Product filter: results, explicit empty, timeout with cached rows, and login takeover all match the task panel.');
}

async function verifyTaskToolbar(origin) {
  const checkButton = async (count, action='check') => (await execute('/usr/bin/swift',
    [fileURLToPath(new URL('./task-toolbar-mac.swift',import.meta.url)),
      String(connection.endpoint.pid), String(count), action])).stdout.trim() === 'matched';
  const front = async () => (await execute('/usr/bin/lsappinfo', ['front'])).stdout.trim();
  const selected = async () => {
    const snapshot = await callMailbox(connection, {method:'memory.snapshot'}, 15000);
    return snapshot.tabs.filter(tab => tab.selected).map(tab => tab.tabId).sort();
  };
  const targets = async () => (await browserCall('Target.getTargets', {})).result.targetInfos
    .filter(target => /^(chrome|ecom):\/\/shops\/tasks\.html$/.test(target.url));
  const toolbar = count => eventually(async () => {
    if (await checkButton(count)) return true;
    throw Object.assign(new Error('Waiting for toolbar count: ' + count), {code:'TOOLBAR_LOADING'});
  }, ['TOOLBAR_LOADING']);

  const first = await open(await createContainer('Toolbar fixture shop A'), origin + '/products');
  const second = await open(await createContainer('Toolbar fixture shop B'), origin + '/products');
  const initialTasks = (await run('task', 'list')).tasks;
  const baseline = initialTasks.filter(task => task.panelState === 'waiting').length;
  let active = initialTasks.filter(task => task.tabOpen &&
    ['running', 'waiting', 'human'].includes(task.panelState)).length;
  assert.ok(active >= 2);
  const panelIds = async () => (await targets()).map(target => target.targetId).sort();
  const originalPanels = await panelIds();
  const serial = text => text.match(/ASN:0x[\da-f]+-0x[\da-f]+/i)?.[0];
  const devSerial = serial((await execute('/usr/bin/lsappinfo', ['find', 'pid='+connection.endpoint.pid])).stdout);
  assert.ok(devSerial);
  const originalFront = await front();
  assert.ok(serial(originalFront));
  assert.notEqual(serial(originalFront), devSerial, 'Keep Dev in the background for toolbar acceptance');
  const originalSelection = await selected();
  assert.ok(originalSelection.includes(first.tabId) && originalSelection.includes(second.tabId));
  await toolbar(active);

  async function submitFilter(task, step) {
    const next = await snapshot(task);
    const [receipt] = await Promise.all([
      action(task, 'query', next, find(next, 'Apply product filter'), '--params-json', JSON.stringify({
        step, results:'#query-results', empty:'#query-empty', login:'#query-login',
        loading:'#query-loading', timeoutMs:10000,
      })),
      eventually(async () => {
        const {result} = await call(task, 'Runtime.evaluate', {
          expression:"typeof window.finishFixtureQuery === 'function' && (window.finishFixtureQuery(), true)",
          returnByValue:true,
        });
        if (!result.result.value)
          throw Object.assign(new Error('Waiting for fixture query dispatch'), {code:'FIXTURE_LOADING'});
      }, ['FIXTURE_LOADING']),
    ]);
    return receipt;
  }

  const scenarios = [[first, '筛选店铺 A 的在售商品'], [second, '筛选店铺 B 的库存商品']];
  const popups = new Map();
  const popupSelector = task => verifyMultitab ? `[data-tab-id="${popups.get(task).tabId}"]` : '';
  let pending = baseline;
  for (const [task, step] of scenarios) {
    if (verifyMultitab) {
      const shop = task === first ? 'A' : 'B';
      const before = await snapshot(task);
      const openPopup = shop === 'A'
        ? "window.open('/products?popup=A', '_blank', 'popup,width=600,height=450');"
        : `const link = document.createElement('a');
           link.href = '/products?popup=B';
           link.target = '_blank';
           document.body.append(link);
           link.click();`;
      await call(task, 'Runtime.evaluate', {userGesture:true, expression:
        `document.cookie = ${JSON.stringify(cookieName + '=' + shop + '; Path=/')};
         ${openPopup}
         true;`});
      const popup = await eventually(async () => {
        const inventory = await run('task', 'status', '--task-id', task.taskId);
        const member = inventory.tabs.find(tab => !tab.selected);
        if (!member) throw Object.assign(new Error('Waiting for task popup'), {code:'FIXTURE_LOADING'});
        assert.equal(inventory.tabs.length, 2);
        assert.equal(inventory.tabId, task.tabId);
        return member;
      }, ['FIXTURE_LOADING']);
      popups.set(task, popup);
      assert.equal(await front(), originalFront);
      assert.deepEqual(await selected(), originalSelection);
      const selectedReceipt = await run('task', 'select', '--task-id', task.taskId, '--tab', String(popup.tabId));
      assert.equal(selectedReceipt.tabId, popup.tabId);
      assert.equal(selectedReceipt.containerId, task.containerId);
      assert.deepEqual(await selected(), originalSelection);
      await assert.rejects(action(task, 'click', before, find(before, 'Apply product filter')),
        {code:'TASK_SNAPSHOT_STALE'});
      const popupSnapshot = await eventually(async () => {
        const reading = await snapshot(task);
        if (!reading.result.entries.some(entry => entry.name === 'Popup shop cookie: ' + shop))
          throw Object.assign(new Error('Waiting for the popup cookie marker'), {code:'FIXTURE_LOADING'});
        return reading;
      }, ['FIXTURE_LOADING']);
      assert.equal(popupSnapshot.tabId, popup.tabId);
      const {tabs} = await callMailbox(connection, {method:'memory.snapshot'});
      const parent = tabs.find(tab => tab.tabId === task.tabId);
      const child = tabs.find(tab => tab.tabId === popup.tabId);
      assert.equal(child.containerId, parent.containerId);
      assert.equal(child.windowId, parent.windowId);
      await run('task', 'select', '--task-id', task.taskId, '--tab', String(task.tabId));
      const result = await run('task', 'handoff', '--task-id', task.taskId, '--defer');
      assert.equal(result.panelState, 'waiting');
      pending++;
      await toolbar(active);
      assert.equal(await front(), originalFront);
      assert.deepEqual(await selected(), originalSelection);
      continue;
    }
    const before = await snapshot(task);
    await action(task, 'fill', before, find(before, 'Product filter'),
      '--params-json', '{"value":"signed-out"}');
    let receipt;
    if (verifyWait && task === second) {
      [receipt] = await Promise.all([
        waitElement(task, step, '#never', 'visible', {login:'#query-login'}),
        (async () => {
          await eventually(async () => {
            const status = await run('task', 'status', '--task-id', task.taskId);
            if (status.waitStatus !== 'waiting')
              throw Object.assign(new Error('Waiting for task wait'), {code:'FIXTURE_LOADING'});
          }, ['FIXTURE_LOADING']);
          await call(task, 'Runtime.evaluate', {
            expression:"document.querySelector('#query-login').hidden = false",
          });
        })(),
      ]);
    } else {
      receipt = await submitFilter(task, step);
    }
    assert.equal(receipt.result.outcome, 'login-required');
    assert.equal(receipt.panelState, 'waiting');
    pending++;
    await toolbar(active);
    assert.equal(await front(), originalFront);
    assert.deepEqual(await selected(), originalSelection);
    assert.deepEqual(await panelIds(), originalPanels);
  }
  if (verifyMultitab) {
    assert.notEqual(popups.get(first).tabId, popups.get(second).tabId);
    await assert.rejects(run('task', 'select', '--task-id', first.taskId,
      '--tab', String(popups.get(second).tabId)), {code:'TASK_TAB_UNAVAILABLE'});
  }
  console.log(`Toolbar active: ${active}, panel pending: ${baseline} → ${baseline + 1} → ${pending}; macOS front app and selected tabs stayed unchanged.`);

  assert.ok(await checkButton(active,'press'));
  panel = await eventually(async () => {
    for (const target of await targets()) {
      const {result} = await call(target, 'Runtime.evaluate', {
        expression:'!document.hidden', returnByValue:true,
      });
      if (result.result.value) return target;
    }
    throw Object.assign(new Error('Waiting for toolbar to show the panel'), {code:'PANEL_LOADING'});
  }, ['PANEL_LOADING']);
  ownsPanel = !originalPanels.includes(panel.targetId);
  async function assertCount(expected) {
    await toolbar(active);
    const {tasks} = await run('task', 'list');
    assert.equal(tasks.filter(task => task.panelState === 'waiting').length, expected);
    await eventually(async () => {
      const summary = await evaluatePanel("document.querySelector('#pending-summary')?.textContent");
      if (!summary?.startsWith(expected + ' '))
        throw Object.assign(new Error('Waiting for panel pending count: ' + expected), {code:'PANEL_LOADING'});
    }, ['PANEL_LOADING', 'CDP_COMMAND_FAILED']);
  }
  for (const [task, step] of scenarios) {
    if (verifyMultitab) {
      await panelRow(task, 'waiting');
    } else {
      const row = await panelRow(task, 'waiting', true,
        {step, status:'login-required', wait:verifyWait && task === second});
      assert.match(row.instruction, /请接管并登录|Take over to sign in/);
    }
  }
  await assertCount(pending);
  for (const [task, step] of scenarios) {
    const row = `tr[data-task-id="${task.taskId}"]`;
    const progress = status => verifyMultitab ? undefined : ({step, status, wait:verifyWait && task === second});
    const target = verifyMultitab ? {...task, ...popups.get(task)} : task;
    await clickPanel(row + ' [data-action="show"]' + popupSelector(task));
    if (!verifyMultitab) await clickPanel('#preview-close');
    assert.ok((await selected()).includes(target.tabId));
    await panelRow(task, 'waiting', true, progress('login-required'));
    await assertCount(pending);
    await clickPanel(row + ' [data-action="handoff"]' + popupSelector(task));
    assert.ok((await selected()).includes(target.tabId));
    assert.equal((await run('task', 'status', '--task-id', task.taskId)).tabId, target.tabId);
    await panelRow(target, 'human', true, progress('login-required'));
    await assertCount(--pending);
    if (verifyFailure) await assert.rejects(markFailed(task, 'Human is still in control'),
      {code:'TASK_HUMAN_CONTROL'});
    await assert.rejects(snapshot(task), {code:'TASK_HUMAN_CONTROL'});
    if (!verifyMultitab) await call(task, 'Runtime.evaluate',
      {expression:"document.querySelector('#login-confirm').click()"});
    await clickPanel('#preview-control');
    await panelRow(target, 'running', true, progress('resumed'));
    await clickPanel('#preview-close');
    await assertCount(pending);
    if (verifyFailure && task === first) {
      const blockedStep = '等待商品筛选控件';
      const waited = await waitElement(task, blockedStep, '#missing-filter', 'visible', {timeoutMs:900});
      assert.equal(waited.result.outcome, 'timeout');
      await panelRow(task, 'running', true, {step:blockedStep, status:'timeout', wait:true});
      const reason = '筛选控件等待超时，未找到可用控件';
      const failure = await markFailed(task, reason);
      assert.equal(failure.failureReason, reason);
      assert.equal(failure.panelState, 'failed');
      assert.equal(failure.tabId, task.tabId);
      assert.equal(failure.tabOpen, true);
      assert.equal((await markFailed(task, reason)).updatedAt, failure.updatedAt);
      await assert.rejects(markFailed(task, 'Different reason'), {code:'TASK_FAILED'});
      await assert.rejects(run('task', 'finish', '--task-id', task.taskId), {code:'TASK_FAILED'});
      await assert.rejects(snapshot(task), {code:'TASK_FAILED'});
      const failedRow = await panelRow(task, 'failed', true, {step:blockedStep, status:'timeout', wait:true});
      assert.equal(failedRow.failureReason, reason);
      assert.deepEqual(failedRow.controls, ['show']);
      assert.ok((await run('task', 'list')).tasks.some(item => item.taskId === task.taskId &&
        item.panelState === 'failed' && item.failureReason === reason));
      const legacy = await callMailbox(connection, {method:'task.list'});
      assert.ok(!legacy.tasks.some(item => item.taskId === task.taskId));
      active--;
      await assertCount(pending);
      await clickPanel(row + ' [data-action="show"]');
      await clickPanel('#preview-close');
      assert.ok((await selected()).includes(task.tabId));
      console.log('Failed task: retained step and reason, preserved inspection and other shop’s pending count, and blocked further actions.');
      continue;
    }
    if (verifyMultitab) {
      const current = await snapshot(target);
      assert.equal(current.tabId, target.tabId);
      await action(target, 'fill', current, find(current, 'Product filter'),
        '--params-json', '{"value":"in-stock"}');
    }
    const completedQuery = await submitFilter(target, step);
    assert.equal(completedQuery.tabId, target.tabId);
    assert.equal(completedQuery.result.outcome, 'results');
    assert.match(completedQuery.result.text, verifyMultitab ? /In-stock-100/ : /After-login-200/);
    if (verifyWait && task === first) await verifyElementWait(task);
    await run('task', 'finish', '--task-id', task.taskId);
    const completed = verifyWait && task === first
      ? {step:'确认商品结果仍然可见', status:'matched', wait:true} : {step, status:'results'};
    active--;
    await panelRow(target, 'completed', true, completed);
    await assertCount(pending);
    console.log(`Shop ${task === first ? 'A' : 'B'}: located and took over the ${verifyMultitab ? 'popup' : 'task'} tab, then returned control; pending ${pending}.`);
  }
  assert.equal((await targets()).length, originalPanels.length + Number(ownsPanel));
}

if (skillRoot) {
  const skill = await readFile(path.join(skillRoot, 'SKILL.md'), 'utf8');
  assert.ok(skill.includes('references/topics/shop-tasks.md'));
  await readFile(path.join(skillRoot, 'references/topics/shop-tasks.md'), 'utf8');
  const version = await run('version');
  assert.equal(version.package, '@lumyne/ecom-cli');
  const capabilities = await run('capabilities');
  for (const command of ['open', 'status', 'snapshot', 'click', 'fill', 'handoff', 'resume', 'close']) {
    assert.equal(capabilities.commandContracts['task ' + command].requires.shopTaskProtocol, 1);
  }
  if (verifyPanel) {
    for (const command of ['list', 'finish']) {
      assert.equal(capabilities.commandContracts['task ' + command].requires.shopTaskPanelProtocol, 1);
    }
    assert.equal(capabilities.commandContracts['task handoff'].options['--defer'].type, 'boolean');
  }
  console.log('Using the shared CLI with the installed Skill for all task commands.');
}

await new Promise((resolve, reject) => fixture.once('error', reject).listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + fixture.address().port;
let failure;
async function verifyTasks() {
  if (verifyPanel) assert.ok(Array.isArray((await run('task', 'list')).tasks));
  const firstContainer = await createContainer();
  const secondContainer = await createContainer();
  const first = await open(firstContainer, origin + '/seed');
  const repeat = await run('task', 'open', '--task-id', first.taskId,
    '--container', firstContainer, '--url', origin + '/seed');
  assert.equal(repeat.targetId, first.targetId);
  await assert.rejects(run('task', 'open', '--task-id', first.taskId,
    '--container', secondContainer, '--url', origin + '/seed'), {code:'TASK_ID_CONFLICT'});

  await snapshot(first);
  await call(first, 'Page.navigate', {url:origin + '/read'});
  let snap = await eventually(async () => {
    const current = await snapshot(first);
    if (!current.result.entries.some(entry => entry.name === 'Cookie: present'))
      throw Object.assign(new Error('Waiting for fixture navigation'), {code:'FIXTURE_LOADING'});
    return current;
  }, ['FIXTURE_LOADING']);
  const second = await open(secondContainer, origin + '/read');
  const secondSnapshot = await snapshot(second);
  find(secondSnapshot, 'Cookie: absent');
  assert.notEqual(first.targetId, second.targetId);
  if (verifyPanel) {
    const opened = await browserCall('Target.createTarget', {url:'chrome://shops/', background:true});
    panel = opened.result;
    await clickPanel('#tasks-nav');
    await eventually(async () => {
      if (!await evaluatePanel("location.pathname === '/tasks.html'"))
        throw Object.assign(new Error('Waiting for the task panel route'), {code:'PANEL_LOADING'});
    }, ['PANEL_LOADING', 'CDP_COMMAND_FAILED']);
    await panelRow(first, 'running');
    await panelRow(second, 'running');
    const inventory = await run('task', 'list');
    assert.ok(inventory.tasks.some(task => task.taskId === first.taskId && task.tabId === first.tabId));
  }
  if (verifyClickChecks) await verifyActionableClick(second);
  const beforeHandoff = await callMailbox(connection, {method:'memory.snapshot'}, 15000);
  const fixtureTabs = beforeHandoff.tabs.filter(tab => temporaryContainers.includes(tab.containerId));
  assert.equal(fixtureTabs.length, 2);
  assert.equal(new Set(fixtureTabs.map(tab => tab.windowId)).size, 2);
  assert.equal(fixtureTabs.filter(tab => tab.selected).length, 2);
  assert.ok(!snap.result.entries.some(entry =>
    ['Secret field', 'Fixture secret', 'One-time code'].includes(entry.name)));
  await assert.rejects(action(first, 'click', secondSnapshot, find(secondSnapshot, 'Apply note')),
    {code:'TASK_SNAPSHOT_STALE'});

  const field = find(snap, 'Task note');
  const filled = await action(first, 'fill', snap, field, '--params-json', '{"value":"Agent value"}');
  assert.equal(filled.result.outcome, 'filled');
  await assert.rejects(action(first, 'fill', snap, field, '--params-json', '{"value":"Stale"}'),
    {code:'TASK_SNAPSHOT_STALE'});
  snap = await snapshot(first);
  await call(first, 'Runtime.evaluate', {expression:"document.querySelector('#note').autocomplete = 'one-time-code'"});
  await assert.rejects(action(first, 'fill', snap, find(snap, 'Task note'),
    '--params-json', '{"value":"Must not fill after mutation"}'), {code:'TASK_ELEMENT_STALE'});
  await call(first, 'Runtime.evaluate', {expression:"document.querySelector('#note').removeAttribute('autocomplete')"});
  snap = await snapshot(first);
  const clicked = await action(first, 'click', snap, find(snap, 'Apply note'));
  assert.equal(clicked.result.outcome, 'dispatched');
  snap = await snapshot(first);
  find(snap, 'Applied: Agent value');

  if (verifyPanel) {
    const waiting = await run('task', 'handoff', '--task-id', first.taskId, '--defer');
    assert.equal(waiting.panelState, 'waiting');
    assert.equal(waiting.tabActivated, false);
    await assert.rejects(snapshot(first), {code:'TASK_HUMAN_CONTROL'});
    await panelRow(first, 'waiting');
    await clickPanel(`tr[data-task-id="${first.taskId}"] [data-action="handoff"]`);
    const human = await panelRow(first, 'human');
    assert.ok(human.controls.includes('resume'));
    assert.equal((await run('task', 'status', '--task-id', first.taskId)).panelState, 'human');
  } else {
    const human = await run('task', 'handoff', '--task-id', first.taskId);
    assert.equal(human.state, 'human');
    assert.equal(human.tabActivated, true);
  }
  const afterHandoff = await callMailbox(connection, {method:'memory.snapshot'}, 15000);
  assert.ok(afterHandoff.tabs.some(tab => tab.containerId === firstContainer && tab.selected));
  await assert.rejects(snapshot(first), {code:'TASK_HUMAN_CONTROL'});
  await assert.rejects(action(first, 'click', snap, find(snap, 'Apply note')),
    {code:'TASK_HUMAN_CONTROL'});
  await assert.rejects(action(first, 'fill', snap, find(snap, 'Task note'),
    '--params-json', '{"value":"Agent must not type"}'), {code:'TASK_HUMAN_CONTROL'});
  await assert.rejects(run('task', 'close', '--task-id', first.taskId),
    {code:'TASK_HUMAN_CONTROL'});
  // Use CDP only as the test driver for manual input, on this local fixture.
  await call(first, 'Runtime.evaluate', {expression:"document.querySelector('#note').focus(); document.querySelector('#note').select()"});
  await call(first, 'Input.insertText', {text:'Human value'});
  if (verifyPanel) {
    await clickPanel('#preview-control');
    await panelRow(first, 'running');
    await clickPanel('#preview-close');
  }
  const resumed = await run('task', verifyPanel ? 'status' : 'resume', '--task-id', first.taskId);
  assert.equal(resumed.state, 'agent');
  await assert.rejects(action(first, 'click', snap, find(snap, 'Apply note')),
    {code:'TASK_SNAPSHOT_STALE'});
  snap = await snapshot(first);
  await action(first, 'click', snap, find(snap, 'Apply note'));
  find(await snapshot(first), 'Applied: Human value');
  if (verifyPanel) {
    const completed = await run('task', 'finish', '--task-id', first.taskId);
    assert.equal(completed.panelState, 'completed');
    assert.equal(completed.tabOpen, true);
    assert.equal(completed.retainedByUser, false);
    assert.deepEqual((await panelRow(first, 'completed')).controls, ['show', 'open-page']);
    const row = `tr[data-task-id="${first.taskId}"]`;
    await clickPanel(`.window-card[data-task-id="${first.taskId}"]`);
    assert.equal(await evaluatePanel("document.querySelector('#preview').open && !document.querySelector('#preview-control').hidden"), true);
    await clickPanel('#preview-control');
    await eventually(async () => {
      if (await evaluatePanel("document.querySelector('#preview').open"))
        throw Object.assign(new Error('Waiting for original window'), {code:'PANEL_LOADING'});
    }, ['PANEL_LOADING']);
    const pageState = async () => (await call(first, 'Runtime.evaluate', {
      expression:"[document.visibilityState, document.querySelector('#note').value]", returnByValue:true,
    })).result.result.value;
    const windowInfo = async () => (await browserCall('Browser.getWindowForTarget',
      {targetId:first.targetId})).result;
    const {windowId} = await windowInfo();
    const checkVisibility = (visible) => eventually(async () => {
      const current = await windowInfo();
      const [visibility, value] = await pageState();
      assert.equal(current.windowId, windowId);
      assert.equal(value, 'Human value');
      // Chromium reports maximized in preference to minimized when both
      // are true on macOS. Check the actual document on each transition.
      if ((visible && current.bounds.windowState === 'minimized') ||
          visibility !== (visible ? 'visible' : 'hidden')) {
        throw Object.assign(new Error(`Window ${current.bounds.windowState}, page ${visibility}`),
          {code:'WINDOW_TRANSITION'});
      }
    }, ['WINDOW_TRANSITION']);
    const minimize = async () => {
      await browserCall('Browser.setWindowBounds', {windowId, bounds:{windowState:'minimized'}});
      await checkVisibility(false);
    };
    await checkVisibility(true);
    if (await evaluatePanel("document.querySelector('#records').getAttribute('aria-pressed') !== 'true'"))
      await clickPanel('#records');
    await minimize();
    await clickPanel(row + ' [data-action="open-page"]');
    await checkVisibility(true);
    const reviewed = await run('task', 'status', '--task-id', first.taskId);
    assert.equal(reviewed.targetId, first.targetId);
    assert.equal(reviewed.panelState, 'completed');
    assert.equal(reviewed.retainedByUser, true);
    await assert.rejects(run('task', 'close', '--task-id', first.taskId), {code:'TASK_HUMAN_CONTROL'});
    await assert.rejects(run('task', 'resume', '--task-id', first.taskId), {code:'TASK_COMPLETED'});
    await assert.rejects(snapshot(first), {code:'TASK_COMPLETED'});
    await panelRow(second, 'running');
    if (process.env.ECOM_TEST_TASK_RETENTION === '1') {
      assert(!verifyQuery, 'Run the retention case with --panel alone');
      await minimize();
      const unattended = await run('task', 'finish', '--task-id', second.taskId);
      assert.equal(unattended.retainedByUser, false);
      const start = Date.now();
      console.log('Observing the normal five-minute cleanup deadline.');
      while (true) {
        await delay(5000);
        const kept = await run('task', 'status', '--task-id', first.taskId);
        assert.equal(kept.retainedByUser, true);
        assert.equal(kept.targetId, first.targetId);
        assert.equal(kept.tabOpen, true);
        const idle = await run('task', 'status', '--task-id', second.taskId);
        if (!idle.tabOpen) {
          assert(Date.now() - unattended.updatedAt >= 300000);
          break;
        }
        assert(Date.now() - start < 320000, 'Unclaimed window did not expire');
      }
      await clickPanel(row + ' [data-action="open-page"]');
      await checkVisibility(true);
      console.log('Claimed window preserved, unattended window closed after', Date.now() - start, 'ms');
    }
    console.log('Verified task panel entry, shop and tab identity, waiting, UI takeover and return, and completed state.');
  }
  if (verifyQuery) await verifyProductQueries(second, origin);
  console.log('Verified separate container cookies, snapshot/fill/click, stale references, handoff, blocked agent actions and resume.');
}

async function verifyTaskDownloads() {
  fixtureDownloadDirectory = await mkdtemp(path.join(tmpdir(), 'ecom-shop-download-'));
  // The browser clears this fixture-only destination when its CDP session closes.
  const {webSocketDebuggerUrl} = await run('cdp', 'endpoint');
  fixtureDownloadSession = new WebSocket(webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Dev download directory handshake timed out')), 5000);
    const socket = fixtureDownloadSession;
    socket.addEventListener('open', () => socket.send(JSON.stringify({
      id:1, method:'Browser.setDownloadBehavior',
      params:{behavior:'allow', downloadPath:fixtureDownloadDirectory},
    })), {once:true});
    socket.addEventListener('message', event => {
      clearTimeout(timer);
      const message = JSON.parse(event.data);
      if (message.error) reject(new Error(message.error.message));
      else resolve();
    }, {once:true});
    socket.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('Dev download directory handshake failed'));
    }, {once:true});
  });
  for (const shop of ['A', 'B']) {
    const file = path.join(fixtureDownloadDirectory, downloadName(shop));
    for (const candidate of [file, file + '.crdownload']) {
      await assert.rejects(lstat(candidate), {code:'ENOENT'});
      fixtureDownloadPaths.push(candidate);
    }
  }
  const first = await open(await createContainer('Download fixture shop A'), origin + '/task-download?shop=A');
  const second = await open(await createContainer('Download fixture shop B'), origin + '/task-download?shop=B');
  const opened = await browserCall('Target.createTarget', {
    url:'chrome://shops/tasks.html', background:true,
  });
  panel = opened.result;
  await call(panel, 'Page.bringToFront');
  await eventually(async () => {
    if (!await evaluatePanel(`Boolean(document.querySelector('tr[data-task-id="${first.taskId}"]'))`))
      throw Object.assign(new Error('Waiting for download panel'), {code:'PANEL_LOADING'});
  }, ['PANEL_LOADING', 'CDP_COMMAND_FAILED']);

  const appSerial = output => output.match(/ASN:0x[\da-f]+-0x[\da-f]+/i)?.[0];
  const {stdout: devApp} = await execute('/usr/bin/lsappinfo', ['find', `pid=${connection.endpoint.pid}`]);
  const devSerial = appSerial(devApp);
  assert.ok(devSerial);
  const foreground = new Set();
  async function sampleFocus() {
    foreground.add(appSerial((await execute('/usr/bin/lsappinfo', ['front'])).stdout));
  }
  async function selectedTabs() {
    const {tabs} = await callMailbox(connection, {method:'memory.snapshot'}, 15000);
    return tabs.filter(tab => tab.selected).map(tab => tab.tabId).sort();
  }
  await sampleFocus();
  assert.ok(!foreground.has(devSerial), 'Ecom Dev must be in the background');
  const originalTabs = await selectedTabs();
  assert.ok(originalTabs.includes(first.tabId) && originalTabs.includes(second.tabId));
  let focusMonitorError;
  fixtureFocusMonitor = setInterval(() => {
    sampleFocus().catch(error => { focusMonitorError = error; });
  }, 150);
  async function verifyFocus() {
    await sampleFocus();
    assert.ifError(focusMonitorError);
    assert.ok(!foreground.has(devSerial), 'A background download activated Ecom Dev');
    assert.deepEqual(await selectedTabs(), originalTabs);
  }
  await call(first, 'Page.getFrameTree');
  await snapshot(first);
  await call(first, 'Runtime.evaluate', {
    userGesture:true,
    expression:"const link = document.createElement('a'); link.href = '/task-download-popup?shop=A'; link.target = '_blank'; document.body.append(link); link.click(); true",
  });
  const child = await eventually(async () => {
    const {tabs} = await run('task', 'status', '--task-id', first.taskId);
    const member = tabs.find(tab => !tab.selected);
    if (!member) throw Object.assign(new Error('Waiting for the download source tab'), {code:'FIXTURE_LOADING'});
    return member;
  }, ['FIXTURE_LOADING']);
  await run('task', 'select', '--task-id', first.taskId, '--tab', String(child.tabId));
  for (const task of [first, second]) {
    const page = await snapshot(task);
    const clicked = await action(task, 'click', page, find(page, 'Download shop export'));
    assert.equal(clicked.result.outcome, 'dispatched');
    await verifyFocus();
  }
  await run('task', 'select', '--task-id', first.taskId, '--tab', String(first.tabId));
  const verifyRecord = (task, tabId, shop, expected) => eventually(async () => {
    const receipt = await run('task', 'status', '--task-id', task.taskId);
    const row = await evaluatePanel(`(() => {
      const row = document.querySelector('tr[data-task-id="${task.taskId}"]');
      return row ? {shop:row.cells[0].textContent,
        downloads:[...row.querySelectorAll('[data-download-id]')].map(node => ({
          id:node.dataset.downloadId, status:node.dataset.downloadStatus,
          tabId:Number(node.dataset.tabId), filename:node.querySelector('bdi').textContent,
          received:node.querySelector('progress')?.value,
        }))} : null;
    })()`);
    const [record] = receipt.downloads;
    const shown = row?.downloads[0];
    if (record?.status !== expected || shown?.status !== expected ||
        (record.filename && shown.filename !== record.filename) ||
        (expected === 'in-progress' && (!record.receivedBytes || shown.received !== record.receivedBytes)))
      throw Object.assign(new Error(`Waiting for ${shop} download: CLI ${record?.status} ${record?.interruptReason || ''}, panel ${shown?.status}, target named ${Boolean(record?.filename)}`),
        {code:'PANEL_LOADING'});
    assert.equal(receipt.downloads.length, 1);
    assert.equal(row.downloads.length, 1);
    assert.equal(row.shop, task.shopName);
    assert.equal(record.taskId, task.taskId);
    assert.equal(record.containerId, task.containerId);
    assert.equal(record.tabId, tabId);
    assert.equal(shown.tabId, tabId);
    assert.equal(shown.id, record.downloadId);
    if (record.filename) assert.equal(record.filename, downloadName(shop));
    const listed = (await run('task', 'list')).tasks.find(entry => entry.taskId === task.taskId);
    assert.deepEqual(listed.downloads, receipt.downloads);
    return record;
  }, ['PANEL_LOADING', 'CDP_COMMAND_FAILED']);
  const activeA = await verifyRecord(first, child.tabId, 'A', 'in-progress');
  const activeB = await verifyRecord(second, second.tabId, 'B', 'in-progress');
  assert.equal(activeA.receivedBytes, downloadChunk.length);
  assert.equal(activeB.receivedBytes, downloadChunk.length);
  assert.notEqual(activeA.downloadId, activeB.downloadId);
  await verifyFocus();
  downloads.get('A').end(downloadChunk);
  interruptedDownloads.add('B');
  downloads.get('B').destroy();
  const complete = await verifyRecord(first, child.tabId, 'A', 'completed');
  const failed = await verifyRecord(second, second.tabId, 'B', 'failed');
  assert.equal(complete.filename, downloadName('A'));
  assert.equal(complete.receivedBytes, downloadChunk.length * 2);
  assert.ok(failed.interruptReason);
  assert.deepEqual(await readFile(fixtureDownloadPaths[0]), Buffer.concat([downloadChunk, downloadChunk]));
  await verifyFocus();
  clearInterval(fixtureFocusMonitor);
  for (const [task, method, extra] of [
    [first, 'finish', []],
    [second, 'fail', ['--params-json', '{"reason":"Fixture download was interrupted"}']],
  ]) {
    const result = await run('task', method, '--task-id', task.taskId, ...extra);
    assert.equal(result.downloads.length, 1);
  }
  console.log('Both shops: matching download IDs, source tabs and byte progress in CLI and panel. Shop A completed, shop B failed. Ecom Dev stayed in the background and selected tabs stayed unchanged.');
}

async function verifyTaskFrames() {
  const shopA = await open(await createContainer('Frame fixture shop A'), origin + '/task-frames');
  const shopB = await open(await createContainer('Frame fixture shop B'), origin + '/task-frames');
  for (const task of [shopA, shopB]) await call(task, 'Page.getFrameTree');
  panel = (await browserCall('Target.createTarget', {
    url:'chrome://shops/tasks.html', background:true,
  })).result;
  await call(panel, 'Page.bringToFront');
  const inventory = task => eventually(async () => {
    const state = await run('task', 'frames', '--task-id', task.taskId);
    const same = state.frames.find(frame => frame.name === 'same');
    const cross = state.frames.find(frame => frame.name === 'cross');
    const blocked = state.frames.find(frame => frame.name === 'blocked');
    if (same?.status !== 'ready' || cross?.status !== 'ready' || !blocked)
      throw Object.assign(new Error('Waiting for task frames: ' + JSON.stringify(state.frames)),
        {code:'FIXTURE_LOADING'});
    assert.equal(state.containerId, task.containerId);
    assert.equal(state.tabId, task.tabId);
    assert.equal(same.origin, origin);
    assert.equal(same.sameOrigin, true);
    assert.equal(cross.origin, 'http://localhost:' + fixture.address().port);
    assert.equal(cross.sameOrigin, false);
    assert.equal(same.parentFrameId, null);
    assert.equal(cross.parentFrameId, null);
    return {same, cross, blocked};
  }, ['TASK_PAGE_NOT_READY', 'FIXTURE_LOADING']);
  const a = await inventory(shopA);
  const b = await inventory(shopB);
  assert.equal(new Set([a.same.frameId, a.cross.frameId, b.same.frameId, b.cross.frameId]).size, 4);
  const frameSnapshot = (task, frame) =>
    run('task', 'snapshot', '--task-id', task.taskId, '--frame', String(frame.frameId));
  async function panelStatus(task, frame, expected) {
    const status = await run('task', 'status', '--task-id', task.taskId);
    assert.equal(status.containerId, task.containerId);
    assert.equal(status.tabId, task.tabId);
    assert.equal(status.frameId, frame.frameId);
    assert.equal(status.frameStatus, expected);
    await eventually(async () => {
      const shown = await evaluatePanel(`(() => {
        const row = document.querySelector('tr[data-task-id="${task.taskId}"]');
        const detail = row?.querySelector('[data-frame-status]');
        return detail ? {shop:row.cells[0].textContent, frameId:Number(detail.dataset.frameId),
          status:detail.dataset.frameStatus, text:detail.textContent} : null;
      })()`);
      if (shown?.status !== expected || shown.frameId !== frame.frameId)
        throw Object.assign(new Error('Waiting for panel frame status ' + expected),
          {code:'PANEL_LOADING'});
      assert.equal(shown.shop, task.shopName);
      assert.ok(shown.text && shown.text !== expected);
    }, ['PANEL_LOADING', 'CDP_COMMAND_FAILED']);
  }
  const frameAction = (task, frame, name, page, ref, ...extra) =>
    action(task, name, page, ref, '--frame', String(frame.frameId), ...extra);
  async function fillAndClick(task, frame, value, before) {
    const snap = await frameSnapshot(task, frame);
    assert.equal(snap.frameId, frame.frameId);
    assert.equal(snap.frameOrigin, frame.origin);
    assert.ok(!snap.result.entries.some(entry => entry.name === 'Secret'));
    find(snap, 'Stored: ' + before);
    const filled = await frameAction(task, frame, 'fill', snap, find(snap, 'Frame note'),
      '--params-json', JSON.stringify({value}));
    assert.equal(filled.result.outcome, 'filled');
    const next = await frameSnapshot(task, frame);
    const clicked = await frameAction(task, frame, 'click', next, find(next, 'Apply frame note'));
    assert.equal(clicked.result.outcome, 'dispatched');
    find(await frameSnapshot(task, frame), 'Stored: ' + value);
  }
  const wrong = await frameSnapshot(shopA, a.same);
  await assert.rejects(frameAction(shopA, a.cross, 'click', wrong, find(wrong, 'Apply frame note')),
    {code:'TASK_FRAME_TARGET_MISMATCH', executed:false});
  await panelStatus(shopA, a.cross, 'TASK_FRAME_TARGET_MISMATCH');
  await assert.rejects(frameSnapshot(shopA, b.same), {code:'TASK_FRAME_NOT_FOUND', executed:false});
  await panelStatus(shopA, b.same, 'TASK_FRAME_NOT_FOUND');
  await assert.rejects(frameSnapshot(shopA, a.blocked), {code:'TASK_FRAME_SANDBOXED', executed:false});
  await panelStatus(shopA, a.blocked, 'TASK_FRAME_SANDBOXED');

  for (const [task, frames, shop] of [[shopA, a, 'A'], [shopB, b, 'B']]) {
    await fillAndClick(task, frames.same, shop + '-same', 'empty');
    await fillAndClick(task, frames.cross, shop + '-cross', 'empty');
    find(await snapshot(task), 'Top control untouched');
    const {result} = await call(task, 'Runtime.evaluate', {
      expression:"document.querySelector('#note').value", returnByValue:true,
    });
    assert.equal(result.result.value, '');
  }
  for (const [task, frames, shop] of [[shopA, a, 'A'], [shopB, b, 'B']]) {
    find(await frameSnapshot(task, frames.same), 'Stored: ' + shop + '-same');
    find(await frameSnapshot(task, frames.cross), 'Stored: ' + shop + '-cross');
  }
  const disableButton = value => call(shopA, 'Runtime.evaluate', {expression:
    `document.querySelector('iframe[name="same"]').contentDocument.querySelector('#apply').disabled = ${value}`});
  const beforeDisabled = await frameSnapshot(shopA, a.same);
  await disableButton(true);
  await assert.rejects(frameAction(shopA, a.same, 'click', beforeDisabled,
    find(beforeDisabled, 'Apply frame note')), {code:'TASK_CLICK_DISABLED', executed:false});
  await panelStatus(shopA, a.same, 'TASK_CLICK_DISABLED');
  await disableButton(false);
  async function reloadAndRecover(task, frame, name, value, previous) {
    const stale = await frameSnapshot(task, frame);
    await call(task, 'Runtime.evaluate', {expression:`
      const frame = document.querySelector(${JSON.stringify('iframe[name="' + name + '"]')});
      frame.src = new URL(${JSON.stringify('?name=' + name + '&rev=2')}, frame.src).href;
    `});
    await eventually(async () => {
      const {result} = await call(task, 'Runtime.evaluate', {
        expression:`window.fixtureFrames[${JSON.stringify(name)}] === '2'`, returnByValue:true,
      });
      if (!result.result.value)
        throw Object.assign(new Error('Waiting for frame reload'), {code:'FIXTURE_LOADING'});
    }, ['FIXTURE_LOADING']);
    await assert.rejects(frameAction(task, frame, 'fill', stale, find(stale, 'Frame note'),
      '--params-json', '{"value":"stale write"}'), {code:'TASK_FRAME_CHANGED', executed:false});
    await panelStatus(task, frame, 'TASK_FRAME_CHANGED');
    const refreshed = (await inventory(task))[name];
    const current = await frameSnapshot(task, refreshed);
    find(current, 'Frame ' + name + ' revision 2');
    const restricted = current.result.entries.some(entry => entry.name === 'Storage restricted');
    await fillAndClick(task, refreshed, value, restricted ? 'empty' : previous);
  }
  await reloadAndRecover(shopA, a.cross, 'cross', 'A-reloaded', 'A-cross');
  await reloadAndRecover(shopB, b.same, 'same', 'B-reloaded', 'B-same');
  find(await frameSnapshot(shopB, b.cross), 'Stored: B-cross');
  console.log('Both shops: same-origin and cross-origin frame snapshots, clicks and fills. Wrong frames, sandboxed frames and stale references were refused and matched the task panel. Fresh snapshot restored the reloaded frame.');
}

async function verifyTaskDialogs() {
  const a = await open(await createContainer('Dialog fixture shop A'), origin + '/task-dialogs?shop=A');
  const b = await open(await createContainer('Dialog fixture shop B'), origin + '/task-dialogs?shop=B');
  for (const task of [a, b]) await call(task, 'Page.getFrameTree');
  panel = (await browserCall('Target.createTarget', {
    url:'chrome://shops/tasks.html', background:true,
  })).result;
  await call(panel, 'Page.bringToFront');
  await snapshot(a);
  await call(a, 'Runtime.evaluate', {userGesture:true, expression:
    "const link = document.createElement('a'); link.href = '/task-dialogs?shop=A&tab=child'; link.target = '_blank'; document.body.append(link); link.click(); true"});
  const child = await eventually(async () => {
    const {tabs} = await run('task', 'status', '--task-id', a.taskId);
    const member = tabs.find(tab => !tab.selected);
    if (!member) throw Object.assign(new Error('Waiting for A child tab'), {code:'FIXTURE_LOADING'});
    return member;
  }, ['FIXTURE_LOADING']);
  await run('task', 'select', '--task-id', a.taskId, '--tab', String(child.tabId));
  const selectedTabs = async () => (await callMailbox(connection, {method:'memory.snapshot'}))
    .tabs.filter(tab => tab.selected).map(tab => tab.tabId).sort();
  const baseline = await selectedTabs();
  async function openDialog(task, tabId, type, text) {
    const page = await snapshot(task);
    const ref = find(page, 'Open ' + type);
    const result = await action(task, 'click', page, ref);
    assert.equal(result.result.outcome, 'dialog-pending');
    assert.equal(result.containerId, task.containerId);
    assert.equal(result.busy, true);
    const dialog = result.dialogs.find(item => item.status === 'pending');
    assert.equal(dialog.tabId, tabId);
    assert.equal(dialog.message, text);
    assert.equal(dialog.origin, origin);
    assert.equal(dialog.type, type);
    return dialog;
  }
  const selector = (task, dialog) =>
    `tr[data-task-id="${task.taskId}"] .task-dialog[data-dialog-id="${dialog.dialogId}"]`;
  async function verifyDialog(task, dialog, expected, control = 'running') {
    const cli = await run('task', 'status', '--task-id', task.taskId);
    assert.equal(cli.panelState, control);
    const expectedEntry = {...dialog, status:expected};
    assert.deepEqual(cli.dialogs.find(entry => entry.dialogId === dialog.dialogId), expectedEntry);
    const listed = (await run('task', 'list')).tasks.find(entry => entry.taskId === task.taskId);
    assert.deepEqual(listed.dialogs, cli.dialogs);
    await eventually(async () => {
      const seen = await evaluatePanel(`(() => {
        const box = document.querySelector(${JSON.stringify(selector(task, dialog))});
        return box && {status:box.dataset.dialogStatus, tabId:Number(box.dataset.tabId),
          text:box.querySelector('p').textContent, shop:box.closest('tr').cells[0].textContent,
          injected:box.querySelector('p b') !== null, state:box.closest('tr').dataset.state};
      })()`);
      if (seen?.status !== expected || seen.state !== control)
        throw Object.assign(new Error('Waiting for panel dialog: ' + expected), {code:'PANEL_LOADING'});
      assert.equal(seen.tabId, dialog.tabId);
      assert.equal(seen.shop, task.shopName);
      assert.equal(seen.text, dialog.message);
      assert.equal(seen.injected, false);
    }, ['PANEL_LOADING', 'CDP_COMMAND_FAILED']);
  }
  const respond = (task, dialog, decision, value) => run('task', 'dialog-respond',
    '--task-id', task.taskId, '--dialog-id', dialog.dialogId, '--decision', decision,
    ...(value === undefined ? [] : ['--params-json', JSON.stringify({value})]));
  const waitResult = (task, message) => eventually(async () => {
    const page = await snapshot(task);
    if (!page.result.entries.some(entry => entry.name === message))
      throw Object.assign(new Error('Waiting for response in original webpage'), {code:'FIXTURE_LOADING'});
    return page;
  }, ['TASK_BUSY', 'FIXTURE_LOADING']);

  const alert = await openDialog(a, child.tabId, 'alert', 'Alert A-child <b>plain text</b>');
  const confirm = await openDialog(b, b.tabId, 'confirm', 'Confirm B-root');
  assert.notEqual(alert.dialogId, confirm.dialogId);
  await verifyDialog(a, alert, 'pending');
  await verifyDialog(b, confirm, 'pending');
  await assert.rejects(respond(a, confirm, 'accept'), {code:'TASK_DIALOG_UNAVAILABLE', executed:false});
  await assert.rejects(snapshot(a), {code:'TASK_DIALOG_PENDING', executed:false});
  await respond(a, alert, 'accept');
  await waitResult(a, 'Alert closed A-child');
  await verifyDialog(a, alert, 'accepted');
  await verifyDialog(b, confirm, 'pending');
  await respond(b, confirm, 'dismiss');
  await waitResult(b, 'Confirm false B-root');
  await verifyDialog(b, confirm, 'dismissed');
  assert.deepEqual(await selectedTabs(), baseline);

  const automatic = await openDialog(a, child.tabId, 'prompt', 'Prompt A-child');
  await verifyDialog(a, automatic, 'pending');
  await respond(a, automatic, 'accept', 'Agent reply');
  await waitResult(a, 'Prompt Agent reply A-child');
  await verifyDialog(a, automatic, 'accepted');
  await assert.rejects(respond(a, alert, 'accept'), {code:'TASK_DIALOG_UNAVAILABLE', executed:false});
  await run('task', 'select', '--task-id', a.taskId, '--tab', String(a.tabId));
  find(await snapshot(a), 'Waiting for A-root');

  const human = await openDialog(b, b.tabId, 'prompt', 'Prompt B-root');
  await verifyDialog(b, human, 'pending');
  const dialogBox = selector(b, human);
  await clickPanel(dialogBox + ' [data-dialog-control="takeover"]');
  await verifyDialog(b, human, 'pending', 'human');
  await assert.rejects(respond(b, human, 'accept', 'Agent must not respond'),
    {code:'TASK_HUMAN_CONTROL', executed:false});
  const input = dialogBox + ' [data-dialog-control="input"]';
  await evaluatePanel(`(() => {
    const field = document.querySelector(${JSON.stringify(input)});
    field.value = 'Human reply';
    field.dispatchEvent(new Event('input', {bubbles:true}));
  })()`);
  await clickPanel(dialogBox + ' [data-dialog-control="accept"]');
  await verifyDialog(b, human, 'accepted', 'human');
  await clickPanel(`tr[data-task-id="${b.taskId}"] [data-action="resume"]`);
  await waitResult(b, 'Prompt Human reply B-root');
  await verifyDialog(b, human, 'accepted');
  console.log('Two shops: alert accepted, confirm dismissed and prompt filled. Source tabs and panel receipts matched, cross-task and stale responses were refused, and manual takeover and return worked.');
}

async function verifyIsolatedWindow() {
  const inventory = async () => (await callMailbox(connection, {method:'memory.snapshot'}, 15000)).tabs;
  const ordinary = tabs => tabs.filter(t => !temporaryContainers.includes(t.containerId))
    .map(t => [t.windowId, t.tabId, t.selected]).sort();
  const baseline = ordinary(await inventory());
  assert.ok(baseline.length);
  const front = async () => (await execute('/usr/bin/lsappinfo', ['front'])).stdout.trim();
  const initial = await front();
  assert.ok(initial);
  const observed = new Set();
  let monitorError;
  fixtureFocusMonitor = setInterval(() => {
    front().then(value => observed.add(value)).catch(error => { monitorError = error; });
  }, 150);
  const a = await createContainer('模拟店铺 A');
  const b = await createContainer('模拟店铺 B');
  const pair = await Promise.all([open(a, origin + '/window-demo?shop=A'), open(b, origin + '/window-demo?shop=B')]);
  const check = async () => {
    const tabs = await inventory();
    assert.deepEqual(ordinary(tabs), baseline);
    const members = pair.map(task => tabs.find(tab => tab.tabId === task.tabId));
    assert.deepEqual(members.map(tab => tab.containerId), [a, b]);
    assert.notEqual(members[0].windowId, members[1].windowId);
    assert.ok(members.every(tab => !baseline.some(([id]) => id === tab.windowId)));
    assert.equal(members.filter(t => t.selected).length, 2);
    return members.map(t => t.windowId);
  };
  const id = await check();
  await Promise.all(pair.map(async (task, index) => {
    const snap = await snapshot(task);
    const value = 'Agent ' + index;
    await action(task, 'fill', snap, find(snap, 'Task note'), '--params-json', JSON.stringify({value}));
    const next = await snapshot(task);
    await action(task, 'click', next, find(next, 'Apply note'));
    find(await snapshot(task), 'Applied: ' + value);
  }));
  const waiting = await run('task', 'handoff', '--task-id', pair[0].taskId, '--defer');
  assert.equal(waiting.tabActivated, false);
  await assert.rejects(snapshot(pair[0]), {code:'TASK_HUMAN_CONTROL'});
  await snapshot(pair[1]);
  await run('task', 'resume', '--task-id', pair[0].taskId);
  await snapshot(pair[0]);
  assert.deepEqual(await check(), id);
  clearInterval(fixtureFocusMonitor);
  if (monitorError) throw monitorError;
  assert.deepEqual([...observed], [initial]);
  console.log('Agent windows', id, 'isolated from', baseline.length, 'existing tabs. Parallel fill/click, deferred handoff, resume and foreground checks passed.');
  if (revealAgentWindow) {
    const windowInfo = async () => (await browserCall('Browser.getWindowForTarget',
      {targetId:pair[1].targetId})).result;
    const visibleAgentWindows = async (mode = 'visible-agents') => Number((await execute('/usr/bin/swift',
      [fileURLToPath(new URL('./task-toolbar-mac.swift',import.meta.url)),
        String(connection.endpoint.pid),'0',mode])).stdout.trim());
    const visibleBefore = await visibleAgentWindows();
    const minimizedBefore = await visibleAgentWindows('minimized-agents');
    const before = await windowInfo();
    const shown = await run('task', 'show', '--task-id', pair[1].taskId);
    assert.equal(shown.tabActivated, true);
    const target = await windowInfo();
    assert.equal(target.windowId, before.windowId);
    assert.notEqual(target.bounds.windowState, 'minimized');
    await eventually(async () => {
      if ((await visibleAgentWindows()) !== visibleBefore + 1)
        throw Object.assign(new Error('Waiting for Ecom Agent window'), {code:'NOT_VISIBLE'});
    }, ['NOT_VISIBLE']);
    await browserCall('Browser.setWindowBounds', {windowId:target.windowId,bounds:{windowState:'minimized'}});
    const minimized = async () => {
      const current = await windowInfo();
      if (current.windowId !== target.windowId ||
          await visibleAgentWindows('minimized-agents') !== minimizedBefore + 1 ||
          await visibleAgentWindows() !== visibleBefore)
        throw Object.assign(new Error('Expected minimized Ecom Agent window'), {code:'MINIMIZING'});
    };
    await eventually(minimized, ['MINIMIZING']);
    await snapshot(pair[0]);
    await snapshot(pair[1]);
    assert.deepEqual(await check(), id);
    await minimized();
    console.log('Explicit locate and minimized task reads passed.');
    await run('task', 'finish', '--task-id', pair[1].taskId);
    panel = (await browserCall('Target.createTarget', {
      url:'chrome://shops/tasks.html', newWindow:true,
    })).result;
    await call(panel, 'Page.bringToFront');
    await panelRow(pair[0], 'running');
    await panelRow(pair[1], 'completed');
    await eventually(async () => {
      const count = await evaluatePanel(`[...document.querySelectorAll('.window-card')].filter(card =>
        card.textContent.includes('模拟店铺') && ['running','completed'].includes(card.dataset.state) &&
        card.querySelector('img').naturalWidth > 0 && card.querySelector('img').naturalWidth <= 960 && !card.querySelector('img').hidden).length`);
      if (count !== 2) throw Object.assign(new Error('Expected two task thumbnails, got ' + count), {code:'PREVIEW_PENDING'});
    }, ['PREVIEW_PENDING']);
    const output = process.env.ECOM_FIXTURE_PREVIEW;
    if (output) {
      await assert.rejects(lstat(output), {code:'ENOENT'});
      const clip = await evaluatePanel(`(() => {
        const cards = [...document.querySelectorAll('.window-card')];
        if (cards.length !== 2 || !cards.every(c => c.textContent.includes('模拟店铺'))) return null;
        const a = document.querySelector('#windows').getBoundingClientRect();
        return {x:a.x-4, y:a.y-4, width:Math.min(694, a.width), height:a.height+4, scale:1};
      })()`);
      assert.ok(clip);
      const shot = await call(panel, 'Page.captureScreenshot', {format:'png', clip});
      await writeFile(output, Buffer.from(shot.result.data, 'base64'), {flag:'wx', mode:0o600});
      assert.ok((await lstat(output)).size > 1000);
    }
    assert.equal(visibleBefore, 0, 'Run the reveal test without other visible Agent windows');
    const card = '.window-card[data-fixture-preview]';
    assert.equal(await evaluatePanel(`(() => {
      const match = [...document.querySelectorAll('.window-card')].find(c =>
        c.dataset.state === 'running' && c.dataset.taskId === '${pair[0].taskId}');
      if (match) match.dataset.fixturePreview = '1';
      return Boolean(match);
    })()`), true);
    await clickPanel(card);
    await eventually(async () => {
      if (!await evaluatePanel("document.querySelector('#preview').open && document.querySelector('#preview-image').naturalWidth > 0"))
        throw Object.assign(new Error('Waiting for enlarged preview'), {code:'PREVIEW_PENDING'});
    }, ['PREVIEW_PENDING']);
    assert.equal(await visibleAgentWindows(), 0);
    const viewport = (await call(pair[0], 'Runtime.evaluate', {
      expression:'[innerWidth * devicePixelRatio, innerHeight * devicePixelRatio]', returnByValue:true
    })).result.result.value;
    for (const [selector, maxWidth, maxHeight] of [
      ['#preview-image', 3840, 2400], [card + ' img', 960, 560]
    ]) {
      const [width, height] = await evaluatePanel(`(() => {
        const img = document.querySelector(${JSON.stringify(selector)});
        return [img.naturalWidth, img.naturalHeight];
      })()`);
      const scale = Math.min(1, maxWidth / viewport[0], maxHeight / viewport[1]);
      assert.ok(Math.abs(width - viewport[0] * scale) <= 1);
      assert.ok(Math.abs(height - viewport[1] * scale) <= 1);
    }
    await snapshot(pair[0]);
    await clickPanel('#preview-close');
    assert.equal(await evaluatePanel("document.querySelector('#preview').open"), false);
    await clickPanel(card);
    for (const type of ['keyDown','keyUp']) {
      await call(panel, 'Input.dispatchKeyEvent', {type, key:'Escape', code:'Escape', windowsVirtualKeyCode:27});
    }
    assert.equal(await evaluatePanel("document.querySelector('#preview').open"), false);
    await snapshot(pair[0]);
    await clickPanel(card);
    await clickPanel('#preview-control');
    await panelRow(pair[0], 'human');
    await assert.rejects(snapshot(pair[0]), {code:'TASK_HUMAN_CONTROL'});
    const live = async () => eventually(async () => {
      if (!await evaluatePanel("document.querySelector('#preview[open]')?.dataset.live === 'true'"))
        throw Object.assign(new Error('Expected live preview'), {code:'PREVIEW_PENDING'});
    }, ['PREVIEW_PENDING']);
    await live();
    assert.equal(await visibleAgentWindows(), 0);
    const bounds = await evaluatePanel(`(() => {
      const dialog = document.querySelector('#preview');
      const screen = dialog.querySelector('.preview-screen');
      return [dialog.clientWidth === innerWidth, dialog.clientHeight === innerHeight,
        screen.clientWidth, screen.clientHeight];
    })()`);
    assert.deepEqual(bounds.slice(0,2), [true,true]);
    const taskView = async expression => (await call(pair[0], 'Runtime.evaluate',
      {expression, returnByValue:true})).result.result.value;
    const size = await taskView('[innerWidth, innerHeight, document.visibilityState]');
    console.log('Inline task viewport', size, 'panel space', bounds.slice(2));
    assert.equal(size[2], 'visible');
    assert.ok(Math.abs(size[0] - bounds[2]) <= 1 && Math.abs(size[1] - bounds[3]) <= 1);
    await taskView("document.querySelector('#note').select()");
    await call(pair[0], 'Input.insertText', {text:'人工接管'});
    await taskView("document.querySelector('button').click()");
    await clickPanel('#preview-control');
    await panelRow(pair[0], 'running');
    assert.ok(await evaluatePanel("document.querySelector('#preview').open"));
    find(await snapshot(pair[0]), 'Applied: 人工接管');
    await clickPanel('#preview-control');
    await panelRow(pair[0], 'human');
    await live();
    await clickPanel('#preview-close');
    assert.equal(await visibleAgentWindows(), 0);
    const retained = await run('task', 'status', '--task-id', pair[0].taskId);
    assert.equal(retained.tabId, pair[0].tabId);
    assert.equal(retained.panelState, 'human');
    assert.equal(retained.tabOpen, true);
    await clickPanel(card);
    await live();
    await clickPanel('#preview-control');
    await panelRow(pair[0], 'running');
    await snapshot(pair[0]);
    assert.equal(await visibleAgentWindows(), 0);
    console.log('Full preview, Esc, inline takeover, input, close, reopen and same-tab resume passed.');
  }
}

async function verifyTaskGrid() {
  const opened = [];
  async function addWindow(label) {
    const container = await createContainer('模拟店铺 ' + label);
    const task = await open(container, origin + '/window-demo?shop=' + label);
    assert.ok(task.createdAt > 0);
    opened.unshift(task);
  }
  await addWindow('A');
  await addWindow('B');
  await addWindow('C');
  panel = (await browserCall('Target.createTarget', {
    url:'chrome://shops/tasks.html', newWindow:true,
  })).result;
  await call(panel, 'Page.bringToFront');
  async function layout() {
    return eventually(async () => {
      const view = await evaluatePanel(`(() => {
        const cards = [...document.querySelectorAll('.window-card')].slice(0, ${opened.length});
        const rows = [...document.querySelectorAll('#tasks tr')].slice(0, cards.length);
        const grid = document.querySelector('#windows');
        const sidebar = document.querySelector('.task-layout aside');
        if (!grid || !sidebar || cards.some(c => !c.querySelector('img').naturalWidth)) return null;
        return {
          rows:rows.map(r => r.dataset.taskId),
          ids:cards.map(c => c.dataset.taskId),
          positions:cards.map(c => [c.offsetLeft, c.offsetTop]),
          sideBySide:sidebar.getBoundingClientRect().right < grid.getBoundingClientRect().left,
          overflow:[grid, sidebar, document.documentElement].some(e => e.scrollWidth > e.clientWidth),
        };
      })()`);
      if (view?.ids.length !== opened.length)
        throw Object.assign(new Error('Waiting for task grid'), {code:'GRID_LOADING'});
      const expected = opened.map(task => task.taskId);
      assert.deepEqual(view.rows, expected);
      assert.deepEqual(view.ids, expected);
      assert.ok(view.sideBySide && !view.overflow);
      return view.positions;
    }, ['GRID_LOADING', 'CDP_COMMAND_FAILED']);
  }
  await layout();
  assert.equal(await evaluatePanel("document.querySelector('.task-rail aside').hidden"), true);
  await clickPanel('#records');
  assert.equal(await evaluatePanel("document.querySelector('.task-rail aside').hidden"), false);
  await clickPanel('#records');
  await addWindow('D');
  const oldest = opened.at(-1);
  const waiting = await run('task', 'handoff', '--task-id', oldest.taskId, '--defer');
  assert.equal(waiting.createdAt, oldest.createdAt);
  assert.ok(waiting.updatedAt > opened[0].createdAt);
  const [a,b,c,d] = await layout();
  assert.ok(a[0] < b[0] && b[0] < c[0] && a[1] === b[1] && b[1] === c[1]);
  assert.ok(d[0] === a[0] && d[1] > a[1]);
  const select = id => clickPanel(`#container-menu button[data-container="${id}"]`);
  const filtered = async (tasks, pending) => eventually(async () => {
    const view = await evaluatePanel(`(() => {
      const ids = sel => [...document.querySelectorAll(sel)].map(el => el.dataset.taskId);
      const rail = document.querySelector('.task-rail').getBoundingClientRect();
      const active = document.querySelector('#container-menu [aria-pressed="true"]');
      return {cards:ids('.window-card'), rows:ids('#tasks tr'), count:active.querySelector('span').textContent,
        pending:document.querySelector('#pending-summary').textContent, left:rail.left, width:rail.width};
    })()`);
    if (view.cards.length !== tasks.length || !view.pending.startsWith(pending + ' '))
      throw Object.assign(new Error('Waiting for container filter'), {code:'GRID_LOADING'});
    assert.deepEqual(view.cards, tasks.map(task => task.taskId));
    assert.deepEqual(view.rows, view.cards);
    assert.equal(Number(view.count), tasks.length);
    assert.ok(view.left === 0 && view.width <= 320);
  }, ['GRID_LOADING']);
  await select(oldest.containerId);
  await filtered([oldest], 1);
  assert.deepEqual(await evaluatePanel(`[...document.querySelectorAll('#tasks tr')]
    .filter(row => row.getClientRects().length).map(row => row.dataset.taskId)`), [oldest.taskId]);
  assert.equal(await evaluatePanel("document.querySelector('#tasks .task-tab-id').getClientRects().length"), 0);
  const extra = await open(oldest.containerId, origin + '/window-demo?shop=A');
  opened.unshift(extra);
  await filtered([extra, oldest], 1);
  await select(opened[1].containerId);
  await filtered([opened[1]], 0);
  await select('');
  await layout();
  console.log('Left rail, scoped windows, pending counts, live insertion and reset passed.');
  console.log('Newest first in sidebar and grid, including live insertion and older task handoff:', [a,b,c,d]);
}

try {
  if (verifyGrid) await verifyTaskGrid();
  else if (verifyAgentWindow) await verifyIsolatedWindow();
  else if (verifyDialogs) await verifyTaskDialogs();
  else if (verifyFrames) await verifyTaskFrames();
  else if (verifyDownloads) await verifyTaskDownloads();
  else if (verifyToolbar) await verifyTaskToolbar(origin);
  else await verifyTasks();
} catch (error) {
  failure = error;
} finally {
  const cleanupErrors = [];
  clearInterval(fixtureFocusMonitor);
  for (const response of downloads.values()) response.destroy();
  for (const taskId of tasks) {
    try {
      let status = await run('task', 'status', '--task-id', taskId);
      if (verifyDialogs) {
        for (const dialog of status.dialogs.filter(entry => entry.status === 'pending')) {
          if (status.state === 'agent') {
            await run('task', 'dialog-respond', '--task-id', taskId,
              '--dialog-id', dialog.dialogId, '--decision', 'dismiss');
          } else if (panel) {
            const box = `tr[data-task-id="${taskId}"] .task-dialog[data-dialog-id="${dialog.dialogId}"]`;
            if (status.panelState === 'waiting')
              await clickPanel(box + ' [data-dialog-control="takeover"]');
            const decision = dialog.type === 'alert' ? 'accept' : 'dismiss';
            await clickPanel(box + ` [data-dialog-control="${decision}"]`);
          }
          status = await run('task', 'status', '--task-id', taskId);
        }
        status = await eventually(async () => {
          const current = await run('task', 'status', '--task-id', taskId);
          if (current.busy) throw Object.assign(new Error('Waiting for dialog action to finish'), {code:'TASK_BUSY'});
          return current;
        }, ['TASK_BUSY']);
      }
      if (status.queryStatus === 'waiting' || status.waitStatus === 'waiting') {
        status = await eventually(() => run('task', 'handoff', '--task-id', taskId, '--defer'), ['TASK_BUSY']);
      }
      if (status.state === 'human') await run('task', 'resume', '--task-id', taskId);
      if (!status.tabOpen && !status.tabs?.length) {
        assert.equal(status.retainedByUser, false);
      } else if (status.retainedByUser && panel) {
        // Only the fixture panel may explicitly close this retained window.
        const request = JSON.stringify({method:'task.stop', taskId,
          expectedState:'completed', tabId:status.tabId});
        const result = await call(panel, 'Runtime.evaluate', {awaitPromise:true, returnByValue:true,
          expression:`import('chrome://resources/js/cr.js').then(m => m.sendWithPromise(
            'ecomShopTaskPanelCommand', ${JSON.stringify(request)}))`});
        assert.equal(result.result.result.value?.ok, true);
      } else {
        for (const tab of status.tabs ?? []) {
          if (tab.tabId !== status.tabId)
            await run('task', 'close', '--task-id', taskId, '--tab', String(tab.tabId));
        }
        await run('task', 'close', '--task-id', taskId);
      }
      const terminal = ['completed', 'failed'].includes(status.panelState);
      await eventually(async () => {
        if (terminal) {
          const retained = await run('task', 'status', '--task-id', taskId);
          assert.equal(retained.panelState, status.panelState);
          assert.equal(retained.failureReason, status.failureReason);
          if (!retained.tabOpen && !retained.tabs?.length) return;
          throw Object.assign(new Error('Task still open'), {code:'FIXTURE_CLOSING'});
        }
        await assert.rejects(run('task', 'status', '--task-id', taskId), {code:'TASK_NOT_FOUND'})
          .catch(() => { throw Object.assign(new Error('Task still open'), {code:'FIXTURE_CLOSING'}); });
      }, ['FIXTURE_CLOSING']);
      if (verifyPanel && terminal) {
        const closedRow = await panelRow(status, status.panelState, false);
        if (status.panelState === 'failed') assert.equal(closedRow.failureReason, status.failureReason);
        assert.deepEqual(closedRow.controls, []);
      }
    } catch (error) {
      if (error.code !== 'TASK_NOT_FOUND') cleanupErrors.push(error);
    }
  }
  if (panel && ownsPanel) {
    try {
      const closed = await browserCall('Target.closeTarget', {targetId:panel.targetId});
      assert.equal(closed.result.success, true);
    } catch (error) {
      cleanupErrors.push(error);
    }
  }
  if (verifyMultitab && failure) {
    try {
      const targets = (await browserCall('Target.getTargets', {})).result.targetInfos;
      for (const target of targets.filter(target =>
        target.url === origin + '/products?popup=A' || target.url === origin + '/products?popup=B')) {
        await browserCall('Target.closeTarget', {targetId:target.targetId});
      }
    } catch (error) {
      cleanupErrors.push(error);
    }
  }
  for (const containerId of temporaryContainers) {
    try {
      const {deletion} = await callMailbox(connection, {method:'shops.delete-preview', containerId});
      assert.equal(deletion.openTabs, 0);
      const restored = await callMailbox(connection, {method:'shops.delete', containerId, confirmationId:deletion.confirmationId});
      assert.ok(restored.shops.every(shop => shop.id !== containerId));
    } catch (error) {
      cleanupErrors.push(error);
    }
  }
  for (const file of fixtureDownloadPaths) {
    try {
      await unlink(file);
    } catch (error) {
      if (error.code !== 'ENOENT') cleanupErrors.push(error);
    }
  }
  fixtureDownloadSession?.close();
  if (fixtureDownloadDirectory) {
    try {
      await rmdir(fixtureDownloadDirectory);
    } catch (error) {
      cleanupErrors.push(error);
    }
  }
  await new Promise(resolve => {
    fixture.close(resolve);
    if (verifyDownloads || verifyFrames || verifyDialogs) fixture.closeAllConnections();
  });
  if (failure || cleanupErrors.length)
    throw new AggregateError([failure, ...cleanupErrors].filter(Boolean), 'Ecom task fixture failed');
  console.log('Closed fixture tabs and removed temporary containers.');
}
