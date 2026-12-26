import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { asset, norm } from './plan.mjs'
import { pause } from './page.mjs'
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(read, code, n = 30) {
  for (let i = 0; i < n; i++) {
    const v = await read()
    if (v) return v
    await sleep(500)
  }
  pause(code, 'Verify the original panel before continuing')
}
function dialog({ step, name, models }) {
  const visible = (e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'
  const one = (d, s, v) => {
    let a = [...d.querySelectorAll(s)].filter((x) => visible(x) && x.innerText.trim() === v)
    return a.length === 1 ? a[0] : null
  }
  if (step === 'open') {
    const b = one(document, '#sale-card button', '批量导入')
    if (b) {
      b.click()
      return true
    }
    return false
  }
  const dlg = [...document.querySelectorAll('[role=dialog]')].filter(visible)
  if (dlg.length !== 1) return false
  const d = dlg[0],
    t = d.innerText
  if (step === 'skuReady')
    return t.includes('批量导入') && t.includes('AI识别导入') && !!d.querySelector('input[type=file]')
  if (step === 'recognize') {
    const b = one(d, 'button', '确认识别')
    if (!t.includes(name) || !b || b.disabled) return false
    b.click()
    return true
  }
  if (step === 'preview') {
    const b = one(d, 'button', '在当前规格后添加')
    if (!b || b.disabled) return false
    const norm = (x) => x.normalize('NFKC').replace(/\s+/g, '')
    const lines = t.split('\n').map(norm)
    if (
      document.querySelector('tr.sku-table-row')
      || !norm(t).includes('已选择' + models.length + '个属性')
      || !models.every((x) => lines.includes(norm(x)))
    )
      return 'mismatch'
    b.click()
    return true
  }
  if (step === 'skuConfirm' && t.includes('SKU搜索主图') && t.includes(models.length + '/' + models.length)) {
    const b = one(d, 'button', '确定')
    if (b) {
      b.click()
      return true
    }
  }
  return false
}
export async function importSkus(page, p) {
  const { default: Excel } = await import('@excel.js/exceljs')
  const w = new Excel.Workbook(),
    s = w.addWorksheet('SKU')
  s.addRow(['型号', '款式', '库存', '上架价格', '规格编码'])
  for (const r of p.skus) s.addRow([r.model, String(r.style ?? ''), r.stock, r.price, r.code])
  const name = 'SKU.xlsx',
    file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ecom-sku-')), name)
  fs.writeFileSync(file, await w.xlsx.writeBuffer(), { mode: 0o600, flag: 'wx' })
  const step = (step) => page.evaluate(dialog, { step, name, models: p.skus.map((x) => x.model) })
  if (!(await step('open'))) pause('SKU_IMPORT', 'Batch import unavailable')
  await until(() => step('skuReady'), 'SKU_IMPORT')
  await page.upload([file], true)
  await until(() => step('recognize'), 'SKU_NOT_READY')
  if ((await until(() => step('preview'), 'SKU_REVIEW', 90)) !== true)
    pause('SKU_MISMATCH', 'Compare recognition preview to the requested models')
  await until(
    () => page.evaluate((n) => document.querySelectorAll('tr.sku-table-row').length === n, p.skus.length),
    'SKU_APPEND_UNKNOWN',
  )
}
function picker({ step, names, index }) {
  const visible = (e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'
  const buttons = [...document.querySelectorAll('button')].filter(visible)
  const button = (text) => buttons.find((x) => x.innerText === text)
  const all = names.map((name) => {
    const nodes = [...document.querySelectorAll('div[class*="PicList_title_wrap"]')].filter(
      (x) => x.innerText.trim() === name,
    )
    const c = nodes.length === 1 ? nodes[0].parentElement.parentElement : null
    return {
      label: c?.querySelector('label'),
      id: c?.querySelector('img')?.src.split('/').pop().split('!!')[0],
      checked: c?.querySelector('input')?.checked,
      number: parseInt(c?.innerText),
    }
  })
  if (step === 'available') return !!button('本地上传')
  if (step === 'list') return all.map((t) => t.id || '')
  if (step === 'done') {
    if (document.body.innerText.includes('上传失败')) return 'failed'
    if (!document.body.innerText.includes(names.length + ' 个文件上传成功') || !button('完成')) return false
    button('完成').click()
    return true
  }
  if (step === 'choose') {
    const t = all[index]
    if (!t.id || !t.label || t.checked) return false
    t.label.click()
    return true
  }
  if (step === 'detail') {
    if (!all.every((x, i) => x.checked && x.number === i + 1)) return false
    const b = button('确定（' + names.length + '）')
    if (!b) return false
    b.click()
    return true
  }
}
export async function images(page, p, key, plan, state) {
  const sku = key === 'sku'
  const values = sku
    ? state.rows.map((t) => p.skus.find((s) => norm(s.model) === norm(t.model))?.image)
    : p[key]
  const existing = sku ? state.rows.map((t) => t.image).filter(Boolean) : state[key]
  if (existing.length || !values?.length || (sku && values.length !== p.skus.length))
    pause('MEDIA_REVIEW', 'Use an empty group with matching rows. Inspect existing images first.')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecom-media-'))
  const files = values.map((v, i) => {
    const f = asset(plan, v),
      name =
        key
        + '_'
        + String(i + 1).padStart(2, '0')
        + '_'
        + crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex').slice(0, 14)
        + path.extname(f)
    const to = path.join(dir, name)
    fs.copyFileSync(f, to, fs.constants.COPYFILE_EXCL)
    return to
  })
  const names = files.map((f) => path.basename(f))
  const pick = (step, index) => page.evaluate(picker, { step, index, names }, true)
  const open = await page.evaluate((k) => {
    const sel = {
      square: '#struct-mainImagesGroup .image-empty',
      portrait: '#struct-threeToFourImages .image-empty',
      detail: '#struct-descRepublicOfSell [data-type=pic]',
      sku: 'td[id$="-skuPicture"] [class^=maskOverlay]',
    }[k]
    const el = document.querySelector(sel)
    if (!el || !el.getClientRects().length) return false
    el.scrollIntoView({ block: 'center' })
    el.click()
    return true
  }, key)
  if (!open) pause('MEDIA_REVIEW', 'Expected media slot unavailable')
  await sleep(1800)
  await until(() => pick('available'), 'MEDIA_REVIEW')
  const before = await pick('list')
  if (!before.every(Boolean)) {
    if (before.some(Boolean))
      pause('MEDIA_REVIEW', 'Partial existing batch. Match remaining files before upload.')
    await page.upload(files)
    if ((await until(() => pick('done'), 'UPLOAD_UNKNOWN', 110)) !== true)
      pause('UPLOAD_FAILED', 'Inspect failed file names')
    await sleep(850)
  }
  const ids = await pick('list')
  if (!ids.every(Boolean)) pause('MEDIA_REVIEW', 'Missing or ambiguous file cards')
  for (let idx = 0; idx < names.length; idx++) {
    if (sku) {
      const selected = await page.evaluate(async (model) => {
        const norm = (x) => x.normalize('NFKC').replace(/\s+/g, '')
        const a = [...document.querySelectorAll('[role=dialog] .sku-content')].filter(
          (r) => norm(r.querySelector('.sku-text').innerText) === norm(model),
        )
        if (a.length !== 1 || a[0].querySelector('img')) return false
        a[0].querySelector('.sku-image-container').click()
        await new Promise((r) => setTimeout(r, 160))
        return !!a[0].querySelector('.sku-image-container.selected')
      }, state.rows[idx].model)
      if (!selected) pause('MEDIA_REVIEW', 'Verify SKU row')
    }
    if (!(await pick('choose', idx))) pause('MEDIA_REVIEW', 'Verify selected file order')
    await sleep(320)
  }
  if (key === 'detail' && !(await pick('detail'))) pause('MEDIA_REVIEW', 'Check detail image order')
  if (sku && !(await page.evaluate(dialog, { step: 'skuConfirm', models: values })))
    pause('MEDIA_REVIEW', 'Check SKU images')
  await sleep(950)
  return ids
}
