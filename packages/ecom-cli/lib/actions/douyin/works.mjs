import { session, home, waitFor } from './session.mjs'
import { taskCommand } from '../../browser/task.mjs'
import { requireThat, read, directory, hash } from './plan.mjs'
import { setTimeout as wait } from 'node:timers/promises'
export const normalize = (s) =>
  s
    .replace(/[\u200b\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
export function parsePage(text, account) {
  const page = JSON.parse(text, (k, v, c) =>
    typeof v === 'number' && !Number.isSafeInteger(v) && Number.isInteger(v) ? c.source : v,
  )
  requireThat(
    Number(page.status_code) === 0 && Array.isArray(page.items) && Array.isArray(page.aweme_list),
    'Unexpected work list',
    'DOUYIN_LIST_CHANGED',
  )
  const extra = new Map(page.aweme_list.map((a) => [String(a.aweme_id), a]))
  const rows = page.items.map((item) => {
    const id = String(item.id),
      a = extra.get(id)
    requireThat(
      /^\d+$/.test(id)
        && a?.author?.uid
        && String(a.author.uid) === String(item.user_id)
        && [a.author.unique_id, a.author.short_id].some((x) => String(x) === account),
      'Wrong author or missing work identity',
      'DOUYIN_ACCOUNT_MISMATCH',
    )
    const status = a.status ?? {}
    return {
      id,
      description: item.description,
      createdAt: item.create_time,
      review: item.review,
      status,
      visibility: item.visibility,
      type: item.type,
      video: item.video_info,
      metrics: item.metrics,
      metricsUpdatedAt: item.metrics_offline_update_time,
      statistics: a.statistics,
      url: 'https://www.douyin.com/video/' + id,
    }
  })
  return { rows, total: Number(page.total), cursor: String(page.max_cursor), more: !!page.has_more }
}
export function match(rows, receipt) {
  return rows.filter(
    (r) =>
      Number(r.createdAt) >= receipt.since - 5
      && [receipt.full, receipt.body].includes(hash(normalize(r.description ?? ''))),
  )
}
export async function works(o) {
  const account = o['account-id'],
    receipt = o.preparation ? read(directory(o.preparation), 'ready') : null
  if (receipt)
    requireThat(
      receipt.binding.instance === o.instance
        && receipt.binding.container === o.container
        && receipt.binding.account === account,
      'Use original identity',
    )
  const active = new Set(),
    completed = [],
    items = new Map()
  function events(m) {
    const p = m.params
    if (
      m.method === 'Network.responseReceived'
      && p.response.url.split('?')[0] === home + 'janus/douyin/creator/pc/work_list'
      && p.response.status === 200
    )
      active.add(p.requestId)
    if (m.method === 'Network.loadingFinished' && active.delete(p.requestId)) completed.push(p.requestId)
  }
  return session(
    o,
    null,
    async ({ evaluate, call, task }) => {
      await call('Network.enable', { maxResourceBufferSize: 16777216, maxTotalBufferSize: 33554432 })
      await call('Page.navigate', { url: home + 'creator-micro/content/manage' })
      let total = 0,
        stale = 0,
        pages = 0
      await waitFor(() => completed.length)
      const cursors = new Set()
      for (let step = 0; step < 200; step++) {
        const old = items.size
        await wait(550)
        await waitFor(() => evaluate(() => location.pathname.startsWith('/creator-micro/content/manage')))
        while (completed.length) {
          const b = await call('Network.getResponseBody', { requestId: completed.shift() })
          const p = parsePage(b.base64Encoded ? Buffer.from(b.body, 'base64').toString() : b.body, account)
          total = Math.max(total, p.total || 0)
          pages++
          cursors.add(p.cursor)
          for (const row of p.rows) if (!items.has(row.id)) items.set(row.id, row)
        }
        if (total && items.size >= total) break
        if (old === items.size) stale++
        else stale = 0
        if (stale > 6 || (!total && !items.size)) break
        await evaluate(() => {
          const box = [...document.querySelectorAll('[class*="list-scroll"]')].find(
            (x) => x.clientHeight && x.scrollHeight > x.clientHeight,
          )
          if (box) {
            box.scrollTop = box.scrollHeight
            box.dispatchEvent(new Event('scroll'))
          }
        })
      }
      const rows = [...items.values()].sort((a, b) => Number(b.createdAt) - Number(a.createdAt))
      const results = receipt
        ? match(rows, receipt)
        : o['item-id']
          ? rows.filter((r) => r.id === o['item-id'])
          : rows
      const complete = items.size === total && pages > 0
      await taskCommand('task finish', task)
      return {
        ok: true,
        account,
        coverage: { complete, total, unique: rows.length, responses: pages, cursors: cursors.size },
        lookup:
          receipt || o['item-id']
            ? results.length === 1 && complete
              ? 'matched'
              : results.length > 1
                ? 'ambiguous'
                : 'unknown'
            : 'list',
        items: results,
      }
    },
    events,
  )
}
