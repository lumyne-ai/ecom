import {ensureReadSession} from '../../login/native-session.mjs';
import {requireNativeRead} from '../native-product.mjs';
import path from 'node:path';
import {callMailbox, discover, instanceOf, resolveContainer} from '../../browser/session.mjs';
import {exists, fail, writeNew} from '../../common.mjs';

const offerOrigin = 'https://detail.1688.com';
const offerPath = /^\/offer\/(\d{1,30})\.html$/;
const offerIdPattern = /^\d{1,30}$/;

function offerUrl(value) {
  try {
    const url = new URL(value);
    const itemId = url.pathname.match(offerPath)?.[1];
    if (url.origin === offerOrigin && !url.username && !url.password && itemId) return {url, itemId};
  } catch {}
  return null;
}

export function offerMediaOptions(options) {
  const target = [options.target, options['item-id'], options.url].filter(value => value !== undefined);
  if (target.length !== 1 || !target[0]?.trim() || target[0].length > 8192)
    throw fail('INVALID_ARGUMENT', 'Specify one 1688 offer ID or detail.1688.com offer URL');
  const value = target[0].trim();
  const offer = options.url === undefined && offerIdPattern.test(value)
    ? offerUrl(offerOrigin + '/offer/' + value + '.html')
    : options['item-id'] === undefined && offerUrl(value);
  if (!offer) throw fail('INVALID_ARGUMENT', 'Use a numeric 1688 offer ID or https://detail.1688.com/offer/ID.html');
  if (options.out && path.extname(options.out).toLowerCase() !== '.json')
    throw fail('INVALID_ARGUMENT', '--out must name a new .json file');
  offer.url.hash = '';
  return offer;
}

