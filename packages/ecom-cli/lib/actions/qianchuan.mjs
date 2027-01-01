import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {fail} from '../common.mjs';
import {cdpCommand,withCdpTarget} from '../browser/cdp.mjs';
import {taskCommand} from '../browser/task.mjs';

export function validateVideo(o,write){
  for(const k of ['instance','container']) if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(o[k]||'')) throw fail('INVALID_ARGUMENT','Specify a stable --'+k+' UUID');
  for(const k of ['account-id','plan-id','product-id']) if(!/^[1-9]\d{5,23}$/.test(o[k]||'')) throw fail('INVALID_ARGUMENT','Specify a decimal --'+k);
  if(!path.isAbsolute(o.video||'')||!/^.+\.mp4$/i.test(path.basename(o.video))||/[\r\n\0]/.test(o.video))throw fail('INVALID_ARGUMENT','Specify one absolute --video MP4 path');
  if(write&&(o.yes!==true||!o.title?.trim()||o.title!==o.title.trim()||/[\r\n\0]/.test(o.title)||o.title.length>55))throw fail('INVALID_ARGUMENT','Upload requires --yes and a single --title of 1–55 characters');
}
async function digest(file){
  const s=fs.lstatSync(file,{throwIfNoEntry:false});
  if(!s?.isFile()||s.size>1e9||s.size<12)throw fail('INVALID_ARGUMENT','Expected a regular MP4 up to 1000 MB');
  const hash=createHash('sha256');
  let first=true;
  for await(const block of fs.createReadStream(file)){
    if(first&&block.toString('ascii',4,8)!=='ftyp')throw fail('INVALID_ARGUMENT','Expected an MP4 container');
    first=false;hash.update(block);
  }
  return hash.digest('hex');
}

