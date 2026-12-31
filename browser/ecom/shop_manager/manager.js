// Copyright 2026 Ecom Authors. MPL-2.0.
import './strings.m.js'
import { refreshRoutingView } from './routing.js'
import { sendWithPromise } from 'chrome://resources/js/cr.js'
import { loadTimeData } from 'chrome://resources/js/load_time_data.js'
import {
  filterShops,
  shopRequest,
  iconNames,
  appearanceRequest,
  hasEnabledDeletionRules,
  deletionRequest,
  displayPlatform,
  homePresets,
  normalizeHomeUrl,
  homeLabel,
  taobaoAccountType,
  lastCheckTime,
} from './model.js'

const zh = {
  newGroup: '＋ 新建分类', editGroup: '编辑分类', groupName: '分类名称',
  assignGroup: '设置分类', deleteGroup: '删除分类', groupSearch: '搜索名称',
  confirmGroup: '删除此分类？账号和登录状态会保留。',
  selectedCount: n => '已选择 ' + n + ' 项', noMatch: '没有匹配项',
  INVALID_GROUP_NAME: '请填写有效的分类名称，“全部账号”和“未分类”为保留名称。',
  DUPLICATE_GROUP: '这个分类名称已存在。',
  GROUPS_CHANGED: '分类已更新，请关闭后重新编辑。',
  agentTasks: 'Agent 任务',
  browserEnvironment: '浏览器环境配置',
  browserAppearance: '浏览器外观设置',
  moreSettings: '更多设置',
  containerSummary: '容器预览',
  browserLanguage: '网页语言',
  browserTimezone: '时区',
  environmentInherit: '跟随浏览器环境',
  localeRestartHint: '保存语言或时区后，请重启 Ecom 以应用完整设置。',
  webRtcPolicy: 'WebRTC 网络策略',
  webRtcInherit: '跟随浏览器',
  webRtcRestricted: '限制非代理 UDP',
  webRtcHint: '仅作用于此容器。保存后重新打开容器标签页即可应用，部分实时通话可能受影响。',
  containerEnvironmentHint: '每个账号使用独立的容器会话和密码库。',
  back: '返回',
  accountInfo: '账号信息',
  siteSettings: '首页与登录站点',
  platformWebsite: '平台官网',
  platformIconUrl: '图标链接（选填）',
  platformCategory: '平台分类',
  allPlatforms: '全部平台',
  createCredentialHint: '账号密码选填。预设平台会自动绑定登录站点。',
  credentials: '登录账号密码',
  credentialSite: '实际登录页 HTTPS 地址',
  credentialUsername: '登录账号',
  credentialSellerAccount: '卖家账号／主账号',
  credentialWdtUsername: '账号名／手机号',
  credentialPassword: '登录密码',
  sellerLogin: '打开时自动登录',
  arkLoginOn: '开启 · 自动勾选用户协议和隐私政策并登录',
  wdtLoginOn: '开启 · 同意慧策《隐私政策》和《服务协议》并登录',
  buyerLoginOn: '开启 · 自动勾选同意淘宝登录协议并登录',
  sellerLoginOn: '开启 · 预填账号密码后自动点击登录',
  sellerLoginOff: '关闭 · 手动点击登录',
  credentialSave: '加密保存凭证',
  credentialSaved: '密码已保存，留空可保留原密码',
  credentialEmpty: '尚未保存凭证',
  credentialHint: '保存后会显示登录站点和保存状态。账号密码框用于录入或更新。',
  INVALID_CREDENTIALS: '请输入登录页地址、账号和密码',
  INVALID_WANGDIANTONG_CREDENTIALS: '请填写旺店通的卖家账号、账号名和密码，并使用慧策登录站点。',
  ENCRYPTION_UNAVAILABLE: '系统加密不可用，凭证未保存',
  workspace: '我的工作空间',
  title: '店铺管理',
  intro: '管理平台账号与登录状态，在同一个浏览器中切换店铺。',
  all: '全部账号',
  ungrouped: '未分类',
  taobao: '淘宝 / 天猫',
  general: '普通容器',
  local: '会话保存在本机 Ecom',
  add: '添加店铺',
  search: '搜索店铺名称、账号或店铺 ID',
  refresh: '检查登录状态',
  refreshingLogin: '正在检查登录…',
  refreshLoginTitle: '重新核验所有支持登录检查的账号',
  allStates: '全部',
  ready: '身份已核验',
  pending: '待处理',
  shop: '店铺名称',
  platform: '所属平台',
  account: '平台账号',
  status: '登录 / 核验状态',
  checked: '上次核验',
  actions: '操作',
  moreActions: '更多操作',
  accountDetails: '平台与登录详情',
  empty: '暂无匹配的店铺',
  emptyHint: '添加店铺，或调整搜索和筛选条件。',
  tabHint: '同店共用会话 · 不同店铺独立标签标识',
  serviceNote:
    '每个店铺使用独立会话，在同一 Ecom 窗口中打开。此处核验生意参谋身份；千牛、万相台的登录与授权在各自页面确认。',
  appearance: '容器外观设置',
  newAccount: '新建平台账号',
  createHint:
    '创建专属容器后，在平台网页完成登录，再回到这里核验并确认店铺身份。',
  shopName: '店铺名称',
  namePlaceholder: '例如：我的旗舰店',
  stepCreate: '创建容器',
  stepLogin: '平台登录',
  stepVerify: '核验并完成',
  cancel: '取消',
  createLogin: '创建并登录',
  verification: '平台身份核验',
  confirmTitle: '确认登录的店铺',
  confirmHint:
    '请核对平台识别的名称和账号。确认后，该容器将绑定以下身份；名称有差异时，请先确认属于目标店铺。',
  later: '稍后确认',
  confirm: '确认店铺并完成',
  displayName: '容器名称',
  platformName: '平台识别名称',
  shopId: '店铺 ID',
  accountId: '账号 ID',
  open: '打开',
  verify: '核验',
  finish: '确认身份',
  configure: '设为淘宝店铺',
  sycm: '生意参谋',
  qianniu: '千牛',
  alimama: '万相台',
  service: '服务入口',
  noIdentity: '尚未核验',
  never: '—',
  busy: '处理中…',
  count: (n) => `共 ${n} 个账号`,
  'unconfigured': '普通容器',
  'awaiting-login': '待登录',
  'verification-required': '需登录或验证',
  'awaiting-confirmation': '已识别，待确认',
  'identity-mismatch': '账号与绑定店铺不符',
  error: '操作未完成，请稍后重试。',
  IDENTITY_UNAVAILABLE:
    '暂未能读取平台身份。请在此店铺的生意参谋页面检查登录及验证状态，再重新核验。',
  SHOP_IDENTITY_MISMATCH:
    '当前账号与此容器绑定的店铺不符，已停止取数。请在此容器内恢复正确账号。',
  CONTAINER_NAME_EXISTS: '已有同名容器，请在列表中配置该容器。',
  STALE_IDENTITY_CANDIDATE: '核验结果已失效，请重新核验后确认。',
  CONTAINERS_UNAVAILABLE: '请先在容器外观设置中启用容器。',
  BUSY: '该容器正在核验，请等待完成。',
}
const en = {
  newGroup: '＋ New group', editGroup: 'Edit group', groupName: 'Group name',
  assignGroup: 'Set groups', deleteGroup: 'Delete group', groupSearch: 'Search names',
  confirmGroup: 'Delete this group? Accounts and sessions will be preserved.',
  selectedCount: n => n + ' selected', noMatch: 'No matches',
  INVALID_GROUP_NAME: 'Enter a valid name. All accounts and Uncategorized are reserved.',
  DUPLICATE_GROUP: 'This group name already exists.',
  GROUPS_CHANGED: 'Groups changed. Close and reopen the editor.',
  agentTasks: 'Agent tasks',
  browserEnvironment: 'Browser environment',
  browserAppearance: 'Browser appearance',
  moreSettings: 'More settings',
  containerSummary: 'Container preview',
  browserLanguage: 'Website language',
  browserTimezone: 'Time zone',
  environmentInherit: 'Follow browser environment',
  localeRestartHint: 'Restart Ecom after saving language or time zone to apply all changes.',
  webRtcPolicy: 'WebRTC network policy',
  webRtcInherit: 'Follow browser',
  webRtcRestricted: 'Restrict non-proxied UDP',
  webRtcHint: 'Applies to this container. Reopen its tabs after saving. Some real-time calls may be affected.',
  containerEnvironmentHint: 'Each account uses a separate container session and password store.',
  back: 'Back',
  accountInfo: 'Account information',
  siteSettings: 'Homepage and sign-in site',
  platformWebsite: 'Platform website',
  platformIconUrl: 'Icon URL (optional)',
  platformCategory: 'Platform category',
  allPlatforms: 'All platforms',
  createCredentialHint: 'Credentials are optional. Presets supply the sign-in site.',
  credentials: 'Login credentials',
  credentialSite: 'HTTPS sign-in page URL',
  credentialUsername: 'Username',
  credentialSellerAccount: 'Seller account / primary account',
  credentialWdtUsername: 'Account name / mobile number',
  credentialPassword: 'Password',
  sellerLogin: 'Sign in on open',
  arkLoginOn: 'On · Accept User Agreement and Privacy Policy and sign in',
  wdtLoginOn: 'On · Accept Huice Privacy Policy and Service Agreement and sign in',
  buyerLoginOn: 'On · Accept the Taobao agreements and sign in',
  sellerLoginOn: 'On · Submit the autofilled sign-in form',
  sellerLoginOff: 'Off · Sign in manually',
  credentialSave: 'Save encrypted credentials',
  credentialSaved: 'Password saved. Leave it blank to keep it.',
  credentialEmpty: 'No credentials saved',
  credentialHint: 'Saved status and sign-in site are shown here. Use the fields to add or replace credentials.',
  INVALID_CREDENTIALS: 'Enter the sign-in URL, username and password',
  INVALID_WANGDIANTONG_CREDENTIALS: 'Enter the seller account, account name and password for the Huice sign-in site.',
  ENCRYPTION_UNAVAILABLE: 'System encryption is unavailable. Credentials were not saved.',
  workspace: 'MY WORKSPACE',
  title: 'Shop manager',
  intro: 'Manage accounts and sign-in status in one browser.',
  all: 'All accounts',
  ungrouped: 'Uncategorized',
  taobao: 'Taobao / Tmall',
  general: 'General containers',
  local: 'Sessions stored in this Ecom',
  add: 'Add shop',
  search: 'Search shop, account or shop ID',
  refresh: 'Check sign-in',
  refreshingLogin: 'Checking sign-in…',
  refreshLoginTitle: 'Check sign-in again for all supported accounts',
  allStates: 'All',
  ready: 'Identity verified',
  pending: 'Needs attention',
  shop: 'Shop name',
  platform: 'Platform',
  account: 'Platform account',
  status: 'Sign-in / verification',
  checked: 'Last verified',
  actions: 'Actions',
  moreActions: 'More actions',
  accountDetails: 'Platform and sign-in details',
  empty: 'No matching shops',
  emptyHint: 'Add a shop or adjust your search and filters.',
  tabHint: 'Shared shop session · Distinct container tabs',
  serviceNote:
    'Each shop has an isolated session and opens in this Ecom window. Identity checks use SYCM; check Qianniu and Alimama sign-in and permissions in their pages.',
  appearance: 'Container appearance',
  newAccount: 'NEW PLATFORM ACCOUNT',
  createHint:
    'Create a container, sign in on the platform, then return to verify and confirm its identity.',
  shopName: 'Shop name',
  namePlaceholder: 'For example: My flagship store',
  stepCreate: 'Create container',
  stepLogin: 'Sign in',
  stepVerify: 'Verify and finish',
  cancel: 'Cancel',
  createLogin: 'Create and sign in',
  verification: 'PLATFORM IDENTITY',
  confirmTitle: 'Confirm this shop',
  confirmHint:
    'Check the platform name and account. Confirmation binds this identity to the container. Resolve any name differences before continuing.',
  later: 'Confirm later',
  confirm: 'Confirm shop and finish',
  displayName: 'Container name',
  platformName: 'Platform name',
  shopId: 'Shop ID',
  accountId: 'Account ID',
  open: 'Open',
  verify: 'Verify',
  finish: 'Confirm',
  configure: 'Set up Taobao',
  sycm: 'SYCM',
  qianniu: 'Qianniu',
  alimama: 'Alimama',
  service: 'Service',
  noIdentity: 'Not verified',
  never: '—',
  busy: 'Working…',
  count: (n) => `${n} accounts`,
  'unconfigured': 'General container',
  'awaiting-login': 'Awaiting sign-in',
  'verification-required': 'Sign-in or verification required',
  'awaiting-confirmation': 'Identity found; confirm',
  'identity-mismatch': 'Account differs from bound shop',
  error: 'Unable to complete. Please try again.',
  IDENTITY_UNAVAILABLE:
    'Platform identity is unavailable. Check sign-in and verification on this shop’s SYCM page, then verify again.',
  SHOP_IDENTITY_MISMATCH:
    'The account differs from the bound shop. Data requests stopped. Restore the correct account in this container.',
  CONTAINER_NAME_EXISTS:
    'A container with this name exists. Configure it in the list.',
  STALE_IDENTITY_CANDIDATE:
    'This identity result expired. Verify again before confirming.',
  CONTAINERS_UNAVAILABLE: 'Enable containers in the appearance settings first.',
  BUSY: 'This container is being verified. Please wait.',
}
Object.assign(zh, {
  title: '账号管理',
  add: '添加账号',
  shop: '账号名称',
  shopName: '账号名称',
  editTitle: '管理账号容器',
  newAccount: '新建账号',
  search: '搜索账号名称、平台账号或店铺 ID',
  homePreset: '常用首页',
  homeUrl: '登录首页 URL',
  homeHint: '选择常用入口或填写自己的页面网址，打开时使用这个账号的容器。',
  customUrl: '自定义 URL',
  INVALID_HOME_URL: '请填写不含账号密码的有效 HTTPS 页面网址。',
  buyerPurposeNote: '买家账号使用淘宝首页；买家登录状态以淘宝网页为准。',
  accountType: '账号用途',
  merchant: '商家账号',
  buyer: '买家账号',
  buyerAccount: '淘宝买家账号',
  buyerLoginUnknown: '买家登录状态待核验',
  buyerNeedsLogin: '淘宝账号需登录',
  pinduoduoNeedsLogin: '拼多多商家后台需登录',
  douyinNeedsLogin: '抖音网页版需登录',
  douyinNeedsPage: '打开抖音网页版后核验',
  xiaohongshuNeedsLogin: '小红书千帆后台需登录',
  xiaohongshuFrontNeedsLogin: '小红书前台需登录',
  xiaohongshuFrontNeedsPage: '打开小红书前台后核验',
  taobaoHome: '淘宝首页',
  ACCOUNT_TYPE_CHANGE_REQUIRES_NEW_CONTAINER:
    '已配置账号用途保持不变，其他用途请添加新容器。',
  loggedIn: '已登录',
  serviceNote:
    '每个店铺在独立会话中打开标签。登录状态按服务自动检查；店铺身份单独确认，未接入核验的平台请在网页确认登录。',
  platformPending: '创建后，请在打开的平台页面登录并确认账号。',
  customPlatformName: '其他平台名称',
  entryUrl: '登录网址（HTTPS）',
  unassigned: '平台待设置',
  home: '商家后台',
  configure: '设置平台',
  'unconfigured': '平台待设置',
  'verification-unavailable': '自动登录核验待接入',
  PLATFORM_VERIFICATION_UNAVAILABLE:
    '该平台的自动核验尚未接入，请在平台网页确认登录。',
  INVALID_PLATFORM_INPUT: '请填写自定义平台名称和有效的 HTTPS 登录网址。',
  PLATFORM_CHANGE_REQUIRES_NEW_CONTAINER:
    '已配置平台保持原有会话归属；其他平台请添加新容器。',
  'signed-in': '已登录 · 登录已核验',
  noIdentity: '店铺身份待确认',
  boundIdentityHint: '已绑定身份，本次尚未重新核对',
  loginService: '登录检查：生意参谋',
  LOGIN_CHECK_UNAVAILABLE: '暂时无法确认登录状态，请在原容器检查该服务。',
  checked: '上次检测时间',
  icon: '容器图标',
  themeColor: '主题色',
  edit: '管理',
  editTitle: '管理店铺容器',
  editHint: '修改名称与外观会保留原有容器 ID、登录会话和账号绑定。',
  save: '保存',
  delete: '删除',
  deleteTitle: '删除账号容器',
  deleteHint:
    '删除后，此容器及其登录会话将无法继续使用；网站数据由原生容器清理机制处理。其他容器保持不变。此操作不可撤销。',
  deleteConfirm: '确认删除容器',
  deleteRoutingRules: '引用此容器的网址打开规则',
  deleteRoutingOpen: '前往网址打开规则',
  deleteRuleEnabled: '已开启',
  deleteRuleDisabled: '已关闭',
  openTabs: '尚未关闭的标签页',
  validity: '登录有效期',
  platformExpiry: '平台未提供准确期限',
  cookieReference: 'Cookie 到期参考',
  sessionExpiry: '含会话 Cookie；有效期由平台决定',
  autoHint:
    '后台约每 15 分钟检查；返回时刷新超过 5 分钟的状态，异常时延后重试。Cookie 到期日仅供参考。',
  checking: '正在自动检查…',
  ready: '已登录 · 已核验',
  'awaiting-confirmation': '已登录，待确认店铺',
  'verification-required': '登录状态待确认',
  'login-required': '生意参谋需登录',
  CONTAINER_IN_USE: '请先关闭该容器的所有标签页，再重新发起删除。',
  CONTAINER_ROUTING_RULE_IN_USE: '请先关闭引用此容器的规则，或为这些规则更换目标容器，再重新发起删除。',
  DELETE_CONFIRMATION_REQUIRED: '删除预览已失效，请重新确认。',
  INVALID_CONTAINER_APPEARANCE: '请填写有效名称，选择图标及主题色。',
  LOGIN_REDIRECT: '该服务需要重新登录，请在原容器内完成。',
})
Object.assign(en, {
  title: 'Account manager',
  add: 'Add account',
  shop: 'Account name',
  shopName: 'Account name',
  editTitle: 'Manage account container',
  newAccount: 'NEW ACCOUNT',
  search: 'Search account or shop ID',
  homePreset: 'Common homepages',
  homeUrl: 'Login homepage URL',
  homeHint:
    'Choose an entry or enter your own URL. It opens in this account’s container.',
  customUrl: 'Custom URL',
  INVALID_HOME_URL:
    'Enter a valid HTTPS page URL without embedded credentials.',
  buyerPurposeNote:
    'Buyer accounts open Taobao. Check buyer sign-in on the Taobao page.',
  accountType: 'Account purpose',
  merchant: 'Merchant',
  buyer: 'Buyer',
  buyerAccount: 'Taobao buyer account',
  buyerLoginUnknown: 'Buyer login not verified',
  buyerNeedsLogin: 'Taobao sign-in required',
  pinduoduoNeedsLogin: 'Pinduoduo merchant sign-in required',
  xiaohongshuNeedsLogin: 'Xiaohongshu merchant sign-in required',
  xiaohongshuFrontNeedsLogin: 'Xiaohongshu storefront sign-in required',
  douyinNeedsLogin: 'Douyin website sign-in required',
  douyinNeedsPage: 'Open the Douyin website to check sign-in',
  xiaohongshuFrontNeedsPage: 'Open the Xiaohongshu storefront to check sign-in',
  taobaoHome: 'Taobao home',
  ACCOUNT_TYPE_CHANGE_REQUIRES_NEW_CONTAINER:
    'Keep the configured account purpose. Use a new container for another purpose.',
  loggedIn: 'Signed in',
  serviceNote:
    'Shops open in isolated container tabs. Login is checked per service; shop identity is confirmed separately. Use the website where automatic checks are not available.',
  platformPending:
    'After creating the container, sign in and confirm your account on the platform page.',
  customPlatformName: 'Other platform name',
  entryUrl: 'Sign-in URL (HTTPS)',
  unassigned: 'Platform not set',
  home: 'Merchant portal',
  configure: 'Set platform',
  'unconfigured': 'Platform not set',
  'verification-unavailable': 'Automatic checks not available',
  PLATFORM_VERIFICATION_UNAVAILABLE:
    'Automatic checks are not available for this platform. Check sign-in on its website.',
  INVALID_PLATFORM_INPUT:
    'Enter a custom platform name and a valid HTTPS sign-in URL.',
  PLATFORM_CHANGE_REQUIRES_NEW_CONTAINER:
    'Keep the configured platform’s session. Add a new container for another platform.',
  'signed-in': 'Signed in · login verified',
  noIdentity: 'Shop identity not confirmed',
  boundIdentityHint: 'Bound identity; not rechecked this time',
  loginService: 'Login check: SYCM',
  LOGIN_CHECK_UNAVAILABLE:
    'Unable to confirm service login. Check this container’s service session.',
  checked: 'Last checked',
  icon: 'Container icon',
  themeColor: 'Theme color',
  edit: 'Manage',
  editTitle: 'Manage container',
  editHint:
    'Changing the name or appearance preserves the container ID, session and account binding.',
  save: 'Save',
  delete: 'Delete',
  deleteTitle: 'Delete account container',
  deleteHint:
    'The container and its login session will no longer be usable. Native container cleanup handles its site data. Other containers are unaffected. This cannot be undone.',
  deleteConfirm: 'Confirm deletion',
  deleteRoutingRules: 'URL opening rules that use this container',
  deleteRoutingOpen: 'Go to URL opening rules',
  deleteRuleEnabled: 'Enabled',
  deleteRuleDisabled: 'Disabled',
  openTabs: 'Open tabs',
  validity: 'Session validity',
  platformExpiry: 'Platform expiry not provided',
  cookieReference: 'Cookie expiry reference',
  sessionExpiry: 'Includes session cookies; validity is platform-controlled',
  autoHint:
    'Background checks about every 15 minutes. Returning refreshes checks older than 5 minutes; failures retry less often. Cookie expiry is a reference.',
  checking: 'Checking automatically…',
  ready: 'Signed in · verified',
  'awaiting-confirmation': 'Signed in; confirm shop',
  'verification-required': 'Sign-in status unknown',
  'login-required': 'SYCM sign-in required',
  CONTAINER_IN_USE: 'Close this container’s tabs, then start deletion again.',
  CONTAINER_ROUTING_RULE_IN_USE:
    'Disable the rules that use this container or choose another target for them, then start deletion again.',
  DELETE_CONFIRMATION_REQUIRED:
    'The deletion preview expired. Review it again.',
  INVALID_CONTAINER_APPEARANCE: 'Enter a valid name, icon and theme color.',
  LOGIN_REDIRECT: 'Sign in to this service again in its original container.',
})
const copy = loadTimeData.getString('locale').startsWith('zh') ? zh : en
const $ = (id) => document.getElementById(id)
const text = (key) => copy[key] || key
document.documentElement.lang = copy === zh ? 'zh-CN' : 'en'
document.title = `Ecom · ${text('title')}`
document
  .querySelectorAll('[data-text]')
  .forEach((node) => (node.textContent = text(node.dataset.text)))
