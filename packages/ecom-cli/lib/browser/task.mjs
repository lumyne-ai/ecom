import {randomUUID} from 'node:crypto';
import {fail} from '../common.mjs';
import {awaitIdle} from './input-yield.mjs';
import {
  callMailbox, discover, instanceOf, readMailbox, resolveContainer,
} from './session.mjs';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

export function taskPayload(command, options) {
  const action = command.slice(5);
  if (action === 'list') return {method:'task.list', includeFailed:true};
  if (action === 'input-delays') {
    let values;
    try { values = JSON.parse(options['params-json']); } catch {}
    const {leaveMs, motionMs, interactionMs} = values ?? {};
    if (![leaveMs, motionMs, interactionMs].every(Number.isInteger) ||
        Object.keys(values).length !== 3 || leaveMs < 100 || leaveMs > motionMs ||
        motionMs > interactionMs || interactionMs > 30000)
      throw fail('INVALID_ARGUMENT', 'Require 100 <= leaveMs <= motionMs <= interactionMs <= 30000 in integer milliseconds');
    return {method:'task.input-delays', leaveMs, motionMs, interactionMs};
  }
  const taskId = options['task-id'] ?? (action === 'open' ? randomUUID() : '');
  if (!uuid.test(taskId)) throw fail('INVALID_ARGUMENT', 'Specify a task UUID');
  const payload = {method:`task.${action}`, taskId};
  if (action === 'dialog-respond') {
    const dialogId = options['dialog-id'];
    const decision = options.decision;
    if (!uuid.test(dialogId ?? '') || !['accept', 'dismiss'].includes(decision)) {
      throw fail('INVALID_ARGUMENT', 'Specify the pending dialog ID and accept or dismiss');
    }
    Object.assign(payload, {dialogId, decision});
    if (options['params-json'] !== undefined) {
      let input;
      try { input = JSON.parse(options['params-json']); } catch {}
      if (decision !== 'accept' || !input || typeof input.value !== 'string' ||
          Object.keys(input).length !== 1 || Buffer.byteLength(input.value) > 1024) {
        throw fail('INVALID_ARGUMENT', 'An accepted prompt takes a single text value up to 1024 bytes');
      }
      payload.promptText = input.value;
    }
  }
  if (options.frame !== undefined) {
    const value = options.frame;
    if (!['snapshot', 'click', 'fill'].includes(action) ||
        !/^[1-9]\d{0,9}$/.test(value) || Number(value) > 2147483647) {
      throw fail('INVALID_ARGUMENT', 'Specify a frame ID from task frames for snapshot, click or fill');
    }
    payload.frameId = Number(value);
  }
  if (action === 'select' || options.tab !== undefined) {
    const value = options.tab ?? '';
    if (!/^\d+$/.test(value) || Number(value) > 2147483647)
      throw fail('INVALID_ARGUMENT', 'Specify a native task tab ID from task status');
    payload.tabId = Number(value);
  }
  if (action === 'handoff' && options.defer) payload.deferActivation = true;
  if (action === 'fail') {
    let input;
    try { input = JSON.parse(options['params-json']); } catch {}
    if (!input || typeof input.reason !== 'string' || !input.reason.trim() ||
        Object.keys(input).length !== 1 || Buffer.byteLength(input.reason) > 240 ||
        /[\x00-\x1f\x7f]/.test(input.reason)) {
      throw fail('INVALID_ARGUMENT', 'Specify a single-line, user-visible failure reason up to 240 bytes');
    }
    payload.reason = input.reason;
  }
  if (action === 'open') {
    if (options['window-id'] !== undefined) {
      const id = options['window-id'];
      if (!/^[1-9]\d{0,9}$/.test(id) || Number(id) > 2147483647)
        throw fail('INVALID_ARGUMENT', 'Select an ordinary window ID from memory tabs');
      payload.windowId = Number(id);
    }
    let url;
    try { url = new URL(options.url); } catch {}
    if (!options.container?.trim() || !url || url.username || url.password ||
        url.href.length > 8192 ||
        !(url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1'))) {
      throw fail('INVALID_ARGUMENT', 'Specify a container and a credential-free HTTPS or loopback fixture URL');
    }
    return {...payload, url:url.href};
  }
  if (['click', 'fill', 'query'].includes(action)) {
    const snapshotId = options['snapshot-id'];
    const ref = options.ref ?? '';
    if (!uuid.test(snapshotId ?? '') || !/^[1-9][0-9]{0,2}$/.test(ref) || Number(ref) > 150)
      throw fail('INVALID_ARGUMENT', 'Specify the latest snapshot UUID and the element ref (1 to 150)');
    Object.assign(payload, {snapshotId, ref:Number(ref)});
  }
  if (action === 'fill') {
    let input;
    try { input = JSON.parse(options['params-json']); } catch {}
    if (!input || typeof input.value !== 'string' || Object.keys(input).length !== 1 ||
        Buffer.byteLength(input.value) > 4096) {
      throw fail('INVALID_ARGUMENT', 'Provide a JSON object with a single text value up to 4096 UTF-8 bytes');
    }
    payload.value = input.value;
  }
  if (action === 'query') {
    let query;
    try { query = JSON.parse(options['params-json']); } catch {}
    const required = ['step', 'results', 'empty', 'login'];
    if (!query || typeof query !== 'object' || Array.isArray(query) ||
        Object.keys(query).some(key => ![...required, 'timeoutMs', 'loading'].includes(key)) ||
        required.some(key => typeof query[key] !== 'string' || !query[key].trim()) ||
        Buffer.byteLength(query.step) > 240 || /[\r\n]/.test(query.step)) {
      throw fail('INVALID_ARGUMENT', 'Specify a step label and selectors for results, empty and login');
    }
    query.timeoutMs ??= 10000;
    const selectors = ['results', 'empty', 'login', ...('loading' in query ? ['loading'] : [])];
    if (!Number.isInteger(query.timeoutMs) || query.timeoutMs < 500 || query.timeoutMs > 60000 ||
        selectors.some(key => typeof query[key] !== 'string' || !query[key].trim() ||
          Buffer.byteLength(query[key]) > 256)) {
      throw fail('INVALID_ARGUMENT', 'Use visible page selectors up to 256 bytes and a time limit of 500–60000 ms');
    }
    payload.query = query;
  }
  if (action === 'wait') {
    let wait;
    try { wait = JSON.parse(options['params-json']); } catch {}
    const boundedText = (value, max) => typeof value === 'string' &&
      value.trim().length > 0 && Buffer.byteLength(value) <= max;
    if (!wait || typeof wait !== 'object' || Array.isArray(wait) ||
        Object.keys(wait).some(key => !['step', 'selector', 'state', 'login', 'timeoutMs'].includes(key)) ||
        !boundedText(wait.step, 240) || /[\r\n]/.test(wait.step) ||
        !boundedText(wait.selector, 256) ||
        !['visible', 'attached', 'detached'].includes(wait.state) ||
        ('login' in wait && !boundedText(wait.login, 256))) {
      throw fail('INVALID_ARGUMENT', 'Specify a step, a CSS selector and an attached, detached or visible state');
    }
    wait.timeoutMs ??= 10000;
    if (!Number.isInteger(wait.timeoutMs) || wait.timeoutMs < 500 || wait.timeoutMs > 60000) {
      throw fail('INVALID_ARGUMENT', 'Use a time limit of 500–60000 ms');
    }
    payload.wait = wait;
  }
  return payload;
}

export async function taskCommand(command, options) {
  const payload = taskPayload(command, options);
  const connection = discover(options, {allowFixedDevCdp:true});
  if (connection.endpoint.shopTaskProtocol !== 1)
    throw fail('BROWSER_UPGRADE_REQUIRED', 'Use an Ecom build that supports native shop tasks');
  if (command === 'task input-delays') {
    if (connection.endpoint.inputYieldProtocol !== 1)
      throw fail('BROWSER_UPGRADE_REQUIRED', 'Use a browser with user activity protection');
    const response = await callMailbox(connection, payload);
    if (['leaveMs','motionMs','interactionMs'].some(key => response.inputDelays?.[key] !== payload[key]))
      throw fail('PROTOCOL_MISMATCH', 'Check current delays with task list', {executed:'unknown'});
    return {...response, instance:instanceOf(connection)};
  }
  if (command === 'task heartbeat' && connection.endpoint.shopTaskLifetimeProtocol !== 1)
    throw fail('BROWSER_UPGRADE_REQUIRED', 'Use an Ecom build with task lifetime support');
  if (payload.query && connection.endpoint.shopTaskQueryProtocol !== 1)
    throw fail('BROWSER_UPGRADE_REQUIRED', 'Use an Ecom build with native query waiting');
  if (payload.wait && connection.endpoint.shopTaskWaitProtocol !== 1)
    throw fail('BROWSER_UPGRADE_REQUIRED', 'Use an Ecom build with native element waiting');
  if (payload.tabId !== undefined && connection.endpoint.shopTaskTabsProtocol !== 1)
    throw fail('BROWSER_UPGRADE_REQUIRED', 'Use an Ecom build that supports multiple tabs in a task');
  if ((payload.frameId !== undefined || command === 'task frames') &&
      connection.endpoint.shopTaskFramesProtocol !== 1)
    throw fail('BROWSER_UPGRADE_REQUIRED', 'Use an Ecom build that supports native task frames');
  if (payload.dialogId && connection.endpoint.shopTaskDialogsProtocol !== 1)
    throw fail('BROWSER_UPGRADE_REQUIRED', 'Use an Ecom build that supports native task dialogs');
  if (command === 'task fail' && connection.endpoint.shopTaskFailureProtocol !== 1)
    throw fail('BROWSER_UPGRADE_REQUIRED', 'Use an Ecom build that can record failed tasks');
  if (['list', 'show', 'finish'].includes(command.slice(5)) || payload.deferActivation) {
    if (connection.endpoint.shopTaskPanelProtocol !== 1)
      throw fail('BROWSER_UPGRADE_REQUIRED', 'Use an Ecom build that supports the shop task panel');
  }
  if (command === 'task open') {
    if (payload.windowId && connection.endpoint.inputYieldProtocol !== 1)
      throw fail('BROWSER_UPGRADE_REQUIRED', 'Use a browser supporting ordinary background task tabs');
    const {containers} = await readMailbox(connection);
    payload.containerId = resolveContainer(containers, options.container).id;
  }
  const timed = payload.wait ?? payload.query;
  const dispatch = () => callMailbox(connection, payload, timed ? timed.timeoutMs + 5000 : undefined);
  let result;
  try {
    result = await dispatch();
  } catch (error) {
    if (error.code !== 'TASK_YIELDING' || error.executed !== false ||
        connection.endpoint.inputYieldProtocol !== 1) throw error;
    const read = () => callMailbox(connection, {method:'task.status', taskId:payload.taskId});
    await awaitIdle(read);
    // The native dispatcher checks ownership, inactivity and snapshot again.
    result = await dispatch();
  }
  if (command === 'task list') {
    if (!Array.isArray(result.tasks) || result.tasks.some(task =>
      !uuid.test(task?.taskId ?? '') || typeof task.containerId !== 'string' ||
      !['running', 'waiting', 'human', 'failed', 'completed'].includes(task.panelState))) {
      throw fail('PROTOCOL_MISMATCH', 'Ecom returned an invalid task list',
        {operationId:result.operationId, executed:false});
    }
    return {...result, instance:instanceOf(connection)};
  }
  if (result.taskId !== payload.taskId || typeof result.containerId !== 'string' ||
      (payload.containerId && result.containerId !== payload.containerId)) {
    throw fail('PROTOCOL_MISMATCH', 'Response did not match the selected task',
      {operationId:result.operationId, executed:'unknown'});
  }
  if ((payload.frameId !== undefined && result.frameId !== payload.frameId) ||
      (command === 'task frames' && (!Array.isArray(result.frames) ||
        result.frames.some(frame => !Number.isInteger(frame?.frameId) || frame.frameId <= 0)))) {
    throw fail('PROTOCOL_MISMATCH', 'Ecom returned an invalid task frame receipt',
      {operationId:result.operationId, executed:command === 'task frames' ? false : 'unknown'});
  }
  if (payload.dialogId && (!Array.isArray(result.dialogs) || !result.dialogs.some(dialog =>
    dialog?.dialogId === payload.dialogId &&
    dialog.status === (payload.decision === 'accept' ? 'accepted' : 'dismissed')))) {
    throw fail('PROTOCOL_MISMATCH', 'Ecom returned an invalid task dialog receipt',
      {operationId:result.operationId, executed:'unknown'});
  }
  return {...result, instance:instanceOf(connection)};
}
