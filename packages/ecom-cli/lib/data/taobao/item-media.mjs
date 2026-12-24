import {ensureReadSession} from '../../login/native-session.mjs';
import path from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {callMailbox, discover, inspectInConnection, readMailbox, resolveContainer} from '../../browser/session.mjs';
import {requireNativeRead,readProduct} from '../native-product.mjs';
import {exists, fail, writeNew} from '../../common.mjs';

const blocked = /FAIL_SYS_USER_VALIDATE|RGV587|SESSION_EXPIRED|ILLEGAL_ACCESS|TOKEN_EXPIRED|TOKEN_EMPTY/;
const productHosts = new Set(['item.taobao.com', 'detail.tmall.com']);
const storeTransitionDelayMs = 300;
const domain = (host, suffix) => host === suffix || host.endsWith('.' + suffix);

export function validateItemMediaOptions(options) {
  if (!options.container?.trim() || !/^\d{1,30}$/.test(options['item-id'] ?? '') ||
      path.extname(options.out ?? '').toLowerCase() !== '.json') {
    throw fail('INVALID_ARGUMENT', 'Specify --container, --item-id (digits), and --out NEW.json');
  }
}

function itemUrl(options) {
  const itemId = options['item-id'];
  if (!options.url) return 'https://item.taobao.com/item.htm?id=' + itemId;
  if (isProductUrl(options.url, itemId)) return options.url;
  throw fail('INVALID_ARGUMENT', '--url must be a Taobao or Tmall item URL with the matching --item-id');
}

export function isProductUrl(value, itemId) {
  return matchesItemUrl(value, itemId, productHosts, '/item.htm');
}

function matchesItemUrl(value, itemId, hosts, pathname) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && hosts.has(url.hostname) &&
        !url.username && !url.password && !url.port && url.pathname === pathname &&
        url.searchParams.getAll('id').length === 1 && url.searchParams.get('id') === itemId;
  } catch {
    return false;
  }
}

function assetUrl(value, video = false) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value, 'https://item.taobao.com');
    const imageHost = ['alicdn.com', 'taobaocdn.com', 'tbcdn.cn'].some(x => domain(url.hostname, x));
    if (!imageHost && !(video && domain(url.hostname, 'taobao.com'))) return null;
    if (url.username || url.password || url.port || !['http:', 'https:'].includes(url.protocol)) return null;
    if (url.protocol === 'http:' && video &&
        !(url.hostname === 'cloud.video.taobao.com' && url.pathname.startsWith('/play/'))) return null;
    url.protocol = 'https:';
    if (!video) { url.search = ''; url.hash = ''; }
    return url.href;
  } catch {
    return null;
  }
}

export function normalizeItemMedia(state, itemId) {
  if (String(state.item?.itemId) !== itemId) throw fail('ITEM_ID_MISMATCH', 'Product state belongs to another item');
  const properties = state.props?.map(property => ({
    pid: String(property.pid), name: property.name,
    values: (property.values ?? []).map(value => ({
      vid: String(value.vid), name: value.name, imageUrl: assetUrl(value.image),
    })),
  })) ?? null;
  const skus = (state.skus ?? []).map(sku => {
    const skuId = String(sku.skuId);
    const price = state.skuPrices?.[skuId];
    const options = String(sku.propPath ?? '').split(';').filter(Boolean).map(pair => {
      const [pid, vid] = pair.split(':');
      const property = properties?.find(entry => entry.pid === pid);
      const value = property?.values.find(entry => entry.vid === vid);
      return {pid, vid, property: property?.name ?? null, name: value?.name ?? null, imageUrl: value?.imageUrl ?? null};
    });
    return {
      skuId, propPath: sku.propPath, options,
      imageUrls: options.map(option => option.imageUrl).filter(Boolean),
      ...(price?.quoted ? {price: price.quoted, priceLabel: price.quotedLabel} : {}),
      ...(price?.paid ? {paidPrice: price.paid} : {}),
    };
  });
  const records = [];
  const videos = Array.isArray(state.videos) ? state.videos : null;
  for (const [sourceIndex, video] of (videos ?? []).entries()) {
    const url = assetUrl(typeof video === 'string' ? video : video?.url ?? video?.videoUrl ?? video?.videoPlayUrl ?? video?.playUrl, true);
    if (!url) continue;
    const posterUrl = assetUrl(video?.videoThumbnailURL ?? video?.coverUrl ?? video?.videoCover ?? video?.cover ?? video?.picUrl);
    records.push({url, sourceIndex, ...(posterUrl ? {posterUrl} : {})});
  }
  const status = !videos ? 'unavailable' : videos.length === 0 ? 'absent' : records.length === videos.length ? 'captured' : 'partial';
  return {
    detail: {itemId, title: state.item.title ?? null, shop: state.shop,
      mainImages: (state.item.images ?? []).map(value => assetUrl(value)).filter(Boolean), properties, skus},
    mainVideos: {status, records, sourceCount: videos?.length ?? null},
  };
}