document
  .querySelectorAll('[data-placeholder]')
  .forEach((node) => (node.placeholder = text(node.dataset.placeholder)))
$('search').ariaLabel = text('search')
$('refresh').title = text('refreshLoginTitle')
let rows = [],
  accountGroups = [],
  scope = 'all',
  state = 'all',
  busy = false,
  manualRefresh = false,
  confirmationId
const homeDirty = { create: false, edit: false }
$('routing-nav-label').textContent = copy === zh ? '网址打开规则' : 'URL opening rules'
function showWorkspaceView() {
  const routing = location.hash === '#routing' ||
    (!location.hash && location.pathname.endsWith('/routing.html'))
  $('accounts-view').hidden = routing
  $('routing-view').hidden = !routing
  $('routing-nav').classList.toggle('selected', routing)
  if (routing) $('routing-nav').setAttribute('aria-current', 'page')
  else $('routing-nav').removeAttribute('aria-current')
  $('scopes').querySelectorAll('[data-scope]').forEach(item => {
    const selected = !routing && item.dataset.scope === scope
    item.classList.toggle('selected', selected)
    if (selected) item.setAttribute('aria-current', 'page')
    else item.removeAttribute('aria-current')
  })
  document.title = `Ecom · ${routing ? $('routing-nav-label').textContent : text('title')}`
  if (routing) void refreshRoutingView()
}
window.addEventListener('hashchange', showWorkspaceView)
showWorkspaceView()

