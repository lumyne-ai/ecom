// Copyright 2026 The Ecom Authors. All rights reserved.
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. https://mozilla.org/MPL/2.0/
#ifndef BRAVE_BROWSER_ECOM_PAGE_READ_H_
#define BRAVE_BROWSER_ECOM_PAGE_READ_H_

#include <map>
#include "base/uuid.h"
#include "base/memory/raw_ptr.h"
#include "brave/browser/ecom/shop_container_service.h"
#include "brave/browser/ecom/product_read.h"
#include "net/base/url_util.h"

#include "base/files/file_util.h"
#include "base/json/json_reader.h"
#include "base/memory/weak_ptr.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/thread_pool.h"
#include "base/timer/timer.h"
#include "base/values.h"
#include "brave/browser/ecom/alibaba1688_offer_capture.h"
#include "brave/browser/ecom/memory_actions.h"
#include "brave/browser/ecom/qianniu_products_page.h"
#include "brave/browser/ecom/qianniu_products_response.h"
#include "brave/browser/ecom/taobao_search_page.h"
#include "brave/browser/ecom/url_routing_rules.h"
#include "brave/browser/ecom/xhs_note_page.h"
#include "brave/components/containers/content/browser/storage_partition_utils.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface_iterator.h"
#include "chrome/browser/ui/navigator/browser_navigator.h"
#include "chrome/browser/ui/navigator/browser_navigator_params.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/common/chrome_isolated_world_ids.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/site_instance.h"
#include "content/public/browser/storage_partition_config.h"
#include "content/public/browser/web_contents.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "net/http/http_response_headers.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "services/network/public/mojom/url_loader_factory.mojom.h"
#include "services/network/public/mojom/url_response_head.mojom.h"

namespace ecom {

inline bool IsPageReadUrl(const GURL& url) {
  return url.is_valid() && url.SchemeIs("https") && url.has_host() &&
         !url.has_username() && !url.has_password() && !url.HostIsIPAddress() &&
         !url.DomainIs("localhost") && !url.DomainIs("local") &&
         (!url.has_port() || url.EffectiveIntPort() == 443);
}

class PageRead {
 public:
  using Reply = base::OnceCallback<void(base::DictValue)>;
  enum class Mode { kRead, kDownload, kTaobaoSearch, kQianniuProducts,
                    kQianniuProductsRaw, kXhsNote, kAlibaba1688Offer, kItemMedia, kPddOverview };

  PageRead(std::string container, GURL url, Mode mode, Reply reply,
           std::string settings = "{}");
  ~PageRead();

  void Start(Profile* profile) {
    profile_ = profile;
    initial_url_ = search_url_.is_valid() ? search_url_ : url_;
    auto* contents = ManagedReadPage(profile_, task_id_, container_, InitialUrl(), true, "loading");
    if (!contents) {
      Fail("TASK_OPEN_FAILED");
      return;
    }
    page_ = contents->GetWeakPtr();
    page_->SetAudioMuted(true);
    if (IsProductRead())
      reader_ = std::make_unique<NativeRead>(contents);
    if (mode_ == Mode::kAlibaba1688Offer) {
      alibaba_capture_ = std::make_unique<Alibaba1688OfferCapture>(
          Alibaba1688OfferId(url_));
      if (!alibaba_capture_->Start(page_.get())) {
        Fail("1688_CAPTURE_UNAVAILABLE");
        return;
      }
    }
    if (mode_ == Mode::kQianniuProductsRaw) {
      const auto settings =
          base::JSONReader::ReadDict(settings_, base::JSON_PARSE_RFC);
      qianniu_response_ = std::make_unique<QianniuProductsResponse>(
          settings && (settings->contains("title") ||
                       settings->contains("itemIds") ||
                       settings->contains("sellerCode")));
      reader_ = std::make_unique<NativeRead>(page_.get());
    }
    started_ = base::TimeTicks::Now();
    page_->GetController().LoadURLWithParams(
        content::NavigationController::LoadURLParams(search_url_.is_valid() ? search_url_ : url_));
    timer_.Start(FROM_HERE,
                 IsProductRead() ? base::Seconds(85) : IsQianniuRead() ? base::Minutes(4) : base::Seconds(24),
                 base::BindOnce(&PageRead::TimedOut, weak_.GetWeakPtr()));
    Poll();
  }

 private:
  const GURL& InitialUrl() const { return initial_url_; }

