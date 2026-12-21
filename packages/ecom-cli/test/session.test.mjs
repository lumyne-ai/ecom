import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {inspectInConnection,verifyInConnection,requestInConnection,registeredReadInConnection,openBusinessPageInConnection,validateReadUrl,resolveContainer,processProfile} from '../lib/browser/session.mjs';
import {parse} from '../lib/cli.mjs';
const origin='https://example.com';
const accounts=[{id:'account-a',name:'示例甲'},{id:'account-b',name:'示例乙'}];
test('formal process discovery uses the native default and preserves explicit profile selection',()=>{
  const app='/Applications/Ecom.app/Contents/MacOS/Ecom';
  assert.equal(processProfile(app,app),path.join(os.homedir(),'Library','Application Support','Ecom','Ecom'));
  assert.equal(processProfile(app,app+' --user-data-dir=/tmp/独立 Profile --restore-last-session'),'/tmp/独立 Profile');
  assert.equal(processProfile('/Applications/Ecom Dev.app/Contents/MacOS/Ecom Dev','Ecom Dev'),null);
});
function fixture(handler) {
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'ecom-session-test-'));fs.chmodSync(folder,0o700);
  const endpoint={managedPageReadProtocol:1,instanceId:'fixture-instance',pid:process.pid,authToken:'fixture-only',allowedOrigin:origin};
  fs.writeFileSync(path.join(folder,'endpoint.json'),JSON.stringify(endpoint),{mode:0o600});
  const calls=[];
  const timer=setInterval(()=>{
    for(const file of fs.readdirSync(folder).filter(n=>n.endsWith('.request.json'))) {
      const message=JSON.parse(fs.readFileSync(path.join(folder,file),'utf8'));
      assert.equal(message.authToken,endpoint.authToken);
      assert.equal(message.instanceId,endpoint.instanceId);
      calls.push({method:message.method,containerId:message.containerId,url:message.url});
      const body=handler(message,{folder,endpoint});
      fs.writeFileSync(path.join(folder,file.replace('.request.json','.response.json')),JSON.stringify({schemaVersion:1,instanceId:endpoint.instanceId,operationId:file.replace('.request.json',''),...body}),{mode:0o600});
      fs.unlinkSync(path.join(folder,file));
    }
  },5);
  return {connection:{folder,endpoint,channel:'dev'},calls,close(){clearInterval(timer);fs.rmSync(folder,{recursive:true});}};
}
test('inspect/request parser rejects unsupported or incomplete inputs before discovery',()=>{
  assert.equal(parse(['containers','inspect','--container','示例甲']).options.container,'示例甲');
  assert.equal(parse(['session','request','--container','account-a','--url',origin+'/data','--method','GET']).options.method,'GET');
  for(const args of [['containers','inspect'],['session','request','--container','account-a'],['session','request','--container','a','--url',origin,'--body','x'],['containers','inspect','--container','a','--container','b']])assert.throws(()=>parse(args));
  for(const url of ['http://example.com/data','https://user:pass@example.com/','file:///tmp/data',origin+'/#fragment'])assert.throws(()=>validateReadUrl(url));
  for(const key of ['token','Cookie','_csrf','api_key','accessKey','password','__tk','__dtk','loginPointId','session'])assert.throws(()=>validateReadUrl(origin+'/?'+key+'=private'),e=>e.code==='CREDENTIAL_INPUT_REJECTED');
  assert.throws(()=>validateReadUrl(origin,'POST'),e=>e.code==='METHOD_UNSUPPORTED');
  assert.throws(()=>resolveContainer([{id:'a',name:'same'},{id:'b',name:'same'}],'same'),e=>e.code==='CONTAINER_AMBIGUOUS');
  assert.throws(()=>resolveContainer(accounts,'missing'),e=>e.code==='CONTAINER_NOT_FOUND');
});
test('inspect exposes selected metadata and separates stored binding from current verification',{skip:process.platform==='win32'},async()=>{
  const f=fixture(()=>({ok:true,shops:[{...accounts[0],platform:'taobao',homeUrl:origin+'/?token=private',icon:2,color:'#123456',state:'login-required',identity:{shopId:'sample-shop'},authentication:{service:'sycm',state:'signed-out',secret:'excluded'},verificationSupported:true,checkedAt:'123',expiry:{kind:'session',cookieExpiresAt:'456',cookie:'excluded'},diagnostics:{cookie:'excluded'}}]}));
  try {
    const result=await inspectInConnection(f.connection,'示例甲');
    assert.equal(result.container.id,'account-a');assert.equal(result.container.login.identityBound,true);assert.equal(result.container.login.identityConfirmed,false);
    assert.equal(result.container.login.authenticationState,'signed-out');
    const text=JSON.stringify(result);assert.ok(!text.includes('private'));assert.ok(!text.includes('excluded'));
    assert.equal(f.calls.length,1);assert.equal(f.calls[0].method,'shops.list');
  }finally{f.close();}
});
test('verification checks only the resolved account and projects fresh authentication and identity state',{skip:process.platform==='win32'},async()=>{
  let mismatch=false;
  const f=fixture(message=>{
    if(message.method==='containers.list')return {ok:true,containers:accounts};
    assert.equal(message.method,'shops.verify');
    assert.equal(message.containerId,'account-a');
    return mismatch ? {ok:false,error:{code:'SHOP_IDENTITY_MISMATCH'}} :
      {ok:true,shops:[{...accounts[0],state:'ready',checkedAt:'456',identity:{shopId:'private-id'},authentication:{state:'authenticated'}}]};
  });
  try {
    assert.equal(parse(['containers','verify','--container','示例甲']).options.container,'示例甲');
    assert.throws(()=>parse(['containers','verify']),{code:'INVALID_ARGUMENT'});
    const result=await verifyInConnection(f.connection,'示例甲');
    assert.equal(result.container.login.authenticationState,'authenticated');
    assert.equal(result.container.login.identityConfirmed,true);
    assert.equal(result.container.login.checkedAt,'456');
    assert.ok(!JSON.stringify(result).includes('private-id'));
    mismatch=true;
    await assert.rejects(verifyInConnection(f.connection,'account-a'),{code:'SHOP_IDENTITY_MISMATCH'});
  }finally{f.close();}
});
test('verification uses the native account check for every platform and preserves its login verdict', {
  skip: process.platform === 'win32',
}, async () => {
  const cases = [
    {id: 'pdd-in', service: 'pinduoduo', state: 'signed-in', authenticationState: 'authenticated'},
    {id: 'pdd-out', service: 'pinduoduo', state: 'login-required', authenticationState: 'signed-out'},
    {id: 'xhs-merchant', service: 'xiaohongshu', state: 'signed-in', authenticationState: 'authenticated'},
    {id: 'xhs-front', service: 'xiaohongshu', state: 'signed-in', authenticationState: 'authenticated'},
    {id: 'xhs-front-closed', service: 'xiaohongshu', state: 'verification-required', authenticationState: 'unknown'},
    {id: 'taobao-buyer', service: 'taobao', state: 'signed-in', authenticationState: 'authenticated'},
  ];
  const containers = cases.map(({id}) => ({id, name: `Example ${id}`}));
  const checkedAt = '456';
  const f = fixture(message => {
    if (message.method === 'containers.list') return {ok: true, containers};
    const {service, state, authenticationState} = cases.find(({id}) => id === message.containerId);
    return {ok: true, shops: [{
      ...containers.find(({id}) => id === message.containerId),
      state,
      checkedAt,
      verificationSupported: true,
      authentication: {service, state: authenticationState},
    }]};
  });
  try {
    for (const {id, service, state, authenticationState} of cases) {
      const result = await verifyInConnection(f.connection, `Example ${id}`);
      assert.equal(result.container.id, id);
      const login = result.container.login;
      assert.deepEqual(
        [login.service, login.state, login.authenticationState, login.checkedAt, login.verificationSupported, login.identityConfirmed],
        [service, state, authenticationState, checkedAt, true, false],
        id,
      );
    }
    assert.deepEqual(f.calls, cases.flatMap(({id}) => [
      {method: 'containers.list', containerId: undefined, url: undefined},
      {method: 'shops.verify', containerId: id, url: undefined},
    ]));
  } finally {
    f.close();
  }
});
test('concurrent session requests pin the original instance and separate account IDs',{skip:process.platform==='win32'},async()=>{
  const f=fixture(message=>message.method==='containers.list'?{ok:true,containers:accounts}:{ok:true,containerId:message.containerId,httpStatus:200,data:{account:message.containerId,value:message.containerId==='account-a'?11:22}});
  try {
    const [a,b]=await Promise.all(accounts.map(account=>requestInConnection(f.connection,{container:account.name,url:origin+'/data'})));
    assert.equal(a.data.account,'account-a');assert.equal(b.data.account,'account-b');
    assert.equal(a.instance.id,b.instance.id);assert.notEqual(a.operationId,b.operationId);
    assert.equal(a.businessStatus,'not-evaluated');assert.equal(b.httpStatus,200);
    assert.ok(f.calls.every(c=>['containers.list','session.get'].includes(c.method)));
    const count=f.calls.length;
    await assert.rejects(requestInConnection(f.connection,{container:'account-a',url:'https://other.example/data'}),e=>e.code==='ORIGIN_NOT_ALLOWED');
    assert.equal(f.calls.length,count);
  }finally{f.close();}
});
test('native readiness/errors survive the CLI boundary and wrong-account replies are rejected',{skip:process.platform==='win32'},async()=>{
  let wrongAccount=false;
  const f=fixture(message=>message.method==='containers.list'?{ok:true,containers:accounts}:wrongAccount?{ok:true,containerId:'account-b',httpStatus:200,data:{}}:{ok:false,error:{code:'SHOP_NOT_READY',executed:false,httpStatus:0}});
  try {
    await assert.rejects(requestInConnection(f.connection,{container:'account-a',url:origin+'/data'}),e=>e.code==='SHOP_NOT_READY'&&e.executed===false&&e.httpStatus===0&&!!e.operationId);
    wrongAccount=true;
    await assert.rejects(requestInConnection(f.connection,{container:'account-a',url:origin+'/data'}),e=>e.code==='PROTOCOL_MISMATCH'&&e.executed==='unknown');
  }finally{f.close();}
});
test('restart between container selection and submission refuses without a session request',{skip:process.platform==='win32'},async()=>{
  const f=fixture((message,{folder,endpoint})=>{
    fs.writeFileSync(path.join(folder,'endpoint.json'),JSON.stringify({...endpoint,instanceId:'replacement'}),{mode:0o600});
    return {ok:true,containers:accounts};
  });
  try {
    await assert.rejects(requestInConnection(f.connection,{container:'account-a',url:origin+'/data'}),e=>e.code==='INSTANCE_CHANGED');
    assert.equal(f.calls.length,1);
  }finally{f.close();}
});

