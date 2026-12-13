import {accountForm} from './account-form.mjs';

export const pinduoduoHost = 'mms.pinduoduo.com';
export function pinduoduoLoginState(document, address) {
  if (/^\/home\/?$/.test(address.pathname) && /^拼多多\s*商家后台$/.test(document.name ?? '')) {
    return {status: 'backend-page', host: address.hostname};
  }
  if (!/^\/login\/?$/.test(address.pathname)) return {status: 'unconfirmed'};
  return accountForm(document);
}
