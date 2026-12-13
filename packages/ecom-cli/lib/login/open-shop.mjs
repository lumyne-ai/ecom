import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {fail} from '../common.mjs';
import {createDesktop, ecomDesktop, selectDesktopInstance} from './desktop-runtime.mjs';
import {isDocument, isVisible, usableButton, canClick, named, descend, uniqueButton, containedPoint} from './accessibility.mjs';
import {pinduoduoHost, pinduoduoLoginState} from './pinduoduo.mjs';
import {qianniuDesktopState} from './qianniu.mjs';
import {alibaba1688LoginState, isAlibaba1688Login, isTaobaoLoginVerification} from './alibaba1688.mjs';
import {discover, inspectInConnection, openContainerHome} from '../browser/session.mjs';

import {accountForm, supportedLogin} from './account-form.mjs';
import {loginAgreement, huiceAgreement} from './agreement.mjs';

const managerLabels = ['账号管理', 'Account manager'];
const openLabels = ['打开', 'Open'];
const isManager = title => /^(?:Ecom(?: Dev)?\s*[·-]\s*)?(?:账号管理|Account manager)(?:\s*[·-]\s*Ecom(?: Dev)?)?$/i.test(title?.trim() ?? '');
const crashText = /^(?:喔唷[，,！？! ]*崩溃啦[！？!。 ]*|崩溃啦[！？!。 ]*|Aw, Snap!)(?:\s*[-·]\s*Ecom(?: Dev)?)?$/i;
const verificationText = /^(?:安全验证|身份验证|短信验证|手机验证|请完成安全验证|请完成验证|滑动验证|请拖动滑块(?:完成验证)?|Security verification|Verify your identity)$/i;
const addressLabels = ['地址和搜索栏', '地址与搜索栏', '地址栏', 'Address and search bar', 'Address and search', 'Address bar'];

function browserToolbars(tree) {
  return [...descend(tree, isDocument)].filter(node => node.role === 'toolbar');
}

