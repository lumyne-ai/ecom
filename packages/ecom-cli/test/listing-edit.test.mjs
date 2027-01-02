import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { parse } from '../lib/cli.mjs'
import { parseEdit } from '../lib/actions/qianniu/edit.mjs'
import { editForm } from '../lib/actions/qianniu/edit-form.mjs'
import { editMedia } from '../lib/actions/qianniu/edit-media.mjs'
import { hash } from '../lib/actions/qianniu/batch-input.mjs'

const identity = { shop: 'demo', item: '101', category: '501' },
  o = { 'shop-name': 'demo', 'item-id': '101' }
const title = {
  id: 't',
  target: { field: 'shopping_title' },
  old: '',
  value: '示例商品标题文字十个',
  action: 'accept',
}
const review = { revision: 1, version: 'a'.repeat(64), identity, operations: [title] }
test('edit CLI requires exact scope and digest for writes', () => {
  const base = [
    'listing',
    'edit',
    '--plan',
    'ops.json',
    '--task-id',
    't',
    '--instance',
    'i',
    '--container',
    'c',
    '--shop-name',
    'demo',
  ]
  assert.throws(() => parse(base))
  const full = [...base, '--item-id', '101']
  assert.equal(parse(full).command, 'listing edit')
  for (const extra of [['--yes'], ['--publish'], ['--digest', 'a'.repeat(64)]])
    assert.throws(() => parse([...full, ...extra]))
  assert.ok(parse([...full, '--yes', '--digest', 'a'.repeat(64)]).options.yes)
})
test('reject stale scope, hidden actions, duplicate targets and invalid titles', () => {
  assert.equal(parseEdit(review, o).plain.length, 1)
  for (const change of [{ shop: 'other' }, { item: '202' }])
    assert.throws(() => parseEdit({ ...review, identity: { ...identity, ...change } }, o))
  for (const change of [
    { action: 'keep' },
    { value: '短标题' },
    { target: { field: 'skuPrice' } },
    { target: { field: 'submit' } },
    { target: { field: 'skuTitle', sku: '123' } },
  ])
    assert.throws(() => parseEdit({ ...review, operations: [{ ...title, ...change }] }, o))
  assert.throws(() => parseEdit({ ...review, operations: [title, { ...title, id: 't2' }] }, o))
})
function page(t) {
  let model = '',
    typed = 0
  const input = {
    value: '',
    getClientRects: () => [1],
    maxLength: 30,
    focus() {},
    select() {},
    blur() {
      model = this.value
    },
  }
  const sku = { skuId: 5, skuPrice: '1', skuStock: 9, props: [{ text: 'sample' }] }
  const props = (k) =>
    ({
      category: { value: { categorySelect: { id: 501 } } },
      sku: { value: [sku] },
      shopping_title: { value: model },
    })[k]
  globalThis.window = { __SELL_STATE__: { getState: () => ({ getComponentProps: props }) } }
  globalThis.location = { href: 'https://item.upload.taobao.com/sell/v2/publish.htm?itemId=101' }
  globalThis.document = {
    body: { innerText: 'demo\n错误\n(0)' },
    hasFocus: () => true,
    querySelector: () => input,
    querySelectorAll: () => [],
    execCommand: (cmd, _, v) => {
      assert.equal(cmd, 'insertText')
      typed++
      input.value = v
      return true
    },
  }
  t.after(() => {
    delete globalThis.window
    delete globalThis.document
    delete globalThis.location
  })
  return () => typed
}
test('preview has no writes, fill once, compare model on resume', async (t) => {
  const count = page(t)
  assert.equal((await editForm(review)).results[0].status, 'ready')
  assert.equal(count(), 0)
  const filled = await editForm({ ...review, apply: true })
  assert.equal(filled.results[0].status, 'filled')
  assert.equal((await editForm({ ...review, apply: true })).results[0].status, 'matched')
  assert.equal(
    (await editForm({ ...review, apply: true, operations: [{ ...title, value: '不应覆盖这个原值标题' }] }))
      .ok,
    false,
  )
  assert.equal(count(), 1)
})
test('wrong SKU or draft URL blocks all input', async (t) => {
  const count = page(t)
  const bad = { ...title, target: { field: 'skuTitle', name: 'sample', sku: '7' } }
  assert.equal((await editForm({ ...review, operations: [title, bad], apply: true })).ok, false)
  globalThis.location.href += '&dbDraftId=9'
  assert.equal((await editForm({ ...review, apply: true })).ok, false)
  assert.equal(count(), 0)
})
test('occupied media is never replaced, uncertain upload cannot replay', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ecom-edits-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const file = path.join(root, 'a.png')
  assert(!fs.existsSync(file))
  fs.writeFileSync(file, 'demo', { flag: 'wx' })
  const op = {
    id: 'a',
    hash: hash('demo'),
    target: { field: 'skuPicture', sku: '1', name: 'A' },
    value: 'a.png',
    action: 'accept',
    old: '',
  }
  let value = 'other',
    attempts = 0
  const run = () =>
    editMedia(
      {
        attachFile: async (_field, _file, prepare) => prepare(),
        evaluate: async (_, arg) => {
          if (arg.step === 'read') return { value }
          attempts++
          throw Error('stopped')
        },
      },
      review,
      [op],
      [file],
      { plan: path.join(root, 'plan.json'), container: 'c' },
      true,
    )
  assert.equal((await run()).rows[0].status, 'occupied')
  op.mediaId = 'other'
  assert.equal((await run()).rows[0].status, 'matched')
  delete op.mediaId
  value = ''
  assert.equal((await run()).rows[0].status, 'inspect')
  assert.equal((await run()).rows[0].status, 'blocked')
  assert.equal(attempts, 1)
})
