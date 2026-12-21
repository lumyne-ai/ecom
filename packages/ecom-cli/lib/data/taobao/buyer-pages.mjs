import {ensureReadSession} from '../../login/native-session.mjs';
import {createHash, randomUUID} from 'node:crypto';
import {setTimeout as pause} from 'node:timers/promises';
import {callMailbox, discover, instanceOf, readMailbox, resolveContainer} from '../../browser/session.mjs';
import {fail} from '../../common.mjs';
import {isProductUrl} from './item-media.mjs';

const digits = /^\d{1,30}$/;
const searchHost = 's.taobao.com';
const waitMs = 20000;

function shopSearchUrl(keyword, shopsOnly = true) {
  return 'https://s.taobao.com/search?' + (shopsOnly ? 'tab=shop&' : '') +
    'q=' + encodeURIComponent(keyword);
}

function readUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port &&
        url.href.length <= 8192) return url;
  } catch {}
  return null;
}

export function buyerPageOptions(command, options) {
  if (!options.container?.trim()) throw fail('INVALID_ARGUMENT', 'Select the buyer account with --container');
  if (command === 'item open') {
    const itemId = options['item-id'];
    if (!digits.test(itemId ?? '') || (options.url && !isProductUrl(options.url, itemId)))
      throw fail('INVALID_ARGUMENT', 'Specify --item-id and optionally a matching Taobao or Tmall product --url');
    return {itemId, url: options.url ?? 'https://item.taobao.com/item.htm?id=' + itemId};
  }
  const value = (command === 'shop search' ? options.keyword : options.target)?.trim();
  if (!value || /[\r\n\t]/.test(value) || Buffer.byteLength(value) > 8192)
    throw fail('INVALID_ARGUMENT', 'Specify a shop name, or an explicit target for shop open');
  if (command === 'shop open') {
    if (digits.test(value)) return {shopId:value};
    if (value.includes('://')) {
      const url = readUrl(value);
      if (!url || !/(^|\.)(taobao|tmall)\.com$/.test(url.hostname))
        throw fail('INVALID_ARGUMENT', 'Specify a Taobao or Tmall shop or product URL');
      const itemId = url.searchParams.get('id');
      if (digits.test(itemId ?? '') && isProductUrl(url.href, itemId)) return {itemId, url:url.href};
      const shopId = url.hostname.match(/^shop(\d{1,30})\.taobao\.com$/)?.[1];
      if (!['/', '/category.htm', '/shop/view_shop.htm', '/index.htm'].includes(url.pathname))
        throw fail('INVALID_ARGUMENT', 'Specify a shop homepage, category page, or item link');
      return {url:url.href, shopId};
    }
  }
  if (Buffer.byteLength(value) > 240) throw fail('INVALID_ARGUMENT', 'Shop names must be at most 240 UTF-8 bytes');
  return {keyword:value};
}

export function exactShopMatches(rows, keyword) {
  const matches = new Map();
  for (const row of rows ?? []) {
    if (row?.name?.trim() !== keyword || !digits.test(row.shopId ?? '')) continue;
    const url = readUrl(row.url);
    if (!url || url.hostname !== 'shop' + row.shopId + '.taobao.com') continue;
    matches.set(row.shopId, {shopId:row.shopId, name:keyword, url:url.href});
  }
  return [...matches.values()];
}

export function exactStoreEntries(rows, keyword) {
  const entries = new Map();
  for (const row of rows ?? []) {
    if (row.name !== keyword) continue;
    const url = readUrl(row.url);
    const merchant = url?.searchParams.get('appUid');
    if (url?.hostname === 'store.taobao.com' && url.pathname === '/category.htm' &&
        merchant && !entries.has(merchant)) entries.set(merchant, url.href);
  }
  return [...entries.values()];
}

function taskKey(endpoint, container, kind, identity) {
  // Each managed read owns its completion. Concurrent reads must not finish
  // one another or reuse a terminal UUID from the history.
  if (endpoint.shopTaskLifetimeProtocol === 1) return randomUUID();
  const instance = endpoint.instanceId;
  const hex = createHash('sha256').update(JSON.stringify([instance, container, kind, identity])).digest('hex');
  return hex.slice(0,8) + '-' + hex.slice(8,12) + '-5' + hex.slice(13,16) +
    '-8' + hex.slice(17,20) + '-' + hex.slice(20,32);
}

async function openTask(connection, container, taskId, url) {
  const old = await callMailbox(connection, {method:'task.status', taskId}).catch(error => {
    if (error.code !== 'TASK_NOT_FOUND') throw error;
    return null;
  });
  if (old) {
    if (!old.tabOpen || old.state !== 'agent' || old.containerId !== container.id)
      throw fail('BUYER_TASK_UNAVAILABLE', 'Inspect the existing browser task before opening a replacement');
    return {task:old, reused:true};
  }
  const task = await callMailbox(connection, {method:'task.open', taskId, containerId:container.id, url});
  if (!task.tabOpen || task.containerId !== container.id || !task.targetId)
    throw fail('PROTOCOL_MISMATCH', 'Ecom did not return the requested container tab');
  return {task, reused:false};
}

