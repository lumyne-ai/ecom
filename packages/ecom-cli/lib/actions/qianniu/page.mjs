import { chooserGuard } from './chooser.mjs'
import { fail } from '../../common.mjs'
import { cdpCommand } from '../../browser/cdp.mjs'
import { taskCommand } from '../../browser/task.mjs'
export const pause = (code, message) => {
  throw fail(code, message, {
    executed: 'unknown',
    recovery: { action: 'Inspect the original task and verify before continuing. Do not replay writes.' },
  })
}
export function owned(d, o) {
  if (
    !d.tabOpen
    || d.containerId !== o.container
    || d.instance?.id !== o.instance
    || d.taskId !== o['task-id']
    || !d.tabs?.some((t) => t.selected && t.tabId === d.tabId && t.targetId === d.targetId)
    || !/^([a-f0-9]{32})$/i.test(d.targetId)
  )
    pause('CDP_TASK_MISMATCH', 'Check the selected instance, task and shop container')
  if (d.state !== 'agent' || d.panelState !== 'running' || d.busy)
    pause('CDP_TASK_PAUSED', 'Return control in Ecom first')
}
export async function connect(o, editItem = null) {
  const task = { 'task-id': o['task-id'], instance: o.instance }
  const status = () => taskCommand('task status', task)
  const bound = await status()
  owned(bound, o)
  const endpoint = await cdpCommand('endpoint', { instance: o.instance })
  const socket = new WebSocket(endpoint.httpUrl.replace('http:', 'ws:') + '/devtools/page/' + bound.targetId)
  let editPicker
  let serial = 0,
    chooser,
    heartbeat = Date.now()
  const pending = new Map()
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data)
    if (m.method === 'Page.fileChooserOpened') {
      chooser = m.params
      editPicker?.opened(m.params)
    }
    pending.get(m.id)?.(m)
  }
  const close = () => socket.close()
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(fail('CDP_TIMEOUT', 'Connection timed out')), 5000)
      socket.onopen = () => {
        clearTimeout(timeout)
        resolve()
      }
      socket.onerror = () => {
        clearTimeout(timeout)
        reject(fail('CDP_UNREACHABLE', 'Check selected task page'))
      }
    })
    const call = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++serial
        const timer = setTimeout(() => {
          pending.delete(id)
          reject(fail('CDP_TIMEOUT', 'Inspect page before any retry', { executed: 'unknown' }))
        }, 18000)
        pending.set(id, (m) => {
          clearTimeout(timer)
          pending.delete(id)
          if (m.error)
            reject(fail('CDP_COMMAND_FAILED', method + ' failed. Recheck page.', { executed: 'unknown' }))
          else resolve(m.result)
        })
        socket.send(JSON.stringify({ id, method, params }))
      })
    const run = async (fn, arg, contextId) => {
      const r = await call('Runtime.evaluate', {
        expression: '(' + fn.toString() + ')(' + JSON.stringify(arg) + ')',
        awaitPromise: true,
        returnByValue: true,
        contextId,
        userGesture: true,
      })
      if (r.exceptionDetails) pause('LISTING_PAGE_CHANGED', 'Page action could not be confirmed')
      return r.result.value
    }
    async function guard() {
      const d = await status()
      owned(d, o)
      if (d.targetId !== bound.targetId || d.tabId !== bound.tabId)
        pause('CDP_TASK_MISMATCH', 'Selected tab changed')
      if (Date.now() - heartbeat > 45000) {
        await taskCommand('task heartbeat', task)
        heartbeat = Date.now()
      }
      const ok = await run(
        ({ shop, editItem }) => {
          const q = new URLSearchParams(location.search)
          if (
            location.origin !== 'https://item.upload.taobao.com'
            || !['/sell/v2/publish.htm', '/sell/ai/category.htm'].includes(location.pathname)
            || (editItem === null
              ? q.has('itemId')
              : location.pathname !== '/sell/v2/publish.htm'
                || q.getAll('itemId').join() !== editItem
                || q.has('dbDraftId')
                || q.has('draftId'))
          )
            return false
          if (
            !document.body.innerText
              .split('\n')
              .slice(0, 16)
              .map((x) => x.trim())
              .includes(shop)
          )
            return false
          return (
            !/滑块|请登录|安全验证|访问受限|请求过于频繁|操作过于频繁/.test(document.body.innerText)
            && ![...document.querySelectorAll('iframe')].some(
              (x) => x.getClientRects().length && /captcha|punish|login\.taobao/.test(x.src),
            )
          )
        },
        { shop: o['shop-name'], editItem },
      )
      if (!ok) pause('LISTING_CONTEXT', 'Check item page, store, login and verification')
    }
    const pickers = {
      yinHeWhiteBgImage: ['https://market.m.taobao.com/app/crs-qn/sucai-selector-ng/index', 'input[type=file]'],
      skuPicture: ['https://market.m.taobao.com/app/crs-qn/sucai-selector-ng/index', 'input[type=file]'],
      auctionVideos: ['https://sucai.wangpu.taobao.com/videoSelector.htm', 'input[type=file]'],
      uspImageV3: [
        'https://agi.taobao.com/starworks/sellingPointImage',
        'input[type=file][accept="video/*"]',
      ],
    }
    async function checkUpload() {
      await guard()
      const current = await status()
      owned(current, o)
      if (
        current.targetId !== bound.targetId
        || current.tabId !== bound.tabId
        || current.inputRevision !== bound.inputRevision
        || current.yieldMs
        || current.dialogs?.length
      )
        pause('LISTING_UPLOAD', 'Inspect task ownership and dialogs before continuing')
    }
    editPicker = chooserGuard(call, checkUpload)
    async function attachFile(field, file, prepare) {
      if (!editItem || !Object.hasOwn(pickers, field)) pause('LISTING_UPLOAD', 'Invalid picker')
      return editPicker.protect(async (assign) => {
        await prepare()
        const { contextId, frameId } = await pickerContext(field)
        const expression =
          '(()=>{const a=document.querySelectorAll('
          + JSON.stringify(pickers[field][1])
          + ');return a.length===1&&!a[0].disabled&&a[0].isConnected&&!a[0].files.length?a[0]:null})()'
        const { result } = await call('Runtime.evaluate', { contextId, expression })
        if (!result.objectId) pause('LISTING_UPLOAD', 'Expected empty upload input')
        await assign(frameId, result.objectId, file)
      })
    }
    async function frame(field = true) {
      return (await pickerContext(field)).contextId
    }
    async function pickerContext(field) {
      const url = pickers[field === true ? 'skuPicture' : field]?.[0]
      if (!url) pause('LISTING_SELECTOR', 'Unknown media frame')
      const frames = (await call('Page.getFrameTree')).frameTree.childFrames?.filter(
        (x) => x.frame.url.split('?')[0] === url,
      )
      if (frames?.length !== 1) pause('LISTING_SELECTOR', 'Expected one media picker')
      const frameId = frames[0].frame.id
      const { executionContextId: contextId } = await call('Page.createIsolatedWorld', {
        frameId,
        worldName: 'ecom-listing',
      })
      return { frameId, contextId }
    }
    async function evaluate(fn, arg, media = false) {
      await guard()
      return run(fn, arg, media ? await frame(media) : undefined)
    }
    async function upload(files, excel = false) {
      await guard()
      if (excel) {
        const result = await call('Runtime.evaluate', {
          expression: `(()=>{const fields=[...document.querySelectorAll('[role=dialog] input[type=file]')].filter(e=>e.accept.includes('xlsx')&&e.closest('[role=dialog]').innerText.includes('AI识别导入'));return fields.length===1?fields[0]:null})()`,
        })
        if (!result.result.objectId) pause('SKU_IMPORT', 'Check AI import dialog')
        await guard()
        return call('DOM.setFileInputFiles', { objectId: result.result.objectId, files })
      }
      await call('Page.enable')
      chooser = null
      await call('Page.setInterceptFileChooserDialog', { enabled: true })
      try {
        const ctx = await frame()
        await run(
          () => [...document.querySelectorAll('button')].find((b) => b.innerText === '本地上传')?.click(),
          null,
          ctx,
        )
        for (let n = 0; n < 20 && !chooser; n++) await new Promise((r) => setTimeout(r, 100))
        if (
          !chooser?.backendNodeId
          || chooser.mode !== 'selectMultiple'
          || !(await call('Page.getFrameTree')).frameTree.childFrames?.some(
            (x) =>
              x.frame.id === chooser.frameId
              && x.frame.url.split('?')[0]
                === 'https://market.m.taobao.com/app/crs-qn/sucai-selector-ng/index',
          )
        )
          pause('LISTING_UPLOAD', 'Check file chooser origin and capacity')
        await guard()
        await call('DOM.setFileInputFiles', { backendNodeId: chooser.backendNodeId, files })
      } finally {
        await call('Page.setInterceptFileChooserDialog', { enabled: false })
      }
    }
    return {
      evaluate,
      attachFile,
      checkUpload,
      upload,
      close,
      taskId: bound.taskId,
      tabId: bound.tabId,
      operationId: bound.operationId,
    }
  } catch (e) {
    close()
    throw e
  }
}
