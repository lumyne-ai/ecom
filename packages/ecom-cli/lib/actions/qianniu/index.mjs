import { edit } from './edit.mjs'
import { batch } from './batch.mjs'
import { scan, describe } from './workbook.mjs'
import { connect, pause } from './page.mjs'
import { form } from './form.mjs'
import { check, readPlan, norm, audit, outcome } from './plan.mjs'
import { sleep, images, importSkus } from './media.mjs'
import { taskCommand } from '../../browser/task.mjs'
export const commands = [
  'columns',
  'batch',
  'edit',
  'inspect',
  'drafts',
  'category',
  'materials',
  'title',
  'attributes',
  'sku',
  'media',
  'pricing',
  'verify',
  'save',
]
export function validateOptions(action, o) {
  if (action === 'columns') return check(o.workbook, 'Pass --workbook with the absolute XLSX file name')
  check(
    commands.includes(action) && o.instance && o.container && o['task-id'] && o['shop-name']?.trim(),
    'Pin --instance --container ID --task-id and --shop-name (visible store name)',
  )
  if (!['inspect', 'drafts', 'materials', 'category'].includes(action)) check(o.plan, 'Supply --plan')
  if (action === 'edit') check(/^[1-9]\d{0,19}$/.test(o['item-id']), 'Specify --item-id')
  if (action === 'batch' || action === 'edit') return check(o.yes ? /^[a-f0-9]{64}$/.test(o.digest) : !o.digest, 'Use --yes and the preview --digest together')
  if (!['inspect', 'drafts', 'materials', 'verify'].includes(action))
    check(o.yes, 'Authorized write requires --yes')
  if (action === 'media')
    check(
      ['square', 'portrait', 'detail', 'sku'].includes(o.group),
      'Select --group square|portrait|detail|sku',
    )
  if (action === 'category')
    check(o.keyword?.trim() && o.category?.trim(), 'Specify --keyword and --category')
}
export function canSave(before, p, s) {
  if (before.count >= 10) return 'full'
  if (before.list.some((x) => x.name === p.title)) return 'existing'
  if (audit(p, s).length) return 'incomplete'
  return 'ready'
}
async function category(page, o) {
  const keyword = o.keyword,
    expected = o.category
  const r = await page.evaluate(
    async ({ keyword, expected }) => {
      if (location.pathname !== '/sell/ai/category.htm') return false
      const wait = (ms) => new Promise((r) => setTimeout(r, ms)),
        first = () => document.querySelector('.path-text')?.innerText
      const match = () => first()?.replace(/\s/g, '') === expected.replace(/\s/g, '')
      const url = performance
        .getEntriesByType('resource')
        .map((x) => new URL(x.name))
        .find(
          (u) =>
            u.origin === location.origin
            && u.pathname === '/sell/ai/asyncOpt.htm'
            && u.searchParams.get('optType') === 'retrievalDataAsyncOpt'
            && JSON.parse(u.searchParams.get('jsonBody'))?.keyword === keyword,
        )
      if (url && match()) {
        const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(7000) })
        const b = await r.json()
        if (!b.success || !JSON.stringify(b.data).includes(expected.split('>').pop().trim())) return false
        return 'api'
      }
      const button = (v) =>
        [...document.querySelectorAll('button,span')].find(
          (t) => t.innerText === v && t.getClientRects().length,
        )
      if (!document.querySelector('input[placeholder*=产品名称]')) {
        button('开启')?.click()
        await wait(800)
      }
      const e = document.querySelector('input[placeholder*=产品名称]')
      if (!e) return false
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, keyword)
      e.dispatchEvent(new Event('input', { bubbles: true }))
      await wait(260)
      button('搜索')?.click()
      await wait(1800)
      return e.value === keyword && match() ? 'page' : false
    },
    { keyword, expected },
  )
  if (!r) pause('CATEGORY_REVIEW', 'Confirm the first recommended category')
  const ok = await page.evaluate(async (expected) => {
    const x = document.querySelector('.path-text')
    if (x?.innerText.replace(/\s/g, '') !== expected.replace(/\s/g, '')) return false
    x.click()
    await new Promise((r) => setTimeout(r, 1300))
    const b = [...document.querySelectorAll('button')].find((t) => t.innerText === '确认，下一步')
    if (
      !b
      || b.disabled
      || !document.body.innerText.replace(/\s/g, '').includes(expected.replace(/\s/g, ''))
      || /品牌|型号/.test(document.body.innerText.slice(-180))
    )
      return false
    b.click()
    return true
  }, expected)
  if (!ok) pause('CATEGORY_REVIEW', 'Check brand and model requirements')
  await sleep(3300)
  return {
    via: r,
    ready: await page.evaluate(
      () => location.pathname === '/sell/v2/publish.htm' && !!document.querySelector('#struct-title input'),
    ),
  }
}
export async function execute(page, action, o, p) {
  if (action === 'category') return category(page, o)
  if (action === 'materials')
    return page.evaluate(async () => {
      const r = await window.lib.mtop.request({
        api: 'mtop.taobao.picturecenter.console.dir.query',
        v: '1.0',
        type: 'GET',
        data: {},
        dataType: 'json',
      })
      if (!r.ret[0].startsWith('SUCCESS')) throw Error()
      return {
        via: 'mtop',
        total: r.data.total,
        dirs: (Array.isArray(r.data.dirs) ? r.data.dirs : r.data.dirs.children).map((x) => ({
          id: x.id,
          name: x.name,
        })),
      }
    })
  const call = async (step, extra = {}) => {
    const r = await page.evaluate(form, {
      action: step,
      p: p && {
        title: p.title,
        category: p.category,
        min: p.min,
        skus: p.skus.map(({ code, price, stock, model }) => ({ code, price, stock, model })),
      },
      ...extra,
    })
    if (!r || r.blocked)
      pause(r?.blocked || 'LISTING_REVIEW', 'Check the selected shop, product and visible panel')
    return r
  }
  if (action === 'drafts') return call('drafts')
  const state = await call('inspect')
  if (action === 'inspect') return state
  if (
    norm(state.category).replace(/>+/g, '>') !== norm(p.category).replace(/>+/g, '>')
    || (state.title && state.title !== p.title)
  )
    pause('PRODUCT_MISMATCH', 'Title or category differs')
  if (['sku', 'media', 'save', 'pricing', 'attributes'].includes(action) && state.title !== p.title)
    pause('TITLE_REQUIRED', 'Set the planned title first')
  if (action === 'save') {
    if (!p.materialIds) pause('MEDIA_REVIEW', 'Bind inspected material IDs to the plan before saving')
    const before = await call('drafts')
    const status = canSave(before, p, state)
    if (status !== 'ready') return { status, count: before.count, issues: audit(p, state), retry: false }
    const current = await call('inspect')
    const issues = audit(p, current)
    if (issues.length) return { status: 'incomplete', issues, retry: false }
    if ((await call('save')).full) return { status: 'full', retry: false }
    await sleep(1500)
    const after = await call('drafts')
    return outcome(before.list, after.list, p.title)
  }
  let ids
  if (action === 'attributes')
    for (const [id, v] of Object.entries(p.attributes)) await call('attribute', { id, values: [v].flat() })
  if (action === 'sku' && !state.rows.length) await importSkus(page, p)
  if (action === 'media') ids = await images(page, p, o.group, o.plan, state)
  if (['title', 'pricing'].includes(action)) await call(action)
  const s = await call('inspect')
  if (ids) {
    const got = o.group === 'sku' ? s.rows.map((x) => x.image) : s[o.group]
    if (JSON.stringify(ids) !== JSON.stringify(got))
      pause('MEDIA_REVIEW', 'Compare material identifiers and order')
  }
  const issues = audit(p, s)
  if (
    action === 'sku'
    && (s.rows.length !== p.skus.length
      || p.skus.some(
        (r) =>
          !s.rows.some((t) => norm(t.model) === norm(r.model) && t.price === r.price && t.stock === r.stock),
      ))
  )
    pause('SKU_REVIEW', 'Verify imported rows, prices and stock')
  if (action === 'attributes' && issues.some((x) => x.startsWith('attribute ')))
    pause('PROPERTY_REVIEW', 'Recheck dependent attributes')
  if (action === 'pricing' && issues.some((x) => ['price/stock', 'discount', 'listing time'].includes(x)))
    pause('PRICE_REVIEW', 'Check pricing and discounts')
  return {
    status: issues.length ? 'incomplete' : 'ready',
    issues,
    price: s.price,
    total: s.total,
    discount: s.discount,
    rows: s.rows,
    media: ids,
  }
}
export async function listing(action, o) {
  validateOptions(action, o)
  if (action === 'edit') return edit(o)
  if (action === 'batch') return batch(o)
  if (action === 'columns') return describe(await scan(o.workbook))
  const p = o.plan ? await readPlan(o.plan) : null
  const page = await connect(o)
  try {
    const result = await execute(page, action, o, p)
    if (['full', 'unknown', 'existing', 'incomplete'].includes(result.status) && action === 'save')
      await taskCommand('task handoff', { 'task-id': page.taskId, instance: o.instance, defer: true })
    return {
      ok:
        !['full', 'unknown', 'existing'].includes(result.status)
        && (!['verify', 'save'].includes(action) || result.status !== 'incomplete')
        && result.ready !== false,
      taskId: page.taskId,
      tabId: page.tabId,
      operationId: page.operationId,
      ...result,
      ...(result.status === 'full'
        ? { message: '草稿箱已满，已暂停并保留页面。请自行腾出位置后归还控制权。' }
        : {}),
    }
  } catch (error) {
    if (error.executed === 'unknown') {
      try {
        await taskCommand('task handoff', { 'task-id': page.taskId, instance: o.instance, defer: true })
      } catch {}
    }
    throw error
  } finally {
    page.close()
  }
}
