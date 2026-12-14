import assert from 'node:assert/strict';
import test from 'node:test';
import {parse} from '../lib/cli.mjs';
import {ensureReadSession,ensureSession} from '../lib/login/native-session.mjs';

function fixture({service='taobao',reuse=false,stage='ready',failure,confirmed=true}={}) {
  const seller=service==='sycm';
  const container={id:'one',name:'Account',platform:service==='pinduoduo'?service:service==='1688'?'custom':service==='manual'?'wangdiantong':'taobao',
    homeUrl:'https://mms.pinduoduo.com/login/',login:{service,identityBound:seller,verificationSupported:true}};
  const events=[];
  let checks=0;
  const deps={
    connection:{endpoint:{instanceId:'dev',sessionLoginProtocol:1}},
    inspect:async()=>({container}),pause:async()=>{},
    verify:async()=>{
      const valid=++checks>1||reuse;
      return {container:{...container,login:{...container.login,
        authenticationState:valid?'authenticated':'signed-out',identityConfirmed:seller&&valid&&confirmed}}};
    },
    call:async (_,p)=>{
      events.push(p);
      assert.equal(p.taskId,events[0].taskId);
      if(p.method==='task.open')return {...p,tabId:42,tabOpen:true,state:'agent'};
      if(p.method==='task.session-login'){
        assert.equal(p.containerId,'one');
        assert.equal(p.tabId,42);
        if(p.submit&&failure)throw Object.assign(new Error(),{code:failure,executed:'unknown'});
        const loginProbe=p.submit?'dispatched':p.acceptBuyerAgreement?'agreement-dispatched':
          p.focusAccount?'account-clicked':events.some(e=>e.focusAccount)?'ready':stage;
        return {...p,loginProbe};
      }
      return {};
    },
  };
  return {events,deps,run:opts=>ensureSession({container:'one',...opts},deps)};
}
test('native sign-in is discoverable and rejects desktop target selection',()=>{
  assert.equal(parse(['session','ensure','--container','one']).command,'session ensure');
  assert.throws(()=>parse(['shops','open-login','--container','one','--window-id','1']));
});
test('reuse skips opening and submitting',async()=>{
  for(const service of ['sycm','taobao','pinduoduo']){
    const f=fixture({service,reuse:true});
    assert.equal((await f.run()).reused,true);
    assert.equal(f.events.length,0);
  }
});
test('buyer focuses once, dispatches once and requires scoped agreement consent',async()=>{
  for(const consent of [true,false]){
    const f=fixture({stage:'prefill-required'});
    assert.equal((await f.run({'accept-buyer-agreement':consent})).status,'backend-page');
    assert.ok(f.events[0].sessionLogin);
    assert.equal(f.events.filter(e=>e.focusAccount).length,1);
    assert.equal(f.events.filter(e=>e.submit).length,1);
    assert.equal(f.events.filter(e=>e.acceptBuyerAgreement).length,Number(consent));
    assert.deepEqual(f.events.slice(-2).map(e=>e.method),['task.finish','task.close']);
  }
});
test('seller must match the binding after sign-in',async()=>{
  const f=fixture({service:'sycm',confirmed:false});
  await assert.rejects(f.run(),{code:'IDENTITY_UNCONFIRMED'});
  assert.equal(f.events.at(-1).deferActivation,true);
  assert.equal(f.events.filter(e=>e.submit).length,1);
  const g=fixture({service:'sycm'});
  assert.equal((await g.run()).status,'backend-page');
  assert.equal(g.events[0].url,'https://myseller.taobao.com/');
});
test('challenge, unsupported form, timeout and wrong target never replay',async()=>{
  const f=fixture({stage:'verification-required'});
  assert.equal((await f.run()).status,'verification-required');
  assert.equal(f.events.some(e=>e.submit),false);
  const g=fixture({failure:'OPERATION_TIMEOUT'});
  await assert.rejects(g.run(),{code:'OPERATION_TIMEOUT'});
  assert.equal(g.events.filter(e=>e.submit).length,1);
  assert.equal(g.events.at(-1).deferActivation,true);
  const h=fixture();
  h.deps.expectedId='other';
  await assert.rejects(h.run(),{code:'CONTAINER_PLATFORM_MISMATCH'});
  assert.equal(h.events.length,0);
  const i=fixture({service:'manual'});
  assert.equal((await i.run()).status,'manual-login-required');
  assert.equal(i.events.some(e=>e.submit),false);
});