let lastRenderedSignature = ''
let editId, deletionPlan
let platforms = []
// id, Chinese label, English label, entry, single-page password login, optional identity provider
const materialSites = [
  ['douban-movie', '豆瓣电影', 'Douban Movie', 'https://accounts.douban.com/passport/login?redir=https%3A%2F%2Fmovie.douban.com%2F', true],
  ['pinterest', 'Pinterest', 'Pinterest', 'https://www.pinterest.com/login/', true],
  ['bilibili', '哔哩哔哩', 'Bilibili', 'https://passport.bilibili.com/login', true],
  ['xinpianchang', '新片场', 'Xinpianchang', 'https://www.xinpianchang.com/'],
  ['adquan', '广告门', 'Adquan', 'https://www.adquan.com/', true],
  ['youtube', 'YouTube', 'YouTube', 'https://www.youtube.com/signin', false, 'https://accounts.google.com/'],
  ['vimeo', 'Vimeo', 'Vimeo', 'https://vimeo.com/log_in'],
  ['shotdeck', 'ShotDeck', 'ShotDeck', 'https://shotdeck.com/'],
  ['huaban', '花瓣', 'Huaban', 'https://huaban.com/'],
  ['zcool', '站酷', 'ZCOOL', 'https://passport.zcool.com.cn/loginApp.do?appId=1006&cback=https%3A%2F%2Fwww.zcool.com.cn%2F'],
  ['vcg', '视觉中国', 'VCG', 'https://www.vcg.com/'],
  ['wear', 'WEAR', 'WEAR', 'https://wear.jp/login/wear', true],
  ['pixta', 'PIXTA', 'PIXTA', 'https://pixta.jp/user_login/login', true],
  ['behance', 'Behance', 'Behance', 'https://www.behance.net/', false, 'https://auth.services.adobe.com/'],
]

function materialHint(site) {
  const host = new URL(site[5] || site[3]).hostname
  if (copy === zh) return host + (site[4]
    ? ' · 保存账号密码后，打开时会尝试自动登录。验证和协议确认由你完成。'
    : ' · 可保存账号密码，请在网站完成登录。')
  return host + (site[4]
    ? ' · Saved credentials enable automatic sign-in. Complete challenges and consent yourself.'
    : ' · You can save credentials here. Complete sign-in on the site.')
}

function syncSellerLogin(edit) {
  const platform = edit ? $('edit-platform').value : $('platform').selectedOptions[0]?.dataset.platform
  const home = $(edit ? 'edit-home-url' : 'home-url').value
  $(edit ? 'edit-wdt-login-field' : 'create-wdt-login-field').hidden =
    platform !== 'wangdiantong' || home !== 'https://login.huice.com/'
  $(edit ? 'edit-storefront-login-field' : 'create-storefront-login-field').hidden =
    platform !== 'custom' || home !== 'https://www.1688.com/'
  $(edit ? 'edit-buyer-login-field' : 'create-buyer-login-field').hidden =
    platform !== 'taobao' || home !== 'https://www.taobao.com/'
  $(edit ? 'edit-ark-login-field' : 'create-ark-login-field').hidden =
    platform !== 'xiaohongshu' || home !== 'https://ark.xiaohongshu.com/'
  $(edit ? 'edit-seller-login-field' : 'create-seller-login-field').hidden =
    !(platform === 'taobao' && home === 'https://myseller.taobao.com/') &&
    !(platform === 'pinduoduo' && home === 'https://mms.pinduoduo.com/login/?tab=1')
}