async function observe(connection, taskId, accept, code, {timeout = waitMs, interval = 450} = {}) {
  const deadline = Date.now() + timeout;
  do {
    try {
      const response = await callMailbox(connection, {method:'task.taobao-page', taskId});
      const page = response.result;
      if (page?.status === 'login') throw fail('TAOBAO_LOGIN_REQUIRED', 'Sign in manually in the selected container');
      if (page?.status === 'restricted') throw fail('TAOBAO_ACCESS_RESTRICTED', 'Taobao requires manual verification');
      if (page?.status === 'observed' && accept(page)) return {page, response};
    } catch (error) {
      if (!['TASK_PAGE_CHANGED', 'TASK_PAGE_NOT_READY', 'TASK_BUSY'].includes(error.code)) throw error;
    }
    await pause(interval);
  } while (Date.now() < deadline);
  throw fail(code, 'The expected Taobao page did not become readable');
}

async function cleanup(connection, taskId, tabId) {
  await callMailbox(connection, {method:'task.close', taskId, ...(tabId ? {tabId} : {})});
}

export async function completeBuyerRead(connection, task, result, send = callMailbox) {
  if (connection.endpoint.shopTaskLifetimeProtocol !== 1) return result;
  const finished = await send(connection, {method:'task.finish', taskId:task.taskId});
  if (finished.taskId !== task.taskId || finished.containerId !== task.containerId ||
      finished.tabId !== task.tabId || finished.panelState !== 'completed') {
    throw fail('PROTOCOL_MISMATCH', 'Inspect the original task before retrying completion');
  }
  return {...result, panelState:finished.panelState, completedAt:finished.updatedAt};
}

export async function reportOpenFailure(connection, task, reused, error, send = callMailbox) {
  error.executed = error.executed ?? true;
  error.recovery = {taskId:task.taskId, tabId:task.tabId, targetId:task.targetId};
  if (connection.endpoint.shopTaskLifetimeProtocol === 1) {
    const manual = ['TAOBAO_LOGIN_REQUIRED','TAOBAO_ACCESS_RESTRICTED','TAOBAO_VERIFICATION_REQUIRED','RATE_LIMITED','TASK_DIALOG_PENDING'].includes(error.code);
    // Leave uncertain operations and user-controlled tasks intact.
    if (manual || (error.code?.startsWith('TAOBAO_') && error.executed !== 'unknown')) {
      try {
        const request = manual ? {method:'task.handoff', deferActivation:true}
          : {method:'task.fail', reason:error.code};
        const receipt = await send(connection, {...request, taskId:task.taskId});
        error.recovery.panelState = receipt.panelState;
      } catch (cleanupError) {
        error.recovery.cleanupError = cleanupError.code;
      }
    }
    throw error;
  }
  if (!reused && !['TAOBAO_LOGIN_REQUIRED', 'TAOBAO_ACCESS_RESTRICTED',
      'OPERATION_TIMEOUT', 'TASK_PAGE_CHANGED'].includes(error.code)) {
    try {
      await cleanup(connection, task.taskId, task.tabId);
      error.recovery.cleanup = 'close-requested';
    } catch (cleanupError) {
      error.recovery.cleanupError = cleanupError.code;
    }
  }
  throw error;
}

async function findShop(connection, container, taskId, keyword) {
  const {page} = await observe(connection, taskId, p => p.host === searchHost && p.keyword === keyword &&
      p.searchTab === 'shop' && p.loaded && (p.searchResults || p.empty), 'TAOBAO_SHOP_SEARCH_NOT_READY');
  const direct = exactShopMatches(page.shops, keyword);
  if (direct.length) return direct;
  const product = page.shopProducts?.find(entry => entry.name === keyword && isProductUrl(entry.url, entry.itemId));
  if (!product) return [];
  const identified = await resolveShop(connection, container, product);
  if (identified.keyword !== keyword)
    throw fail('TAOBAO_SHOP_ID_MISMATCH', 'The product shop did not match the requested exact name');
  return [{shopId:identified.shopId, name:keyword, url:'https://shop' + identified.shopId + '.taobao.com/category.htm'}];
}

const publicPage = (task, page, reused) => ({
  taskId:task.taskId, tabId:task.tabId, targetId:task.targetId, url:page.url,
  navigation:reused ? 'reused' : 'ready', background:true,
});

async function itemOpen(connection, container, intent) {
  const taskId = taskKey(connection.endpoint, container.id, 'item', intent.itemId);
  const {task, reused} = await openTask(connection, container, taskId, intent.url);
  try {
    const {page} = await observe(connection, taskId, p => p.itemId === intent.itemId &&
      p.loaded && p.titleReady && p.mainImageCount > 0, 'TAOBAO_PRODUCT_NOT_READY');
    return await completeBuyerRead(connection, task, {
      itemId:intent.itemId, mainImageCount:page.mainImageCount, ...publicPage(task, page, reused),
    });
  } catch (error) {
    return reportOpenFailure(connection, task, reused, error);
  }
}

