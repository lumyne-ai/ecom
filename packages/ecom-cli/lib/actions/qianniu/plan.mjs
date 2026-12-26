import { scan, extract } from './workbook.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { fail } from '../../common.mjs'
export function check(ok, message) {
  if (!ok) throw fail('INVALID_ARGUMENT', message)
}
const word = (x) => typeof x === 'string' && x.trim() === x && x.length > 0
export const norm = (x) =>
  String(x ?? '')
    .normalize('NFKC')
    .replace(/\s+/g, '')
export function validate(p) {
  check(
    p
      && word(p.title)
      && word(p.category)
      && !/[\r\n]/.test(p.title)
      && p.title.replace(/[^\x00-\x7f]/g, 'xx').length <= 60,
    'Provide title (up to 60 units) and full category',
  )
  check(Array.isArray(p.skus) && p.skus.length > 0 && p.skus.length <= 500, 'Provide 1–500 single-axis SKUs')
  for (const r of p.skus) {
    check(r && word(r.model) && word(r.code) && r.code.length <= 64, 'Provide SKU model and code')
    check(
      Number.isSafeInteger(r.stock)
        && r.stock >= 0
        && Number.isFinite(r.price)
        && r.price > 0
        && r.price < 1e8
        && Math.abs(r.price * 100 - Math.round(r.price * 100)) < 1e-6
        && Math.round(r.price * 100) > 0,
      'Check stock and unit prices in yuan',
    )
  }
  for (const key of ['model', 'code'])
    check(new Set(p.skus.map((r) => norm(r[key]))).size === p.skus.length, 'Duplicate SKU ' + key)
  check(
    p.attributes
      && typeof p.attributes === 'object'
      && !Array.isArray(p.attributes)
      && Object.entries(p.attributes).every(
        ([k, v]) => /^\d+(-\d+)*$/.test(k) && [v].flat().length && [v].flat().every(word),
      ),
    'Map property IDs to values',
  )
  for (const k of ['square', 'portrait', 'detail'])
    check(
      Array.isArray(p[k]) && p[k].length > 0 && p[k].length <= (k === 'detail' ? 100 : 5) && p[k].every(word),
      'Missing or invalid ' + k,
    )
  check(
    p.skus.every((r) => word(r.image)),
    'Provide image for every SKU',
  )
  const min = Math.min(...p.skus.map((r) => Math.round(r.price * 100))) / 100
  return { ...p, min, total: p.skus.reduce((s, r) => s + r.stock, 0) }
}
export async function readPlan(file) {
  check(
    file && path.isAbsolute(file) && fs.lstatSync(file).isFile() && fs.statSync(file).size < 2000000,
    'Use absolute plan JSON file',
  )
  const p = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (p.workbook) p.skus = extract(await scan(asset(file, p.workbook, /\.xlsx$/i)), p)
  return validate(p)
}
export function asset(file, rel, ext = /\.(png|jpe?g)$/i) {
  const dir = fs.realpathSync(path.dirname(file))
  check(word(rel) && !path.isAbsolute(rel) && ext.test(rel), 'Use relative local assets')
  const f = fs.realpathSync(path.resolve(dir, rel))
  check(
    f.startsWith(dir + path.sep) && ext.test(f) && fs.statSync(f).isFile() && fs.statSync(f).size > 0,
    'File outside plan directory or empty',
  )
  return f
}
export function audit(p, s) {
  const gaps = [...s.blank]
  if (norm(s.category).replace(/>+/g, '>') !== norm(p.category).replace(/>+/g, '>')) gaps.push('category')
  if (p.title !== s.title) gaps.push('title')
  for (const k of ['square', 'portrait', 'detail'])
    if (p[k].length !== s[k].length || s[k].some((x) => !x)) gaps.push(k)
  if (p.materialIds) {
    for (const k of ['square', 'portrait', 'detail'])
      if (JSON.stringify(p.materialIds[k]) !== JSON.stringify(s[k])) gaps.push('order ' + k)
    for (const r of s.rows)
      if (!r.image || p.materialIds.sku?.[r.code] !== r.image) gaps.push('image ' + r.code)
  }
  if (s.rows.length !== p.skus.length) gaps.push('rows')
  for (const r of p.skus) {
    const t = s.rows.find((t) => norm(t.model) === norm(r.model))
    if (!t || t.price !== r.price || t.stock !== r.stock || t.code !== r.code || !t.image || !t.active)
      gaps.push(r.code)
  }
  if (s.price !== p.min || s.total !== p.total) gaps.push('price/stock')
  if (!s.discount.enabled || !s.discount.two || s.discount.value !== 9.5) gaps.push('discount')
  if (!s.immediate) gaps.push('listing time')
  if (p.freight && s.freight !== p.freight) gaps.push('freight')
  for (const [k, v] of Object.entries(p.attributes))
    if (![v].flat().every((x) => norm(s.attributes[k]).includes(norm(x)))) gaps.push('attribute ' + k)
  return [...new Set(gaps)]
}
export function outcome(before, after, title) {
  const ids = new Set(before.map((x) => String(x.id)))
  const fresh = after.filter((x) => x.name === title && x.id && !ids.has(String(x.id)))
  return fresh.length === 1
    ? { status: 'saved', draftId: String(fresh[0].id) }
    : { status: 'unknown', retry: false }
}
