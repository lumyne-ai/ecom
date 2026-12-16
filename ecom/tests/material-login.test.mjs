// Copyright 2026 Ecom Authors. MPL-2.0.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import {runInNewContext} from 'node:vm';

const source = file => readFileSync(new URL('../../browser/ecom/' + file, import.meta.url), 'utf8');
const native = source('shop_container_service.cc');
const sites = runInNewContext(source('shop_manager/manager.js').match(/const materialSites = (\[[\s\S]*?\n\])/)[1]);
const script = native.split('kMaterialLogin[] = uR"JS(')[1].split(')JS"')[0];
const fixtures = {
  'douban-movie': '<ul><li class="account-tab-account on">密码登录</li></ul><div class="account-form"><input name=username><input type=password name=password><div class="account-form-field-submit"><a class="btn-account btn-active">登录豆瓣</a></div></div>',
  pinterest: '<input id=email><input type=password id=password><button type=submit>Log in</button>',
  bilibili: '<input placeholder="请输入账号"><input type=password><div class=btn_primary>登录</div>',
  adquan: '<input id=card_name><input type=password id=card_name1><input class=login_btnNew type=button value=登录>',
  wear: '<input id=web_authentication_form_user_name_or_mail_address><input type=password id=web_authentication_form_password><input type=submit value=ログイン>',
  pixta: '<input id=user_email><input type=password id=user_password><button type=submit>ログイン</button>',
};

test('preset entries agree with exact native sign-in scope', () => {
  assert.equal(new Set(sites.map(row => row[0])).size, 14);
  const allowed = native.split('bool IsMaterialLogin')[1].split('};')[0];
  for (const [id,,,home, auto, provider] of sites) {
    assert.equal(new URL(home).protocol, 'https:');
    assert.equal(allowed.includes('"' + home + '"'), !!auto);
    assert.equal(!!fixtures[id], !!auto);
    if (provider) assert.equal(new URL(provider).protocol, 'https:');
  }
});

// Run with ECOM_LOGIN_BROWSER_TEST=1 and playwright-core on the module path.
test('offline login forms submit once and respect account, page and verification boundaries',
  {skip: !process.env.ECOM_LOGIN_BROWSER_TEST}, async t => {
    const browser = await createRequire(import.meta.url)('playwright-core').chromium.launch({channel:'chrome'});
    t.after(() => browser.close());
    const page = await browser.newPage({serviceWorkers:'block'});
    await page.route('**/*', route => route.fulfill({contentType:'text/html', body:'<body></body>'}));
    for (const [id,,,home] of sites.filter(row => row[4])) {
      await page.goto(home);
      const cases = id === 'pinterest'
        ? ['normal','other-user','agreement','challenge','different-url','duplicate','unsafe-action','manual']
        : id === 'douban-movie' ? ['normal','sms','inactive','other-user','manual'] : ['normal'];
      for (const mode of cases) {
        const result = await page.evaluate(({script,html,home,mode}) => {
          document.body.innerHTML = '<form method=post>' + html + '</form>';
          const form = document.forms[0];
          if (form.querySelector('.account-tab-account')) form.replaceWith(...form.childNodes);
          const [user, pass] = document.querySelectorAll('input');
          if (mode === 'sms') {
            const tab = document.querySelector('.account-tab-account');
            const panel = document.querySelector('.account-form');
            tab.classList.remove('on');
            panel.hidden = true;
            tab.onclick = e => {
              e.stopPropagation();
              tab.classList.add('on');
              panel.hidden = false;
            };
          }
          if (mode === 'inactive') document.querySelector('.btn-account').classList.remove('btn-active');
          if (mode === 'other-user') user.value = 'another';
          if (mode === 'agreement') form.insertAdjacentHTML('beforeend','<input type=checkbox id=userAgree>');
          if (mode === 'challenge') form.insertAdjacentHTML('beforeend','<input autocomplete=one-time-code>');
          if (mode === 'duplicate') form.append(pass.cloneNode());
          if (mode === 'unsafe-action') form.action = 'https://example.invalid/';
          let clicks = 0, tick, cancel;
          document.body.onclick = e => { e.preventDefault(); clicks++; };
          const login = Function('setInterval','clearInterval','addEventListener','return ' + script)(
            fn => { tick = fn; }, () => { tick = null; },
            (type, fn) => { if (type === 'keydown') cancel = fn; });
          login({home:mode === 'different-url' ? home+'?changed' : home,
            username:'example',password:'dummy'});
          if (mode === 'manual') cancel({isTrusted:true});
          for (let i = 0; i < 65; i++) tick?.();
          return {clicks, filled:pass.value === 'dummy' && user.value === 'example'};
        }, {script,html:fixtures[id],home,mode});
        assert.equal(result.clicks, Number(['normal','sms'].includes(mode)), id+' '+mode);
        assert.equal(result.filled, ['normal','agreement','challenge','sms','inactive'].includes(mode), id+' '+mode);
      }
    }
  });
