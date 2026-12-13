// Copyright 2026 The Ecom Authors. All rights reserved.
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. https://mozilla.org/MPL/2.0/

#include "brave/browser/ecom/alibaba1688_offer_capture.h"

#include <cmath>
#include <cstddef>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/location.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/task/sequenced_task_runner.h"
#include "net/base/url_util.h"
#include "url/gurl.h"

namespace ecom {
namespace {

constexpr char kReadAlibaba1688Offer[] = R"JS(((itemId) => {
  const isOffer = location.origin === 'https://detail.1688.com' && location.pathname === '/offer/' + itemId + '.html';
  if (/^(login|passport)([.-]|$)/i.test(location.hostname)) return {issue:'login'};
  if (document.querySelector('#baxia-punish, #nc_1_n1z') ||
      /访问过于频繁|访问异常|请进行安全验证|拖动滑块|验证后继续/.test(document.body?.innerText?.slice(0, 1600) ?? ''))
    return {issue:'restricted'};
  if (!isOffer) return /^https?:/.test(location.protocol) ? {issue:'redirected'} : null;
  const data = window.context?.result?.data;
  const gallery = data?.gallery?.fields;
  if (!gallery) {
    if (/商品已下架|该商品不存在|该商品已删除/.test(document.body?.innerText?.slice(0, 1600) ?? ''))
      return {issue:'unavailable'};
    return null;
  }
  const root = data.Root?.fields?.dataJson;
  if (String(gallery.offerId ?? root?.offerBaseInfo?.offerId) !== itemId ||
      (root?.offerBaseInfo?.offerId != null && String(root.offerBaseInfo.offerId) !== itemId))
    return {issue:'mismatch'};
  const fields = data.description?.fields;
  const descriptionUrl = fields?.detailUrl;
  const content = window.offer_details?.content;
  let description;
  if (descriptionUrl && typeof content === 'string' && content.length <= 4 * 1024 * 1024) {
    const template = document.createElement('template');
    template.innerHTML = content;
    const url = (node, names) => names.map(name => node.getAttribute(name)).find(value => value?.trim() && !value.startsWith('data:'));
    const image = (node, names) => url(node, names) ?? node.getAttribute('srcset')?.trim().split(/\s+/)[0];
    description = [];
    for (const node of template.content.querySelectorAll('img, picture > source, video, iframe, embed, object, [style]')) {
      const tag = node.localName;
      if (tag === 'img' || tag === 'source') {
        const source = image(node, ['data-original','data-lazy-src','data-ks-lazyload','data-src','src']);
        if (source) description.push({kind:'image', url:source});
      } else if (tag === 'video') {
        const poster = url(node, ['poster','data-poster']);
        if (poster) description.push({kind:'image', role:'video-poster', url:poster});
        const sources = [node, ...node.querySelectorAll('source')].map(source => url(source, ['data-src','src'])).filter(Boolean);
        for (const source of sources) description.push({kind:'video', url:source});
        if (!sources.length) description.push({kind:'video', url:null});
      } else if (['iframe','embed','object'].includes(tag)) {
        const source = url(node, ['data-src','src','data']);
        if (source) description.push({kind:'embed', url:source});
      }
      for (const match of (node.getAttribute('style') ?? '').matchAll(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi)) {
        description.push({kind:'image', role:'background', url:match[2].trim()});
      }
    }
  } else if (fields && descriptionUrl === '') {
    description = [];
  }
  const skuModel = root?.skuModel;
  const props = skuModel?.skuProps;
  const skuOptions = Array.isArray(props) ? props.map(property => ({
    propertyId: property.fid == null ? null : String(property.fid),
    property: property.prop,
    values: Array.isArray(property.value) ? property.value.map(value => ({name:value.name, imageUrl:value.imageUrl})) : null,
  })) : null;
  const decode = document.createElement('textarea');
  const decodeText = value => {
    decode.innerHTML = value;
    return decode.value;
  };
  const skuMap = skuModel?.skuInfoMap;
  const skuInfo = skuMap && typeof skuMap === 'object' ? Object.entries(skuMap).map(([key, sku]) => {
    const specAttrs = typeof sku.specAttrs === 'string' ? sku.specAttrs : key;
    return {...sku, specAttrs, optionNames:specAttrs.split(/&gt;|>/).map(decodeText)};
  }) : null;
  const price = data.mainPrice?.fields;
  const warning = data.productWarning?.fields;
  const packaging = data.productPackInfo?.fields;
  const packTable = document.querySelector('#productPackInfo .collapse-body table');
  const videoFields = ['url','videoUrl','playUrl','videoPlayUrl','mp4Url','videoSrc','sourceUrl','src','definitionUrl',
    'videoId','state','poster','posterUrl','cover','coverUrl','videoCover','videoCoverUrl','videoThumbnailURL','thumbnailUrl','picUrl'];
  const pickVideo = video => typeof video === 'string' ? {url:video} : video && typeof video === 'object'
    ? Object.fromEntries(videoFields.filter(key => ['string','number'].includes(typeof video[key])).map(key => [key,video[key]]))
    : null;
  const galleryVideos = [gallery.video, ...(Array.isArray(gallery.videos) ? gallery.videos : [])]
    .flat().map(pickVideo).filter(Boolean);
  for (const video of document.querySelectorAll('[data-module="od_picture_gallery"] video')) {
    for (const source of [video.currentSrc || video.getAttribute('src'), ...[...video.querySelectorAll('source[src]')].map(node => node.src)]) {
      if (source && !source.startsWith('blob:')) galleryVideos.push({url:source, poster:video.poster});
    }
  }
  return {
    title: gallery.subject ?? data.productTitle?.fields?.title,
    mainImages: gallery.mainImage,
    galleryImages: gallery.offerImgList ?? root?.images?.map(image => image.fullPathImageURI),
    galleryVideos,
    videoAbsent: gallery.video === null || (String(gallery.video?.videoId) === '0' && Number(gallery.video?.state) === 0),
    skuOptions, skuInfo,
    skuAbsent: root?.isSkuOffer === false || root?.offerSign?.isSkuOffer === false,
    prices:price ? {
      priceModel:price.priceModel,
      finalPriceModel:price.finalPriceModel,
      skuPriceScale:skuModel?.skuPriceScale,
    } : null,
    attributes:data.productAttributes?.fields?.data,
    officialDocuments:warning?.officialDocInfos,
    packaging:packTable || packaging?.pieceWeightScale || packaging?.unitWeight > 0 ? packaging : null,
    videoReady: gallery.video === null || (String(gallery.video?.videoId) === '0' && Number(gallery.video?.state) === 0) ||
      galleryVideos.some(video => video.url || video.videoUrl || video.playUrl || video.videoPlayUrl || video.mp4Url ||
        video.videoSrc || video.sourceUrl || video.src || video.definitionUrl),
    descriptionUrl,
    description,
  };
}))JS";

}  // namespace

