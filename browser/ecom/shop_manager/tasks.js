// Copyright 2026 Ecom Authors. MPL-2.0.
import './strings.m.js'
import {sendWithPromise} from 'chrome://resources/js/cr.js'
import {loadTimeData} from 'chrome://resources/js/load_time_data.js'

const zh = loadTimeData.getString('locale').startsWith('zh')
document.documentElement.lang = zh ? 'zh-CN' : 'en'
const t = (cn, en) => zh ? cn : en
const $ = id => document.getElementById(id)
const labels = {
  'input-title': t('操作礼让 · 自动继续时间（秒）', 'Yield to user · resume delay (seconds)'),
  'leave-label': t('离开窗口或切换标签', 'Leave window or tab'),
  'motion-label': t('鼠标移动', 'Pointer movement'),
  'interaction-label': t('点击、滚动或输入', 'Click, scroll or type'),
  'save-input': t('保存', 'Save'),
  'input-note': t('绿点表示运行，黄点表示礼让，蓝点表示已接管，红点表示等待处理。主动接管后需手动归还。', 'Green means running, amber yielding, blue user control and red waiting. Return control manually after takeover.'),
  'list-heading': t('需要你处理', 'Needs your attention'),
  records: t('任务记录', 'Task history'),
  'no-windows': t('当前没有打开的任务窗口', 'No task windows open'),
  'window-heading': t('任务窗口', 'Task windows'),
  back: t('返回账号管理', 'Back to accounts'),
  heading: t('Agent 任务', 'Agent tasks'),
  refresh: t('刷新', 'Refresh'),
  'shop-heading': t('店铺', 'Shop'),
  'tab-heading': t('标签页', 'Tab'),
  'state-heading': t('状态', 'Status'),
  'actions-heading': t('操作', 'Actions'),
  empty: t('当前没有 Agent 任务', 'No Agent tasks yet'),
}
for (const [id, label] of Object.entries(labels)) $(id).textContent = label
document.title = `Ecom · ${labels.heading}`

const states = {
  running: t('运行中', 'Running'),
  waiting: t('待接管', 'Waiting for takeover'),
  human: t('人工接管中', 'User in control'),
  completed: t('已完成', 'Completed'),
  failed: t('已失败', 'Failed'),
}
const controlLabel = task => task.panelState === 'running' && task.yieldMs > 0
  ? t('正在礼让，稍后自动继续', 'Waiting for idle · auto-resume')
  : states[task.panelState]