export function readDescription(text, itemId) {
  const input = text.trim();
  const payload = JSON.parse(input.match(/^[\w.$]+\s*\(([\s\S]*)\)\s*;?$/)?.[1] ?? input);
  if (payload.ret?.some(value => blocked.test(value))) throw fail('TAOBAO_ACCESS_RESTRICTED', 'Taobao restricted access in the selected container');
  if (!payload.ret?.some(value => value.startsWith('SUCCESS'))) throw fail('DESCRIPTION_API_FAILED', 'The product description API did not succeed');
  const components = payload.data?.components;
  const models = components?.componentData;
  const supported = ['desc_richtext', 'desc_richtext_pc', 'desc_single_image'];
  const layout = Array.isArray(components?.layout) ? components.layout : [];
  const nodes = layout.filter(node => supported.includes(node.key) && !String(node.ID).startsWith('detail_pic_tmallPriceDesc_'));
  if (!nodes.length && models?.desc_richtext_pc) nodes.push({ID:'desc_richtext_pc', key:'desc_richtext_pc'});
  if (!nodes.length) throw fail('DESCRIPTION_SCHEMA_CHANGED', 'The description response does not have a recognized image layout');
  const images = [];
  for (const node of nodes) {
    const model = models?.[node.ID]?.model;
    if (model?.itemId != null && String(model.itemId) !== itemId) throw fail('ITEM_ID_MISMATCH', 'Description belongs to another item');
    if (node.key === 'desc_single_image') {
      const url = assetUrl(model?.picUrl);
      if (!url) throw fail('DESCRIPTION_SCHEMA_CHANGED', 'Description image component has no supported URL');
      images.push(url);
      continue;
    }
    if (typeof model?.text !== 'string') throw fail('DESCRIPTION_SCHEMA_CHANGED', 'Description text component is missing');
    for (const tag of model.text.matchAll(/<img\b[^>]*>/gi)) {
      const src = tag[0].match(/\b(?:src|data-src)\s*=\s*["']([^"']+)["']/i)?.[1];
      const url = assetUrl(src?.replace(/&amp;/g, '&'));
      if (url) images.push(url);
    }
  }
  return {images, sourceComponent:[...new Set(nodes.map(node => node.key))].join(',')};
}

function coverage(report) {
  const skuCount = report.detail?.properties?.flatMap(property => property.values).filter(value => value.imageUrl).length ?? 0;
  const mainCount = report.detail?.mainImages.length ?? 0;
  return {
    mainImages: {status: mainCount ? 'captured' : 'unavailable', count:mainCount},
    mainVideos: {status:report.mainVideos?.status ?? 'unavailable', count:report.mainVideos?.records.length ?? 0},
    descriptionImages: {status:report.description?.complete===false ? 'partial' : report.description ? 'captured' : 'unavailable', count:report.description?.images.length ?? 0},
    skuImages: {status:!report.detail?.properties ? 'unavailable' : skuCount ? 'captured' : 'absent', count:skuCount},
  };
}

const known = status => status === 'captured' || status === 'absent';

export function shouldSearch(report, explicitUrl) {
  if (explicitUrl || !report.detail?.title?.trim()) return false;
  if (report.error && !['DESCRIPTION_API_FAILED',
      'DESCRIPTION_SCHEMA_CHANGED', 'DESCRIPTION_RESPONSE_INVALID'].includes(report.error.code)) return false;
  return report.coverage.mainImages.count < 5 ||
    Object.values(report.coverage).some(entry => !known(entry.status));
}

export function improvesCoverage(first, candidate) {
  const categories = Object.keys(first.coverage);
  return categories.every(key => candidate.coverage[key].count >= first.coverage[key].count &&
    (!known(first.coverage[key].status) || known(candidate.coverage[key].status))) &&
    ((!candidate.error && first.error) || categories.some(key =>
      candidate.coverage[key].count > first.coverage[key].count ||
      (known(candidate.coverage[key].status) && !known(first.coverage[key].status))));
}

