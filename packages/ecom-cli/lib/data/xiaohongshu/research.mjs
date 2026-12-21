import {randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {callMailbox} from '../../browser/session.mjs';
import {fail} from '../../common.mjs';
import {searchEndpoint,withSearchCard} from './card-page.mjs';

const blockCodes = {
  'rate-limited':'XHS_RATE_LIMITED',
  'login-required':'XHS_LOGIN_REQUIRED',
  'verification-required':'XHS_VERIFICATION_REQUIRED',
  'access-restricted':'XHS_ACCESS_RESTRICTED',
};

export async function withResearch(connection, container, query, run, deps = {}) {
  if (connection.endpoint.nativeReadProtocol !== 1 || connection.endpoint.xhsResearchProtocol !== 1) {
    throw fail('BROWSER_UPGRADE_REQUIRED','Use Ecom with xhsResearchProtocol 1');
  }
  const call = deps.call ?? callMailbox;
  const wait = deps.wait ?? sleep;
  const sessionId = randomUUID();
  const identity = {sessionId, containerId:container.id};
  if (connection.endpoint.xhsTaskProtocol !== 1)
    throw fail('BROWSER_UPGRADE_REQUIRED','Ecom must support xhsTaskProtocol 1');
  const taskId = deps.resumeTask ?? deps.card?.taskId ?? sessionId;
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(taskId))
    throw fail('INVALID_ARGUMENT','Expected a task UUID');
  const recovery = {taskId,containerId:container.id,instanceId:connection.endpoint.instanceId,
    action:'Inspect task status. Take over the original tab, resolve the restriction, return control and use --task-id with the same target. Do not repeat navigation.'};
  async function task(action) {
    const receipt = await call(connection,{method:'task.'+action,taskId,
      ...(action==='handoff' ? {deferActivation:true} : {})},10000);
    if (receipt.taskId !== taskId || receipt.containerId !== container.id ||
        (recovery.tabId !== undefined && receipt.tabId !== recovery.tabId) ||
        (action === 'finish' && receipt.panelState !== 'completed'))
      throw fail('PROTOCOL_MISMATCH','Unexpected Agent task',{executed:'unknown'});
    return receipt;
  }
  let attached = false;
  let cardStep;
  const inbox = [];
  let result;
  async function request(action, message = {}) {
    const result = await call(connection,{method:'xhs.research.'+action,...identity,...message},10000);
    if (result.sessionId !== sessionId || result.containerId !== container.id) {
      throw fail('PROTOCOL_MISMATCH','Private Xiaohongshu session does not match its target',
        {executed:'unknown',operationId:result.operationId});
    }
    return result;
  }
  try {
    const opened = await request('open',{...query,taskId});
    attached = true;
    const status = await task('status');
    if (!status.tabOpen || status.panelState !== 'running' ||
        (deps.card && (status.tabId !== deps.card.tabId || status.targetId !== deps.card.targetId)))
      throw fail('TASK_STATE_CHANGED','Original task is no longer running',{executed:'unknown'});
    recovery.tabId = status.tabId;
    async function step(action = 'poll', argument) {
      const result = cardStep ? await cardStep(action,argument) :
        await request('step',{action,...(argument === undefined ? {} : {argument})});
      if (!Array.isArray(result.events)) throw fail('PROTOCOL_MISMATCH','Browser returned invalid Xiaohongshu response events',{executed:true});
      for (const event of result.events) {
        const msg = String(event.response?.msg ?? event.response?.message ?? '');
        const code = event.httpStatus === 429 || /频繁|限流/.test(msg) ? 'XHS_RATE_LIMITED'
          : event.httpStatus === 401 || /请登录|未登录|登录失效/.test(msg) ? 'XHS_LOGIN_REQUIRED'
          : /验证|验证码/.test(msg) ? 'XHS_VERIFICATION_REQUIRED'
          : event.httpStatus === 403 || /安全限制|访问受限/.test(msg) ? 'XHS_ACCESS_RESTRICTED' : null;
        if (code) throw fail(code,'Xiaohongshu stopped this read',{executed:true,httpStatus:event.httpStatus});
      }
      inbox.push(...result.events);
      if (inbox.length > 30) throw fail('XHS_UNEXPECTED_RESPONSES','Too many unmatched Xiaohongshu responses',{executed:true});
      const blocker = Object.hasOwn(blockCodes,result.state) ? blockCodes[result.state] : null;
      if (blocker) throw fail(blocker,'Check access on the original Xiaohongshu page',
        {executed:true,operationId:result.operationId});
      return result;
    }
    async function until(probe, code, label) {
      const deadline = performance.now() + 18000;
      do {
        const result = await probe();
        if (result) return result;
        await wait(250);
      } while (performance.now() < deadline);
      throw fail(code,label,{executed:true,operationId:opened.operationId});
    }
    async function response(matches, code) {
      const result = await until(async () => {
        const index = inbox.findIndex(matches);
        if (index >= 0) return inbox.splice(index,1)[0];
        await step();
      },code,'Site did not return the expected Xiaohongshu response');
      if (result.httpStatus === 429) throw fail('XHS_RATE_LIMITED','Xiaohongshu rate limited this read',{executed:true,httpStatus:429});
      if (result.httpStatus !== 200) throw fail('XHS_HTTP_ERROR','Xiaohongshu did not return HTTP 200',{executed:true,httpStatus:result.httpStatus});
      if (result.response?.success !== true) throw fail('XHS_REQUEST_REJECTED','Xiaohongshu rejected this read',{executed:true});
      return result;
    }
    const advance = (action, argument) => {
      if (deps.resumeTask) throw fail('XHS_CHECKPOINT_REQUIRED','Resume only reads data already present on the original page',{executed:true});
      return until(async () =>
        (await step(action,argument)).state === 'advanced', 'XHS_CONTROL_UNAVAILABLE',
        'Xiaohongshu did not expose the required visible control');
    };
    const requestWaitsMs = [];
    // Check for restrictions before each action. The application schedules commands.
    const checkAccess = () => step();
    const execute = () => run({step,until,response,advance,checkAccess,requestWaitsMs,operationId:opened.operationId});
    result = deps.card ? await (deps.withSearchCard ?? withSearchCard)(connection,deps.card,deps.cardId,()=>task('status'),
      bound => { cardStep = bound; return execute(); },deps.observeComments) : await execute();
    {
      const partial = result.completeness?.failure;
      let keep = !!deps.card;
      if (!keep && query.keyword && result.items?.length && connection.folder && status.targetId) {
        try {
          await searchEndpoint(connection);
          result.cardTarget = status.targetId;
          keep = true;
        } catch (error) { result.cardUnavailable = error.code; }
      }
      const receipt = await task(partial ? 'handoff' : keep ? 'heartbeat' : 'finish');
      if (keep && !partial && (!receipt.tabOpen || receipt.panelState !== 'running' ||
          receipt.targetId !== status.targetId))
        throw fail('TASK_STATE_CHANGED','Search task changed during the read',{executed:'unknown'});
      if (keep && !partial) result.searchTaskOpen = true;
      Object.assign(result,{taskId,tabId:receipt.tabId,taskState:receipt.panelState,
        transport:'agent-task-page',pageClosed:!receipt.tabOpen});
      if (partial) partial.recovery = recovery;
    }
    return result;
  } catch (error) {
    if (attached || deps.card || deps.resumeTask || error.executed === 'unknown') {
      error.recovery = recovery;
      if (attached && error.executed !== 'unknown') {
        try { recovery.state = (await task('handoff')).panelState; }
        catch { recovery.state = 'inspect'; }
      }
    }
    throw error;
  } finally {
    // A managed session detaches only the reader lease. The task owns its tab.
    if (attached) {
      try { await request('close'); } catch { /* Lease expires independently. */ }
    }
  }
}
