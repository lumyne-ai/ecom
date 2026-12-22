import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {parse} from '../lib/cli.mjs';
import {compassPeriod,summaryQuery,readSummary} from '../lib/data/douyin/compass.mjs';
import {assertTarget,blocked,collect} from '../lib/data/douyin/compass-task.mjs';

const at=Date.parse('2026-03-01T16:00:00Z');
const date=opts=>compassPeriod({container:'sample',...opts},at);
test('Compass CLI defaults to seven complete Shanghai days and rejects partial filters',()=>{
  const {options}=parse(['douyin','compass','overview','--container','sample','--json']);
  assert.deepEqual(compassPeriod(options,at),{period:'7d',start:'2026-02-23',end:'2026-03-01',
    dateType:21,timeZone:'Asia/Shanghai'});
  for (const [period,type,start] of [['1d',20,'2026-03-01'],['30d',23,'2026-01-31'],['realtime',1,'2026-03-02']]) {
    const q=date({period});
    assert.equal(q.dateType,type);
    assert.equal(q.start,start);
  }
  assert.throws(()=>parse(['douyin','compass','overview','--container','example','--keyword','x']),{code:'INVALID_ARGUMENT'});
  assert.throws(()=>date({'task-id':'../another'}),{code:'INVALID_ARGUMENT'});
});
test('custom period is inclusive, calendar-valid, ordered and at most 31 completed days',()=>{
  const custom=(start,end,period)=>date({'start-date':start,'end-date':end,period});
  assert.equal(custom('2026-01-01','2026-01-31').dateType,999);
  for (const args of [['2026-01-01','2026-02-01'],['2026-02-29','2026-03-01'],['2026-03-02','2026-03-02'],
    ['2026-02-01'],['2026-01-02','2026-01-01'],['2026-01-01','2026-01-01','7d']])
    assert.throws(()=>custom(...args),{code:'INVALID_ARGUMENT'});
});
test('one shop-wide request covers all 48 metrics for each period', async()=>{
  for (const period of [date(),date({period:'30d'}),date({period:'1d'}),date({period:'realtime'}),
    date({'start-date':'2026-01-01','end-date':'2026-01-07'})]) {
    let calls=0;
    const out=await readSummary(period,async job=>{
      assert.equal(++calls,1);
      assert.equal(job.key,'overview/0');
      assert.equal(job.params.operate_type,0);
      assert.equal(job.params.terminal_code,'all');
      assert.equal(job.params.date_type,period.dateType);
      const codes=job.params.index_selected.split(',');
      assert.equal(codes.length,48);
      assert.equal(new Set(codes).size,48);
      const row=Object.fromEntries(codes.map(k=>[k,{index_value:{value:{value:0}}}]));
      return {body:{st:0,data:{module_data:{homepage_core_index:{compass_general_multi_index_card_value:{data:[row]}}}}}};
    });
    assert.equal(calls,1);
    assert.equal(out.coverage.complete,true);
    assert.deepEqual(Object.keys(out.responses),['overview/0']);
  }
});
test('retain zero, empty fields, future fields and missing metrics without extra requests',async()=>{
  const body={st:0,data:{future:'ok',module_data:{homepage_core_index:{compass_general_multi_index_card_value:{
    data:[{income_amt:{index_value:{value:{value:0}}},pay_amt:{index_value:{value:{unit:6}}}}]}}}}};
  const out=await readSummary(date(),async()=>({body}));
  assert.equal(out.responses['overview/0'].body.data.future,'ok');
  assert.deepEqual(out.coverage.noValue['overview/0'],['pay_amt']);
  assert.equal(out.coverage.missing['overview/0'].length,46);
  assert.equal(out.coverage.complete,false);
});
const bind={taskId:'task',tabId:8,targetId:'target',instanceId:'instance',containerId:'shop'};
const active={...bind,waitStatus:'matched',tabOpen:true,state:'agent',panelState:'running'};
test('takeover, tab replacement, switched instance, container or task forbid reading',()=>{
  for (const key of Object.keys(active).filter(key=>key!=='waitStatus')) assert.throws(()=>assertTarget({...active,[key]:null},bind),{code:'TASK_STATE_CHANGED'});
  assert.equal(blocked(401),'AUTH_REQUIRED');
  assert.equal(blocked(403,'安全验证'),'VERIFICATION_REQUIRED');
  assert.equal(blocked(403),'ACCESS_RESTRICTED');
  assert.equal(blocked(429),'RATE_LIMITED');
});
test('pause on throttle, check shop on handback and never re-fetch a saved summary',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'compass-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const job=summaryQuery(date());
  let shop='example',sent=0,pending=true;
  const run=async (method,{expression})=>{
    assert.equal(method,'Runtime.evaluate');
    const action=expression.split('})("').at(-1).split('"')[0];
    if (action==='get' && pending) {
      pending=false;
      return {result:{value:{pending:true}}};
    }
    const value=action==='get' ? {status:++sent===1?429:200,body:{st:0,data:{module_data:{},number:sent,token:'private'}}} : {shop};
    return {result:{value}};
  };
  let busy=true;
  const invoke=()=>collect(run,async()=>{
    if (busy) { busy=false; return {...active,busy:true}; }
    return active;
  },bind,date(),dir,read=>read(job));
  await assert.rejects(invoke(),{code:'RATE_LIMITED'});
  assert.equal(sent,1);
  shop='other';
  await assert.rejects(invoke(),{code:'COMPASS_SHOP_CHANGED'});
  assert.equal(sent,1);
  shop='example';
  const response=await invoke();
  assert.equal(response.path,'/compass_api/shop/common/homepage/core_index_v3');
  assert.equal(response.body.data.token,'[REDACTED]');
  assert.deepEqual(await invoke(),response);
  assert.equal(sent,2);
});