  bool Controlled() {
    return page_ && ManagedReadPage(profile_, task_id_, container_, InitialUrl(), false,
                                    "reading") == page_.get();
  }

  bool IsProductRead() const {
    return mode_ == Mode::kItemMedia || mode_ == Mode::kPddOverview;
  }

  void PollProduct() {
    const GURL& current = page_->GetLastCommittedURL();
    const bool item = mode_ == Mode::kItemMedia;
    if (current.host().starts_with("login.") || current.host().starts_with("passport.") ||
        current.path().starts_with("/login")) {
      Fail(item ? "TAOBAO_LOGIN_REQUIRED" : "AUTH_REQUIRED");
      return;
    }
    if (current.host().starts_with("sec.") || current.path().find("punish") != std::string::npos) {
      Fail(item ? "TAOBAO_ACCESS_RESTRICTED" : "PDD_VERIFICATION_REQUIRED");
      return;
    }
    if (landing_) {
      if (base::TimeTicks::Now() - started_ > base::Seconds(35)) {
        Fail("ITEM_SEARCH_MI_ID_NOT_FOUND");
        return;
      }
      const GURL product = TaobaoProductUrlFromSearchLanding(current);
      std::string token;
      if (IsTaobaoProductPage(current) && product.is_valid() &&
          net::GetValueForKeyInQuery(product, "mi_id", &token)) {
        landing_ = false;
        search_url_ = GURL();
        page_->GetController().LoadURLWithParams(content::NavigationController::LoadURLParams(
            net::AppendQueryParameter(url_, "mi_id", token)));
      }
      Wait();
      return;
    }
    if (!SameTarget() || !page_->GetPrimaryMainFrame()->IsRenderFrameLive()) {
      Wait();
      return;
    }
    std::string requested_sku;
    if (item)
      net::GetValueForKeyInQuery(url_, "skuId", &requested_sku);
    auto args = item ? base::WriteJson(base::DictValue().Set("itemId", GetTaobaoProductId(url_))
                             .Set("skuId", requested_sku).Set("search",search_url_.is_valid())).value_or("{}") : settings_;
    reader_->Read(std::string(item ? kItemMedia : kProductOverview) + "(" + args + ")",
                  base::BindOnce(&PageRead::OnProduct, weak_.GetWeakPtr()));
  }

  void OnProduct(base::Value response) {
    if (!Controlled()) {
      Fail("TASK_STATE_CHANGED");
      return;
    }
    auto* value = response.is_dict() ? response.GetDict().FindDict("value") : nullptr;
    if (!SameTarget() || !value) {
      Wait();
      return;
    }
    if (const auto* code = value->FindString("errorCode");
        code && (*code == "TAOBAO_LIMITED_PRODUCT_PAGE" || *code == "AUTH_REQUIRED" || *code == "TAOBAO_ACCESS_RESTRICTED" ||
                 *code == "TAOBAO_LOGIN_REQUIRED" || *code == "TAOBAO_VERIFICATION_REQUIRED" ||
                 *code == "PAGE_TARGET_UNAVAILABLE" || *code == "RATE_LIMITED" ||
                 *code == "PDD_VERIFICATION_REQUIRED")) {
      Fail(code->c_str());
      return;
    }
    if (search_url_.is_valid()) {
      const auto* link = value->FindString("link");
      const auto target = link ? FindFirstTaobaoSearchProductLink(base::ListValue().Append(*link)) : GURL();
      if (!target.is_valid()) {
        Fail(value->contains("errorCode") ? "TAOBAO_SEARCH_UNAVAILABLE" : "ITEM_STORE_PRODUCT_NOT_FOUND");
        return;
      }
      landing_ = true;
      page_->GetController().LoadURLWithParams(content::NavigationController::LoadURLParams(target));
      Wait();
      return;
    }
    if (mode_ == Mode::kItemMedia) {
      // SameTarget already checked the container and exact product ID.
      // Only return a host hint, never tracking parameters or credentials.
      const auto& current = page_->GetLastCommittedURL();
      value->Set("productHost", std::string(current.host()));
    }
    Finish(base::DictValue().Set("ok",true).Set("visibleTabsCreated",false)
               .Set("productRead",std::move(*value)));
  }

