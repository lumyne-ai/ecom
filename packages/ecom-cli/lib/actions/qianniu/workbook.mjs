import fs from 'node:fs'
import path from 'node:path'
import { fail } from '../../common.mjs'
const aliases = {
  model: [
    '型号',
    '规格',
    '商品规格',
    '规格名称',
    '销售规格',
    'SKU规格',
    '规格型号',
    'SKU名称',
    'SKU型号',
    '商品型号',
    'model',
    'variant',
    'specification',
  ],
  style: ['款式', '颜色', '花型', '颜色分类', 'style', 'color', '款式名称'],
  code: [
    '规格编码',
    'SKU编码',
    '商家编码',
    '商家SKU编码',
    'SKU货号',
    'SKU代码',
    '规格货号',
    'skuCode',
    'sellerSKU',
    'variantCode',
  ],
  stock: [
    '库存',
    '数量',
    '库存数量',
    '可售库存',
    '可售数量',
    '库存量',
    'SKU库存',
    '现货库存',
    'stock',
    'quantity',
    'inventory',
  ],
  price: [
    '上架价格',
    '价格',
    '上架价',
    '销售价',
    '销售价格',
    '售价',
    '零售价',
    '店铺售价',
    'SKU售价',
    'SKU价格',
    '销售单价',
    'salePrice',
    'retailPrice',
    'listingPrice',
  ],
  image: ['规格图相对路径', 'SKU图路径', '图片路径', '规格图路径', 'imagePath'],
}
const key = (s) =>
  String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s_:*＊-]+/gu, '')
    .replace(/\((?:人民币|元|件|个|必填|rmb|cny)\)$/u, '')
