import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Excel from '@excel.js/exceljs'
import { parse } from '../lib/cli.mjs'
import { prepare } from '../lib/actions/qianniu/batch-input.mjs'
import { runBatch } from '../lib/actions/qianniu/batch.mjs'
import { request, resolve, compose } from '../lib/actions/qianniu/draft-api.mjs'

function temp(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'listing-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  return (f, data) => {
    const target = path.join(root, f)
    assert(!fs.existsSync(target))
    if (data !== undefined) {
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, data, { flag: 'wx' })
    }
    return target
  }
}
test('only an explicit digest + yes can save a batch', () => {
  const args = [
    'listing',
    'batch',
    '--container',
    'c',
    '--shop-name',
    's',
    '--instance',
    'i',
    '--task-id',
    't',
    '--plan',
    'p',
  ]
  assert.equal(parse(args).command, 'listing batch')
  for (const extra of [['--yes'], ['--digest', 'a'.repeat(64)], ['--publish'], ['--item-id', '55']])
    assert.throws(() => parse([...args, ...extra]))
  assert.ok(parse([...args, '--yes', '--digest', 'a'.repeat(64)]).options.yes)
})
test('official two tables join text keys, image names, minimum and stock', async (t) => {
  const file = temp(t)
  const wb = new Excel.Workbook(),
    a = wb.addWorksheet('商品信息'),
    b = wb.addWorksheet('规格信息')
  a.addRow(['商品编号', '宝贝标题', '一口价', '总库存', '类目', '外套材质'])
  b.addRow(['商品编号', '价格', '数量', '颜色分类', '商家编码'])
  for (const key of ['001', '002']) {
    a.addRow([key, '样品' + key, 20, 12, '家居>抱枕', '毛绒'])
    b.addRow([key, 20, 12, '蓝', 'SKU' + key])
    for (const name of ['主图/1', '3比4主图/1', '详情图/1', 'SKU图/蓝']) {
      const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000320000003200806000000', 'hex')
      if (name.startsWith('3')) png.writeUInt32BE(600, 16)
      file(key + '/' + name + '.png', png)
    }
  }
  async function load(id) {
    await wb.xlsx.writeFile(file(id + '.xlsx'))
    return prepare(file(id + '.json', JSON.stringify({ catId: '123', workbook: id + '.xlsx' })))
  }
  const items = await load('good')
  assert.deepEqual(
    items.map((x) => x.key),
    ['001', '002'],
  )
  assert.equal(items[1].p.labels.外套材质, '毛绒')
  assert.equal(items[0].p.skus[0].code, 'SKU001')
  a.getCell('D2').value = 13
  await assert.rejects(load('bad'), /stock/)
  a.getCell('D2').value = 12
  b.getCell('E3').value = 'SKU001'
  await assert.rejects(load('duplicate'), /duplicate code/)
  b.getCell('D3').value = '红'
  await assert.rejects(load('missing'), /image/)
})
const products = ['one', 'two'].map((key) => ({
  key,
  identity: key,
  catId: '1',
  media: new Map(),
  p: { title: key, skus: [] },
}))
function fixture(t) {
  const o = { plan: temp(t)('plan.json', '{}'), container: 'C', 'shop-name': 'S' }
  const calls = []
  const ops = {
    render: async (_, x) => ({ id: x.key }),
    save: async (_, x) => {
      calls.push(x.key)
      return { id: String(calls.length) }
    },
    verify: async () => [],
  }
  const run = (opts = o, items = products) => runBatch(opts, items, {}, ops)
  return { run, o, calls, ops }
}
test('review, stop on failed verification, resume by ID, then skip both', async (t) => {
  const { run, o, calls, ops } = fixture(t)
  const { digest } = await run()
  assert.deepEqual(calls, [])
  const write = { ...o, yes: true, digest }
  await assert.rejects(run({ ...write, container: 'other' }), /changed/)
  ops.verify = async () => ['sku']
  const first = await run(write)
  assert.equal(first.ok, false)
  assert.deepEqual(
    first.rows.map((r) => r.status),
    ['unverified', 'unstarted'],
  )
  ops.verify = async () => []
  assert.deepEqual(
    (await run(write)).rows.map((r) => r.status),
    ['verified', 'verified'],
  )
  assert.deepEqual(
    (await run(write)).rows.map((r) => r.status),
    ['skipped', 'skipped'],
  )
  assert.deepEqual(calls, ['one', 'two'])
})
test('unknown creation is never replayed', async (t) => {
  const { run, o, calls, ops } = fixture(t)
  const one = products.slice(0, 1)
  const write = { ...o, yes: true, digest: (await run(o, one)).digest }
  ops.save = async () => {
    calls.push('attempt')
    throw Error('lost')
  }
  for (let i = 0; i < 2; i++) assert.equal((await run(write, one)).rows[0].status, 'blocked')
  assert.equal(calls.length, 1)
})
test('all category checks precede uploads', async (t) => {
  const { run, o, ops, calls } = fixture(t)
  const digest = (await run()).digest
  ops.render = async () => ({ id: '1' })
  await assert.rejects(run({ ...o, digest, yes: true }), /Repeated/)
  assert.deepEqual(calls, [])
})
test('only blank category forms and new draft transport', async (t) => {
  const body = {
    id: 101,
    category: { categorySelect: { leaf: true, id: 1, path: ['A'] } },
    descRepublicOfSell: { descPageCommitParam: {} },
  }
  const schema = { body, fields: [], color: 'newColorSelect' }
  const p = {
    category: 'A',
    attributes: {},
    title: 'T',
    min: 4,
    total: 2,
    skus: [{ model: 'M', image: 'a', price: 4, stock: 2, code: 'C' }],
    square: ['a'],
    portrait: ['a'],
    detail: ['a'],
  }
  const item = { catId: '1', p }
  assert.throws(() => resolve(item, { ...schema, body: { ...body, itemId: 2 } }))
  const draft = compose(
    resolve(item, schema),
    p,
    new Map([['a', { url: 'https://example.org/a.jpg', width: 800, height: 800 }]]),
  )
  assert.equal(draft.sku[0].skuOuterId, 'C')
  assert.equal(draft.quantity, 2)
  const calls = []
  globalThis.location = new URL('https://item.upload.taobao.com/sell/ai/category.htm')
  t.after(() => delete globalThis.location)
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const j = JSON.parse(opts.body)
    calls.push(j.apiType)
    if (j.apiType === 'publish') assert.equal(j.arguments.jsonBody, undefined)
    return Response.json({ success: true, dbDraftId: 7 })
  })
  for (const step of ['schema', 'draft', 'submit', 'publish', 'delete'])
    await request({ step, catId: '1', draft })
  assert.deepEqual(calls, ['publish', 'addDraft'])
})

test('duplicate Excel labels require explicit IDs and still check the option', () => {
  const body = {
    id: 101,
    category: { categorySelect: { leaf: true, id: 1, path: ['A'] } },
    descRepublicOfSell: { descPageCommitParam: {} },
  }
  const fields = ['1', '2'].map((n) => ({
    label: '空间',
    name: 'p-' + n,
    uiType: 'checkbox',
    required: n === '2',
    dataSource: [{ value: 3, text: '卧室' }],
  }))
  const schema = { body, fields, color: 'newColorSelect' }
  const item = { key: '001', catId: '1', p: { category: 'A', min: 5, labels: { 空间: '卧室' } } }
  assert.throws(() => resolve(item, schema), /attribute/)
  item.p.attributeIds = { 空间: '2' }
  assert.deepEqual(resolve(item, schema).catProp, { 'p-2': [{ value: 3, text: '卧室' }] })
  item.p.labels.空间 = '未知'
  assert.throws(() => resolve(item, schema), /attribute/)
})
