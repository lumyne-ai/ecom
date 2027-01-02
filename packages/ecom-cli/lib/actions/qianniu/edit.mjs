import fs from 'node:fs'
import path from 'node:path'
import { check, asset } from './plan.mjs'
import { connect } from './page.mjs'
import { hash } from './batch-input.mjs'
import { editForm } from './edit-form.mjs'
import { editMedia, mediaSurface } from './edit-media.mjs'

const media = ['yinHeWhiteBgImage', 'skuPicture', 'uspImageV3', 'auctionVideos']
const allowed = new Set([
  'shopping_title',
  'purchaseTips',
  'skuParam_p-20603',
  'skuParam_p-554361099',
  'skuTitle',
  'sellPointCollection',
  ...media,
])
const id = (v) => typeof v === 'string' && /^[1-9]\d{0,19}$/.test(v)
export function parseEdit(plan, o) {
  const { identity: x, operations, revision, version } = plan
  check(
    x && x.shop === o['shop-name'] && x.item === o['item-id'] && id(x.item) && id(x.category),
    'Pin reviewed store, item and category',
  )
  check(
    Number.isSafeInteger(revision) &&
      revision > 0 &&
      typeof version === 'string' &&
      /^[a-f0-9]{64}$/.test(version),
    'Use a saved review revision',
  )
  check(
    Array.isArray(operations) && operations.length > 0 && operations.length <= 500,
    'Use 1–500 reviewed operations',
  )
  const targets = new Set(),
    ids = new Set(),
    plain = [],
    files = []
  for (const op of operations) {
    const { target: t, old, value: v, action } = op,
      k = t?.field
    check(
      allowed.has(k) &&
        ['custom', 'accept'].includes(action) &&
        typeof old === 'string' &&
        typeof v === 'string' &&
        v.trim() &&
        v.length <= 240 &&
        !/[\x00-\x1f]/.test(v),
      'Unsupported operation or empty value',
    )
    const sku = [
      'skuParam_p-20603',
      'skuParam_p-554361099',
      'skuTitle',
      'sellPointCollection',
      'skuPicture',
    ].includes(k)
    check(
      sku ? id(t.sku) && typeof t.name === 'string' && t.name.trim() : t.sku === undefined,
      'Verify SKU ID and name',
    )
    const key = k === 'sellPointCollection' ? k : k + ':' + (k === 'auctionVideos' ? t.videoType : t.sku || '')
    check(!targets.has(key) && typeof op.id === 'string' && op.id && !ids.has(op.id), 'Duplicate edit')
    targets.add(key)
    ids.add(op.id)
    if (k === 'yinHeWhiteBgImage') {
      check(old ? t.replaceRejected === true && /^https?:\/\/[^\s]+$/.test(old) : !t.replaceRejected,
        'Bind replacement to the rejected original URL')
    } else check(!old || ['shopping_title', 'purchaseTips'].includes(k), 'Only fill empty SKU and media slots')
    const units = v.replace(/[^\x00-\x7f]/g, 'xx').length
    if (k === 'shopping_title') check(units >= 20 && units <= 30, 'Guide title must use 20–30 units')
    if (k === 'purchaseTips') check(units <= 60, 'Purchase tips exceed 60 units')
    if (k === 'sellPointCollection') check(v === '店长主推', 'Check promotion option')
    if (k === 'skuParam_p-554361099')
      check(/^\d{1,6}(\.\d{1,2})?$/.test(v) && Number(v) > 0, 'Check length in cm')
    if (!media.includes(k)) {
      plain.push(op)
      continue
    }
    check(
      op.mediaId === undefined || (typeof op.mediaId === 'string' && op.mediaId.trim()),
      'Invalid media reference',
    )
    if (k === 'auctionVideos')
      check(t.append === true && ['宝贝展示', '宝贝讲解'].includes(t.videoType), 'Check append video type')
    if (k === 'uspImageV3') {
      const f = op.fields
      check(
        t.mode === 'material' &&
          t.previewRequired &&
          f?.tab === '材质卖点图' &&
          /^家居模版[1-6]$/.test(f.template) &&
          [f.headline, f.description].every(
            (v, i) => typeof v === 'string' && v.trim() && v.length <= (i ? 10 : 8),
          ),
        'Review material template and labels',
      )
    }
    check(typeof op.hash === 'string' && /^[a-f0-9]{64}$/.test(op.hash), 'Missing reviewed file hash')
    files.push(op)
  }
  return { plain, files }
}
export async function edit(o) {
  const file = o.plan
  check(
    path.isAbsolute(file) && fs.lstatSync(file).isFile() && fs.statSync(file).size < 2000000,
    'Use absolute operations JSON',
  )
  const plan = JSON.parse(fs.readFileSync(file, 'utf8'))
  const { plain, files } = parseEdit(plan, o)
  const { imageSize } = files.some(op => op.target.field === 'yinHeWhiteBgImage') ? await import('image-size') : {}
  const paths = files.map((op) => {
    const f = asset(file, op.value, op.target.field === 'yinHeWhiteBgImage' ? /\.(png|jpe?g)$/i : op.target.field === 'skuPicture' ? /\.(png|jpe?g|webp)$/i : /\.mp4$/i)
    check(
      fs.statSync(f).size <= 150 * 1024 * 1024 && hash(fs.readFileSync(f)) === op.hash,
      'Changed media ' + op.id,
    )
    if (op.target.field === 'yinHeWhiteBgImage') {
      check(fs.statSync(f).size <= 3145728, 'White image exceeds 3 MB')
      const { width, height, type } = imageSize(fs.readFileSync(f))
      check(width === 800 && height === 800 && ['png','jpg'].includes(type), 'Use an 800x800 PNG or JPEG')
    }
    return f
  })
  const digest = hash(JSON.stringify([o.instance, o.container, o['task-id'], plan]))
  if (o.yes) check(digest === o.digest, 'Preview the same task and reviewed operations again')
  const page = await connect(o, plan.identity.item)
  const result = {
    mode: 'edit',
    apply: !!o.yes,
    taskId: page.taskId,
    operationId: page.operationId,
    digest,
    revision: plan.revision,
  }
  try {
    const inspect = async (ops) => {
      const r = await page.evaluate(editForm, { identity: plan.identity, operations: ops })
      if (r.protected) r.protected = hash(r.protected)
      return r
    }
    const surface = await page.evaluate(mediaSurface, {})
    result.surface = surface
    if (surface !== 'clear') return { ...result, ok: false, reason: 'Inspect open media panels' }
    const before = await inspect(plain)
    if (!before.ok) return { ...result, ...before }
    const preview = await editMedia(page, plan, files, paths, o, false)
    if (!o.yes || !preview.ok) return { ...result, ...before, ok: preview.ok, media: preview.rows }
    if (before.errors !== '0' && !plain.some((op) => op.target.field === 'shopping_title'))
      return { ...result, ok: false, reason: 'Review page errors' }
    const start = Date.now()
    for (let i = 0; i < plain.length; i += 2) {
      const group = plain.slice(i, i + 2)
      const r = await page.evaluate(editForm, { identity: plan.identity, operations: group, apply: true })
      if (!r.ok) {
        delete r.protected
        return { ...result, ...r }
      }
      if (hash(r.protected) !== before.protected)
        return { ...result, ok: false, reason: 'Protected values changed' }
    }
    const media = await editMedia(page, plan, files, paths, o, true)
    const previewOpen = media.rows.some((r) => r.status === 'preview_required')
    result.surface = await page.evaluate(mediaSurface, { preview: previewOpen })
    const after = await inspect(plain)
    return {
      ...result,
      ...after,
      media: media.rows,
      elapsedMs: Date.now() - start,
      ok:
        after.ok &&
        after.errors === '0' &&
        after.protected === before.protected &&
        after.results.every((x) => x.status === 'matched') &&
        media.ok &&
        result.surface === 'clear',
    }
  } finally {
    page.close()
  }
}
