import {setTimeout as sleep} from 'node:timers/promises';
import {fail} from '../common.mjs';

// Wait only before dispatch. Never repeat a command after an uncertain result.
export async function awaitIdle(read, {delay = sleep, now = Date.now, limit = 60000} = {}) {
  const deadline = now() + limit;
  let initial;
  for (;;) {
    const state = await read();
    if (state.agentControlled === false || (state.panelState && state.panelState !== 'running') ||
        (state.state && state.state !== 'agent') || state.busy)
      throw fail('CDP_TASK_PAUSED', 'Wait for the user to return control', {executed:false});
    if (initial && ['taskId','containerId','tabId','targetId','windowId','inputRevision']
        .some(key => initial[key] !== state[key]))
      throw fail('TASK_INPUT_CHANGED', 'Observe the account, page and fields again before acting', {executed:false});
    if (!state.yieldMs) return state;
    if (!Number.isInteger(state.yieldMs) || state.yieldMs < 0 || now() >= deadline)
      throw fail('TASK_YIELDING', 'User activity continues. Keep the task and inspect it later', {executed:false});
    initial ??= state;
    await delay(Math.min(250, state.yieldMs));
  }
}

export function checkFocusMethod(method, params) {
  if (['Page.bringToFront','Target.activateTarget','Browser.setWindowBounds',
       'Browser.close','Target.sendMessageToTarget'].includes(method) ||
      (method === 'Target.createTarget' && (!params.background || params.newWindow)) ||
      (method === 'Emulation.setFocusEmulationEnabled' && params.enabled))
    throw fail('FOCUS_PROTECTED', 'Use explicit task show for a user-requested foreground view', {executed:false});
}

// A batch planned before a user edit cannot silently reuse its field values.
export function guardInput(read) {
  let revision;
  return async () => {
    const state = await awaitIdle(read);
    if (revision !== undefined && revision !== state.inputRevision)
      throw fail('TASK_INPUT_CHANGED', 'Recheck page and field values before continuing', {executed:false});
    revision = state.inputRevision;
    return state;
  };
}
