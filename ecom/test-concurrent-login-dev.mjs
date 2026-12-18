// Copyright 2026 Ecom Authors. MPL-2.0.
// macOS Dev regression test. Requires playwright-core, openssl and ecom-cli.
// Pass --menu to exercise the native tab strip when prompted.
// All origins resolve to a loopback fixture in a fresh, disposable profile.
import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { createHash, createPublicKey } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:https'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { once } from 'node:events'

import { createServer as tcp } from 'node:net'

import { promisify } from 'node:util'
import { setTimeout as wait } from 'node:timers/promises'
const { chromium } = createRequire(import.meta.url)('playwright-core')
const pem = execFileSync('openssl', [
  'req',
  '-x509',
  '-newkey',
  'ec',
  '-pkeyopt',
  'ec_paramgen_curve:prime256v1',
  '-nodes',
  '-days',
  '1',
  '-subj',
  '/CN=localhost',
  '-keyout',
  '-',
  '-out',
  '-',
])
const pin = createHash('sha256')
  .update(createPublicKey(pem).export({ type: 'spki', format: 'der' }))
  .digest('base64')

const run = promisify(execFile)
const probe = tcp().listen(0, '127.0.0.1')
await once(probe, 'listening')
const port = probe.address().port
await new Promise((done) => probe.close(done))
let mode = 'setup',
  events = [],
  signed = false
