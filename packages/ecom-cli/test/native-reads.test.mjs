import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync,readdirSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {readProduct} from '../lib/data/native-product.mjs';
import {projectOverview} from '../lib/data/pinduoduo/product-overview.mjs';

const read=name=>readFileSync(new URL(name,import.meta.url),'utf8');
const native=name=>read('../../../browser/ecom/'+name);
const commands=['item media','pinduoduo product-overview','1688 media','taobao qianniu-products',
  'xhs search','xhs note get','xhs auth status'];

test('business reads stay in Ecom and card reads use the bound task target',()=>{
  const contracts=JSON.parse(read('../capabilities.json')).commandContracts;
  for(const command of commands) {
    assert.equal(contracts[command].requires.nativeReadProtocol,1);
    assert.doesNotMatch(JSON.stringify(contracts[command]),/9223|9224/);
  }
  const data=new URL('../lib/data/',import.meta.url);
  for(const file of readdirSync(data,{recursive:true}).filter(x=>x.endsWith('.mjs')))
    assert.doesNotMatch(readFileSync(new URL(file.replaceAll('\\','/'),data),'utf8'),
      /9223|9224|DevToolsActivePort|new WebSocket|Target\.createTarget|Page\.bringToFront/);
  const card=read('../lib/data/xiaohongshu/card-page.mjs');
  assert.match(card,/task\.targetId !== targetId/);
  assert.doesNotMatch(card,/Page\.navigate|Target\.activateTarget|Network\.getCookies/);
  for(const file of ['native_read.cc','page_read.h','product_read.h','alibaba1688_offer_capture.cc',
    'qianniu_products_response.cc','xhs_research_session.cc','native_session_service.cc'])
    assert.doesNotMatch(native(file),/DevToolsAgentHost|DispatchProtocolMessage|Runtime\.evaluate|Network\.enable|9223/);
});

test('reject old builds before navigation and mismatched native receipts',async()=>{
  const container={id:'a'},query={method:'taobao.item.media'},connection={endpoint:{}};
  let calls=0;
  const receipt={productRead:{},operationId:'op',containerId:'a',closeRequested:false,taskId:'t',taskState:'completed',visibleTabsCreated:false};
  const call=async()=>{calls++;return receipt;};
  await assert.rejects(readProduct(connection,container,query,call),{code:'BROWSER_UPGRADE_REQUIRED'});
  assert.equal(calls,0);
  connection.endpoint.nativeReadProtocol=1;
  connection.endpoint.managedPageReadProtocol=1;
  for(const change of [{containerId:'b'},{closeRequested:true},{visibleTabsCreated:true},{productRead:null}])
    await assert.rejects(readProduct(connection,container,query,async()=>({...receipt,...change})),{code:'PROTOCOL_MISMATCH'});
  assert.equal((await readProduct(connection,container,query,call)).operationId,'op');
});

test('native document observer admits only matching routes and drains each batch once',async()=>{
  const code=native('native_read.cc').split('R"JS(')[1].split(')JS"')[0];
  class Xhr extends EventTarget {
    open(method,url){this.responseURL=url;}
    send(){this.status=200;this.readyState=4;this.response='{}';this.dispatchEvent(new Event('readystatechange'));}
  }
  const page={location:new URL('https://www.xiaohongshu.com/search_result'),XMLHttpRequest:Xhr,
    fetch:async()=>new Response('{}'),URL,Request,URLSearchParams,TextDecoder};
  page.window=page;
  runInNewContext(code,page);
  for(const host of ['edith.xiaohongshu.com','example.org']){
    const xhr=new Xhr();
    xhr.open('POST','https://'+host+'/api/sns/web/v1/search/notes');
    xhr.send('{"page":1}');
  }
  const batch=page.__ecomReadBatch();
  assert.equal(batch.events.length,1);
  assert.equal(batch.events[0].postData,'{"page":1}');
  assert.equal(page.__ecomReadBatch().events.length,0);
});

test('overview retains response fields and rejects mismatched periods or missing data',()=>{
  const period={startDate:'2026-12-01',endDate:'2026-12-02',mode:'daily'};
  const chart={success:true,errorCode:1000000,result:[{statDate:period.startDate,extra:{n:3}}]};
  const data={chart,overview:{...chart,result:{}},banner:'2026-12-01 ~ 2026-12-02',
    cards:['goods_visit_uv','goods_visit_pv','goods_like_uv','goods_visit_num','pay_money','pay_order_num','pay_uv','pay_cvr']
      .map(id=>({id,png:'',sourceValue:'1'}))};
  const result=projectOverview(period,data,()=>null);
  assert.equal(result.businessStatus,'partial');
  assert.equal(result.trendComplete,false);
  assert.equal(result.responses.chart,chart);
  assert.equal(result.trend[0].extra.n,3);
  assert.throws(()=>projectOverview(period,{...data,banner:'2026-12-02'}),{code:'PDD_PERIOD_MISMATCH'});
  assert.throws(()=>projectOverview(period,{...data,chart:null}),{code:'PDD_OVERVIEW_REJECTED'});
});

