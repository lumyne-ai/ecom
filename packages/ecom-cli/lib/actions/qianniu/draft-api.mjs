import { check, norm } from './plan.mjs'
import { setTimeout as wait } from 'node:timers/promises'

// Executed only by the pinned seller page. Do not expose a general RPC proxy.
export async function request({ step, catId, file, draft }) {
  if (
    location.origin !== 'https://item.upload.taobao.com' ||
    location.pathname !== '/sell/ai/category.htm' ||
    location.search
  )
    return
  const opts = {
    method: 'POST',
    credentials: 'include',
    redirect: 'error',
    headers: { 'X-Requested-With': 'XMLHttpRequest' },
    signal: AbortSignal.timeout(15500),
  }
  if (step === 'image') {
    const body = new FormData()
    body.append(
      'file',
      new Blob([Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0))], { type: file.mime }),
      file.name,
    )
    const response = await fetch(
      'https://stream-upload.taobao.com/api/upload.api?_input_charset=utf-8&appkey=tu&autoCompress=false&compress=false&picCompress=true&watermark=false&folderId=0',
      { ...opts, body },
    )
    const j = await response.json()
    if (response.ok && j.success === true && j.object?.url)
      return { url: new URL(j.object.url, location.href).href, pix: j.object.pix }
    return
  }
  let apiType, args
  if (step === 'category') {
    apiType = 'routerAsync'
    args = {
      optType: 'selectProp',
      catId,
      fromSmart: 'true',
      fromAIPublish: 'true',
      jsonBody: '{}',
      globalExtendInfo: JSON.stringify({ startTraceId: crypto.randomUUID().replaceAll('-', '') }),
    }
  } else if (step === 'schema') {
    // The router calls its empty form renderer "publish". It receives no item or form data.
    apiType = 'publish'
    args = {
      catId,
      fromAIImage: 'true',
      fromAIPublish: 'true',
      newRouter: 1,
      auctionType: 'b',
      fromLocal: 'qn',
      keyProps: '{}',
      kp: '{}',
    }
  } else if (
    step === 'draft' &&
    draft?.id &&
    !draft.itemId &&
    !draft.dbDraftId &&
    !draft.draftId &&
    String(draft.catId) === catId
  ) {
    apiType = 'addDraft'
    args = {
      catId,
      itemId: String(draft.id),
      name: draft.title,
      jsonBody: JSON.stringify(draft),
      isFromAgent: 'true',
    }
  } else return
  opts.headers['Content-Type'] = 'application/json'
  const response = await fetch('https://wb.taobao.com/sell/publish/router.json', {
    ...opts,
    body: JSON.stringify({ stream: false, apiType, arguments: args }),
  })
  if (!response.ok) return
  const j = await response.json()
  if (step === 'category') return j.models?.selectProp?.dataSource?.map((x) => x.required === true)
  if (step === 'draft') return j.success === true ? j.dbDraftId || j.draftId : null
  const models = j.noIcmpResult?.models
  if (!models) return
  const m = Object.fromEntries(models.map((x) => [x.name, x]))
  const body = Object.fromEntries(
    models
      .filter(
        (x) =>
          x.name &&
          !/token|csrf|session|cookie|password|secret|^icmp_global$|^struct-|-card$/i.test(x.name) &&
          !(x.hidden && x.value == null),
      )
      .map((x) => [x.name, x.value]),
  )
  return {
    body,
    fields: m.catProp?.dataSource,
    color: m.saleProp?.subItems?.['p-1627207']?.uiType,
    guide: !!m.shopping_title,
  }
}
export function resolve(item, schema) {
  const { p, catId, key } = item
  const { body, fields, color, guide } = schema ?? {}
  const cat = body?.category?.categorySelect
  check(
    cat?.leaf &&
      String(cat.submitId ?? cat.id) === catId &&
      norm(cat.path.join('>')) === norm(p.category) &&
      color === 'newColorSelect' &&
      Array.isArray(fields) &&
      body.descRepublicOfSell?.descPageCommitParam,
    key + ' unsupported category, description or SKU form',
  )
  check(
    /^[1-9]\d+$/.test(body.id) &&
      !body.title &&
      !body.itemId &&
      !body.draftId &&
      !body.dbDraftId &&
      !body.sku?.length,
    key + ' expected a new blank form',
  )
  const props = {}
  for (const [k, value] of Object.entries(p.labels ?? p.attributes)) {
    const values = Array.isArray(value)
      ? value
      : p.labels
        ? value.split(/[、|；;]/).map((s) => s.trim())
        : [value]
    const matches = fields.filter(
      (f) =>
        (p.labels
          ? f.label === k && (!Object.hasOwn(p.attributeIds ?? {}, k) || f.name === 'p-' + p.attributeIds[k])
          : f.name === 'p-' + k) &&
        (f.uiType === 'input' || values.every((v) => f.dataSource?.some((o) => o.text === v))),
    )
    check(matches.length === 1, key + ' check attribute ID/value ' + k)
    const f = matches[0]
    check(f.uiType === 'checkbox' || values.length === 1, key + ' single value required for ' + k)
    if (f.uiType === 'input') props[f.name] = values[0]
    else {
      const options = values.map((v) => {
        const [{ text, value }, ...rest] = f.dataSource.filter((o) => o.text === v)
        check(!rest.length && value != null, key + ' ambiguous value ' + k)
        return { text, value }
      })
      props[f.name] = f.uiType === 'checkbox' ? options : options[0]
    }
  }
  for (const f of fields) check(!f.required || props[f.name], key + ' required ' + f.name + ' ' + f.label)
  check(!p.guide || (guide && typeof p.guide === 'string'), key + ' unsupported guide title')
  return {
    ...body,
    catId: Number(catId),
    title: p.title,
    ...(p.guide ? { shopping_title: p.guide } : {}),
    quantity: p.total,
    price: p.min.toFixed(2),
    catProp: { ...body.catProp, ...props },
  }
}
export async function render(page, item) {
  const { catId, key } = item
  const flags = await page.evaluate(request, { step: 'category', catId })
  check(Array.isArray(flags) && !flags.some(Boolean), key + ' category needs key properties or login')
  await wait(850)
  return resolve(item, await page.evaluate(request, { step: 'schema', catId }))
}
function moduleFor({ url, width, height }, index) {
  const groupId = 'group_' + index,
    box = { width: 620, height: Math.round((620 * height) / width) },
    rect = { ...box, top: 0, left: 0 }
  return {
    type: 'group',
    hide: false,
    bizCode: 0,
    level: 1,
    boxStyle: { ...box, 'background-color': '#ffffff' },
    position: 'middle',
    groupName: '模块',
    scenario: 'wde',
    groupId,
    id: groupId,
    bizName: '图文模块',
    components: [
      {
        type: 'component',
        level: 2,
        sellerEditable: true,
        boxStyle: { ...rect, rotate: 0, 'z-index': 0, 'background-image': url },
        componentName: '图片组件',
        clipType: 'rect',
        imgStyle: rect,
        picMeta: { width, height },
        isEdit: false,
        componentType: 'pic',
        componentId: 'pic_' + index,
        groupId,
        selected: false,
      },
    ],
  }
}
export function compose(body, p, images) {
  const image = (k) => ({ url: images.get(k).url })
  body.mainImagesGroup = { images: p.square.map(image) }
  body.threeToFourImages = p.portrait.map(image)
  if (p.white) body.yinHeWhiteBgImage = [image(p.white)]
  const colors = []
  body.saleProp = { 'p-1627207': colors }
  body.sku = p.skus.map((r, i) => {
    const value = -(i + 1),
      text = r.model,
      pic = images.get(r.image),
      option = { value, text }
    colors.push({ ...option, img: pic.url, pix: pic.pix || pic.width + 'x' + pic.height })
    return {
      props: [{ id: 1627207, name: 'p-1627207', ...option }],
      skuPrice: r.price.toFixed(2),
      skuStock: String(r.stock),
      skuOuterId: r.code,
      salePropKey: '1627207-' + value,
      action: { selected: true },
      cspuId: 0,
      'skuParam_p-1627207': option,
    }
  })
  const groups = p.detail.map((rel, i) => moduleFor(images.get(rel), i))
  Object.assign(body.descRepublicOfSell.descPageCommitParam, {
    opt: 2,
    editType: 'lite',
    templateContent: JSON.stringify({ groups, sellergroups: [] }),
  })
  return body
}
