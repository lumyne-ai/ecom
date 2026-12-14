import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {callMailbox, discover, inspectInConnection, instanceOf, verifyInConnection} from '../browser/session.mjs';
import {fail} from '../common.mjs';

const buyerEntry = 'https://login.taobao.com/member/login.jhtml';
const sellerEntry = 'https://myseller.taobao.com/';

// Pin both identifiers before checking the session. Only Ecom observes the
// password form. A click is never proof of a successful login.
export async function ensureSession(options, {
  connection = discover(options, {allowFixedDevCdp:true}),
  inspect = inspectInConnection, verify = verifyInConnection, call = callMailbox,
  pause = delay, expectedId, expectedHost, expectedService, expectedSeller,
} = {}) {
  const instance = instanceOf(connection);
  const {container} = await inspect(connection, options.container);
  const {id:containerId, name, login, platform} = container;
  const buyer = platform === 'taobao' && login.service === 'taobao';
  const seller = platform === 'taobao' && ['sycm','qianniu'].includes(login.service);
  const merchant = platform === 'xiaohongshu' && login.service === 'xiaohongshu' &&
    container.homeUrl?.startsWith('https://ark.xiaohongshu.com/');
  if (options['accept-xhs-merchant-terms'] && !merchant)
    throw fail('INVALID_ARGUMENT','Merchant terms apply only to Xiaohongshu Ark');
  const wholesale = platform === 'custom' && login.service === '1688';
  const pdd = platform === 'pinduoduo' && login.service === 'pinduoduo';
  const host = pdd ? 'mms.pinduoduo.com' : undefined;
  if ((expectedService && login.service !== expectedService) ||
      (expectedSeller && !seller) || (expectedId && expectedId !== containerId) || (expectedHost && host !== expectedHost) ||
      (options.instance && options.instance !== instance.id))
    throw fail('CONTAINER_PLATFORM_MISMATCH', 'The selected account changed');
  if (seller && !login.identityBound)
    throw fail('IDENTITY_REQUIRED', 'Bind and verify the merchant identity before automatic sign-in');
  if (options['accept-buyer-agreement'] && !buyer)
    throw fail('INVALID_ARGUMENT','Agreement consent applies only to the selected buyer');
  const taskId = randomUUID();
  let loginClick = 'not-attempted', agreementClick = 'not-attempted';
  const receipt = (status, extra) => ({ok:true, schemaVersion:1, instance,
    container:{id:containerId,name}, operationId:taskId, transport:'native-session',
    status, loginClick, agreementClick, ...extra});
  const check = async () => {
    const {container:current} = await verify(connection,containerId);
    if (current.id !== containerId || current.platform !== platform ||
        current.login.service !== login.service || current.name !== name)
      throw fail('PROTOCOL_MISMATCH','Account changed during sign-in');
    const state = current.login;
    if (seller && state.identityConfirmed) return true;
    if (state.authenticationState === 'authenticated') {
      if (seller || (login.identityBound && !state.identityConfirmed))
        throw fail('IDENTITY_UNCONFIRMED','Check the account binding before continuing');
      return true;
    }
    if (state.authenticationState === 'signed-out') return false;
    if (state.state === 'verification-required')
      throw fail('RISK_VERIFICATION_REQUIRED','Check the selected account in Ecom');
    throw fail('LOGIN_CHECK_UNAVAILABLE','No definitive authentication result');
  };
  const verified = async () => {
    try { return await check(); }
    catch (error) {
      if (error.code !== 'LOGIN_CHECK_UNAVAILABLE' || !seller) throw error;
      return false; // Inspect the exact merchant page before any interaction.
    }
  };
  if (login.verificationSupported || buyer || seller || wholesale || pdd || merchant) {
    if (await verified()) return receipt('backend-page',{reused:true,host});
  }
  if (connection.endpoint.sessionLoginProtocol !== 1)
    throw fail('BROWSER_UPGRADE_REQUIRED','The selected Ecom needs session login protocol 1');
  const url = buyer ? buyerEntry : seller ? sellerEntry :
    merchant ? 'https://ark.xiaohongshu.com/' :
    wholesale ? 'https://login.1688.com/member/signin.htm' :
    pdd ? 'https://mms.pinduoduo.com/login/?tab=1' : container.homeUrl;
  if (!url || !url.startsWith('https://') || url.includes('[REDACTED]'))
    throw fail('AUTH_REQUIRED','Open the configured account to sign in manually');
  const send = (method, fields = {}) => call(connection,{method,taskId,...fields},15000);
  const recovery = {taskId,containerId,instanceId:instance.id};
  let task;
  try {
    task = await send('task.open',{containerId,url,sessionLogin:true});
  } catch (error) {
    if (error.code === 'SESSION_LOGIN_IN_PROGRESS') {
      error.recovery = {containerId,instanceId:instance.id,action:'Check the active login in Agent tasks before retrying.'};
    } else if (error.executed === 'unknown') {
      error.recovery = recovery;
    }
    throw error;
  }
  if (task.taskId !== taskId || task.containerId !== containerId ||
      !task.tabOpen || task.state !== 'agent' || !Number.isInteger(task.tabId))
    throw fail('PROTOCOL_MISMATCH','Unexpected login task',{recovery});
  const probe = async fields => {
    const r = await send('task.session-login',{containerId,tabId:task.tabId,...fields});
    if (r.taskId !== taskId || r.tabId !== task.tabId || !r.loginProbe)
      throw fail('PROTOCOL_MISMATCH','Unexpected login action result',{executed:'unknown'});
    return r.loginProbe;
  };
  const waitForm = async () => {
    let state = 'not-ready';
    for (let i=0; i<8; i++) {
      await pause(500);
      try { state = await probe(); }
      catch (e) { if (e.code === 'TASK_PAGE_NOT_READY') continue; throw e; }
      if (!['form-unavailable','prefill-required'].includes(state)) break;
    }
    return state;
  };
  let finished = false;
  const handoff = async (status,reason) => {
    await send('task.handoff',{deferActivation:true});
    return receipt(status,{taskId,tabId:task.tabId,reused:false,reason});
  };
  try {
    if (!buyer && !seller && !wholesale && !pdd && !merchant) return await handoff('manual-login-required');
    let state;
    try {
      state = await waitForm();
      if (merchant && state === 'account-mode-required') {
        state = await probe({selectAccountMode:true});
        if (state === 'mode-selected') {
          await pause(750);
          state = await waitForm();
        }
      }
      if (state === 'prefill-required') {
        state = await probe({focusAccount:true});
        if (state === 'account-clicked') state = await waitForm();
      }
      if (merchant && state === 'merchant-terms-required') {
        if (!options['accept-xhs-merchant-terms']) return await handoff(state);
        agreementClick = 'unknown';
        state = await probe({acceptMerchantTerms:true});
        agreementClick = state;
        if (state === 'terms-clicked') state = await waitForm();
      }
      if (state === 'ready') {
        loginClick = 'unknown';
        state = await probe({submit:true});
        if (state === 'dispatched') {
          loginClick = 'dispatched';
          if (options['accept-buyer-agreement']) {
            await pause(1500);
            state = await probe({acceptBuyerAgreement:true});
            agreementClick = state;
          }
        }
      }
    } catch (e) {
      if (!['LOGIN_PAGE_CHANGED','TASK_PAGE_NOT_READY'].includes(e.code)) throw e;
    }
    if (state === 'verification-required') return await handoff(state);
    if (state && loginClick === 'not-attempted')
      return await handoff('login-pending',state);
    await pause(6000);
    if (!await check()) return await handoff('login-pending');
    await send('task.finish');
    finished = true;
    await send('task.close');
    return receipt('backend-page',{taskId,reused:false,host});
  } catch (e) {
    e.recovery = recovery;
    if (!finished) await send('task.handoff',{deferActivation:true}).catch(()=>{});
    throw e;
  }
}

