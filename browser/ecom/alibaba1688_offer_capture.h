// Copyright 2026 The Ecom Authors. All rights reserved.
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. https://mozilla.org/MPL/2.0/
#ifndef BRAVE_BROWSER_ECOM_ALIBABA1688_OFFER_CAPTURE_H_
#define BRAVE_BROWSER_ECOM_ALIBABA1688_OFFER_CAPTURE_H_

#include <cmath>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

#include "base/base64.h"
#include "base/containers/span.h"
#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/location.h"
#include "base/memory/scoped_refptr.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/string_view_util.h"
#include "base/task/sequenced_task_runner.h"
#include "base/values.h"
#include "content/public/browser/devtools_agent_host.h"
#include "content/public/browser/devtools_agent_host_client.h"
#include "net/base/url_util.h"
#include "url/gurl.h"

namespace ecom {

inline std::string Alibaba1688OfferId(const GURL& url) {
  if (!url.SchemeIs("https") || url.host() != "detail.1688.com" ||
      url.has_username() || url.has_password() ||
      url.EffectiveIntPort() != 443)
    return {};
  std::string_view path = url.path_piece();
  if (!path.starts_with("/offer/") || !path.ends_with(".html"))
    return {};
  path.remove_prefix(7);
  path.remove_suffix(5);
  if (path.empty() || path.size() > 30 ||
      path.find_first_not_of("0123456789") != std::string_view::npos)
    return {};
  return std::string(path);
}

inline constexpr char kReadAlibaba1688Offer[] = R"JS(((itemId) => {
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

// Browser-owned protocol client for one hidden offer page. Commands and the
// extraction script are fixed here; the CLI supplies only the offer URL.
class Alibaba1688OfferCapture final : public content::DevToolsAgentHostClient {
 public:
  using Reply = base::OnceCallback<void(base::DictValue)>;

  explicit Alibaba1688OfferCapture(std::string id) : id_(std::move(id)) {}
  ~Alibaba1688OfferCapture() override {
    if (host_)
      host_->DetachClient(this);
  }

  bool Start(content::WebContents* contents) {
    host_ = content::DevToolsAgentHost::GetOrCreateFor(contents);
    if (!host_ || !host_->AttachClient(this)) {
      host_.reset();
      return false;
    }
    Send(++sequence_, "Network.enable",
         base::DictValue().Set("maxTotalBufferSize", 8 * 1024 * 1024)
             .Set("maxResourceBufferSize", kBodyLimit));
    return true;
  }

  bool Evaluate(Reply reply) {
    if (!host_ || evaluation_)
      return false;
    evaluation_ = std::move(reply);
    evaluation_id_ = ++sequence_;
    Send(evaluation_id_, "Runtime.evaluate",
         base::DictValue().Set("returnByValue", true)
             .Set("expression", std::string(kReadAlibaba1688Offer) + "('" +
                                    id_ + "')"));
    return true;
  }

  bool certificate_ready() const { return certificate_.contains("data"); }
  bool certificate_pending() const { return !request_id_.empty() || body_id_; }
  base::DictValue TakeCertificate() {
    if (!certificate_ready() && certificate_pending())
      certificate_.Set("error", "1688_CERTIFICATES_PENDING");
    return std::move(certificate_);
  }

 private:
  static constexpr int kBodyLimit = 1024 * 1024;

  bool IsTrusted() override { return false; }
  bool MayReadLocalFiles() override { return false; }
  bool MayWriteLocalFiles() override { return false; }
  bool AllowUnsafeOperations() override { return false; }
  void AgentHostClosed(content::DevToolsAgentHost*) override { host_.reset(); }

  void Send(int id, const char* method, base::DictValue params) {
    const auto command =
        base::WriteJson(base::DictValue().Set("id", id).Set("method", method)
                            .Set("params", std::move(params)));
    if (command && host_)
      host_->DispatchProtocolMessage(this, base::as_byte_span(*command));
  }

  bool MatchesId(const base::Value* value) const {
    if (!value)
      return false;
    if (const auto* string = value->GetIfString())
      return *string == id_;
    const double number = value->GetIfDouble().value_or(-1);
    return number >= 0 && number <= 9007199254740991.0 &&
           std::floor(number) == number &&
           base::NumberToString(static_cast<uint64_t>(number)) == id_;
  }

  bool IsCertificateRequest(const base::DictValue& event) const {
    const auto* method = event.FindStringByDottedPath("params.request.method");
    const auto* address = event.FindStringByDottedPath("params.request.url");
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

  void RecordCertificate(const base::DictValue& event) {
    certificate_.Set("error", "1688_CERTIFICATES_INVALID_RESPONSE");
    const auto* body = event.FindStringByDottedPath("result.body");
    std::string decoded;
    if (body && event.FindBoolByDottedPath("result.base64Encoded").value_or(false)) {
      if (!base::Base64Decode(*body, &decoded))
        return;
      body = &decoded;
    }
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

  void DispatchProtocolMessage(content::DevToolsAgentHost*,
                               base::span<const uint8_t> message) override {
    if (message.size() > 4 * kBodyLimit)
      return;
    auto event = base::JSONReader::ReadDict(base::as_string_view(message),
                                           base::JSON_PARSE_RFC);
    if (!event)
      return;
    if (const auto id = event->FindInt("id")) {
      if (*id == body_id_) {
        body_id_ = 0;
        RecordCertificate(*event);
      } else if (*id == evaluation_id_ && evaluation_) {
        auto* value = event->FindDictByDottedPath("result.result.value");
        base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
            FROM_HERE, base::BindOnce(std::move(evaluation_),
                                      value ? std::move(*value)
                                            : base::DictValue()));
      }
      return;
    }
    const auto* method = event->FindString("method");
    const auto* request = event->FindStringByDottedPath("params.requestId");
    if (!method || !request || certificate_ready())
      return;
    if (*method == "Network.requestWillBeSent") {
      if (*request == request_id_)
        request_id_.clear();
      if (!body_id_ && IsCertificateRequest(*event))
        request_id_ = *request;
    } else if (*request == request_id_ && *method == "Network.loadingFailed") {
      request_id_.clear();
      certificate_.Set("error", "1688_CERTIFICATES_REQUEST_FAILED");
    } else if (*request == request_id_ && *method == "Network.loadingFinished") {
      request_id_.clear();
      body_id_ = ++sequence_;
      Send(body_id_, "Network.getResponseBody",
           base::DictValue().Set("requestId", *request));
    }
  }

  const std::string id_;
  scoped_refptr<content::DevToolsAgentHost> host_;
  Reply evaluation_;
  int sequence_ = 0;
  int evaluation_id_ = 0;
  int body_id_ = 0;
  std::string request_id_;
  base::DictValue certificate_;
};

}  // namespace ecom

#endif  // BRAVE_BROWSER_ECOM_ALIBABA1688_OFFER_CAPTURE_H_
