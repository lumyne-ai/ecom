import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {parse,capabilities,main} from '../lib/cli.mjs';
import {workflow} from '../lib/actions/qianchuan.mjs';

const args=['--instance','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','--container','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','--account-id','1000000000000001','--plan-id','1000000000000002','--product-id','9000000000000000001','--video',path.resolve('example.mp4')];
const upload=['qianchuan','video','upload',...args,'--title','手提滤网使用演示'];
test('Qianchuan requires exact identifiers and explicit upload',async()=>{
  assert.ok(capabilities().commandContracts['qianchuan video check']);
  assert.throws(()=>parse(upload),{code:'INVALID_ARGUMENT'});
  assert.throws(()=>parse([...upload,'--yes','--yes']));
  assert.throws(()=>parse([...upload.slice(0,-1),'x'.repeat(56),'--yes']));
  assert.throws(()=>parse(['qianchuan','video','check',...args,'--yes']));
  assert.equal(parse([...upload,'--yes']).options['product-id'],'9000000000000000001');
  await assert.rejects(main([...upload,'--yes']),{code:'INVALID_ARGUMENT'});
});
const existing={materialId:'A',review:'审核通过'};
const result={materialId:'B',review:'未审核'};
const fixture=async (write,custom={})=>{
  const steps=[];
  const states={list:{ids:['A'],total:1},result:'title',readback:{ids:['B','A'],match:result,total:2},...custom};
  const run=async action=>{
    steps.push(action);
    const v=states[action]??true;
    return typeof v==='function'?v(steps):v;
  };
  const receipt=await workflow(run,async choose=>{await choose();steps.push('transfer')},write,async()=>{});
  return {receipt,steps};
};
test('read-only checks end before file selection',async()=>{
  const {receipt,steps}=await fixture(false);
  assert.ok(receipt.uploadReady);
  assert.equal(steps.at(-1),'ready');
});
test('a later-page duplicate prevents file selection',async()=>{
  const {receipt,steps}=await fixture(true,{list:s=>s.includes('next')?{total:2,ids:['A'],match:existing}:{total:2,ids:['Z']}});
  assert.equal(receipt.status,'existing');
  assert.equal(receipt.materialId,'A');
  assert.ok(!steps.includes('add'));
});
test('title when required, one attachment, verified receipt',async()=>{
  const {steps,receipt}=await fixture(true);
  assert.deepEqual(steps.slice(5),['ready','choose','transfer','uploaded','associate','result','edit','fill','saveTitle','submit','readback']);
  assert.equal(receipt.status,'added');
  assert.equal(receipt.review,'未审核');
});
test('no title dialog with new record on second page',async()=>{
  const {steps,receipt}=await fixture(true,{result:'check',readback:s=>s.includes('next')?{total:2,ids:['B'],match:result}:{total:2,ids:['A']}});
  assert.equal(receipt.materialId,'B');
  assert.ok(!steps.includes('submit'));
});
test('mismatch, user takeover, failure and ambiguous submission halt without replay',async()=>{
  for(const key of ['open','materials','list','choose','uploaded','associate','submit']){
    let hits=0;
    await assert.rejects(fixture(true,{[key]:()=>{hits++;return {error:'BLOCKED'}}}),{code:'BLOCKED'});
    assert.equal(hits,1);
  }
  let submit=0;
  await assert.rejects(fixture(true,{submit:()=>++submit,readback:()=>null}),{code:'QC_TIMEOUT'});
  assert.equal(submit,1);
});
test('single attachment confirmation is clicked once and must be verified',async()=>{
  const {steps,receipt}=await fixture(true,{result:'confirmOne'});
  assert.deepEqual(steps.slice(-3),['result','confirmOne','readback']);
  assert.equal(receipt.status,'added');
  let attempts=0;
  await assert.rejects(fixture(true,{result:'confirmOne',confirmOne:()=>{attempts++;return {error:'SELECTION_CHANGED'}}}),{code:'SELECTION_CHANGED'});
  assert.equal(attempts,1);
});