function syncPlatformFields(edit = false) {
  const prefix = edit ? 'edit-' : ''
  const selector = edit ? $('edit-platform') : $('platform')
  const platformId = edit ? selector.value : selector.selectedOptions[0]?.dataset.platform
  const option = selector.selectedOptions[0]
  const custom = platformId === 'custom'
  const wangdiantong = platformId === 'wangdiantong'
  $(edit ? 'edit-seller-account-field' : 'create-seller-account-field').hidden = !wangdiantong
  $(edit ? 'credential-seller-account' : 'create-credential-seller-account').disabled =
    busy || !wangdiantong
  $(edit ? 'edit-credential-username-label' : 'create-credential-username-label').textContent =
    text(wangdiantong ? 'credentialWdtUsername' : 'credentialUsername')
  const needsSetup = custom && (edit || !option?.dataset.homepage)
  if (!edit) {
    const site = materialSites.find(([id]) => id === selector.value)
    document.querySelector('[data-text="createCredentialHint"]').textContent =
      site ? materialHint(site) : text('createCredentialHint')
    $('platform-picker-value').textContent = option?.textContent || ''
    for (const id of ['home-url', 'create-platform-icon-url', 'create-credential-site']) {
      $(id).disabled = busy || !needsSetup
    }
    $('home-url').required = needsSetup
  }
  if (!edit)
    $('platform-support-note').textContent =
      platformId === 'taobao' ? '' : text('platformPending')
  $(prefix + 'custom-platform-fields').hidden = !needsSetup
  for (const id of ['custom-platform-name']) {
    $(prefix + id).required = needsSetup
    $(prefix + id).disabled = busy || !needsSetup
  }
  if (!homeDirty[edit ? 'edit' : 'create']) {
    const base =
      platforms.find((item) => item.id === platformId)?.entryUrl || ''
    const url = edit
      ? base
      : option?.dataset.homepage ||
        homePresets.find((item) => item.id === selector.value)?.url ||
        base
    setHomeField(prefix, url)
  }
  syncSellerLogin(edit)
  updateEditorSummary(edit ? 'edit' : 'create')
  if (edit)
    selector.disabled =
      busy || Boolean(rows.find((row) => row.id === editId)?.platform)
}
function setHomeField(prefix, url) {
  $(prefix + 'home-url').value = url || ''
  const match = homePresets.find((item) => item.url === url)
  $(prefix + 'home-preset').value = match?.id || 'custom'
}
for (const prefix of ['', 'edit-']) {
  const select = $(prefix + 'home-preset')
  for (const preset of homePresets) {
    const option = node('option', preset.names[copy === zh ? 0 : 1])
    option.value = preset.id
    select.append(option)
  }
  const custom = node('option', text('customUrl'))
  custom.value = 'custom'
  select.append(custom)
  select.addEventListener('change', () => {
    homeDirty[prefix ? 'edit' : 'create'] = true
    const preset = homePresets.find((item) => item.id === select.value)
    if (preset) setHomeField(prefix, preset.url)
    else $(prefix + 'home-url').focus()
    syncSellerLogin(Boolean(prefix))
  })
  $(prefix + 'home-url').addEventListener('input', () => {
    homeDirty[prefix ? 'edit' : 'create'] = true
    let match
    try {
      match = homePresets.find(
        (item) =>
          normalizeHomeUrl(item.url)
          === normalizeHomeUrl($(prefix + 'home-url').value),
      )
    } catch {}
    select.value = match?.id || 'custom'
    syncSellerLogin(Boolean(prefix))
  })
}
async function loadPlatforms() {
  const result = await command({ method: 'shops.platforms' })
  platforms = result.platforms
  $('platform').replaceChildren()
  $('edit-platform').replaceChildren()
  const unset = node('option', text('unassigned'))
  unset.value = ''
  $('edit-platform').append(unset)
  for (const platform of platforms) {
    const label = displayPlatform({ platform: platform.id }, copy === zh)
    for (const selector of [$('edit-platform')]) {
      const option = node('option', label)
      option.value = platform.id
      selector.append(option)
    }
  }
  const chinese = copy === zh
  const groups = [
    [chinese ? '电商后台' : 'Merchant back offices', [
      ['sycm', 'taobao', '淘宝生意参谋后台', 'Taobao SYCM'],
      ['qianniu', 'taobao', '淘宝千牛后台', 'Taobao Qianniu'],
      ['alimama', 'taobao', '万相台', 'Alimama'],
      ['pinduoduo', 'pinduoduo', '拼多多商家后台', 'Pinduoduo Merchant'],
      ['jd', 'jd', '京东商家后台', 'JD Merchant'],
      ['douyin', 'douyin', '抖店后台', 'Douyin Merchant'],
      ['douyin-creator', 'douyin', ...homePresets.find(item => item.id === 'douyin-creator').names],
      ['xiaohongshu', 'xiaohongshu', '小红书千帆后台', 'Xiaohongshu Merchant'],
      ['1688-seller', 'custom', '1688卖家后台', '1688 Seller', 'https://work.1688.com/home/seller.htm'],
      ['jd-insight', 'jd', '京东商智后台', 'JD Business Intelligence', 'https://sz.jd.com/'],
      ['kuaishou-shop', 'custom', '快手小店后台', 'Kuaishou Shop', 'https://s.kwaixiaodian.com/'],
      ['temu', 'custom', 'Temu拼多多跨境卖家中心', 'Temu Seller Center', 'https://seller.temu.com/seller/login'],
      ['tiktok-shop', 'custom', 'TikTok商家后台', 'TikTok Shop Seller Center', ''],
      ['taofactory', 'custom', '淘工厂后台', 'Taobao Factory', ''],
      ['shein', 'custom', 'SHEIN全球商家中心', 'SHEIN Seller Center', 'https://sbn-prod01.sheincorp.cn/'],
      ['amazon-seller', 'custom', '亚马逊卖家后台', 'Amazon Seller Central', ''],
      ['ebay', 'custom', 'eBay', 'eBay', 'https://www.ebay.com/'],
      ['ozon', 'custom', 'Ozon', 'Ozon', 'https://www.ozon.ru/'],
      ['shopee', 'custom', 'Shopee', 'Shopee', ''],
      ['lazada', 'custom', 'Lazada', 'Lazada', ''],
      ['emag', 'custom', 'eMAG', 'eMAG', 'https://www.emag.ro/'],
      ['meituan-seller', 'custom', '美团外卖商家端', 'Meituan Merchant', ''],
      ['eleme-seller', 'custom', '饿了么零售商家端', 'Ele.me Retail Merchant', ''],
      ['jd-now', 'custom', '京东秒送商家端', 'JD Now Merchant', ''],
      ['meituan-qnh', 'custom', '美团牵牛花系统', 'Meituan Qianniuhua', ''],
      ['walmart', 'custom', '沃尔玛', 'Walmart', 'https://www.walmart.com/'],
      ['depop', 'custom', 'Depop', 'Depop', 'https://www.depop.com/'],
      ['mercari', 'custom', 'Mercari', 'Mercari', ''],
      ['coupang', 'custom', 'Coupang', 'Coupang', 'https://www.coupang.com/'],
      ['dewu', 'custom', '得物', 'Dewu', 'https://www.dewu.com/'],
      ['aliexpress-seller', 'custom', '速卖通后台', 'AliExpress Seller', ''],
      ['jd-jingmai', 'jd', '京东京麦工作台', 'JD Jingmai', 'https://shop.jd.com/jdm/home'],
      ['alibaba', 'custom', '阿里巴巴', 'Alibaba.com', 'https://www.alibaba.com/'],
      ['wechat-shop', 'custom', '微信小店', 'WeChat Shop', ''],
      ['vip', 'custom', '唯品会', 'VIP.com', 'https://www.vip.com/'],
    ]],
    [chinese ? '电商前台' : 'Storefronts', [
      ['taobao', 'taobao', '淘宝首页', 'Taobao'],
      ['tmall', 'taobao', '天猫前台', 'Tmall', 'https://www.tmall.com/'],
      ['jd-home', 'jd', '京东前台', 'JD Storefront', 'https://www.jd.com/'],
      ['1688-home', 'custom', '1688前台', '1688 Storefront', 'https://www.1688.com/'],
      ['amazon-home', 'custom', '亚马逊前台', 'Amazon Storefront', 'https://www.amazon.com/'],
    ]],
    [chinese ? '社媒' : 'Social media', [
      ['douyin-home', 'douyin', '抖音', 'Douyin', 'https://www.douyin.com/'],
      ['rednote', 'xiaohongshu', '小红书', 'RedNote', 'https://www.xiaohongshu.com/'],
      ['kuaishou', 'custom', '快手', 'Kuaishou', 'https://www.kuaishou.com/'],
      ['zhihu', 'custom', '知乎', 'Zhihu', 'https://www.zhihu.com/'],
      ['baijiahao', 'custom', '百家号', 'Baijiahao', 'https://baijiahao.baidu.com/'],
      ['ixigua', 'custom', '西瓜视频', 'Xigua Video', 'https://www.ixigua.com/'],
      ['haokan', 'custom', '好看视频', 'Haokan Video', 'https://haokan.baidu.com/'],
      ['douban', 'custom', '豆瓣', 'Douban', 'https://www.douban.com/'],
      ['jianshu', 'custom', '简书', 'Jianshu', 'https://www.jianshu.com/'],
      ['weibo', 'custom', '微博', 'Weibo', 'https://weibo.com/'],
    ]],
    [chinese ? '邮箱' : 'Email', [
      ['qq-mail', 'custom', '腾讯QQ邮箱', 'QQ Mail', 'https://mail.qq.com/'],
      ['qq-enterprise', 'custom', '腾讯企业邮箱', 'Tencent Exmail', 'https://exmail.qq.com/'],
      ['163', 'custom', '网易163邮箱', '163 Mail', 'https://mail.163.com/'],
      ['126', 'custom', '网易126邮箱', '126 Mail', 'https://mail.126.com/'],
      ['yeah', 'custom', '网易yeah邮箱', 'Yeah Mail', 'https://www.yeah.net/'],
      ['sohu', 'custom', '搜狐邮箱', 'Sohu Mail', 'https://mail.sohu.com/'],
      ['sina', 'custom', '新浪邮箱', 'Sina Mail', 'https://mail.sina.com.cn/'],
      ['189', 'custom', '189邮箱', '189 Mail', 'https://mail.189.cn/'],
      ['139', 'custom', '139邮箱', '139 Mail', 'https://mail.10086.cn/'],
      ['ali-mail', 'custom', '阿里个人邮箱', 'AliMail', 'https://mail.aliyun.com/'],
      ['ali-enterprise', 'custom', '阿里企业邮箱', 'Alibaba Enterprise Mail', 'https://qiye.aliyun.com/'],
      ['gmail', 'custom', 'Gmail邮箱', 'Gmail', 'https://mail.google.com/'],
      ['outlook', 'custom', 'Outlook邮箱', 'Outlook', 'https://outlook.live.com/'],
      ['zoho', 'custom', 'Zoho邮箱', 'Zoho Mail', 'https://mail.zoho.com/'],
    ]],
    [chinese ? '素材网站' : 'Stock & reference sites',
      materialSites.map(([id, zh, en, url]) => [id, 'custom', zh, en, url])],
    [chinese ? 'ERP账号' : 'ERP accounts', [
      ['wangdiantong', 'wangdiantong', '旺店通', 'Wangdiantong'],
    ]],
    [chinese ? '自定义平台' : 'Custom platforms', [
      ['custom', 'custom', '自定义平台', 'Custom platform'],
    ]],
  ]
  for (const [label, entries] of groups) {
    const group = node('optgroup')
    group.label = label
    for (const [id, platform, zhLabel, enLabel, homepage] of entries) {
      if (!platforms.some((item) => item.id === platform)) continue
      const option = node('option', chinese ? zhLabel : enLabel)
      option.value = id
      option.dataset.platform = platform
      if (homepage) option.dataset.homepage = homepage
      if (platform === 'custom' && id !== 'custom') option.dataset.platformName = option.textContent
      group.append(option)
    }
    if (group.children.length) $('platform').append(group)
  }
  buildPlatformPicker()
  $('platform').value = 'qianniu'
  syncPlatformFields()
  syncPlatformFields(true)
}
$('platform').addEventListener('change', () => {
  homeDirty.create = false
  if ($('platform').value !== 'wangdiantong') $('create-credential-seller-account').value = ''
  $('create-credential-username').value = ''
  $('create-credential-password').value = ''
  $('create-credential-site').value = ''
  $('create-platform-icon-url').value = ''
  $('custom-platform-name').value = $('platform').selectedOptions[0]?.dataset.platformName || ''
  syncPlatformFields()
})
function buildPlatformPicker() {
  const select = $('platform')
  const groups = [...select.children]
  const categories = $('platform-category')
  const options = $('platform-options')
  categories.setAttribute('aria-label', text('platformCategory'))
  options.setAttribute('aria-label', text('platform'))
  function show(group, active) {
    for (const item of categories.children)
      item.setAttribute('aria-pressed', String(item === active))
    options.replaceChildren()
    for (const option of group ? group.children : select.options) {
      const item = node('button', option.textContent)
      item.type = 'button'
      item.addEventListener('click', () => {
        select.value = option.value
        select.dispatchEvent(new Event('change'))
        setOpen(false)
        $('platform-picker-button').focus()
      })
      options.append(item)
    }
    options.scrollTop = 0
  }
  for (const group of [null, ...groups]) {
    const item = node('button', (group?.label || text('allPlatforms')) + ' ›')
    item.type = 'button'
    item.addEventListener('click', () => show(group, item))
    categories.append(item)
  }
  show(null, categories.firstElementChild)
  const trigger = $('platform-picker-button')
  const menu = $('platform-picker-menu')
  function setOpen(open) {
    menu.hidden = !open
    trigger.setAttribute('aria-expanded', String(open))
  }
  trigger.addEventListener('click', () => setOpen(menu.hidden))
  $('create-dialog').addEventListener('click', (event) => {
    if (!event.target.closest('.platform-picker')) setOpen(false)
  })
  $('create-dialog').addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !menu.hidden) {
      event.preventDefault()
      setOpen(false)
      trigger.focus()
    }
  })
  $('create-dialog').addEventListener('close', () => setOpen(false))
}
$('edit-platform').addEventListener('change', () => syncPlatformFields(true))
// Brave's eight Leo primitive-60 colors, in container picker order.
const appearancePalette = [
  ['#ff3c36', '红色', 'Red'],
  ['#f45202', '橙色', 'Orange'],
  ['#b08c00', '黄色', 'Yellow'],
  ['#2fab5f', '绿色', 'Green'],
  ['#35a0b4', '青色', 'Teal'],
  ['#488cff', '蓝色', 'Blue'],
  ['#9973f8', '紫色', 'Purple'],
  ['#ff1593', '粉色', 'Pink'],
]
function previewAppearance(prefix) {
  const color = $(prefix + '-color').value
  $(prefix + '-summary-avatar').style.backgroundColor = color
  $(prefix + '-summary-icon').src = 'icons/' + $(prefix + '-icon').value + '.svg'
  updateEditorSummary(prefix)
  const colors = $(prefix + '-colors')
  const legacy = colors.querySelector('.legacy-swatch')
  legacy.hidden = appearancePalette.some(([value]) => value === color)
  legacy.dataset.value = color
  legacy.style.backgroundColor = color
  for (const button of colors.children)
    button.setAttribute('aria-pressed', String(button.dataset.value === color))
  for (const button of $(prefix + '-icons').children) {
    button.style.backgroundColor = color
    button.setAttribute('aria-pressed', String(button.dataset.value === $(prefix + '-icon').value))
  }
}
function updateEditorSummary(prefix) {
  const editing = prefix === 'edit'
  $(prefix + '-summary-name').textContent =
    $(editing ? 'edit-name' : 'shop-name').value.trim() || text('namePlaceholder')
  $(prefix + '-summary-platform').textContent =
    $(editing ? 'edit-platform' : 'platform').selectedOptions[0]?.textContent || ''
}

