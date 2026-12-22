import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {parse} from '../lib/cli.mjs';
import {compassPeriod,plan,readAll} from '../lib/data/douyin/compass.mjs';
import {assertTarget,blocked,collect} from '../lib/data/douyin/compass-task.mjs';

const at=Date.parse('2026-03-01T16:00:00Z');
const date=opts=>compassPeriod({container:'sample',...opts},at);
const metrics=[{name:'成交金额',code:'income_amt'},{name:'新增',code:'new_metric'}];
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
test('all metrics batched by mode, separate marginal requests, no cross product',()=>{
  const full=[...metrics,...Array.from({length:46},(_,i)=>({name:'m'+i,code:'m'+i}))];
  const jobs=plan(date(),full);
  assert.equal(jobs.length,147);
  assert.equal(new Set(jobs.map(j=>j.key)).size,147);
  assert.deepEqual(jobs.slice(0,3).map(j=>j.params.operate_type),[0,1,2]);
  assert.equal(jobs[2].params.index_selected.split(',').length,48);
  assert.ok(jobs.slice(3).every(j=>j.params.operate_type===0));
  assert.ok(jobs.every(j=>j.params.begin_date==='2026/02/23 00:00:00' && j.params.date_type===21));
  assert.equal(jobs[5].params.terminal_code,undefined);
  assert.throws(()=>plan(date(),metrics.concat(metrics)),{code:'COMPASS_METRICS_CHANGED'});
});
test('retain zero, platform empty values, future fields and missing sections separately',async()=>{
  const body={st:0,data:{future:'ok',module_data:{homepage_core_index:{compass_general_multi_index_card_value:{
    data:[{income_amt:{index_value:{value:{value:0}}},new_metric:{index_value:{value:{unit:6}}}}]}}}}};
  const out=await readAll(date(),metrics,async()=>({body}));
  assert.equal(out.responses['overview/0'].body.data.future,'ok');
  assert.deepEqual(out.coverage.noValue['overview/0'],['new_metric']);
  assert.equal(out.coverage.missing['overview/0'],undefined);
  assert.equal(out.coverage.complete,false);
  assert.deepEqual(out.coverage.missing['core_trend/income_amt'],['income_amt']);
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
test('pause immediately, keep completed results and resume only remaining GETs on the same shop',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'compass-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const jobs=plan(date(),metrics);
  let shop='example',sent=0,pending=true;
  const run=async (method,{expression})=>{
    assert.equal(method,'Runtime.evaluate');
    const action=expression.split('})("').at(-1).split('"')[0];
    if (action==='get' && pending) {
      pending=false;
      return {result:{value:{pending:true}}};
    }
    const value=action==='get' ? {status:++sent===2?429:200,body:{st:0,data:{module_data:{},number:sent,token:'private'}}} : {shop,metrics};
    return {result:{value}};
  };
  let busy=true;
  const invoke=()=>collect(run,async()=>{
    if (busy) { busy=false; return {...active,busy:true}; }
    return active;
  },bind,date(),dir,async({read})=>{
    const a=await read(jobs[0],0,3);
    assert.equal(a.body.data.number,1);
    assert.equal(a.body.data.token,'[REDACTED]');
    return {b:await read(jobs[1],1,3)};
  });
  await assert.rejects(invoke(),{code:'RATE_LIMITED'});
  assert.equal(sent,2);
  shop='other';
  await assert.rejects(invoke(),{code:'COMPASS_SHOP_CHANGED'});
  assert.equal(sent,2);
  shop='example';
  assert.equal((await invoke()).b.body.data.number,3);
  assert.equal(sent,3);
});