async function resolveShop(connection, container, intent) {
  if (intent.keyword) return intent;
  const taskId = randomUUID();
  const url = intent.url ?? 'https://shop' + intent.shopId + '.taobao.com/category.htm';
  const {task,reused} = await openTask(connection, container, taskId, url);
  try {
    const {page} = await observe(connection, taskId, p => p.loaded && (p.itemId || p.title), 'TAOBAO_SHOP_IDENTITY_UNAVAILABLE');
    if (intent.itemId) {
      const linked = page.itemId === intent.itemId && page.shops[0];
      if (!linked) throw fail('TAOBAO_SHOP_IDENTITY_UNAVAILABLE', 'The product did not expose an identifiable shop link');
      return await completeBuyerRead(connection,task,{keyword:linked.name, shopId:linked.shopId});
    }
    const name = page.title?.match(/(?:^|[-–]\s*)([^-–]+(?:旗舰店|专卖店|专营店|店铺|店))(?=\s*[-–]|$)/)?.[1].trim();
    if (!name) throw fail('TAOBAO_SHOP_IDENTITY_UNAVAILABLE', 'The landing page did not expose a shop name');
    return await completeBuyerRead(connection,task,{keyword:name, shopId:intent.shopId ?? page.shopId});
  } catch (error) {
    if (error.recovery?.taskId && error.recovery.taskId !== taskId) {
      await completeBuyerRead(connection,task,{}).catch(()=>{});
      throw error;
    }
    return reportOpenFailure(connection,task,reused,error);
  }
}

async function openResolvedShop(connection, container, {keyword, shopId}) {
  const taskId = taskKey(connection.endpoint, container.id, 'shop', keyword);
  const {task, reused} = await openTask(connection, container, taskId, shopSearchUrl(keyword, false));
  try {
    const first = await observe(connection, taskId, p => p.host !== searchHost ||
      (p.keyword === keyword && (p.storeEntries?.some(entry => entry.name === keyword) ||
        (p.loaded && (p.searchResults || p.empty)))), 'TAOBAO_SHOP_SEARCH_NOT_READY',
    {timeout:25000, interval:850});
    if (first.page.host === searchHost) {
      const entries = exactStoreEntries(first.page.storeEntries, keyword);
      if (entries.length > 1) throw fail('TAOBAO_SHOP_AMBIGUOUS', 'More than one shop has the requested exact name');
      const matches = entries.length ? [] : exactShopMatches(first.page.shops, keyword);
      if (matches.length > 1) throw fail('TAOBAO_SHOP_AMBIGUOUS', 'More than one shop has the requested exact name');
      const match = matches[0];
      const href = entries[0] ?? match?.url;
      if (!href) throw fail('TAOBAO_SHOP_NOT_FOUND', 'The search did not expose an exact shop entry');
      if (shopId && match && match.shopId !== shopId)
        throw fail('TAOBAO_SHOP_ID_MISMATCH', 'The shop search resolved a different shop ID');
      await callMailbox(connection, {method:'task.taobao-page', taskId, href, keyword});
    }
    const {page, response} = await observe(connection, taskId, p => p.host !== searchHost &&
      p.shelf && p.itemCount > 0, 'TAOBAO_SHOP_SHELF_NOT_READY',
    {timeout:25000, interval:1200});
    const observedId = page.followedShopId;
    if (!observedId || (shopId && observedId !== shopId) ||
        (page.shopId && observedId !== page.shopId))
      throw fail('TAOBAO_SHOP_IDENTITY_UNAVAILABLE', 'Could not confirm the shop identity on the retained tab');
    return await completeBuyerRead(connection, task, {
      shopId:observedId, shopName:keyword, itemCount:page.itemCount, ...publicPage(response, page, reused),
    });
  } catch (error) {
    return reportOpenFailure(connection, task, reused, error);
  }
}

async function shopOpen(connection, container, input) {
  const intent = await resolveShop(connection, container, input);
  return openResolvedShop(connection, container, intent);
}

export async function buyerPageCommand(command, options) {
  const intent = buyerPageOptions(command, options);
  const connection = discover(options);
  if (connection.endpoint.taobaoTaskPageProtocol !== 1)
    throw fail('BROWSER_UPGRADE_REQUIRED', 'This command requires Ecom native Taobao task page protocol 1');
  const container = resolveContainer((await readMailbox(connection)).containers, options.container);
  await ensureReadSession(connection,container,'taobao');
  const base = {ok:true, schemaVersion:1, instance:instanceOf(connection), container};
  if (command === 'item open') return {...base, ...await itemOpen(connection, container, intent)};
  if (command === 'shop open') return {...base, ...await shopOpen(connection, container, intent)};
  const taskId = randomUUID();
  const {task,reused} = await openTask(connection, container, taskId, shopSearchUrl(intent.keyword));
  try {
    const matches = await findShop(connection, container, taskId, intent.keyword);
    return await completeBuyerRead(connection, task, {...base,taskId,keyword:intent.keyword,matches,noExactMatch:matches.length===0});
  } catch (error) {
    if (error.recovery?.taskId && error.recovery.taskId !== taskId) {
      await completeBuyerRead(connection,task,{}).catch(()=>{});
      throw error;
    }
    return reportOpenFailure(connection,task,reused,error);
  }
}
