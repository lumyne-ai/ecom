import {fail} from '../common.mjs';
import {loginButton, secureField, isVisible, isDocument, usableButton, named, descend, uniqueButton, containedPoint} from './accessibility.mjs';

const hosts = new Set(['fxg.jinritemai.com', 'www.douyin.com', 'ark.xiaohongshu.com', 'customer.xiaohongshu.com',
  'www.xiaohongshu.com', 'passport.jd.com', 'passport.shop.jd.com', 'login.huice.com',
  'login.tmall.com', 'login.1688.com', 'accounts.douyin.com', 'shop.jd.com']);

export function supportedLogin(url) {
  if (!url || url.protocol !== 'https:' || url.port) return false;
  if (url.hostname === 'login.taobao.com')
    return url.pathname === '/member/login.jhtml' && !url.searchParams.has('from');
  return hosts.has(url.hostname);
}

const field = node => ['textfield', 'textbox', 'edit', 'securetextfield'].includes(node.role);

export function accountForm(document, accountCount = 1) {
  const nested = node => node !== document && isDocument(node);
  const nodes = [...descend(document, nested)].filter(isVisible);
  const submit = uniqueButton(nodes.filter(node => loginButton(node)),
    'LOGIN_BUTTON_AMBIGUOUS', 'The page has multiple available Login buttons.');
  if (submit) {
    // The live page groups the fields and button without exposing a form role.
    for (const region of nodes.toReversed()) {
      if (!['form', 'group'].includes(region.role)) continue;
      const members = [...descend(region, nested)].filter(isVisible);
      if (!members.includes(submit)) continue;
      const accounts = members.filter(node => field(node) && !secureField(node));
      const passwords = members.filter(node => field(node) && secureField(node));
      if (accounts.length === accountCount && passwords.length === 1) {
        return {status: 'login-pending', prepare: prepareAccountLogin, button: submit, secureField: passwords[0],
          account: accounts[0], accountFilled: accounts.every(field => typeof field.value === 'string' && field.value.trim().length > 0)};
      }
    }
    if (nodes.some(secureField)) return {status:'login-pending'};
  }
  const modeLabels = ['账号登录', '帐号登录', '密码登录', '邮箱登录', '账号密码登录', 'Account login'];
  const qrLabels = ['扫码登录', '短信登录', '手机号登录', '手机登录', '验证码登录', 'QR code login'];
  const controls = nodes.flatMap(node => {
    const children = node.children?.filter(isVisible) ?? [];
    const matches = (child, labels) => [...descend(child, isDocument)].some(label => isVisible(label) && named(label,labels));
    if (!children.some(child => matches(child, qrLabels) && !matches(child,modeLabels))) return [];
    return children.filter(child => matches(child, modeLabels) && child.ref_id &&
      !child.states?.includes('disabled') && (usableButton(child) || child.available_actions?.includes('Click')));
  });
  const mode = uniqueButton(controls, 'LOGIN_MODE_AMBIGUOUS', 'Multiple Account login controls matched.');
  return mode ? {status: 'login-pending', prepare: prepareAccountLogin, mode} : {status: 'login-pending'};
}


async function prepareAccountLogin(landing, {desktop, readPage, wait, setPhase}) {
  if (!landing.window.is_focused || !landing.host) throw fail('LOGIN_FOCUS_FAILED','Confirm the selected login window.',{executed:false});
  if (landing.mode) {
    setPhase('select-login-mode');
    const mode = desktop.click(landing.mode.ref_id, true);
    if (mode?.disposition?.delivery === 'not_delivered') {
      throw fail('LOGIN_MODE_SWITCH_FAILED', 'The Account login click was not delivered.', {executed: false});
    }
  }
  setPhase('check-prefill');
  let state;
  let missing = false;
  let requestedFill = false;
  const started = Date.now();
  const ready = await wait(() => {
    state = readPage({bounds: true});
    if (state?.status === 'verification-required' || (state?.status === 'backend-page')) return state;
    if (state && (state.host !== landing.host || !state.window.is_focused))
      throw fail('CONTAINER_OPEN_UNCONFIRMED','Login origin or window changed.',{executed:false});
    if (!state?.secureField) return null;
    const password = desktop.securePrefill?.(state.window, containedPoint(state.secureField, state.window));
    missing = !state.accountFilled || password === 'empty';
    if (missing && Date.now()-started >= 1500 && !requestedFill && state.account.ref_id && state.account.available_actions?.includes('Click')) {
      requestedFill = true;
      desktop.click(state.account.ref_id, true);
      return null;
    }
    return state.accountFilled && password === 'filled' ? state : null;
  }, 12000);
  if (ready) return ready;
  if (!state?.secureField) {
    throw fail('LOGIN_MODE_UNCONFIRMED', 'The account login form could not be confirmed.');
  }
  if (missing) throw fail('LOGIN_CREDENTIALS_MISSING',
    'account or password is not filled. Save both credentials in this container before signing in.', {executed: false});
  throw fail('LOGIN_PREFILL_UNVERIFIABLE',
    'The password field could not be verified. Check the form in the selected container.', {executed: false});
}