const queryStates = {
  'dialog-pending': t('等待处理网页对话框', 'Waiting for a page dialog'),
  waiting: t('等待页面查询结果', 'Waiting for query results'),
  results: t('已检测到查询结果', 'Query results detected'),
  empty: t('查询无结果', 'No results'),
  timeout: t('查询等待超时', 'Query timed out'),
  'login-required': t('需要登录，请接管', 'Sign-in required'),
  resumed: t('已交回控制，等待重新查询', 'Control returned, ready to query again'),
  interrupted: t('等待已中止', 'Wait interrupted'),
  'page-changed': t('查询页面已变化', 'Query page changed'),
  'query-error': t('查询操作未完成', 'Query did not run'),
}
const waitStates = {
  'dialog-pending': t('等待处理网页对话框', 'Waiting for a page dialog'),
  waiting: t('等待页面元素', 'Waiting for page element'),
  matched: t('已满足页面条件', 'Page condition met'),
  timeout: t('等待页面元素超时', 'Element wait timed out'),
  'login-required': t('需要登录', 'Sign-in required'),
  resumed: t('已交回控制，可重新等待', 'Control returned, ready to wait again'),
  interrupted: t('等待已中止', 'Wait interrupted'),
  'page-changed': t('等待时页面已变化', 'Page changed during the wait'),
  'wait-error': t('无法检查页面条件', 'Could not check the page condition'),
}
const clickStates = {
  dispatched: t('点击已发送', 'Click dispatched'),
  TASK_CLICK_NOT_VISIBLE: t('目标不可见，请重新查看页面', 'Target not visible. Inspect the page again.'),
  TASK_CLICK_DISABLED: t('控件已禁用，请检查前置条件', 'Control disabled. Check its prerequisites.'),
  TASK_CLICK_OBSCURED: t('目标被遮挡，请检查遮罩或弹窗', 'Target obstructed. Check for an overlay or dialog.'),
  TASK_ELEMENT_STALE: t('页面控件已变化，请重新获取快照', 'Control changed. Take a new snapshot.'),
  TASK_SNAPSHOT_STALE: t('快照已失效，请重新获取快照', 'Snapshot expired. Take a new snapshot.'),
  TASK_PAGE_CHANGED: t('页面已变化，请核对当前标签', 'Page changed. Check the current tab.'),
  TASK_ACTION_UNSUPPORTED: t('该控件不支持点击', 'Click is unsupported for this control'),
}
const frameStates = {
  ...clickStates,
  'snapshot-ready': t('已取得框架快照', 'Frame snapshot ready'),
  running: t('正在操作框架', 'Working in frame'),
  filled: t('已填写框架表单', 'Frame field filled'),
  TASK_PAGE_NOT_READY: t('任务页面尚未就绪', 'The task page is still loading'),
  TASK_ORIGIN_CHANGED: t('页面来源已变化，请核对当前标签', 'Page origin changed. Check the task tab.'),
  TASK_FRAME_NOT_FOUND: t('当前标签找不到此框架，请重新列出框架', 'Frame not found in this tab. List the frames again.'),
  TASK_FRAME_NOT_READY: t('框架尚未就绪，请重新检查', 'Frame is still loading. Check it again.'),
  TASK_FRAME_UNSUPPORTED_ORIGIN: t('无法操作此框架的来源', 'This frame origin cannot be used'),
  TASK_FRAME_CONTAINER_MISMATCH: t('框架会话分区与当前店铺不一致', 'Frame session does not match the shop'),
  TASK_FRAME_SANDBOXED: t('此框架限制脚本操作', 'This frame restricts script execution'),
  TASK_FRAME_TARGET_MISMATCH: t('快照属于其他框架，请重新取快照', 'Snapshot belongs to another frame. Take a new one.'),
  TASK_FRAME_CHANGED: t('框架已重载或变化，请重新取快照', 'Frame reloaded or changed. Take a new snapshot.'),
  INVALID_ARGUMENT: t('框架操作参数无效', 'Invalid frame action parameters'),
}
const downloadStates = {
  'in-progress': t('下载中', 'Downloading'),
  paused: t('下载已暂停', 'Download paused'),
  'needs-review': t('下载待确认', 'Download needs review'),
  completed: t('下载完成', 'Download complete'),
  failed: t('下载失败', 'Download failed'),
  unavailable: t('下载状态待核对', 'Download status unavailable'),
}
const formatBytes = new Intl.NumberFormat(zh ? 'zh-CN' : 'en', {
  notation: 'compact', maximumFractionDigits: 1,
})
const errors = {
  TASK_BUSY: t('当前动作正在执行，稍后即可接管。', 'Wait for the current action to finish.'),
  TASK_STATE_CHANGED: t('任务状态已变化，已刷新列表。', 'The task state changed. The list was refreshed.'),
  TASK_NOT_FOUND: t('任务标签已关闭。', 'The task tab has closed.'),
  TASK_TAB_UNAVAILABLE: t('找不到任务标签。', 'The task tab is unavailable.'),
  CONTAINERS_UNAVAILABLE: t('当前浏览器未启用账号容器。', 'Account containers are unavailable.'),
  TASK_DIALOG_PENDING: t('请先处理网页对话框。', 'Handle the page dialog first.'),
  TASK_DIALOG_UNAVAILABLE: t('对话框已关闭或变化，已刷新列表。', 'The dialog closed or changed. The list was refreshed.'),
  TASK_HUMAN_CONTROL: t('请核对当前控制权。', 'Check who controls this task.'),
  INVALID_ARGUMENT: t('请检查对话框输入。', 'Check the dialog input.'),
}
const dialogTypes = {
  alert: t('提示', 'Alert'),
  confirm: t('确认', 'Confirm'),
  prompt: t('输入', 'Prompt'),
}
const dialogStates = {
  pending: t('待处理', 'Pending'),
  accepted: t('已确认', 'Accepted'),
  dismissed: t('已取消', 'Dismissed'),
  closed: t('已关闭', 'Closed'),
  'timed-out': t('已超时', 'Timed out'),
}
const command = request => sendWithPromise('ecomShopTaskPanelCommand', JSON.stringify(request))
const node = (tag, text) => {
  const element = document.createElement(tag)
  if (text !== undefined) element.textContent = text
  return element
}

