// Copyright 2026 Ecom Authors. MPL-2.0.
// macOS Dev regression test. Requires playwright-core and openssl.
// All origins resolve to a loopback fixture in a fresh, disposable profile.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash, createPublicKey} from 'node:crypto';
import {mkdtempSync, rmSync} from 'node:fs';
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
let mode;
const clicks = [];
const server = createServer({cert:pem,key:pem}, (req, res) => {
  const host = req.headers.host;
  if (req.url === '/hit') {
    clicks.push(host);
    return res.writeHead(204).end();
  }
  if (req.url !== '/') return res.writeHead(404).end();
  if (host === 'myseller.taobao.com')
    return res.writeHead(302, {Location:'https://loginmyseller.taobao.com/'}).end();
  res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
  const button = `<button onclick="fetch('/hit')">登录</button>`;
  if (host === 'loginmyseller.taobao.com')
    return res.end(button + '<iframe style="display:block;border:none;margin:60px;width:550px;height:420px" src="https://havanalogin.taobao.com/"></iframe>');
  if (host !== 'havanalogin.taobao.com') return res.end();
  const empty = mode === 'focus';
  res.end(`<main>${mode === 'verification' ? '安全验证' : ''}
    <input value="${empty ? '' : 'offline'}" onclick="this.value='offline';this.nextElementSibling.value='dummy'">
    <input type="password" value="${empty ? '' : 'dummy'}">${button}</main>`);
});
server.listen(0,'127.0.0.1');
await once(server, 'listening');
server.unref();
const profile = mkdtempSync(resolve('.brave-build/seller-home-test-'));
console.log('Offline fixture profile', profile);
const context = await chromium.launchPersistentContext(profile, {
  executablePath: resolve('.brave-build/mac-dev/Ecom Dev.app/Contents/MacOS/Ecom Dev'),
  headless:false,
  args:['--no-first-run','--no-default-browser-check','--no-proxy-server',
    '--host-resolver-rules=MAP * 127.0.0.1:' + server.address().port,
    '--ignore-certificate-errors-spki-list=' + pin,'--disable-background-networking'],
});
try {
  context.setDefaultTimeout(6000);
  const page = await context.newPage();
  await page.goto('ecom://shops/');
  for (mode of ['enabled','focus','disabled','verification','manual']) {
    clicks.length = 0;
    const option = mode === 'disabled' ? 'off' : 'on';
    await page.bringToFront();
    await page.click('#add');
    await page.selectOption('#platform', 'taobao', {force:true});
    assert.equal(await page.isVisible('#create-seller-login'), false);
    await page.selectOption('#platform', 'qianniu', {force:true});
    assert.equal(await page.isVisible('#create-seller-login'), true);
    await page.selectOption('#create-seller-login', option);
    await page.fill('#shop-name','Demo-' + mode);
    await page.fill('#create-credential-username','offline');
    await page.fill('#create-credential-password','dummy');
    const opened = context.waitForEvent('page');
    await page.evaluate(() => document.querySelector('#create-form').requestSubmit());
    const seller = await opened;
    if (mode === 'manual') await page.bringToFront();
    await seller.waitForURL('https://loginmyseller.taobao.com/');
    await page.waitForTimeout(3500);
    assert.deepEqual(clicks, ['enabled','focus'].includes(mode) ? ['havanalogin.taobao.com'] : [], mode);
    await seller.close();
    await page.bringToFront();
    const row = page.locator('tbody tr').filter({hasText:'Demo-' + mode});
    await row.locator('.account-menu button').nth(1).evaluate(button => button.click());
    await page.waitForSelector('#edit-seller-login');
    assert.equal(await page.inputValue('#edit-seller-login'), option);
    await page.evaluate(() => document.querySelector('#edit-dialog').close());
    console.log(mode, 'passed');
  }
} finally {
  await context.close();
  server.close();
  console.log('Removing closed fixture profile', profile);
  rmSync(profile, {recursive:true});
}