for (const [prefix, id] of [['create', 'shop-name'], ['edit', 'edit-name']]) {
  $(id).addEventListener('input', () => updateEditorSummary(prefix))
}
for (const button of document.querySelectorAll('[data-section]')) {
  button.addEventListener('click', () => {
    const section = $(button.dataset.section)
    if (section.tagName === 'DETAILS') section.open = true
    section.scrollIntoView({ block: 'start' })
  })
}

function appearanceOption(prefix, type, value, label) {
  const option = node('button', undefined, 'appearance-option')
  option.type = 'button'
  option.dataset.value = value
  option.title = label
  option.setAttribute('aria-label', label)
  option.addEventListener('click', () => {
    $(prefix + '-' + type).value = option.dataset.value
    previewAppearance(prefix)
  })
  return option
}
for (const prefix of ['create', 'edit']) {
  for (const [value, zhLabel, enLabel] of appearancePalette) {
    const option = appearanceOption(prefix, 'color', value, copy === zh ? zhLabel : enLabel)
    option.style.backgroundColor = value
    $(prefix + '-colors').append(option)
  }
  const legacy = appearanceOption(prefix, 'color', '', copy === zh ? '原有颜色' : 'Existing color')
  legacy.classList.add('legacy-swatch')
  $(prefix + '-colors').append(legacy)
  iconNames.forEach((names, index) => {
    const option = appearanceOption(prefix, 'icon', String(index), names[copy === zh ? 0 : 1])
    const image = node('img')
    image.src = 'icons/' + index + '.svg'
    image.alt = ''
    option.append(image)
    $(prefix + '-icons').append(option)
  })
  previewAppearance(prefix)
}