let current = []
let actionPending = false
let refreshPending
let loaded = false
let pollError = false
const promptDrafts = new Map()

function message(text, error = false) {
  $('status').textContent = text
  $('status').classList.toggle('error', error)
}

// Keep cards stable during polling so changing task progress never moves a
// window out from under the pointer. Only render visible previews on demand.
const cards = new Map()
const preview = $('preview')
const image = $('preview-image')
const previewScreen = preview.querySelector('.preview-screen')
const hint = $('preview-hint')
function placement() {
  return {top: Math.round(previewScreen.getBoundingClientRect().top), height: innerHeight}
}

function detachPage() {
  if (!expanded) return
  command({method: 'task.unembed', taskId: expanded.task.taskId}).catch(() => {})
  delete preview.dataset.live
}

async function placePage() {
  if (!preview.open || document.hidden || expanded.task.panelState !== 'human') return
  const {taskId, tabId} = expanded.task
  const generation = previewGeneration
  const result = await command({method: 'task.embed', taskId, tabId,
    expectedState: 'human', ...placement()}).catch(() => null)
  if (!preview.open || generation !== previewGeneration || document.hidden ||
      expanded.task.panelState !== 'human') return
  if (result?.ok) {
    preview.dataset.live = 'true'
    image.hidden = true
    $('preview-loading').hidden = true
  } else {
    hint.classList.add('error')
    hint.textContent = t('无法嵌入操作页，请收起后重新打开。', 'Unable to attach page. Close and reopen the preview.')
  }
}
new ResizeObserver(placePage).observe(previewScreen)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) detachPage()
  else placePage()
})
const control = $('preview-control')
const openPageLabel = t('接管原页面', 'Open original page')
const stopTask = $('preview-stop')
let expanded
let previewGeneration = 0
let previewTimer
$('preview-close').textContent = t('收起预览', 'Close preview')
$('preview-close').onclick = () => preview.close()
preview.addEventListener('close', () => {
  if (preview.open) return
  detachPage()
  clearTimeout(previewTimer)
  expanded = undefined
  image.removeAttribute('src')
  image.hidden = true
  updatePreviews()
})

function syncPreview() {
  if (!preview.open) return
  if (cards.get(expanded.task.taskId) !== expanded) {
    preview.close()
    return
  }
  const task = expanded.task
  const human = task.panelState === 'human'
  const terminal = ['completed', 'failed'].includes(task.panelState)
  const review = task.panelState === 'completed' && hasWindow(task)
  const blocked = task.busy || task.dialogs?.some(d => d.status === 'pending')
  $('preview-title').textContent = task.shopName + ' · ' + expanded.title.textContent
  $('preview-state').textContent = controlLabel(task)
  hint.classList.remove('error')
  hint.textContent = task.retainedByUser
    ? t('已由你接管，窗口将保留至手动关闭', 'Yours until you close the window.')
    : review
    ? t('在原窗口继续操作，任务保持已完成', 'Continue in the original window. The task stays completed.')
    : human
    ? t('收起后仍由你控制', 'You retain control until you return it.')
    : t('只读预览 · Esc 收起', 'Read-only · Esc to close')
  control.hidden = terminal && !review
  control.disabled = Boolean(blocked || actionPending)
  control.textContent = task.retainedByUser ? t('继续操作', 'Continue here') :
    review ? openPageLabel :
    human ? t('交还给 Agent', 'Return to Agent') : t('接管操作', 'Take over')
  control.onclick = () => {
    control.disabled = true
    act(task, review ? 'open-page' : human ? 'resume' : 'handoff', task.tabId)
  }
  if (task.dialogs?.some(d => d.status === 'pending')) {
    preview.close()
    return
  }
  if (human && !preview.dataset.live) placePage()
  if (!human && preview.dataset.live) detachPage()
  stopTask.disabled = Boolean(blocked || actionPending)
  stopTask.textContent = terminal ? t('关闭任务窗口', 'Close task window') : t('终止任务', 'Stop task')
  stopTask.onclick = () => {
    if (!confirm(t('关闭该任务的所有页面？未保存的内容将丢失。', 'Close all pages in this task? Unsaved changes will be lost.'))) return
    preview.close()
    act(task, 'stop', task.tabId)
  }
}