test('wholesale and Pinduoduo pin the login route and never accept buyer terms', async()=>{
  for (const [service,url] of [['1688','https://login.1688.com/member/signin.htm'],
      ['pinduoduo','https://mms.pinduoduo.com/login/?tab=1']]) {
    const f=fixture({service});
    await assert.rejects(f.run({'accept-buyer-agreement':true}),{code:'INVALID_ARGUMENT'});
    assert.equal((await f.run()).status,'backend-page');
    assert.equal(f.events[0].url,url);
    assert.equal(f.events.filter(e=>e.submit).length,1);
  }
});

test('Ark account mode precedes consent, recheck and a single submission',async()=>{
  for (const consent of [false,true]) {
    const f=fixture({service:'xiaohongshu'});
    const {container}=await f.deps.inspect();
    container.platform='xiaohongshu';
    container.homeUrl='https://ark.xiaohongshu.com/';
    const call=f.deps.call;
    let mode=false, checked=false;
    f.deps.call=async(c,p)=>{
      const r=await call(c,p);
      if (p.method!=='task.session-login') return r;
      if (p.selectAccountMode) {mode=true;r.loginProbe='mode-selected';}
      else if (!mode) r.loginProbe='account-mode-required';
      else if (p.acceptMerchantTerms) {checked=true;r.loginProbe='terms-clicked';}
      else if (!checked) r.loginProbe='merchant-terms-required';
      return r;
    };
    const result=await f.run({'accept-xhs-merchant-terms':consent});
    assert.equal(result.status,consent?'backend-page':'merchant-terms-required');
    assert.equal(f.events.filter(p=>p.selectAccountMode).length,1);
    assert.equal(f.events.filter(p=>p.acceptMerchantTerms).length,Number(consent));
    assert.equal(f.events.filter(p=>p.submit).length,Number(consent));
  }
});

test('seller calls reject buyer targets and concurrent recovery reports the pinned container',async()=>{
  const f=fixture();
  f.deps.expectedSeller=true;
  await assert.rejects(f.run(),{code:'CONTAINER_PLATFORM_MISMATCH'});
  assert.equal(f.events.length,0);
  const g=fixture();
  let attempts=0;
  g.deps.call=async()=>{attempts++;throw Object.assign(new Error(),{code:'SESSION_LOGIN_IN_PROGRESS'});};
  await assert.rejects(g.run(),e=>e.code==='SESSION_LOGIN_IN_PROGRESS' &&
    e.recovery.containerId==='one' && !e.recovery.taskId);
  assert.equal(attempts,1);
});

test('read recovery confirms only the pinned buyer dialog before closing',async()=>{
  for(const service of ['taobao','1688','sycm']){
    const f=fixture({service});
    await ensureReadSession(f.deps.connection,{id:'one'},service,f.deps);
    assert.deepEqual(f.events.filter(e=>e.submit||e.acceptBuyerAgreement)
      .map(e=>e.submit?'submit':'agree'),service==='taobao'?['submit','agree']:['submit']);
    assert.deepEqual(f.events.slice(-2).map(e=>e.method),['task.finish','task.close']);
  }
});
test('buyer reads skip consent on reuse or challenge and require verified success',async()=>{
  const run=f=>ensureReadSession(f.deps.connection,{id:'one'},'taobao',f.deps);
  const reused=fixture({reuse:true});
  await run(reused);
  assert.equal(reused.events.length,0);
  const challenge=fixture({stage:'verification-required'});
  await assert.rejects(run(challenge),{code:'RISK_VERIFICATION_REQUIRED'});
  assert.equal(challenge.events.some(e=>e.submit||e.acceptBuyerAgreement),false);
  const failed=fixture();
  const {container}=await failed.deps.inspect();
  container.login.authenticationState='signed-out';
  failed.deps.verify=failed.deps.inspect;
  await assert.rejects(run(failed),{code:'AUTH_REQUIRED'});
  assert.equal(failed.events.filter(e=>e.acceptBuyerAgreement).length,1);
  assert.equal(failed.events.at(-1).deferActivation,true);
});