  void OnBatch(base::Value result) {
    if (!Controlled()) {
      Fail("TASK_STATE_CHANGED");
      return;
    }
    if (!SameTarget()) {
      Fail("QIANNIU_PAGE_UNAVAILABLE");
      return;
    }
    if (auto* batch = result.is_dict() ? result.GetDict().FindDict("batch") : nullptr)
      qianniu_response_->Consume(*batch);
    if (qianniu_response_->oversized()) {
      Fail("QIANNIU_RESPONSE_TOO_LARGE");
      return;
    }
    if (qianniu_result_) {
      if (++missing_batches_ > 20) {
        Fail("QIANNIU_RAW_RESPONSE_MISSING");
        return;
      }
      FinishQianniuIfReady();
      return;
    }
    ReadQianniu();
  }

  void ReadQianniu() {
    page_->GetPrimaryMainFrame()->ExecuteJavaScriptInIsolatedWorld(
        std::u16string(kReadQianniuProducts) + u"(" + base::UTF8ToUTF16(settings_) + u")",
        base::BindOnce(&PageRead::OnRead, weak_.GetWeakPtr()), ISOLATED_WORLD_ID_CHROME_INTERNAL);
  }

  bool IsQianniuRead() const {
    return mode_ == Mode::kQianniuProducts ||
           mode_ == Mode::kQianniuProductsRaw;
  }

  // Only canonical item links may lose skuId. A missing SKU is never
  // evidence of selection. Keep other requests on exact query matching.
  bool MatchesItem(const GURL& current) const {
    const auto id = GetTaobaoProductId(url_);
    if (id.empty() || GetTaobaoProductId(current) != id ||
        url_.host() != current.host())
      return false;
    std::string sku;
    if (!net::GetValueForKeyInQuery(url_, "skuId", &sku) || sku.empty() ||
        sku.size() > 32 || sku.find_first_not_of("0123456789") != std::string::npos)
      return false;
    const auto canonical = "id=" + id;
    const auto with_sku = canonical + "&skuId=" + sku;
    const auto reversed = "skuId=" + sku + "&" + canonical;
    return (url_.query() == with_sku || url_.query() == reversed) &&
           (current.query() == canonical || current.query() == with_sku ||
            current.query() == reversed);
  }

  std::string CurrentSku() const {
    std::string sku;
    net::GetValueForKeyInQuery(page_->GetLastCommittedURL(), "skuId", &sku);
    return sku;
  }

  bool SameTarget() const {
    if (!page_ || containers::GetContainerIdForWebContents(page_.get()) != container_)
      return false;
    const GURL& current = page_->GetLastCommittedURL();
    if (mode_ == Mode::kItemMedia)
      return search_url_.is_valid() ? IsTaobaoSearchPageForQuery(current,search_url_) :
             GetTaobaoProductId(current) == GetTaobaoProductId(url_);
    if (mode_ == Mode::kPddOverview)
      return current.DeprecatedGetOriginAsURL() == url_.DeprecatedGetOriginAsURL() && current.path() == url_.path();
    if (mode_ == Mode::kTaobaoSearch) {
      return IsTaobaoSearchPageForQuery(current, url_);
    }
    if (mode_ == Mode::kXhsNote) {
      return XhsNoteId(current) == XhsNoteId(url_);
    }
    if (mode_ == Mode::kAlibaba1688Offer) {
      const std::string id = Alibaba1688OfferId(current);
      return !id.empty() && id == Alibaba1688OfferId(url_);
    }
    return current.DeprecatedGetOriginAsURL() == url_.DeprecatedGetOriginAsURL() &&
           current.path() == url_.path() &&
           (IsQianniuRead() || current.query() == url_.query() ||
            (mode_ == Mode::kRead && MatchesItem(current)));
  }

