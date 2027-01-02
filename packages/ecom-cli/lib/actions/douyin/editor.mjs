// This function is evaluated in the selected creator tab. Keep all dependencies local.
export function editor({ op, key, fields, nick, expected }) {
  const visible = (e) => e && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'
  const all = (q, root = document) => Array.from(root.querySelectorAll(q))
  const one = (xs) => (xs.length === 1 ? xs[0] : null)
  const exact = (s) =>
    all('button,span,div,label,p').filter(
      (e) =>
        visible(e)
        && e.innerText?.trim() === s
        && !Array.from(e.children).some((c) => c.innerText?.trim() === s),
    )
  const click = (e) => {
    if (!e || e.disabled || e.getAttribute('aria-disabled') === 'true') return false
    e.click()
    return true
  }
  const body = document.body.innerText
  const compact = (s) =>
    s
      .replace(/[\u200b\ufeff]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  if (op === 'start') {
    const name = body
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
    if (!name.includes('发布视频')) return false
    const account = one(all('button[class*="account-trigger-"]').filter(visible))
    if (!account?.innerText.trim()) return false
    window[key] = { nick: account.innerText.trim(), changed: false, files: {} }
    document.addEventListener('change', e => {
      const s=window[key]
      if (s?.input===e.target && e.target.files?.length===1) s.files[s.pending]=true
    },true)
    const target = one(exact('发布视频'))
    return click(target) ? window[key].nick : false
  }
  const state = window[key]
  if (!state || state.nick !== nick || !location.pathname.startsWith('/creator-micro/content/'))
    return false
  function track(input) {
    state.input = input
    state.pending = op
    return input
  }
  if (op === 'video')
    return track(location.pathname.endsWith('/upload')
      ? one(all('input[type=file]').filter((e) => e.accept.includes('video/') && !e.files.length))
      : null)
  const title = one(all('input[placeholder*="作品标题"]').filter(visible))
  const desc = one(
    all('[contenteditable=true]').filter((e) => visible(e) && e.classList.contains('editor-kit-container')),
  )
  const hasNick = body.split('\n').some((s) => s.trim() === '@' + nick)
  if (op === 'ready') return !!(title && desc && hasNick)
  if (op === 'empty') return !title.value && !compact(desc.innerText)
  if (op === 'focusTitle' || op === 'focusBody') {
    const el = op === 'focusTitle' ? title : desc
    if (!el || compact(el.value ?? el.innerText)) return false
    el.focus()
    return document.activeElement === el
  }
  if (op === 'blur') {
    desc?.blur()
    return true
  }
  if (op === 'openDeclaration') return click(one(exact('请选择自主声明')))
  if (op === 'selectDeclaration')
    return (
      body.includes('请选择声明类型')
      && click(one(exact(fields.declaration === 'ai-generated' ? '内容由AI生成' : '无需添加自主声明')))
    )
  if (op === 'confirmDeclaration') return body.includes('请选择声明类型') && click(one(exact('确定')))
  const covers = all('div[class^="cover-"]').filter(
    (e) =>
      visible(e)
      && !e.className.includes('cover-container')
      && e.parentElement.innerText.includes('竖封面'),
  )
  if (op === 'vertical') return !body.includes('请选择声明类型') && click(covers[0] ?? exact('选择封面')[0])
  if (op === 'horizontal') return click(exact('设置横封面').at(-1))
  if (op === 'finishCover') return body.includes('横封面预览') && click(exact('完成').at(-1))
  if (op === 'preview') return !body.includes('横封面预览') && click(one(exact('预览视频')))
  if (op === 'portraitFile' || op === 'landscapeFile') {
    if (!body.includes(op === 'portraitFile' ? '竖封面预览' : '横封面预览')) return null
    return track(one(
      all('input[type=file]').filter(
        (e) =>
          e.accept.includes('image/')
          && e.classList.contains('semi-upload-hidden-input')
          && visible(e.parentElement)
          && e.parentElement.innerText.includes('点击上传文件'),
      ),
    ))
  }
  if (op === 'coverLoaded') return state.files[state.pending] && !/文件上传中|上传失败|上传出错/.test(body) && body.includes('封面检测')
  if (op === 'watch') {
    if (!state.watching) {
      state.watching = true
      for (const type of ['input', 'change', 'click', 'drop', 'paste'])
        document.addEventListener(
          type,
          (e) => {
            if (e.isTrusted)
              state.changed = true
          },
          true,
        )
    }
    return true
  }
  const selected = all('input:checked').map((e) => e.closest('label')?.innerText.trim())
  const buttons = all('button').filter(
    (e) =>
      visible(e)
      && e.innerText.trim() === '发布'
      && !e.disabled
      && e.getAttribute('aria-disabled') !== 'true',
  )
  const coversReady = body.includes('封面检测通过') && !/封面缺失|封面检测中/.test(body)
  const declarationText = body.split('自主声明')[1]?.split('扩展信息')[0]?.trim()
  const checks = {
    account: hasNick,
    title: title?.value === fields.title,
    body: !!desc && compact(desc.innerText) === compact(fields.description),
    declaration:
      fields.declaration === 'ai-generated'
        ? declarationText === '内容由AI生成'
        : declarationText === '无需添加' || declarationText === '无需添加自主声明',
    visibility: selected.includes('公开'),
    download: selected.includes('允许'),
    immediate: selected.includes('立即发布'),
    upload: body.includes('重新上传') && !/上传失败|正在上传|上传中\s*\d+%|请重新上传/.test(body),
    files: ['video', 'portraitFile', 'landscapeFile'].every(k => state.files[k] === true),
    covers: coversReady,
    moderation: body.includes('作品未见异常'),
    button: buttons.length === 1,
    unchanged: !state.changed,
  }
  const evidence = all('[class*="cover-"] img, [class^="cover-"], video')
    .filter(visible)
    .map((e) => e.currentSrc || e.src || getComputedStyle(e).backgroundImage)
    .filter((x) => x && x !== 'none')
  checks.mediaEvidence = evidence.length > 0
  if (op === 'submit') {
    if (
      !state.watching
      || !Object.values(checks).every(Boolean)
      || JSON.stringify(evidence) !== JSON.stringify(expected)
    )
      return false
    state.changed = true
    return click(buttons[0])
  }
  return { checks, evidence }
}
