import { taskCommand } from '../../browser/task.mjs'
import { cdpCommand, withCdpTarget } from '../../browser/cdp.mjs'
import { fail } from '../../common.mjs'
import { setTimeout as sleep } from 'node:timers/promises'
export const home = 'https://creator.douyin.com/'
export async function waitFor(fn, timeout = 18000) {
  const until = Date.now() + timeout
  do {
    let v = await fn()
    if (v) return v
    await sleep(450)
  } while (Date.now() < until)
  throw fail('DOUYIN_NOT_READY', 'Expected editor or data did not become ready; inspect original task')
}
export async function session(o, binding, run, onEvent = () => {}) {
  const { instance, container } = o
  const start = binding ?? (await taskCommand('task open', { instance, container, url: home }))
  const task = { instance, 'task-id': start.taskId }
  let clock = Date.now()
  async function guard() {
    const r = await taskCommand('task status', task)
    if (
      r.instance?.id !== instance
      || r.taskId !== start.taskId
      || r.containerId !== container
      || !r.tabOpen
      || r.tabId !== start.tabId
      || r.targetId !== start.targetId
      || !r.tabs.some((t) => t.selected && t.tabId === r.tabId && t.targetId === r.targetId)
    )
      throw fail('CDP_TASK_MISMATCH', 'Task no longer owns this page')
    if (r.state !== 'agent' || r.panelState !== 'running')
      throw fail('CDP_TASK_PAUSED', 'Wait for control to return')
    if (Date.now() - clock > 30000) {
      await taskCommand('task heartbeat', task)
      clock = Date.now()
    }
    return !r.busy
  }
  try {
    await waitFor(guard)
    const ep = await cdpCommand('endpoint', { instance })
    const tabs = await cdpCommand('tabs', { instance })
    if (
      !tabs.targets.some(
        (t) => t.id === start.targetId && t.type === 'page' && new URL(t.url).origin === home.slice(0, -1),
      )
    )
      throw fail('DOUYIN_WRONG_PAGE', 'Check creator origin')
    return await withCdpTarget(
      ep.httpUrl.replace('http:', 'ws:') + '/devtools/page/' + start.targetId,
      onEvent,
      async (call) => {
        async function evaluate(fn, arg, object = false) {
          await waitFor(guard)
          const expression =
            '(()=>{if(location.origin!=="https://creator.douyin.com")throw Error("origin");if(/请完成安全验证|扫码登录|请先登录|短信验证码|拖动滑块|访问过于频繁/.test(document.body?.innerText?.slice(0,240)))throw Error("login");return ('
            + fn.toString()
            + ')('
            + JSON.stringify(arg)
            + ')})()'
          const r = await call('Runtime.evaluate', {
            expression,
            returnByValue: !object,
            awaitPromise: true,
          })
          if (r.exceptionDetails)
            throw fail('DOUYIN_PAGE_BLOCKED', 'Check page, login, security challenge and control in Ecom')
          return object ? r.result.objectId : r.result.value
        }
        const ctx = {
          evaluate,
          call,
          guard,
          task,
          binding: {
            taskId: start.taskId,
            tabId: start.tabId,
            targetId: start.targetId,
            instance,
            container,
            account: o['account-id'],
          },
        }
        if (!binding) {
          const a = await waitFor(() =>
            evaluate(() => {
              let t = document.body?.innerText ?? ''
              return t.match(/抖音号[：:]\s*([^\s]+)/)?.[1] || false
            }),
          )
          if (a !== o['account-id'])
            throw fail('DOUYIN_ACCOUNT_MISMATCH', 'Check the selected creator account')
        }
        return run(ctx)
      },
    )
  } catch (e) {
    e.recovery = {
      taskId: start.taskId,
      action: 'Inspect original Ecom task; hand off verification. Reconcile writes before retry.',
    }
    throw e
  }
}
