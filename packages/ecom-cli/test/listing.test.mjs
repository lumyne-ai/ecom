import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, capabilities } from '../lib/cli.mjs'
import { commands, canSave, execute } from '../lib/actions/qianniu/index.mjs'
import { validate, audit, outcome, readPlan } from '../lib/actions/qianniu/plan.mjs'
import { owned } from '../lib/actions/qianniu/page.mjs'
import { form } from '../lib/actions/qianniu/form.mjs'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import Excel from '@excel.js/exceljs'
import { guess, extract } from '../lib/actions/qianniu/workbook.mjs'

const header = {
  1: '商家编码',
  2: '可售库存（件）',
  3: '成本价',
  4: '销售价（元）',
  5: '商品规格',
  6: '图片路径',
}
function book(h = header) {
  return {
    sheets: [
      {
        sheet: 2,
        rows: [
          { line: 1, cells: { 1: '备注' } },
          { line: 4, cells: h },
          {
            line: 5,
            cells: { 1: '001', 2: '1,000件', 3: '12', 4: '¥33.50', 5: 'White', 6: 'item.png', 7: 'XL' },
          },
        ],
      },
    ],
    candidates: [{ sheet: 2, header: 4, ...guess(h) }],
  }
}
test('reordered aliases, header below notes, currency, zero prefix and stock unit', () => {
  const [r] = extract(book(), {})
  assert.deepEqual(r, { model: 'White', code: '001', stock: 1000, price: 33.5, image: 'item.png', style: '' })
})
test('multiple selling price columns, reference price and multiple matching sheets require review', () => {
  assert.throws(() => extract(book({ ...header, 7: '零售价' }), {}))
  const d = book()
  d.candidates.push(d.candidates[0])
  assert.throws(() => extract(d, {}))
  assert.throws(() =>
    extract(book(), { mapping: { sheet: 2, header: 4, map: { code: 1, stock: 2, price: 3, model: 5 } } }),
  )
})
test('Agent can map custom headings and concatenate ordered specification fields', () => {
  const source = book({ 1: '商家条目', 2: '剩余', 3: '成本价', 4: '日常挂牌', 5: '颜色', 7: '尺码' })
  assert.throws(() => extract(source, {}))
  const [r] = extract(source, {
    mapping: { sheet: 2, header: 4, map: { code: 1, stock: 2, price: 4, model: [5, 7] } },
  })
  assert.equal(r.model, 'White XL')
})
const title = 'Sample',
  category = 'Home>Decor',
  attributes = { 123: 'Cotton' }
