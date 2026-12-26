// Copyright 2026 Ecom Authors. MPL-2.0.
// macOS only. Use the built Dev application with an empty throwaway profile.
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {createServer} from 'node:http';
import {taskCommand} from '../packages/ecom-cli/lib/browser/task.mjs';
import {cdpCommand} from '../packages/ecom-cli/lib/browser/cdp.mjs';
import {nativeCall} from './cli.mjs';
import {discover} from '../packages/ecom-cli/lib/browser/session.mjs';
import {readMemoryInConnection} from '../packages/ecom-cli/lib/browser/memory.mjs';

const build = fileURLToPath(new URL('../.brave-build/', import.meta.url));
const exe = path.join(build, 'mac-dev/Ecom Dev.app/Contents/MacOS/Ecom Dev');
fs.accessSync(exe, fs.constants.X_OK);
const profile = fs.mkdtempSync(path.join(build, 'input-yield-test-'));
const probe = createServer();
probe.listen(0,'127.0.0.1');
await once(probe,'listening');
const port = probe.address().port;
probe.close();
const settings=path.join(profile,'Local State');
assert(!fs.existsSync(settings));
fs.writeFileSync(settings,JSON.stringify({ecom:{cdp_port:port}}),{flag:'wx',mode:0o600});
const app = spawn(exe, ['--user-data-dir=' + profile, '--no-first-run',
  '--no-default-browser-check', 'ecom://shops/'], {stdio:'ignore'});
const call = (method, params) => nativeCall(profile, {method, ...params});
const create = async (name, color, customPlatformName) =>
  (await call('shops.create', {name, color, platform:'custom', customPlatformName,
    entryUrl:'https://example.invalid/'})).createdContainerId;

const server = createServer((req,res)=>{
  res.writeHead(200,{'Content-Type':'text/html'});
  res.end('<button onclick="this.textContent=String(Number(this.textContent)+1)">0</button><a target="_blank" href="/child">Child</a>');
});
server.listen(0,'127.0.0.1');
await once(server,'listening');
try {
  const endpoint = path.join(profile, 'Default/.ecom-native-cli/endpoint.json');
  for (let i = 0; i < 150 && !fs.existsSync(endpoint); ++i) {
    assert.equal(app.exitCode, null);
    await sleep(200);
  }
  const connection = discover({profile});
  assert.equal(connection.endpoint.pid, app.pid);

  assert.equal(connection.endpoint.inputYieldProtocol,1);
  const container = await create('Test', '#3366dd', 'Unit');
  const url = 'http://127.0.0.1:'+server.address().port+'/test';
  const tabs = async () => (await readMemoryInConnection(connection)).tabs;
  const initial = (await tabs()).find(t=>t.selected);
  assert(initial);
  const run = (action, options) => taskCommand('task '+action,{profile,...options});
  const defaults = (await run('list')).inputDelays;
  assert.deepEqual(defaults,{leaveMs:500,motionMs:3000,interactionMs:5000});
  for (const values of [{leaveMs:700,motionMs:3200,interactionMs:5500}, defaults]) {
    const cli=fileURLToPath(new URL('../packages/ecom-cli/bin/ecom-cli.mjs',import.meta.url));
    const saved=JSON.parse(execFileSync(process.execPath,[cli,'task','input-delays',
      '--params-json',JSON.stringify(values),'--profile',profile,'--json'],{encoding:'utf8'}));
    assert.deepEqual(saved.inputDelays,values);
    assert.deepEqual((await run('list')).inputDelays,values);
  }
  await assert.rejects(run('open',{container,url,'window-id':'2147483647'}),{code:'BROWSER_WINDOW_REQUIRED'});
  for (const shared of [true,false]) {
    const opened = await run('open',{container,url,...(shared?{'window-id':String(initial.windowId)}:{})});
    assert.equal(opened.sharedWindow,shared);
    const opts={'task-id':opened.taskId};
    const step = (action,more={})=>run(action,{...opts,...more});
    await sleep(600);
    const page=(await tabs()).find(t=>t.tabId===opened.tabId);
    assert(page);
    assert.equal(page.windowId===initial.windowId,shared);
    const guard=()=>call('task.input-state',{targetId:opened.targetId});
    const identity=await guard();
    assert.equal(identity.taskId,opened.taskId);
    assert.equal(identity.containerId,container);
    assert.equal(identity.agentControlled,true);
    assert.equal(identity.yieldMs,0);
    const click=async name=>{
      const snap=await step('snapshot');
      const entry=snap.result.entries.find(e=>e.name===name);
      assert(entry);
      return step('click',{'snapshot-id':snap.snapshotId,ref:String(entry.ref)});
    };
    await click('0');
    assert((await step('snapshot')).result.entries.some(e=>e.name==='1'));
    assert.equal((await guard()).inputRevision,identity.inputRevision);
    const cdp = (method,params) => cdpCommand('call',{...opts,container,profile,
      'cdp-target':opened.targetId,'cdp-method':method,'params-json':JSON.stringify(params)});
    await assert.rejects(cdp('Page.bringToFront',{}),{code:'FOCUS_PROTECTED'});
    await assert.rejects(cdpCommand('call',{profile,'cdp-target':opened.targetId,
      'cdp-method':'Runtime.evaluate','params-json':'{"expression":"1"}'}),{code:'CDP_TASK_MISMATCH'});
    await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:10,y:10});
    assert.equal((await guard()).yieldMs,0);
    await cdp('Runtime.evaluate',{userGesture:true,expression:"document.querySelector('a').click()"});
    await sleep(650);
    const state=await step('status');
    assert.equal(state.tabs.length,2);
    const child=state.tabs.find(t=>t.tabId!==opened.tabId);
    assert.equal((await tabs()).find(t=>t.tabId===child.tabId).windowId,page.windowId);
    await step('handoff',{defer:true});
    await sleep(5100);
    assert.equal((await guard()).agentControlled,false);
    assert.equal((await step('status')).panelState,'waiting');
    await step('resume');
    assert.equal((await guard()).agentControlled,true);
    const focus=(await tabs()).find(t=>t.windowId===initial.windowId&&t.selected);
    assert.equal(focus.tabId,initial.tabId);
    await step('finish');
    await step('close',{tab:String(child.tabId)});
    await step('close');
    console.log('Passed',shared?'ordinary':'dedicated','task, popup, input, focus and explicit handoff');
  }
} finally {
  server.close();
  if (app.exitCode === null && !app.signalCode) {
    const done = once(app, 'exit');
    app.kill('SIGINT');
    await done;
  }
  assert.equal(fs.realpathSync(profile), profile);
  fs.rmSync(profile, {recursive:true});
}