function node(tag, value, className) {
  const result = document.createElement(tag)
  if (value !== undefined) result.textContent = value
  if (className) result.className = className
  return result
}
async function command(request) {
  const result = JSON.parse(
    await sendWithPromise('ecomShopCommand', JSON.stringify(request)),
  )
  if (!result.ok) throw new Error(result.error?.code || 'SHOP_ERROR')
  if (result.shops) rows = result.shops
  if (result.groups) accountGroups = result.groups
  return result
}
function showError(error, target = 'message') {
  const code = error instanceof Error ? error.message : 'SHOP_ERROR'
  $(target).textContent = (copy[code] || text('error')) + ` (${code})`
}
function setBusy(value) {
  busy = value
  document
    .querySelectorAll('button,input,select')
    .forEach((control) => {
      if (!control.closest('#routing-view')) control.disabled = value
    })
  $('message').classList.toggle('busy', value)
  $('message').textContent = value ? text('busy') : ''
  $('delete-confirm').disabled =
    value || !deletionPlan || deletionPlan.openTabs > 0 ||
    hasEnabledDeletionRules(deletionPlan)
  syncPlatformFields()
  syncPlatformFields(true)
}
function renderDeletionPreview(plan) {
  deletionPlan = plan
  const details = $('delete-details')
  details.replaceChildren()
  for (const [key, value] of [
    ['displayName', plan.name],
    ['openTabs', String(plan.openTabs)],
  ])
    details.append(node('div', text(key), 'description-label'), node('div', value))

  const rules = plan.routingRules ?? []
  if (rules.length) {
    const ruleList = node('div')
    for (const rule of rules) {
      const status = text(rule.enabled ? 'deleteRuleEnabled' : 'deleteRuleDisabled')
      ruleList.append(node('div', `${rule.name} · ${status}`))
    }
    details.append(node('div', text('deleteRoutingRules'), 'description-label'), ruleList)
  }
  $('delete-routing-open').hidden = !rules.length
  const blockers = []
  if (plan.openTabs > 0) blockers.push(text('CONTAINER_IN_USE'))
  if (hasEnabledDeletionRules(plan))
    blockers.push(text('CONTAINER_ROUTING_RULE_IN_USE'))
  $('delete-error').textContent = blockers.join(' ')
}
function button(label, action, row, className) {
  const result = node('button', text(label), className)
  result.disabled = busy
  result.addEventListener('click', () => runAction(action, row))
  return result
}
function renderGroups() {
  const nav = $('scopes')
  nav.querySelectorAll('.group-row').forEach(item => item.remove())
  const existing = new Set(rows.map(row => row.id))
  for (const group of accountGroups) {
    const line = node('div', undefined, 'group-row')
    const link = node('button', undefined, 'nav-item')
    link.dataset.scope = group.id
    link.title = group.name
    link.append(node('span', '▱', 'nav-icon'), node('span', group.name, 'group-label'),
      node('b', group.members.filter(id => existing.has(id)).length))
    const edit = node('button', '⋯', 'group-edit')
    edit.title = edit.ariaLabel = text('editGroup') + ' · ' + group.name
    edit.addEventListener('click', () => openGroupEditor(group))
    link.disabled = edit.disabled = busy
    line.append(link, edit)
    nav.append(line)
  }
  nav.querySelectorAll('[data-scope]').forEach(item => {
    const selected = !$('accounts-view').hidden && item.dataset.scope === scope
    item.classList.toggle('selected', selected)
    if (selected) item.setAttribute('aria-current', 'page')
    else item.removeAttribute('aria-current')
  })
}

let groupDraft
function openGroupEditor(group, account) {
  if (busy) return
  const assigning = Boolean(account && accountGroups.length)
  groupDraft = { group, account: assigning ? account : null, expectedGroups: accountGroups }
  $('group-heading').textContent = assigning ? text('assignGroup') + ' · ' + account.name :
    text(group ? 'editGroup' : 'newGroup')
  $('group-name-field').hidden = assigning
  $('group-name').required = !assigning
  $('group-name').value = group?.name || ''
  $('group-delete').hidden = !group
  $('group-error').textContent = $('group-search').value = ''
  const options = $('group-options')
  options.replaceChildren()
  for (const item of assigning ? accountGroups : rows) {
    const label = node('label')
    const box = node('input')
    box.type = 'checkbox'
    box.value = item.id
    box.checked = assigning ? item.members.includes(account.id) :
      group ? group.members.includes(item.id) : item.id === account?.id
    label.append(box, node('span', item.name))
    if (!assigning) label.append(node('small', displayPlatform(item, copy === zh)))
    options.append(label)
  }
  filterGroupOptions()
  $('group-dialog').showModal()
  options.scrollTop = 0
  $(assigning ? 'group-search' : 'group-name').focus()
}
function filterGroupOptions() {
  const term = $('group-search').value.trim().toLocaleLowerCase()
  const options = $('group-options')
  for (const label of options.children)
    label.hidden = !label.textContent.toLocaleLowerCase().includes(term)
  $('group-summary').textContent = copy.selectedCount(options.querySelectorAll(':checked').length)
    + (options.querySelector('label:not([hidden])') ? '' : ' · ' + text('noMatch'))
}
$('group-new').addEventListener('click', () => openGroupEditor())
$('group-search').ariaLabel = text('groupSearch')
$('group-search').addEventListener('input', filterGroupOptions)
$('group-options').addEventListener('change', filterGroupOptions)
$('group-form').addEventListener('submit', event => {
  event.preventDefault()
  void saveGroup(false)
})
$('group-delete').addEventListener('click', () => {
  if (window.confirm(text('confirmGroup'))) void saveGroup(true)
})
async function saveGroup(remove) {
  if (busy) return
  const { group, account, expectedGroups } = groupDraft
  const ids = Array.from($('group-options').querySelectorAll(':checked'), box => box.value)
  const request = remove ? { method: 'shops.group-delete', groupId: group.id, confirm: true } :
    account ? { method: 'shops.group-assign', containerId: account.id, groupIds: ids } :
    { method: 'shops.group-save', groupId: group?.id, name: $('group-name').value.trim(), members: ids }
  setBusy(true)
  try {
    const result = await command({ ...request, expectedGroups })
    if (!remove && !account && !group) {
      scope = result.groupId
      if ($('accounts-view').hidden) location.hash = 'accounts'
    }
    $('group-dialog').close()
  } catch (error) {
    showError(error, 'group-error')
    if (error.message === 'GROUPS_CHANGED') await refresh()
  } finally {
    setBusy(false)
    render()
  }
}

