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
const buyerHost = 'login.taobao.com';
const buyerPath = '/havanaone/login/login.htm?bizName=taobao&redirectURL=https%3A%2F%2Fwww.taobao.com%2F';
function wholesaleLanding(mode) {
  const url = new URL('https://login.taobao.com/');
  url.searchParams.set('from', mode === 'wrong-source' ? 'other' : '1688web');
  url.searchParams.set('redirect_url', mode === 'wrong-return'
      ? 'https://example.org/member/jump.htm' : 'https://login.1688.com/member/jump.htm');
  return url;
}
const arkHost = 'customer.xiaohongshu.com';
const arkPath = '/login?service=https%3A%2F%2Fark.xiaohongshu.com%2Fark';
const pddHost = 'mms.pinduoduo.com';
const pddPath = '/login/?tab=1';
let mode;
const clicks = [];
const server = createServer({cert:pem,key:pem}, (req, res) => {
  const host = req.headers.host;
  if (req.url === '/hit') {
    clicks.push(host);
    return res.writeHead(204).end();
  }
  if (host === 'ark.xiaohongshu.com' && req.url === '/') {
    if (mode === 'session') return res.end('<main>Merchant dashboard</main>');
    return res.writeHead(302, {Location:'https://' + arkHost + arkPath.replace('/login?', '/?&') +
      (mode === 'wrong-return' ? 'other' : '')}).end();
  }
  if (host === arkHost && req.url.startsWith('/?&service=')) {
    res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
    return res.end(`<script>history.replaceState(null,'','/login?'+new URLSearchParams(location.search))</script><main>
      ${mode === 'verification' ? '安全验证' : ''}
      <span>短信登录</span><span onclick="fetch('/mode');document.querySelector('form').hidden=false">账号登录</span>
      <form hidden><input autocomplete="username" value="offline">
      <input autocomplete="current-password" type="password" value="dummy">
      <input type="checkbox" ${mode === 'checked' ? 'checked' : ''}
        onclick="fetch('/terms');${mode === 'blocked' ? 'return false' : ''}">
      <span>登录即代表同意</span><span>用户协议</span><span>${mode === 'changed' ? '其他协议' : '隐私政策'}</span>
      <button type="button" onclick="fetch('/hit')">登录</button></form></main>`);
  }
  if (host === arkHost && req.url === '/mode') {
    clicks.push('mode');
    return res.writeHead(204).end();
  }
  if ((host === buyerHost || host === arkHost) && req.url === '/terms') {
    clicks.push('terms');
    return res.writeHead(204).end();
  }
  if (host === 'login.1688.com' && req.url === '/member/signin.htm')
    return res.writeHead(302, {Location:wholesaleLanding(mode).href}).end();
  const wholesale = host === buyerHost && req.url === '/' + wholesaleLanding(mode).search;
  const buyer = host === buyerHost && req.url === buyerPath;
  const pdd = host === pddHost;
  if (pdd && req.url === pddPath && mode === 'redirect')
    return res.writeHead(302, {Location:'/other'}).end();
  if (pdd ? ![pddPath, '/other'].includes(req.url) : !buyer && !wholesale && req.url !== '/')
    return res.writeHead(404).end();
  if (host === 'myseller.taobao.com')
    return res.writeHead(302, {Location:'https://loginmyseller.taobao.com/'}).end();
  res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
  const button = `<button onclick="fetch('/hit')">登录</button>`;
  if (host === 'loginmyseller.taobao.com')
    return res.end(button + '<iframe style="display:block;border:none;margin:60px;width:550px;height:420px" src="https://havanalogin.taobao.com/"></iframe>');
  if (buyer) {
    const terms = mode === 'changed' ? '其他协议' :
        '* 已阅读并同意以下协议淘宝平台服务协议、隐私权政策、法律声明、支付宝及客户端服务协议';
    return res.end(`<main>${mode === 'verification' ? '安全验证' : ''}
      <input value="offline"><input type="password" value="dummy">
      <label><input type="checkbox" ${mode === 'checked' ? 'checked' : ''}
        onclick="fetch('/terms');${mode === 'blocked' ? 'return false' : ''}">${terms}</label>
      ${button}</main>`);
  }
  if (wholesale && mode === 'terms')
    return res.end('<input value="offline"><input type="password" value="dummy">' +
        '<label><input type="checkbox">阅读并同意协议</label>' + button);
  if (!wholesale && !pdd && host !== 'havanalogin.taobao.com') return res.end();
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
  const cases = ['enabled','focus','disabled','verification','manual'];
  for (const platform of ['xiaohongshu', '1688-home', 'taobao', 'pinduoduo', 'qianniu']) {
    const ark = platform === 'xiaohongshu';
    const pdd = platform === 'pinduoduo';
    const buyer = platform === 'taobao';
    const wholesale = platform === '1688-home';
    const field = ark ? 'ark-login' : wholesale ? 'storefront-login' : buyer ? 'buyer-login' : 'seller-login';
    const scenarios = ark
        ? ['enabled','checked','blocked','changed','disabled','unsaved','wrong-return','verification','manual','session']
        : wholesale
        ? [...cases, 'unsaved', 'wrong-source', 'wrong-return', 'terms']
        : buyer
        ? ['enabled', 'checked', 'blocked', 'changed', 'disabled', 'verification', 'manual']
        : pdd ? [...cases, 'redirect', 'unsaved', 'takeover'] : cases;
    for (mode of scenarios) {
      clicks.length = 0;
      const option = mode === 'disabled' ? 'off' : 'on';
      await page.bringToFront();
      await page.click('#add');
      await page.selectOption('#platform', 'taobao', {force:true});
      assert.equal(await page.isVisible('#create-seller-login'), false);
      assert.equal(await page.inputValue('#create-buyer-login'), 'off');
      if (wholesale) {
        await page.selectOption('#platform', '1688-seller', {force:true});
        assert.equal(await page.isVisible('#create-storefront-login'), false);
        assert.equal(await page.inputValue('#create-storefront-login'), 'off');
      }
      await page.selectOption('#platform', platform, {force:true});
      assert.equal(await page.isVisible('#create-' + field), true);
      if (ark) assert.equal(await page.inputValue('#create-ark-login'), 'off');
      await page.selectOption('#create-' + field, option);
      const name = platform + '-' + mode;
      await page.fill('#shop-name', name);
      if (mode !== 'unsaved') {
        await page.fill('#create-credential-username','offline');
        await page.fill('#create-credential-password','dummy');
      }
      const opened = context.waitForEvent('page');
      await page.evaluate(() => document.querySelector('#create-form').requestSubmit());
      const seller = await opened;
      if (mode === 'manual') await page.bringToFront();
      await seller.waitForURL(ark
          ? mode === 'session' ? 'https://ark.xiaohongshu.com/' :
            'https://' + arkHost + arkPath + (mode === 'wrong-return' ? 'other' : '')
          : wholesale
          ? ['disabled', 'unsaved'].includes(mode) ? 'https://www.1688.com/' : wholesaleLanding(mode).href
          : buyer
          ? option === 'off' ? 'https://www.taobao.com/' : 'https://' + buyerHost + buyerPath
          : pdd
          ? 'https://' + pddHost + (mode === 'redirect' ? '/other' : pddPath)
          : 'https://loginmyseller.taobao.com/');
      if (mode === 'takeover') await seller.keyboard.press('Tab');
      await page.waitForTimeout(mode === 'session' ? 5200 : 3500);
      const lastHomeLogin = await page.evaluate(async name => {
        const {sendWithPromise} = await import('chrome://resources/js/cr.js');
        const call = request => sendWithPromise('ecomShopCommand', JSON.stringify(request)).then(JSON.parse);
        const {shops} = await call({method:'shops.list'});
        const {id} = shops.find(item => item.name === name);
        return (await call({method:'shops.login-status', containerId:id})).lastHomeLogin;
      }, name);
      const expected = {
        'wrong-source': 'navigation-changed', 'wrong-return': 'navigation-changed',
        terms: 'terms-unavailable', session: 'backend-page',
        checked: 'dispatched', blocked: 'terms-unconfirmed', changed: 'terms-unavailable',
        enabled: 'dispatched', focus: 'dispatched', verification: 'verification-required',
        manual: 'hidden', redirect: 'navigation-changed', takeover: 'user-interaction',
      }[mode];
      assert.equal(lastHomeLogin, expected, name);
      const target = ark ? arkHost : buyer || wholesale ? buyerHost : pdd ? pddHost : 'havanalogin.taobao.com';
      const events = ark && ['enabled','checked','blocked','changed'].includes(mode) ? ['mode'] : [];
      if ((buyer || ark) && ['enabled', 'blocked'].includes(mode)) events.push('terms');
      if (expected === 'dispatched') events.push(target);
      assert.deepEqual(clicks, events, name);
      await seller.close();
      await page.bringToFront();
      const row = page.locator('tbody tr').filter({hasText:name});
      await row.locator('.more-actions').click();
      await row.getByRole('button', {name: /^(管理|Manage)$/}).click();
      await page.waitForSelector('#edit-' + field);
      assert.equal(await page.inputValue('#edit-' + field), option);
      await page.evaluate(() => document.querySelector('#edit-dialog').close());
      console.log(name, 'passed');
    }
  }
} finally {
  await context.close();
  server.close();
  console.log('Removing closed fixture profile', profile);
  rmSync(profile, {recursive:true});
}
