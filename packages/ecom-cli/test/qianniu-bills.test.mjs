import test from 'node:test';
import assert from 'node:assert/strict';
import {readDataRoute,validateDataDefinition,dataRoutes} from '../lib/data/managed-routes.mjs';
import {billCatalog,billDetail} from '../lib/data/taobao/qianniu-bills.mjs';

const codes = {billCode:'settle_common',bizCode:'jcrjf',subBizCode:'ptjyrjfwf'};
const params = {...codes,billDirection:'EXPENSE',billCycleFrom:'2026-12-01',billCycleTo:'2026-12-02',pageNo:2};
const row = {...codes,billCycle:'20261201',bizNo:'B1',tradeId:'9007199254740993123',
  deductAmount:'0.01',refundAmountAdd:'0.00',userNick:'private',alipayAccountAdd:'private',remark:'private'};
const content = {data:[row],curPage:1,count:0,hasNext:true,pageSize:10};
function read(query=params,page=content,operation=billDetail) {
  return readDataRoute({operation,container:'fixture','params-json':JSON.stringify(query)},{
    discover:()=>({}),request:async(_connection,_options,id,actual,_hash,_route,envelope)=>{
      assert.equal(id,operation);
      assert.deepEqual(actual,query);
      assert.equal(envelope.protocol,2);
      return {data:{success:true,content:page}};
    },
  });
}

test('bill pages retain exact amounts and distinguish requested page from unreliable count and echo',async()=>{
  const {data}=await read();
  assert.deepEqual(data.pagination,{pageNo:2,curPage:1,count:0,hasNext:true,pageSize:10,returned:1});
  assert.equal(data.rows[0].tradeId,row.tradeId);
  assert.equal(data.rows[0].refundAmountAdd,'0.00');
  assert.equal(data.omittedFieldCount,3);
  assert.ok(!JSON.stringify(data).includes('private'));
  assert.equal((await read(params,{...content,data:[],hasNext:false})).data.rows.length,0);
});

test('wrong date, direction, page, scope and invalid continuation fail',async()=>{
  for (const patch of [{billDirection:'OTHER'},{billCycleFrom:'2026-02-30'},{pageNo:0},{billCode:'x/y'}])
    await assert.rejects(read({...params,...patch}),{code:'INVALID_ARGUMENT'});
  for (const patch of [{data:[]},{curPage:3},{data:[{...row,billCycle:'20261101'}]},
    {data:[{...row,bizCode:'other'}]},{hasNext:'false'}])
    await assert.rejects(read(params,{...content,...patch}),{code:'BUSINESS_RESPONSE_INVALID'});
});

test('catalog contains only business names and codes',async()=>{
  const {data}=await read({billDirection:'INCOME'},{billTypeTreeVO:[
    {code:'goods_income',name:'货款收入',extra:'private',child:[{code:'biz',name:'交易货款',child:null}]},
  ]},billCatalog);
  assert.equal(data.billTypeTreeVO[0].child[0].code,'biz');
  assert.ok(!JSON.stringify(data).includes('private'));
});

test('nested fields require an existing signed POST object without fixed field collisions',()=>{
  const route=dataRoutes().operations.find(x=>x.id===billDetail);
  assert.equal(route.fields.billCode.parent,'searchCondition');
  for (const body of [{},{searchCondition:[]},{searchCondition:{billCode:'fixed'}}])
    assert.throws(()=>validateDataDefinition({...route,body}),{code:'DATA_ROUTE_INVALID'});
});