std::string Alibaba1688OfferId(const GURL& url) {
  if (!url.SchemeIs("https") || url.host() != "detail.1688.com" ||
      url.has_username() || url.has_password() ||
      url.EffectiveIntPort() != 443)
    return {};
  std::string_view path = url.path();
  if (!path.starts_with("/offer/") || !path.ends_with(".html"))
    return {};
  path.remove_prefix(7);
  path.remove_suffix(5);
  if (path.empty() || path.size() > 30 ||
      path.find_first_not_of("0123456789") != std::string_view::npos)
    return {};
  return std::string(path);
}

Alibaba1688OfferCapture::Alibaba1688OfferCapture(std::string id) : id_(std::move(id)) {}
Alibaba1688OfferCapture::~Alibaba1688OfferCapture() = default;

bool Alibaba1688OfferCapture::Start(content::WebContents* contents) {
  reader_ = std::make_unique<NativeRead>(contents);
  return true;
}

bool Alibaba1688OfferCapture::Evaluate(Reply reply) {
  reader_->Read(std::string(kReadAlibaba1688Offer) + "('" + id_ + "')",
      base::BindOnce(&Alibaba1688OfferCapture::OnRead, weak_.GetWeakPtr(), std::move(reply)));
  return true;
}

void Alibaba1688OfferCapture::OnRead(Reply reply, base::Value result) {
  auto* dict = result.GetIfDict();
  if (dict) {
    pending_ = dict->FindIntByDottedPath("batch.pending").value_or(0) > 0;
    if (dict->FindBoolByDottedPath("batch.overflow").value_or(false))
      certificate_.Set("error", "1688_CERTIFICATES_RESPONSE_TOO_LARGE");
    if (const auto* events = dict->FindListByDottedPath("batch.events")) {
      for (const auto& entry : *events) {
        if (!certificate_ready() && entry.is_dict() && IsCertificateRequest(entry.GetDict()))
          RecordCertificate(entry.GetDict());
      }
    }
  }
  auto* state = dict ? dict->FindDict("value") : nullptr;
  std::move(reply).Run(state ? std::move(*state) : base::DictValue());
}

