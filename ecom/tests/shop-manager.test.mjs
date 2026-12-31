import test from 'node:test';
import assert from 'node:assert/strict';
import {filterShops, shopRequest, appearanceRequest, deletionRequest, displayPlatform, platformNames, shopServices, homePresets, normalizeHomeUrl, homeLabel, taobaoAccountType, lastCheckTime} from '../../browser/ecom/shop_manager/model.js';

test('last check time uses the native timestamp and handles never checked or invalid dates',()=>{
  const result=lastCheckTime('1795188585','zh-CN');
  assert.equal(result.datetime,new Date(1795188585*1000).toISOString());
  assert.ok(result.label.includes('2026'));
  for(const value of [undefined,null,'',0,-1,'invalid',Infinity,1e20])
    assert.equal(lastCheckTime(value),null);
});

test('storefront presets choose buyer checks and merchant homes retain merchant checks',()=>{
  for(const home of ['https://www.taobao.com/','https://www.tmall.com/'])
    assert.equal(taobaoAccountType('taobao',home),'buyer');
  for(const home of ['https://myseller.taobao.com/','https://sycm.taobao.com/portal/home.htm','https://one.alimama.com/','https://www.taobao.com.example.com/'])
    assert.equal(taobaoAccountType('taobao',home),'merchant');
  assert.equal(taobaoAccountType('jd','https://www.jd.com/'),undefined);
  assert.throws(()=>taobaoAccountType('taobao','http://www.taobao.com/'),/INVALID_HOME_URL/);
});

