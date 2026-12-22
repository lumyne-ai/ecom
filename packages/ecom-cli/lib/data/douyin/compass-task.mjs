import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fail,privatePath,writeNew} from '../../common.mjs';
import {callMailbox,discover,inspectInConnection} from '../../browser/session.mjs';
import {windowsMailboxPath} from '../../browser/windows-session.mjs';
import {cdpCommand,withCdpTarget} from '../../browser/cdp.mjs';

const checkPrivate = process.platform==='win32' ? windowsMailboxPath : privatePath;
const home = 'https://compass.jinritemai.com/shop';
const prefix = '/compass_api/shop/common/homepage/';
const reject = code => { throw fail(code,'Inspect the original Compass task before continuing',{executed:'unknown'}); };

export function blocked(status,message='') {
  if (status===429 || /频繁|限流|too many requests/i.test(message)) return 'RATE_LIMITED';
  if (/验证码|安全验证|滑块验证|完成验证|captcha/i.test(message)) return 'VERIFICATION_REQUIRED';
  if (status===401 || /请先登录|重新登录|扫码登录|登录已失效|未登录/.test(message)) return 'AUTH_REQUIRED';
  if (status===403 || /安全限制|访问受限|禁止访问|无权限|没有权限|风控/.test(message)) return 'ACCESS_RESTRICTED';
}

// Executed in the bound page. No credentials or arbitrary URLs cross the CLI boundary.
async function page(action,arg) {
  const text = document.body?.innerText ?? '';
  const origin = location.origin;
  const gate = text.match(/请先登录|重新登录|扫码登录|登录已失效|验证码|安全验证|滑块验证|完成验证|安全限制|访问受限|操作频繁|访问频繁|请求频繁|无权限|没有权限|风控/);
  if (gate) return {gate:gate[0]};
  if (/login|passport/.test(location.pathname) || location.hostname==='fxg.jinritemai.com')
    return {gate:'请先登录'};
  if (origin!=='https://compass.jinritemai.com' || location.pathname!=='/shop') return {pending:true};
  const shop = document.querySelector('[class*="userName-"]')?.innerText.trim();
  if (!shop || !text.includes('经营概况') || !text.includes('成交金额')) return {pending:true};
  if (action==='ready') return {shop};
  if (arg.shop!==shop) return {changed:true};
  const visible = selector=>[...document.querySelectorAll(selector)].filter(e=>e.getBoundingClientRect().width);
  if (action==='metrics') {
    const button = visible('span').filter(e=>e.innerText.trim()==='指标配置');
    if (button.length!==1 || text.includes('已选择指标')) return {changed:true};
    button[0].click();
    return {shop};
  }
  if (action==='list') {
    if (!text.includes('已选择指标')) return {pending:true};
    const inputs = visible('label').filter(label=>label.querySelector('input[type=checkbox]'));
    const groups = ['交易指标','结算指标','退款指标','流量指标'];
    if (!groups.every(g=>text.includes(g))) return {pending:true};
    const metrics = inputs.map(e=>({name:e.innerText.trim(),code:e.querySelector('input').value}))
      .filter(m=>m.code!=='on');
    const cancel = visible('button').filter(e=>e.innerText.trim()==='取消');
    if (cancel.length!==1 || !metrics.length) return {pending:true};
    cancel[0].click();
    return {shop,metrics};
  }
  if (action!=='get' || !/^\/compass_api\/shop\/common\/homepage\/(core_index|core_trend|content_detail|terminal_detail)_v3$/.test(arg.path))
    return {changed:true};
  const res = await fetch(arg.path+'?'+new URLSearchParams(arg.params),
    {credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(4200)});
  const body = await res.json().catch(()=>null);
  if (document.querySelector('[class*="userName-"]')?.innerText.trim()!==shop) return {changed:true};
  return {shop,status:res.status,body};
}

export function assertTarget(t,bind) {
  if (t.taskId!==bind.taskId || t.containerId!==bind.containerId || t.instanceId!==bind.instanceId ||
      t.targetId!==bind.targetId || t.tabId!==bind.tabId || !t.tabOpen || t.state!=='agent' ||
      t.panelState!=='running' || t.busy) reject('TASK_STATE_CHANGED');
}

