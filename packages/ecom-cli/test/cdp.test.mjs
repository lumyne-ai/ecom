import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {cdpCommand} from '../lib/browser/cdp.mjs';
import {parse} from '../lib/cli.mjs';

test('CDP pins an authenticated profile and fails closed before a task call', async t => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ecom-cdp-'));
  const target = 'a'.repeat(32);
  const record = path.join(profile, 'DevToolsActivePort');
  let live = '/devtools/browser/abc';
  const server = http.createServer((req,res) => {
    res.end(JSON.stringify(req.url === '/json/version'
      ? {webSocketDebuggerUrl:'ws://' + req.headers.host + live}
      : [{id:target, type:'page'}]));
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => {server.close(); fs.rmSync(profile,{recursive:true});});
  const port = String(server.address().port);
  const resolve = ({instance}, flags) => {
    assert.equal(flags.allowFixedDevCdp,true);
    return {channel:instance === 'dev' ? 'dev' : 'stable',
      endpoint:{instanceId:instance ?? 'stable', userDataDir:profile, pid:1}};
  };
  const endpoint = args => cdpCommand('endpoint',parse(['cdp','endpoint',...args]).options,resolve);
  await assert.rejects(endpoint([]),{code:'CDP_NOT_ENABLED'});
  fs.writeFileSync(record,port+'\n'+live,{flag:'wx'});
  assert.equal((await endpoint([])).instance.channel,'stable');
  assert.equal((await endpoint(['--instance','dev','--cdp-port',port])).instance.channel,'dev');
  await assert.rejects(endpoint(['--cdp-port','1']),{code:'CDP_ENDPOINT_INVALID'});
  await assert.rejects(endpoint(['--profile','relative']),{code:'INVALID_ARGUMENT'});
  live += 'd';
  await assert.rejects(endpoint([]),{code:'CDP_ENDPOINT_INVALID'});
  live = live.slice(0,-1);
  const options = {'cdp-target':target,'task-id':'task',container:'account','cdp-method':'Page.getFrameTree'};
  const task = {instance:{id:'stable'},taskId:'task',containerId:'account',tabOpen:true,
    tabId:1,targetId:target,tabs:[{selected:true,tabId:1,targetId:target}],state:'agent',panelState:'running'};
  const call = patch => cdpCommand('call',options,resolve,async (command,selector) => {
    assert.equal(command,'task status');
    assert.equal(selector.instance,'stable');
    return {...task,...patch};
  });
  for (const patch of [{containerId:'other'},{tabId:2},{taskId:'other'},{targetId:'other'},{instance:{id:'dev'}}])
    await assert.rejects(call(patch),{code:'CDP_TASK_MISMATCH'});
  for (const patch of [{state:'human'},{panelState:'waiting'},{busy:true}])
    await assert.rejects(call(patch),{code:'CDP_TASK_PAUSED'});
  await assert.rejects(cdpCommand('snapshot',{...options,container:undefined},resolve),{code:'INVALID_ARGUMENT'});
  assert.throws(() => parse(['item','media','--cdp-port',port]),{code:'INVALID_ARGUMENT'});
});
