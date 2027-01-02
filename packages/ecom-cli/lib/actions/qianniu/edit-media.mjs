import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { hash } from './batch-input.mjs'
import { check } from './plan.mjs'

// Read the actual editor and operate only inside its media panels.
export function editor({ step, op, identity, expected }) {
  const $ = (s, r = document) => r.querySelector(s),
    all = (s, r = document) => [...r.querySelectorAll(s)]
  const txt = (e) => e?.innerText?.trim(),
    visible = (e) => e?.getClientRects().length
  const props = (k) => window.__SELL_STATE__.getState().getComponentProps(k)
  const { field, sku, name } = op.target,
    rows = props('sku').value,
    n = rows.findIndex((s) => String(s.skuId) === sku)
  const click = (e) => {
    if (!visible(e) || e.disabled || e.closest('button[type=submit]')) throw Error('control')
    e.click()
    return true
  }
  if (String(props('category').value.categorySelect.id) !== identity.category) return false
  if (field === 'yinHeWhiteBgImage') {
    const panel = $('#sell-field-yinHeWhiteBgImage')
    const images = props(field).value || []
    if (!visible(panel) || !Array.isArray(images) || images.length > 1) return false
    const value = images[0]?.url || ''
    if (images.length && !value) return false
    const rejected = !!value && images[0].status?.text === '审核不通过' && txt(panel).includes('审核不通过')
    if (step === 'read') return { value, rejected }
    if (step === 'dismiss') {
      if (!value || value.split('/').pop() !== expected) return false
      if (!visible($('iframe#yinHeWhiteBgImage'))) return true
      const outside = $('.top-item', panel)
      if (!visible(outside)) return false
      for (const type of ['mousedown','mouseup','click'])
        outside.dispatchEvent(new MouseEvent(type, { bubbles: true }))
      return true
    }
    if (value !== op.old || (value && (!rejected || !op.target.replaceRejected))) return false
    const img = $('.main-content img', panel)
    if (step === 'open') {
      if (!value) return click($('.empty-container', panel))
      if (!visible(img) || !img.src.startsWith(value)) return false
      img.scrollIntoView({ block: 'center' })
      img.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      return true
    }
    if (step === 'replace' && img?.parentElement.getAttribute('aria-expanded') === 'true') {
      const options = all('.sell-component-material-item-media-operator [title="替换"]').filter(visible)
      return options.length === 1 && click(options[0])
    }
    if (step === 'picker') {
      const frame = $('iframe#yinHeWhiteBgImage')
      if (!visible(frame)) return false
      const q = new URL(frame.src).searchParams
      return q.get('fixWidth') === '800' && q.get('fixHeight') === '800' && q.get('max') === '1'
    }
    return false
  }
  if (field === 'skuPicture') {
    const cell = document.getElementById(n + '-skuPicture')
    if (
      n < 0
      || !cell
      || rows[n].props.length !== 1
      || rows[n].props[0].text !== name
      || txt(cell.parentElement.children[1]) !== name
    )
      return false
    const pics = rows[n].skuPicture
    if (!Array.isArray(pics) || pics.length > 1) return false
    const value = pics[0]?.url?.split('/').pop() || ''
    if (step === 'read') return { value }
    if (value) return false
    if (step === 'open') return click($('[class*=maskOverlay]', cell))
    const panel = all('.next-overlay-wrapper').find(
      (e) => visible(e) && txt(e).startsWith('批量填充SKU搜索主图'),
    )
    if (!panel) return false
    const list = all('.sku-content', panel)
    if (list.length !== rows.length || !list.every((e, i) => txt(e) === rows[i].props[0].text)) return false
    if (step === 'selected')
      return (
        !!$('.sku-image-container.selected', list[n])
        && !$('img', list[n])
        && list.filter((e) => $('.sku-image-container.selected', e)).length === 1
      )
    if (
      step === 'confirm'
      && list.every(
        (e, i) =>
          ($('img', e)?.src?.split('/').pop() || '')
          === (i === n ? expected : rows[i].skuPicture?.[0]?.url?.split('/').pop() || ''),
      )
    )
      return click(all('button', panel).find((e) => txt(e) === '确定'))
  } else if (field === 'auctionVideos') {
    const videos = props(field),
      items = videos.value || [],
      matches = items.filter((x) => x.videoType === op.target.videoType)
    if (matches.length > 1 || !videos.videoTypeOptions.includes(op.target.videoType)) return false
    const panel = $('#struct-auctionVideos')
    if (step === 'read') {
      if (!matches.length && items.length >= videos.maxItems) return false
      return {
        value: String(matches[0]?.videoInfo?.videoId || ''),
        cover: matches[0]?.videoInfo?.mainPicUrl?.split('/').pop(),
        prior: items.map((x) => [x.videoInfo?.videoId, x.videoType]),
      }
    }
    if (step === 'open' && !matches.length && items.length < videos.maxItems)
      return click($('.emptyVideo', panel))
    const last = items.at(-1)
    if (last?.videoInfo?.mainPicUrl?.split('/').pop() !== expected || matches.length) return false
    if (step === 'type') return click(all('.next-select', panel)[items.length - 1])
    if (step === 'display') {
      const a = all('[role=option],.next-menu-item').filter((e) => visible(e) && txt(e) === op.target.videoType)
      if (a.length === 1) return click(a[0])
    }
  } else if (field === 'uspImageV3') {
    const v = props(field).value
    if (step === 'read') {
      if ((v && !v.data?.id) || (!v && !txt($('#struct-uspImageV3'))?.includes('制作卖点图'))) return false
      return { value: String(v?.data?.id || '') }
    }
    if (!v && step === 'open') return click($('#struct-uspImageV3 .upload-text'))
  }
  return false
}
export async function picker({ step, filename, fields }) {
  const all = (s) => [...document.querySelectorAll(s)],
    txt = (e) => e?.innerText?.trim(),
    visible = (e) => e?.getClientRects().length
  const exact = (s, label) =>
    all(s)
      .filter((e) => visible(e) && txt(e) === label)
      .at(-1)
  const click = (e) => {
    if (!visible(e) || e.disabled) return false
    e.click()
    return true
  }
  const body = txt(document.body)
  if (/安全验证|请登录|上传失败|风险拦截/.test(body)) return false
  if (step === 'local') {
    const inputs = document.querySelectorAll('input[type=file]')
    if (inputs.length) return inputs.length === 1 && !inputs[0].disabled && !inputs[0].files.length
    return click(exact('button,span,div', '本地上传'))
  }
  if (step === 'done')
    return (
      body.includes(filename.split('-')[0])
      && /1 个文件上传成功|1 个文件已上传/.test(body)
      && click(exact('button', '完成'))
    )
  if (step === 'image') {
    const a = all('[class*=PicList_pic_background]').filter((e) => txt(e)?.split('\n')[0] === filename)
    const img = a.length === 1 && a[0].querySelector('img')
    if (img && click(img)) return img.src.split('/').pop().split('_320x')[0]
  }
  if (step === 'video') {
    const a = all('img[title]').filter((e) => e.title.startsWith(filename.split('-')[0] + '-'))
    if (a.length === 1 && !all('input:checked').length && click(a[0])) return a[0].src.split('/').pop()
  }
  if (step === 'choose') {
    const a = all('input:checked')
    return (
      a.length === 1
      && txt(a[0].closest('[class*=videoItem]'))?.includes(filename.split('-')[0])
      && click(all('button').find((e) => txt(e)?.startsWith('确认上传')))
    )
  }
  if (step === 'template' && txt(document.querySelector('[class*=tabs-tab-active]')) === fields.tab)
    return click(exact('div,span', fields.template))
  if (step === 'labels') {
    if (
      !all('[class*=selected]').some((e) => txt(e) === fields.template)
      || !body.includes('/8')
      || !body.includes('/10')
    )
      return false
    const named = ['generalTitleInput', 'content'].map((name) =>
      all('input').filter((e) => visible(e) && e.name === name),
    )
    const inputs = named.some((x) => x.length)
      ? named.map((x) => x.length === 1 && x[0]).filter(Boolean)
      : all('input[type=text]').filter(visible)
    if (inputs.length !== 2) return false
    for (const [i, value] of [fields.headline, fields.description].entries()) {
      const e = inputs[i]
      e.focus()
      e.select()
      if (!document.execCommand('insertText', false, value)) return false
      e.blur()
      await new Promise((r) => setTimeout(r, 150))
      if (e.value !== value) return false
    }
    const videoOptions = all('[class*=uploadResourceCard-] [class*=addResources]').filter(
      (node) => node.textContent.trim() === '视频' && visible(node.closest('[class*=uploadResourceCard-]')),
    )
    const e = exact('[class*=addResources]', '视频') || (videoOptions.length === 1 && videoOptions[0])
    if (e) {
      e.click()
      return true
    }
  }
  if (step === 'tab') {
    const e = exact('button[role=tab]', '本地上传')
    if (!e) return false
    e.focus()
    e.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
    e.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    return true
  }
  if (step === 'material')
    return (
      body.includes(filename.split('-')[0])
      && body.includes('上传成功')
      && body.includes('已选 1 / 1')
      && click(exact('button', '确定'))
    )
  return false
}
async function until(fn) {
  for (let n = 0; n < 40; n++) {
    const value = await fn()
    if (value) return value
    await wait(750)
  }
  throw Error('Inspect media panel')
}
async function attach(page, op, identity, file, before, row) {
  const field = op.target.field,
    filename = path.basename(file)
  const main = (step, expected) => page.evaluate(editor, { step, op, identity, expected })
  const select = (step) => page.evaluate(picker, { step, filename, fields: op.fields }, field)
  const requireResult = async (promise) =>
    check(await promise, 'Inspect media control. Do not repeat upload.')
  row.chooser = 'inspect'
  row.chooser = await page.attachFile(field, file, async () => {
    await requireResult(main('open'))
    if (field === 'yinHeWhiteBgImage' && before.value) await until(() => main('replace'))
    await wait(1500)
    if (field === 'yinHeWhiteBgImage') {
      await requireResult(main('picker'))
      await requireResult(select('local'))
    }
    if (field === 'skuPicture') {
      await requireResult(main('selected'))
      await requireResult(select('local'))
    } else if (field === 'uspImageV3') {
      await requireResult(select('template'))
      await wait(600)
      await requireResult(select('labels'))
      await wait(650)
      await requireResult(select('tab'))
    }
    await wait(700)
  })
  if (field === 'uspImageV3') {
    await until(() => select('material'))
    return null // A reviewer must evaluate the rendered canvas before confirming.
  }
  await until(() => select('done'))
  await wait(900)
  if (field === 'yinHeWhiteBgImage') {
    await requireResult(main('picker'))
    const selected = await until(() => select('image'))
    const current = await until(async () => {
      const state = await main('read')
      return state && state.value && state.value !== before.value && state
    })
    check(current.value.split('/').pop() === selected, 'Verify selected white image')
    await requireResult(main('dismiss', selected))
    await until(() => page.evaluate(mediaSurface, {}).then(x => x === 'clear'))
    check((await main('read')).value === current.value, 'White image changed after picker dismissal')
    return current.value
  }
  if (field === 'skuPicture') {
    await requireResult(main('selected'))
    const url = await until(() => select('image'))
    await wait(500)
    await requireResult(main('confirm', url))
    await wait(650)
    check((await main('read')).value === url, 'Image readback mismatch')
    return url
  }
  const cover = await until(() => select('video'))
  await wait(500)
  await requireResult(select('choose'))
  await wait(1000)
  if (!(await main('read')).value) {
    await requireResult(main('type', cover))
    await wait(350)
    await requireResult(main('display', cover))
    await wait(450)
  }
  const now = await main('read')
  check(
    now.value
      && now.cover === cover
      && now.prior.length === before.prior.length + 1
      && JSON.stringify(now.prior.slice(0, -1)) === JSON.stringify(before.prior),
    'Video readback mismatch',
  )
  return now.value
}
export function mediaSurface({ preview }) {
  const visible = (e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'
  const frames = [...document.querySelectorAll('iframe')].filter(visible).map((e) => e.src.split('?')[0])
  if (
    frames.some((s) =>
      [
        'https://market.m.taobao.com/app/crs-qn/sucai-selector-ng/index',
        'https://sucai.wangpu.taobao.com/videoSelector.htm',
      ].includes(s),
    )
  )
    return 'inspect'
  const maker = frames.includes('https://agi.taobao.com/starworks/sellingPointImage')
  if (preview) return maker ? 'preview' : 'inspect'
  return maker
    || [...document.querySelectorAll('[role=dialog],.next-dialog,.next-overlay-backdrop,.next-drawer')].some(
      visible,
    )
    ? 'inspect'
    : 'clear'
}
export async function editMedia(page, plan, files, paths, o, apply) {
  const rows = [],
    identity = plan.identity,
    dir = path.join(path.dirname(o.plan), '.ecom-edit')
  const order = files
    .map((op, i) => ({ op, file: paths[i] }))
    .sort((a, b) => Number(!!a.op.fields) - Number(!!b.op.fields))
  for (const { op, file } of order) {
    const row = { id: op.id, status: 'blocked' }
    rows.push(row)
    try {
      const key = hash(
        JSON.stringify([o.container, identity.shop, identity.item, op.target.field,
          op.target.field === 'auctionVideos' && op.target.videoType === '宝贝讲解' ? 'explain'
            : op.target.field === 'yinHeWhiteBgImage' ? op.old : op.target.sku]),
      )
      const base = path.join(dir, key)
      if (fs.existsSync(dir)) check(fs.lstatSync(dir).isDirectory(), 'Review journal directory')
      const before = await page.evaluate(editor, { step: 'read', op, identity })
      if (!before) {
        if (apply) break
        continue
      }
      const receipt = base + '.verified'
      const replace = op.target.field === 'yinHeWhiteBgImage' && op.target.replaceRejected === true
        && before.rejected && !!op.old && before.value === op.old
      if (op.target.field === 'yinHeWhiteBgImage' && op.old && !before.value) break
      if (before.value && !replace) {
        let expected = op.mediaId
        if (fs.existsSync(receipt) && fs.lstatSync(receipt).isFile()) {
          const previous = JSON.parse(fs.readFileSync(receipt, 'utf8'))
          if (previous.hash === op.hash) expected = previous.value
        }
        if (expected === before.value) row.status = 'matched'
        else {
          row.status = 'occupied'
          if (apply) break
        }
        continue
      }
      if (op.mediaId || fs.existsSync(base + '.start') || fs.existsSync(receipt)) {
        if (apply) break
        continue
      }
      if (!apply) {
        row.status = 'ready'
        continue
      }
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { mode: 0o700 })
      const put = (f, data) => {
        check(!fs.existsSync(f), 'Existing attempt')
        fs.writeFileSync(f, data, { flag: 'wx', mode: 0o600, flush: true })
      }
      const bytes = fs.readFileSync(file)
      check(hash(bytes) === op.hash, 'File changed')
      const staging = path.join(dir, op.hash.slice(0, 12) + '-' + key.slice(0, 6) + path.extname(file))
      put(base + '.start', JSON.stringify({ hash: op.hash, id: op.id, time: new Date() }))
      put(staging, bytes)
      const value = await attach(page, op, identity, staging, before, row)
      await page.checkUpload()
      row.surface = await page.evaluate(mediaSurface, { preview: !value && op.target.field === 'uspImageV3' })
      check(row.surface === 'clear' || row.surface === 'preview', 'Inspect remaining upload layers')
      if (!value) {
        row.status = 'preview_required'
        break
      }
      put(receipt, JSON.stringify({ hash: op.hash, value }))
      row.status = 'filled'
    } catch {
      row.status = 'inspect'
      break
    }
    if (apply && row.status !== 'filled') break
  }
  return {
    rows,
    ok:
      rows.length === files.length
      && rows.every((r) => ['matched', apply ? 'filled' : 'ready'].includes(r.status)),
  }
}
