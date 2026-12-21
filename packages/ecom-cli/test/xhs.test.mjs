import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {parse} from '../lib/cli.mjs';
import {projectSearchPages,searchXhs,validateSearchResult} from '../lib/data/xiaohongshu/search.mjs';
import {parseNoteUrl,projectNote,projectPlatformNote,readXhsNote} from '../lib/data/xiaohongshu/note-read.mjs';
import {CommentPages} from '../lib/data/xiaohongshu/comments.mjs';
import {downloadObservedMedia} from '../lib/data/xiaohongshu/media-download.mjs';
const note={id:'0123456789abcdef01234567',title:'示例收纳',author:'示例作者',likes:'1.2万',url:'https://www.xiaohongshu.com/explore/0123456789abcdef01234567'};
const body=()=>({success:true,transport:'background-page-dom',keyword:'收纳',pageClosed:true,data:{state:'ready',keyword:'收纳',items:[{...note}]}});
test('search requires explicit page mode, target and bounded keyword',()=>{
 assert.equal(parse(['xhs','search','--container','Example','--keyword','收纳','--via','page']).command,'xhs search');
 for(const args of [[],['--container','a','--keyword','收纳'],['--container','a','--keyword','收纳','--via','cookie'],['--container','a','--keyword','a'.repeat(181),'--via','page']])assert.throws(()=>parse(['xhs','search',...args]),e=>e.code==='INVALID_ARGUMENT');
});
test('search validates requested keyword, unique notes, URL and response kind',()=>{
 assert.deepEqual(validateSearchResult(body(),'收纳').items,[note]);
 for(const alter of [b=>b.success=false,b=>b.keyword='other',b=>b.data.items=[],b=>b.data.items.push({...note}),b=>b.data.items[0].url+='?token=private',b=>b.transport='cookie-only',b=>b.data.items[0].likes=4]){
  const b=body();alter(b);assert.throws(()=>validateSearchResult(b,'收纳'));
 }
});
function managedFixture(state='ready',events=[]) {
  const calls=[];
  const connection={endpoint:{instanceId:'one',nativeReadProtocol:1,xhsResearchProtocol:1,xhsTaskProtocol:1},channel:'dev'};
  return {calls,discover:()=>connection,inspect:async()=>({container:{platform:'xiaohongshu',id:'target',name:'XHS'}}),
    call:async(current,request)=>{
      assert.equal(current,connection);
      calls.push(request);
      const {method,sessionId,taskId}=request;
      if(method.startsWith('task.'))return {containerId:'target',tabId:7,tabOpen:true,taskId,
        panelState:method==='task.finish'?'completed':method==='task.handoff'?'waiting':'running'};
      assert.equal(request.containerId,'target');
      return {sessionId,containerId:'target',operationId:'op',state,events,note:{noteId:note.id,desc:'原文'}};
    }};
}

test('search reads one managed page and rejects unsupported runtime before opening',async()=>{
  const deps=managedFixture('ready',[{kind:'search',page:1,pageSize:20,httpStatus:200,
    response:{success:true,data:{has_more:false,items:[{id:note.id,model_type:'note',note_card:{}}]}}}]);
  const opts={container:'XHS',keyword:'收纳',via:'page'};
  const result=await searchXhs(opts,deps);
  assert.equal(result.count,1);
  assert.equal(result.taskId,deps.calls[0].sessionId);
  assert.equal(result.pageClosed,false);
  assert.deepEqual(deps.calls.map(c=>c.method),['xhs.research.open','task.status','xhs.research.step','task.finish','xhs.research.close']);
  await assert.rejects(searchXhs(opts,{...deps,discover:()=>({endpoint:{xhsResearchProtocol:1}})}),{code:'BROWSER_UPGRADE_REQUIRED'});
  await assert.rejects(searchXhs(opts,{...deps,inspect:async()=>({container:{platform:'custom'}})}),{code:'XHS_CONTAINER_REQUIRED'});
  await assert.rejects(searchXhs(opts,{...deps,call:async()=>({containerId:'other'})}),{code:'PROTOCOL_MISMATCH'});
});

