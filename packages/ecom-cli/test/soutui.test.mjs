import test from 'node:test'
import assert from 'node:assert/strict'
import {parse} from '../lib/cli.mjs'
import {copyPlan,compare,pageState,validate} from '../lib/actions/qianniu/soutui.mjs'
const id='123456789',o={'item-id':id,'task-id':'task',instance:'i',container:'c','shop-name':'s'}
test('seller writes require opt-in and offer no publish',()=>{
 for(const step of ['ai','upload','fill'])assert.throws(()=>validate(step,o),/yes/)
 assert.throws(()=>parse(['soutui','submit']))
 assert.throws(()=>validate('open',{...o,'item-id':'123,456'}))
 assert.throws(()=>parse(['soutui','inspect','--yes']))
})
test('UTF16 bounds, cover and exact copy',()=>{
 const p=copyPlan({title:'兔'.repeat(20),body:'试'.repeat(10)})
 for(const title of [p.title+'兔','🐰'.repeat(11),''])assert.throws(()=>copyPlan({...p,title}))
 for(const body of ['a','b'.repeat(1001),'test\nnext paragraph'])assert.throws(()=>copyPlan({...p,body}))
 const s={...p,uploaded:true,cover:true,confirmEnabled:true}
 assert.ok(compare(s,p))
 for(const k of Object.keys(s))assert.ok(!compare({...s,[k]:null},p))
})
test('bind the shop and product column, never a material ID',()=>{
 const entry='https://example.org/center',opts={entry,shop:'s',id}
 globalThis.location=new URL(entry+'?tab=recommend')
 const row={innerText:'Product\n商品ID\n'+id+'\nID\n456789123',getClientRects:()=>[1],querySelectorAll:()=>[]}
 globalThis.document={body:{innerText:'搜推素材'},querySelector:()=>({value:id}),querySelectorAll:s=>s==='tr'?[row]:s.includes('shopName')?[{innerText:'s',getClientRects:()=>[1]}]:[]}
 try{
 const s=pageState(opts)
 assert.equal(s.slots,0)
 assert.deepEqual(s.materialIds,['456789123'])
 assert.ok(pageState({...opts,shop:'wrong'}).error)
 row.innerText='商品ID\n456789123\nID\n'+id
 assert.equal(pageState(opts).matched,false)
 }finally{delete globalThis.document;delete globalThis.location}
})