  void Poll() {
    if (!Controlled()) {
      Fail("TASK_STATE_CHANGED");
      return;
    }
    auto* frame = page_->GetPrimaryMainFrame();
    if (!frame->IsRenderFrameLive() || !page_->GetLastCommittedURL().SchemeIs("https")) {
      Wait();
      return;
    }
    frame->ExecuteJavaScriptInIsolatedWorld(
        uR"JS((() => {
          const message = document.title + '\n' +
            (document.querySelector('[role=alert],.error-page,.error-wrapper')?.innerText ||
             (document.body?.innerText || '').slice(0, 320));
          if (/请求过于频繁|操作过于频繁|访问过于频繁|Too Many Requests/i.test(message)) return 'RATE_LIMITED';
          if (/安全限制|访问受限|禁止访问|访问异常提示|当前访问存在异常/.test(message)) return 'ACCESS_RESTRICTED';
          if (/安全验证|请完成验证|滑动验证|拖动滑块/.test(message) ||
              document.querySelector('#baxia-punish #nocaptcha')) return 'VERIFICATION_REQUIRED';
          return 'clear';
        })())JS",
        base::BindOnce(&PageRead::AfterGate, weak_.GetWeakPtr()),
        ISOLATED_WORLD_ID_CHROME_INTERNAL);
  }

  void AfterGate(base::Value gate) {
    if (!Controlled()) {
      Fail("TASK_STATE_CHANGED");
      return;
    }
    if (!gate.is_string()) {
      Wait();
      return;
    }
    if (gate.GetString() != "clear") {
      Fail(gate.GetString().c_str());
      return;
    }
    if (mode_ == Mode::kRead && IsTaobaoProductPage(url_)) {
      const auto host = page_->GetLastCommittedURL().host();
      if (host == "login.taobao.com" || host == "login.tmall.com" ||
          host == "passport.taobao.com") {
        Fail("TAOBAO_LOGIN_REQUIRED");
        return;
      }
    }
    if (mode_ == Mode::kAlibaba1688Offer) {
      PollAlibaba1688();
      return;
    }
    if (IsProductRead()) {
      PollProduct();
      return;
    }
    if (IsQianniuRead()) {
      const GURL& current = page_->GetLastCommittedURL();
      if (current.SchemeIs("https") &&
          (current.host() == "login.taobao.com" ||
           current.host() == "loginmyseller.taobao.com" ||
           current.host() == "login.tmall.com" ||
           current.host() == "passport.taobao.com")) {
        Fail("QIANNIU_LOGIN_REQUIRED");
        return;
      }
      if (!SameTarget() &&
          base::TimeTicks::Now() - started_ >= base::Seconds(20)) {
        Fail("QIANNIU_PAGE_UNAVAILABLE");
        return;
      }
      if (SameTarget() && page_->GetPrimaryMainFrame()->IsRenderFrameLive()) {
        if (reader_)
          reader_->Read("null",base::BindOnce(&PageRead::OnBatch, weak_.GetWeakPtr()));
        else
          ReadQianniu();
        return;
      }
      Wait();
      return;
    }
    if (mode_ == Mode::kTaobaoSearch) {
      const GURL& current = page_->GetLastCommittedURL();
      if (current.SchemeIs("https") &&
          (current.host() == "login.taobao.com" ||
           current.host() == "login.tmall.com" ||
           current.host() == "passport.taobao.com")) {
        FinishSearch("login-required");
        return;
      }
    }
    if (mode_ == Mode::kXhsNote) {
      const GURL& current = page_->GetLastCommittedURL();
      if (current.SchemeIs("https") && current.host() == "www.xiaohongshu.com" &&
          current.path() == "/login") {
        Fail("XHS_LOGIN_REQUIRED");
        return;
      }
      if (current.SchemeIs("https") && current.host() == "www.xiaohongshu.com" &&
          (current.path() == "/404" || current.path() == "/error")) {
        Fail("XHS_ACCESS_RESTRICTED");
        return;
      }
    }
    if (!SameTarget() || !page_->GetPrimaryMainFrame()->IsRenderFrameLive()) {
      Wait();
      return;
    }
    constexpr char16_t kRead[] = uR"JS(JSON.stringify((() => {
      const visible = e => e.getClientRects().length > 0;
      const videos = [...document.querySelectorAll('video')].filter(visible);
      const title = document.title.trim() ||
        document.querySelector('meta[property="og:title"]')?.content.trim() || '';
      const text = (document.body?.innerText || '').trim();
      const loading = document.readyState === 'loading';
      const workReady = !loading && !!text &&
        !/(?:视频数据加载中|正在加载视频|loading video)/i.test(text);
      const readyVideos = videos.filter(v => v.readyState >= 1 &&
        Number.isFinite(v.duration) && v.duration > 0 && v.videoWidth > 0);
      const direct = new Set();
      // The player may declare preload=none. Its source is usable
      // once the rendered work is present, even before playback starts.
      const candidates = readyVideos.length ? readyVideos :
        videos.length === 1 && workReady ? videos : [];
      for (const v of candidates) {
        const src = v.currentSrc || v.src || v.querySelector('source[src]')?.src;
        if (src?.startsWith('https:') && !v.mediaKeys) direct.add(src);
      }
      if (!direct.size && !videos.some(v => v.mediaKeys)) {
        for (const m of document.querySelectorAll('meta[property="og:video:secure_url"],meta[property="og:video:url"],meta[property="og:video"]')) {
          if (m.content.startsWith('https:')) direct.add(m.content);
        }
      }
      const item = ['detail.tmall.com','item.taobao.com'].includes(location.hostname)
        && location.pathname === '/item.htm';
      const params = new URLSearchParams(location.search);
      const variants = item ? [...document.querySelectorAll('[data-vid]')]
        .filter(e => visible(e) && /^\d{1,32}$/.test(e.dataset.vid)).slice(0,512) : [];
      const ids = predicate => [...new Set(variants.filter(predicate).map(e => e.dataset.vid))];
      const numeric = key => params.getAll(key).length === 1 && /^\d{1,32}$/.test(params.get(key))
        ? params.get(key) : null;
      return {
        ...(item && {itemSelection: {
          itemId: numeric('id'), skuId: numeric('skuId'),
          selectedVids: ids(e => e.getAttribute('aria-checked') === 'true' ||
            e.dataset.selected === 'true' || [...e.classList].some(c => /^(?:is)?selected(?:--|_|$)/i.test(c))),
          disabledVids: ids(e => e.dataset.disabled === 'true' || e.getAttribute('aria-disabled') === 'true')
        }}),
        ready: !loading && !!(title || text),
        workReady,
        title: (title || text.split("\n").find(line => line.length > 20) || "").slice(0, 512),
        text: text.slice(0, 12000),
        players: videos.slice(0, 6).map(v => ({
          duration: Number.isFinite(v.duration) ? v.duration : null,
          ready: v.readyState, loop: v.loop,
          kind: (v.currentSrc || v.src || '').split(':', 1)[0]
        })),
        videos: videos.length,
        protected: videos.some(v => !!v.mediaKeys),
        media: [...direct].slice(0, 2)
      };
    })()))JS";
    const char16_t* script = mode_ == Mode::kTaobaoSearch ? kReadTaobaoSearchPage
                            : mode_ == Mode::kXhsNote ? kReadXhsNotePage : kRead;
    page_->GetPrimaryMainFrame()->ExecuteJavaScriptInIsolatedWorld(
        script,
        base::BindOnce(&PageRead::OnRead, weak_.GetWeakPtr()),
        ISOLATED_WORLD_ID_CHROME_INTERNAL);
  }

  void Wait() {
    poll_.Start(FROM_HERE, base::Milliseconds(400),
                base::BindOnce(&PageRead::Poll, weak_.GetWeakPtr()));
  }

  void PollAlibaba1688() {
    const GURL& current = page_->GetLastCommittedURL();
    if (!current.SchemeIs("https")) {
      Wait();
      return;
    }
    if (current.host() == "login.taobao.com" ||
        current.host() == "passport.1688.com" ||
        current.host() == "login.1688.com") {
      Fail("1688_LOGIN_REQUIRED");
      return;
    }
    if (!SameTarget()) {
      Fail("1688_OFFER_REDIRECTED");
      return;
    }
    if (!page_->GetPrimaryMainFrame()->IsRenderFrameLive() ||
        !alibaba_capture_->Evaluate(base::BindOnce(
            &PageRead::OnAlibaba1688, weak_.GetWeakPtr()))) {
      Wait();
    }
  }

  void OnAlibaba1688(base::DictValue state) {
    if (!Controlled()) {
      Fail("TASK_STATE_CHANGED");
      return;
    }
    if (!SameTarget() || state.empty()) {
      Wait();
      return;
    }
    if (const auto* issue = state.FindString("issue")) {
      Fail(*issue == "restricted" ? "1688_ACCESS_RESTRICTED"
           : *issue == "unavailable" ? "1688_OFFER_UNAVAILABLE"
           : *issue == "mismatch" ? "1688_OFFER_ID_MISMATCH"
           : *issue == "login" ? "1688_LOGIN_REQUIRED"
                               : "1688_OFFER_REDIRECTED");
      return;
    }
    const bool ready = state.contains("description") &&
                       state.FindBool("videoReady").value_or(false);
    state.Remove("videoReady");
    alibaba_state_ = std::move(state);
    if (alibaba_first_ready_.is_null())
      alibaba_first_ready_ = base::TimeTicks::Now();
    if (ready && (alibaba_capture_->certificate_ready() ||
                  (!alibaba_capture_->certificate_pending() &&
                   base::TimeTicks::Now() - alibaba_first_ready_ >=
                       base::Seconds(5)))) {
      FinishAlibaba1688();
      return;
    }
    Wait();
  }

  void FinishAlibaba1688() {
    Finish(base::DictValue()
               .Set("ok", true)
               .Set("itemId", Alibaba1688OfferId(url_))
               .Set("visibleTabsCreated", false)
               .Set("offer", std::move(*alibaba_state_))
               .Set("certificate", alibaba_capture_->TakeCertificate()));
  }

  void OnRead(base::Value result) {
    if (!Controlled()) {
      Fail("TASK_STATE_CHANGED");
      return;
    }
    if (!SameTarget()) {
      Wait();
      return;
    }
    auto parsed = result.is_string() ? base::JSONReader::Read(
        result.GetString(), base::JSON_PARSE_RFC) : std::nullopt;
    if (!parsed || !parsed->is_dict()) {
      Wait();
      return;
    }
    auto& data = parsed->GetDict();
    if (mode_ == Mode::kXhsNote) {
      const auto* state = data.FindString("state");
      if (state && *state == "verification-required") {
        Fail("XHS_VERIFICATION_REQUIRED");
      } else if (state && *state == "login-required") {
        Fail("XHS_LOGIN_REQUIRED");
      } else if (state && *state == "access-restricted") {
        Fail("XHS_ACCESS_RESTRICTED");
      } else if (state && *state == "ready") {
        data.Remove("state");
        data.Set("id", std::string(XhsNoteId(url_)));
        Finish(base::DictValue().Set("ok", true).Set("note", std::move(data)));
      } else {
        Wait();
      }
      return;
    }
    if (IsQianniuRead()) {
      const auto* state = data.FindString("state");
      if (state && *state == "error") {
        const auto* code = data.FindString("code");
        Fail(code ? code->c_str() : "QIANNIU_PAGE_LAYOUT_CHANGED");
        return;
      }
      if (state && *state == "done") {
        data.Remove("state");
        data.Set("ok", true);
        data.Set("visibleTabsCreated", false);
        qianniu_result_ = std::move(data);
        FinishQianniuIfReady();
        return;
      }
      Wait();
      return;
    }
    if (mode_ == Mode::kTaobaoSearch) {
      OnSearchRead(data);
      return;
    }
    if (mode_ == Mode::kRead && !data.FindBool("ready").value_or(false)) {
      Wait();
      return;
    }
    const auto* title = data.FindString("title");
    title_ = title ? *title : "";
    if (mode_ == Mode::kRead) {
      if (MatchesItem(page_->GetLastCommittedURL())) {
        const auto* selection = data.FindDict("itemSelection");
        const auto* selected = selection ? selection->FindList("selectedVids") : nullptr;
        if (!selection ||
            (selection->FindString("skuId") ? *selection->FindString("skuId") : "") !=
                CurrentSku() ||
            ((!selected || selected->empty()) &&
             base::TimeTicks::Now() - started_ < base::Seconds(7))) {
          Wait();
          return;
        }
      }
      data.Remove("media");
      data.Remove("workReady");
      Finish(base::DictValue().Set("ok", true).Set("page", std::move(data)));
      return;
    }
    if (!data.FindBool("workReady").value_or(false)) {
      Wait();
      return;
    }
    if (data.FindBool("protected").value_or(false)) {
      Fail("MEDIA_PROTECTED");
      return;
    }
    const auto* media = data.FindList("media");
    if (!media || media->empty()) {
      Wait();
      return;
    }
    if (media->size() != 1 || !(*media)[0].is_string()) {
      Fail("MEDIA_AMBIGUOUS");
      return;
    }
    const GURL media_url((*media)[0].GetString());
    if (!IsPageReadUrl(media_url)) {
      Fail("MEDIA_URL_NOT_ALLOWED");
      return;
    }
    Download(media_url);
  }

  void FinishQianniuIfReady() {
    if (!qianniu_response_ || qianniu_response_->AddResponses(*qianniu_result_)) {
      Finish(std::move(*qianniu_result_));
      return;
    }
    if (qianniu_response_->oversized()) {
      Fail("QIANNIU_RESPONSE_TOO_LARGE");
      return;
    }
    Wait();
  }

  void OnSearchRead(const base::DictValue& data) {
    if (data.FindBool("verification").value_or(false)) {
      Fail("TAOBAO_VERIFICATION_REQUIRED");
      return;
    }
    if (data.FindBool("accessRestricted").value_or(false)) {
      Fail("TAOBAO_ACCESS_RESTRICTED");
      return;
    }
    search_loading_ = data.FindBool("loading").value_or(true);
    search_card_count_ = data.FindInt("cardCount").value_or(0);
    search_products_.clear();
    std::map<std::string, size_t> positions;
    if (const auto* links = data.FindList("links")) {
      for (const auto& value : *links) {
        const auto* link = value.GetIfDict();
        const auto* href = link ? link->FindString("href") : nullptr;
        if (!href || href->size() > 8192) {
          continue;
        }
        const GURL url(*href);
        const std::string item_id = GetTaobaoSearchLinkProductId(url);
        if (item_id.empty()) {
          continue;
        }
        const bool routing_candidate =
            link->FindBool("routingCandidate").value_or(false);
        const auto match = positions.find(item_id);
        if (match != positions.end()) {
          if (routing_candidate) {
            search_products_[match->second].GetDict().Set("routingCandidate",
                                                         true);
          }
          continue;
        }
        if (search_products_.size() == 100) {
          continue;
        }
        positions.emplace(item_id, search_products_.size());
        const auto* title = link->FindString("title");
        const bool direct = GetTaobaoProductId(url) == item_id;
        search_products_.Append(base::DictValue()
            .Set("itemId", item_id)
            .Set("title", title ? *title : "")
            .Set("url", "https://" +
                            std::string(direct ? url.host() : "item.taobao.com") +
                            "/item.htm?id=" + item_id)
            .Set("routingCandidate", routing_candidate));
      }
    }
    if (!search_loading_ && data.FindBool("empty").value_or(false) &&
        search_products_.empty()) {
      FinishSearch("no-results");
      return;
    }
    if (!search_loading_ && !search_products_.empty()) {
      FinishSearch("results");
      return;
    }
    Wait();
  }

  void FinishSearch(const char* status) {
    Finish(base::DictValue().Set("ok", true).Set(
        "search", base::DictValue()
                      .Set("status", status)
                      .Set("routingCardCount", search_card_count_)
                      .Set("products", std::move(search_products_))));
  }

  void Download(const GURL& url) {
    auto* frame = page_->GetPrimaryMainFrame();
    frame->CreateNetworkServiceDefaultFactory(factory_.BindNewPipeAndPassReceiver());
    auto resource = std::make_unique<network::ResourceRequest>();
    resource->url = url;
    resource->request_initiator = frame->GetLastCommittedOrigin();
    resource->site_for_cookies = net::SiteForCookies::FromUrl(url_);
    resource->referrer = url_.DeprecatedGetOriginAsURL();
    resource->mode = network::mojom::RequestMode::kNoCors;
    resource->destination = network::mojom::RequestDestination::kVideo;
    resource->credentials_mode = network::mojom::CredentialsMode::kInclude;
    resource->redirect_mode = network::mojom::RedirectMode::kError;
    constexpr auto annotation = net::DefineNetworkTrafficAnnotation(
        "ecom_page_media_download", R"(
        semantics {
          sender: "Ecom CLI"
          description: "Saves media found in the selected container's page."
          trigger: "User requests a page media download."
          data: "Media URL and applicable container cookies."
          destination: WEBSITE
        }
        policy {
          cookies_allowed: YES
          cookies_store: "The selected browser container"
          setting: "Only used for explicit CLI requests."
          policy_exception_justification: "User-directed local download."
        })");
    loader_ = network::SimpleURLLoader::Create(std::move(resource), annotation);
    loader_->SetTimeoutDuration(base::Seconds(60));
    weak_.InvalidateWeakPtrs();
    reader_.reset();
    timer_.Stop();
    loader_->DownloadToTempFile(factory_.get(),
        base::BindOnce(&PageRead::Downloaded, weak_.GetWeakPtr()),
        128 * 1024 * 1024);
  }

  void Downloaded(base::FilePath path) {
    const auto* info = loader_->ResponseInfo();
    const auto size = loader_->GetContentSize();
    if (path.empty() || loader_->NetError() != net::OK || !info ||
        !info->headers || info->headers->response_code() != 200 ||
        !(info->mime_type.starts_with("video/") ||
          info->mime_type == "application/octet-stream") || size <= 0) {
      if (!path.empty())
        base::ThreadPool::PostTask(FROM_HERE, {base::MayBlock()},
                                   base::GetDeleteFileCallback(path));
      Fail("MEDIA_DOWNLOAD_FAILED");
      return;
    }
    Finish(base::DictValue()
               .Set("ok", true)
               .Set("title", title_)
               .Set("artifact", path.AsUTF8Unsafe())
               .Set("mimeType", info->mime_type)
               .Set("bytes", static_cast<double>(size)));
  }

  void TimedOut() {
    if (!Controlled()) {
      Fail("TASK_STATE_CHANGED");
      return;
    }
    if (mode_ == Mode::kAlibaba1688Offer) {
      if (SameTarget() && alibaba_state_)
        FinishAlibaba1688();
      else
        Fail("1688_OFFER_STATE_UNAVAILABLE");
      return;
    }
    if (mode_ == Mode::kXhsNote) {
      Fail(SameTarget() ? "XHS_NOTE_NOT_READY" : "XHS_NOTE_TARGET_UNAVAILABLE");
      return;
    }
    if (IsQianniuRead()) {
      Fail(qianniu_result_ ? "QIANNIU_RAW_RESPONSE_UNAVAILABLE"
                           : "QIANNIU_LIST_UNAVAILABLE");
      return;
    }
    if (mode_ == Mode::kTaobaoSearch) {
      FinishSearch(!SameTarget() ? "target-unavailable"
                                 : search_loading_ ? "loading-timeout"
                                                   : "results-unrecognized");
      return;
    }
    Fail(!SameTarget() ? "PAGE_TARGET_UNAVAILABLE"
                       : mode_ == Mode::kDownload ? "MEDIA_NOT_FOUND"
                                                  : "PAGE_NOT_READY");
  }

  void Fail(const char* code) {
    Finish(base::DictValue().Set("ok", false).Set(
        "error", base::DictValue().Set("code", code).Set("executed", !!page_)));
  }

  void Finish(base::DictValue result) {
    timer_.Stop();
    poll_.Stop();
    qianniu_response_.reset();
    alibaba_capture_.reset();
    if (page_) {
      const bool success = result.FindBool("ok").value_or(false);
      const auto* error = result.FindStringByDottedPath("error.code");
      const std::string code = error ? *error : "";
      const char* state = success ? "completed" : ManagedReadFailureState(code);
      std::string outcome(state);
      if (!success)
        outcome += "|" + code;
      auto* owned = ManagedReadPage(profile_, task_id_, container_, InitialUrl(), false, outcome);
      if (!owned && success) {
        result = base::DictValue().Set("ok", false).Set("error",
            base::DictValue().Set("code", "TASK_STATE_CHANGED").Set("executed", true));
      }
      result.Set("taskState", owned ? state : "inspect");
    }
    result.Set("taskId", task_id_);
    result.Set("containerId", container_);
    result.Set("closeRequested", false);
    std::move(reply_).Run(std::move(result));
  }

  const std::string container_;
  const GURL url_;
  const Mode mode_;
  const std::string settings_;
  Reply reply_;
  std::string title_;
  bool search_loading_ = true;
  int search_card_count_ = 0;
  base::ListValue search_products_;
  base::TimeTicks started_;
  base::WeakPtr<content::WebContents> page_;
  raw_ptr<Profile> profile_ = nullptr;
  const std::string task_id_ = base::Uuid::GenerateRandomV4().AsLowercaseString();
  std::unique_ptr<NativeRead> reader_;
  GURL initial_url_;
  GURL search_url_;
  bool landing_ = false;
  int missing_batches_ = 0;
  std::unique_ptr<QianniuProductsResponse> qianniu_response_;
  std::unique_ptr<Alibaba1688OfferCapture> alibaba_capture_;
  std::optional<base::DictValue> alibaba_state_;
  base::TimeTicks alibaba_first_ready_;
  std::optional<base::DictValue> qianniu_result_;
  base::OneShotTimer timer_;
  base::OneShotTimer poll_;
  mojo::Remote<network::mojom::URLLoaderFactory> factory_;
  std::unique_ptr<network::SimpleURLLoader> loader_;
  base::WeakPtrFactory<PageRead> weak_{this};
};
inline PageRead::PageRead(std::string container, GURL url, Mode mode,
           Reply reply, std::string settings)
      : container_(std::move(container)),
        url_(std::move(url)),
        mode_(mode),
        settings_(std::move(settings)),
        reply_(std::move(reply)) {
  if (mode_ == Mode::kItemMedia && !settings_.empty())
    search_url_ = TaobaoSearchPageUrl(settings_);
}

inline PageRead::~PageRead() = default;

}  // namespace ecom

#endif  // BRAVE_BROWSER_ECOM_PAGE_READ_H_
