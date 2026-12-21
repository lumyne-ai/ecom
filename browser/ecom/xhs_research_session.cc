// Copyright 2026 The Ecom Authors. All rights reserved.
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. https://mozilla.org/MPL/2.0/
#include "brave/browser/ecom/xhs_research_session.h"

#include "brave/browser/ecom/native_read.h"
#include "brave/browser/ecom/shop_container_service.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include <memory>
#include <optional>
#include <string>
#include <utility>

#include "base/functional/callback.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "base/values.h"
#include "brave/browser/ecom/xhs_note_page.h"
#include "brave/components/containers/content/browser/storage_partition_utils.h"
#include "chrome/browser/profiles/profile.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/site_instance.h"
#include "content/public/browser/web_contents.h"
#include "net/base/url_util.h"
#include "ui/gfx/geometry/rect.h"
#include "url/gurl.h"

namespace ecom {
namespace {

// Agent tasks own the reader across handoffs. Legacy sessions own a private page.
class XhsResearchSessionImpl final : public XhsResearchSession {
 public:
  XhsResearchSessionImpl(std::string container, GURL url, std::string keyword,
                         std::string card_id, bool resume_card)
      : container_(std::move(container)), url_(std::move(url)),
        keyword_(std::move(keyword)), card_id_(std::move(card_id)),
        note_id_(card_id_.empty() ? std::string(XhsNoteId(url_)) : card_id_),
        resume_card_(resume_card) {}
  ~XhsResearchSessionImpl() override { Close(); }

  bool Start(Profile* profile, std::string task_id, bool create) override {
    if (!task_id.empty()) {
      profile_ = profile;
      task_id_ = std::move(task_id);
      if (!XhsTaskReader(profile_, task_id_, container_, url_, create, "loading",
                         card_id_, resume_card_, &previous_card_))
        return false;
      RefreshExpiry();
      return true;
    }
    auto partition = content::StoragePartitionConfig::Create(
        profile, containers::kContainersStoragePartitionDomain, container_, false);
    content::WebContents::CreateParams params(
        profile, content::SiteInstance::CreateForFixedStoragePartition(profile, url_, partition));
    params.initially_hidden = true;
    page_ = content::WebContents::Create(params);
    if (containers::GetContainerIdForWebContents(page_.get()) != container_) return false;
    page_->Resize(gfx::Rect(1200, 900));
    // The page has no tab-strip entry or window. A visible lifecycle lets
    // site IntersectionObservers run for scrolling and comment pagination.
    page_->WasShown();
    page_->SetAudioMuted(true);
    reader_ = std::make_unique<NativeRead>(page_.get());
    page_->GetController().LoadURLWithParams(content::NavigationController::LoadURLParams(url_));
    RefreshExpiry();
    return true;
  }

  void Close() {
    weak_.InvalidateWeakPtrs();
    profile_ = nullptr;
    reader_.reset();
    page_.reset();
    if (pending_) std::move(pending_).Run(Error("XHS_RESEARCH_CLOSED"));
  }

  bool active() const override { return profile_ || (page_ && reader_); }
  const std::string& container() const override { return container_; }

