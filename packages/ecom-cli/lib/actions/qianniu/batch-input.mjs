import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { asset, check, readPlan, validate, norm } from './plan.mjs'
import { scan } from './workbook.mjs'

export const hash = (data) => createHash('sha256').update(data).digest('hex')
const ext = /\.(jpe?g|png|webp)$/i
function table(sheets, name, columns) {
  const [head, ...rows] = sheets.find((s) => s.name === name)?.rows ?? []
  const labels = Object.values(head?.cells ?? {})
  check(
    rows.length && columns.every((k) => labels.includes(k)) && new Set(labels).size === labels.length,
    'Check columns in ' + name,
  )
  return rows.map(({ cells, line }) => {
    check(
      Object.keys(cells).every((k) => head.cells[k]),
      name + ' extra column at ' + line,
    )
    return Object.fromEntries(Object.entries(cells).map(([i, v]) => [head.cells[i], v]))
  })
}
async function template(file) {
  const { sheets } = await scan(file)
  const items = table(sheets, '商品信息', ['商品编号', '宝贝标题', '类目', '一口价', '总库存'])
  const skus = table(sheets, '规格信息', ['商品编号', '颜色分类', '价格', '数量', '商家编码'])
  check(
    skus.every((r) => items.some((p) => p.商品编号 === r.商品编号)),
    'Orphan SKU',
  )
  return items.map(
    ({
      商品编号: key,
      宝贝标题: title,
      类目: category,
      一口价: price,
      总库存: stock,
      导购标题: guide,
      ...labels
    }) => {
      check(/^[\p{L}\d_-]+$/u.test(key || ''), 'Invalid 商品编号')
      function images(group, optional = false) {
        const dir = path.join(key, group),
          base = fs.realpathSync(path.dirname(file)),
          folder = path.join(base, dir)
        if (optional && !fs.existsSync(folder)) return []
        check(fs.existsSync(folder), key + ' missing directory ' + group)
        check(fs.realpathSync(folder).startsWith(base + path.sep), 'Invalid image directory')
        return fs
          .readdirSync(folder)
          .filter((f) => !f.startsWith('.') && ext.test(f))
          .sort((a, b) => a.localeCompare(b, 'zh', { numeric: true }))
          .map((f) => path.join(dir, f))
      }
      const pics = images('SKU图'),
        white = images('白底图', true)
      check(white.length <= 1, key + ' white image count')
      const variants = skus
        .filter((s) => s.商品编号 === key)
        .map(({ 商品编号, 颜色分类: model, 价格, 数量, 商家编码: code, ...other }) => {
          const found = pics.filter((f) => path.parse(f).name === model)
          check(
            !Object.keys(other).length &&
              found.length === 1 &&
              /^\d+(\.\d{1,2})?$/.test(价格) &&
              /^\d+$/.test(数量),
            key + ' check single-axis SKU, image, price and stock',
          )
          return { model, code, price: Number(价格), stock: Number(数量), image: found[0] }
        })
      const p = validate({
        title,
        category,
        guide,
        labels,
        attributes: {},
        square: images('主图'),
        portrait: images('3比4主图'),
        detail: images('详情图'),
        white: white[0],
        skus: variants,
      })
      check(
        price && stock && Number(price) === p.min && Number(stock) === p.total,
        key + ' price or stock mismatch',
      )
      return { file, key, p }
    },
  )
}
export async function prepare(file) {
  const { imageSize } = await import('image-size')
  check(
    path.isAbsolute(file) && fs.lstatSync(file).isFile() && fs.statSync(file).size < 2000000,
    'Use absolute batch JSON',
  )
  const m = JSON.parse(fs.readFileSync(file, 'utf8'))
  const items = []
  if (m.workbook) {
    check(
      Object.keys(m).every((k) => ['workbook', 'catId', 'attributeIds'].includes(k)),
      'Use one workbook or product plans',
    )
    for (const r of await template(asset(file, m.workbook, /\.xlsx$/i))) {
      if (m.attributeIds) {
        check(
          Object.entries(m.attributeIds).every(
            ([k, v]) => k && typeof v === 'string' && /^\d+(-\d+)*$/.test(v),
          ),
          'Map Excel labels to property IDs',
        )
        r.p.attributeIds = m.attributeIds
      }
      items.push({ ...r, catId: m.catId })
    }
  } else {
    check(Array.isArray(m.products) && Object.keys(m).length === 1, 'Use products array')
    for (const row of m.products) {
      check(
        Object.keys(row).every((k) => ['key', 'plan', 'catId'].includes(k)),
        'Use key, catId, plan',
      )
      let source, p
      try {
        source = asset(file, row.plan, /\.json$/i)
        p = await readPlan(source)
      } catch (e) {
        check(
          false,
          row.key + ' ' + (e.code === 'INVALID_ARGUMENT' ? e.message : 'Check plan and workbook files'),
        )
      }
      check(!p.labels && !p.itemId && !p.draftId && !p.dbDraftId && !p.publish, 'Only new draft plans')
      items.push({ file: source, key: row.key, catId: row.catId, p })
    }
  }
  check(items.length > 0, 'Empty batch')
  const codes = new Set(),
    keys = new Set(),
    titles = new Set()
  return items.map(({ key, catId, p, file }) => {
    check(
      typeof key === 'string' &&
        key.trim() &&
        !keys.has(norm(key)) &&
        !titles.has(norm(p.title)) &&
        /^[1-9]\d{0,14}$/.test(catId),
      'Duplicate key/title or invalid catId ' + key,
    )
    keys.add(norm(key))
    titles.add(norm(p.title))
    check(
      !/请替换|请按.*填写|\[formula\]|\[unsupported\]/.test(JSON.stringify(p)) &&
        Number.isSafeInteger(p.total),
      key + ' unresolved placeholder or invalid stock',
    )
    const media = new Map()
    function image(rel, ratio) {
      let f
      try {
        f = asset(file, rel, ext)
      } catch {
        check(false, key + ' missing or invalid local image: ' + rel)
      }
      check(fs.statSync(f).size <= 10 * 1024 * 1024, key + ' image exceeds 10 MiB')
      const data = fs.readFileSync(f),
        { width, height, type } = imageSize(data)
      check(
        ['jpg', 'png', 'webp'].includes(type) &&
          width &&
          height &&
          (!ratio || Math.abs(width - ratio * height) <= 1),
        key + ' invalid image ratio/type: ' + rel,
      )
      media.set(rel, { f, width, height, type, sha: hash(data) })
    }
    for (const r of p.skus) {
      check(!codes.has(norm(r.code)), key + ' duplicate code ' + r.code)
      codes.add(norm(r.code))
      image(r.image, 1)
    }
    for (const f of p.square) image(f, 1)
    for (const f of p.portrait) image(f, 0.75)
    for (const f of p.detail) image(f)
    if (p.white) image(p.white, 1)
    const identity = hash(JSON.stringify([key, String(catId), p, [...media].map(([k, v]) => [k, v.sha])]))
    return { key, catId: String(catId), p, media, identity }
  })
}