function clean(body) {
  return JSON.parse(JSON.stringify(body,(key,value)=>
    /token|cookie|password|secret|authorization|credential|sessionid|signature|csrf/i.test(key) ? '[REDACTED]' : value));
}

export async function collect(run,task,bind,period,dir,collectAll) {
  const check = async()=>{
    // A native task action may still be completing. Only poll local
    // status while it remains under Agent control. Never repeat a page GET.
    for (let i=0;;i++) {
      const current = await task('status');
      assertTarget({...current,busy:false},bind);
      if (!current.busy) return;
      if (i>=12) reject('TASK_BUSY');
      await delay(200);
    }
  };
  async function evaluate(action,arg) {
    await check();
    const result = await run('Runtime.evaluate',{returnByValue:true,awaitPromise:true,
      expression:'('+page.toString()+')('+JSON.stringify(action)+','+JSON.stringify(arg)+')'});
    const value = result.result?.value;
    if (!value) reject('COMPASS_PAGE_UNAVAILABLE');
    const reason = blocked(value.status,value.gate ?? value.body?.msg ?? value.body?.message);
    if (reason) reject(reason);
    if (value.changed) reject('COMPASS_PAGE_CHANGED');
    return value;
  }
  async function until(action,arg) {
    for (let i=0;i<45;i++) {
      const value = await evaluate(action,arg);
      if (!value.pending) return value;
      await delay(400);
    }
    reject('COMPASS_NOT_READY');
  }
  const {shop} = await until('ready');
  const state = path.join(dir,'shop.json');
  if (fs.existsSync(state)) {
    checkPrivate(state);
    if (JSON.parse(fs.readFileSync(state)).shop!==shop) reject('COMPASS_SHOP_CHANGED');
  } else writeNew(state,{shop});
  const labels = path.join(dir,'metrics.json');
  let metrics;
  if (fs.existsSync(labels)) {
    checkPrivate(labels);
    metrics = JSON.parse(fs.readFileSync(labels));
  } else {
    await evaluate('metrics',{shop});
    ({metrics}=await until('list',{shop}));
    writeNew(labels,metrics);
  }
  let last = 0;
  const read = async (job,index,total)=>{
    const file = path.join(dir,index+'.json');
    if (fs.existsSync(file)) {
      checkPrivate(file);
      const saved = JSON.parse(fs.readFileSync(file));
      if (saved.key!==job.key || JSON.stringify(saved.params)!==JSON.stringify(job.params)) reject('COMPASS_CHECKPOINT_CHANGED');
      return saved;
    }
    // Pace subrequests within this operation. Inter-command scheduling belongs to the caller.
    await delay(Math.max(0,1500-(Date.now()-last)));
    await check();
    const step = '罗盘 · '+period.start+' 至 '+period.end+' · '+(index+1)+'/'+total+' '+job.label;
    const progress = await task('wait',{wait:{step,selector:'body',state:'attached',timeoutMs:2000}});
    assertTarget(progress,bind);
    if (progress.waitStatus!=='matched') reject('COMPASS_NOT_READY');
    const route = prefix+job.api+'_v3';
    // pending is emitted only before fetch. A page refresh can temporarily
    // remove the shop header. Wait for that DOM, never replay a sent request.
    const reply = await until('get',{shop,path:route,params:job.params});
    last = Date.now();
    if (reply.status!==200 || reply.body?.st!==0 || !reply.body?.data?.module_data)
      throw fail('COMPASS_RESPONSE_INVALID','Check the original page and business response',
        {executed:true,httpStatus:reply.status,diagnostics:{key:job.key,status:reply.body?.st}});
    await check();
    const receipt = {key:job.key,path:route,params:job.params,httpStatus:reply.status,
      fetchedAt:new Date().toISOString(),body:clean(reply.body)};
    writeNew(file,receipt);
    return receipt;
  };
  const result = await collectAll({metrics,read});
  const current = await until('ready');
  if (current.shop!==shop) reject('COMPASS_SHOP_CHANGED');
  return {shop,...result};
}

