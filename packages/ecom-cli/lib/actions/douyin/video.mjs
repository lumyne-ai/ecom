import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fail, exists } from '../../common.mjs'
import { validate, preflight, requireThat, directory, read, save, hash } from './plan.mjs'
import { works, normalize } from './works.mjs'
import { editor } from './editor.mjs'
import { session, waitFor } from './session.mjs'
export { validate }
const pass = (ok, step) => requireThat(ok, 'Inspect original task at ' + step, 'DOUYIN_FORM_CHANGED')
export async function fill(ctx, data, plan) {
  const { call, evaluate, guard } = ctx
  const run = (op) => evaluate(editor, { ...data, op })
  async function click(op) {
    await waitFor(() => run(op), 7500)
    await sleep(400)
  }
  async function upload(op, file) {
    const obj = await waitFor(() => evaluate(editor, { ...data, op }, true))
    const { node } = await call('DOM.describeNode', { objectId: obj })
    pass(node.nodeName === 'INPUT' && node.attributes.includes('file') && (await guard()), op)
    await call('DOM.setFileInputFiles', { backendNodeId: node.backendNodeId, files: [file] })
    await sleep(1200)
  }
  data.nick = await waitFor(() => run('start'))
  await upload('video', plan.video)
  await waitFor(() => run('ready'), 180000)
  pass(await run('empty'), 'nonempty editor')
  for (const [op, text] of [
    ['focusTitle', data.fields.title],
    ['focusBody', data.fields.description],
  ]) {
    pass((await run(op)) && (await guard()), op)
    await call('Input.insertText', { text })
    await sleep(300)
  }
  await run('blur')
  for (const op of ['openDeclaration', 'selectDeclaration', 'confirmDeclaration', 'vertical'])
    await click(op)
  await upload('portraitFile', plan.cover)
  await waitFor(() => run('coverLoaded'))
  await click('horizontal')
  await upload('landscapeFile', plan.previews.horizontal)
  await waitFor(() => run('coverLoaded'))
  await click('finishCover')
  await waitFor(() => run('preview'))
  await waitFor(async () => {
    const v = await run('verify')
    return v?.checks.moderation && v?.checks.covers && v?.checks.upload
  }, 240000)
  pass(await run('watch'), 'watch')
  return run('verify')
}
export function review(data, state) {
  pass(state?.checks && Object.keys(state.checks).length, 'review')
  const ready = Object.values(state.checks).every(Boolean) && data.appearance === hash(state.evidence)
  return {
    ok: true,
    preparation: data.binding.taskId,
    digest: data.digest,
    checks: state.checks,
    ready,
    confirm: ready ? hash([data.binding, data.digest, data.appearance, data.key]) : undefined,
  }
}
export async function attempt(dir, data, ctx, confirm) {
  const state = await ctx.evaluate(editor, { ...data, op: 'verify' })
  const result = review(data, state)
  pass(result.ready && result.confirm === confirm, 'confirmation')
  save(dir, 'attempt', { time: Date.now(), digest: data.digest })
  try {
    const clicked = await ctx.evaluate(editor, { ...data, op: 'submit', expected: state.evidence })
    if (!clicked) throw fail('DOUYIN_FORM_CHANGED', 'Submission blocked by final check')
    const ack = await waitFor(
      () =>
        ctx.evaluate(() =>
          document.body.innerText.includes('发布成功')
            ? 'acknowledged'
            : location.pathname.startsWith('/creator-micro/content/manage')
              ? 'redirected'
              : null,
        ),
      20000,
    )
    save(dir, 'receipt', { time: Date.now(), ack })
    return {
      ok: true,
      preparation: data.binding.taskId,
      submission: ack,
      review: 'unknown',
      next: 'douyin video status',
    }
  } catch {
    throw fail('DOUYIN_SUBMISSION_UNKNOWN', 'Inspect douyin video status before any retry', {
      executed: 'unknown',
    })
  }
}
export async function video(action, o) {
  validate(action, o)
  if (action === 'preflight') return preflight(o)
  if (action === 'status' || action === 'list') return works(o)
  if (action === 'prepare') {
    const local = await preflight(o)
    requireThat(local.digest === o.digest, 'Materials changed since preflight')
    const plan = await preflight(o, false)
    requireThat(plan.digest === o.digest, 'Media changed during preparation')
    return session(o, null, async (ctx) => {
      const dir = directory(ctx.task['task-id'])
      fs.mkdirSync(dir, { mode: 0o700 })
      const data = {
        binding: ctx.binding,
        digest: o.digest,
        key: 'dy' + randomUUID(),
        fields: local.fields,
        since: Math.floor(Date.now() / 1000),
        full: hash(normalize(local.fields.title + ' ' + local.fields.description)),
        body: hash(normalize(local.fields.description)),
      }
      save(dir, 'start', { binding: data.binding, since: data.since, digest: o.digest })
      const state = await fill(ctx, data, { ...plan, previews: local.previews })
      pass(state?.checks, 'readback')
      data.appearance = hash(state.evidence)
      save(dir, 'ready', data)
      return review(data, state)
    })
  }
  const dir = directory(o.preparation),
    data = read(dir, 'ready')
  requireThat(
    data.binding.instance === o.instance
      && data.binding.container === o.container
      && data.binding.account === o['account-id']
      && data.binding.taskId === o.preparation,
    'Wrong preparation identity',
  )
  requireThat(
    !exists(path.join(dir, 'attempt.json')),
    'Check douyin video status before taking further action',
    'DOUYIN_ALREADY_ATTEMPTED',
  )
  return session(o, data.binding, async (ctx) =>
    action === 'submit'
      ? attempt(dir, data, ctx, o.confirm)
      : review(data, await ctx.evaluate(editor, { ...data, op: 'verify' })),
  )
}