// Runs only inside the task-bound tab. Never send credentials or full page text back.
export function page(action,{account,plan,product,name,title}){
  if(!document.body||document.readyState==='loading')return null;
  const text=document.body.innerText;
  const all=(q,root=document)=>[...root.querySelectorAll(q)].filter(e=>e.offsetWidth);
  const leaf=t=>all('span,button,div').filter(e=>!e.children.length&&e.innerText===t).at(-1);
  const stop=error=>({error});
  const click=e=>{if(!e||e.disabled||e.closest('[disabled],[aria-disabled=true]'))return stop('CONTROL_UNAVAILABLE');e.click();return true};
  if(location.origin!=='https://qianchuan.jinritemai.com'||location.pathname!=='/overall-prom'||new URL(location.href).searchParams.get('aavid')!==account||/安全验证|访问频繁|请先登录|无权访问|访问受限|滑块验证/.test(text))return stop('CHECK_SESSION');
  const identity=text.slice(0,260).match(/ID[：:]\s*(\d+)/);
  if(!identity)return action==='open'?null:stop('IDENTITY_REQUIRED');
  if(identity[1]!==account)return stop('ACCOUNT_MISMATCH');
  if(action==='open'){
    const rows=all('tr').filter(e=>e.innerText.split('\n').some(x=>x.trim()==='ID：'+plan));
    if(!rows.length)return null;
    if(rows.length!==1||!rows[0].innerText.includes('乘方投放'))return stop('PLAN_MISMATCH');
    return click(rows[0].querySelector('.aurora-qc-typography-content'));
  }
  const dialog=all('[role=dialog]').find(e=>e.innerText.split('\n').includes('ID:'+plan));
  if(!dialog)return action==='materials'?null:stop('PLAN_MISMATCH');
  if(action==='materials'){
    const tab=all('[role=tab]',dialog).find(e=>e.innerText==='素材');
    return tab?click(tab):null;
  }
  const body=dialog.innerText;
  const fileRows=all('tr',dialog).filter(e=>e.innerText.includes('素材ID:'));
  const records=fileRows.map(e=>e.innerText);
  const summary=body.match(/共\s*(\d+)\s*个视频/);
  if(!summary||!records.length)return action==='list'||action==='readback'?null:stop('NO_LIST');
  if(['list','readback'].includes(action)&&records.some(t=>!/(?:^|\n)ID:\d{6,}/.test(t)))return null;
  if(records.some(t=>!t.split('\n').includes('ID:'+product)))return stop('PRODUCT_MISMATCH');
  const found=records.filter(t=>t.split('\n').some(l=>l.trim().normalize()===name.normalize()));
  if(found.length>1)return stop('DUPLICATE_NAME');
  if(action==='list'||action==='readback'){
    const record=found[0];
    return {total:Number(summary[1]),ids:records.map(t=>t.match(/素材ID:\s*(\d+)/)?.[1]),match:record?{
      materialId:record.match(/素材ID:\s*(\d+)/)?.[1],review:record.match(/审核通过|未审核|审核中|审核不通过|审核拒绝|审核未通过/)?.[0]||'unknown'
    }:null};
  }
  if(action==='first'){
    return click(all('ul[class*="page-turner"] li',dialog).find(e=>e.innerText==='1'));
  }
  if(action==='next'){
    const next=all('ul[class*="page-turner"] li',dialog).at(-1);
    return click(next);
  }
  if(found.length&&action!=='result')return stop('DUPLICATE_NAME');
  if(action==='add')return click(all('button',dialog).find(e=>e.innerText==='添加视频'));
  const picker=text.slice(text.lastIndexOf('我的视频'));
  if(action==='uploadTab')return picker.includes('管理视频')?click(leaf('上传视频')):null;
  if(action==='choose'||action==='ready'){
    if(!picker.includes('点击上传'))return null;
    if(!picker.includes('已选择 0/200')||!picker.includes('暂无数据'))return stop('SELECTION_CHANGED');
    return action==='choose'?click(leaf('点击上传')):true;
  }
  if(/上传失败|上传出错|文件已存在|重复上传|格式不支持/.test(picker))return stop('UPLOAD_REJECTED');
  if(action==='result'||action==='confirmOne'){
    const modal=all('.main-vmok-plugin-modal').find(e=>e.innerText.trim()==='确认添加并开始投放 1 个素材吗？\n取消\n确定');
    if(modal){
      const buttons=all('button',modal).filter(e=>e.innerText==='确定');
      if(buttons.length!==1||!picker.includes('已选择 1/200')||!picker.split('\n').some(l=>l.trim().normalize()===name.normalize())||!text.includes('投放中'))return stop('SELECTION_CHANGED');
      return action==='confirmOne'?click(buttons[0]):'confirmOne';
    }
    if(action==='confirmOne')return stop('CONFIRMATION_CHANGED');

    if(text.includes('请添加标题'))return 'title';
    return !text.includes('已选择 1/200')&&(found.length||text.includes('添加成功'))?'check':null;
  }
  if(!picker.includes(name)||!picker.includes('已选择 1/200'))return action==='uploaded'?null:stop('SELECTION_CHANGED');
  const confirm=()=>leaf('确定')?.closest('button');
  if(action==='associate'&&(!picker.includes('点击上传')||picker.includes('取消上传')||text.includes('请添加标题')))return stop('SELECTION_CHANGED');
  if(action==='uploaded')return confirm()&&!confirm().disabled&&!picker.includes('取消上传')?true:null;
  if(action==='associate')return click(confirm());
  if(!picker.includes('已选择 1 个素材')||!picker.includes('ID：'+product))return stop('TITLE_TARGET_CHANGED');
  if(action==='edit')return click(leaf('请输入标题')?.closest('.title-wrapper')?.querySelector('.edit-title'));
  const input=document.querySelector('input[placeholder="请输入标题"]');
  if(action==='fill'){
    if(!input)return null;
    if(input.value)return stop('TITLE_NOT_EMPTY');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,title);
    input.dispatchEvent(new Event('input',{bubbles:true}));
    return true;
  }
  if(action==='saveTitle')return input?.value===title&&/[1-9]\d*\/55/.test(picker)?click(confirm()):null;
  if(action==='submit')return !input?.offsetWidth&&picker.split('\n').includes(title)?click(confirm()):null;
  return stop('UNKNOWN_ACTION');
}

export async function workflow(run,assign,write,wait=sleep){
  async function until(step,accept=Boolean,limit=40){
    for(let i=0;i<limit;i++){
      const data=await run(step);
      if(data?.error)throw fail(data.error,'Check the original Qianchuan task at '+step);
      if(accept(data))return data;
      await wait(650);
    }
    throw fail('QC_TIMEOUT','No verified result at '+step);
  }
  const once=async step=>until(step,Boolean,1);
  await until('open');await until('materials');await wait(1800);
  const ids=new Set();
  let total,firstId,paged=false;
  for(;;){
    const x=await until('list',v=>v&&v.ids.every(id=>id&&!ids.has(id)));
    total??=x.total;firstId??=x.ids[0];
    if(x.total!==total||!x.ids.length)throw fail('QC_LIST_CHANGED','Reconcile the visible video list');
    for(const id of x.ids)ids.add(id);
    if(x.match?.materialId)return {status:'existing',...x.match,total};
    if(ids.size===total)break;
    if(ids.size>total||ids.size>=200)throw fail('QC_LIST_CHANGED','Incomplete pagination');
    paged=true;await once('next');await wait(850);
  }
  if(paged){
    await once('first');await wait(850);
    await until('list',v=>v&&v.ids[0]===firstId&&v.total===total);
  }
  await once('add');await until('uploadTab');await until('ready');
  if(!write)return {status:'not-found-in-visible-videos',total,uploadReady:true};
  await assign(()=>once('choose'));
  await until('uploaded',Boolean,300);await once('associate');
  const response=await until('result');
  if(response==='confirmOne')await once('confirmOne');
  const titleAdded=response==='title';
  if(titleAdded){
    await once('edit');await until('fill');await until('saveTitle');await until('submit');
  }
  const seen=new Set();
  let result;
  for(;;){
    result=await until('readback',v=>v?.total===total+1&&v.ids.length&&v.ids.every(id=>id&&!seen.has(id)),20);
    if(result.match?.materialId&&!ids.has(result.match.materialId))break;
    for(const id of result.ids)seen.add(id);
    if(seen.size>=result.total)throw fail('QC_UNKNOWN','New material not confirmed');
    await once('next');await wait(850);
  }
  return {status:'added',titleAdded,...result.match,total:result.total};
}