// Check only the pinned account. Fresh positive evidence avoids a second
// platform check for successive reads in the same batch.
export async function ensureReadSession(connection, container, service, dependencies = {}) {
  if (connection.endpoint.sessionLoginProtocol !== 1) return;
  const {inspect = inspectInConnection} = dependencies;
  const {container:current} = await inspect(connection,container.id);
  const {login} = current;
  if (login.service !== service)
    throw fail('CONTAINER_PLATFORM_MISMATCH','Select the correct account for this read');
  const age = Date.now()/1000 - Number(login.checkedAt);
  if (login.authenticationState === 'authenticated' && !login.checking &&
      (!login.identityBound || login.identityConfirmed) && age >= 0 && age < 60) return;
  // Only the native Taobao buyer dialog on the submitted document qualifies.
  const buyer = current.platform === 'taobao' && service === 'taobao';
  const result = await ensureSession({container:container.id,'accept-buyer-agreement':buyer},
    {...dependencies,connection,expectedId:container.id,expectedService:service});
  if (result.status !== 'backend-page')
    throw fail(result.status === 'verification-required' ? 'RISK_VERIFICATION_REQUIRED' : 'AUTH_REQUIRED',
      'Resume sign-in from Agent tasks',{recovery:{taskId:result.taskId,containerId:container.id}});
}
