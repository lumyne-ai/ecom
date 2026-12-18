// Copyright 2026 Ecom Authors. MPL-2.0.
// macOS Dev regression test. Requires playwright-core and openssl.
// All origins resolve to a loopback fixture in a fresh, disposable profile.
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {createHash, createPublicKey} from 'node:crypto';
import {mkdtempSync, rmSync, readFileSync, existsSync} from 'node:fs';
import {createServer} from 'node:https';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {once} from 'node:events';

const {chromium} = createRequire(import.meta.url)('playwright-core');
const pem = execFileSync('openssl', [
  'req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1',
  '-nodes','-days','1','-subj','/CN=localhost','-keyout','-','-out','-',
]);
const pin = createHash('sha256').update(createPublicKey(pem)
    .export({type:'spki',format:'der'})).digest('base64');

let mode, events;
const server = createServer({cert:pem,key:pem}, (req,res) => {
  if (req.headers.host !== 'login.huice.com') return res.writeHead(404).end();
  if (req.url === '/terms' || req.url === '/submit') {
    events.push(req.url);
    return res.writeHead(204).end();
  }
  if (req.url !== '/') return res.writeHead(404).end();
  res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
  if (mode === 'signed-in') return res.end('<main>选择产品线</main>');
  res.end(`<script>location.hash='/'</script>
    <div class="form-container">
      <input name="merchantId" type="text" value="${mode === 'other' ? 'different' : ''}">
      <input type="text" placeholder="账号名/手机号">
      <input type="password" name="password">
      <div class="agree-cont"><input type="checkbox" ${mode === 'checked' ? 'checked' : ''}
        onclick="fetch('/terms');${mode === 'blocked' ? 'return false' : ''}">
        我已阅读并同意《隐私政策》《${mode === 'changed' ? '其他协议' : '服务协议'}》</div>
      <button class="login-submit-account" onclick="fetch('/submit')">登 录</button>
      ${mode === 'challenge' ? '请完成验证' : '验证码登录'}
    </div>`);
});
server.listen(0,'127.0.0.1');
await once(server, 'listening');
server.unref();
const profile = mkdtempSync(resolve('.brave-build/wdt-home-test-'));
console.log('Offline fixture profile', profile);
// Keep native focus and visibility. Playwright's default focus emulation
// makes a background login tab appear visible even after switching away.
const child = spawn(resolve('.brave-build/mac-dev/Ecom Dev.app/Contents/MacOS/Ecom Dev'),
  ['--user-data-dir=' + profile, '--remote-debugging-port=0',
   '--no-first-run','--no-default-browser-check','--no-proxy-server',
   '--host-resolver-rules=MAP * 127.0.0.1:' + server.address().port,
   '--ignore-certificate-errors-spki-list=' + pin,'--disable-background-networking'],
  {stdio:'ignore'});
const exited = once(child, 'exit');
let browser;
try {
  const portFile = resolve(profile, 'DevToolsActivePort');
  for (let n = 0; n < 100 && !existsSync(portFile); n++)
    await new Promise(done => setTimeout(done, 100));
  const port = Number(readFileSync(portFile, 'utf8').split('\n')[0]);
  assert.ok(port > 0);
  browser = await chromium.connectOverCDP('http://127.0.0.1:' + port, {noDefaults:true});
  const [context] = browser.contexts();
  context.setDefaultTimeout(6000);
  const page = await context.newPage();
  await page.goto('ecom://shops/');

  // --menu waits for a real right-click on the tab strip's + button.
  const menu = process.argv.includes('--menu');
  for (const enabled of menu ? [true] : [false, true]) {
    const name = enabled ? 'WDT-auto' : 'WDT-manual';
    mode = 'signed-in';
    events = [];
    await page.click('#add');
    await page.selectOption('#platform','wangdiantong',{force:true});
    assert.equal(await page.inputValue('#create-wdt-login'), 'off');
    if (enabled) await page.selectOption('#create-wdt-login','on');
    await page.fill('#shop-name',name);
    await page.fill('#create-credential-seller-account','shop');
    await page.fill('#create-credential-username','offline');
    await page.fill('#create-credential-password','dummy');
    const opened = context.waitForEvent('page');
    await page.evaluate(() => document.querySelector('#create-form').requestSubmit());
    const initial = await opened;
    await initial.waitForSelector('main');
    await initial.close();
    await page.bringToFront();
    const row = page.locator('tbody tr').filter({hasText:name});
    await row.locator('.more-actions').click();
    await row.getByRole('button', {name:/^(管理|Manage)$/}).click();
    await page.waitForSelector('#edit-wdt-login');
    assert.equal(await page.inputValue('#edit-wdt-login'), enabled ? 'on' : 'off');
    await page.evaluate(() => document.querySelector('#edit-dialog').close());
    for (mode of menu ? ['normal', 'signed-in'] : enabled ? ['normal','checked','changed','blocked','other','challenge',
                              'takeover','hidden','signed-in'] : ['manual']) {
      events = [];
      const next = context.waitForEvent('page', {timeout:menu ? 120000 : 6000});
      if (menu) {
        await page.evaluate(() => { document.title = 'WDT-auto fixture'; });
        console.log(mode, 'Right-click + and select All accounts > WDT-auto');
      } else {
        await row.locator('button.open').click();
      }
      const login = await next;
      await login.waitForSelector(mode === 'signed-in' ? 'main' : '.form-container');
      if (mode === 'takeover') await login.keyboard.press('Tab');
      if (mode === 'hidden') {
        assert.deepEqual(events, []);
        await page.bringToFront();
        await login.waitForFunction(() => document.hidden, null, {polling: 100});
      }
      await page.waitForTimeout(1600);
      if (!['signed-in','hidden','takeover','other'].includes(mode)) {
        assert.deepEqual(await login.locator('input:not([type=checkbox])')
            .evaluateAll(fields => fields.map(f => f.value)), ['shop','offline','dummy']);
      }
      const expected = {normal:['/terms','/submit'],checked:['/submit'],blocked:['/terms']};
      assert.deepEqual(events, expected[mode] || [], mode);
      await login.close();
      await page.bringToFront();
      console.log(mode, 'passed');
    }
  }
} finally {
  if (browser?.isConnected()) {
    const session = await browser.newBrowserCDPSession();
    await session.send('Browser.close').catch(() => {});
  } else if (child.exitCode === null) {
    child.kill('SIGTERM');
  }
  await exited;
  await browser?.close();
  server.close();
  console.log('Removing closed fixture profile', profile);
  rmSync(profile, {recursive:true});
}
