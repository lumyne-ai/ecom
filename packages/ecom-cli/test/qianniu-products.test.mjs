import test from 'node:test';
import assert from 'node:assert/strict';
import {parse} from '../lib/cli.mjs';
import {validateQianniuProductResult} from '../lib/data/taobao/qianniu-products.mjs';

const input={maxPages:1,all:false,ids:['12345678']};
const item={itemId:'12345678',title:'示例商品',createdAt:'2024-03-06 07:00',
  publishedAt:'2026-12-02 11:05',stock:0,status:'出售中'};
function result() {
  const response={
    endpoint:'https://h5api.m.taobao.com/h5/mtop.taobao.sell.pc.manage.async/1.0/',
    httpStatus:200,
    body:{ret:['SUCCESS::调用成功'],data:{result:{success:true,data:{
      pagination:{current:1,total:1},
      table:{dataSource:[{itemId:item.itemId,catId:213002,
        newPlatformField:{values:[null,0,false,'']}}],column:[{name:'startDate_m'}]},
    }}}},
  };
  return {containerId:'shop-1',visibleTabsCreated:false,closeRequested:false,taskId:'t',taskState:'completed',
    pagination:{pages:1,total:1,pageSize:20,complete:true},
    pages:[{page:1,hasPublishedAt:true,items:[{...item}],response}]};
}

test('Qianniu keeps unprojected fields and verifies full body alignment',()=>{
  const match=result();
  const validated=validateQianniuProductResult(match,'shop-1',input);
  assert.deepEqual(validated.pages[0].response,match.pages[0].response);
  const raw=match.pages[0].response.body.data.result.data;
  assert.equal(raw.table.dataSource[0].catId,213002);
  assert.deepEqual(raw.table.dataSource[0].newPlatformField.values,[null,0,false,'']);
  raw.table.dataSource[0].itemId='87654321';
  assert.throws(()=>validateQianniuProductResult(match,'shop-1',input),{code:'PROTOCOL_MISMATCH'});
  delete match.pages[0].response;
  assert.throws(()=>validateQianniuProductResult(match,'shop-1',input),{code:'PROTOCOL_MISMATCH'});
});

test('Qianniu also validates the complete initial render envelope',()=>{
  const match=result();
  const { response }=match.pages[0];
  response.endpoint=response.endpoint.replace('.async/','.render/');
  const { table, pagination }=response.body.data.result.data;
  response.body.data.result.data=[
    {name:'filter',unexpected:[1,2]}, {name:'table',...table}, {name:'pagination',...pagination},
  ];
  assert.deepEqual(validateQianniuProductResult(match,'shop-1',input).pages[0].response,response);
});

test('Qianniu output preserves distinct creation and publication fields',()=>{
  assert.deepEqual(validateQianniuProductResult(result(),'shop-1',input).pages[0].items[0],item);
  const legacy=result();
  legacy.pages[0].hasPublishedAt=false;
  legacy.pages[0].items[0].publishedAt=null;
  assert.equal(validateQianniuProductResult(legacy,'shop-1',input).pages[0].items[0].publishedAt,null);
  legacy.pages[0].items[0].publishedAt=item.createdAt;
  assert.throws(()=>validateQianniuProductResult(legacy,'shop-1',input),{code:'PROTOCOL_MISMATCH'});
});

test('Qianniu rejects visible pages, wrong containers, and incomplete rows',()=>{
  assert.throws(()=>validateQianniuProductResult({...result(),visibleTabsCreated:true},'shop-1',input),{code:'PROTOCOL_MISMATCH'});
  assert.throws(()=>validateQianniuProductResult(result(),'shop-2',input),{code:'PROTOCOL_MISMATCH'});
  const missing=result();
  missing.pages[0].items=[];
  assert.throws(()=>validateQianniuProductResult(missing,'shop-1',input),{code:'PROTOCOL_MISMATCH'});
});

test('Qianniu CLI rejects ambiguous pagination and malformed product IDs',()=>{
  const args=['taobao','qianniu-products','--container','示例店铺'];
  assert.equal(parse([...args,'--pages','2']).options.pages,'2');
  assert.throws(()=>parse([...args,'--pages','2','--all']),{code:'INVALID_ARGUMENT'});
  assert.throws(()=>parse([...args,'--pages','41']),{code:'INVALID_ARGUMENT'});
  assert.throws(()=>parse([...args,'--item-ids','12345678,']),{code:'INVALID_ARGUMENT'});
});
