import {loginButton, descend, isDocument, isVisible, secureField, uniqueButton} from './accessibility.mjs';

const taobaoLoginOrigin = 'https://login.taobao.com';

export function isAlibaba1688Login(address) {
  if (address?.origin !== taobaoLoginOrigin || address.pathname !== '/' ||
      address.searchParams.get('from') !== '1688web') return false;
  const redirects = address.searchParams.getAll('redirect_url');
  if (redirects.length !== 1) return false;
  try {
    const redirect = new URL(redirects[0]);
    return redirect.origin === 'https://login.1688.com' &&
      !redirect.username && !redirect.password && redirect.pathname === '/member/jump.htm';
  } catch {
    return false;
  }
}

export function isTaobaoLoginVerification(address) {
  return address?.origin === taobaoLoginOrigin && address.pathname === '/member/login_unusual.htm';
}

export function alibaba1688LoginState(document, insecure) {
  const pending = {status: 'login-pending', alibaba1688: true};
  if (insecure) return {status: 'unconfirmed'};

  const nestedDocument = node => node !== document && isDocument(node);
  const nodes = [...descend(document, nestedDocument)].filter(isVisible);
  const submit = uniqueButton(nodes.filter(node => loginButton(node)),
    'LOGIN_BUTTON_AMBIGUOUS', 'The 1688 login page has multiple available Login buttons.');
  if (!submit) return pending;

  // The live form exposes a group rather than a named form.
  for (const region of nodes.toReversed()) {
    if (!['form', 'group'].includes(region.role)) continue;
    const members = [...descend(region, nestedDocument)].filter(isVisible);
    if (!members.includes(submit)) continue;
    const fields = members.filter(node => ['textfield', 'textbox', 'edit', 'securetextfield'].includes(node.role));
    if (fields.length === 2 &&
        fields.some(node => !secureField(node) && node.name === '账号名/邮箱/手机号') &&
        fields.some(node => secureField(node) && node.name === '请输入登录密码')) {
      return {...pending, button: submit};
    }
  }
  return pending;
}
