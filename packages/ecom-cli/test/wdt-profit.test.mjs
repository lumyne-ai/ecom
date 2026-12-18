import test from 'node:test';
import assert from 'node:assert/strict';
import {readDataRoute} from '../lib/data/managed-routes.mjs';
import {parse} from '../lib/cli.mjs';

const operation='data.wangdiantong-refunds';
const period={applyTimeBegin:'2026-12-01 00:00:00',applyTimeEnd:'2026-12-01 23:59:59'};
const options={operation,container:'fixture','shop-id':'7','params-json':JSON.stringify(period)};
const deps = (rows, overrides={}) => ({
  discover:()=>({}),
  request:async()=>({data:{success:true,errorCode:200,data:{
    currentPage:1,pageSize:50,totalCount:rows.length,totalPage:Math.ceil(rows.length/50),
    data:rows,...overrides,
  }}}),
});
const refund={shopId:7,refundNo:'R1',platformStatus:5,actualRefundAmount:'12.00',
  settlementTime:'2026-12-03 10:00:00',receiverAddress:'private',
  tradeRefundItemVOList:[{id:'I1',oid:'O1',stockinNum:0,defectStockinNum:1,remark:'private'}],
  refundApiItemVOList:[{srcOid:'O1',apiSpuId:'100000000000000001',buyerPhone:'private'}]};

test('signed ERP refund read separates settlement, stock-in and platform items',async()=>{
  assert.equal(parse(['data','read','--operation',operation,'--container','fixture','--shop-id','7',
    '--params-json',options['params-json']]).options['shop-id'],'7');
  const {data}=await readDataRoute(options,deps([refund,{shopId:'8',refundNo:'private'}]));
  assert.equal(data.pagination.returned,2);
  assert.equal(data.pagination.matched,1);
  const [row]=data.refunds;
  assert.equal(row.actualRefundAmount,'12.00');
  assert.equal(row.settlementTime,refund.settlementTime);
  assert.equal(row.tradeRefundItemVOList[0].stockinNum,0);
  assert.equal(row.refundApiItemVOList[0].apiSpuId,'100000000000000001');
  assert.ok(!JSON.stringify(data).includes('private'));
});

test('empty matched page is not end of ERP pagination',async()=>{
  const {data}=await readDataRoute({...options,'params-json':JSON.stringify({...period,pageSize:1})},
    deps([{shopId:'8'}],{pageSize:1,totalCount:2,totalPage:2}));
  assert.equal(data.pagination.hasMore,true);
  assert.deepEqual(data.refunds,[]);
});

test('invalid time, missing shop, duplicate refund, malformed or incomplete pages fail closed',async()=>{
  for(const patch of [{'shop-id':''},{'params-json':JSON.stringify({...period,applyTimeEnd:'2026-02-30 00:00:00'})}])
    await assert.rejects(readDataRoute({...options,...patch},deps([])),{code:'INVALID_ARGUMENT'});
  for(const stub of [deps([refund,refund]),deps([refund],{totalCount:2}),
    deps([{...refund,tidList:[{buyer:'private'}]}]),deps([{...refund,shopId:null}])])
    await assert.rejects(readDataRoute(options,stub),{code:'BUSINESS_RESPONSE_INVALID'});
});

test('order-level waybills remain separate from item measurements',async()=>{
  const {data}=await readDataRoute({operation:'data.wangdiantong-orders',container:'fixture',
    'params-json':JSON.stringify({payTimeBegin:period.applyTimeBegin,payTimeEnd:period.applyTimeEnd})},
    deps([{tradeId:'T',logisticsNoInfoList:[{logisticsNo:'L1',phone:'private'},{logisticsNo:'L2'}],
      orderItemList:[{id:'I',weight:'0.30',volume:0,goodsCost:'2.30'}]}]));
  const [order]=data.orders;
  assert.deepEqual(order.logisticsNoInfoList.map(x=>x.logisticsNo),['L1','L2']);
  assert.equal(order.items[0].weight,'0.30');
  assert.equal(order.items[0].volume,0);
  assert.equal(order.items[0].logisticsNo,null);
  assert.ok(!JSON.stringify(data).includes('private'));
});