test('registered reads require a matching browser catalog and freeze account and operation',{skip:process.platform==='win32'},async()=>{
  const hash='a'.repeat(64);let mismatch=false;
  const f=fixture(message=>message.method==='containers.list'?{ok:true,containers:accounts}:{ok:true,containerId:message.containerId,businessOperation:mismatch?'other-operation':message.operation,httpStatus:200,data:{code:0,data:{value:11}}});
  try {
    await assert.rejects(registeredReadInConnection(f.connection,{container:'account-a'},'alimama.report',{},hash),e=>e.code==='BROWSER_UPGRADE_REQUIRED');
    Object.assign(f.connection.endpoint,{businessReadProtocol:1,businessReadRegistryHash:hash});
    fs.writeFileSync(path.join(f.connection.folder,'endpoint.json'),JSON.stringify(f.connection.endpoint),{mode:0o600});
    await assert.rejects(registeredReadInConnection(f.connection,{container:'account-a'},'alimama.report',{},'b'.repeat(64)),e=>e.code==='BROWSER_UPGRADE_REQUIRED');
    assert.equal(f.calls.length,0);
    const result=await registeredReadInConnection(f.connection,{container:'示例甲'},'alimama.report',{page:1},hash);
    assert.equal(result.container.id,'account-a');assert.equal(result.operation,'alimama.report');assert.equal(result.transport,'native-business-read');
    assert.equal(f.calls[1].method,'business.read');
    mismatch=true;
    await assert.rejects(registeredReadInConnection(f.connection,{container:'account-a'},'alimama.report',{},hash),e=>e.code==='PROTOCOL_MISMATCH'&&e.executed==='unknown');
  }finally{f.close();}
});