async function openPreview(card) {
  if (preview.open || !card.button.isConnected) return
  expanded = card
  const generation = ++previewGeneration
  image.hidden = true
  const {taskId} = card.task
  const loading = $('preview-loading')
  loading.hidden = false
  loading.textContent = t('正在读取预览…', 'Loading preview…')
  preview.showModal()
  syncPreview()
  const active = () => generation === previewGeneration && preview.open && expanded === card && card.button.isConnected
  async function capture() {
    if (!active()) return
    if (!document.hidden && card.task.panelState !== 'human') {
      const {tabId} = card.task
      const result = await command({method: 'task.preview', taskId, tabId, expanded: true}).catch(() => null)
      if (!active()) return
      if (card.task.panelState === 'human' || tabId !== card.task.tabId) {
        previewTimer = setTimeout(capture, 250)
        return
      }
      const ok = result?.ok && result.image?.startsWith('data:image/png;base64,')
      if (ok) image.src = result.image
      else loading.textContent = t('画面暂不可用，正在重试…', 'Preview unavailable, retrying…')
      image.hidden = !ok
      loading.hidden = Boolean(ok)
    }
    previewTimer = setTimeout(capture, 1000)
  }
  await capture()
}

const menu = $('container-menu')
menu.setAttribute('aria-label', t('容器', 'Containers'))
let selectedContainer = ''
let menuKey = ''
const hasWindow = task => task.tabOpen && !task.archived
const isRequest = task => task.tabId === null && !task.archived
const runningRequest = task => isRequest(task) && task.panelState === 'running'
const isActive = task => hasWindow(task) || runningRequest(task)
const requests = node('div')
$('window-strip').before(requests)

function renderMenu() {
  const groups = new Map()
  for (const task of current) {
    if (!isActive(task) && task.containerId !== selectedContainer) continue
    const group = groups.get(task.containerId) ?? {name: task.shopName, count: 0}
    if (isActive(task)) group.count++
    groups.set(task.containerId, group)
  }
  if (!groups.has(selectedContainer)) selectedContainer = ''
  const entries = [...groups].sort(([, a], [, b]) => a.name.localeCompare(b.name))
  const key = JSON.stringify(entries)
  if (key !== menuKey) {
    menuKey = key
    const focus = document.activeElement?.dataset.container
    const total = current.filter(isActive).length
    const options = [['', {name: t('全部容器', 'All containers'), count: total}], ...entries]
    menu.replaceChildren(...options.map(([id, {name, count}]) => {
      const button = node('button')
      button.type = 'button'
      button.dataset.container = id
      const duplicate = id && entries.some(([other, group]) => other !== id && group.name === name)
      button.title = duplicate ? name + ' · ' + id : name
      button.append(node('bdi', button.title), node('span', count))
      return button
    }))
    if (focus !== undefined) {
      const match = [...menu.children].find(button => button.dataset.container === focus)
      const target = match ?? menu.firstElementChild
      target.focus({preventScroll: true})
    }
  }
  for (const button of menu.children) {
    button.setAttribute('aria-pressed', String(button.dataset.container === selectedContainer))
  }
}

menu.addEventListener('click', event => {
  const button = event.target.closest('button')
  if (!button || selectedContainer === button.dataset.container) return
  selectedContainer = button.dataset.container
  $('windows').scrollTop = 0
  document.querySelector('.task-layout aside').scrollTop = 0
  render()
})

function renderWindows(tasks) {
  const open = tasks.filter(hasWindow)
  const running = tasks.filter(runningRequest)
  requests.replaceChildren(...running.map(task =>
    node('p', [task.shopName, task.tabTitle, task.step].filter(Boolean).join(' · '))))
  for (const [id, card] of cards) {
    if (!open.some(task => task.taskId === id && task.tabId === card.task.tabId)) {
      card.button.remove()
      cards.delete(id)
    }
  }
  $('no-windows').hidden = !loaded || open.length > 0 || running.length > 0
  const grid = $('window-strip')
  for (const [index, task] of open.entries()) {
    let card = cards.get(task.taskId)
    if (!card) {
      const button = node('button')
      button.type = 'button'
      button.className = 'window-card'
      const screen = node('span')
      screen.className = 'window-screen'
      const image = node('img')
      image.alt = ''
      image.hidden = true
      const placeholder = node('span', t('查看窗口', 'View window'))
      screen.append(placeholder, image)
      const caption = node('span')
      caption.className = 'window-caption'
      const badge = node('span')
      const title = node('bdi')
      const shop = node('bdi')
      caption.append(badge, title)
      button.append(screen, caption, shop)
      card = {button, image, badge, title, shop, placeholder, next: 0}
      button.addEventListener('click', () => openPreview(card))
      cards.set(task.taskId, card)
      button.dataset.taskId = task.taskId
    }
    if (grid.children[index] !== card.button) {
      grid.insertBefore(card.button, grid.children[index] ?? null)
    }
    card.task = task
    card.button.dataset.state = task.panelState
    card.title.textContent = task.step || task.tabTitle || task.shopName
    card.badge.textContent = controlLabel(task)
    card.shop.textContent = task.shopName
    card.button.title = t('放大预览', 'Enlarge preview') + ' · ' + card.title.textContent
  }
  syncPreview()
  updatePreviews()
}

