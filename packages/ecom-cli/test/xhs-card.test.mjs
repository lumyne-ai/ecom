import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {runInNewContext} from 'node:vm';
import {parse} from '../lib/cli.mjs';
import {cardStep,commentResponse} from '../lib/data/xiaohongshu/card-page.mjs';
import {lookupNoteSource,rememberNoteLinks} from '../lib/data/xiaohongshu/note-links.mjs';
import {readXhsNote} from '../lib/data/xiaohongshu/note-read.mjs';

const id='123456789abcdef123456789';
const origin='https://www.xiaohongshu.com';
const keyword='example';

test('card click requires one exact visible unobstructed result and stops on platform blocks',()=>{
  let clicks=0;
  const a={href:origin+'/search_result/'+id,getClientRects:()=>[{}],scrollIntoView(){},
    getBoundingClientRect:()=>({x:0,y:0,width:10,height:10}),contains:e=>e===a,click:()=>clicks++};
  const location={origin,pathname:'/search_result',search:'?keyword=example'};
  let cards=[a];
  const document={title:'',body:{innerText:''},querySelectorAll:s=>s.startsWith('section')?cards:[],elementFromPoint:()=>a};
  const run=runInNewContext('('+cardStep.toString()+')',{document,location,URL,URLSearchParams,getComputedStyle:()=>({visibility:'visible'})});
  const input={action:'card-open',keyword,id,ids:[id]};
  for(const [title,state] of [['安全限制','access-restricted'],['请求过于频繁','rate-limited'],['安全验证','verification-required']]){
    document.title=title;
    assert.equal(run(input).state,state);
  }
  document.title='';
  for(cards of [[],[a,a],[{...a,href:origin+'/explore/'+id+'a'}],[{...a,href:'https://example.org/explore/'+id}]]){
    assert.equal(run(input).state,'card-unavailable');
  }
  cards=[a];
  assert.equal(clicks,0);
  assert.equal(run(input).state,'advanced');
  location.pathname='/explore/'+id;
  assert.equal(run(input).state,'already-open');
  assert.equal(clicks,1);
});

test('do not return a preview or the wrong note before full media arrives',()=>{
  const note={noteId:id,desc:'',imageList:[{}]};
  const run=runInNewContext('('+cardStep.toString()+')',{
    location:{origin,pathname:'/explore/'+id},getComputedStyle:()=>({visibility:'visible'}),
    document:{title:'',querySelectorAll:()=>[],querySelector:()=>({getClientRects:()=>[{}]})},
    window:{__INITIAL_STATE__:{note:{noteDetailMap:{[id]:{note}}}}}});
  const input={action:'note-data',id};
  assert.equal(run(input).state,'waiting');
  Object.assign(note,{time:123,desc:'原文',imageList:[{urlDefault:'image'}],type:'video'});
  assert.equal(run(input).state,'waiting');
  note.video={media:{stream:{}}};
  assert.equal(run(input).note,note);
  note.noteId='other';
  assert.equal(run(input).state,'waiting');
});

test('comments require the exact response origin, note and endpoint',()=>{
  const url='https://edith.xiaohongshu.com/api/sns/web/v2/comment/sub/page?note_id='+id+'&cursor=c&root_comment_id=a';
  assert.deepEqual(commentResponse({url,status:200},id),{kind:'sub',noteId:id,httpStatus:200,cursor:'c',rootCommentId:'a'});
  assert.equal(commentResponse({url},'other'),null);
  assert.equal(commentResponse({url:url.replace('edith','other')},id),null);
});

function fixture(t,state='advanced'){
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'ecom-card-'));
  t.after(()=>fs.rmSync(folder,{recursive:true}));
  const container=randomUUID(),taskId=randomUUID(),targetId='A'.repeat(32);
  const c={folder,channel:'dev',endpoint:{instanceId:randomUUID(),nativeReadProtocol:1,xhsResearchProtocol:1,xhsTaskProtocol:1}};
  rememberNoteLinks(c,container,[{id}],{keyword,taskId,tabId:8,cardTarget:targetId});
  const calls=[],steps=[];
  const deps={discover:()=>c,inspect:async()=>({container:{id:container,platform:'xiaohongshu'}}),
    call:async(_,r)=>{
      calls.push(r);
      return {containerId:container,taskId,sessionId:r.sessionId,tabOpen:true,tabId:8,targetId,
        panelState:r.method==='task.handoff'?'waiting':'running'};
    },
    withSearchCard:async(_,card,noteId,status,run,comments)=>{
      assert.equal(noteId,id);assert.equal(card.targetId,targetId);assert.equal(comments,false);
      return run(async action=>{
        steps.push(action);
        return {state:action==='card-prepare'?'card-ready':action==='card-open'?state:'ready',
          events:[],note:{noteId:id,desc:'原文'}};
      });
    }};
  return {c,container,taskId,calls,steps,deps,options:{container,id,comments:'none'}};
}

test('reuse one search task with the existing keyword lease and no second navigation',async t=>{
  const {calls,steps,deps,options,taskId}=fixture(t);
  const result=await readXhsNote(options,deps);
  assert.equal(result.taskId,taskId);
  assert.equal(result.searchTaskOpen,true);
  assert.equal(result.navigation,'search-card');
  assert.equal(calls[0].keyword,keyword);
  assert.equal(calls[0].taskId,taskId);
  assert.notEqual(calls[0].sessionId,taskId);
  assert.ok(calls.every(c=>!c.url && !c.cardId && c.method!=='task.open'));
  assert.deepEqual(steps,['card-prepare','card-open','note-data']);
});

test('no navigation on missing, foreign or expired context',async t=>{
  const {c,container,calls,deps,options,taskId}=fixture(t);
  assert.equal(lookupNoteSource(c,randomUUID(),id),null);
  assert.equal(lookupNoteSource({...c,endpoint:{instanceId:randomUUID()}},container,id),null);
  assert.throws(()=>parse(['xhs','note','get','--id',id,'--container',container,'--search-task-id',taskId,'--task-id',randomUUID()]));
  await assert.rejects(readXhsNote({...options,'search-task-id':randomUUID()},deps),{code:'XHS_SEARCH_CONTEXT_MISSING'});
  assert.equal(calls.length,0);
});

test('restriction or missing card pauses without retry, handback reads only',async t=>{
  for(const [state,code] of [['access-restricted','XHS_ACCESS_RESTRICTED'],['card-unavailable','XHS_CARD_UNAVAILABLE']]){
    const {calls,steps,deps,options,taskId}=fixture(t,state);
    const request={...options,'search-task-id':taskId};
    await assert.rejects(readXhsNote(request,deps),e=>e.code===code&&e.recovery.taskId===taskId);
    assert.equal(calls.at(-2).method,'task.handoff');
    assert.equal(calls.at(-1).method,'xhs.research.close');
    assert.deepEqual(steps,['card-prepare','card-open']);
    steps.length=0;
    await readXhsNote({...request,'task-id':taskId},deps);
    assert.deepEqual(steps,['note-data']);
  }
});
