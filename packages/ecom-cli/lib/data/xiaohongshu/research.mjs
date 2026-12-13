import {requireNativeRead} from '../native-product.mjs';
import {randomInt,randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {callMailbox} from '../../browser/session.mjs';
import {fail} from '../../common.mjs';

const blockCodes = {
  'login-required':'XHS_LOGIN_REQUIRED',
  'verification-required':'XHS_VERIFICATION_REQUIRED',
  'access-restricted':'XHS_ACCESS_RESTRICTED',
};

export async function withResearch(connection, container, query, run, deps = {}) {
  requireNativeRead(connection);
  if (connection.endpoint.xhsResearchProtocol !== 1) {
    throw fail('BROWSER_UPGRADE_REQUIRED','Use Ecom with xhsResearchProtocol 1');
  }
  const call = deps.call ?? callMailbox;
  const wait = deps.wait ?? sleep;
  const sessionId = randomUUID();
  const identity = {sessionId, containerId:container.id};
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
    const opened = await request('open',query);
    async function step(action = 'poll', argument) {
      const result = await request('step',{action,...(argument === undefined ? {} : {argument})});
      if (!Array.isArray(result.events)) throw fail('PROTOCOL_MISMATCH','Browser returned invalid Xiaohongshu response events',{executed:true});
      inbox.push(...result.events);
      if (inbox.length > 30) throw fail('XHS_UNEXPECTED_RESPONSES','Too many unmatched Xiaohongshu responses',{executed:true});
      const blocker = Object.hasOwn(blockCodes,result.state) ? blockCodes[result.state] : null;
      if (blocker) throw fail(blocker,'Open the Xiaohongshu front site in the same Ecom container and check its current access state',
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
    async function response(matches, code, waitingAction) {
      const result = await until(async () => {
        const index = inbox.findIndex(matches);
        if (index >= 0) return inbox.splice(index,1)[0];
        await step(waitingAction);
        if (waitingAction) await wait(250);
      },code,'Site did not return the expected Xiaohongshu response');
      if (result.httpStatus === 429) throw fail('XHS_RATE_LIMITED','Xiaohongshu rate limited this read',{executed:true,httpStatus:429});
      if (result.httpStatus !== 200) throw fail('XHS_HTTP_ERROR','Xiaohongshu did not return HTTP 200',{executed:true,httpStatus:result.httpStatus});
      if (result.response?.success !== true) throw fail('XHS_REQUEST_REJECTED','Xiaohongshu rejected this read',{executed:true});
      return result;
    }
    const advance = (action, argument) => until(async () =>
      (await step(action,argument)).state === 'advanced', 'XHS_CONTROL_UNAVAILABLE',
    'Xiaohongshu did not expose the required visible control');
    const requestWaitsMs = [];
    const pace = async () => {
      const delay = randomInt(2000,3001);
      requestWaitsMs.push(delay);
      await wait(delay);
    };
    result = await run({step,until,response,advance,pace,requestWaitsMs,operationId:opened.operationId});
  } finally {
    if (result) result.pageClosed = false;
    try {
      await request('close');
      if (result) result.pageClosed = true;
    } catch { /* The browser expires a lost session. */ }
  }
  return result;
}