test('search returns a scoped follow-up link and explicit first-page coverage', () => {
  const response = body();
  response.data.items[0].accessUrl = note.url + '?xsec_token=example';
  const result = validateSearchResult(response, '收纳');
  assert.equal(result.items[0].accessUrl, note.url + '?xsec_token=example');
  assert.deepEqual(result.pagination, {mode:'first-page-dom',pages:[1],pageSize:20,hasMore:null});
  response.data.items[0].accessUrl += '&unrelated=example';
  assert.throws(() => validateSearchResult(response, '收纳'), {code:'PROTOCOL_MISMATCH'});
});

test('note commands distinguish read and publish and reject invalid target URLs', () => {
  assert.equal(parse(['xhs','note','get','--container','XHS','--id',note.id]).command, 'xhs note get');
  assert.throws(() => parse(['xhs','note','get','--container','XHS','--id',note.id,'--url',note.url]),
    {code:'INVALID_ARGUMENT'});
  assert.equal(parseNoteUrl(note.url.replace('/explore/', '/search_result/') + '?xsec_token=a&extra=x#test').url,
    note.url + '?xsec_token=a');
  for (const url of [note.url.replace('.com', '.com.invalid'), note.url + '/other',
    note.url + '?xsec_token=a&xsec_token=b', 'https://xhslink.com/a']) {
    assert.equal(parseNoteUrl(url), null);
  }
});

const projected = {id:note.id,title:'Example',description:'Caption',author:'Creator',noteType:'image',
  images:[{index:1,url:'https://img.xhscdn.com/one.jpg',width:1200,height:800},
    {index:2,url:'https://img.xhscdn.com/two.jpg',width:null,height:null}],coverUrl:null,video:null};

test('note projection validates ID, image order and protected video', () => {
  assert.deepEqual(projectNote(projected, note.id).images, projected.images);
  const video = {durationSeconds:10,width:1920,height:1080,url:null,protected:true};
  assert.deepEqual(projectNote({...projected,noteType:'video',images:[],video}, note.id).video, video);
  assert.throws(() => projectNote({...projected,noteType:'video',video:{...video,url:'https://img.xhscdn.com/one.mp4'}}, note.id),
    {code:'PROTOCOL_MISMATCH'});
  assert.throws(() => projectNote({...projected,images:projected.images.toReversed()}, note.id),
    {code:'PROTOCOL_MISMATCH'});
});

test('blockers hold the original tab and explicit handback uses a fresh lease without navigation', async () => {
  const options={container:'XHS',url:note.url,comments:'none'};
  for(const [state,code] of [['login-required','XHS_LOGIN_REQUIRED'],['verification-required','XHS_VERIFICATION_REQUIRED'],
    ['access-restricted','XHS_ACCESS_RESTRICTED'],['rate-limited','XHS_RATE_LIMITED'],['ready','XHS_RATE_LIMITED']]){
    const deps=managedFixture(state,state==='ready'?[{httpStatus:429}]:[]);
    await assert.rejects(readXhsNote(options,deps),error=>error.code===code && error.recovery.taskId===deps.calls[0].taskId);
    assert.deepEqual(deps.calls.map(c=>c.method),['xhs.research.open','task.status','xhs.research.step','task.handoff','xhs.research.close']);
    assert.equal(deps.calls[3].deferActivation,true);
    const resumed=managedFixture();
    const result=await readXhsNote({...options,'task-id':deps.calls[0].taskId},resumed);
    assert.equal(result.taskId,deps.calls[0].taskId);
    assert.notEqual(resumed.calls[0].sessionId,result.taskId);
    assert.equal(result.note.description,'原文');
    assert.equal(result.coverage.comments,'not-requested');
  }
});

