export async function editForm({ identity, operations, apply = false }) {
  const one = (s, r = document) => r.querySelector(s),
    all = (s, r = document) => [...r.querySelectorAll(s)],
    visible = (e) => e?.getClientRects().length,
    text = (e) => e?.innerText?.trim(),
    props = (k) => window.__SELL_STATE__.getState().getComponentProps(k),
    wait = (ms) => new Promise((r) => setTimeout(r, ms)),
    skus = () => props('sku').value
  const start = performance.now(),
    results = []
  function must(ok, reason) {
    if (!ok) throw Error(reason)
  }
  function guard() {
    const u = new URL(location.href)
    must(
      u.origin === 'https://item.upload.taobao.com' &&
        u.pathname === '/sell/v2/publish.htm' &&
        u.searchParams.getAll('itemId').join() === identity.item &&
        !u.searchParams.has('dbDraftId') &&
        document.body.innerText
          .split('\n')
          .slice(0, 16)
          .map((x) => x.trim())
          .includes(identity.shop) &&
        String(props('category').value.categorySelect.id) === identity.category &&
        !/安全验证|滑块验证|请登录|请求过于频繁/.test(document.body.innerText),
      'context',
    )
  }
  function protectedValues() {
    return JSON.stringify(
      skus().map((s) => [
        s.skuId,
        s.skuPrice,
        s.skuStock,
        s.skuOuterId,
        s.skuBarcode,
        s.skuStatus,
        s.skuPostCouponPrice,
        s.props,
      ]),
    )
  }
  const baseline = protectedValues()
  function locate({ field, sku, name }) {
    guard()
    must(baseline === protectedValues(), 'protected values changed')
    if (!sku) {
      must(['shopping_title', 'purchaseTips'].includes(field), 'unsupported')
      const input = one('#struct-' + field + ' input')
      must(visible(input) && !input.disabled && !input.readOnly, 'input unavailable')
      must((props(field).value ?? '') === input.value, 'unconfirmed input')
      return { input, value: input.value }
    }
    const n = skus().findIndex((s) => String(s.skuId) === sku)
    const row = all('.sku-table-row')[n],
      s = skus()[n],
      cell = document.getElementById(n + '-' + field)
    must(
      row &&
        s &&
        s.props.length === 1 &&
        s.props[0].text === name &&
        text(row.querySelector('.is-sale-prop') || row.children[1]) === name &&
        cell &&
        row.contains(cell),
      'sku mismatch',
    )
    const x = s[field]
    let value = ''
    if (x != null) {
      if (field === 'skuTitle') value = x.userText?.value ?? x.text ?? x
      else if (field === 'skuParam_p-20603') value = x.map((y) => y.text).join('、')
      else if (field === 'skuParam_p-554361099') value = x.text?.replace(/cm$/, '') ?? x
      else value = x.text ?? x
    }
    if (field === 'sellPointCollection')
      must(
        props('sku').attributes[field].config.unique && !skus().some((t) => t !== s && t[field]),
        'another SKU selected',
      )
    return { cell, value }
  }
  const find = async (fn) => {
    for (let i = 0; i < 25; i++) {
      let e = fn()
      if (e) return e
      await wait(80)
    }
    throw Error('control or readback timeout')
  }
  const overlays = () => all('.next-overlay-wrapper').filter(visible)
  const click = (e) => {
    guard()
    must(
      baseline === protectedValues() && visible(e) && !e.disabled && !e.closest('button[type=submit]'),
      'unsafe control',
    )
    e.scrollIntoView({ block: 'center' })
    e.click()
  }
  async function fill(e, v, prior = '') {
    guard()
    must(
      e &&
        visible(e) &&
        e.value === prior &&
        !e.disabled &&
        !e.readOnly &&
        (e.maxLength < 0 || v.length <= e.maxLength),
      'not empty or over limit',
    )
    e.focus()
    e.select()
    must(document.execCommand('insertText', false, v), 'input rejected')
    await wait(120)
    e.blur()
    if (!document.hasFocus()) e.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    await wait(150)
    must(e.value === v, 'input mismatch')
  }
  let current
  try {
    guard()
    for (const op of operations) {
      current = op.id
      const { target: t, value } = op,
        { input, value: old } = locate(t)
      must(old === value || old === op.old, 'original changed')
      if (input) must(input.maxLength < 0 || value.length <= input.maxLength, 'limit')
      if (t.field === 'skuParam_p-20603')
        must(
          props('sku').attributes[t.field].dataSource.some((x) => x.text === value),
          'option',
        )
      results.push({ id: op.id, status: old === value ? 'matched' : 'ready' })
    }
    if (apply)
      for (const [i, op] of operations.entries()) {
        current = op.id
        const { target: t, value } = op,
          { input, cell, value: old } = locate(t)
        if (old === value) continue
        must(old === op.old && (input || old === ''), 'conflict')
        if (input) await fill(input, value, old)
        else if (t.field === 'skuTitle') {
          const button = one('button', cell)
          must(text(button) === '去填写', 'title control')
          click(button)
          const panel = await find(() =>
            overlays().find((e) => text(e).includes('SKU ID: ' + t.sku) && text(e).includes(t.name)),
          )
          await fill(one('input', panel), value)
          click(all('button', panel).find((e) => text(e) === '确定'))
        } else if (t.field === 'skuParam_p-554361099') {
          click(one('.overlay', cell))
          const e = await find(() =>
            overlays()
              .flatMap((z) => all('input[placeholder=请输入数量]', z))
              .filter(visible)
              .at(-1),
          )
          must(
            overlays().some((z) => z.contains(e) && text(z).includes('cm')),
            'check unit',
          )
          await fill(e, value)
          const mask = one('.sell-common-sale-props-multi-expression-overlay .mask')
          if (visible(mask)) click(mask)
        } else {
          must(['skuParam_p-20603', 'sellPointCollection'].includes(t.field), 'unsupported')
          click(one('.next-select', cell))
          const option = await find(() => {
            const a = all('.options-item').filter((e) => visible(e) && (e.title || text(e)) === value)
            return a.length === 1 && a[0]
          })
          click(option)
        }
        await find(() => locate(t).value === value)
        results[i].status = 'filled'
        await wait(180)
      }
    if (apply)
      for (const op of operations) {
        current = op.id
        must(locate(op.target).value === op.value, 'readback')
      }
    const errors = document.body.innerText.match(/错误\s*\((\d+)\)/)?.[1]
    return {
      ok: !apply || errors === '0',
      errors,
      protected: baseline,
      results,
      elapsedMs: Math.round(performance.now() - start),
    }
  } catch (e) {
    return {
      ok: false,
      current,
      reason: e.message,
      results,
      elapsedMs: Math.round(performance.now() - start),
    }
  }
}