export function offerAssetUrl(value) {
  if (typeof value !== 'string' || !/^(?:https?:)?\/\//i.test(value.trim()) || value.length > 8192) return null;
  try {
    const url = new URL(value, offerOrigin);
    const trusted = ['alicdn.com', '1688.com', 'taobao.com', 'tmall.com', 'aliyuncs.com', 'alibaba.com']
      .some(domain => url.hostname === domain || url.hostname.endsWith('.' + domain));
    if (!trusted || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) return null;
    url.protocol = 'https:';
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

function coverage(records, sourceCount, absent = false) {
  const count = records.length;
  return {count, status: sourceCount == null ? absent ? 'absent' : 'unavailable' :
    count < sourceCount ? count ? 'partial' : 'unavailable' : count ? 'captured' : 'absent'};
}

export function normalizeOfferMedia(state, certificate) {
  const image = value => offerAssetUrl(typeof value === 'string' ? value : value?.url ?? value?.imageUrl);
  const mainImages = (state.mainImages ?? []).map(image).filter(Boolean);
  const galleryImages = (state.galleryImages ?? []).map(image).filter(Boolean);
  const skuOptions = (state.skuOptions ?? []).flatMap(property => (property.values ?? []).map(value => ({
    propertyId:property.propertyId, property:property.property, name:value.name, imageUrl:image(value.imageUrl),
  })));
  const skuImages = skuOptions.filter(value => value.imageUrl);
  const skuSourceCount = (state.skuOptions ?? []).flatMap(property => property.values ?? []).filter(value => value.imageUrl).length;
  const skus = (state.skuInfo ?? []).map(({optionNames, ...sku}) => {
    const options = optionNames.map((name, index) => {
      const property = state.skuOptions?.[index];
      const match = property?.values?.find(value => value.name === name);
      return {propertyId:match ? property.propertyId : null, property:match ? property.property : null,
        name, imageUrl:image(match?.imageUrl)};
    });
    return {...sku, skuId:sku.skuId == null ? null : String(sku.skuId), name:optionNames.join(' / '),
      options, imageUrls:options.map(option => option.imageUrl).filter(Boolean)};
  });
  const mainVideos = [];
  for (const entry of state.galleryVideos ?? []) {
    const urls = new Set(['url','videoUrl','playUrl','videoPlayUrl','mp4Url','videoSrc','sourceUrl','src','definitionUrl']
      .map(key => offerAssetUrl(entry[key])).filter(Boolean));
    const posterUrl = ['poster','posterUrl','cover','coverUrl','videoCover','videoCoverUrl','videoThumbnailURL','thumbnailUrl','picUrl']
      .map(key => image(entry[key])).find(Boolean) ?? null;
    const videoId = entry.videoId && String(entry.videoId) !== '0' ? String(entry.videoId) : null;
    for (const url of urls) {
      const existing = mainVideos.find(record => record.url === url);
      if (existing) {
        existing.videoId ??= videoId;
        existing.posterUrl ??= posterUrl;
      } else {
        mainVideos.push({url, videoId, posterUrl});
      }
    }
    if (!urls.size && (videoId || posterUrl || entry.state > 0 || entry.url || entry.videoUrl || entry.playUrl))
      mainVideos.push({url:null, videoId, posterUrl});
  }
  const videos = mainVideos.filter(video => video.url || !video.videoId ||
    !mainVideos.some(other => other.url && other.videoId === video.videoId));
  const descriptionMedia = (state.description ?? []).flatMap(({url:source, ...entry}) => {
    const url = offerAssetUrl(source);
    return url ? [{...entry,url}] : [];
  });
  const playable = videos.filter(video => video.url);
  const descriptionDirect = descriptionMedia.filter(entry => entry.kind !== 'embed');
  const officialDocuments = Array.isArray(state.officialDocuments) ? state.officialDocuments : [];
  const certificatePayload = certificate?.data ?? null;
  const countEntries = value => Array.isArray(value) ? value.length :
    value && typeof value === 'object' ? Object.values(value).reduce((count, entry) => count + countEntries(entry), 0) :
    value ? 1 : 0;
  const certificateCount = officialDocuments.length + countEntries(certificatePayload?.certificates) +
    countEntries(certificatePayload?.crossBorderCertificates) + countEntries(certificatePayload?.simpleCertificateInfo);
  const certificatesStatus = certificate?.error ? certificateCount ? 'partial' : 'unavailable' :
    certificateCount ? 'captured' : 'absent';
  const packaging = state.packaging ?? null;
  const attributes = Array.isArray(state.attributes) ? state.attributes : [];
  const specificPrice = state.prices?.priceModel?.specificSkuPriceModel;
  const currentPrices = state.prices?.priceModel?.currentPrices;
  const displayPrice = specificPrice?.price ?? (currentPrices?.length === 1 ? currentPrices[0].price : null);
  return {
    title:state.title ?? null, mainImages, galleryImages, mainVideos:videos,
    price:state.prices ? {currency:'CNY', displayPrice,
      displaySkuId:specificPrice?.specificSkuId ?? state.prices.priceModel?.specificSkuId ?? null, ...state.prices} : null,
    skuOptions, skuImages, skus,
    attributes,
    certificates:{officialDocuments, response:certificatePayload, ...(certificate?.error ? {error:certificate.error} : {})},
    packaging,
    descriptionImages:descriptionMedia.filter(entry => entry.kind === 'image').map(entry => entry.url),
    descriptionMedia,
    descriptionUrl:offerAssetUrl(state.descriptionUrl),
    coverage:{
      mainImages:coverage(mainImages, state.mainImages?.length),
      galleryImages:coverage(galleryImages, state.galleryImages?.length),
      mainVideos:coverage(playable, videos.length || null, state.videoAbsent),
      skus:coverage(skus, state.skuInfo?.length, state.skuAbsent),
      skuPrices:coverage(skus.filter(sku => [sku.price,sku.discountPrice].some(value =>
        (typeof value === 'string' && value.trim() !== '') || typeof value === 'number')), state.skuInfo?.length, state.skuAbsent),
      skuImages:coverage(skuImages, state.skuOptions?.every(property => property.values !== null) ? skuSourceCount : null, state.skuAbsent),
      attributes:coverage(attributes, state.attributes?.length),
      certificates:{count:certificateCount,status:certificatesStatus},
      packaging:{count:packaging?.pieceWeightScale?.pieceWeightScaleInfo?.length ?? (packaging ? 1 : 0),
        status:packaging ? 'captured' : 'absent'},
      description:coverage(descriptionDirect, state.description?.length),
    },
  };
}

const is1688Container = container => {
  if (container.platform !== 'custom') return false;
  try {
    const home = new URL(container.homeUrl);
    return home.origin === 'https://www.1688.com' && !home.username && !home.password;
  } catch {
    return false;
  }
};

async function readEcomOffer(offer, options, deps) {
  const connect = deps.discover ?? discover;
  const call = deps.call ?? callMailbox;
  const connection = connect(options);
  requireNativeRead(connection);
  if (connection.endpoint.alibaba1688OfferProtocol !== 1)
    throw fail('BROWSER_UPGRADE_REQUIRED', 'Use an Ecom build with native 1688 offer reading support');
  const {shops} = await call(connection, {method:'shops.list'});
  if (!Array.isArray(shops))
    throw fail('PROTOCOL_MISMATCH', 'Ecom did not return account metadata');
  const candidates = shops.filter(is1688Container);
  if (!options.container && candidates.length !== 1)
    throw fail(candidates.length ? 'CONTAINER_AMBIGUOUS' : '1688_CONTAINER_REQUIRED',
      'Select an existing 1688 account with --container');
  const selected = options.container ? resolveContainer(shops, options.container) : candidates[0];
  if (!is1688Container(selected))
    throw fail('1688_CONTAINER_REQUIRED', 'Select an Ecom 1688 account with a www.1688.com homepage');
  await ensureReadSession(connection,selected,'1688');
  const receipt = await call(connection, {
    method:'1688.offer.get', containerId:selected.id, url:offer.url.href,
  }, 30000);
  if (receipt.containerId !== selected.id || receipt.itemId !== offer.itemId ||
      receipt.visibleTabsCreated !== false || receipt.closeRequested !== false || !receipt.taskId || receipt.taskState !== 'completed' ||
      !receipt.offer || typeof receipt.offer !== 'object' || Array.isArray(receipt.offer))
    throw fail('PROTOCOL_MISMATCH', 'Ecom did not confirm the requested offer in its Agent task page',
      {operationId:receipt.operationId,executed:true});
  return {
    taskId:receipt.taskId, operationId:receipt.operationId, instance:instanceOf(connection),
    container:{id:selected.id,name:selected.name},
    media:normalizeOfferMedia(receipt.offer, receipt.certificate),
  };
}

export async function collectOfferMedia(options, deps = {}) {
  const offer = offerMediaOptions(options);
  const output = path.resolve(options.out ?? '1688-' + offer.itemId + '.json');
  if (exists(output)) throw fail('OUTPUT_EXISTS', 'Use a new JSON report path');
  const {media, taskId, operationId, instance, container} = await readEcomOffer(offer, options, deps);
  const status = Object.values(media.coverage).every(entry => ['captured','absent'].includes(entry.status))
    && media.mainImages.length ? 'completed' : 'partial';
  const source = 'agent-task-page';
  const cleanup = 'task-managed';
  const report = {
    ok:true, schemaVersion:1, taskId, operationId, status, itemId:offer.itemId, instance, container,
    url:offer.url.origin + offer.url.pathname, source, transport:'native-ecom-background-page', cleanup, ...media,
  };
  writeNew(output, report);
  return {ok:true, schemaVersion:report.schemaVersion, taskId, operationId, itemId:report.itemId,
    status, instance, container, source, cleanup, coverage:report.coverage, output};
}