export async function videoCommand(o,write){
  validateVideo(o,write);
  const {instance,container,video,title}=o;
  const data={account:o['account-id'],plan:o['plan-id'],product:o['product-id'],name:path.basename(video),title};
  const sha256=await digest(video);
  const target='https://qianchuan.jinritemai.com/overall-prom?aavid='+data.account+'&campaignType=1&uniTab=ad#?marGoal=1&uniVideoTab=1&overallPromViewTab=product&smartBidType=0&page=1&pageSize=100&sortType=desc&sortField=stat_cost_for_roi2';
  const {httpUrl}=await cdpCommand('endpoint',{instance});
  const taskId=randomUUID();
  const task=(op,args={})=>taskCommand('task '+op,{instance,'task-id':taskId,...args});
  let phase='open',executed=false,verified,beat=Date.now();
  try{
    const t=await task('open',{container,url:target});
    const guard=async()=>{
      const renew=Date.now()-beat>55000;
      const s=await task(renew?'heartbeat':'status');
      if(renew)beat=Date.now();
      if(s.instance.id!==instance||s.containerId!==container||s.taskId!==taskId||s.state!=='agent'||s.busy||s.panelState!=='running'||!s.tabOpen||s.targetId!==t.targetId||s.tabId!==t.tabId||!s.tabs.some(x=>x.selected&&x.tabId===t.tabId&&x.targetId===t.targetId))throw fail('CDP_TASK_PAUSED','Confirm original task ownership');
    };
    await guard();
    let found=false;
    for(let i=0;i<15;i++){
      const tabs=await cdpCommand('tabs',{instance});
      const tab=tabs.targets.find(x=>x.id===t.targetId&&x.type==='page');
      if(tab?.url.startsWith(target.split('#')[0].split('?')[0]+'?')){found=true;break;}
      await sleep(500);
    }
    if(!found)throw fail('CHECK_SESSION','Check login in the original task');
    const choices=[];
    const url=httpUrl.replace('http:','ws:')+'/devtools/page/'+t.targetId;
    verified=await withCdpTarget(url,e=>{if(e.method==='Page.fileChooserOpened')choices.push(e.params)},async call=>{
      const run=async action=>{
        phase=action;
        await guard();
        const res=await call('Runtime.evaluate',{expression:'('+page.toString()+')('+JSON.stringify(action)+','+JSON.stringify(data)+')',returnByValue:true,userGesture:action==='choose'});
        if(res.exceptionDetails||!res.result)throw fail('QC_PAGE_CHANGED','Unexpected page state');
        return res.result.value;
      };
      const assign=async choose=>{
        await call('Page.enable');
        await call('Page.setInterceptFileChooserDialog',{enabled:true});
        try{
          await choose();
          for(let i=0;i<40&&!choices.length;i++)await sleep(100);
          const picked=choices[0];
          if(choices.length!==1||picked.frameId!==t.targetId||!picked.backendNodeId)throw fail('QC_CHOOSER','Expected a single native picker');
          const ref={backendNodeId:picked.backendNodeId};
          const {node}=await call('DOM.describeNode',ref);
          if(node.nodeName!=='INPUT'||!node.attributes.some((x,i,a)=>i%2===0&&x==='type'&&a[i+1]==='file')||await digest(video)!==sha256||await run('ready')!==true||choices.length!==1)throw fail('QC_CHOOSER','Unexpected file or upload input');
          phase='transfer';executed='unknown';
          await call('DOM.setFileInputFiles',{...ref,files:[video]});
        }finally{await call('Page.setInterceptFileChooserDialog',{enabled:false})}
      };
      return workflow(run,assign,write);
    });
    executed=verified.status==='added';
    phase='finish';
    await guard();
    await task('finish');
    const closed=await task('close');
    return {ok:true,schemaVersion:1,taskId,operationId:t.operationId,instance:t.instance,container,...data,sha256,...verified,executed,panelState:closed.panelState};
  }catch(error){
    throw fail(error.code||'QC_ERROR','Qianchuan '+phase+' stopped. Inspect the original task before any retry.',{executed,recovery:{instance,container,taskId,phase,sha256,plan:data.plan,verified,action:'Check ownership, account, materials and review status. Never resubmit an unknown result.'}});
  }
}