test('concurrent reads use separate task IDs and partial comment failures retain control',async()=>{
  const first=managedFixture(),second=managedFixture();
  const [a,b]=await Promise.all([first,second].map(deps=>readXhsNote({container:'XHS',url:note.url,comments:'none'},deps)));
  assert.notEqual(a.taskId,b.taskId);
  const partial=managedFixture();
  const call=partial.call;
  partial.call=async(c,r)=>({...await call(c,r),...(r.action==='poll'?{state:'verification-required'}:{})});
  const result=await readXhsNote({container:'XHS',url:note.url},partial);
  assert.equal(result.completeness.failure.code,'XHS_VERIFICATION_REQUIRED');
  assert.equal(result.taskState,'waiting');
  assert.equal(result.pageClosed,false);
});

test('platform search keeps pagination, raw cards and structured media', () => {
  assert.equal(parse(['xhs','search','--container','XHS','--keyword','收纳','--via','page',
    '--pages','2','--start-page','2','--sort','latest','--note-type','image']).options.sort,'latest');
  assert.throws(() => parse(['xhs','search','--container','XHS','--keyword','收纳','--via','page','--page-size','10']),
    {code:'UNSUPPORTED_PAGE_SIZE'});
  const pages = [{page:2,response:{success:true,data:{has_more:false,items:[{model_type:'non-note'}, {
    id:note.id,model_type:'note',accessUrl:note.url+'?xsec_token=fixture',
    note_card:{display_title:'示例',type:'normal',interact_info:{liked_count:'4'},image_list:[{width:500}]},
  }]}}}];
  const result = projectSearchPages('收纳',pages);
  assert.deepEqual(result.pagination,{mode:'platform',pages:[2],pageSize:20,hasMore:false});
  assert.equal(result.items[0].images[0].width,500);
  assert.equal(result.otherItems,1);
  assert.deepEqual(result.source.pages,pages);
});

test('comment completion waits for top-level and reply cursors and rejects stale pages', () => {
  const pages = new CommentPages(note.id);
  const id = 'a'.repeat(24);
  const event = (kind,cursor,rootCommentId,comments,has_more,next) => ({kind,cursor,rootCommentId,
    noteId:note.id,response:{data:{comments,has_more,cursor:next}}});
  pages.record(event('top','',null,[{id,sub_comments:[],sub_comment_has_more:true,sub_comment_cursor:'next'}],false,''));
  assert.equal(pages.summary().completeness.complete,false);
  assert.deepEqual(pages.summary().completeness.pendingReplyThreads,[id]);
  assert.throws(() => pages.record(event('sub','next',id,[],true,'next')),{code:'COMMENT_CURSOR_STALLED'});
  pages.record(event('sub','next',id,[{id:'b'.repeat(24)}],false,''));
  assert.equal(pages.summary().completeness.complete,true);
  assert.equal(pages.summary().comments[0].sub_comments.length,1);
});

test('media output preserves platform image order, live motion and incomplete assets', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'ecom-xhs-media-test-'));
  t.after(() => fs.rm(root,{recursive:true,force:true}));
  const directory = path.join(root,'note.media');
  const resource = file => 'http://sns-webpic-qc.xhscdn.com/' + file;
  const media = projectPlatformNote({type:'normal',imageList:[{urlDefault:resource('first'),livePhoto:true,
    stream:{EF4:[{masterUrl:resource('motion')}] }},{urlDefault:resource('second')}]},note.id);
  const result = await downloadObservedMedia(media,directory,async url => new Response(
    url.pathname === '/first' ? Buffer.from('ffd8ff000000','hex') :
    url.pathname === '/motion' ? Buffer.from('00000018667479706d703432','hex') : 'not an image'));
  assert.equal(result.complete,false);
  assert.deepEqual(result.files.map(file => [file.role,file.index,file.status]),
    [['image',1,'downloaded'],['motion',1,'downloaded'],['image',2,'failed']]);
  assert.equal(result.files[0].sha256.length,64);
  assert.deepEqual((await fs.readdir(directory)).sort(),['image-01.jpg','motion-01.mp4']);
});