const table = new Map(Object.entries(aliases).flatMap(([k, vs]) => vs.map((x) => [key(x), k])))
const required = ['model', 'code', 'stock', 'price']
function need(b, m) {
  if (!b) throw fail('WORKBOOK_REVIEW', m)
}
function value(v) {
  if (v == null) return ''
  if (typeof v === 'string' || typeof v === 'number') return String(v).trim()
  if (v.richText)
    return v.richText
      .map((x) => x.text)
      .join('')
      .trim()
  if (v.formula || v.sharedFormula) return v.result == null ? '[formula]' : value(v.result)
  return v.text ? value(v.text) : '[unsupported]'
}
export function guess(cells) {
  const map = {},
    conflicts = []
  for (const [idx, text] of Object.entries(cells)) {
    const k = table.get(key(text))
    if (!k) continue
    if (map[k]) conflicts.push(k)
    else map[k] = Number(idx)
  }
  return { map, conflicts, missing: required.filter((k) => !map[k]) }
}
export async function scan(file) {
  need(
    path.isAbsolute(file) &&
      /\.xlsx$/i.test(file) &&
      fs.lstatSync(file).isFile() &&
      fs.statSync(file).size <= 64 * 1024 * 1024,
    'Use a local .xlsx file up to 64 MiB',
  )
  const { default: Excel } = await import('@excel.js/exceljs')
  // Inline-string workbooks can lose the last worksheet in the stream reader.
  // Bound the expanded archive before using the complete document reader.
  const { default: zip } = await import('yauzl')
  await new Promise((resolve, reject) =>
    zip.open(file, { lazyEntries: true }, (err, z) => {
      if (err) return reject(fail('WORKBOOK_REVIEW', 'Invalid workbook archive'))
      let size = 0
      z.on('error', reject)
        .on('end', resolve)
        .on('entry', (e) => {
          size += e.uncompressedSize
          if (size > 64 * 1024 * 1024 || z.entryCount > 4096) {
            z.close()
            return reject(fail('WORKBOOK_REVIEW', 'Workbook exceeds expanded size limits'))
          }
          z.readEntry()
        })
      z.readEntry()
    }),
  )
  const wb = await new Excel.Workbook().xlsx.readFile(file)
  const sheets = [],
    candidates = []
  for (const ws of wb.worksheets) {
    const sheet = sheets.length + 1,
      rows = []
    need(sheet <= 64, 'Too many worksheets')
    need(ws.rowCount <= 10000 && ws.columnCount <= 512, 'Limit the input to the relevant table')
    for (let n = 1; n <= ws.rowCount; n++) {
      const row = ws.getRow(n)
      if (!row.actualCellCount) continue
      need(rows.length < 10000 && row.cellCount <= 512, 'Limit the input to the relevant table')
      const cells = {}
      row.eachCell((cell, col) => {
        const s = value(cell.value)
        if (s) cells[col] = s
      })
      if (!Object.keys(cells).length) continue
      rows.push({ line: row.number, cells })
      const g = guess(cells)
      if (Object.keys(g.map).length >= 2) candidates.push({ sheet, header: row.number, ...g })
    }
    sheets.push({ sheet, name: ws.name, rows })
  }
  return { sheets, candidates }
}
export function describe({ sheets, candidates }) {
  return {
    ok: true,
    candidates: candidates.slice(0, 60),
    sheets: sheets.map(({ sheet, name, rows }) => ({
      name,
      sheet,
      rows: rows.length,
      headers: rows
        .filter((r, i) => i < 12 || candidates.some((c) => c.sheet === sheet && c.header === r.line))
        .slice(0, 16)
        .map(({ line, cells }) => ({
          line,
          labels: Object.fromEntries(
            Object.entries(cells)
              .filter(([, x]) => x.length <= 40 && /^[\p{L}][\p{L}\p{N}()\s（）_*-]*$/u.test(x))
              .slice(0, 40),
          ),
        })),
    })),
  }
}
function number(s, price) {
  const x = String(s ?? '')
    .normalize('NFKC')
    .trim()
    .replace(price ? /^[¥￥]\s*/ : /^$/, '')
    .replace(price ? /元$/ : /[件个]$/, '')
  need(/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(x), 'Check price, stock and cached formula values')
  return Number(x.replaceAll(',', ''))
}
export function extract({ sheets, candidates }, p) {
  const viable = candidates.filter((c) => !c.missing.length)
  need(
    p.mapping || (viable.length === 1 && viable[0].conflicts.length === 0),
    'Choose sheet, header row and unambiguous column numbers with listing columns',
  )
  const { sheet, header, map, start = header + 1, end = Number.MAX_SAFE_INTEGER } = p.mapping || viable[0]
  const rows = sheets.find((s) => s.sheet === sheet)?.rows
  const h = rows?.find((r) => r.line === header)
  need(
    h &&
      map &&
      required.every((k) => map[k]) &&
      Number.isInteger(start) &&
      start > header &&
      Number.isInteger(end) &&
      end >= start,
    'Invalid header or data range',
  )
  const cols = Object.values(map).flat()
  need(
    cols.length &&
      new Set(cols).size === cols.length &&
      cols.every((i) => Number.isInteger(i) && i > 0 && i <= 512) &&
      Object.keys(map).every(
        (k) => Object.hasOwn(aliases, k) && (!Array.isArray(map[k]) || (k === 'model' && map[k].length > 0)),
      ),
    'Check distinct column numbers',
  )
  need(
    !/进价|成本|采购|批发|供货|毛利|划线|原价|cost|wholesale/i.test(h.cells[map.price] ?? ''),
    'Do not use cost or reference price as a selling price',
  )
  const result = []
  for (const { line, cells: c } of rows) {
    if (line < start || line > end || !cols.some((i) => c[i])) continue
    const fields = [map.model].flat().map((i) => c[i])
    need(
      [...fields, c[map.code]].every((v) => v && !v.startsWith('[')),
      'Missing model or code at row ' + line,
    )
    const code = c[map.code]
    result.push({
      model: fields.join(' '),
      style: c[map.style] || '',
      stock: number(c[map.stock], false),
      price: number(c[map.price], true),
      code,
      image: p.images?.[code] ?? c[map.image],
    })
  }
  return result
}
