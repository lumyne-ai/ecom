import test from 'node:test';
import assert from 'node:assert/strict';
import {taskRecovery} from '../lib/browser/session.mjs';
import {skuSelection} from '../lib/data/taobao/sku-selection.mjs';

const taskId = '12345678-1234-1234-1234-123456789012';
test('only actionable gates request takeover, including on legacy waiting receipts',()=>{
  const recover=(code,taskState='waiting')=>taskRecovery({taskId,taskState},'instance',code);
  for(const code of ['PAGE_TARGET_UNAVAILABLE','PAGE_NOT_READY','TASK_STATE_CHANGED',
    'RATE_LIMITED','ACCESS_RESTRICTED','SKU_NOT_FOUND','MEDIA_NOT_FOUND']) {
    for(const state of ['failed','waiting','inspect']) {
      const r=recover(code,state);
      assert.equal(r.taskId,taskId);
      assert.equal(r.taskState,state);
      assert.equal(r.takeoverRequired,false);
      assert.doesNotMatch(r.action,/take over/i);
    }
  }
  assert.match(recover('TAOBAO_LOGIN_REQUIRED').action,/sign in/);
  assert.match(recover('VERIFICATION_REQUIRED').action,/security check/);
  assert.equal(recover('PDD_VERIFICATION_REQUIRED').takeoverRequired,true);
  assert.equal(recover('VERIFICATION_REQUIRED','human').takeoverRequired,false);
  assert.equal(taskRecovery({},'instance','AUTH_REQUIRED'),undefined);
});

test('SKU price requires exact DOM evidence as well as an item and SKU match',()=>{
  const requested={skuId:'2',options:[{vid:'3'},{vid:'4'}]};
  const page={itemId:'1',skuId:'2',selectedVids:['4','3'],disabledVids:[]};
  const check=patch=>skuSelection('1',requested,{...page,...patch});
  assert.equal(check({}),'confirmed');
  assert.equal(check({skuId:null,selectedVids:[],disabledVids:['3']}),'disabled');
  for(const patch of [{skuId:null},{selectedVids:[]},{selectedVids:['3']},
    {selectedVids:['3','3']},{selectedVids:['4','5']},{selectedVids:['3','4','5']}])
    assert.equal(check(patch),'unconfirmed');
  assert.equal(skuSelection('1',requested,undefined),'unconfirmed');
  for(const patch of [{itemId:'9'},{skuId:'9'}])
    assert.throws(()=>check(patch),{code:'PAGE_TARGET_UNAVAILABLE'});
});