let capturing = false
async function updatePreviews() {
  if (document.hidden || preview.open || capturing || !cards.size) return
  const strip = $('window-strip').getBoundingClientRect()
  if (strip.bottom <= 0 || strip.top >= innerHeight) return
  capturing = true
  try {
    for (const card of cards.values()) {
      if (document.hidden || preview.open) return
      const bounds = card.button.getBoundingClientRect()
      if (bounds.bottom <= Math.max(0, strip.top) ||
          bounds.top >= Math.min(innerHeight, strip.bottom) || card.next > Date.now()) continue
      const {taskId, tabId} = card.task
      card.next = Date.now() + 4000
      const result = await command({method: 'task.preview', taskId, tabId}).catch(() => null)
      if (!card.button.isConnected || card.task.tabId !== tabId) continue
      if (result?.ok && result.image?.startsWith('data:image/png;base64,')) {
        card.image.src = result.image
        card.image.hidden = false
        card.placeholder.hidden = true
      } else {
        card.image.hidden = true
        card.image.removeAttribute('src')
        card.placeholder.hidden = false
      }
    }
  } finally {
    capturing = false
  }
}
$('windows').addEventListener('scroll', updatePreviews)
window.addEventListener('scroll', updatePreviews)
window.addEventListener('resize', updatePreviews)
setInterval(updatePreviews, 1500)

const rail = document.querySelector('.task-rail')
const sidebar = rail.querySelector('aside')
$('records').onclick = () => {
  const show = rail.classList.toggle('records')
  $('records').setAttribute('aria-pressed', String(show))
  $('records').textContent = show ? t('收起记录', 'Hide history') : t('任务记录', 'Task history')
  $('list-heading').textContent = show ? t('任务记录', 'Task history') : labels['list-heading']
  sidebar.scrollTop = 0
  render()
}

function needsAttention(task) {
  return hasWindow(task) && (
    ['waiting', 'human', 'failed'].includes(task.panelState) ||
    task.dialogs?.some(d => d.status === 'pending') ||
    task.downloads?.some(d => ['paused', 'needs-review', 'failed', 'unavailable'].includes(d.status)))
}