test('browser product scripts return exact item and date-bound responses',async()=>{
  const [item,overview]=[...native('product_read.h').matchAll(/R"JS\(([\s\S]*?)\)JS"/g)].map(m=>m[1]);
  const itemId='123456';
  const location=new URL('https://item.taobao.com/item.htm?id='+itemId);
  const res={item:{itemId,images:['a']}};
  const description='{"ret":["SUCCESS"]}';
  const request={url:'https://h5api.m.taobao.com/h5/mtop.taobao.detail.getdesc/7.0/?data='+encodeURIComponent(JSON.stringify({itemId})),body:description};
  const context={URL,URLSearchParams,location,document:{body:{innerText:''},querySelector:()=>null},
    window:{__ICE_APP_CONTEXT__:{loaderData:{home:{data:{res}}}},__ecomReadBatch:()=>({events:[request]})}};
  const run=runInNewContext(item,context);
  assert.equal((await run({itemId})).description,description);
  assert.equal((await run({itemId:'123'})).errorCode,'ITEM_ID_MISMATCH');
  context.document.body.innerText='安全验证';
  assert.equal((await run({itemId})).errorCode,'TAOBAO_VERIFICATION_REQUIRED');
  context.document.body.innerText='请求过于频繁';
  assert.equal((await run({itemId})).errorCode,'RATE_LIMITED');
  const date='2026-12-13';
  const cards=['goods_visit_uv','goods_visit_pv','goods_like_uv','goods_visit_num','pay_money','pay_order_num','pay_uv','pay_cvr']
    .map(id=>({dataset:{trackingClickViewid:id},getBoundingClientRect:()=>({height:24}),firstElementChild:{innerText:'label'},
      querySelector:()=>({textContent:'1',getBoundingClientRect:()=>({height:20,width:60})})}));
  const chart={success:true,errorCode:1000000,result:{todayData:{guv:1,gpv:1,vstGoodsCnt:1},todayList:[{statHr:'00',guv:1}]}};
  const period={startDate:date,endDate:date,mode:'realtime'};
  const readOverview=runInNewContext(overview,{URL,location:new URL('https://mms.pinduoduo.com/sycm/goods_effect'),
    window:{__ecomReadBatch:()=>({events:[{method:'POST',url:'https://mms.pinduoduo.com/sydney/api/goodsDataShow/queryGoodsPageOverviewForMms',body:JSON.stringify(chart)}]})},
    getComputedStyle:()=>({fontSize:'20px'}),document:{body:{innerText:'商品概况'},fonts:{ready:Promise.resolve()},
      querySelectorAll:q=>q.includes('rightWrapper')?[{innerText:'统计时间 '+date,getBoundingClientRect:()=>({height:22})}]:cards,
      createElement:()=>({getContext:()=>({scale(){},fillRect(){},fillText(){}}),toDataURL:()=>'data:image/png;base64,AA=='})}});
  const data=await readOverview(period);
  data.cards[2].sourceValue='--';
  const result=projectOverview(period,data,()=> '1');
  assert.equal(result.businessStatus,'success');
  assert.equal(result.summary.goodsFavCnt.displayValue,'--');
});

test('Taobao callback reader preserves site behavior and ignores unrelated scripts',()=>{
  const code=native('native_read.cc').split('R"JS(')[1].split(')JS"')[0];
  let onMutation,seen;
  class MutationObserver{
    constructor(fn){onMutation=fn;}
    observe(){}
  }
  class Xhr{}
  const page={location:new URL('https://detail.tmall.com/item.htm?id=123'),XMLHttpRequest:Xhr,
    document:{},MutationObserver,URL,Request,URLSearchParams,TextDecoder,mtopjsonp22:x=>{seen=x;}};
  page.window=page;
  const original=page.mtopjsonp22;
  runInNewContext(code,page);
  const script=host=>({localName:'script',src:'https://'+host+'/h5/mtop.taobao.detail.getdesc/7.0/?callback=mtopjsonp22'});
  onMutation([{addedNodes:[script('other.example')]}]);
  assert.equal(page.mtopjsonp22,original);
  onMutation([{addedNodes:[script('h5api.m.taobao.com')]}]);
  const payload={ret:['SUCCESS']};
  page.mtopjsonp22(payload);
  assert.equal(seen,payload);
  assert.equal(page.mtopjsonp22,original);
  assert.deepEqual(JSON.parse(page.__ecomReadBatch().events[0].body),payload);
});

test('the shipped XHS script stops before a click even on a plain security page',()=>{
  const source=native('xhs_research_session.cc').split('R"JS(')[1].split(')JS"')[0];
  for (const [text,state] of [['安全限制','access-restricted'],['访问受限','access-restricted'],
    ['请求过于频繁','rate-limited'],['请完成验证','verification-required']]) {
    const run=runInNewContext(source,{document:{title:'',body:{innerText:text}},
      location:{origin:'https://www.xiaohongshu.com'}});
    assert.equal(run({action:'search-filter'}).state,state);
  }
  const id='0123456789abcdef01234567';
  const note={noteId:id,desc:'原文',imageList:[{index:1},{index:2}]};
  const run=runInNewContext(source,{document:{title:'',body:{innerText:''},querySelectorAll:()=>[]},
    location:{origin:'https://www.xiaohongshu.com',pathname:'/explore/'+id},
    window:{__INITIAL_STATE__:{note:{noteDetailMap:{[id]:{note}}}}}});
  assert.equal(run({action:'note-data',id}).note,note);
});

test('managed read paths do not create a mirror or close the original tab on failure',()=>{
  const page=native('page_read.h');
  assert.doesNotMatch(page,/WebContents::Create\(|ClosePage\(|NEW_BACKGROUND_TAB/);
  assert.match(page,/ManagedReadPage/);
  const service=native('shop_container_service.cc');
  const open=service.slice(service.indexOf('  base::DictValue OpenTask('),service.indexOf('  void ProbeTaskLogin('));
  assert.ok(open.indexOf('make_unique<NativeRead>')>=0);
  assert.ok(open.indexOf('make_unique<NativeRead>')<open.indexOf('LoadURL('));
  assert.equal(open.match(/LoadURL\(/g).length,1);
  assert.ok(open.indexOf('if (defer)')<open.indexOf('LoadURL('));
});
