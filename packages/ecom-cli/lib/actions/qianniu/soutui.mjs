import {coverFile,compareCover,coverPage} from './soutui-cover.mjs'
import { readFileSync, statSync, openSync, closeSync, readSync } from 'node:fs'
import { basename, isAbsolute } from 'node:path'
import { createHash } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { fail } from '../../common.mjs'
import { taskCommand } from '../../browser/task.mjs'
import { cdpCommand, withCdpTarget } from '../../browser/cdp.mjs'
import { owned } from './page.mjs'

const entry = 'https://myseller.taobao.com/home.htm/material-center/material-management'
const preview = 'https://huodong.taobao.com/wow/z/guang/publish-feeds/videoPreview'
function requireState(ok, message, code = 'SOUTUI_CHECK') {
  if (!ok) throw fail(code, message)
}
export function validate(action, o) {
  const check = (b, s) => requireState(b, s, 'INVALID_ARGUMENT')
  check(['locate', 'open', 'inspect', 'upload', 'cover', 'ai', 'fill', 'verify'].includes(action), 'Unsupported step')
  check(
    ['instance', 'container', 'task-id', 'shop-name'].every((k) => o[k]?.trim())
      && /^[1-9]\d{5,19}$/.test(o['item-id'] || ''),
    'Pin task, shop, container, instance and exact item ID',
  )
  if (['upload', 'cover', 'ai', 'fill'].includes(action)) check(o.yes === true, 'Explicit --yes required')
  if (['upload', 'cover', 'ai', 'fill', 'verify'].includes(action))
    check(isAbsolute(o.video || '') && /\.mp4$/i.test(o.video), 'Specify absolute MP4')
  if (action === 'inspect' && (o.video || o.cover))
    check(isAbsolute(o.video || '') && /\.mp4$/i.test(o.video) && !!o.cover, 'Inspect with both video and cover')
  if (['cover', 'verify'].includes(action) || o.cover)
    check(isAbsolute(o.cover || '') && /\.(png|jpe?g)$/i.test(o.cover), 'Specify an absolute 3:4 cover file')
  if (['fill', 'verify'].includes(action)) check(isAbsolute(o.plan || ''), 'Specify absolute copy JSON')
}
export function copyPlan(p) {
  for (const [k, max] of [
    ['title', 20],
    ['body', 1000],
  ])
    requireState(
      typeof p?.[k] === 'string'
        && p[k].trim() === p[k]
        && p[k].length >= (k === 'body' ? 10 : 1)
        && p[k].length <= max
        && !/[\x00-\x1f\x7f]/.test(p[k]),
      'Use single-line title (1–20) and body (10–1000)',
      'INVALID_ARGUMENT',
    )
  return { title: p.title, body: p.body }
}
function video(path) {
  const s = statSync(path)
  requireState(s.isFile() && s.size > 16 && s.size <= 1500000000, 'Invalid video file')
  const h = createHash('sha256'),
    buf = Buffer.alloc(1024 * 1024),
    fd = openSync(path, 'r')
  try {
    requireState(readSync(fd, buf, 0, 8, 0) === 8 && buf.toString('ascii', 4, 8) === 'ftyp', 'Expected MP4 file header')
    let n
    while ((n = readSync(fd, buf)) > 0) h.update(buf.subarray(0, n))
  } finally {
    closeSync(fd)
  }
  return { name: basename(path), size: s.size, digest: h.digest('hex') }
}
export function pageState({ entry, preview, shop, id, step }) {
  const text = document.body.innerText
  if (
    location.origin + location.pathname !== entry
    || new URLSearchParams(location.search).get('tab') !== 'recommend'
    || !Array.from(document.querySelectorAll('[class*="accountWrap--"] [class*="shopName--"]')).some(
      (x) => x.getClientRects().length && x.innerText.trim() === shop,
    )
    || !text.includes('搜推素材')
    || /滑块|请登录|安全验证|访问受限|请求过于频繁|操作过于频繁/.test(text)
  )
    return { error: 'Check shop identity, page and login' }
  const input = document.querySelector('input#itemIds')
  const rows = [...document.querySelectorAll('tr')].filter(
    (x) => x.innerText.includes('商品ID') && x.getClientRects().length,
  )
  const exact = rows.filter((x) => x.innerText.match(/商品ID\s+(\d+)/)?.[1] === id)
  const frames = [...document.querySelectorAll('iframe')].filter((x) => x.getClientRects().length)
  if (frames.length) {
    const f = frames[0],
      u = new URL(f.src),
      items = JSON.parse(u.searchParams.get('content_data') || '{}').items
    if (
      frames.length !== 1
      || u.origin + u.pathname !== preview
      || items?.length !== 1
      || String(items[0].itemId) !== id
      || exact.length !== 1
    )
      return { error: 'Unexpected frame or linked item' }
    const { x, y } = f.getBoundingClientRect()
    return { frame: true, x, y }
  }
  if (!input) return { error: 'Missing item search' }
  if (step === 'search') {
    input.focus()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, id)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return { focused: document.activeElement === input && input.value === id }
  }
  if (exact.length !== 1 || input.value !== id || rows.length !== 1) return { matched: false }
  const row = exact[0],
    slots = [...row.querySelectorAll('button[class*="PublishButton_publish"]')].filter(
      (x) => !x.disabled && x.getClientRects().length,
    )
  const out = {
    matched: true,
    title: row.innerText.split('\n')[0],
    slots: slots.length,
    materialIds: Array.from(row.innerText.matchAll(/(?:^|\s)ID\s+(\d+)/g), (m) => m[1]),
  }
  if (step === 'scroll' && slots.length)
    slots[0].scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
  if (step === 'hover' && slots.length) {
    const b = slots[0],
      r = b.getBoundingClientRect(),
      x = r.x + r.width / 2,
      y = r.y + r.height / 2
    if (b.contains(document.elementFromPoint(x, y))) out.point = { x, y }
  }
  if (step === 'open') {
    const choices = [...document.querySelectorAll('div[class*="PublishButtonWidthIcon_option"]')].filter(
      (x) => x.innerText.trim() === '发视频' && x.getClientRects().length,
    )
    if (!slots.length || choices.length !== 1) return { error: 'No unique video action' }
    choices[0].click()
  }
  return out
}
export async function formState({ preview, id, step, title, hash }) {
  const u = new URL(location.href),
    items = JSON.parse(u.searchParams.get('content_data') || '{}').items
  const text = document.body.innerText
  if (
    u.origin + u.pathname !== preview
    || items?.length !== 1
    || String(items[0].itemId) !== id
    || !text.includes('该内容暂不支持修改商品')
    || /滑块|请登录|安全验证|访问受限|请求过于频繁|操作过于频繁/.test(text)
  )
    return { error: 'Check bound video form and verification' }
  const all = (s) => [...document.querySelectorAll(s)],
    one = (s) => (all(s).length === 1 ? document.querySelector(s) : null)
  const input = one('input[maxlength="20"]'),
    editor = one('[data-cangjie-editable=true]'),
    v = one('video')
  if (!input || !editor) return { error: 'Missing title or description control' }
  const data = {
    title: input.value,
    body: [...editor.querySelectorAll('[data-cangjie-leaf]')]
      .map((x) => x.innerText)
      .join('')
      .replace(/\uFEFF/g, ''),
    cover: !!one('img.cover3to4-originImg')?.naturalWidth,
    uploaded: !!v && text.includes('替换视频'),
    empty: !all('video').length && text.includes('等待视频上传') && !text.includes('替换视频'),
    confirmEnabled: all('button').some((x) => x.innerText.trim() === '确认' && !x.disabled),
  }
  if (v) {
    Object.assign(data, { width: v.videoWidth, height: v.videoHeight, duration: v.duration })
    if (hash && v.currentSrc.startsWith('blob:' + u.origin + '/')) {
      const blob = await (await fetch(v.currentSrc)).blob()
      if (blob.size <= 1500000000)
        data.digest = Array.from(
          new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())),
          (x) => x.toString(16).padStart(2, '0'),
        ).join('')
    }
  }
  const block = one('[class*="rich-text-v2--recommend--"]')
  if (block && block.children.length === 2) {
    const [a, b] = [...block.children].map((x) => x.innerText.trim())
    if (a.startsWith('标题：') && b.startsWith('正文：')) data.draft = { title: a.slice(3), body: b.slice(3) }
  }
  const calls = performance
    .getEntriesByType('resource')
    .filter((x) => x.name.includes('/mtop.taobao.feeds.content.copywriter.submit/'))
  if (calls.length) {
    let req = JSON.parse(new URL(calls.at(-1).name).searchParams.get('data') || '{}').request
    if (typeof req === 'string') req = JSON.parse(req)
    data.aiBound = !!req?.fileId && req.itemIds?.length === 1 && String(req.itemIds[0]) === id
  }
  if (step === 'file') {
    const f = one('input[type=file][name=file]')
    return data.empty && f && !f.files.length ? f : null
  }
  if (step === 'ai') {
    const btn = one('span[data-type=generate]')
    if (!data.uploaded || calls.length || data.draft || btn?.innerText !== 'AI生成文案')
      return { error: 'Inspect existing AI request first' }
    btn.click()
  }
  if (step === 'title') {
    if (input.value || data.body || !data.uploaded) return { error: 'Form changed' }
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, title)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }
  if (step === 'position') editor.scrollIntoView({ block: 'center', behavior: 'instant' })
  if (step === 'point') {
    const r = editor.getBoundingClientRect(),
      x = r.left + 12,
      y = r.top + 9
    if (data.body || input.value !== title || !editor.contains(document.elementFromPoint(x, y)))
      return { error: 'Editor blocked or not empty' }
    data.point = { x, y }
  }
  if (step === 'focus')
    data.focused =
      document.activeElement === one('textarea[data-cangjie-dockey]')
      && document.activeElement?.dataset.cangjieDockey === editor.dataset.cangjieKey
  return data
}
export function compare(s, p) {
  return s.uploaded && s.cover && s.confirmEnabled && s.title === p.title && s.body === p.body
}
export async function soutui(action, o) {
  validate(action, o)
  const target = o.cover && coverFile(o.cover),
    file = o.video && video(o.video),
    plan = o.plan && copyPlan(JSON.parse(readFileSync(o.plan, 'utf8')))
  const task = { instance: o.instance, 'task-id': o['task-id'] },
    status = () => taskCommand('task status', task),
    d = await status()
  owned(d, o)
  const endpoint = await cdpCommand('endpoint', { instance: o.instance })
  const args = { entry, preview, id: o['item-id'], shop: o['shop-name'], title: plan?.title }
  const events = []
  let changed = false
  try {
    return await withCdpTarget(
      endpoint.httpUrl.replace('http:', 'ws:') + '/devtools/page/' + d.targetId,
      (m) => {
        if (m.method === 'Runtime.executionContextCreated') events.push(m.params.context)
      },
      async (q) => {
        let pulse = 0
        const guard = async () => {
          if (Date.now() - pulse > 55000) {
            await taskCommand('task heartbeat', task)
            pulse = Date.now()
          }
          const now = await status()
          owned(now, o)
          requireState(now.targetId === d.targetId && now.tabId === d.tabId, 'Selected tab changed')
        }
        const run = async (fn, step, contextId, hash = false) => {
          const r = await q('Runtime.evaluate', {
            expression: '(' + fn.toString() + ')(' + JSON.stringify({ ...args, step, hash }) + ')',
            contextId,
            returnByValue: !['file','cover-file'].includes(step),
            awaitPromise: true,
            userGesture: true,
          })
          requireState(!r.exceptionDetails && !r.result.value?.error, r.result.value?.error || 'Page changed')
          return ['file','cover-file'].includes(step) ? r.result.objectId : r.result.value
        }
        const page = (step) => run(pageState, step)
        const result = (s) => ({
          ok: true,
          taskId: d.taskId,
          operationId: d.operationId,
          tabId: d.tabId,
          itemId: args.id,
          shop: args.shop,
          action,
          submitted: false,
          ...s,
        })
        const wait = async (fn, test, attempts = 18) => {
          for (let n = 0; n < attempts; n++) {
            await sleep(500)
            await guard()
            const s = await fn()
            if (test(s)) return s
          }
          throw fail('SOUTUI_PENDING', 'Inspect the same task before continuing')
        }
        await guard()
        let top = await page()
        if (action === 'locate') {
          if (!top.matched && !top.frame) {
            requireState((await page('search')).focused, 'Item filter focus lost')
            await guard()
            for (const type of ['keyDown', 'keyUp'])
              await q('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
            top = await wait(page, (s) => s.matched)
          }
          return result(top)
        }
        if (action === 'open' && !top.frame) {
          requireState(top.matched && top.slots > 0, 'Locate exact item and check slots')
          await page('scroll')
          await sleep(350)
          const point = (await page('hover')).point
          requireState(point, 'No visible empty slot')
          await q('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
          await sleep(850)
          await guard()
          await page('open')
          top = await wait(page, (s) => s.frame)
          await sleep(3200)
        }
        if (!top.frame && action === 'inspect') return result(top)
        requireState(top.frame, 'Open the item form first')
        await q('Runtime.enable')
        const frames =
          (await q('Page.getFrameTree')).frameTree.childFrames?.filter(
            (x) => x.frame.url.split('?')[0] === preview,
          ) || []
        const contexts = events.filter(
          (x) =>
            x.auxData?.isDefault
            && x.origin === new URL(preview).origin
            && x.auxData.frameId === frames[0]?.frame.id,
        )
        requireState(frames.length === 1 && contexts.length === 1, 'Cannot verify preview frame')
        const form = async (step = '', hash = false) => {
          await guard()
          requireState((await page()).frame, 'Form closed')
          return run(formState, step, contexts[0].id, hash)
        }
        let s = await form('', !!file)
        if (action === 'upload' && s.empty) {
          const objectId = await form('file')
          requireState(objectId, 'Upload control unavailable')
          changed = true
          await q('DOM.setFileInputFiles', { objectId, files: [o.video] })
          s = await wait(
            () => form(),
            (v) => v.uploaded && v.cover && v.duration > 0,
            120,
          )
          s = await form('', true)
        }
        if (file)
          requireState(
            s.uploaded
              && s.digest === file.digest
              && s.cover
              && s.duration >= 5
              && s.duration < 1800
              && Math.min(s.width, s.height) >= 720,
            'Video digest, metadata or cover not verified',
          )
        let coverMatch
        if (target) {
          const control = async (step) => {
            const state = await form()
            requireState(state.uploaded, 'Original video form changed')
            return run(coverPage, step, contexts[0].id)
          }
          const read = async () => {
            const { preview, dialog } = await control('sample')
            return { ...compareCover(target, preview), dialog }
          }
          const initial = await read()
          if (action === 'inspect') return result({ form: s, coverMatch: initial, stage: initial.matched && !initial.dialog ? 'cover-verified' : 'cover-pending' })
          if (action === 'cover' && !initial.matched) {
            requireState(!initial.dialog, 'Inspect the existing cover editor before changing anything')
            changed = true
            await control('edit')
            await wait(() => control('ready'), x => x.ready, 10)
            requireState((await form('', true)).digest === file.digest && coverFile(o.cover).digest === target.digest,
              'Video or target image changed')
            const objectId = await control('cover-file')
            requireState(objectId, 'Check the custom cover upload control')
            await guard()
            await q('DOM.setFileInputFiles', { objectId, files: [o.cover] })
            let applied = false
            await wait(async () => {
              const current = await read()
              if (current.dialog && !applied) {
                const draft = await control('dialog-preview')
                if (compareCover(target, draft.preview).matched) {
                  await control('apply')
                  applied = true
                }
              }
              return current
            }, x => x.matched && !x.dialog, 24)
          }
          coverMatch = await read()
          requireState(coverMatch.matched && !coverMatch.dialog,
            'Selected 3:4 preview missing, unreadable or different. Inspect the same task.', 'SOUTUI_COVER_MISMATCH')
          s = await form('', true)
          requireState(s.digest === file.digest && s.cover && coverFile(o.cover).digest === target.digest,
            'Video or target image changed')
        }
        if (action === 'ai' && !s.draft) {
          requireState(!s.title && !s.body, 'Copy already present')
          changed = true
          await form('ai')
          s = await wait(
            () => form(),
            (v) => v.draft?.title && v.draft.body,
            60,
          )
        }
        if (action === 'ai')
          requireState(s.aiBound && s.draft?.title && s.draft.body, 'AI response not bound to item')
        if (action === 'fill' && !compare(s, plan)) {
          requireState(
            s.aiBound && s.draft?.title && s.draft.body && !s.body && (!s.title || s.title === plan.title),
            'Require a platform draft and untouched fields',
          )
          changed = true
          if (!s.title) await form('title')
          await form('position')
          await sleep(350)
          const { point } = await form('point'),
            offset = await page()
          for (const type of ['mousePressed', 'mouseReleased'])
            await q('Input.dispatchMouseEvent', {
              type,
              x: point.x + offset.x,
              y: point.y + offset.y,
              button: 'left',
              clickCount: 1,
            })
          await sleep(220)
          requireState((await form('focus')).focused, 'Check editor focus before continuing')
          await q('Input.insertText', { text: plan.body })
          await sleep(800)
          s = await form('', true)
        }
        if (plan)
          requireState(
            s.digest === file.digest && compare(s, plan),
            'Readback failed. Inspect fields before continuing',
          )
        if (action === 'verify' && o.defer) {
          await guard()
          const handoff = await taskCommand('task handoff', { ...task, defer: true })
          requireState(
            handoff.tabOpen && ['waiting', 'human'].includes(handoff.panelState),
            'Check handoff in task panel',
          )
          return result({ form: s, coverMatch, stage: 'awaiting-confirmation', panelState: handoff.panelState })
        }
        return result({ form: s, coverMatch, stage: action === 'cover' ? 'cover-verified' : plan ? 'awaiting-confirmation' : s.uploaded ? 'uploaded' : 'form' })
      },
    )
  } catch (e) {
    if (changed) e.executed = 'unknown'
    e.recovery = { taskId: d.taskId, action: 'Inspect original task. Never repeat uncertain writes.' }
    throw e
  }
}
