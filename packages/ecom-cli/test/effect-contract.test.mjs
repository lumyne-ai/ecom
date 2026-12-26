import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const {commandContracts: contracts} = JSON.parse(readFileSync(new URL('../capabilities.json',import.meta.url)));

test('discovery v1 classifies local access without hiding external actions', () => {
  const allowed = new Set(['none','local-write','package-and-skill-update']);
  for (const [name,contract] of Object.entries(contracts)) {
    assert.ok(allowed.has(contract.sideEffects),name);
    for (const option of Object.values(contract.options)) {
      assert.ok(['string','boolean'].includes(option.type),name);
    }
    if (contract.operationEffect && contract.operationEffect !== 'read') {
      assert.equal(contract.sideEffects,'local-write',name);
      assert.ok(contract.authorization,name);
    }
  }
  for (const name of [...['category','title','attributes','media','sku','pricing','save'].map(action => 'listing '+action),
    'task dialog-respond','task click','task fill','task query',
    ...['item-roi','item-report','item-overall'].flatMap(type =>
      ['create','read','cleanup'].map(action => 'sycm '+type+' '+action)),
    'xhs note prepare','xhs note submit','xhs note upload','xhs note fill']) {
    assert.equal(contracts[name].operationEffect,'external-write',name);
    assert.equal(contracts[name].externalSideEffects,'external-write',name);
  }
  assert.equal(contracts['cdp call'].externalSideEffects,'external-write');
  assert.equal(contracts['shops open'].externalSideEffects,'navigation');
  assert.equal(contracts['tabs discard'].operationEffect,'page-discard');
  assert.equal(contracts['memory auto set'].operationEffect,'browser-settings');
});

test('numeric argv and login recovery retain their semantic contracts', () => {
  const pages = contracts['taobao qianniu-products'].options['--pages'];
  assert.equal(pages.valueType,'integer');
  assert.deepEqual([pages.minimum,pages.maximum],[1,40]);
  for (const name of ['pinduoduo product-overview','taobao qianniu-products']) {
    assert.equal(contracts[name].operationEffect,'read');
    assert.equal(contracts[name].externalSideEffects,'may-submit-login');
  }
  assert.equal(contracts['xhs auth status'].sideEffects,'none');
});
