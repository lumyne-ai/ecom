// Executed in the selected seller page. Only plain data crosses CDP.
export async function form({ action, p, id, values }) {
  const $ = (s, d = document) => d.querySelector(s),
    all = (s, d = document) => [...d.querySelectorAll(s)],
    visible = (e) => !!e?.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    txt = (e) => e?.innerText?.trim() || ''
  const norm = (x) =>
    String(x || '')
      .normalize('NFKC')
      .replace(/\s+/g, '')
  const fill = (e, v) => {
    if (!e || e.disabled || e.readOnly) throw Error()
    e.focus()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, String(v))
    e.dispatchEvent(new Event('input', { bubbles: true }))
    e.dispatchEvent(new Event('change', { bubbles: true }))
    e.blur()
  }
  const getRows = () => all('#sale-card tr.sku-table-row')
  const media = (e) => e?.src?.split('/').pop().split('!!')[0] || ''
  const box = '#struct-multiDiscountPromotion'
  const selected = (sel) => all(sel + ' [aria-checked=true]').map((e) => txt(e.parentElement.parentElement))
  const props = () =>
    Object.fromEntries(
      all('#struct-catProp [id^=struct-p-]')
        .filter((e) => $('input', e))
        .map((e) => [e.id.slice(9), txt(e) + ' ' + $('input', e).value]),
    )
  const title = $('#struct-title input')?.value,
    category =
      txt($('#struct-category'))
        .split('\n')
        .find((s) => s.includes('>')) || ''
  const rows = getRows().map((r) => {
    const value = (k) => $('td[id$="-' + k + '"] input', r)?.value
    return {
      model: r.cells[1].textContent.trim(),
      price: Number(value('skuPrice')),
      stock: value('skuStock') ? Number(value('skuStock')) : null,
      code: value('skuOuterId'),
      image: media($('td[id$="-skuPicture"] img', r)),
      active: ['true', '1'].includes(
        $('td[id$="-skuStatus"] [aria-checked]', r)?.getAttribute('aria-checked'),
      ),
    }
  })
  const discount = () => ({
    enabled: !!$(box + ' input[type=checkbox]')?.checked,
    two: txt($(box)).includes('满2件打折'),
    value: Number(all(box + ' input').at(-1)?.value),
  })
  if (location.pathname != '/sell/v2/publish.htm' || !$('#struct-price input'))
    return { blocked: 'EDITOR_REQUIRED' }
  if (action === 'inspect') {
    const required = all('[class*=required]')
      .filter(visible)
      .map(
        (x) =>
          txt(x.parentElement)
            .split('\n')
            .filter((t) => t !== '*')[0],
      )
      .filter(Boolean)
    const blank = all('[aria-invalid=true],.next-form-item-error,.next-message-error')
      .filter(visible)
      .map((e) => txt(e).slice(0, 90) || 'invalid')
    const attributes = props()
    for (const t of all('#struct-catProp [class*=required]').filter(visible)) {
      let a = t.parentElement
      while (a && !a.querySelector('[id^=struct-p-] input') && a.id !== 'struct-catProp') a = a.parentElement
      let input = a?.querySelector('[id^=struct-p-] input'),
        k = input?.closest('[id^=struct-p-]')?.id.slice(9)
      if (!k || !norm(attributes[k]).replace(/请选择|请输入|^0\/\d+$/g, '')) blank.push(txt(t.parentElement))
    }
    const delivery = selected('#deliver-card')
    if (!delivery.some((v) => /发货|今日发/.test(v))) blank.push('发货时间')
    if (!delivery.some((v) => /配送|自提/.test(v))) blank.push('提取方式')
    const known = [
      '当前类目',
      '1:1主图',
      '宝贝详情',
      '宝贝标题',
      '商品属性',
      '销售规格',
      '价格',
      '数量',
      '一口价',
      '总库存',
      '多件优惠',
      '上架时间',
      '发货时间',
      '提取方式',
      '外套材质',
      '成分含量',
      '适用人群',
      '包装种类',
      '适用空间',
      '库存扣减方式',
    ]
    for (const label of required) if (!known.includes(label)) blank.push('review ' + label)
    return {
      title,
      category,
      required,
      blank,
      attributes,
      delivery,
      rows,
      price: Number($('#struct-price input').value),
      total: Number($('#struct-quantity input')?.value),
      discount: discount(),
      immediate: selected('#sale-card').includes('立刻上架'),
      freight: txt($('#deliver-card')).match(/运费模板\s*([^\n\t ]+)\s*编辑/)?.[1],
      square: all('#struct-mainImagesGroup img').map(media),
      portrait: all('#struct-threeToFourImages img').map(media),
      detail: all('#struct-descRepublicOfSell img.image-item').map(media),
    }
  }
  if (action === 'drafts') {
    const url = performance
      .getEntriesByType('resource')
      .map((x) => new URL(x.name))
      .find((u) => u.origin === location.origin && u.pathname === '/sell/draftList.json')
    if (!url) return { blocked: 'DRAFT_CONTEXT_MISSING' }
    const res = await fetch(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(9000) })
    const b = await res.json()
    if (!res.ok || b.success !== true || !Array.isArray(b.list) || Number(b.count) !== b.list.length)
      return { blocked: 'DRAFT_LIST_UNKNOWN' }
    return {
      count: b.list.length,
      list: b.list.map(({ id, name, lastModify }) => ({
        id: id == null ? '' : String(id),
        name,
        lastModify,
      })),
    }
  }
  if (all('[role=dialog]').some(visible)) return { blocked: 'DIALOG_OPEN' }
  if (
    norm(category).replace(/>+/g, '>') !== norm(p.category).replace(/>+/g, '>')
    || (title && title !== p.title)
  )
    return { blocked: 'PRODUCT_MISMATCH' }
  if (action === 'title') {
    if (!title) fill($('#struct-title input'), p.title)
    return $('#struct-title input').value === p.title
  }
  if (action === 'attribute') {
    const area = () => $('#struct-p-' + id),
      input = () => $('input', area())
    if (!area()) return { blocked: 'PROPERTY_MISSING' }
    for (const v of values) {
      if (norm(props()[id]).includes(norm(v))) continue
      const e = input()
      if (!e.readOnly && e.getAttribute('aria-expanded') === null) {
        fill(e, v)
        continue
      }
      if (e.getAttribute('aria-expanded') !== 'true') {
        e.scrollIntoView({ block: 'center' })
        e.click()
        await wait(330)
      }
      const options = () => all('.options-item').filter((t) => visible(t) && (t.title === v || txt(t) === v))
      if (options().length !== 1) {
        const s = all('.sell-o-select-options .options-search input').find(visible)
        if (s) {
          s.focus()
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(s, v)
          s.dispatchEvent(new Event('input', { bubbles: true }))
          await wait(460)
        }
      }
      if (options().length !== 1) return { blocked: 'PROPERTY_OPTION_MISSING' }
      options()[0].click()
      await wait(350)
      if (input().getAttribute('aria-expanded') === 'true') {
        input().click()
        await wait(220)
      }
    }
    return values.every((v) => norm(props()[id]).includes(norm(v)))
  }
  if (title !== p.title) return { blocked: 'TITLE_REQUIRED' }
  if (action === 'pricing') {
    if (
      new Set(rows.map((r) => norm(r.model))).size !== p.skus.length
      || rows.length !== p.skus.length
      || rows.some((r) => !p.skus.some((x) => norm(x.model) === norm(r.model)))
    )
      return { blocked: 'SKU_MISMATCH' }
    for (const [i, r] of rows.entries()) {
      const s = p.skus.find((x) => norm(x.model) === norm(r.model))
      if (r.code && r.code !== s.code) return { blocked: 'SKU_CODE_MISMATCH' }
      for (const [key, v, old] of [
        ['skuPrice', s.price, r.price],
        ['skuStock', s.stock, r.stock],
        ['skuOuterId', s.code, r.code],
      ]) {
        if (old !== v) {
          const row = getRows()[i]
          if (norm(row.cells[1].textContent) !== norm(s.model)) throw Error()
          fill($('td[id$="-' + key + '"] input', row), v)
          await wait(85)
        }
      }
    }
    fill($('#struct-price input'), p.min)
    await wait(300)
    const c = $(box + ' input[type=checkbox]')
    if (!c) return { blocked: 'DISCOUNT_REQUIRED' }
    if (!c.checked) c.click()
    await wait(350)
    const d = discount()
    if (!d.enabled || !d.two || d.value !== 9.5) return { blocked: 'DISCOUNT_REVIEW' }
    if (!selected('#sale-card').includes('立刻上架')) return { blocked: 'LISTING_TIME_REVIEW' }
    return true
  }
  if (action === 'save') {
    const b = all('button').filter((t) => visible(t) && txt(t) === '保存草稿' && !t.disabled)
    if (
      b.length !== 1
      || Number($('#struct-price input').value) !== p.min
      || !discount().enabled
      || rows.length !== p.skus.length
    )
      return { blocked: 'SAVE_NOT_READY' }
    b[0].click()
    await wait(1100)
    return { full: document.body.innerText.includes('草稿箱最大保存') }
  }
  return { blocked: 'UNSUPPORTED_ACTION' }
}