const skus = [
  { code: 'A', stock: 10, price: 5.8, model: 'Large', image: 'large.jpg' },
  { code: 'B', stock: 6, price: 4.19, model: 'Small', image: 'small.jpg' },
]
const p = validate({
  title,
  category,
  attributes,
  skus,
  square: ['a.jpg'],
  portrait: ['b.jpg'],
  detail: ['c.jpg'],
})
const s = {
  ...p,
  rows: skus.map((r) => ({ ...r, active: true })),
  price: 4.19,
  blank: [],
  discount: { enabled: true, two: true, value: 9.5 },
  immediate: true,
}
const args = ['--instance', 'i', '--container', 'c', '--task-id', 't', '--shop-name', 'Store']
test('expose bounded draft operations only', () => {
  for (const op of commands) assert.ok(capabilities().commandContracts['listing ' + op])
  for (const op of ['publish', 'delete', 'submit', 'save'])
    assert.throws(() => parse(['listing', op, ...args, '--plan', 'x']))
  assert.equal(parse(['listing', 'save', ...args, '--plan', 'x', '--yes']).command, 'listing save')
  assert.throws(() => parse(['listing', 'inspect', '--yes']))
  assert.doesNotMatch(form.toString(), /提交宝贝信息/)
})
test('minimum across all rows, regardless of order and stock', () => {
  assert.equal(p.min, 4.19)
  assert.equal(p.total, 16)
  assert.equal(validate({ ...p, skus: [{ ...skus[1], stock: 0 }, skus[0]] }).min, 4.19)
  for (const changed of [
    { price: 0 },
    { price: 1.234 },
    { stock: -1 },
    { stock: 1.2 },
    { code: 'B' },
    { model: 'Small' },
  ])
    assert.throws(() => validate({ ...p, skus: [{ ...skus[0], ...changed }, skus[1]] }))
})
test('required state and active default discount, not placeholder', () => {
  assert.deepEqual(audit(p, s), [])
  for (const change of [
    { blank: ['required'] },
    { discount: { enabled: false, two: true, value: 9.5 } },
    { price: 5.8 },
    { total: 0 },
    { rows: [] },
    { immediate: false },
    { title: 'different' },
    { attributes: {} },
    { detail: [] },
  ])
    assert.equal(canSave({ list: [], count: 0 }, p, { ...s, ...change }), 'incomplete')
})
test('full or matching draft blocks save even with a complete page', async () => {
  for (const [count, list, status] of [
    [10, [], 'full'],
    [1, [{ name: title }], 'existing'],
  ]) {
    const seen = []
    const result = await execute(
      {
        evaluate: (_, v) => {
          seen.push(v.action)
          return v.action === 'inspect' ? s : { list, count }
        },
      },
      'save',
      {},
      {
        ...p,
        materialIds: {
          square: p.square,
          portrait: p.portrait,
          detail: p.detail,
          sku: { A: 'large.jpg', B: 'small.jpg' },
        },
      },
    )
    assert.equal(result.status, status)
    assert.deepEqual(seen, ['inspect', 'drafts'])
  }
})
test('save reads list first, clicks once, then verifies a new matching draft', async () => {
  const calls = []
  let count = 0
  const result = await execute(
    {
      evaluate: (_, v) => {
        calls.push(v.action)
        if (v.action === 'inspect') return s
        if (v.action === 'drafts')
          return count++ ? { count: 1, list: [{ name: title, id: 8 }] } : { count: 0, list: [] }
        if (v.action === 'save') return { full: false }
      },
    },
    'save',
    {},
    {
      ...p,
      materialIds: {
        square: p.square,
        portrait: p.portrait,
        detail: p.detail,
        sku: { A: 'large.jpg', B: 'small.jpg' },
      },
    },
  )
  assert.deepEqual(calls, ['inspect', 'drafts', 'inspect', 'save', 'drafts'])
  assert.deepEqual(result, { status: 'saved', draftId: '8' })
})
test('wrong material cannot pass with correct count', () => {
  const bad = {
    ...p,
    materialIds: {
      square: ['wrong'],
      portrait: p.portrait,
      detail: p.detail,
      sku: { A: 'small.jpg', B: 'large.jpg' },
    },
  }
  assert.deepEqual(audit(bad, s), ['order square', 'image A', 'image B'])
})
test('only one new matching id confirms save', () => {
  const a = { id: '1', name: title },
    b = { ...a, id: '2' }
  assert.equal(outcome([a], [a, b], title).draftId, '2')
  for (const after of [[], [a], [{ id: 3, name: 'other' }], [a, b, { ...b, id: '3' }]])
    assert.equal(outcome([a], after, title).status, 'unknown')
})
test('account, selected tab, task and active control must match', () => {
  const targetId = '1'.repeat(32),
    o = { instance: 'i', 'task-id': 't', container: 'c' }
  const d = {
    taskId: 't',
    containerId: 'c',
    instance: { id: 'i' },
    targetId,
    tabOpen: true,
    tabId: 1,
    tabs: [{ selected: true, targetId, tabId: 1 }],
    state: 'agent',
    panelState: 'running',
  }
  owned(d, o)
  for (const x of [
    { tabOpen: false },
    { containerId: 'd' },
    { taskId: 'other' },
    { state: 'human' },
    { busy: true },
    { tabId: 2 },
    { targetId: '2'.repeat(32) },
  ])
    assert.throws(() => owned({ ...d, ...x }, o))
})
test('read only sales rows from illustrated workbook', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'listing-test-')),
    wb = new Excel.Workbook(),
    ws = wb.addWorksheet('SKU')
  ws.addRow(['型号', '款式', '库存', '上架价格', '规格编码'])
  for (const r of skus) ws.addRow([r.model, 'sample', r.stock, r.price, r.code])
  ws.addImage(
    wb.addImage({
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
        'base64',
      ),
      extension: 'png',
    }),
    'F2:F3',
  )
  wb.addWorksheet('cost').addRow(['internal'])
  fs.writeFileSync(path.join(dir, 's.xlsx'), await wb.xlsx.writeBuffer(), { flag: 'wx' })
  const f = path.join(dir, 'plan.json')
  fs.writeFileSync(f, JSON.stringify({ ...p, workbook: 's.xlsx', images: { A: 'a.jpg', B: 'b.jpg' } }), {
    flag: 'wx',
  })
  assert.equal((await readPlan(f)).total, 16)
})