function render() {
  renderMenu()
  const visible = selectedContainer ? current.filter(task => task.containerId === selectedContainer) : current
  renderWindows(visible)
  const focused = document.activeElement?.dataset
  const pending = visible.filter(task => task.panelState === 'waiting').length
  $('pending-summary').textContent = t(`${pending} 项待接管`, `${pending} waiting for takeover`)
  sidebar.hidden = !rail.classList.contains('records') && !visible.some(needsAttention)
  $('pending-summary').hidden = !loaded || !pending
  $('pending-summary').classList.toggle('has-pending', pending > 0)
  let focusReplacement
  const activeDialogIds = new Set(current.flatMap(task =>
    (task.dialogs ?? []).filter(d => d.status === 'pending').map(d => d.dialogId)))
  const rows = visible.map(task => {
    const waiting = task.panelState === 'waiting'
    const hasDialog = task.dialogs?.some(dialog => dialog.status === 'pending')
    const row = node('tr')
    row.classList.toggle('attention', Boolean(needsAttention(task)))
    row.dataset.taskId = task.taskId
    row.dataset.state = task.panelState
    const shop = node('td', task.shopName)
    const tab = node('td')
    const title = node('bdi', task.tabTitle)
    const detail = node('small', task.archived
      ? t('历史记录 · 原标签未关联', 'History · Original tab not linked')
      : isRequest(task) ? t('接口请求', 'API request')
      : `#${task.tabId}${task.tabOpen ? '' : t(' · 已关闭', ' · Closed')}`)
    detail.className = 'task-tab-id'
    tab.append(title, detail)
    const state = node('td')
    const badge = node('span', controlLabel(task))
    badge.className = 'task-state ' + task.panelState
    state.append(badge)
    const stepLabel = task.step || (waiting && t('等待人工处理', 'Waiting for manual action')) ||
      (clickStates[task.clickStatus] && t('点击页面控件', 'Click page control'))
    if (stepLabel) {
      const step = node('div', stepLabel)
      step.className = 'task-query-step'
      state.append(step)
    }
    if (queryStates[task.queryStatus]) {
      const detail = node('small', queryStates[task.queryStatus])
      detail.className = 'task-query-detail'
      detail.dataset.queryStatus = task.queryStatus
      state.append(detail)
    }
    if (waitStates[task.waitStatus]) {
      const detail = node('small', waitStates[task.waitStatus])
      detail.className = 'task-query-detail'
      detail.dataset.waitStatus = task.waitStatus
      state.append(detail)
    }
    if (clickStates[task.clickStatus]) {
      const detail = node('small', clickStates[task.clickStatus])
      detail.className = 'task-query-detail'
      detail.dataset.clickStatus = task.clickStatus
      state.append(detail)
    }
    if (task.frameStatus && task.frameId != null) {
      const detail = node('small', frameStates[task.frameStatus] ?? task.frameStatus)
      detail.className = 'task-query-detail'
      detail.dataset.frameStatus = task.frameStatus
      detail.dataset.frameId = String(task.frameId)
      const frame = node('div', t(`框架 #${task.frameId}`, `Frame #${task.frameId}`))
      frame.className = 'task-frame'
      state.append(frame, detail)
    }
    for (const dialog of task.dialogs ?? []) {
      const detail = node('div')
      detail.className = 'task-dialog'
      detail.dataset.dialogId = dialog.dialogId
      detail.dataset.dialogStatus = dialog.status
      detail.dataset.tabId = String(dialog.tabId)
      detail.append(
        node('div', `${dialogTypes[dialog.type]} · ${dialogStates[dialog.status]}`),
        node('small', dialog.origin),
        node('p', dialog.message),
      )
      if (dialog.status === 'pending') {
        const controls = node('div')
        const addControl = (choice, text, handler) => {
          const button = node('button', text)
          button.type = 'button'
          button.dataset.dialogId = dialog.dialogId
          button.dataset.dialogControl = choice
          button.addEventListener('click', handler)
          if (focused?.dialogId === dialog.dialogId &&
              focused.dialogControl === choice) focusReplacement = button
          controls.append(button)
        }
        if (task.panelState === 'human') {
          if (dialog.type === 'prompt') {
            const input = node('input')
            input.type = 'text'
            input.maxLength = 1024
            input.setAttribute('aria-label', t('对话框输入内容', 'Dialog reply'))
            input.value = promptDrafts.get(dialog.dialogId) ?? ''
            input.dataset.dialogId = dialog.dialogId
            input.dataset.dialogControl = 'input'
            input.addEventListener('input', () => {
              promptDrafts.set(dialog.dialogId, input.value)
            })
            if (focused?.dialogId === dialog.dialogId &&
                focused.dialogControl === 'input') focusReplacement = input
            detail.append(input)
          }
          addControl('accept', t('确认', 'Accept'),
            () => act(task, 'dialog-respond', undefined, dialog, 'accept'))
          if (dialog.type !== 'alert') {
            addControl('dismiss', t('取消', 'Dismiss'),
              () => act(task, 'dialog-respond', undefined, dialog, 'dismiss'))
          }
        } else {
          addControl('takeover', t('接管对话框', 'Take over dialog'),
            () => act(task, 'dialog-takeover', undefined, dialog))
        }
        detail.append(controls)
      }
      state.append(detail)
    }
    if (task.panelState === 'failed') {
      const failure = node('p', task.failureReason)
      failure.className = 'task-failure-reason'
      state.append(failure)
    }
    for (const download of task.downloads ?? []) {
      const detail = node('div')
      detail.className = 'task-download'
      detail.dataset.downloadId = download.downloadId
      detail.dataset.downloadStatus = download.status
      detail.dataset.tabId = String(download.tabId)
      const title = node('bdi', download.filename || t('下载文件', 'Download'))
      const status = downloadStates[download.status]
      const received = formatBytes.format(download.receivedBytes) + ' B'
      const progress = download.totalBytes != null
        ? `${received} / ${formatBytes.format(download.totalBytes)} B` : received
      detail.append(title, node('small', `${status} · ${progress}`))
      if (download.interruptReason) {
        const reason = download.interruptReason === 'BROWSER_RESTARTED'
          ? t('请在浏览器下载列表核对', 'Check the browser downloads list')
          : download.interruptReason
        detail.append(node('small', reason))
      }
      if (download.status === 'in-progress') {
        const bar = node('progress')
        bar.setAttribute('aria-label', status)
        if (download.totalBytes > 0) {
          bar.max = download.totalBytes
          bar.value = download.receivedBytes
        }
        detail.append(bar)
      }
      state.append(detail)
    }
    if (task.downloadsTruncated) {
      state.append(node('small', t('任务面板仅显示部分下载', 'Some downloads are omitted here')))
    }
    if (waiting && !hasDialog) {
      const instruction = task.queryStatus === 'login-required' || task.waitStatus === 'login-required'
        ? t('请接管并登录，完成后交还给 Agent。', 'Take over to sign in, then return to Agent.')
        : task.queryStatus === 'verification-required'
          ? t('请接管并完成页面安全验证，然后交还给 Agent。', 'Complete the security check, then return to Agent.')
          : t('请接管页面，完成操作后交还给 Agent。', 'Take over the page, then return to Agent.')
      const nextAction = node('p', instruction)
      nextAction.className = 'task-next-action'
      state.append(nextAction)
    }
    const actions = node('td')
    function addAction(action, text, disabled, tabId) {
      const button = node('button', text)
      button.type = 'button'
      button.dataset.action = action
      button.dataset.taskId = task.taskId
      if (tabId !== undefined) button.dataset.tabId = String(tabId)
      button.disabled = disabled
      button.addEventListener('click', () => {
        const card = cards.get(task.taskId)
        if (card && action === 'handoff') {
          openPreview(card)
          act(task, action, tabId ?? task.tabId)
        } else if (card && action === 'show' && tabId === undefined) {
          openPreview(card)
        } else {
          act(task, action, tabId)
        }
      })
      if (focused?.taskId === task.taskId && focused.action === action &&
          focused.tabId === button.dataset.tabId) focusReplacement = button
      actions.append(button)
    }
    if (task.tabOpen) {
      addAction('show', task.panelState === 'human' ? t('继续操作', 'Continue here') : t('放大预览', 'Enlarge preview'), false)
    }
    if (task.panelState === 'completed' && hasWindow(task)) {
      addAction('open-page', task.retainedByUser ? t('继续操作', 'Continue here') : openPageLabel,
        task.busy || hasDialog, task.tabId)
    } else if (task.panelState === 'human') {
      addAction('resume', t('交还给 Agent', 'Return to Agent'), task.busy || hasDialog)
    } else if (!hasDialog && task.tabOpen && ['running', 'waiting'].includes(task.panelState)) {
      addAction('handoff', t('接管', 'Take over'), task.busy)
    }
    for (const member of task.tabs ?? []) {
      if (member.selected) continue
      const related = node('div')
      related.className = 'task-tab-id'
      const label = node('bdi', member.tabTitle || `#${member.tabId}`)
      related.append(label)
      tab.append(related)
      if (task.panelState === 'completed') {
        addAction('open-page', `${task.retainedByUser ? t('继续操作', 'Continue here') : openPageLabel} #${member.tabId}`,
          task.busy || hasDialog, member.tabId)
      } else {
        addAction('show', t(`定位 #${member.tabId}`, `Locate #${member.tabId}`), false, member.tabId)
      }
      if (!hasDialog && ['running', 'waiting'].includes(task.panelState)) {
        addAction('handoff', t(`接管 #${member.tabId}`, `Take over #${member.tabId}`), task.busy, member.tabId)
      }
    }
    row.append(shop, tab, state, actions)
    return row
  })
  for (const id of promptDrafts.keys()) {
    if (!activeDialogIds.has(id)) promptDrafts.delete(id)
  }
  $('tasks').replaceChildren(...rows)
  if (focusReplacement && !focusReplacement.disabled) focusReplacement.focus()
  $('empty').hidden = !loaded || rows.length > 0
}