function render() {
  if (scope !== 'all' && scope !== 'ungrouped' &&
      !accountGroups.some(group => group.id === scope)) scope = 'all'
  if (manualRefresh && !busy && !rows.some(row => row.checking))
    manualRefresh = false
  $('refresh').disabled = busy || manualRefresh
  $('refresh').textContent = text(manualRefresh ? 'refreshingLogin' : 'refresh')
  const signature = JSON.stringify([
    rows,
    accountGroups,
    scope,
    state,
    $('search').value,
    busy,
  ])
  if (signature === lastRenderedSignature) return
  lastRenderedSignature = signature
  const shown = filterShops(rows, { scope, groups: accountGroups, state, query: $('search').value })
  $('all-count').textContent = rows.length
  $('ungrouped-count').textContent = filterShops(rows, {
    scope: 'ungrouped', groups: accountGroups,
  }).length
  renderGroups()
  $('result-count').textContent = copy.count(shown.length)
  $('empty').hidden = shown.length > 0
  const fragment = document.createDocumentFragment()
  for (const row of shown) {
    const tr = node('tr')
    const first = node('td'),
      shop = node('div', undefined, 'shop-cell')
    const avatar = node('span', undefined, 'shop-avatar')
    const image = node('img')
    image.src =
      'icons/'
      + (Number.isInteger(row.icon) && row.icon >= 0 && row.icon <= 10
        ? row.icon
        : 2)
      + '.svg'
    image.alt = ''
    avatar.append(image)
    if (/^#[0-9a-fA-F]{6}$/.test(row.color || ''))
      avatar.style.backgroundColor = row.color
    shop.append(avatar)
    const title = node('div')
    title.append(node('div', row.name, 'shop-name'))
    shop.append(title)
    first.append(shop)
    tr.append(first)
    tr.append(node('td', displayPlatform(row, copy === zh)))
    const status = node('td')
    const loginRequiredLabel = {
      taobao: 'buyerNeedsLogin',
      pinduoduo: 'pinduoduoNeedsLogin',
      douyin: 'douyinNeedsLogin',
      xiaohongshu: row.authentication?.source === 'xiaohongshu-front-page'
        ? 'xiaohongshuFrontNeedsLogin' : 'xiaohongshuNeedsLogin',
    }[row.authentication?.service]
    let statusLabel = row.state
    if (row.lastError === 'DOUYIN_FRONT_PAGE_REQUIRED') {
      statusLabel = 'douyinNeedsPage'
    } else if (row.lastError === 'XHS_FRONT_PAGE_REQUIRED') {
      statusLabel = 'xiaohongshuFrontNeedsPage'
    } else if (row.state === 'login-required' && loginRequiredLabel) {
      statusLabel = loginRequiredLabel
    }
    status.append(node('span', text(statusLabel), 'badge ' + row.state))
    if (row.checking) status.title = text('checking')
    tr.append(status)

    const checked = node('td', undefined, 'last-check')
    const timestamp = lastCheckTime(row.checkedAt)
    const time = node('time', timestamp?.label || text('never'))
    if (timestamp) time.dateTime = timestamp.datetime
    checked.append(time)
    if (row.checking) checked.append(node('div', text('checking'), 'checking-note'))
    tr.append(checked)

    const actions = node('td')
    const group = node('div', undefined, 'row-actions')
    if (row.platform) {
      const open = button('open', 'open', row, 'open')
      open.title = homeLabel(row.homeUrl, copy === zh)
      group.append(open)
    }
    if (row.state === 'awaiting-confirmation' && row.candidate)
      group.append(button('finish', 'candidate', row))

    const more = node('button', '⋯', 'more-actions')
    more.disabled = busy
    more.setAttribute('aria-label', text('moreActions') + ' · ' + row.name)
    const menu = node('div', undefined, 'account-menu')
    menu.popover = 'auto'
    more.popoverTargetElement = menu
    more.addEventListener('click', () => {
      const rect = more.getBoundingClientRect()
      menu.style.right = Math.max(8, innerWidth - rect.right) + 'px'
      menu.style.top = Math.min(rect.bottom + 4, innerHeight - 184) + 'px'
    })
    if (row.verificationSupported) menu.append(button('verify', 'verify', row))
    menu.append(
      button('assignGroup', 'assignGroup', row),
      button(row.platform ? 'edit' : 'configure', 'edit', row),
      button('delete', 'delete', row, 'delete-action'),
    )
    menu.addEventListener('click', (event) => {
      if (event.target.closest('button')) menu.hidePopover()
    }, { capture: true })
    group.append(more, menu)
    actions.append(group)
    tr.append(actions)
    fragment.append(tr)
  }
  $('rows').replaceChildren(fragment)
}
async function refresh() {
  await command({ method: 'shops.list' })
  render()
}
function showCandidate(row) {
  if (!row?.candidate) return
  confirmationId = row.id
  $('identity-details').replaceChildren()
  for (const [key, value] of [
    ['displayName', row.name],
    ['platformName', row.candidate.platformName],
    ['shopId', row.candidate.shopId],
    ['accountId', row.candidate.accountId],
  ]) {
    $('identity-details').append(node('div', text(key), 'description-label'), node('div', value))
  }
  $('identity-error').textContent = ''
  if (!$('identity-dialog').open) $('identity-dialog').showModal()
}
async function runAction(action, row) {
  if (busy) return
  if (action === 'assignGroup') return openGroupEditor(null, row)
  if (action === 'edit') {
    editId = row.id
    $('edit-name').value = row.name
    $('edit-wdt-login').value = row.wdtAutoLogin === true ? 'on' : 'off'
    $('edit-storefront-login').value = row.storefrontAutoLogin === true ? 'on' : 'off'
    $('edit-buyer-login').value = row.buyerAutoLogin === true ? 'on' : 'off'
    $('edit-ark-login').value = row.sellerAutoLogin === true ? 'on' : 'off'
    $('edit-seller-login').value = row.sellerAutoLogin === false ? 'off' : 'on'
    $('edit-language').value = row.browserLanguage || 'inherit'
    $('edit-timezone').value = row.browserTimezone || 'inherit'
    $('edit-webrtc-policy').value = row.webRtcPolicy || 'inherit'
    $('edit-platform').value = row.platform || ''
    $('edit-custom-platform-name').value = row.customPlatformName || ''
    homeDirty.edit = Boolean(row.homeUrl)
    setHomeField('edit-', row.homeUrl || '')
    syncPlatformFields(true)
    $('edit-icon').value = String(row.icon ?? 2)
    $('edit-color').value = row.color || '#007f83'
    previewAppearance('edit')
    const identity = row.identity || row.candidate
    const date = (value) => value
      ? new Date(Number(value) * 1000).toLocaleString()
      : text('never')
    const details = $('edit-account-details')
    details.replaceChildren()
    for (const [key, value] of [
      ['account', identity?.platformName || text('noIdentity')],
      ['shopId', identity?.shopId],
      ['accountId', identity?.accountId],
      ['status', text(row.state)],
      ['checked', date(row.checkedAt || identity?.verifiedAt)],
      ['validity', text(row.expiry?.kind === 'session' ? 'sessionExpiry' : 'platformExpiry')],
      ['cookieReference', row.expiry?.cookieExpiresAt && date(row.expiry.cookieExpiresAt)],
    ]) {
      if (value) details.append(node('div', text(key), 'description-label'), node('div', String(value)))
    }
    $('edit-error').textContent = ''
    clearCredentialInputs()
    const readGeneration = ++credentialReadGeneration
    $('credential-site').value = ''
    $('credential-saved-state').textContent = ''
    const material = materialSites.find(item => item[3] === row.homeUrl)
    document.querySelector('[data-text="credentialHint"]').textContent =
      material ? materialHint(material) : text('credentialHint')
    $('edit-more').open = !row.homeUrl || row.platform === 'custom'
    $('edit-appearance-settings').open = true
    $('edit-dialog').showModal()
    const result = await sendWithPromise('ecomShopCredentials', row.id, '', '', '')
    if ($('edit-dialog').open && readGeneration === credentialReadGeneration) {
      const username = $('credential-username')
      const savedUsername = result.username || ''
      if (!username.value) username.value = savedUsername
      username.defaultValue = savedUsername
      const seller = $('credential-seller-account')
      if (!seller.value) seller.value = result.sellerAccount || ''
      seller.defaultValue = result.sellerAccount || ''
      $('credential-password').placeholder = result.hasPassword ? '••••••••' : ''
      if (result.origin) $('credential-site').value ||= result.origin
      $('credential-saved-state').textContent = result.origin
        ? text('credentialSaved') + ' · ' + result.origin
        : text('credentialEmpty')
    }
    return
  }
  if (action === 'delete') {
    setBusy(true)
    try {
      const result = await command(shopRequest('delete-preview', row))
      renderDeletionPreview(result.deletion)
      setBusy(false)
      $('delete-dialog').showModal()
    } catch (error) {
      setBusy(false)
      showError(error)
    }
    return
  }
  if (action === 'candidate') {
    showCandidate(row)
    return
  }
  setBusy(true)
  try {
    await command(shopRequest(action, row, 'home'))
    await refresh()
    setBusy(false)
    if (action === 'verify')
      showCandidate(rows.find((value) => value.id === row.id))
    if (action === 'confirm') $('identity-dialog').close()
  } catch (error) {
    try {
      await refresh()
    } catch {
      /* Keep the last known list. */
    }
    setBusy(false)
    showError(error, action === 'confirm' ? 'identity-error' : 'message')
  }
  render()
}
$('scopes').addEventListener('click', (event) => {
  const target = event.target.closest('[data-scope]')
  if (!target || busy) return
  scope = target.dataset.scope
  if ($('accounts-view').hidden) location.hash = 'accounts'
  $('scopes')
    .querySelectorAll('button')
    .forEach((item) => {
      item.classList.toggle('selected', item === target)
      if (item === target) item.setAttribute('aria-current', 'page')
      else item.removeAttribute('aria-current')
    })
  render()
})
$('states').addEventListener('click', (event) => {
  const target = event.target.closest('[data-state]')
  if (!target || busy) return
  state = target.dataset.state
  $('states')
    .querySelectorAll('button')
    .forEach((item) => {
      item.classList.toggle('active', item === target)
      item.setAttribute('aria-pressed', String(item === target))
    })
  render()
})
$('search').addEventListener('input', render)
$('refresh').addEventListener('click', async () => {
  if (busy || manualRefresh) return
  manualRefresh = true
  setBusy(true)
  render()
  try {
    await command({ method: 'shops.refresh', force: true })
    setBusy(false)
  } catch (error) {
    manualRefresh = false
    setBusy(false)
    showError(error)
  }
  render()
})
$('add').addEventListener('click', () => {
  if (busy) return
  $('create-error').textContent = ''
  $('create-wdt-login').value = 'off'
  $('create-storefront-login').value = 'off'
  $('create-buyer-login').value = 'off'
  $('create-ark-login').value = 'off'
  $('create-seller-login').value = 'on'
  $('create-appearance-settings').open = true
  $('create-dialog').showModal()
  $('platform-picker-button').focus()
})
document.querySelectorAll('[data-close]').forEach((control) =>
  control.addEventListener('click', () => {
    if (!busy) $(control.dataset.close).close()
  }),
)
document.querySelectorAll('dialog').forEach((dialog) =>
  dialog.addEventListener('cancel', (event) => {
    if (busy) event.preventDefault()
  }),
)
$('create-dialog').addEventListener('close', () => {
  $('create-platform-icon-url').value = ''
  for (const field of ['site', 'seller-account', 'username', 'password'])
    $('create-credential-' + field).value = ''
})
$('create-form').addEventListener('submit', async (event) => {
  event.preventDefault()
  if (busy) return
  const name = $('shop-name').value.trim()
  if (!name) return
  setBusy(true)
  $('create-error').textContent = ''
  let created
  let credentials
  try {
    const username = $('create-credential-username').value
    const password = $('create-credential-password').value
    const homepage = normalizeHomeUrl($('home-url').value)
    const option = $('platform').selectedOptions[0]
    const wangdiantong = option.dataset.platform === 'wangdiantong'
    const sellerAccount = wangdiantong ? $('create-credential-seller-account').value.trim() : ''
    const custom = !$('custom-platform-fields').hidden
    const customSite = custom ? $('create-credential-site').value.trim() : ''
    const site = customSite
      ? normalizeHomeUrl(customSite.includes('://') ? customSite : 'https://' + customSite)
      : presetLoginSite(option.value, homepage)
    const iconUrl = custom && $('create-platform-icon-url').value
      ? normalizeHomeUrl($('create-platform-icon-url').value)
      : ''
    if (username || password || sellerAccount) {
      if (wangdiantong && (!sellerAccount || !username || !password))
        throw new Error('INVALID_WANGDIANTONG_CREDENTIALS')
      if (!username || !password) throw new Error('INVALID_CREDENTIALS')
      const material = materialSites.find(([id]) => id === option.value)
      credentials = {site: material?.[5] || site, username, password, sellerAccount,
        autoHome: material?.[4] ? homepage : undefined}
    }
    const result = await command({
      method: 'shops.create',
      ...($('create-wdt-login-field').hidden ? {} :
        {wdtAutoLogin: $('create-wdt-login').value === 'on'}),
      ...($('create-storefront-login-field').hidden ? {} :
        {storefrontAutoLogin: $('create-storefront-login').value === 'on'}),
      ...($('create-buyer-login-field').hidden ? {} :
        {buyerAutoLogin: $('create-buyer-login').value === 'on'}),
      ...($('create-ark-login-field').hidden ? {} :
        {sellerAutoLogin: $('create-ark-login').value === 'on'}),
      ...($('create-seller-login-field').hidden ? {} :
        {sellerAutoLogin: $('create-seller-login').value === 'on'}),
      webRtcPolicy: $('create-webrtc-policy').value,
      browserLanguage: $('create-language').value,
      browserTimezone: $('create-timezone').value,
      platform: $('platform').selectedOptions[0]?.dataset.platform,
      name,
      icon: Number($('create-icon').value),
      color: $('create-color').value,
      customPlatformName: $('custom-platform-name').value,
      homeUrl: homepage,
      accountType: taobaoAccountType(option.dataset.platform, homepage),
      entryUrl: homepage,
      ...(iconUrl ? { customPlatformIconUrl: iconUrl } : {}),
    })
    created = result.shops.find((row) => row.id === result.createdContainerId)
    if (!created) throw new Error('CONTAINER_NOT_FOUND')
    if (credentials)
      await writeCredentials(created.id, credentials)
    render()
    $('shop-name').value = ''
    $('create-dialog').close()
    await command(shopRequest('open', created, 'home'))
    setBusy(false)
  } catch (error) {
    setBusy(false)
    if (created && $('create-dialog').open) {
      $('create-dialog').close()
      $('shop-name').value = ''
      await runAction('edit', created)
      if (credentials) {
        $('credential-site').value = credentials.site
        $('credential-seller-account').value = credentials.sellerAccount
        $('credential-username').value = credentials.username
        $('credential-password').value = credentials.password
      }
      showError(error, 'edit-error')
    } else {
      showError(error, created ? 'message' : 'create-error')
    }
  }
  render()
})
$('confirm').addEventListener('click', () => {
  const row = rows.find((item) => item.id === confirmationId)
  if (row) runAction('confirm', row)
})
document.addEventListener('visibilitychange', async () => {
  if (
    document.hidden
    || busy
    || $('create-dialog').open
    || $('identity-dialog').open
    || $('edit-dialog').open
    || $('delete-dialog').open
  )
    return
  try {
    await command({ method: 'shops.refresh' })
    await refresh()
  } catch (error) {
    showError(error)
  }
})
try {
  await loadPlatforms()
  showWorkspaceView()
  await command({ method: 'shops.refresh' })
  await refresh()
} catch (error) {
  showError(error)
}

let credentialReadGeneration = 0
function clearCredentialInputs() {
  $('credential-seller-account').defaultValue = ''
  $('credential-seller-account').value = ''
  $('credential-username').defaultValue = ''
  $('credential-password').placeholder = ''
  $('credential-username').value = ''
  $('credential-password').value = ''
}
$('edit-dialog').addEventListener('close', clearCredentialInputs)
function presetLoginSite(preset, homepage) {
  if (preset === 'xiaohongshu' && homepage === 'https://ark.xiaohongshu.com/')
    return 'https://customer.xiaohongshu.com/'
  const loginSites = {
      qianniu: 'https://havanalogin.taobao.com/',
      sycm: 'https://login.taobao.com/',
      taobao: 'https://login.taobao.com/',
      tmall: 'https://login.taobao.com/',
    }
  return loginSites[preset] || homepage
}

async function writeCredentials(id, {site, username, password, sellerAccount, autoHome}) {
  const args = [id, site, username, password]
  if (autoHome) args.push('', autoHome)
  else if (sellerAccount) args.push(sellerAccount)
  const result = await sendWithPromise('ecomShopCredentials', ...args)
  if (!result.ok) throw new Error(result.error?.code || 'SHOP_ERROR')
  return result
}

async function saveCredentials() {
  const homepage = normalizeHomeUrl($('edit-home-url').value)
  const wangdiantong = $('edit-platform').value === 'wangdiantong'
  const sellerAccount = wangdiantong ? $('credential-seller-account').value.trim() : ''
  const material = materialSites.find(item => item[3] === homepage)
  const site = wangdiantong ? homePresets.find(item => item.id === 'wangdiantong').url
    : $('credential-site').value.trim() || material?.[5] || presetLoginSite($('edit-home-preset').value, homepage)
  const username = $('credential-username').value
  const password = $('credential-password').value
  if (wangdiantong && (!sellerAccount || !username || !password))
    throw new Error('INVALID_WANGDIANTONG_CREDENTIALS')
  if (!site || !username || !password) throw new Error('INVALID_CREDENTIALS')
  const result = await writeCredentials(editId, {
    site: normalizeHomeUrl(site.includes('://') ? site : 'https://' + site),
    username, password, sellerAccount, autoHome: material?.[4] ? homepage : undefined,
  })
  $('credential-seller-account').defaultValue = sellerAccount
  $('credential-username').defaultValue = username
  $('credential-password').value = ''
  $('credential-password').placeholder = '••••••••'
  $('credential-site').value = result.origin
  $('credential-saved-state').textContent = text('credentialSaved') + ' · ' + result.origin
}

$('edit-form').addEventListener('submit', async (event) => {
  event.preventDefault()
  if (busy) return
  setBusy(true)
  $('edit-error').textContent = ''
  try {
    const request = appearanceRequest(
      editId,
      $('edit-name').value,
      Number($('edit-icon').value),
      $('edit-color').value,
    )
    if ($('edit-platform').value) request.platform = $('edit-platform').value
    request.browserLanguage = $('edit-language').value
    request.browserTimezone = $('edit-timezone').value
    request.webRtcPolicy = $('edit-webrtc-policy').value
    request.homeUrl = normalizeHomeUrl($('edit-home-url').value)
    if (!$('edit-wdt-login-field').hidden)
      request.wdtAutoLogin = $('edit-wdt-login').value === 'on'
    if (!$('edit-storefront-login-field').hidden)
      request.storefrontAutoLogin = $('edit-storefront-login').value === 'on'
    if (!$('edit-buyer-login-field').hidden)
      request.buyerAutoLogin = $('edit-buyer-login').value === 'on'
    if (!$('edit-ark-login-field').hidden)
      request.sellerAutoLogin = $('edit-ark-login').value === 'on'
    if (!$('edit-seller-login-field').hidden)
      request.sellerAutoLogin = $('edit-seller-login').value === 'on'
    request.accountType = taobaoAccountType(request.platform, request.homeUrl)
    if (request.platform === 'custom') {
      request.customPlatformName = $('edit-custom-platform-name').value
      request.entryUrl = request.homeUrl
    }
    const seller = $('credential-seller-account')
    const configuringWdt = request.platform === 'wangdiantong' &&
      !rows.find(row => row.id === editId)?.platform
    if (configuringWdt) await command(request)
    if ($('credential-username').value !== $('credential-username').defaultValue ||
        $('credential-password').value ||
        (request.platform === 'wangdiantong' && seller.value.trim() !== seller.defaultValue))
      await saveCredentials()
    if (!configuringWdt) await command(request)
    setBusy(false)
    $('edit-dialog').close()
    render()
  } catch (error) {
    setBusy(false)
    showError(error, 'edit-error')
  }
})
$('delete-routing-open').addEventListener('click', () => {
  if (busy) return
  $('delete-dialog').close()
  location.hash = '#routing'
})
$('delete-confirm').addEventListener('click', async () => {
  if (busy) return
  try {
    const request = deletionRequest(deletionPlan)
    setBusy(true)
    await command(request)
    deletionPlan = undefined
    setBusy(false)
    $('delete-dialog').close()
    render()
  } catch (error) {
    if (error.message === 'CONTAINER_ROUTING_RULE_IN_USE') {
      const id = deletionPlan.containerId
      try {
        const result = await command(shopRequest('delete-preview', { id }))
        renderDeletionPreview(result.deletion)
      } catch {
        deletionPlan = undefined
        $('delete-routing-open').hidden = false
        showError(error, 'delete-error')
      } finally {
        setBusy(false)
      }
      return
    }
    setBusy(false)
    showError(error, 'delete-error')
  }
})
$('plugin-guide-open').addEventListener('click', () => $('plugin-guide').showModal())
setInterval(async () => {
  if (
    document.hidden
    || busy
    || document.querySelector('dialog[open]')
    || (!manualRefresh && document.activeElement?.closest('tbody'))
  )
    return
  try {
    await refresh()
  } catch {
    /* Keep the last known state during transient failures. */
  }
}, 5000)
