import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {parse} from '../lib/cli.mjs';
import {taskPayload} from '../lib/browser/task.mjs';
import {completeBuyerRead, reportOpenFailure, buyerPageOptions, exactShopMatches, exactStoreEntries} from '../lib/data/taobao/buyer-pages.mjs';

test('buyer page commands require an explicit container and reject mismatched product URLs', () => {
  assert.equal(parse(['item','open','--container','account','--item-id','12']).command,'item open');
  assert.throws(() => buyerPageOptions('item open', {container:'account','item-id':'12',
    url:'https://detail.tmall.com/item.htm?id=13'}), {code:'INVALID_ARGUMENT'});
  assert.throws(() => parse(['shop','search','--keyword','店铺']), {code:'INVALID_ARGUMENT'});
  assert.deepEqual(buyerPageOptions('shop open', {container:'account',target:'12'}), {shopId:'12'});
  assert.throws(() => buyerPageOptions('shop open', {container:'account',target:'https://tmall.com.example.org/'}),
    {code:'INVALID_ARGUMENT'});
});

test('shop matches require exact normalized names and verified shop link IDs', () => {
  const url = 'https://shop123.taobao.com/category.htm';
  const rows = [
    {name:' 目标旗舰店 ',shopId:'123',url},
    {name:'目标旗舰店',shopId:'123',url},
    {name:'目标旗舰店旗舰店',shopId:'123',url},
    {name:'目标旗舰店',shopId:'125',url},
    {name:'目标旗舰店',shopId:'123',url:'https://detail.tmall.com/item.htm?id=123'},
  ];
  assert.deepEqual(exactShopMatches(rows,'目标旗舰店'), [{name:'目标旗舰店',shopId:'123',url}]);
  assert.deepEqual(exactShopMatches(rows,'目标'), []);
});

test('native buyer probe recognizes genuine shop links and distinguishes shelf and login states', () => {
  const header = fs.readFileSync(new URL('../../../browser/ecom/taobao_task_page.h', import.meta.url), 'utf8');
  const source = header.match(/R"JS\(([\s\S]+)\)JS"/)[1];
  const probe = (url, document, href = '') => vm.runInNewContext(source + '(args)', {
    URL, location:new URL(url), document, args:{href}, setTimeout:callback=>callback(),
  });
  let followed = false;
  const shop = {href:'https://shop123.taobao.com/category.htm', isConnected:true,
    querySelector:()=>({textContent:'目标旗舰店'}), click:()=>{ followed = true; }};
  const page = {readyState:'complete', title:'目标旗舰店', body:{innerText:'目标旗舰店'},
    querySelector:()=>null, querySelectorAll:()=>[shop]};
  assert.equal(probe('https://s.taobao.com/search?tab=shop&q=目标旗舰店', page).shops[0].shopId,'123');
  assert.equal(probe('https://s.taobao.com/search?tab=shop&q=目标旗舰店', page,
    'https://shop124.taobao.com/category.htm').error, 'TAOBAO_SHOP_LINK_CHANGED');
  assert.equal(probe('https://s.taobao.com/search?tab=shop&q=目标旗舰店', page, shop.href).status,'started');
  assert.equal(followed,true);
  assert.equal(probe('https://example.tmall.com/category.htm', page).shelf,false);
  assert.equal(probe('https://login.taobao.com/member/login.jhtml', page).status,'login');
});

test('shop open selects the original exact store link and deduplicates repeated merchant cards', () => {
  const url = 'https://store.taobao.com/category.htm?appUid=platform-id&topIds=123';
  assert.deepEqual(exactStoreEntries([
    {name:'目标旗舰店',url},
    {name:'目标旗舰店',url:url.replace('123','456')},
    {name:'其他旗舰店',url:url.replace('platform-id','other')},
    {name:'目标旗舰店',url:'https://store.taobao.com.example.org/category.htm?appUid=123'},
  ], '目标旗舰店'), [url]);

  const source = fs.readFileSync(new URL('../../../browser/ecom/taobao_task_page.h', import.meta.url), 'utf8')
    .match(/R"JS\(([\s\S]+)\)JS"/)[1];
  const item = {href:'https://detail.tmall.com/item.htm?id=12'};
  const shelf = {querySelectorAll:()=>[item, item]};
  const result = vm.runInNewContext(source+'({})', {
    URL, location:new URL('https://example.tmall.com/category.htm'),
    document:{querySelector:selector=>selector==='#ice-container' ? shelf : null,
      querySelectorAll:()=>[item], title:'目标旗舰店', readyState:'complete'},
  });
  assert.equal(result.shelf,true);
  assert.equal(result.itemCount,1);
});

const managed = {endpoint:{shopTaskLifetimeProtocol:1}};
const task = {taskId:'00000000-0000-4000-8000-000000000001', containerId:'buyer', tabId:42};

test('managed read checks the native completion receipt and preserves the result', async () => {
  const result = {itemId:'123', mainImageCount:5};
  const done = await completeBuyerRead(managed, task, result, async (_, request) => {
    assert.deepEqual(request, {method:'task.finish', taskId:task.taskId});
    return {...task, panelState:'completed', updatedAt:1234};
  });
  assert.deepEqual(done, {...result, panelState:'completed', completedAt:1234});
  for (const change of [{tabId:99}, {containerId:'other'}, {taskId:'other'}, {panelState:'running'}]) {
    await assert.rejects(completeBuyerRead(managed, task, result,
      async () => ({...task, panelState:'completed', ...change})), {code:'PROTOCOL_MISMATCH'});
  }
  assert.equal(await completeBuyerRead({endpoint:{}}, task, result, assert.fail), result);
});

test('managed failures defer manual work and leave uncertain requests untouched', async () => {
  for (const [code, method] of [
    ['TAOBAO_PRODUCT_NOT_READY','task.fail'], ['TAOBAO_LOGIN_REQUIRED','task.handoff'],
    ['TAOBAO_ACCESS_RESTRICTED','task.handoff'], ['TASK_DIALOG_PENDING','task.handoff'],
    ['OPERATION_TIMEOUT',null], ['TASK_HUMAN_CONTROL',null],
  ]) {
    const calls = [];
    await assert.rejects(reportOpenFailure(managed, task, false, Object.assign(new Error(), {code}),
      async (_, request) => { calls.push(request); return {}; }), {code});
    assert.deepEqual(calls.map(p => p.method), method ? [method] : []);
    if (method === 'task.handoff') assert.equal(calls[0].deferActivation, true);
    if (method === 'task.fail') assert.equal(calls[0].reason, code);
  }
});

test('heartbeat command requires a pinned task', () => {
  const {command, options} = parse(['task','heartbeat','--task-id',task.taskId]);
  assert.deepEqual(taskPayload(command, options), {method:'task.heartbeat', taskId:task.taskId});
  assert.throws(() => taskPayload(command, {}), {code:'INVALID_ARGUMENT'});
  assert.throws(() => taskPayload(command, {'task-id':'invalid'}), {code:'INVALID_ARGUMENT'});
});
