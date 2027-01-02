import test from 'node:test'
import assert from 'node:assert/strict'
import { chooserGuard } from '../lib/actions/qianniu/chooser.mjs'
import { picker, mediaSurface } from '../lib/actions/qianniu/edit-media.mjs'
const event = { frameId: 'media', backendNodeId: 41, mode: 'selectSingle' }
function fixture(fail) {
  const log = []
  const g = chooserGuard(
    async (method, params) => {
      const name = method === 'Page.setInterceptFileChooserDialog' ? (params.enabled ? 'on' : 'off') : method
      log.push(name)
      if (name === fail) throw Error(name)
      if (method === 'DOM.describeNode') return { node: { nodeName: 'INPUT', backendNodeId: 41 } }
      if (method === 'DOM.setFileInputFiles') {
        assert.deepEqual(params.files, ['approved.png'])
        if (fail === 'late') g.opened(event)
      }
    },
    async () => {
      if (fail === 'takeover' && log.includes('DOM.describeNode')) throw Error('takeover')
    },
  )
  const run = (...events) =>
    g.protect(async (assign) => {
      assert.equal(log.at(-1), 'on')
      for (const e of events) g.opened(e)
      await assign('media', 'input', 'approved.png')
    })
  return { log, run, g }
}
test('three paths release interception and consume no stale event', async () => {
  const { run, log } = fixture()
  assert.equal(await run(event), 'intercepted')
  assert.equal(await run(), 'direct')
  assert.equal(await run({ ...event, mode: 'selectMultiple' }), 'intercepted')
  assert.equal(log.filter((x) => x === 'off').length, 3)
})
for (const [label, events] of Object.entries({
  wrongFrame: [{ ...event, frameId: 'elsewhere' }],
  wrongNode: [{ ...event, backendNodeId: 42 }],
  repeated: [event, event],
  unknownMode: [{ ...event, mode: 'other' }],
})) {
  test(label + ' stops before file transfer', async () => {
    const { run, log } = fixture()
    await assert.rejects(run(...events))
    assert.equal(log.at(-1), 'off')
    assert(!log.includes('DOM.setFileInputFiles'))
  })
}
for (const name of ['on', 'takeover', 'DOM.describeNode', 'DOM.setFileInputFiles', 'late', 'off']) {
  test('release on ' + name, async () => {
    const { run, log } = fixture(name)
    await assert.rejects(run(event))
    assert.equal(log.at(-1), 'off')
    assert(log.filter((x) => x === 'DOM.setFileInputFiles').length <= 1)
    if (['takeover', 'on'].includes(name)) assert(!log.includes('DOM.setFileInputFiles'))
  })
}
test('direct SKU input avoids native click, rejects ambiguity', async (t) => {
  let inputs = [{ files: [] }]
  globalThis.document = {
    body: { innerText: '' },
    querySelectorAll: (s) => {
      assert.equal(s, 'input[type=file]')
      return inputs
    },
  }
  t.after(() => delete globalThis.document)
  assert.equal(await picker({ step: 'local' }), true)
  inputs.push({ files: [] })
  assert.equal(await picker({ step: 'local' }), false)
})
test('visible picker or mask blocks handoff, preview is a separate state', (t) => {
  let frames = [],
    masks = []
  globalThis.document = { querySelectorAll: (s) => (s === 'iframe' ? frames : masks) }
  globalThis.getComputedStyle = () => ({ visibility: 'visible' })
  t.after(() => {
    delete globalThis.document
    delete globalThis.getComputedStyle
  })
  const el = { getClientRects: () => [{}] }
  assert.equal(mediaSurface({}), 'clear')
  masks.push(el)
  assert.equal(mediaSurface({}), 'inspect')
  frames.push({ ...el, src: 'https://agi.taobao.com/starworks/sellingPointImage' })
  assert.equal(mediaSurface({ preview: true }), 'preview')
  frames.push({ ...el, src: 'https://market.m.taobao.com/app/crs-qn/sucai-selector-ng/index' })
  assert.equal(mediaSurface({ preview: true }), 'inspect')
})