const mediaError = error => ({
  code:error.code ?? 'MEDIA_COLLECTION_FAILED',
  message:error.code ? error.message : 'Media collection stopped',
});

async function captureAttempt(connection, container, itemId, url, searchTitle) {
  const report = {itemId};
  const {productRead,operationId,taskId,taskState}=await readProduct(connection,container,{
    method:'taobao.item.media',url,...(searchTitle ? {searchTitle} : {}),
  });
  Object.assign(report,{operationId,taskId,taskState});
  try {
    if (productRead.state?.item) Object.assign(report,normalizeItemMedia(productRead.state,itemId));
    if (productRead.errorCode) throw fail(productRead.errorCode,'Ecom could not complete the requested product read');
    if (!report.detail) throw fail('DETAIL_STATE_UNAVAILABLE','Missing product detail');
    if (productRead.description) {
      report.description=readDescription(productRead.description,itemId);
    } else if (Array.isArray(productRead.renderedImages) && productRead.renderedImages.length) {
      const images=productRead.renderedImages.map(value=>assetUrl(value));
      report.description={images:images.filter(Boolean),sourceComponent:'rendered-description',
        complete:images.every(Boolean)};
    }
  } catch (error) {
    report.error = mediaError(error);
  }
  report.coverage = coverage(report);
  return report;
}

async function collectAttempts(connection, container, itemId, url, explicitUrl) {
  let selected = await captureAttempt(connection, container, itemId, url);
  let source = explicitUrl ? 'explicit-url' : 'short-url';
  const attempts = [{source,taskId:selected.taskId,operationId:selected.operationId,coverage:selected.coverage,error:selected.error}];
  if (shouldSearch(selected, explicitUrl)) {
    const fallback = {source:'search-first-result'};
    attempts.push(fallback);
    try {
      await pause(storeTransitionDelayMs);
      const candidate = await captureAttempt(connection, container, itemId, url,selected.detail.title.trim());
      Object.assign(fallback,{itemId,taskId:candidate.taskId,operationId:candidate.operationId,coverage:candidate.coverage,error:candidate.error});
      if (!candidate.error && improvesCoverage(selected,candidate)) {
        selected=candidate;
        source=fallback.source;
      }
    } catch (error) {
      if (error.recovery?.taskId||error.executed==='unknown'||error.code==='PROTOCOL_MISMATCH') throw error;
      fallback.error=mediaError(error);
    }
  }
  return {...selected,source,attempts};
}

export async function collectItemMedia(options) {
  validateItemMediaOptions(options);
  const url = itemUrl(options);
  const output = path.resolve(options.out);
  if (exists(output)) throw fail('OUTPUT_EXISTS', 'Use a new JSON output path');
  const connection = discover(options);
  requireNativeRead(connection);
  const listed = await readMailbox(connection);
  const container = resolveContainer(listed.containers, options.container);
  if (connection.endpoint.urlRoutingProtocol === 1) {
    const {resolution} = await callMailbox(connection, {method:'routing.test',url});
    if (resolution?.matched && (!resolution.available || resolution.containerId !== container.id)) {
      // routing.test previews all scopes. The native read resolves again with
      // the actual source and enforces every applicable routing rule.
      const source = resolution.sourceScope === 'merchant'
        ? (await inspectInConnection(connection,container.id)).container : null;
      if (source?.id !== container.id || source.platform !== 'taobao' || source.login?.service !== 'taobao')
        throw fail('URL_CONTAINER_CONFLICT','The product URL rule selects another container; inspect routing test before choosing the account',{executed:false});
    }
  }
  const itemId = options['item-id'];
  await ensureReadSession(connection,container,'taobao');
  const startedAt = new Date().toISOString();
  const collected = await collectAttempts(connection,container,itemId,url,options.url);
  const cleanup='task-managed';
  const report = {schemaVersion:1,...collected,container,cleanup,instanceId:connection.endpoint.instanceId,
    requestedUrl:new URL(url).origin + '/item.htm?id=' + itemId,startedAt,transport:'native-ecom-background-page'};
  report.status = !report.error && Object.values(report.coverage).every(entry => known(entry.status))
    ? 'completed' : 'partial';
  report.finishedAt = new Date().toISOString();
  writeNew(output, report);
  return {ok:!report.error, status:report.status, output, container, taskId:report.taskId,taskState:report.taskState,operationId:report.operationId,
    itemId:report.itemId, source:report.source, attempts:report.attempts, coverage:report.coverage, cleanup,
    ...(report.error ? {error:report.error} : {})};
}
