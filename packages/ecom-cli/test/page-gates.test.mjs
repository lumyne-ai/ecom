import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {taskRecovery} from '../lib/browser/session.mjs';
import {skuSelection} from '../lib/data/taobao/sku-selection.mjs';

const source=readFileSync(new URL('../../../browser/ecom/page_read.h',import.meta.url),'utf8');
const gate=source.split('  void Poll() {')[1].split('uR"JS(')[1].split(')JS"')[0];
const read=source.split('constexpr char16_t kRead[] = uR"JS(')[1].split(')JS"')[0];
const document={title:'Product',querySelector:()=>null,body:{innerText:'Product'}};

test('real isolated-world check distinguishes a challenge from limits and a normal page',()=>{
  for (const [title,expected] of [['请完成验证','VERIFICATION_REQUIRED'],['操作过于频繁','RATE_LIMITED'],
    ['访问受限','ACCESS_RESTRICTED'],['Product','clear']]) {
    const code=runInNewContext(gate,{document:{...document,title}});
    assert.equal(code,expected);
    const result=taskRecovery({taskId:'12345678-1234-1234-1234-123456789012',taskState:'waiting'},'instance',code);
    assert.equal(result.takeoverRequired,expected==='VERIFICATION_REQUIRED');
  }
});

test('item snapshot separates removed and disabled SKU from selected option',()=>{
  for(const disabled of [true,false]){
    const option={dataset:{vid:'3',disabled:String(disabled)},classList:disabled?[]:['selected--xyz'],
      getClientRects:()=>[{}],getAttribute:()=>null};
    const querySelectorAll=selector=>selector==='[data-vid]'?[option]:[];
    const location={hostname:'detail.tmall.com',pathname:'/item.htm',search:disabled?'?id=1':'?id=1&skuId=2'};
    const page=JSON.parse(runInNewContext(read,{URLSearchParams,document:{...document,querySelectorAll},location}));
    assert.equal(skuSelection('1',{skuId:'2',options:[{vid:'3'}]},page.itemSelection),disabled?'disabled':'confirmed');
  }
});