const delayKeys = ['leaveMs', 'motionMs', 'interactionMs']
$('input-form').addEventListener('submit', async event => {
  event.preventDefault()
  const values = Object.fromEntries(delayKeys.map(k => [k, Math.round($(k).valueAsNumber * 1000)]))
  if (values.leaveMs > values.motionMs || values.motionMs > values.interactionMs) {
    $('input-note').textContent = t('请从左到右设置不递减的时间。', 'Use increasing or equal delays in the order shown.')
    return
  }
  try {
    const result = await command({method: 'task.input-delays', ...values})
    if (!result.ok) throw new Error()
    $('input-note').textContent = t('已保存。', 'Saved. ') + labels['input-note']
  } catch {
    $('input-note').textContent = t('保存失败，请重新检查时间。', 'Could not save. Check the delays.')
  }
})

async function loadTasks() {
  try {
    const result = await command({method: 'task.list', includeFailed: true})
    if (result.inputDelays && $('input-settings').hidden) {
      for (const key of delayKeys) $(key).value = result.inputDelays[key] / 1000
      $('input-settings').hidden = false
    }
    if (!result.ok) throw new Error(result.error?.code)
    const tasks = result.tasks.sort((a, b) =>
      (b.createdAt ?? b.updatedAt) - (a.createdAt ?? a.updatedAt) || b.tabId - a.tabId)
    if (!loaded || JSON.stringify(tasks) !== JSON.stringify(current)) {
      current = tasks
      loaded = true
      render()
    }
    if (pollError) message('')
    pollError = false
  } catch (error) {
    pollError = true
    message(errors[error.message] ?? t('暂时无法读取任务。', 'Tasks could not be loaded.'), true)
  } finally {
    refreshPending = undefined
  }
}

