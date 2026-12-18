import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const script = fs.readFileSync(new URL('../../browser/ecom/shop_manager/dev-live.js', import.meta.url), 'utf8');

function fixture() {
  const files = ['tasks.js', 'tasks.html', 'tasks.css'];
  const versions = Object.fromEntries(files.map(file => [file, '1']));
  const state = {versions, requests: 0, reloads: 0, dialog: false};
  const link = {
    href: 'chrome://shops/tasks.css',
    cloneNode: () => ({}),
    after(next) { state.style = next; },
    remove() { state.removed = true; },
  };
  const document = {
    hidden: false,
    addEventListener() {},
    querySelectorAll: () => [link],
    querySelector: selector => selector.includes('dialog') && state.dialog,
  };
  vm.runInNewContext(script, {
    document, URL,
    location: {pathname: '/tasks.html', reload() { state.reloads++; }},
    XMLHttpRequest: class {
      open(method, url) {
        assert.equal(method, 'GET');
        assert.equal(url, 'dev-live.json');
      }
      send() {
        state.requests++;
        this.status = 200;
        this.response = {...versions};
        this.onload();
      }
    },
    setInterval(check) { state.check = check; },
  });
  return {state, document};
}

test('Dev replaces CSS only after load, retries errors and ignores unrelated pages', async () => {
  const {state} = fixture();
  await new Promise(resolve => setImmediate(resolve));
  state.versions['memory.js'] = '2';
  state.versions['tasks.css'] = '2';
  await state.check();
  assert.equal(state.style.href, 'tasks.css?dev=2');
  assert.equal(state.removed, undefined);
  state.style.remove = () => {};
  const failed = state.style;
  failed.onerror();
  await state.check();
  assert.notEqual(state.style, failed);
  state.style.onload();
  assert.equal(state.removed, true);
  assert.equal(state.reloads, 0);
});

test('Dev defers page reload for hidden tabs, partial writes and open editors', async () => {
  const {state, document} = fixture();
  await new Promise(resolve => setImmediate(resolve));
  document.hidden = true;
  state.versions['tasks.js'] = '2';
  await state.check();
  assert.equal(state.requests, 1);
  document.hidden = false;
  delete state.versions['tasks.html'];
  await state.check();
  assert.equal(state.reloads, 0);
  state.versions['tasks.html'] = '3';
  state.dialog = true;
  await state.check();
  assert.equal(state.reloads, 0);
  state.dialog = false;
  await state.check();
  assert.equal(state.reloads, 1);
});