function addressIn(toolbars) {
  const addresses = toolbars.flatMap(toolbar => [...descend(toolbar)].filter(node =>
    ['textfield', 'textbox', 'edit', 'combobox'].includes(node.role) && addressLabels.includes(node.name)));
  const value = addresses.length === 1 ? addresses[0].value : null;
  if (typeof value !== 'string' || addresses[0].states?.includes('focused')) return null;
  try {
    const url = new URL(/^[\w+.-]+:\/\//.test(value) ? value : 'https://' + value);
    return url.username || url.password ? null : url;
  } catch { return null; }
}

function managerRow(tree, container) {
  const tables = [...descend(tree)].filter(node => node.role === 'table' && isVisible(node));
  const rows = [...new Set(tables.flatMap(table => [...descend(table)].filter(node => node.role === 'row' && isVisible(node))))];
  const matches = rows.filter(row => {
    const nameCell = row.children?.find(node => ['cell', 'rowheader'].includes(node.role));
    return nameCell && [...descend(nameCell)].some(node => named(node, [container]));
  });
  if (matches.length > 1) throw fail('CONTAINER_AMBIGUOUS', 'More than one account row has the requested exact name.');
  const row = matches[0];
  if (!row) return null;
  const buttons = [...descend(row)].filter(node => node.role === 'button' && named(node, openLabels));
  if (buttons.length > 1) throw fail('CONTAINER_OPEN_AMBIGUOUS', 'The selected account row has more than one Open button.');
  const button = buttons[0];
  return {button: button && usableButton(button) ? button : null};
}

function loginState(tree, title, container, customHome) {
  const toolbars = browserToolbars(tree);
  const inContainer = toolbars.some(toolbar => [...descend(toolbar)].some(node =>
    node.role === 'button' && isVisible(node) && named(node, [container])));
  if (!inContainer) return null;
  const visible = [...descend(tree)].filter(isVisible);
  const documents = visible.filter(isDocument);
  const pageNodes = documents.flatMap(document => [...descend(document)].filter(isVisible));
  if (crashText.test(title) || [...visible.filter(node => node.role === 'heading'), ...documents]
    .some(node => crashText.test(node.name ?? ''))) return {status: 'tab-crashed'};
  if (!documents.length) return null;
  const address = addressIn(toolbars);
  const insecure = toolbars.some(toolbar => [...descend(toolbar)].some(node =>
    /^(?:不安全|Not secure)(?:$|[\s：:])/.test(node.name ?? '')));
  const verification = verificationText.test(title) || pageNodes.some(node =>
    ['heading', 'alert', 'dialog', 'document', 'webarea'].includes(node.role) && verificationText.test(node.name ?? ''));
  if (verification || (!insecure && isTaobaoLoginVerification(address))) {
    return {status: 'verification-required'};
  }
  if (!insecure && address?.origin === 'https://login.huice.com' && address.pathname === '/') {
    if (pageNodes.some(n => n.role === 'statictext' && n.name === '请选择您需要进入的产品线'))
      return {status:'product-selection',host:address.hostname};
    const dialog = huiceAgreement(documents[0]);
    if (dialog) return {status:'login-pending',host:address.hostname,dialog};
  }
  if (!insecure && address?.origin === 'https://fxg.jinritemai.com' &&
      address.pathname === '/ffa/mshop/homepage/index' && documents[0].name?.includes('首页'))
    return {status:'backend-page',host:address.hostname};
  let state;
  if (address?.hostname === pinduoduoHost) {
    if (address.origin !== 'https://' + pinduoduoHost || insecure) return {status:'unconfirmed'};
    state = pinduoduoLoginState(documents[0], address);
  } else if (isAlibaba1688Login(address)) {
    state = alibaba1688LoginState(documents[0], insecure);
  } else if (!insecure && (supportedLogin(address) || (customHome && address?.origin === customHome.origin &&
      address.pathname === customHome.pathname))) {
    state = accountForm(documents[0], address.hostname === 'login.huice.com' ? 2 : 1);
  } else {
    state = qianniuDesktopState(documents, pageNodes, address, insecure);
  }
  if (!state.button && !state.prepare) return state.status === 'login-pending' && address ? {...state, host:address.hostname} : state;
  const agreement = state.button && loginAgreement(documents[0], state.button);
  return {...state, host:address.hostname, agreement};
}

async function waitFor(check, timeout) {
  const deadline = Date.now() + timeout;
  do {
    const value = check();
    if (value) return value;
    if (Date.now() >= deadline) break;
    await delay(350);
  } while (true);
  return null;
}

async function recoverLoginFocus({readPage, readWindow, desktop, form, pause, onAttempt}) {
  const focus = desktop.focusForPrefill ?? desktop.focus;
  let lastError;
  for (const backoff of [0, 300, 600]) {
    if (backoff) await pause(backoff);
    const state = readPage();
    if (['backend-page', 'verification-required'].includes(state?.status)) return state;
    if (!state?.[form]) {
      throw fail('CONTAINER_OPEN_UNCONFIRMED', 'The pinned login tab changed before sign-in.', {executed:false});
    }
    if (state.window.is_focused) return state;
    if (!focus) break;
    onAttempt();
    try {
      focus(state.window);
    } catch (error) {
      if (error.diagnostics?.desktopKind === 'lease_directory_untrusted' ||
          !['ACTION_FAILED','WINDOW_NOT_FOREGROUND'].includes(error.desktopCode)) {
        const message = error.diagnostics?.desktopKind === 'lease_directory_untrusted'
          ? error.message : 'Could not focus the selected Ecom window to confirm the login form.';
        throw fail('LOGIN_CLICK_FAILED', message, {executed:false,diagnostics:error.diagnostics});
      }
      lastError = error;
    }
    if (readWindow()?.is_focused) return state;
  }
  throw fail('LOGIN_FOCUS_FAILED', 'The selected login window did not stay in the foreground.', {
    executed:false,diagnostics:lastError?.diagnostics,
    recovery:{retryable:!!focus,action:'Recheck the same Ecom window and login state before any new login attempt.'},
  });
}

export async function openDesktopShop(options, dependencies = {}) {
  const operationId = randomUUID();
  const desktop = dependencies.desktop ?? ecomDesktop(createDesktop(operationId), {instance: selectDesktopInstance(options)});
  const instance = desktop.instance;
  const channel = instance?.channel ?? 'stable';
  const navigate = dependencies.navigate ?? (instance
    ? container => openContainerHome({instance: instance.id, container})
    : null);
  const wait = dependencies.wait ?? waitFor;
  const container = options.container;
  let window, customHome;
  let phase = 'discover';
  let loginClick = 'not-attempted';
  let agreementClick = 'not-attempted';
  let focusAttempts = 0;
  let launched = false;
  let navigation = 'desktop';
  const receipt = (status, evidence = {}) => ({
    ok: true, schemaVersion: 1, operationId, transport: 'desktop', channel,
    windowId: window.id, pid: window.pid, navigation, ...(instance ? {instance} : {}),
    container: {name: container}, launched, status, loginClick, agreementClick, ...(focusAttempts ? {focusAttempts} : {}), ...evidence,
  });
  const readWindow = () => desktop.listWindows().find(candidate => candidate.id === window.id &&
    candidate.pid === window.pid && candidate.process_instance === window.process_instance && !candidate.minimized);
  const snapshot = (current, depth, bounds) => {
    const page = desktop.snapshot(current, depth, bounds);
    if (page.complete && page.tree && page.window?.id === window.id) return page;
    return null;
  };
  const readPage = ({confirmCrash = true, bounds = false} = {}) => {
    const current = readWindow();
    if (!current || isManager(current.title)) return null;
    const page = snapshot(current, undefined, bounds);
    if (!page || isManager(page.window.title)) return null;
    const state = loginState(page.tree, page.window.title, container, customHome);
    if (dependencies.expectedHost && state?.host && state.host !== dependencies.expectedHost) return null;
    if (confirmCrash && state?.status === 'tab-crashed') throw fail('TAB_CRASHED', 'The selected container tab shows Ecom’s crash page.', {executed: true});
    return state && {...state, window: current};
  };
  try {
    if (!instance && !options['window-id'] && desktop.listWindows().length === 0) {
      desktop.launch();
      launched = true;
    }
    window = await wait(() => {
      const candidates = desktop.listWindows().filter(candidate => candidate.accessible && !candidate.minimized);
      if (options['window-id']) return candidates.find(candidate => candidate.id === options['window-id']);
      if (candidates.length <= 1) return candidates[0];
      const focused = candidates.filter(candidate => candidate.is_focused);
      if (focused.length === 1) return focused[0];
      throw fail('DESKTOP_WINDOW_AMBIGUOUS', 'Select an accessible Ecom window with --window-id.',
        {diagnostics: {windowIds: candidates.map(candidate => candidate.id)}});
    }, 12000);
    if (!window) throw fail('DESKTOP_WINDOW_UNAVAILABLE', 'No accessible window in the selected Ecom instance. Check the window and the interactive desktop session.');

    if (!dependencies.desktop) {
      const connection = discover({instance:instance?.id}, {allowFixedDevCdp:true});
      if (connection.endpoint.pid !== window.pid) throw fail('CONTAINER_OPEN_UNCONFIRMED','Account metadata belongs to another window.');
      const {container: target} = await inspectInConnection(connection,container);
      if (target.name !== container || (dependencies.expectedId && target.id !== dependencies.expectedId))
        throw fail('CONTAINER_OPEN_UNCONFIRMED','The selected account changed before sign-in.');
      if (target.platform === 'custom' && target.homeUrl) customHome = new URL(target.homeUrl);
    }
    const acceptHuice = async () => {
      phase = 'confirm-login-dialog';
      const current = readWindow();
      if (current && !current.is_focused) (desktop.focusForPrefill ?? desktop.focus)?.(current);
      const fresh = readPage();
      if (!fresh?.dialog || !fresh.window.is_focused || !readWindow()?.is_focused ||
          agreementClick !== 'not-attempted') {
        throw fail('LOGIN_AGREEMENT_UNCONFIRMED','Recheck the merchant login agreement.');
      }
      agreementClick = 'unknown';
      const result = desktop.click(fresh.dialog,true);
      if (result?.disposition?.delivery === 'not_delivered') {
        agreementClick = 'not-delivered';
        throw fail('LOGIN_AGREEMENT_UNCONFIRMED','Login agreement click was not delivered.');
      }
      let dismissed;
      const after = await wait(() => {
        const page = readPage();
        dismissed = page && !page.dialog ? page : null;
        return dismissed?.status === 'login-pending' ? null : dismissed;
      },5000) ?? dismissed;
      if (!after) throw fail('LOGIN_AGREEMENT_UNCONFIRMED','Could not confirm dismissal of login agreement.');
      agreementClick = 'delivered';
      return after;
    };
    let openError;
    const existing = readPage({confirmCrash:false});
    if (existing?.status === 'product-selection') return receipt(existing.status,{host:existing.host,navigation:'reused'});
    if (existing?.dialog || existing?.prepare || existing?.qianniu || existing?.alibaba1688 || existing?.status === 'backend-page' ||
        existing?.status === 'verification-required') {
      navigation = 'reused';
    } else if (navigate && desktop.listWindows().length === 1 && readWindow()) {
      phase = 'open-container';
      navigation = 'native';
      await navigate(container);
    } else {
      phase = 'account-manager';
      let manager = isManager(window.title) ? window : null;
      if (!manager) {
        const button = await wait(() => {
          const current = readWindow();
          if (!current) return null;
          const page = snapshot(current, 12);
          if (!page) return null;
          const buttons = browserToolbars(page.tree).flatMap(toolbar => [...descend(toolbar)].filter(node =>
            canClick(node) && named(node, managerLabels)));
          return uniqueButton(buttons, 'ACCOUNT_MANAGER_AMBIGUOUS', 'Multiple Account manager toolbar buttons matched.');
        }, 8000);
        if (!button) throw fail('ACCOUNT_MANAGER_UNAVAILABLE', 'The Account manager toolbar button was unavailable.');
        let clickError;
        try { desktop.click(button.ref_id); }
        catch (error) { if (error.executed === false) throw error; clickError = error; }
        manager = await wait(() => {
          const current = readWindow();
          return isManager(current?.title) ? current : null;
        }, 10000);
        if (!manager) throw clickError ?? fail('ACCOUNT_MANAGER_UNCONFIRMED', 'Account manager did not become active in the selected window.', {executed: 'unknown'});
      }

      phase = 'account-row';
      let row;
      const accountRow = (current, bounds = false) => {
        if (!isManager(current?.title)) return null;
        const page = snapshot(current, undefined, bounds);
        const address = page && addressIn(browserToolbars(page.tree));
        if (!page || address?.protocol !== 'ecom:' || address.hostname !== 'shops') return null;
        return managerRow(page.tree, container);
      };
      const open = await wait(() => {
        row = accountRow(readWindow());
        return row?.button && (row.button.ref_id || desktop.clickPoint) ? row.button : null;
      }, desktop.focus ? 25000 : 7000);
      if (!open) throw row
        ? fail('CONTAINER_OPEN_UNAVAILABLE', 'The exact account row has no available Open button.')
        : fail('CONTAINER_NOT_FOUND', 'The requested exact name was not found in the current account table. Check the selected platform, filters and account name.');

      phase = 'open-container';
      try {
        let usePoint = !open.ref_id;
        if (open.ref_id) {
          try { desktop.click(open.ref_id); }
          catch (error) {
            if (!desktop.clickPoint || error.executed !== false || error.desktopCode !== 'AMBIGUOUS_TARGET') throw error;
            usePoint = true;
          }
        }
        // UI Automation may refuse repeated Open buttons with identical identities.
        // Refresh the uniquely matched row in the foreground before using its bounds.
        if (usePoint) {
          let current = readWindow();
          if (current && !current.is_focused && desktop.focus) {
            desktop.focus(current);
            current = readWindow();
          }
          const fresh = current?.is_focused && accountRow(current, true);
          const point = fresh?.button && containedPoint(fresh.button, current);
          if (!point || !readWindow()?.is_focused) throw fail('CONTAINER_OPEN_UNAVAILABLE', 'The exact Open button has no safe visible bounds.');
          desktop.clickPoint(...point);
        }
      } catch (error) { if (error.executed !== 'unknown') throw error; openError = error; }
    }
    let state;
    let ready = await wait(() => {
      state = readPage();
      return state?.status === 'product-selection' || state?.dialog || state?.button || state?.prepare ||
        ['backend-page', 'verification-required'].includes(state?.status) ? state : null;
    }, desktop.focus ? 25000 : 12000);

    if (ready?.dialog) {
      const after = await acceptHuice();
      return receipt(after.status,after.host ? {host:after.host} : {});
    }
    if (ready?.prepare) {
      if (!ready.window.is_focused) {
        phase = 'focus-login-window';
        const host = ready.host;
        await recoverLoginFocus({readPage,readWindow,desktop,form:'prepare',pause:dependencies.focusDelay ?? delay,
          onAttempt:()=>{focusAttempts++;}});
        ready = readPage();
        if (['backend-page','verification-required'].includes(ready?.status)) return receipt(ready.status);
        if (!ready?.prepare || ready.host !== host) throw fail('CONTAINER_OPEN_UNCONFIRMED','Login page changed.');
      }
      ready = await ready.prepare(ready, {desktop, readPage, wait, setPhase: next => {phase = next;}});
    }
    const autofilledForm = ready?.qianniu ? 'qianniu' : ready?.alibaba1688 ? 'alibaba1688' : null;
    if (autofilledForm) {
      phase = 'wait-login-page';
      await (dependencies.loginDelay ?? delay)(500);
      ready = readPage({bounds:!!desktop.clickPoint});
      if (ready && !ready[autofilledForm] && !['backend-page','verification-required'].includes(ready.status)) {
        throw fail('CONTAINER_OPEN_UNCONFIRMED', 'The pinned login tab changed before sign-in.', {executed:false});
      }
    }
    if (!ready?.button) {
      const observed = ready ?? state;
      if (!observed) throw openError ?? fail('CONTAINER_OPEN_UNCONFIRMED', 'The active tab could not be confirmed in the requested container.', {executed: 'unknown'});
      return receipt(observed.status, observed.host ? {host: observed.host} : {});
    }

    const loginHost = ready.host;
    let acceptedLabel;
    // A presence check belongs to one accessibility snapshot. Recheck only on a new snapshot.
    let verified = ready;
    const sameForm = page => {
      if (!page?.button || page.host !== loginHost || !page.window.is_focused) return false;
      if (autofilledForm) return page[autofilledForm];
      if (!page.prepare || !page.secureField || !page.accountFilled) return false;
      if (verified === page) return true;
      const point = containedPoint(page.secureField,page.window);
      if (desktop.securePrefill?.(page.window,point) !== 'filled') return false;
      verified = page;
      return true;
    };
    const confirmed = page => sameForm(page) && !page.button.states?.includes('disabled') &&
      (acceptedLabel ? page.agreement?.label === acceptedLabel && page.agreement.state === 'checked' : !page.agreement);
    let clickError;
    const clickLimit = autofilledForm ? 3 : 1;
    for (let attempt = 1; attempt <= clickLimit; attempt++) {
      let point;
      if (autofilledForm) {
        if (!ready.window.is_focused) {
          phase = 'focus-login-window';
          ready = await recoverLoginFocus({readPage,readWindow,desktop,form:autofilledForm,pause:dependencies.focusDelay ?? delay,
            onAttempt:()=>{focusAttempts++;}});
        }
        ready = readPage({bounds:!!desktop.clickPoint});
        if (['backend-page','verification-required'].includes(ready?.status)) {
          return receipt(ready.status, ready.host ? {host:ready.host} : {});
        }
        if (!ready?.[autofilledForm] || !ready.button) break;
      }
      if (ready.agreement || acceptedLabel) {
        phase = 'confirm-agreement';
        const box = ready.agreement;
        const stop = () => fail('LOGIN_AGREEMENT_UNCONFIRMED',
          'Confirm the required login agreement in the selected window before signing in.');
        if (!sameForm(ready) || !box || (acceptedLabel && box.label !== acceptedLabel)) throw stop();
        acceptedLabel = box.label;
        if (box.state === 'checked') {
          if (agreementClick === 'not-attempted') agreementClick = 'already-checked';
        } else {
          if (box.state !== 'unchecked' || !box.ref || agreementClick !== 'not-attempted' ||
              !readWindow()?.is_focused) throw stop();
          agreementClick = 'unknown';
          const click = desktop.click(box.ref,true);
          if (click?.disposition?.delivery === 'not_delivered') {
            agreementClick = 'not-delivered';
            throw stop();
          }
          ready = await wait(() => {
            const fresh = readPage({bounds:true});
            if (['verification-required','backend-page'].includes(fresh?.status)) return fresh;
            return confirmed(fresh) ? fresh : null;
          }, 3000);
          if (!ready) throw stop();
          if (!ready.button) return receipt(ready.status);
          agreementClick = 'delivered';
        }
      }
      if (!confirmed(ready)) throw fail('LOGIN_CLICK_FAILED','Check the selected login form and enabled button.',{executed:false});
      if (desktop.clickPoint) {
        phase = 'prepare-login-click';
        const fresh = autofilledForm ? ready : readPage({bounds:true});
        if (['backend-page','verification-required'].includes(fresh?.status)) {
          return receipt(fresh.status, fresh.host ? {host:fresh.host} : {});
        }
        const current = readWindow();
        const frame = fresh?.window.bounds;
        if (confirmed(fresh) && current?.is_focused && frame &&
            ['x','y','width','height'].every(key => frame[key] === current.bounds?.[key])) {
          point = containedPoint(fresh.button,current);
        }
        if (!point) {
          throw fail('LOGIN_CLICK_FAILED', 'The selected login button could not be confirmed in the foreground Ecom window.', {executed:false});
        }
      }
      phase = 'submit-login';
      clickError = undefined;
      if (!readWindow()?.is_focused) {
        clickError = fail('LOGIN_FOCUS_FAILED','The selected Ecom window lost focus before sign-in.',{executed:false});
      } else {
        loginClick = 'unknown';
        try {
          const result = point ? desktop.clickPoint(...point) : desktop.click(ready.button.ref_id,true);
          if (result?.disposition?.delivery === 'not_delivered') {
            throw fail('LOGIN_CLICK_FAILED','The headed click was not delivered.',{executed:false});
          }
          loginClick = result?.disposition?.delivery?.startsWith('delivered') ? 'delivered' : 'unknown';
        } catch (error) {
          clickError = error;
          if (error.executed === false) loginClick = 'not-delivered';
        }
      }
      if (clickError?.executed !== false || attempt === clickLimit ||
          clickError.diagnostics?.desktopKind === 'lease_directory_untrusted') break;
      await (dependencies.loginDelay ?? delay)(300);
      ready = readPage({bounds:!!desktop.clickPoint,confirmCrash:false});
      if (['backend-page','verification-required'].includes(ready?.status)) {
        return receipt(ready.status, ready.host ? {host:ready.host} : {});
      }
      if (!ready?.[autofilledForm] || !ready.button) break;
    }
    phase = 'verify';
    let result = await wait(() => {
      state = readPage({confirmCrash: false});
      if (loginHost === 'login.huice.com' && loginClick === 'delivered' && state?.dialog) return state;
      return ['backend-page', 'product-selection', 'verification-required', 'tab-crashed'].includes(state?.status) ? state : null;
    }, clickError?.executed === false ? 0 : 12000);
    if (result?.dialog) result = await acceptHuice();
    if (result?.status === 'tab-crashed') throw fail('TAB_CRASHED', 'The selected container tab shows Ecom’s crash page.', {executed: true});
    if (clickError && !result) {
      const message = clickError.diagnostics?.desktopKind === 'lease_directory_untrusted'
        ? clickError.message : 'The headed click failed or its delivery could not be confirmed. Inspect the current tab before retrying.';
      throw fail(clickError.code === 'LOGIN_FOCUS_FAILED' ? clickError.code : 'LOGIN_CLICK_FAILED', message,
        {executed:clickError.executed,diagnostics:clickError.diagnostics});
    }
    const observed = result ?? state;
    return receipt(observed?.status ?? 'unconfirmed', observed?.host ? {host: observed.host} : {});
  } catch (error) {
    error.operationId ??= operationId;
    error.diagnostics = {...error.diagnostics, phase, loginClick, agreementClick, focusAttempts, channel, navigation, pid: window?.pid ?? instance?.pid,
      instanceId: instance?.id, windowId: window?.id, launched};
    throw error;
  }
}
