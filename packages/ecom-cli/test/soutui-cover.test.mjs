import test from 'node:test'
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {parse} from '../lib/cli.mjs'
import {coverPage,compareCover} from '../lib/actions/qianniu/soutui-cover.mjs'

const args=['--instance','i','--container','c','--task-id','task','--item-id','123456789','--shop-name','s','--video',resolve('film.mp4')]
const image=['--cover',resolve('poster.png')]
test('only explicit image uploads; handoff needs a target too',()=>{
  const apply=['soutui','cover',...args]
  const verify=['soutui','verify',...args,'--plan',resolve('plan.json')]
  assert.throws(()=>parse([...apply,...image]),/yes/)
  assert.throws(()=>parse([...apply,'--yes']),/cover/)
  assert.throws(()=>parse([...verify,'--defer']),/cover/)
  assert.throws(()=>parse([...apply,'--cover','bad.jpg','--yes']),/cover/)
  assert.doesNotThrow(()=>parse([...apply,...image,'--yes']))
  assert.doesNotThrow(()=>parse([...verify,...image,'--defer']))
})
test('preview identity, not availability, controls handoff',()=>{
  const target={digest:'sha',rgb:Buffer.alloc(36*48*3,152)}
  const sample={width:300,height:400,pixels:Array(target.rgb.length).fill(155)}
  assert.equal(compareCover(target,sample).matched,true)
  for(const other of [null,{}, {...sample,width:301},{...sample,pixels:sample.pixels.map((v,i)=>i<500?210:v)}])
    assert.equal(compareCover(target,other).matched,false)
})
test('the cover editor never selects a generic video field or a publish button',async()=>{
  const field={files:[],accept:'video/mp4'}
  const scope={querySelectorAll:()=>[field]}
  const selected={getClientRects:()=>[1],closest:()=>scope}
  let clicked=false
  const external={click(){clicked=true},innerText:'确认'}
  globalThis.document={querySelectorAll:q=>q.startsWith('img')?[selected]:q==='button'?[external]:[]}
  globalThis.getComputedStyle=()=>({visibility:'visible'})
  try{
    assert.equal(await coverPage({step:'cover-file'}),null)
    field.accept='image/png'
    assert.equal(await coverPage({step:'cover-file'}),field)
    field.files=[{}]
    assert.equal(await coverPage({step:'cover-file'}),null)
    await coverPage({step:'apply'})
    assert.equal(clicked,false)
  }finally{delete globalThis.document;delete globalThis.getComputedStyle}
})
