import test from 'node:test';
import assert from 'node:assert/strict';
import {awaitIdle,checkFocusMethod,guardInput} from '../lib/browser/input-yield.mjs';
import {taskPayload} from '../lib/browser/task.mjs';

test('activity preferences accept only bounded ordered integer delays',()=>{
  const parse = values=>taskPayload('task input-delays',{'params-json':JSON.stringify(values)});
  const valid={leaveMs:100,motionMs:3000,interactionMs:30000};
  assert.deepEqual(parse(valid),{method:'task.input-delays',...valid});
  for(const patch of [{leaveMs:99},{interactionMs:30001},{motionMs:99},{motionMs:100.5},
    {interactionMs:2999},{extra:true},{motionMs:undefined}])
    assert.throws(()=>parse({...valid,...patch}),{code:'INVALID_ARGUMENT'});
});

test('motion extends a hold, departure shortens it and only one action runs', async () => {
  let clock=0, calls=0;
  const updates=[3000,3000,500,250,0];
  await awaitIdle(async()=>({yieldMs:updates.shift(),inputRevision:0}),
    {now:()=>clock,delay:async ms=>{clock+=ms}}).then(()=>calls++);
  assert.equal(clock,1000);
  assert.equal(calls,1);
});

test('a pause, changed page, user edit and prolonged activity cannot silently resume', async () => {
  for(const [patch,code] of [[{state:'human'},'CDP_TASK_PAUSED'],[{panelState:'waiting'},'CDP_TASK_PAUSED'],
    [{inputRevision:3},'TASK_INPUT_CHANGED'],[{tabId:2},'TASK_INPUT_CHANGED'],[{containerId:'b'},'TASK_INPUT_CHANGED']]){
    const state={state:'agent',tabId:1,containerId:'a',inputRevision:2,yieldMs:500};
    await assert.rejects(awaitIdle(async()=>({...state}),{delay:async()=>Object.assign(state,patch,{yieldMs:0})}),{code,executed:false});
  }
  await assert.rejects(awaitIdle(async()=>({yieldMs:3000}),{limit:0}),{code:'TASK_YIELDING'});
  let revision=0;
  const control=guardInput(async()=>({inputRevision:revision++}));
  await control();
  await assert.rejects(control(),{code:'TASK_INPUT_CHANGED'});
});

test('window choice and explicit focus protection',()=>{
  const open=id=>taskPayload('task open',{container:'a',url:'https://example.org','window-id':id});
  assert.equal(open('4').windowId,4);
  assert.equal(open(undefined).windowId,undefined);
  for(const id of ['0','-1','1.2','9999999999'])assert.throws(()=>open(id));
  for(const method of ['Page.bringToFront','Target.activateTarget','Browser.setWindowBounds','Target.createTarget'])
    assert.throws(()=>checkFocusMethod(method,{}),{code:'FOCUS_PROTECTED'});
  checkFocusMethod('Target.createTarget',{background:true});
});