  void Step(std::string_view action, const std::string& argument, Reply reply) override {
    if (!active()) { std::move(reply).Run(Error("XHS_RESEARCH_CLOSED")); return; }
    if (pending_) { std::move(reply).Run(Error("BUSY")); return; }
    if ((action.starts_with("card-") && (card_id_.empty() || resume_card_ ||
        card_clicked_ || (action == "card-prepare" && card_prepared_))) ||
        ((keyword_.empty() || !card_id_.empty()) && action.starts_with("search-")) ||
        (note_id_.empty() && action.starts_with("note-"))) {
      std::move(reply).Run(Error("INVALID_ARGUMENT"));
      return;
    }
    if (action == "card-prepare") card_prepared_ = true;
    if (action == "card-open") card_clicked_ = true;
    constexpr std::string_view kScript = R"JS((({action,argument,keyword,id,previous}) => {
      const visible = e => e && e.getClientRects().length && getComputedStyle(e).visibility === 'visible' && getComputedStyle(e).opacity !== '0';
      const bodyText = document.body?.innerText.slice(0,500) || '';
      const warning = document.title + '\n' + bodyText;
      if (/^https:\/\/(?:passport|login)\.xiaohongshu\.com$/.test(location.origin)) return {state:'login-required'};
      if (/请求过于频繁|访问过于频繁|操作频繁|稍后再试.*频繁|Too Many Requests/i.test(warning)) return {state:'rate-limited'};
      if (/安全限制|访问受限|禁止访问|暂时无法访问/.test(warning)) return {state:'access-restricted'};
      if (/安全验证|请完成验证|滑动验证/.test(warning)) return {state:'verification-required'};
      if (location.origin !== 'https://www.xiaohongshu.com') return {state:'waiting'};
      if ([...document.querySelectorAll('iframe[src*=captcha],[class*=captcha]')].some(visible) ||
          /安全验证|请完成验证|滑动验证/.test(bodyText)) return {state:'verification-required'};
      if (/^\/login(?:\/|$)/.test(location.pathname) ||
          [...document.querySelectorAll('.login-container,.login-modal')].some(visible)) return {state:'login-required'};
      if (action === 'auth') {
        const profile = [...document.querySelectorAll('a[href^="/user/profile/"]')].some(e =>
          visible(e) && /^(我|我的)$/.test(e.innerText.trim()) && e.closest('nav,aside,header,[class*=side-bar],[class*=sidebar]'));
        const login = [...document.querySelectorAll('button,a,[role=button]')].some(e => visible(e) &&
          /^(登录|立即登录|登录小红书)$/.test(e.innerText.trim()) && e.closest('nav,aside,header,[class*=side-bar],[class*=sidebar]'));
        return {state:profile && !login ? 'logged-in' : login && !profile ? 'login-required' : 'waiting'};
      }
      if (action === 'location') {
        return navigator.permissions.query({name:'geolocation'})
          .then(result => ({state:'location-' + result.state}), () => ({state:'location-unknown'}));
      }
      if (/访问受限|请求过于频繁|笔记不存在|该笔记已删除/.test(bodyText) &&
          (location.pathname === '/404' || document.querySelector('.error-page,.error-wrapper'))) return {state:'access-restricted'};
      if (keyword) {
        const atSearch = location.pathname === '/search_result' &&
          new URLSearchParams(location.search).get('keyword') === keyword;
        const current = /^\/(?:explore|search_result|discovery\/item)\/([a-f0-9]{24})$/.exec(location.pathname)?.[1];
        if (action === 'card-prepare' || action === 'card-open') {
          if (current === id) return {state:'already-open'};
          if (action === 'card-prepare' && previous && current === previous) {
            const close = document.querySelector('.note-detail-mask .close-circle, .note-detail-mask .close, .close-circle');
            if (!visible(close)) return {state:'card-unavailable'};
            close.click();
            return {state:'returning'};
          }
          if (!atSearch) return {state:'search-changed'};
          if (action === 'card-prepare') return {state:'card-ready'};
          const covers = [...document.querySelectorAll('section.note-item a.cover[href]')].filter(a => {
            const u = new URL(a.href, location.href);
            return u.origin === location.origin && !u.username && !u.password &&
              ['/explore/','/search_result/','/discovery/item/'].some(p => u.pathname === p + id) && visible(a);
          });
          if (covers.length !== 1) return {state:'card-unavailable'};
          const cover = covers[0];
          cover.scrollIntoView({block:'center',behavior:'instant'});
          const r = cover.getBoundingClientRect();
          if (!cover.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)))
            return {state:'card-unavailable'};
          cover.click();
          return {state:'advanced'};
        }
        if (id && action === 'poll' && atSearch &&
            !visible(document.querySelector('.note-detail-mask'))) return {state:'card-ready'};
        if (!id && !atSearch) return {state:'waiting'};
        if (id && current && current !== id && current !== previous) return {state:'search-changed'};
      }
      if (id && !new RegExp('^/(explore|discovery/item|search_result)/'+id+'$').test(location.pathname)) return {state:'waiting'};
      if (action === 'search-next') {
        const cards = document.querySelectorAll('section.note-item');
        const last = cards[cards.length - 1];
        last?.scrollIntoView({block:'end',behavior:'instant'});
        for (let parent = last?.parentElement; parent; parent = parent.parentElement) {
          if (parent.scrollHeight > parent.clientHeight && /auto|scroll/.test(getComputedStyle(parent).overflowY)) {
            parent.scrollTop = parent.scrollHeight;
          }
        }
        window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'});
        last?.dispatchEvent(new WheelEvent('wheel',{deltaY:900,bubbles:true}));
        return {state:cards.length ? 'advanced' : 'waiting'};
      }
      if (action === 'search-filter') {
        const [group,label] = argument.split('|');
        const control = document.querySelector('.search-layout__top .filter');
        if (!visible(control)) return {state:'waiting'};
        control.dispatchEvent(new MouseEvent('mouseenter'));
        control.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));
        const panel = [...document.querySelectorAll('.filter-panel .filters')].find(e => e.firstElementChild?.textContent.trim() === group);
        const option = [...(panel?.querySelectorAll('.tags:not([aria-hidden="true"])') || [])].find(e => visible(e) && e.textContent.trim() === label);
        if (!option) {
          const r = control.getBoundingClientRect();
          return {state:'hover',x:r.x + r.width/2,y:r.y + r.height/2};
        }
        option.click();
        return {state:'advanced'};
      }
      if (action === 'note-next') {
        const scroller = document.querySelector('.note-scroller');
        if (!scroller) return {state:'waiting'};
        scroller.scrollTop = scroller.scrollHeight;
        return {state:'advanced'};
      }
      if (action === 'note-reply') {
        const button = document.getElementById('comment-' + argument)?.closest('.parent-comment')?.querySelector('.show-more');
        if (!visible(button)) return {state:'waiting'};
        button.scrollIntoView({block:'center'});
        button.click();
        return {state:'advanced'};
      }
      if (action === 'note-data') {
        const ref = window.__INITIAL_STATE__?.note?.noteDetailMap;
        const item = (ref?.__v_isRef ? ref.value ?? ref._value : ref)?.[id]?.note;
        return item?.noteId === id ? {state:'ready',note:item} : {state:'waiting'};
      }
      return {state:'ready'};
    }))JS";
    auto input = base::WriteJson(base::DictValue().Set("action", action)
        .Set("argument", argument).Set("keyword", keyword_).Set("id", note_id_)
        .Set("previous", previous_card_));
    if (!input) { std::move(reply).Run(Error("INVALID_ARGUMENT")); return; }
    auto* reader = profile_ ? XhsTaskReader(profile_, task_id_, container_, url_, false, action, card_id_)
                            : reader_.get();
    if (!reader) {
      std::move(reply).Run(Error("TASK_STATE_CHANGED"));
      return;
    }
    pending_ = std::move(reply);
    RefreshExpiry();
    reader->Read(std::string(kScript) + "(" + *input + ")",
                  base::BindOnce(&XhsResearchSessionImpl::OnRead, weak_.GetWeakPtr()));
  }

 private:
  static constexpr int kMaxBody = 384 * 1024;

  struct Request {
    GURL url;
    base::DictValue query;
    int status = 0;
  };

  static base::DictValue Error(std::string_view code) {
    return base::DictValue().Set("ok",false).Set("error",base::DictValue().Set("code",code));
  }

  void RefreshExpiry() {
    expiry_.Start(FROM_HERE, base::Seconds(60), this, &XhsResearchSessionImpl::Close);
  }

  std::optional<Request> Describe(const base::DictValue& event) const {
    const auto* address = event.FindString("url");
    const auto* method = event.FindString("method");
    if (!address || !method) return std::nullopt;
    GURL url(*address);
    if (!url.SchemeIs("https") || url.has_port() || url.has_username() || url.has_password() ||
        (url.host() != "edith.xiaohongshu.com" && url.host() != "so.xiaohongshu.com")) return std::nullopt;
    if (!keyword_.empty() && *method == "POST" &&
        (url.path() == "/api/sns/web/v2/search/notes" || url.path() == "/api/sns/web/v1/search/notes")) {
      const auto* body = event.FindString("postData");
      auto input = body && body->size() <= 8192 ? base::JSONReader::ReadDict(*body, base::JSON_PARSE_RFC) : std::nullopt;
      if (!input || !input->FindString("keyword") || *input->FindString("keyword") != keyword_ || !input->FindInt("page")) return std::nullopt;
      auto query = base::DictValue().Set("kind", "search").Set("page", *input->FindInt("page"))
          .Set("pageSize", input->FindInt("page_size").value_or(0));
      if (auto* filters = input->FindList("filters")) query.Set("filters",std::move(*filters));
      return Request{url,std::move(query)};
    }
    const bool top = url.path() == "/api/sns/web/v2/comment/page";
    if (note_id_.empty() || *method != "GET" || (!top && url.path() != "/api/sns/web/v2/comment/sub/page")) return std::nullopt;
    std::string id,cursor,root;
    if (!net::GetValueForKeyInQuery(url,"note_id",&id) || id != note_id_) return std::nullopt;
    net::GetValueForKeyInQuery(url,"cursor",&cursor);
    net::GetValueForKeyInQuery(url,"root_comment_id",&root);
    return Request{url,base::DictValue().Set("kind",top ? "top" : "sub")
        .Set("noteId", id).Set("cursor",cursor).Set("rootCommentId",root)};
  }

  void Record(Request request, const base::DictValue& reply) {
    if (events_.size() >= 8) { overflow_ = true; return; }
    const auto* body = reply.FindString("body");
    auto data = body && body->size() <= kMaxBody ? base::JSONReader::ReadDict(*body,base::JSON_PARSE_RFC) : std::nullopt;
    if (body && body->size() > kMaxBody) { overflow_ = true; return; }
    request.query.Set("httpStatus",request.status);
    if (data) request.query.Set("response", std::move(*data));
    events_.Append(std::move(request.query));
  }

  void OnRead(base::Value result) {
    if (profile_ && !XhsTaskReader(profile_, task_id_, container_, url_, false, "reading", card_id_)) {
      std::move(pending_).Run(Error("TASK_STATE_CHANGED"));
      return;
    }
    auto* dict = result.GetIfDict();
    if (dict) {
      overflow_ = dict->FindBoolByDottedPath("batch.overflow").value_or(false);
      if (const auto* events = dict->FindListByDottedPath("batch.events")) {
        for (const auto& entry : *events) {
          if (!entry.is_dict())
            continue;
          auto request = Describe(entry.GetDict());
          if (request) {
            request->status = entry.GetDict().FindInt("status").value_or(0);
            Record(std::move(*request), entry.GetDict());
          }
        }
      }
    }
    if (overflow_) {
      std::move(pending_).Run(Error("XHS_RESPONSE_TOO_LARGE"));
      return;
    }
    auto* value = dict ? dict->FindDict("value") : nullptr;
    auto response = value ? std::move(*value) : base::DictValue().Set("state","waiting");
    response.Set("ok",true);
    response.Set("containerId",container_);
    response.Set("events",std::exchange(events_,base::ListValue()));
    std::move(pending_).Run(std::move(response));
  }

  raw_ptr<Profile> profile_ = nullptr;
  std::string task_id_;
  const std::string container_;
  const GURL url_;
  const std::string keyword_;
  const std::string card_id_;
  const std::string note_id_;
  const bool resume_card_;
  std::string previous_card_;
  bool card_clicked_ = false;
  bool card_prepared_ = false;
  std::unique_ptr<content::WebContents> page_;
  std::unique_ptr<NativeRead> reader_;
  base::ListValue events_;
  base::OneShotTimer expiry_;
  Reply pending_;
  bool overflow_ = false;
  base::WeakPtrFactory<XhsResearchSessionImpl> weak_{this};
};

}  // namespace

XhsResearchSession::~XhsResearchSession() = default;

std::unique_ptr<XhsResearchSession> CreateXhsResearchSession(
    std::string container, GURL url, std::string keyword,
    std::string card_id, bool resume_card) {
  return std::make_unique<XhsResearchSessionImpl>(std::move(container),
      std::move(url), std::move(keyword), std::move(card_id), resume_card);
}

}  // namespace ecom