function refresh() {
  refreshPending ??= loadTasks()
  return refreshPending
}

async function act(task, action, tabId, dialog, decision) {
  if (actionPending) return
  actionPending = true
  let notice = ''
  let failed = false
  try {
    const result = await command({
      // Show the existing WebContents without reviving a terminal task.
      method: action === 'open-page' ? 'task.show' : 'task.' + action,
      ...(action === 'handoff' && !task.sharedWindow && preview.open && expanded.task.taskId === task.taskId
        ? {inline: true, ...placement()} : {}),
      taskId: task.taskId,
      expectedState: task.panelState,
      ...(tabId === undefined ? {} : {tabId}),
      ...(dialog === undefined ? {} : {dialogId: dialog.dialogId}),
      ...(decision === undefined ? {} : {decision}),
      ...(decision === 'accept' && promptDrafts.has(dialog.dialogId)
        ? {promptText: promptDrafts.get(dialog.dialogId)} : {}),
    })
    if (!result.ok) throw new Error(result.error?.code)
    if (action === 'open-page') {
      if (!result.tabActivated) throw new Error('TASK_TAB_UNAVAILABLE')
      if (preview.open && expanded.task.taskId === task.taskId) preview.close()
    }
    if (action === 'handoff' && !result.embedded && !result.tabActivated) throw new Error('TASK_TAB_UNAVAILABLE')
    if (result.embedded && preview.open && expanded.task.taskId === task.taskId &&
        expanded.task.tabId !== result.tabId) {
      expanded.task = result
      expanded.next = 0
      expanded.image.hidden = true
      expanded.placeholder.hidden = false
    }
    if (action === 'resume') notice = t('控制权已交回 Agent。', 'Control returned to the Agent.')
  } catch (error) {
    failed = true
    notice = errors[error.message] ?? t('操作未完成，请刷新任务状态。', 'The action did not complete. Refresh the task status.')
  } finally {
    await refreshPending
    await refresh()
    actionPending = false
    if (notice) message(notice, failed)
    if (preview.open && expanded.task.taskId === task.taskId) {
      syncPreview()
      if (failed) {
        hint.classList.add('error')
        hint.textContent = notice
      }
    }
  }
}

$('refresh').addEventListener('click', refresh)
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refresh()
})
setInterval(() => {
  if (!document.hidden && !actionPending) refresh()
}, 1500)
refresh()
