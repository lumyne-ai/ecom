// macOS Dev only. All traffic goes to a local TLS fixture in a disposable profile.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID, X509Certificate } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { nativeCall } from './cli.mjs'
import { macosDevExecutables } from './build-dev.mjs'

const baseline = process.argv.includes('--baseline')
const business = process.argv.includes('--business')
const count = baseline ? 36 : 108
const profile = mkdtempSync(join(tmpdir(), 'ecom-api-'))
const exe = macosDevExecutables(fileURLToPath(new URL('../', import.meta.url)))[0]
const key = join(profile, 'fixture.key')
assert(!existsSync(key))
const cert = execFileSync(
  'openssl',
  [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-keyout',
    key,
    '-subj',
    '/CN=127.0.0.1',
    '-days',
    '1',
  ],
  { stdio: ['ignore', 'pipe', 'ignore'] },
)
const spki = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' })
const pin = createHash('sha256').update(spki).digest('base64')
let hits = 0
let verify = false
let verifiedPage
const challengeLoaded = new Promise((resolve) => {
  verifiedPage = resolve
})
const server = createServer({ cert, key: readFileSync(key) }, async (req, res) => {
  if (req.url === '/verify') verifiedPage()
  if (req.url === '/favicon.ico') return res.writeHead(204).end()
  hits++
  if (req.url === '/timeout') return
  if (req.url === '/slow') await delay(1200)
  if (req.url === '/auth') res.statusCode = 401
  if (req.url === '/limit') res.statusCode = 429
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Set-Cookie', 'fixture=' + req.url.slice(1) + '; Secure; Path=/')
  res.end(
    JSON.stringify(
      verify && req.method === 'POST'
        ? { verifyUrl: origin + '/verify' }
        : { path: req.url, prior: req.headers.cookie || '' },
    ),
  )
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = business ? 'https://sycm.taobao.com' : 'https://127.0.0.1:' + server.address().port
// The compiled report route requires its original origin. Resolve only to
// the fixture, reject other names and disable system proxy discovery.
const network = business
  ? [
      '--no-proxy-server',
      '--host-resolver-rules=MAP sycm.taobao.com 127.0.0.1:'
        + server.address().port
        + ', MAP * ~NOTFOUND',
    ]
  : ['--ecom-native-cli-origin=' + origin]
const child = spawn(
  exe,
  [
    '--user-data-dir=' + profile,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--use-mock-keychain',
    '--start-minimized',
    '--ignore-certificate-errors-spki-list=' + pin,
    ...network,
    'about:blank',
  ],
  { stdio: 'ignore' },
)
const exited = once(child, 'exit')
const call = (method, args = {}) => nativeCall(profile, { method, ...args })
const list = async () => (await call('task.list', { includeFailed: true })).tasks
function sample() {
  const lines = execFileSync('ps', ['-axo', 'pid=,ppid=,rss=,comm='], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter(([pid, ppid]) => +pid === child.pid || +ppid === child.pid)
  return {
    renderers: lines.filter((row) => row.join(' ').includes('(Renderer)')).length,
    rssMiB: Math.round(lines.reduce((sum, row) => sum + Number(row[2]), 0) / 1024),
  }
}
try {
  const endpoint = join(profile, 'Default/.ecom-native-cli/endpoint.json')
  for (let i = 0; i < 200 && !existsSync(endpoint) && child.exitCode === null; i++) await delay(100)
  assert.equal(JSON.parse(readFileSync(endpoint)).pid, child.pid)
  const ids = []
  for (const name of ['A', 'B'])
    ids.push(
      (
        await call(
          'shops.create',
          business
            ? { name, platform: 'taobao' }
            : {
                name,
                platform: 'custom',
                customPlatformName: 'Fixture ' + name,
                entryUrl: 'https://example.invalid/',
              },
        )
      ).createdContainerId,
    )
  assert.ok(ids[0] && ids[1] && ids[0] !== ids[1])
  const get = (path, i = 0) => call('session.get', { containerId: ids[i], url: origin + '/' + path })
  const fields = (i) =>
    call('sycm.item-overall.report', {
      containerId: ids[i],
      action: 'fields',
      params: { dims: { is_online: ['Y'] }, dateType: 'day' },
    })
  if (business) {
    await get('probe')
    assert.equal(hits, 1)
    hits = 0
  }
  await delay(1500)
  const start = sample(),
    samples = [],
    times = []
  let last
  for (let i = 0; i < count; i++) {
    const t = performance.now()
    last = await (business ? fields(i % 2) : get(i, i % 2))
    times.push(performance.now() - t)
    if (business) assert.match(last.data.path, /getIndicatorListByDimsAndDevice/)
    else {
      assert.equal(last.data.path, '/' + i)
      assert.equal(last.data.prior, i < 2 ? '' : 'fixture=' + (i - 2))
    }
    if ((i + 1) % 6 === 0) {
      const current = sample()
      samples.push(current)
      assert(current.renderers <= start.renderers + (baseline ? 40 : 4))
    }
  }
  assert.equal(hits, count)
  const tasks = await list()
  await delay(2000)
  times.sort((a, b) => a - b)
  console.log({
    count,
    start,
    peakRenderers: Math.max(...samples.map((s) => s.renderers)),
    peakRssMiB: Math.max(...samples.map((s) => s.rssMiB)),
    end: sample(),
    tasks: tasks.length,
    open: tasks.filter((t) => t.tabOpen).length,
    p50: Math.round(times[Math.floor(count * 0.5)]),
    p95: Math.round(times[Math.floor(count * 0.95)]),
    max: Math.round(times.at(-1)),
  })
  if (!baseline) {
    assert.equal(tasks.length, 32)
    assert(tasks.every((t) => !t.tabOpen && t.tabId === null && t.panelState === 'completed'))
    assert(tasks.some((t) => t.taskId === last.taskId))
    const slow = get('slow')
    await delay(350)
    assert((await list()).some((t) => t.panelState === 'running' && !t.tabOpen))
    await slow
    if (process.argv.includes('--timeout')) {
      const t = performance.now()
      const pending = assert.rejects(get('timeout'), { code: 'REQUEST_FAILED', httpStatus: 0 })
      await delay(500)
      const running = (await list()).find((task) => task.panelState === 'running')
      assert(running && !running.tabOpen)
      await get('parallel', 1)
      await pending
      const ms = Math.round(performance.now() - t)
      const failed = await call('task.status', { taskId: running.taskId })
      assert(failed.panelState === 'failed' && !failed.tabOpen)
      console.log({ timeoutMs: ms, afterTimeout: sample() })
    }
    await assert.rejects(get('limit'), { code: 'RATE_LIMITED' })
    assert((await list()).some((t) => !t.tabOpen && t.failureReason.endsWith('RATE_LIMITED')))
    if (business) {
      verify = true
      await assert.rejects(fields(0), { code: 'RISK_VERIFICATION_REQUIRED' })
      await Promise.race([challengeLoaded, delay(5000, false, { ref: false })]).then((v) =>
        assert.notEqual(v, false),
      )
    } else await assert.rejects(get('auth'), { code: 'AUTH_REQUIRED' })
    assert(
      (await list()).some((t) => t.tabOpen && t.panelState === 'waiting' && t.containerId === ids[0]),
    )
    const taskId = randomUUID()
    const page = await call('task.open', { taskId, containerId: ids[1], url: origin + '/page' })
    assert(page.tabOpen && page.targetId)
    await call('task.finish', { taskId })
    assert((await list()).some((t) => t.taskId === taskId && t.tabOpen && t.panelState === 'completed'))
    console.log('Progress, throttling, login and page retention passed')
  }
} finally {
  if (child.exitCode === null) child.kill('SIGTERM')
  await exited
  server.close()
  rmSync(profile, { recursive: true })
}