export async function inCompassTask(options,period,collectAll) {
  const connection = discover(options,{allowFixedDevCdp:true});
  const {endpoint} = connection;
  if (endpoint.shopTaskProtocol!==1 || endpoint.shopTaskWaitProtocol!==1 || endpoint.shopTaskPanelProtocol!==1)
    throw fail('BROWSER_UPGRADE_REQUIRED','Use Ecom with Agent tasks, task panel and task wait support');
  const {container,instance} = await inspectInConnection(connection,options.container);
  if (container.platform!=='douyin') throw fail('CONTAINER_PLATFORM_MISMATCH','Select a Douyin shop');
  const {httpUrl} = await cdpCommand('endpoint',{profile:endpoint.userDataDir});
  const resume = options['task-id'];
  const taskId = resume ?? randomUUID();
  const dir = path.join(os.homedir(),'.ecom-compass-'+taskId);
  const manifest = path.join(dir,'task.json');
  const lock = path.join(dir,'active');
  const task = (action,extra={})=>callMailbox(connection,{method:'task.'+action,taskId,...extra});
  const bind = {taskId,containerId:container.id,instanceId:instance.id,period};
  if (resume) {
    if (!fs.existsSync(manifest)) throw fail('COMPASS_RESUME_UNAVAILABLE','No saved Compass read for this task');
    checkPrivate(dir,true);
    checkPrivate(manifest);
    const saved = JSON.parse(fs.readFileSync(manifest));
    if (saved.instanceId!==instance.id || saved.containerId!==container.id ||
        saved.taskId!==taskId || JSON.stringify(saved.period)!==JSON.stringify(period))
      reject('COMPASS_RESUME_MISMATCH');
    Object.assign(bind,saved);
  } else {
    fs.mkdirSync(dir,{mode:0o700});
    checkPrivate(dir,true);
  }
  try { writeNew(lock,{pid:process.pid}); }
  catch { throw fail('TASK_BUSY','Check the existing reader before resuming'); }
  let owned = false, finished = false, delivered = false;
  try {
    const t = await task(resume?'status':'open',resume?{}:{containerId:container.id,url:home});
    if (!resume) {
      Object.assign(bind,{tabId:t.tabId,targetId:t.targetId});
      writeNew(manifest,bind);
    }
    assertTarget(t,bind);
    if (!/^[a-f0-9]{32}$/i.test(t.targetId)) reject('CDP_PAGE_UNAVAILABLE');
    owned = true;
    const ws = httpUrl.replace(/^http:/,'ws:')+'/devtools/page/'+t.targetId;
    const result = await withCdpTarget(ws,()=>{},run=>collect(run,task,bind,period,dir,collectAll));
    assertTarget(await task('status'),bind);
    const done = await task('finish');
    if (done.panelState!=='completed' || done.taskId!==taskId || done.tabId!==bind.tabId) reject('TASK_STATE_CHANGED');
    finished = true;
    // A completed read remains deliverable even if the close acknowledgement is lost.
    let status = done;
    try {
      await task('close',{tabId:bind.tabId});
      status = await task('status');
      for (let i=0;status.tabOpen && i<10;i++) { await delay(150); status=await task('status'); }
    } catch { status = done; }
    delivered = true;
    return {ok:true,schemaVersion:1,instance,container:{id:container.id,name:container.name},
      operationId:t.operationId,taskId,tabId:bind.tabId,taskState:status.panelState,
      pageClosed:status.taskId===taskId && status.tabOpen===false,source:home,transport:'ecom-task-cdp',period,...result};
  } catch (error) {
    if (owned && !finished) {
      try {
        assertTarget(await task('status'),bind);
        await task('handoff',{deferActivation:true});
      } catch { /* Keep the original failure and user control. */ }
    }
    error.operationId ??= taskId;
    error.recovery = {...bind,completed:fs.readdirSync(dir).filter(s=>/^\d+\.json$/.test(s)).length,
      action:finished ? 'Read completed. Inspect task status and retained results before any further action.' :
        'Inspect the original task, resolve the blocker and return control. Resume with the same period and --task-id.'};
    throw error;
  } finally {
    fs.unlinkSync(lock);
    if (delivered) {
      for (const name of fs.readdirSync(dir))
        if (/^(?:shop|metrics|task|\d+)\.json$/.test(name)) fs.unlinkSync(path.join(dir,name));
      fs.rmdirSync(dir);
    }
  }
}