const rows = [
  {id:'shop-a', name:'旗舰店', platform:'taobao', state:'ready', identity:{shopId:'123', accountId:'456', platformName:'平台店名'}},
  {id:'shop-b', name:'同名店', platform:'taobao', state:'verification-required'},
  {id:'general', name:'买家', state:'unconfigured'},
];
test('shop manager composes group, state and identity search without changing sessions',()=>{
  assert.deepEqual(filterShops(rows,{scope:'team',groups:[{id:'team',members:['shop-a','shop-b']}],state:'ready',query:'平台店名'}).map(row=>row.id),['shop-a']);
  assert.deepEqual(filterShops(rows,{state:'pending'}).map(row=>row.id),['shop-b']);
  assert.ok(filterShops(rows).some(row=>row.id==='general'));
  assert.deepEqual(filterShops(rows,{query:' 456 '}).map(row=>row.id),['shop-a']);
  assert.equal(rows[0].state,'ready');
});
test('manual groups can overlap across platforms and all includes unassigned accounts',()=>{
  assert.deepEqual(Object.keys(platformNames),['taobao','douyin','pinduoduo','jd','xiaohongshu','wangdiantong','custom']);
  assert.equal(displayPlatform({platform:'custom',customPlatformName:'其他商城'}),'其他商城');
  assert.equal(displayPlatform({}),'平台待设置');
  const shops=[...rows,{id:'douyin-a',name:'同名店',platform:'douyin',state:'verification-unavailable'}];
  const groups=[{id:'a',members:['douyin-a','shop-a']},{id:'b',members:['douyin-a','general']}];
  assert.deepEqual(filterShops(shops,{scope:'a',groups}).map(row=>row.id),['shop-a','douyin-a']);
  assert.deepEqual(filterShops(shops,{scope:'b',groups}).map(row=>row.id),['general','douyin-a']);
  assert.equal(filterShops(shops,{scope:'douyin',groups}).length,0);
  assert.deepEqual(filterShops(shops,{groups}),shops);
  assert.equal(filterShops(shops,{scope:'general'}).length,0);
  assert.deepEqual(shopRequest('open',shops[3],'home'),{method:'shops.open',containerId:'douyin-a',service:'home'});
  assert.throws(()=>shopRequest('open',shops[3],'sycm'),/SERVICE_UNSUPPORTED/);
});
test('uncategorized accounts return only after leaving their last group',()=>{
  const groups=[{id:'a',members:['shop-a','shop-b']},{id:'b',members:['shop-a']}];
  const ids=(filters={})=>filterShops(rows,{scope:'ungrouped',groups,...filters}).map(row=>row.id);
  assert.deepEqual(ids(),['general']);
  groups.shift();
  assert.deepEqual(ids(),['shop-b','general']);
  assert.deepEqual(ids({state:'ready'}),[]);
  groups.pop();
  assert.deepEqual(ids(),rows.map(row=>row.id));
  assert.deepEqual(ids({query:'平台店名'}),['shop-a']);
});
test('all shop service choices keep the same stable native container ID',()=>{
  for (const service of ['sycm','qianniu','alimama']) {
    assert.deepEqual(shopRequest('open',rows[0],service),{method:'shops.open',containerId:'shop-a',service});
  }
  assert.throws(()=>shopRequest('open',rows[0],'external'),/SERVICE_UNSUPPORTED/);
  assert.throws(()=>shopRequest('open',{name:'ambiguous'},'sycm'),/CONTAINER_REQUIRED/);
});
test('account names and legacy purpose metadata keep equal platform service access',()=>{
  const account={id:'account-a',name:'买家账号',platform:'taobao',accountType:'buyer',state:'login-required'};
  assert.deepEqual(filterShops([account]),[account]);
  assert.deepEqual(shopServices(account),shopServices(rows[0]));
  for(const service of ['sycm','qianniu','alimama','taobao','home'])
    assert.deepEqual(shopRequest('open',account,service),{method:'shops.open',containerId:'account-a',service});
  assert.deepEqual(shopRequest('verify',account),{method:'shops.verify',containerId:'account-a'});
});
test('Douyin creator homepage opens Baiying without signing out or changing the merchant preset',()=>{
  const creator=homePresets.find(item=>item.id==='douyin-creator');
  assert.equal(creator.url,'https://buyin.jinritemai.com/mpa/account/login?type=24');
  assert.equal(homeLabel(creator.url),'抖音达人（巨量百应）');
  assert.equal(homeLabel(creator.url,false),'Douyin Creator (Baiying)');
  assert.equal(new URL(homePresets.find(item=>item.id==='douyin').url).host,'fxg.jinritemai.com');
});
test('saved homepage permits custom HTTPS paths and rejects credentials and privileged schemes',()=>{
  assert.equal(normalizeHomeUrl('https://example.com/account/home?tab=orders'),'https://example.com/account/home?tab=orders');
  for(const url of ['http://example.com/','javascript:alert(1)','chrome://settings/','https://user:pass@example.com/']) assert.throws(()=>normalizeHomeUrl(url),/INVALID_HOME_URL/);
  assert.ok(homePresets.some(item=>item.id==='qianniu'));
  assert.equal(homeLabel('https://sycm.taobao.com/portal/home.htm'),'生意参谋');
  assert.equal(homeLabel('https://example.com/custom'),'example.com');
  assert.equal(homeLabel('https://login.huice.com/'),'旺店通');
  assert.deepEqual(shopRequest('open',{id:'buyer',platform:'taobao',accountType:'buyer'},'home'),{method:'shops.open',containerId:'buyer',service:'home'});
});
test('identity confirmation uses the current verified candidate, never the display name',()=>{
  assert.throws(()=>shopRequest('confirm',rows[0]),/STALE_IDENTITY_CANDIDATE/);
  const pending={...rows[1],state:'awaiting-confirmation',candidate:{shopId:'789',candidateId:'nonce'}};
  assert.deepEqual(shopRequest('confirm',pending),{method:'shops.confirm',containerId:'shop-b',shopId:'789',candidateId:'nonce'});
});
test('appearance changes preserve the native ID and validate icon and color',()=>{
  assert.deepEqual(appearanceRequest('shop-a',' New name ',2,'#123abc'),{method:'shops.update',containerId:'shop-a',name:'New name',icon:2,color:'#123abc'});
  for(const [icon,color] of [[11,'#123abc'],[-1,'#123abc'],[2,'red'],[2,'#123abc00']]) assert.throws(()=>appearanceRequest('shop-a','Name',icon,color),/INVALID_CONTAINER_APPEARANCE/);
});
test('deletion requires a reviewed target and no open container tabs',()=>{
  assert.throws(()=>deletionRequest({containerId:'shop-a'}),/DELETE_CONFIRMATION_REQUIRED/);
  assert.throws(()=>deletionRequest({containerId:'shop-a',confirmationId:'nonce',openTabs:1}),/CONTAINER_IN_USE/);
  assert.deepEqual(deletionRequest({containerId:'shop-a',confirmationId:'nonce',openTabs:0}),{method:'shops.delete',containerId:'shop-a',confirmationId:'nonce'});
});
test('deletion is blocked by enabled routing rules even with no open tabs', () => {
  const plan = {containerId: 'general', confirmationId: 'nonce', openTabs: 0};
  const rule = {id: 'buyer-rule', name: '商品详情', enabled: false};
  assert.deepEqual(deletionRequest({...plan, routingRules: [rule]}), deletionRequest(plan));
  assert.throws(
    () => deletionRequest({...plan, routingRules: [rule, {id: 'other-rule', enabled: true}]}),
    /CONTAINER_ROUTING_RULE_IN_USE/,
  );
});
