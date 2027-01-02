import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync, execFileSync } from 'node:child_process'
import { imageSize } from 'image-size'
import { parse } from '../lib/cli.mjs'
import { attempt, review } from '../lib/actions/douyin/video.mjs'
import { hash, preflight } from '../lib/actions/douyin/plan.mjs'
import { parsePage, match } from '../lib/actions/douyin/works.mjs'
const cmd = (op, ...args) => parse(['douyin', 'video', op, ...args])
const pin = ['--instance', randomUUID(), '--container', randomUUID(), '--account-id', 'demo']
test('no cover tells the agent to create one; duplicate cover and missing status target fail closed', () => {
  assert.throws(() => cmd('preflight'), { code: 'DOUYIN_COVER_REQUIRED' })
  assert.throws(() => cmd('preflight', '--cover', 'a', '--cover', 'b'), /Duplicate/)
  assert.throws(() => cmd('submit', ...pin, '--preparation', randomUUID()), /confirm/)
  assert.throws(() => cmd('status', ...pin), /item-id/)
  assert.throws(() => cmd('list', ...pin, '--video', 'f'), /not supported/)
  assert.equal(cmd('status', ...pin, '--item-id', '9999999999999999999').command, 'douyin video status')
})
test('work data retains decimal IDs, raw rates, empty metrics and review flags', () => {
  const p =
    '{"status_code":0,"total":1,"items":[{"id":9999999999999999999,"user_id":"42","metrics":{"view_count":"0","completion_rate":""}}],"aweme_list":[{"aweme_id":"9999999999999999999","author":{"uid":"42","unique_id":"demo"},"status":{"in_reviewing":true}}]}'
  const [r] = parsePage(p, 'demo').rows
  assert.equal(r.id, '9999999999999999999')
  assert.equal(r.metrics.view_count, '0')
  assert.equal(r.metrics.completion_rate, '')
  assert.equal(r.status.in_reviewing, true)
  assert.throws(() => parsePage(p, 'other'), { code: 'DOUYIN_ACCOUNT_MISMATCH' })
  assert.throws(() => parsePage('{}', 'demo'), { code: 'DOUYIN_LIST_CHANGED' })
})
test('reconciliation retains ambiguous matches and rejects old posts', () => {
  const r = { createdAt: 500, description: 'Title  text' }
  assert.equal(match([r, r, { ...r, createdAt: 1 }], { since: 450, full: hash('Title text') }).length, 2)
})
const data = { binding: { taskId: randomUUID() }, key: randomUUID(), digest: 'd', appearance: hash(['x']) }
const state = { checks: { title: true, covers: true }, evidence: ['x'] }
const dir = (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-video-'))
  t.after(() => fs.rmSync(d, { recursive: true, force: true }))
  return d
}
test('confirmation tied to task and rendered media', () => {
  assert.equal(review(data, state).ready, true)
  assert.equal(review(data, { ...state, evidence: ['other'] }).ready, false)
  assert.equal(review(data, { ...state, checks: { covers: false } }).ready, false)
  assert.notEqual(review(data, state).confirm, review({ ...data, key: 'new' }, state).confirm)
})
for (const lost of [true, false])
  test('one submission attempt even with lost reply = ' + lost, async (t) => {
    const d = dir(t)
    let calls = 0
    const ctx = {
      evaluate: async (fn, arg) => {
        if (arg?.op === 'verify') return state
        if (arg?.op === 'submit') {
          calls++
          if (lost) throw Error()
          return true
        }
        return 'acknowledged'
      },
    }
    const send = () => attempt(d, data, ctx, review(data, state).confirm)
    await assert.rejects(attempt(d, data, ctx, 'bad'), { code: 'DOUYIN_FORM_CHANGED' })
    if (lost) await assert.rejects(send(), { code: 'DOUYIN_SUBMISSION_UNKNOWN' })
    else assert.equal((await send()).submission, 'acknowledged')
    await assert.rejects(send(), { code: 'DOUYIN_ALREADY_ATTEMPTED' })
    assert.equal(calls, 1)
  })
test('one vertical cover produces a horizontal preview and immutable digest', async (t) => {
  if (['ffprobe', 'ffmpeg'].some((cmd) => spawnSync(cmd, ['-version']).status !== 0))
    return t.skip('needs local FFmpeg')
  const d = dir(t)
  const old = process.env.HOME
  process.env.HOME = d
  t.after(() => {
    process.env.HOME = old
  })
  const video = path.join(d, 'sample.mp4'),
    cover = path.join(d, 'cover.png'),
    file = path.join(d, 'description.txt')
  for (const dest of [video, cover]) {
    assert.equal(fs.existsSync(dest), false)
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-n',
      '-f',
      'lavfi',
      '-i',
      'color=blue:s=600x800',
      '-frames:v',
      '1',
      dest,
    ])
  }
  assert.equal(fs.existsSync(file), false)
  fs.writeFileSync(file, 'hello', { flag: 'wx' })
  const o = {
    title: 'Example',
    'description-file': file,
    video,
    cover,
    visibility: 'public',
    declaration: 'ai-generated',
  }
  const result = await preflight(o)
  const img = imageSize(fs.readFileSync(result.previews.horizontal))
  assert.equal(img.width, 600)
  assert.equal(img.height, 450)
  assert.notEqual((await preflight({ ...o, title: 'Other' }, false)).digest, result.digest)
  await assert.rejects(preflight({ ...o, cover: result.previews.horizontal }), /3:4/)
})
