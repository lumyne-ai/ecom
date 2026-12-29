import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { taskCommand } from '../../browser/task.mjs'
import { check } from './plan.mjs'
import { connect } from './page.mjs'
import { prepare, hash } from './batch-input.mjs'
import { render, request, compose } from './draft-api.mjs'

function inspect({ id, p, pics }) {
  const $ = (s) => document.querySelector('#struct-' + s + ' input')?.value
  const gaps = []
  if (new URL(location.href).searchParams.get('dbDraftId') !== id) return ['draft']
  if ($('title') !== p.title) gaps.push('title')
  if (p.guide && $('shopping_title') !== p.guide) gaps.push('guide')
  if (Number($('price')) !== p.min || !$('quantity') || Number($('quantity')) !== p.total)
    gaps.push('price/stock')
  const rows = [...document.querySelectorAll('#struct-sku tr')].map((e) => ({
    names: e.innerText.split('\n').map((x) => x.trim()),
    v: [...e.querySelectorAll('input')].map((i) => i.value),
  }))
  if (
    rows.length !== p.skus.length ||
    p.skus.some(
      (r) =>
        !rows.some(
          ({ names, v }) =>
            names.includes(r.model) &&
            Number(v[0]) === r.price &&
            v[1] === String(r.stock) &&
            v.includes(r.code),
        ),
    )
  )
    gaps.push('sku')
  for (const [group, urls] of Object.entries(pics)) {
    const src = [...document.querySelectorAll('#struct-' + group + ' img')].map((i) => i.src)
    if (urls.some((url) => !src.some((s) => s.includes(url.split('/').pop().split('!!')[0]))))
      gaps.push(group)
  }
  if (p.freight && !document.querySelector('#deliver-card')?.innerText.includes(p.freight))
    gaps.push('freight')
  return gaps
}
async function verify(o, { p }, saved) {
  const task = { instance: o.instance, 'task-id': randomUUID() }
  await taskCommand('task open', {
    ...task,
    container: o.container,
    url: 'https://item.upload.taobao.com/sell/v2/publish.htm?dbDraftId=' + saved.id,
  })
  let page
  try {
    await wait(2700)
    page = await connect({ ...o, ...task })
    let gaps
    for (let i = 0; i < 6; i++) {
      gaps = await page.evaluate(inspect, { ...saved, p })
      if (!gaps.length) break
      await wait(1200)
    }
    return gaps
  } finally {
    page?.close()
    await taskCommand('task finish', task)
  }
}
function journal(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { mode: 0o700 })
  check(fs.lstatSync(dir).isDirectory(), 'Invalid journal')
  return {
    read(name) {
      const f = path.join(dir, name)
      if (!fs.existsSync(f)) return
      check(fs.lstatSync(f).isFile(), 'Invalid receipt')
      return JSON.parse(fs.readFileSync(f, 'utf8'))
    },
    put(name, data) {
      const f = path.join(dir, name)
      check(!fs.existsSync(f), 'Existing attempt. Inspect receipts.')
      fs.writeFileSync(f, JSON.stringify(data), { flag: 'wx', mode: 0o600, flush: true })
    },
  }
}
async function save(page, item, body, log, prefix) {
  const { p, media, catId } = item,
    images = new Map(),
    cache = new Map()
  for (const [rel, m] of media) {
    if (!cache.has(m.sha)) {
      const data = fs.readFileSync(m.f)
      check(hash(data) === m.sha, 'Media changed')
      await wait(850)
      const file = {
        name: m.sha.slice(0, 20) + '.' + m.type,
        mime: 'image/' + (m.type === 'jpg' ? 'jpeg' : m.type),
        data: data.toString('base64'),
      }
      const pic = await page.evaluate(request, { step: 'image', file })
      check(pic?.url && /^https:\/\/[\w.-]+\.alicdn\.com\//i.test(pic.url), 'Unconfirmed image upload')
      cache.set(m.sha, { ...pic, width: m.width, height: m.height })
      log.put(prefix + '.image-' + m.sha, pic)
    }
    images.set(rel, cache.get(m.sha))
  }
  const draft = compose(body, p, images)
  const urls = (rels) => rels.map((k) => images.get(k).url)
  const pics = {
    mainImagesGroup: urls(p.square),
    threeToFourImages: urls(p.portrait),
    descRepublicOfSell: urls(p.detail),
    sku: urls(p.skus.map((r) => r.image)),
    ...(p.white ? { yinHeWhiteBgImage: urls([p.white]) } : {}),
  }
  await wait(850)
  log.put(prefix + '.submit', { id: body.id, pics })
  const id = String(await page.evaluate(request, { step: 'draft', catId, draft }))
  check(/^[1-9]\d{0,19}$/.test(id), 'Unconfirmed draft creation')
  return { id, pics }
}
export async function runBatch(o, items, page, ops = { render, save, verify }) {
  const scope = [o.container, o['shop-name']]
  const digest = hash(JSON.stringify([...scope, items.map((x) => x.identity)]))
  const rows = items.map(({ key, p, catId, media }) => ({
    key,
    catId,
    title: p.title,
    price: p.min,
    stock: p.total,
    skus: p.skus.length,
    images: media.size,
    status: 'unstarted',
  }))
  const output = {
    ok: true,
    taskId: page.taskId,
    operationId: page.operationId,
    mode: o.yes ? 'draft' : 'preview',
    digest,
    rows,
  }
  if (o.yes) check(digest === o.digest, 'Batch changed. Preview again.')
  const forms = [],
    ids = new Set()
  for (const item of items) {
    if (forms.length) await wait(850)
    const body = await ops.render(page, item)
    check(!ids.has(body.id), 'Repeated new item ID')
    ids.add(body.id)
    forms.push(body)
  }
  if (!o.yes) {
    for (const row of rows) row.status = 'ready'
    return output
  }
  const dir = path.join(path.dirname(fs.realpathSync(o.plan)), '.ecom-drafts')
  const log = journal(dir)
  output.journal = dir
  for (const [i, item] of items.entries()) {
    const row = rows[i],
      prefix = hash(JSON.stringify([...scope, item.key]))
    try {
      const started = log.read(prefix + '.start')
      check(
        !started || started.identity === item.identity,
        'Changed product for existing key. Reconcile before assigning a new key.',
      )
      let saved = log.read(prefix + '.saved')
      if (saved) {
        check(started && /^[1-9]\d{0,19}$/.test(saved.id), 'Invalid draft receipt')
        row.draftId = saved.id
        if (log.read(prefix + '.verified')?.id === saved.id) {
          row.status = 'skipped'
          continue
        }
      } else {
        check(!started, 'Unresolved attempt. Check draft list and uploaded media before continuing.')
        log.put(prefix + '.start', { identity: item.identity, key: item.key, time: new Date() })
        saved = await ops.save(page, item, forms[i], log, prefix)
        row.draftId = saved.id
        log.put(prefix + '.saved', saved)
      }
      row.gaps = await ops.verify(o, item, saved)
      check(row.gaps.length === 0, 'Review saved draft. Resume to repeat readback only.')
      log.put(prefix + '.verified', { id: saved.id, time: new Date() })
      row.status = 'verified'
    } catch (e) {
      row.status = row.draftId ? 'unverified' : 'blocked'
      row.error = e.code === 'INVALID_ARGUMENT' ? e.message : e.code || 'Unknown result'
      return {
        ...output,
        ok: false,
        recovery: 'Stop and inspect the journal and seller draft list. Never replay an unknown write.',
      }
    }
  }
  return output
}
export async function batch(o) {
  const items = await prepare(o.plan)
  const page = await connect(o)
  try {
    return await runBatch(o, items, page)
  } finally {
    page.close()
  }
}