const server = createServer({ cert: pem, key: pem }, (req, res) => {
  const host = req.headers.host
  if (!['mms.pinduoduo.com', 'login.huice.com'].includes(host)) return res.writeHead(404).end()
  if (req.url === '/janus/api/checkLogin') {
    const account = /fixture=(PDD-[A-F])/.exec(req.headers.cookie || '')?.[1]
    events.push('check:' + account + ':' + signed)
    return res
      .writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      .end(JSON.stringify({ success: true, result: { login: signed } }))
  }
  if (req.url.startsWith('/hit')) {
    events.push(host.startsWith('login') ? 'wdt-submit' : 'pdd-submit')
    return res.writeHead(204).end()
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
  if (mode === 'setup') return res.end('<main>setup</main>')
  if (host === 'login.huice.com')
    return res.end(
      `<div class="form-container"><input name="merchantId" type="text"><input type="text" placeholder="账号名/手机号"><input type="password" name="password"><div class="agree-cont"><input type="checkbox">我已阅读并同意《隐私政策》《服务协议》</div><button class="login-submit-account" onclick="fetch('/hit')">登录</button></div>`,
    )
  if (!req.url.startsWith('/login/')) return res.end()
  if (signed) return res.end('<main>Signed in</main>')
  events.push('form')
  return res.end(
    `<main><input value="offline"><input type="password" value="dummy"><button onclick="fetch('/hit').then(() => document.querySelector('main').innerText='Submitted')">登录</button></main>`,
  )
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
server.unref()
const profile = mkdtempSync(resolve('.brave-build/race-test-'))
console.log('Offline fixture profile', profile)
// Keep native focus and visibility. Playwright's default focus emulation
// makes a background login tab appear visible even after switching away.
const child = spawn(
  resolve('.brave-build/mac-dev/Ecom Dev.app/Contents/MacOS/Ecom Dev'),
  [
    '--user-data-dir=' + profile,
    '--remote-debugging-port=' + port,
    '--no-first-run',
    '--no-default-browser-check',
    '--no-proxy-server',
    '--host-resolver-rules=MAP * 127.0.0.1:' + server.address().port,
    '--ignore-certificate-errors-spki-list=' + pin,
    '--disable-background-networking',
  ],
  { stdio: 'ignore' },
)
const exited = once(child, 'exit')
let browser
try {
  await wait(1600)
  browser = await chromium.connectOverCDP('http://127.0.0.1:' + port, { noDefaults: true })
  const [context] = browser.contexts()
  context.setDefaultTimeout(6000)
  const page = await context.newPage()
  await page.goto('ecom://shops/')

  for (const [platform, name] of [
    ['pinduoduo', 'PDD-A'],
    ...['B', 'C', 'D', 'E', 'F'].map((x) => ['pinduoduo', 'PDD-' + x]),
    ['wangdiantong', 'WDT'],
    ['wangdiantong', 'OtherERP'],
  ]) {
    if (process.argv.includes('--menu') && name !== 'PDD-A') continue
    await page.bringToFront()
    await page.click('#add')
    await page.selectOption('#platform', platform, { force: true })
    await page.fill('#shop-name', name)
    if (platform === 'wangdiantong') {
      await page.fill('#create-credential-seller-account', 'shop')
      await page.selectOption('#create-wdt-login', 'on')
    }
    await page.fill('#create-credential-username', 'offline')
    await page.fill('#create-credential-password', 'dummy')
    const next = context.waitForEvent('page')
    await page.evaluate(() => document.querySelector('#create-form').requestSubmit())
    const account = await next
    await account.waitForSelector('main')
    await account.evaluate((id) => {
      localStorage.setItem('fixture', id)
      document.cookie = 'fixture=' + id + '; Secure; Path=/; SameSite=None'
    }, name)
    await account.close()
  }
  const open = async (name) => {
    await page.bringToFront()
    const next = context.waitForEvent('page')
    await page.locator('tbody tr').filter({ hasText: name }).locator('button.open').click()
    return await next
  }
  const ensure = async (name) => {
    let out = await run(
      'ecom-cli',
      ['session', 'ensure', '--profile', profile, '--container', name, '--json'],
      { timeout: 65000 },
    ).catch((e) => e)
    const r = JSON.parse(out.stdout || out.stderr)
    return [name, r.error?.code || r.status, r.loginClick, r.reused]
  }
  const until = async (kind, n = 1) => {
    for (let i = 0; i < 80 && events.filter((x) => x === kind).length < n; i++) await wait(60)
  }
  const start = (m) => {
    mode = m
    events = []
    signed = false
  }
  const log = (...vals) => console.log(mode, JSON.stringify(vals), events.join(','))

  const count = (kind) => events.filter((x) => x === kind).length
  const expectCount = (kind, n) => assert.equal(count(kind), n, mode + ': ' + events.join(','))
  const reused = (name, result) =>
    assert.deepEqual(result, [name, 'backend-page', 'not-attempted', true])
  const checkOpen = async (menu, active) => {
    start((menu ? 'Menu' : 'Account management') + (active ? ' signed in' : ' signed out'))
    signed = active
    let tab
    if (menu) {
      await page.bringToFront()
      await page.evaluate((title) => (document.title = title), mode)
      console.log(mode, 'Right-click + > All accounts > PDD-A')
      tab = await context.waitForEvent('page', { timeout: 120000 })
    } else tab = await open('PDD-A')
    await tab.waitForSelector('main')
    assert.equal(tab.url(), 'https://mms.pinduoduo.com/login/?tab=1')
    assert.equal(await tab.evaluate(() => localStorage.getItem('fixture')), 'PDD-A')
    if (!active) {
      await until('pdd-submit')
      expectCount('pdd-submit', 1)
      await wait(650)
    } else assert.equal(await tab.innerText('main'), 'Signed in')
    const cli = ensure('PDD-A')
    await wait(2000)
    signed = true
    const result = await cli
    log(result)
    reused('PDD-A', result)
    if (!active) {
      await tab.reload()
      assert.equal(await tab.innerText('main'), 'Signed in')
    }
    expectCount('pdd-submit', active ? 0 : 1)
    await tab.close()
  }
  await checkOpen(false, false)
  await checkOpen(false, true)
  if (process.argv.includes('--menu')) {
    await checkOpen(true, false)
    await checkOpen(true, true)
  } else {
    start('UI opening before CLI')
    const first = await open('PDD-B')
    const request = ensure('PDD-B')
    await until('pdd-submit')
    await wait(900)
    signed = true
    const result = await request
    log(result)
    // Whichever side obtains the form first, only one may submit.
    assert.equal(result[1], 'backend-page')
    assert.equal(result[2], result[3] ? 'not-attempted' : 'dispatched')
    expectCount('pdd-submit', 1)
    await first.close()

    start('CLI first and independent container')
    const owner = ensure('PDD-C')
    await until('form')
    const same = await open('PDD-C')
    await wait(1500)
    expectCount('pdd-submit', 1)
    await same.close()
    const other = await open('PDD-D')
    await until('pdd-submit', 2)
    await other.close()
    signed = true
    const receipt = await owner
    log(receipt)
    assert.deepEqual(receipt, ['PDD-C', 'backend-page', 'dispatched', false])
    expectCount('pdd-submit', 2)

    start('two CLI processes')
    const cli = ensure('PDD-E')
    await until('form')
    const follower = ensure('PDD-E')
    await until('pdd-submit')
    await wait(900)
    signed = true
    const both = await Promise.all([cli, follower])
    log(...both)
    reused('PDD-E', both[1])
    assert.equal(both[0][2], 'dispatched')
    expectCount('check:PDD-E:true', 1)
    expectCount('pdd-submit', 1)

    start('delayed confirmation')
    const pending = await open('PDD-F')
    await until('pdd-submit')
    const second = await open('PDD-F')
    await wait(1300)
    await second.close()
    const blocked = await ensure('PDD-F')
    log(blocked)
    assert.equal(blocked[1], 'SESSION_LOGIN_IN_PROGRESS')
    expectCount('pdd-submit', 1)
    signed = true
    reused('PDD-F', await ensure('PDD-F'))
    expectCount('pdd-submit', 1)
    await pending.close()

    start('WDT CLI handoff first')
    let w = await ensure('WDT')
    await wait(900)
    let wd = await open('WDT')
    await wait(1600)
    log(w)
    assert.equal(w[1], 'manual-login-required')
    expectCount('wdt-submit', 0)
    await wd.close()
    start('WDT UI first')
    wd = await open('OtherERP')
    w = await ensure('OtherERP')
    await wait(1600)
    log(w)
    assert.equal(w[1], 'SESSION_LOGIN_IN_PROGRESS')
    expectCount('wdt-submit', 1)
    await wd.close()
  }
} finally {
  if (browser?.isConnected()) {
    const session = await browser.newBrowserCDPSession()
    await session.send('Browser.close').catch(() => {})
  } else if (child.exitCode === null) {
    child.kill('SIGTERM')
  }
  await exited
  await browser?.close()
  server.close()
  console.log('Removing closed fixture profile', profile)
  rmSync(profile, { recursive: true })
}