bool Alibaba1688OfferCapture::certificate_ready() const { return certificate_.contains("data"); }
bool Alibaba1688OfferCapture::certificate_pending() const { return pending_; }
base::DictValue Alibaba1688OfferCapture::TakeCertificate() {
  if (!certificate_ready() && certificate_pending())
    certificate_.Set("error", "1688_CERTIFICATES_PENDING");
  return std::move(certificate_);
}

bool Alibaba1688OfferCapture::MatchesId(const base::Value* value) const {
  if (!value)
    return false;
  if (const auto* string = value->GetIfString())
    return *string == id_;
  const double number = value->GetIfDouble().value_or(-1);
  return number >= 0 && number <= 9007199254740991.0 &&
         std::floor(number) == number &&
         base::NumberToString(static_cast<uint64_t>(number)) == id_;
}

bool Alibaba1688OfferCapture::IsCertificateRequest(const base::DictValue& event) const {
  const auto* method = event.FindString("method");
  const auto* address = event.FindString("url");
  if (!method || *method != "GET" || !address)
    return false;
  const GURL url(*address);
  std::string data;
  if (!url.SchemeIs("https") || url.host() != "h5api.m.1688.com" ||
      url.has_username() || url.has_password() ||
      url.EffectiveIntPort() != 443 ||
      url.path() != "/h5/mtop.1688.mmga.offerdetail.service/1.0/" ||
      !net::GetValueForKeyInQuery(url, "data", &data) || data.size() > 8192)
    return false;
  const auto input = base::JSONReader::ReadDict(data, base::JSON_PARSE_RFC);
  const auto* query = input ? input->FindDict("mmgaRequest") : nullptr;
  std::optional<base::DictValue> decoded;
  if (!query && input) {
    if (const auto* string = input->FindString("mmgaRequest"))
      decoded = base::JSONReader::ReadDict(*string, base::JSON_PARSE_RFC);
    if (decoded)
      query = &*decoded;
  }
  const auto* service = query ? query->FindString("serviceName") : nullptr;
  return service && *service == "pcOfferCertificateService" &&
         MatchesId(query->Find("offerId"));
}

void Alibaba1688OfferCapture::RecordCertificate(const base::DictValue& event) {
  certificate_.Set("error", "1688_CERTIFICATES_INVALID_RESPONSE");
  const auto* body = event.FindString("body");
  if (!body || body->size() > kBodyLimit)
    return;
  auto json = base::TrimWhitespaceASCII(*body, base::TRIM_ALL);
  if (!json.starts_with("{")) {
    if (json.ends_with(";"))
      json.remove_suffix(1);
    json = base::TrimWhitespaceASCII(json, base::TRIM_ALL);
    const size_t open = json.find('(');
    if (open == std::string_view::npos || !json.ends_with(")"))
      return;
    json = json.substr(open + 1, json.size() - open - 2);
  }
  auto response = base::JSONReader::ReadDict(json, base::JSON_PARSE_RFC);
  auto* data = response ? response->FindDict("data") : nullptr;
  const auto* status = response ? response->FindList("ret") : nullptr;
  if (!data || !status)
    return;
  const auto* offer_id = data->Find("offerId");
  if (offer_id && !MatchesId(offer_id)) {
    certificate_.Set("error", "1688_OFFER_ID_MISMATCH");
    return;
  }
  for (const auto& entry : *status) {
    if (entry.is_string() && entry.GetString().starts_with("SUCCESS")) {
      certificate_.Remove("error");
      certificate_.Set("data", std::move(*data));
      return;
    }
  }
  certificate_.Set("error", "1688_CERTIFICATES_UNAVAILABLE");
}

}  // namespace ecom