test('native auth diagnostics expose bounded context and public assets without secrets',{skip:process.platform==='win32'},async()=>{
  const f=fixture(message=>message.method==='containers.list'?{ok:true,containers:accounts}:{ok:false,error:{code:'AUTH_CONTEXT_REQUIRED',executed:false,httpStatus:200,diagnostics:{phase:'auth-dmp-context',netError:-2,bodyKind:'html',matchingTabFound:false,token:'private',publicScripts:['https://g.alicdn.com/dmp/app.js','https://g.alicdn.com/dmp/app.js?token=private','https://other.example/app.js']}}});
  try {
    await assert.rejects(requestInConnection(f.connection,{container:'account-a',url:origin+'/data'}),error=>{
      assert.deepEqual(error.diagnostics,{phase:'auth-dmp-context',netError:-2,bodyKind:'html',matchingTabFound:false,publicScripts:['https://g.alicdn.com/dmp/app.js']});
      assert.ok(!JSON.stringify(error.diagnostics).includes('private'));return error.code==='AUTH_CONTEXT_REQUIRED';
    });
  }finally{f.close();}
});

test('registered page fallback pins the container, defaults to background and never rewrites account settings',{skip:process.platform==='win32'},async()=>{
  const hash='a'.repeat(64);let foreground=false,bad=false,restoration;
  const f=fixture(message=>{
    if(message.method==='containers.list')return {ok:true,containers:accounts};
    assert.equal(message.method,'shops.open');assert.equal(message.businessOperation,'alimama.member-config');
    assert.equal(message.containerId,'account-a');assert.equal(message.background,!foreground);assert.equal(message.reuse,!foreground);
    assert.equal(message.homeUrl,undefined);assert.equal(message.url,undefined);
    return {ok:true,containerId:'account-a',requestedUrl:bad?'https://other.example/':'https://one.alimama.com/',navigation:'started',...(restoration?{restoration}:{})};
  });
  try {
    Object.assign(f.connection.endpoint,{businessReadRegistryHash:hash,businessPageOpenProtocol:1});
    fs.writeFileSync(path.join(f.connection.folder,'endpoint.json'),JSON.stringify(f.connection.endpoint),{mode:0o600});
    const a=await openBusinessPageInConnection(f.connection,{container:'示例甲'},'alimama.member-config','https://one.alimama.com/',hash);
    assert.equal(a.background,true);assert.equal(a.authentication,'not-verified');
    restoration={status:'navigation-queued',restore:{containerId:'account-a',tabId:3,requestId:'restore-123',phase:'queued'}};
    const queued=await openBusinessPageInConnection(f.connection,{container:'account-a'},'alimama.member-config','https://one.alimama.com/',hash);
    assert.equal(queued.restoration.status,'navigation-queued');assert.equal(queued.restoration.restore.tabId,3);
    restoration.restore.containerId='account-b';
    await assert.rejects(openBusinessPageInConnection(f.connection,{container:'account-a'},'alimama.member-config','https://one.alimama.com/',hash),e=>e.code==='PROTOCOL_MISMATCH');
    restoration=undefined;
    foreground=true;
    const b=await openBusinessPageInConnection(f.connection,{container:'account-a',foreground:true},'alimama.member-config','https://one.alimama.com/',hash);assert.equal(b.background,false);
    bad=true;
    await assert.rejects(openBusinessPageInConnection(f.connection,{container:'account-a',foreground:true},'alimama.member-config','https://one.alimama.com/',hash),e=>e.code==='PROTOCOL_MISMATCH');
  }finally{f.close();}
});

test('API reads require managed tasks and retain the original ID on a rate limit',{skip:process.platform==='win32'},async()=>{
  const taskId='01234567-1234-4123-8123-0123456789ab';
  const f=fixture(m=>m.method==='containers.list'?{ok:true,containers:accounts}:
    {ok:false,taskId,error:{code:'RATE_LIMITED',executed:true,httpStatus:429}});
  const run=()=>requestInConnection(f.connection,{container:'account-a',url:origin+'/data'});
  try {
    f.connection.endpoint.managedPageReadProtocol=0;
    await assert.rejects(run(),{code:'BROWSER_UPGRADE_REQUIRED'});
    f.connection.endpoint.managedPageReadProtocol=1;
    await assert.rejects(run(),e=>e.code==='RATE_LIMITED'&&e.recovery.taskId===taskId);
    assert.equal(f.calls.filter(c=>c.method==='session.get').length,1);
  } finally { f.close(); }
});
