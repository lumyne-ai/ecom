#include "brave/browser/ecom/shop_container_service.h"
#include "brave/browser/ecom/native_read.h"
#include "brave/browser/ecom/url_routing.h"
#include "brave/browser/ecom/memory_restore.h"

#include <algorithm>
#include <array>
#include <cstdint>
#include <deque>
#include <functional>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "base/base64.h"
#include "base/command_line.h"
#include "base/feature_list.h"
#include "base/functional/bind.h"
#include "base/functional/function_ref.h"
#include "base/hash/hash.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/scoped_multi_source_observation.h"
#include "base/scoped_observation.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/stringprintf.h"
#include "base/strings/utf_string_conversions.h"
#include "base/logging.h"
#include "base/supports_user_data.h"
#include "base/task/bind_post_task.h"
#include "base/task/sequenced_task_runner.h"
#include "base/task/thread_pool.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "base/uuid.h"
#include "base/values.h"
#include "brave/browser/ecom/business_read_service.h"
#include "brave/browser/ecom/container_password_store.h"
#include "brave/browser/ecom/memory_actions.h"
#include "brave/browser/ecom/shop_identity_parser.h"
#include "brave/browser/ecom/shop_check_schedule.h"
#include "brave/browser/ecom/shop_manager_ui.h"
#include "brave/browser/ecom/shop_task_script.h"
#include "brave/browser/ecom/taobao_task_page.h"
#include "brave/components/containers/content/browser/storage_partition_utils.h"
#include "brave/components/containers/core/browser/containers_settings_handler.h"
#include "brave/components/containers/core/browser/pref_names.h"
#include "brave/components/containers/core/browser/prefs.h"
#include "brave/components/containers/core/common/features.h"
#include "brave/components/containers/core/mojom/containers.mojom.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/profiles/profile_observer.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface_iterator.h"
#include "chrome/browser/ui/browser_window/public/create_browser_window.h"
#include "chrome/browser/ui/navigator/browser_navigator.h"
#include "chrome/browser/ui/navigator/browser_navigator_params.h"
#include "chrome/browser/ui/tabs/tab_enums.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/common/chrome_isolated_world_ids.h"
#include "ui/views/controls/webview/webview.h"
#include "ui/views/view_tracker.h"
#include "components/download/public/common/download_interrupt_reasons.h"
#include "components/download/public/common/download_item.h"
#include "components/embedder_support/user_agent_utils.h"
#include "components/javascript_dialogs/tab_modal_dialog_manager.h"
#include "components/os_crypt/async/browser/os_crypt_async.h"
#include "components/os_crypt/async/common/encryptor.h"
#include "components/password_manager/core/browser/password_form_digest.h"
#include "components/password_manager/core/browser/password_store/password_store_consumer.h"
#include "components/password_manager/core/browser/password_store/password_store_interface.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "components/tabs/public/tab_interface.h"
#include "components/viz/common/frame_sinks/copy_output_result.h"
#include "content/public/browser/devtools_agent_host.h"
#include "content/public/browser/download_item_utils.h"
#include "content/public/browser/download_manager.h"
#include "content/public/browser/javascript_dialog_manager.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/navigation_handle_user_data.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/render_widget_host.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/browser/security_principal.h"
#include "content/public/browser/site_instance.h"
#include "content/public/browser/storage_partition.h"
#include "content/public/browser/storage_partition_config.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "content/public/browser/web_ui.h"
#include "content/public/browser/web_ui_message_handler.h"
#include "content/public/browser/weak_document_ptr.h"
#include "content/public/common/referrer.h"
#include "net/base/isolation_info.h"
#include "net/base/load_flags.h"
#include "net/base/net_errors.h"
#include "net/base/url_util.h"
#include "net/cookies/canonical_cookie.h"
#include "net/cookies/cookie_access_result.h"
#include "net/cookies/cookie_options.h"
#include "net/cookies/cookie_partition_key_collection.h"
#include "net/cookies/site_for_cookies.h"
#include "net/http/http_response_headers.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "net/url_request/redirect_info.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/shared_url_loader_factory.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "services/network/public/mojom/cookie_manager.mojom.h"
#include "services/network/public/mojom/fetch_api.mojom.h"
#include "services/network/public/mojom/url_response_head.mojom.h"
#include "services/network/public/mojom/web_sandbox_flags.mojom.h"
#include "third_party/re2/src/re2/re2.h"
#include "third_party/boringssl/src/include/openssl/md5.h"
#include "third_party/blink/public/common/input/web_mouse_event.h"
#include "ui/accessibility/ax_mode.h"
#include "ui/accessibility/ax_node.h"
#include "ui/accessibility/ax_tree.h"
#include "ui/accessibility/ax_tree_update.h"
#include "brave/browser/ecom/input_yield.h"
#include "ui/base/base_window.h"
#include "ui/events/event.h"
#include "ui/events/event_observer.h"
#include "ui/views/event_monitor.h"
#include "ui/base/page_transition_types.h"
#include "third_party/skia/include/core/SkBitmap.h"
#include "ui/base/webui/web_ui_util.h"
#include "ui/gfx/geometry/size.h"
#include "ui/base/window_open_disposition.h"
#include "url/gurl.h"
#include "url/origin.h"

namespace ecom {
namespace {
using Reply = base::OnceCallback<void(std::string)>;
using TaskReply = base::OnceCallback<void(base::DictValue)>;
constexpr char kServiceKey[] = "ecom.shop.service";
constexpr size_t kTaskHistoryLimit = 32;
constexpr size_t kTaskTabLimit = 8;
constexpr size_t kTaskDownloadLimit = 32;
constexpr size_t kTaskFrameListLimit = 100;
constexpr auto kTaskDialogTimeout = base::Minutes(2);
constexpr char kHome[] = "https://sycm.taobao.com/portal/home.htm";
constexpr char kPinduoduoMerchantOrigin[] = "https://mms.pinduoduo.com/";
constexpr char kPinduoduoLoginUrl[] = "https://mms.pinduoduo.com/login/";
constexpr char kPinduoduoAccountLoginUrl[] =
    "https://mms.pinduoduo.com/login/?tab=1";
constexpr char kPinduoduoLoginApi[] =
    "https://mms.pinduoduo.com/janus/api/checkLogin";
constexpr char kXiaohongshuMerchantOrigin[] = "https://ark.xiaohongshu.com/";
constexpr char kXiaohongshuFrontOrigin[] = "https://www.xiaohongshu.com/";
constexpr char kXiaohongshuMerchantLoginApi[] =
    "https://ark.xiaohongshu.com/api/edith/seller/info/v2";
constexpr char kAlibaba1688Storefront[] = "https://www.1688.com/";
constexpr char kAlibaba1688Login[] = "https://login.1688.com/member/signin.htm";
constexpr char kAlibaba1688AccountApi[] =
    "https://gobuy.1688.com/pc/base/account?callback=ecomLoginCheck";
enum class AccountLoginPlatform { kPinduoduo, kXiaohongshu, kAlibaba1688 };
constexpr char kXiaohongshuFrontSource[] = "xiaohongshu-front-page";
constexpr char kXiaohongshuPageRequired[] = "XHS_FRONT_PAGE_REQUIRED";
constexpr char16_t kDouyinFrontLoginScript[] = uR"JS((() => {
  if (location.origin !== 'https://www.douyin.com') return 'unknown';
  const header = document.querySelector('#douyin-header');
  if (!header) return 'unknown';
  const visible = e => e.getClientRects().length > 0 &&
      e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0 &&
      getComputedStyle(e).visibility === 'visible';
  if ([...document.querySelectorAll('iframe[src*=captcha], [role="dialog"]')]
        .some(e => visible(e) && (e.matches('iframe') ||
            /安全验证|请完成验证|滑动验证/.test(e.innerText)))) return 'unknown';
  const login = [...header.querySelectorAll('button, [role="button"]')]
      .some(e => visible(e) && /^(登录|立即登录)$/.test(e.innerText.trim()));
  const profile = [...header.querySelectorAll('a')]
      .some(a => a.origin === location.origin && a.pathname === '/user/self' &&
          visible(a) && [...a.querySelectorAll('[data-e2e="live-avatar"] img')]
              .some(visible));
  if (login && profile) return 'unknown';
  if (login) return 'signed-out';
  return profile ? 'authenticated' : 'unknown';
})())JS";
constexpr char16_t kXiaohongshuFrontLoginScript[] = uR"JS((() => {
  if (location.origin !== 'https://www.xiaohongshu.com') return 'unknown';
  const visible = e => e.getClientRects().length > 0 &&
      getComputedStyle(e).visibility === 'visible';
  if ([...document.querySelectorAll('iframe[src*=captcha], [role="dialog"]')]
        .some(e => visible(e) &&
            (e.matches('iframe') || /安全验证|请完成验证|滑动验证/.test(e.innerText)))) {
    return 'unknown';
  }
  const login = [...document.querySelectorAll('button, a, [role="button"]')]
    .some(e => visible(e) && /^(登录|立即登录|登录小红书)$/.test(e.innerText?.trim())
        && e.closest('nav, aside, header, [role="dialog"], [class*="login"], [class*="side-bar"]'));
  const profile = [...document.querySelectorAll('a[href^="/user/profile/"]')]
    .some(e => visible(e) && /^(我|我的)$/.test(e.innerText?.trim())
        && e.closest('nav, aside, header, [class*="side-bar"], [class*="sidebar"]'));
  if (login && profile) return 'unknown';
  if (login || /^\/login(?:\/|$)/.test(location.pathname)) return 'signed-out';
  return profile ? 'authenticated' : 'unknown';
})())JS";
struct FrontLoginCheck {
  const char* origin;
  const char* service;
  const char* source;
  const char* page_required;
  const char16_t* script;
};
constexpr FrontLoginCheck kXiaohongshuFrontCheck{
    kXiaohongshuFrontOrigin, "xiaohongshu", kXiaohongshuFrontSource,
    kXiaohongshuPageRequired, kXiaohongshuFrontLoginScript};
constexpr FrontLoginCheck kDouyinFrontCheck{
    "https://www.douyin.com/", "douyin", "douyin-front-page",
    "DOUYIN_FRONT_PAGE_REQUIRED", kDouyinFrontLoginScript};
constexpr char kBuyerApi[] =
    "https://h5api.m.taobao.com/h5/mtop.user.getusersimple/1.0/";
base::DictValue Error(std::string code) {
  return base::DictValue()
      .Set("ok", false)
      .Set("schemaVersion", 1)
      .Set("error", base::DictValue().Set("code", code));
}
base::DictValue TaskError(std::string code, bool action_may_have_run = false) {
  auto error = base::DictValue().Set("code", std::move(code));
  if (action_may_have_run) {
    error.Set("executed", "unknown");
  } else {
    error.Set("executed", false);
  }
  return base::DictValue().Set("ok", false).Set("error", std::move(error));
}
void Send(Reply callback, base::DictValue value) {
  value.Set("schemaVersion", 1);
  std::move(callback).Run(base::WriteJson(value).value_or("{}"));
}
std::string Field(const base::DictValue& value, const char* key) {
  const auto* text = value.FindString(key);
  return text ? *text : std::string();
}

struct PlatformDefinition {
  const char* id;
  const char* name;
  const char* entry;
};
constexpr char kDouyinLoginUrl[] =
    "https://fxg.jinritemai.com/login/common?channel=zhaoshang";
constexpr char kWangdiantongLoginUrl[] = "https://login.huice.com/";
constexpr char kWangdiantongPlatform[] = "wangdiantong";
constexpr char16_t kSelectDouyinEmailLogin[] = uR"JS((() => {
  const onLoginPage = () => location.origin === 'https://fxg.jinritemai.com' &&
      location.pathname === '/login/common';
  if (!onLoginPage()) return;

  const listeners = new AbortController();
  const observer = new MutationObserver(selectEmail);
  const timeout = setTimeout(stop, 10000);

  function stop() {
    clearTimeout(timeout);
    observer.disconnect();
    listeners.abort();
  }

  function selectEmail() {
    if (!onLoginPage()) {
      stop();
      return;
    }
    const email = document.querySelector('.account-center-switch-button.email');
    if (!email || email.textContent.trim() !== '邮箱登录' ||
        !email.getClientRects().length) return;
    const alreadySelected = email.querySelector('.bar.active');
    const phoneSelected = email.parentElement?.querySelector(
        '.account-center-switch-button.mobile .bar.active');
    if (alreadySelected || phoneSelected) {
      stop();
      if (!alreadySelected) email.click();
    }
  }

  const options = {capture: true, signal: listeners.signal};
  const onUserInput = event => {
    if (event.isTrusted) stop();
  };
  window.addEventListener('pagehide', stop, options);
  document.addEventListener('pointerdown', onUserInput, options);
  document.addEventListener('keydown', onUserInput, options);
  observer.observe(document, {
    childList: true, subtree: true, attributes: true,
    attributeFilter: ['class', 'style', 'hidden'],
  });
  selectEmail();
})())JS";

constexpr char16_t kFillWangdiantongCredentials[] = uR"JS((credentials => {
  const events = new AbortController();
  const deadline = performance.now() + 10000;
  let filled, agreed = false;
  function stop() {
    clearInterval(timer);
    events.abort();
  }
  const visible = el => el?.getClientRects().length &&
      getComputedStyle(el).visibility === 'visible';
  function one(root, selector) {
    const matches = [...root.querySelectorAll(selector)].filter(visible);
    return matches.length === 1 ? matches[0] : null;
  }
  function step() {
    if (performance.now() > deadline ||
        !['https://login.huice.com/', 'https://login.huice.com/#/'].includes(location.href) ||
        (credentials.submit && document.hidden)) return stop();
    const seller = one(document, 'input[name="merchantId"][type="text"]');
    const form = seller?.closest('.form-container');
    if (!form) return;
    const fields = [
      [seller, credentials.sellerAccount],
      [one(form, 'input[type="text"][placeholder="账号名/手机号"]'), credentials.username],
      [one(form, 'input[type="password"][name="password"]'), credentials.password],
    ];
    if (fields.some(([field]) => !field || field.disabled || field.readOnly)) return;
    if (fields.some(([field, value]) => field.value && field.value !== value)) return stop();
    if (!filled) {
      filled = fields.map(([field]) => field);
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      for (const [field, value] of fields) {
        if (!field.value) {
          setValue.call(field, value);
          field.dispatchEvent(new Event('input', {bubbles: true}));
        }
      }
      if (!credentials.submit) stop();
      return;
    }
    if (fields.some(([field, value], i) => field !== filled[i] || field.value !== value))
      return stop();
    if ([...document.querySelectorAll(
        '[role=dialog],.el-message-box,.el-overlay,.el-form-item__error,' +
        'input[autocomplete=one-time-code],input[name*=captcha i],iframe[src*=captcha i]'
    )].some(visible) || /安全验证|滑块|请输入验证码|请完成验证/.test(document.body.innerText))
      return stop();
    const box = one(form, '.agree-cont input[type=checkbox]');
    const button = one(form, 'button.login-submit-account');
    if (!box || box.disabled ||
        box.closest('.agree-cont').innerText.replace(/\s/g, '') !==
          '我已阅读并同意《隐私政策》《服务协议》' ||
        !button || button.innerText.replace(/\s/g, '') !== '登录') return stop();
    if (!box.checked) {
      if (agreed) return stop();
      agreed = true;
      box.click();
      return;
    }
    if (button.disabled || button.getAttribute('aria-disabled') === 'true') return;
    stop();
    button.click();
  }
  const timer = setInterval(step, 300);
  for (const type of ['pointerdown', 'keydown', 'paste', 'drop', 'compositionstart',
                      'pagehide', 'hashchange', 'visibilitychange']) {
    addEventListener(type, e => {
      if (e.isTrusted && !(type === 'hashchange' && location.href === 'https://login.huice.com/#/'))
        stop();
    }, {capture:true, signal:events.signal});
  }
  step();
}))JS";

// Keep redirect identity on the committed document before the storefront
// replaces its history entry.
class TaobaoShopNavigation : public content::WebContentsObserver {
 public:
  TaobaoShopNavigation(content::WebContents* page, const GURL& source)
      : content::WebContentsObserver(page), source_(source.GetWithoutRef()) {}

  std::string ShopIdFor(content::RenderFrameHost* frame) const {
    return frame == document_.AsRenderFrameHostIfValid() ? shop_id_
                                                          : std::string();
  }

 private:
  void DidFinishNavigation(content::NavigationHandle* navigation) override {
    if (!navigation->IsInPrimaryMainFrame() || !navigation->HasCommitted() ||
        navigation->IsSameDocument()) {
      return;
    }
    document_ = {};
    shop_id_.clear();
    if (navigation->IsErrorPage() || !navigation->GetURL().SchemeIs("https") ||
        (!navigation->GetURL().DomainIs("taobao.com") &&
         !navigation->GetURL().DomainIs("tmall.com"))) {
      return;
    }
    const auto& chain = navigation->GetRedirectChain();
    const auto start = std::ranges::find_if(chain, [&](const GURL& hop) {
      return hop.GetWithoutRef() == source_;
    });
    for (auto hop = start; hop != chain.end(); ++hop) {
      std::string_view host = hop->host();
      if (!hop->SchemeIs("https") || !host.starts_with("shop") ||
          !host.ends_with(".taobao.com")) {
        continue;
      }
      host.remove_prefix(4);
      host.remove_suffix(11);
      if (!host.empty() && host.size() <= 30 &&
          base::ContainsOnlyChars(host, "0123456789")) {
        shop_id_ = host;
        document_ = navigation->GetRenderFrameHost()->GetWeakDocumentPtr();
        return;
      }
    }
  }

  const GURL source_;
  content::WeakDocumentPtr document_;
  std::string shop_id_;
};

bool IsMaterialLogin(const GURL& url) {
  constexpr std::string_view entries[] = {
      "https://accounts.douban.com/passport/login?redir=https%3A%2F%2Fmovie.douban.com%2F",
      "https://www.pinterest.com/login/",
      "https://passport.bilibili.com/login",
      "https://www.adquan.com/",
      "https://wear.jp/login/wear",
      "https://pixta.jp/user_login/login",
  };
  return std::ranges::find(entries, url.spec()) != std::end(entries);
}

// One attempt per explicit open. Never select consent or verification controls.
constexpr char16_t kMaterialLogin[] = uR"JS((({home, username, password}) => {
  const rules = {
    'accounts.douban.com': [
      '.account-form input[name="username"]',
      '.account-form input[name="password"][type=password]',
      '.account-form-field-submit a.btn-account.btn-active',
      '.account-tab-account',
    ],
    'www.pinterest.com': ['#email', '#password', 'button[type=submit]'],
    'passport.bilibili.com': ['input[placeholder="请输入账号"]', 'input[type=password]', '.btn_primary'],
    'www.adquan.com': ['#card_name', '#card_name1', 'input.login_btnNew', '#loginHome'],
    'wear.jp': ['#web_authentication_form_user_name_or_mail_address', '#web_authentication_form_password', 'input[type=submit]'],
    'pixta.jp': ['#user_email', '#user_password', 'button[type=submit]'],
  }
  const rule = rules[location.hostname]
  if (!rule || location.href !== home) return
  const visible = e => e.getClientRects().length && e.checkVisibility({checkVisibilityCSS:true})
  const all = (q, root = document) => [...root.querySelectorAll(q)].filter(visible)
  const one = (q, root) => {
    const list = all(q, root)
    return list.length === 1 ? list[0] : null
  }
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
  const events = new AbortController()
  let opened = false, filled = false, attempts = 60
  function stop() {
    clearInterval(timer)
    events.abort()
  }
  const timer = setInterval(() => {
    if (!--attempts || location.href !== home) return stop()
    const [user, pass, submit, opener] = rule
    const a = one(user), b = one(pass)
    if (!a || !b) {
      const link = opener && one(opener)
      if (!opened && !filled && link && /^(登录|密码登录|账号密码登录)$/.test(link.innerText.trim())) {
        opened = true
        link.click()
      }
      return
    }
    if (a.form !== b.form || b.type !== 'password' || a.disabled || b.disabled ||
        a.readOnly || b.readOnly || b.autocomplete === 'new-password' ||
        all('input[type=password]', b.form || document).length !== 1 ||
        (b.form && (b.form.method !== 'post' && b.form.hasAttribute('method') ||
                    new URL(b.form.action).origin !== location.origin)) ||
        (a.value && a.value !== username) || (b.value && b.value !== password)) return stop()
    const douban = location.hostname === 'accounts.douban.com'
    const root = douban ? a.closest('.account-form') : b.form || document
    if (douban && (!root || !root.contains(b) ||
        !one('.account-tab-account.on'))) return
    const button = one(submit, root)
    if ((!button && !douban) || button?.hasAttribute('formaction') || button?.hasAttribute('formmethod') ||
        (button && !/^(登录|登入豆瓣|登录豆瓣|ログイン|login|signin)$/i.test((button.innerText || button.value || '').replace(/\s/g,'')))) return
    if (!filled) {
      filled = true
      for (const [field, value] of [[a, username], [b, password]]) {
        if (field.value) continue
        set.call(field, value)
        for (const name of ['input', 'change'])
          field.dispatchEvent(new Event(name, {bubbles:true}))
      }
      return
    }
    if (!button || button.disabled || button.classList.contains('disabled') ||
        button.getAttribute('aria-disabled') === 'true') return
    stop()
    if (a.value === username && b.value === password &&
        !document.querySelector('input#userAgree:not(:checked)') &&
        !all('input[required][type=checkbox]:not(:checked),input[autocomplete=one-time-code],input[name*=captcha i],[role=alert]', b.form || document).length &&
        !all('iframe[src*="bframe"]').length)
      button.click()
  }, 250)
  // Chromium's own password fill emits trusted input events. User gestures
  // cancel the attempt, and a different field value always stops submission.
  for (const type of ['pointerdown', 'keydown', 'paste', 'drop', 'compositionstart', 'pagehide'])
    addEventListener(type, e => { if (e.isTrusted) stop() }, {capture:true, signal:events.signal})
}))JS";

// Scope preparation to an explicit container homepage navigation.
class ShopHomepageLoginSetup
    : public content::NavigationHandleUserData<ShopHomepageLoginSetup>,
      public content::WebContentsObserver {
 private:
  friend class content::NavigationHandleUserData<ShopHomepageLoginSetup>;
  ShopHomepageLoginSetup(content::NavigationHandle& navigation,
                        std::string container_id)
      : content::WebContentsObserver(navigation.GetWebContents()),
        navigation_id_(navigation.GetNavigationId()),
        login_url_(navigation.GetURL()),
        container_id_(std::move(container_id)) {}

  void DidFinishNavigation(content::NavigationHandle* navigation) override {
    if (navigation->GetNavigationId() != navigation_id_ ||
        !navigation->IsInPrimaryMainFrame() || !navigation->HasCommitted() ||
        navigation->IsErrorPage() ||
        navigation->GetURL() != login_url_) {
      return;
    }
    auto* frame = navigation->GetRenderFrameHost();
    if (login_url_ == GURL(kDouyinLoginUrl)) {
      frame->ExecuteJavaScriptInIsolatedWorld(
          kSelectDouyinEmailLogin, {}, ISOLATED_WORLD_ID_BRAVE_INTERNAL);
      return;
    }
    Prepare(frame, login_url_, container_id_);
  }

 public:
  static void Prepare(content::RenderFrameHost* frame,
                      const GURL& home,
                      const std::string& id,
                      bool explicit_open = false) {
    VLOG(1) << "Homepage sign-in: document ready";
    auto* contents = content::WebContents::FromRenderFrameHost(frame);
    if (containers::GetContainerIdForWebContents(contents) != id) {
      return;
    }
    auto* profile = Profile::FromBrowserContext(contents->GetBrowserContext());
    const auto* shop = profile->GetPrefs()
                           ->GetDict(containers::prefs::kShopContainers)
                           .FindDict(id);
    const auto* encrypted =
        shop ? shop->FindString("encryptedCredentials") : nullptr;
    auto* crypto = g_browser_process->os_crypt_async();
    if (encrypted && crypto) {
      crypto->GetInstance(base::BindOnce(
          &ShopHomepageLoginSetup::FillHomepageCredentials,
          frame->GetWeakDocumentPtr(), home, id, *encrypted, explicit_open));
    }
  }

 private:
  static void FillHomepageCredentials(
      content::WeakDocumentPtr document,
      GURL home,
      std::string container_id,
      std::string encrypted,
      bool explicit_open,
      scoped_refptr<os_crypt_async::Encryptor> encryptor) {
    VLOG(1) << "Homepage sign-in: validating document";
    auto* frame = document.AsRenderFrameHostIfValid();
    if (!frame || !frame->IsInPrimaryMainFrame() ||
        (frame->GetLastCommittedURL() != home &&
         !(home == GURL(kWangdiantongLoginUrl) &&
           frame->GetLastCommittedURL() == GURL("https://login.huice.com/#/")))) {
      return;
    }
    auto* contents = content::WebContents::FromRenderFrameHost(frame);
    if (containers::GetContainerIdForWebContents(contents) != container_id) {
      return;
    }
    auto* profile = Profile::FromBrowserContext(contents->GetBrowserContext());
    const auto* shop = profile->GetPrefs()
                           ->GetDict(containers::prefs::kShopContainers)
                           .FindDict(container_id);
    VLOG(1) << "Homepage sign-in: validating binding";
    const bool material = IsMaterialLogin(home);
    const auto origin = url::Origin::Create(home).Serialize();
    if (!shop || GetShopHomepage(profile, container_id) != home ||
        Field(*shop, "platform") != (material ? "custom" : kWangdiantongPlatform) ||
        Field(*shop, "credentialOrigin") != origin ||
        Field(*shop, "encryptedCredentials") != encrypted) {
      return;
    }
    VLOG(1) << "Homepage sign-in: binding verified";
    std::string ciphertext;
    std::string plaintext;
    if (!encryptor || !base::Base64Decode(encrypted, &ciphertext) ||
        !encryptor->DecryptString(ciphertext, &plaintext)) {
      return;
    }
    auto data = base::JSONReader::ReadDict(plaintext, base::JSON_PARSE_RFC);
    if (!data || Field(*data, "containerId") != container_id ||
        Field(*data, "origin") != origin) {
      return;
    }
    base::DictValue credentials;
    if (material) {
      VLOG(1) << "Homepage sign-in: checking opt-in";
      if (Field(*data, "autoHome") != home.spec()) {
        return;
      }
      credentials.Set("home", home.spec());
    } else {
      credentials.Set("submit", explicit_open &&
          shop->FindBool("wdtAutoLogin").value_or(false));
    }
    for (const char* key : {"sellerAccount", "username", "password"}) {
      if (material && std::string_view(key) == "sellerAccount") {
        continue;
      }
      const auto* value = data->FindString(key);
      if (!value || value->empty()) {
        return;
      }
      credentials.Set(key, *value);
    }
    if (auto argument = base::WriteJson(credentials)) {
      VLOG(1) << "Homepage sign-in: starting form check";
      frame->ExecuteJavaScriptInIsolatedWorld(
          std::u16string(material ? kMaterialLogin : kFillWangdiantongCredentials) + u"(" +
              base::UTF8ToUTF16(*argument) + u")",
          {}, ISOLATED_WORLD_ID_BRAVE_INTERNAL);
    }
  }

  const int64_t navigation_id_;
  const GURL login_url_;
  const std::string container_id_;
  NAVIGATION_HANDLE_USER_DATA_KEY_DECL();
};

NAVIGATION_HANDLE_USER_DATA_KEY_IMPL(ShopHomepageLoginSetup);

// Observe only the first committed document in a newly opened account tab.
// The initial navigation handle may be replaced while establishing the partition.
class AccountLoginObserver final : public base::SupportsUserData::Data,
                                    public content::WebContentsObserver {
 public:
  AccountLoginObserver(content::WebContents* contents,
                        GURL home,
                        std::string id)
      : content::WebContentsObserver(contents),
        home_(std::move(home)),
        id_(std::move(id)) {}

 private:
  void DidFinishNavigation(content::NavigationHandle* navigation) override {
    if (!navigation->IsInPrimaryMainFrame() || !navigation->HasCommitted()) {
      return;
    }
    if (home_ == GURL(kWangdiantongLoginUrl) && navigation->IsSameDocument() &&
        navigation->GetURL() == GURL("https://login.huice.com/#/")) {
      return;
    }
    VLOG(1) << "Homepage sign-in: commit matches " << (navigation->GetURL() == home_);
    if (navigation->GetURL().IsAboutBlank() && !committed_) {
      return;
    }
    if (committed_ || navigation->IsErrorPage() ||
        navigation->GetURL() != home_) {
      Observe(nullptr);
      return;
    }
    committed_ = true;
  }

  void DOMContentLoaded(content::RenderFrameHost* frame) override {
    if (!frame->IsInPrimaryMainFrame()) {
      return;
    }
    if (!committed_ && frame->GetLastCommittedURL().IsAboutBlank()) {
      return;
    }
    VLOG(1) << "Homepage sign-in: DOM ready";
    Observe(nullptr);
    if (committed_ && (frame->GetLastCommittedURL() == home_ ||
                       (home_ == GURL(kWangdiantongLoginUrl) &&
                        frame->GetLastCommittedURL() == GURL("https://login.huice.com/#/"))) &&
        base::TimeTicks::Now() - started_ < base::Seconds(60)) {
      ShopHomepageLoginSetup::Prepare(frame, home_, id_, true);
    }
  }

  const base::TimeTicks started_ = base::TimeTicks::Now();
  const GURL home_;
  const std::string id_;
  bool committed_ = false;
};

constexpr std::array<PlatformDefinition, 7> kPlatforms = {{
    {"taobao", "淘宝 / 天猫", "https://sycm.taobao.com/portal/home.htm"},
    {"douyin", "抖音", kDouyinLoginUrl},
    {"pinduoduo", "拼多多", kPinduoduoAccountLoginUrl},
    {"jd", "京东", "https://shop.jd.com/jdm/home"},
    {"xiaohongshu", "小红书", "https://ark.xiaohongshu.com/"},
    {kWangdiantongPlatform, "旺店通", kWangdiantongLoginUrl},
    {"custom", "自定义", ""},
}};
const PlatformDefinition* Platform(const std::string& id) {
  for (const auto& platform : kPlatforms) {
    if (id == platform.id) {
      return &platform;
    }
  }
  return nullptr;
}
bool SafeEntry(const std::string& text) {
  const GURL url(text);
  return url.is_valid() && url.SchemeIs("https") && url.has_host() &&
         !url.has_username() && !url.has_password();
}
bool ValidPlatform(const base::DictValue& request) {
  const auto id = Field(request, "platform");
  if (request.Find("homeUrl") && !SafeEntry(Field(request, "homeUrl"))) {
    return false;
  }
  if (const auto* type = request.Find("accountType")) {
    if (!type->is_string() ||
        (type->GetString() != "merchant" && type->GetString() != "buyer") ||
        (type->GetString() == "buyer" && id != "taobao")) {
      return false;
    }
  }
  if (!Platform(id)) {
    return false;
  }
  if (id != "custom") {
    return true;
  }
  auto name = Field(request, "customPlatformName");
  base::TrimWhitespaceASCII(name, base::TRIM_ALL, &name);
  return !name.empty() && name.size() <= 120 &&
         SafeEntry(request.FindString("homeUrl") ? Field(request, "homeUrl")
                                                 : Field(request, "entryUrl"));
}
std::string HomeUrl(const base::DictValue& metadata) {
  const auto id = Field(metadata, "platform");
  const auto saved_home = Field(metadata, "homeUrl");
  if (SafeEntry(saved_home)) {
    const GURL url(saved_home);
    // Accounts created with the former Douyin preset saved the merchant root.
    if (id == "douyin" && url.spec() == "https://fxg.jinritemai.com/") {
      return kDouyinLoginUrl;
    }
    if (id == "pinduoduo" &&
        (url.spec() == kPinduoduoMerchantOrigin ||
         url.spec() == kPinduoduoLoginUrl)) {
      return kPinduoduoAccountLoginUrl;
    }
    return url.spec();
  }
  // Preserve the fallback homepage of legacy records without a saved URL.
  if (id == "taobao" && Field(metadata, "accountType") == "buyer") {
    return "https://www.taobao.com/";
  }
  if (id == "custom") {
    return Field(metadata, "entryUrl");
  }
  const auto* platform = Platform(id);
  return platform ? platform->entry : std::string();
}
enum class XiaohongshuSurface { kNone, kMerchant, kFront };

XiaohongshuSurface GetXiaohongshuSurface(const base::DictValue& metadata) {
  if (Field(metadata, "platform") != "xiaohongshu") {
    return XiaohongshuSurface::kNone;
  }
  const auto origin = url::Origin::Create(GURL(HomeUrl(metadata)));
  if (origin == url::Origin::Create(GURL(kXiaohongshuMerchantOrigin))) {
    return XiaohongshuSurface::kMerchant;
  }
  if (origin == url::Origin::Create(GURL(kXiaohongshuFrontOrigin))) {
    return XiaohongshuSurface::kFront;
  }
  return XiaohongshuSurface::kNone;
}

// Ark first commits /?service=... and then replaces the path with /login.
// Only the latter may receive form actions.
bool IsArkLoginLanding(const GURL& url, bool allow_entry = false) {
  if (!url.is_valid() || url.has_username() || url.has_password() ||
      url.has_ref() || (url.path() != "/login" && !(allow_entry && url.path() == "/")) ||
      url::Origin::Create(url).Serialize() != "https://customer.xiaohongshu.com") {
    return false;
  }
  net::QueryIterator it(url);
  // The merchant portal emits /?&service=... before the router normalizes it.
  if (allow_entry && url.path() == "/" && url.query().starts_with("&service=") &&
      !it.IsAtEnd() && it.GetKey().empty()) {
    it.Advance();
  }
  if (it.IsAtEnd() || it.GetKey() != "service" ||
      GURL(it.GetUnescapedValue()) != GURL("https://ark.xiaohongshu.com/ark")) {
    return false;
  }
  it.Advance();
  return it.IsAtEnd();
}

const FrontLoginCheck* GetFrontLoginCheck(const base::DictValue& metadata) {
  if (GetXiaohongshuSurface(metadata) == XiaohongshuSurface::kFront) {
    return &kXiaohongshuFrontCheck;
  }
  if (Field(metadata, "platform") == kDouyinFrontCheck.service &&
      url::Origin::Create(GURL(HomeUrl(metadata))) ==
          url::Origin::Create(GURL(kDouyinFrontCheck.origin))) {
    return &kDouyinFrontCheck;
  }
  return nullptr;
}

bool UsesAlibaba1688Verification(const base::DictValue& metadata) {
  return Field(metadata, "platform") == "custom" &&
         url::Origin::Create(GURL(HomeUrl(metadata))) ==
             url::Origin::Create(GURL(kAlibaba1688Storefront));
}

bool Is1688SignInLanding(const GURL& landing) {
  if (landing.GetWithoutFilename() != GURL("https://login.taobao.com/") ||
      landing.path() != "/") {
    return false;
  }
  int sources = 0;
  int redirects = 0;
  for (net::QueryIterator it(landing); !it.IsAtEnd(); it.Advance()) {
    if (it.GetKey() == "from") {
      if (it.GetUnescapedValue() != "1688web") {
        return false;
      }
      ++sources;
    } else if (it.GetKey() == "redirect_url") {
      const GURL redirect(it.GetUnescapedValue());
      if (!redirect.is_valid() || redirect.has_username() ||
          redirect.has_password() || redirect.path() != "/member/jump.htm" ||
          url::Origin::Create(redirect).Serialize() != "https://login.1688.com") {
        return false;
      }
      ++redirects;
    }
  }
  return sources == 1 && redirects == 1;
}

bool SupportsVerification(const base::DictValue& metadata) {
  const auto platform = Field(metadata, "platform");
  return platform == "taobao" || platform == "pinduoduo" ||
         GetXiaohongshuSurface(metadata) == XiaohongshuSurface::kMerchant ||
         GetFrontLoginCheck(metadata) || UsesAlibaba1688Verification(metadata);
}
bool UsesBuyerVerification(const base::DictValue& metadata) {
  if (Field(metadata, "platform") != "taobao") {
    return false;
  }
  const auto type = Field(metadata, "accountType");
  if (!type.empty()) {
    return type == "buyer";
  }
  // Older platform selections persisted the homepage, but lost their purpose.
  // Preserve bound merchant accounts; recover exact storefront presets only.
  const GURL home(HomeUrl(metadata));
  return !metadata.FindDict("identity") && home.path() == "/" &&
         (home.host() == "www.taobao.com" || home.host() == "www.tmall.com");
}
// Older platform picker entries saved these built-in platforms as custom.
std::string_view LegacyPresetPlatform(const base::DictValue& metadata) {
  if (Field(metadata, "platform") != "custom") {
    return {};
  }
  const auto name = Field(metadata, "customPlatformName");
  const auto home = HomeUrl(metadata);
  struct Preset {
    const char* name;
    const char* english_name;
    const char* url;
    const char* platform;
  };
  constexpr Preset kLegacyPresets[] = {
      {"小红书", "RedNote", "https://www.xiaohongshu.com/", "xiaohongshu"},
      {"抖音", "Douyin", "https://www.douyin.com/", "douyin"},
      {"京东前台", "JD Storefront", "https://www.jd.com/", "jd"},
      {"京东商智后台", "JD Business Intelligence", "https://sz.jd.com/", "jd"},
      {"京东京麦工作台", "JD Jingmai", "https://shop.jd.com/jdm/home", "jd"},
      {"天猫前台", "Tmall", "https://www.tmall.com/", "taobao"},
  };
  for (const auto& preset : kLegacyPresets) {
    if (home == preset.url &&
        (name == preset.name || name == preset.english_name)) {
      return preset.platform;
    }
  }
  return {};
}

bool SamePlatform(const base::DictValue* existing,
                  const base::DictValue& target) {
  if (!existing) {
    return true;
  }
  const auto platform = Field(target, "platform");
  if (Field(*existing, "platform") != platform) {
    return false;
  }
  if (platform != "custom") {
    return true;
  }
  auto name = Field(target, "customPlatformName");
  base::TrimWhitespaceASCII(name, base::TRIM_ALL, &name);
  return Field(*existing, "customPlatformName") == name;
}
int OpenTabCount(Profile* profile, const std::string& id) {
  int count = 0;
  ForEachCurrentBrowserWindowInterfaceOrderedByActivation(
      [&](BrowserWindowInterface* browser) {
        if (browser->GetProfile() == profile) {
          auto* tabs = browser->GetTabStripModel();
          for (int i = 0; tabs && i < tabs->count(); ++i) {
            if (containers::GetContainerIdForWebContents(
                    tabs->GetWebContentsAt(i)) == id) {
              ++count;
            }
          }
        }
        return true;
      });
  return count;
}
bool ApplyAppearance(const base::DictValue& request,
                     containers::mojom::ContainerPtr& container) {
  if (const auto* name = request.FindString("name")) {
    container->name = *name;
    base::TrimWhitespaceASCII(container->name, base::TRIM_ALL,
                              &container->name);
    if (container->name.empty() || container->name.size() > 200) {
      return false;
    }
  }
  if (const auto* icon = request.Find("icon")) {
    if (!icon->is_int() || icon->GetInt() < 0 || icon->GetInt() > 10) {
      return false;
    }
    container->icon = static_cast<containers::mojom::Icon>(icon->GetInt());
  }
  if (const auto* value = request.Find("color")) {
    if (!value->is_string()) {
      return false;
    }
    const auto& color = value->GetString();
    unsigned rgb = 0;
    if (color.size() != 7 || color[0] != '#' ||
        !base::HexStringToUInt(color.substr(1), &rgb)) {
      return false;
    }
    container->background_color = 0xFF000000 | rgb;
  }
  return !containers::ContainersSettingsHandler::
              ValidateEditableContainerProperties(container)
                  .has_value();
}

// The tab and its delegate stay in the task browser. Only lend its native
// view to the trusted panel while the user owns the task.
class TaskPanelView final : public content::WebContentsObserver {
 public:
  ~TaskPanelView() override { Reset(); }

  bool BelongsTo(content::WebContents* panel) const {
    return panel && web_contents() == panel;
  }

  bool attached() const { return overlay_.view() != nullptr; }

  bool Attach(content::WebContents* panel, content::WebContents* page,
              const base::DictValue& request) {
    auto* host = ActiveView(panel);
    const int top = request.FindInt("top").value_or(0);
    const int height = request.FindInt("height").value_or(0);
    if (!host || host->web_contents() != panel || !host->IsDrawn() ||
        top < 32 || top >= height || height > 65536 ||
        !page->GetLastCommittedURL().SchemeIsHTTPOrHTTPS()) {
      return false;
    }
    const int y = static_cast<int>(host->height() * (double(top) / height) + 0.5);
    if (y < 12 || y >= host->height()) {
      return false;
    }
    const gfx::Rect bounds(0, y, host->width(), host->height() - y);
    if (attached()) {
      if (!BelongsTo(panel) || page_.get() != page) {
        return false;
      }
      overlay_.view()->SetBoundsRect(bounds);
      return true;
    }
    auto* source = ActiveView(page);
    if (!source || source == host || source->web_contents() != page) {
      return false;
    }
    Observe(panel);
    page_ = page->GetWeakPtr();
    source_.SetView(source);
    detached_ = host->AddWebContentsDetachedCallback(base::BindRepeating(
        &TaskPanelView::PanelDetached, weak_.GetWeakPtr()));
    source->SetWebContents(nullptr);
    auto* view = host->AddChildView(std::make_unique<views::WebView>());
    overlay_.SetView(view);
    view->SetBoundsRect(bounds);
    view->SetWebContents(page);
    view->RequestFocus();
    return true;
  }

 private:
  static views::WebView* ActiveView(content::WebContents* page) {
    auto* tab = tabs::TabInterface::MaybeGetFromContents(page);
    auto* window = tab ? tab->GetBrowserWindowInterface() : nullptr;
    auto* browser = window && !window->IsDeleteScheduled()
                        ? BrowserView::GetBrowserViewForBrowser(window)
                        : nullptr;
    return browser ? browser->GetActiveContentsWebView() : nullptr;
  }

  void PrimaryPageChanged(content::Page&) override { Reset(); }
  void WebContentsDestroyed() override { Reset(); }
  void PrimaryMainFrameRenderProcessGone(base::TerminationStatus) override {
    Reset();
  }
  void PanelDetached(views::WebView*) { Reset(); }

  void Reset() {
    detached_ = {};
    Observe(nullptr);
    if (auto* view = static_cast<views::WebView*>(overlay_.view())) {
      view->SetWebContents(nullptr);
      view->parent()->RemoveChildViewT(view);
    }
    auto* source = static_cast<views::WebView*>(source_.view());
    if (source && !source->web_contents() && page_ &&
        !page_->IsBeingDestroyed() && ActiveView(page_.get()) == source) {
      source->SetWebContents(page_.get());
    }
    source_.SetView(nullptr);
    page_.reset();
  }

  views::ViewTracker source_;
  views::ViewTracker overlay_;
  base::WeakPtr<content::WebContents> page_;
  base::CallbackListSubscription detached_;
  base::WeakPtrFactory<TaskPanelView> weak_{this};
};

class ShopService final : public base::SupportsUserData::Data,
                          public ui::EventObserver,
                          public ProfileObserver,
                          public content::JavaScriptDialogManager,
                          public content::DownloadManager::Observer,
                          public download::DownloadItem::Observer {
 public:
  explicit ShopService(Profile* profile) : profile_(profile) {
    MigrateLegacyPlatformPresets();
    InvalidateLegacyBuyerChecks();
    LoadTerminalHistory();
    profile_->AddObserver(this);
    using E = ui::EventType;
    const auto& delays = profile_->GetPrefs()->GetDict(containers::prefs::kTaskInputDelays);
    ReadDelays(delays);
    input_monitor_ = views::EventMonitor::CreateApplicationMonitor(
        this, gfx::NativeWindow(),
        {E::kMouseMoved, E::kMouseDragged, E::kMousePressed, E::kMouseReleased,
         E::kKeyPressed, E::kKeyReleased, E::kMousewheel, E::kScroll,
         E::kTouchPressed, E::kTouchMoved, E::kTouchReleased});
    timer_.Start(
        FROM_HERE, base::Seconds(15),
        base::BindRepeating(&ShopService::ScheduleChecks, weak_.GetWeakPtr(),
                            false, false));
  }
  ~ShopService() override {
    if (profile_) {
      profile_->RemoveObserver(this);
    }
  }
  void OnProfileWillBeDestroyed(Profile*) override {
    input_monitor_.reset();
    leave_timer_.Stop();
    timer_.Stop();
    pump_timer_.Stop();
    task_timer_.Stop();
    weak_.InvalidateWeakPtrs();
    loaders_.clear();
    download_manager_.Reset();
    download_items_.RemoveAllObservations();
    login_checks_.clear();
    submissions_.clear();
    homepage_logins_.clear();
    seller_opens_.clear();
    tasks_.clear();
    profile_->RemoveObserver(this);
    profile_ = nullptr;
  }

  void ManagerGoingDown(content::DownloadManager*) override {
    download_manager_.Reset();
    download_items_.RemoveAllObservations();
  }

  bool OwnsDialogPage(content::WebContents* page) {
    return FindDialogTask(page) != nullptr;
  }

  void RunJavaScriptDialog(content::WebContents* page,
                           content::RenderFrameHost* frame,
                           content::JavaScriptDialogType type,
                           const std::u16string& message,
                           const std::u16string& default_prompt,
                           DialogClosedCallback callback,
                           bool* suppressed) override {
    std::string task_id;
    auto* task = FindDialogTask(page, &task_id);
    if (!task || IsTerminal(task->control)) {
      if (auto* native = NativeDialogs(page)) {
        native->RunJavaScriptDialog(page, frame, type, message, default_prompt,
                                    std::move(callback), suppressed);
      } else {
        *suppressed = true;
      }
      return;
    }
    const int tab_id = TaskTabId(page);
    auto& dialog = task->dialogs[tab_id];
    if (dialog.callback) {
      *suppressed = true;
      return;
    }
    dialog.id = base::Uuid::GenerateRandomV4().AsLowercaseString();
    dialog.type = type;
    const auto bounded_text =
        base::UTF16ToUTF8(std::u16string_view(message).substr(0, 1000));
    dialog.message = base::TruncateUTF8ToByteSize(bounded_text, 2000);
    dialog.origin = frame->GetLastCommittedOrigin().Serialize();
    dialog.document = frame->GetWeakDocumentPtr();
    dialog.default_prompt = default_prompt.substr(0, 2000);
    dialog.status = "pending";
    dialog.callback = std::move(callback);
    *suppressed = false;
    task->snapshot_id.clear();
    task->updated_at = base::Time::Now();
    base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
        FROM_HERE,
        base::BindOnce(&ShopService::ExpireDialog, weak_.GetWeakPtr(), task_id,
                       tab_id, dialog.id),
        kTaskDialogTimeout);
    if (task->page.get() != page) {
      return;
    }
    if (task->query) {
      FinishTaskQuery(task_id, *task,
                      base::DictValue().Set("outcome", "dialog-pending"));
    } else if (task->script_reply) {
      std::move(task->script_reply)
          .Run(TaskReceipt(task_id, *task).Set(
              "result", base::DictValue().Set("outcome", "dialog-pending")));
    }
  }

  void RunBeforeUnloadDialog(content::WebContents* page,
                             content::RenderFrameHost* frame,
                             bool reload,
                             DialogClosedCallback callback) override {
    if (auto* native = NativeDialogs(page)) {
      native->RunBeforeUnloadDialog(page, frame, reload, std::move(callback));
    } else {
      std::move(callback).Run(false, {});
    }
  }

  bool HandleJavaScriptDialog(content::WebContents* page,
                              bool accept,
                              const std::u16string* prompt) override {
    if (auto* task = FindDialogTask(page)) {
      auto found = task->dialogs.find(TaskTabId(page));
      if (found != task->dialogs.end() && found->second.callback) {
        auto& dialog = found->second;
        auto text = prompt ? *prompt : dialog.default_prompt;
        auto callback = SettleDialog(*task, dialog,
                                     accept ? "accepted" : "dismissed");
        std::move(callback).Run(accept, text);
        return true;
      }
    }
    auto* native = NativeDialogs(page);
    return native && native->HandleJavaScriptDialog(page, accept, prompt);
  }

  void CancelDialogs(content::WebContents* page, bool reset) override {
    if (auto* task = FindDialogTask(page)) {
      auto found = task->dialogs.find(TaskTabId(page));
      if (found != task->dialogs.end() && found->second.callback) {
        auto callback = SettleDialog(*task, found->second, "closed");
        std::move(callback).Run(false, {});
      }
    }
    if (auto* native = NativeDialogs(page)) {
      native->CancelDialogs(page, reset);
    }
  }

  void OnDownloadCreated(content::DownloadManager* manager,
                         download::DownloadItem* item) override {
    if (download_items_.IsObservingSource(item)) {
      return;
    }
    auto* page = content::DownloadItemUtils::GetOriginalWebContents(item);
    if (!page || page->GetBrowserContext() != profile_) {
      return;
    }
    const int tab_id = TaskTabId(page);
    if (tab_id < 0) {
      return;
    }
    for (auto& [id, task] : tasks_) {
      if (IsTerminal(task.control) || FindTaskTab(task, tab_id) != page) {
        continue;
      }
      if (task.downloads.size() == kTaskDownloadLimit) {
        auto oldest = std::ranges::find_if(task.downloads, [](const auto& record) {
          const auto state = Field(record.GetDict(), "status");
          return state == "completed" || state == "failed";
        });
        task.downloads_truncated = true;
        if (oldest == task.downloads.end()) {
          return;
        }
        auto* evicted = manager->GetDownloadByGuid(
            Field(oldest->GetDict(), "downloadId"));
        if (evicted && download_items_.IsObservingSource(evicted)) {
          download_items_.RemoveObservation(evicted);
        }
        task.downloads.erase(oldest);
      }
      auto record = base::DictValue()
                        .Set("downloadId", item->GetGuid())
                        .Set("taskId", id)
                        .Set("containerId", task.container_id)
                        .Set("tabId", tab_id);
      UpdateDownloadRecord(record, *item);
      task.downloads.Append(std::move(record));
      download_items_.AddObservation(item);
      return;
    }
  }

  void OnDownloadUpdated(download::DownloadItem* item) override {
    for (auto& [id, task] : tasks_) {
      for (auto& value : task.downloads) {
        auto& record = value.GetDict();
        if (Field(record, "downloadId") == item->GetGuid()) {
          UpdateDownloadRecord(record, *item);
          if (IsTerminal(task.control) &&
              item->GetState() != download::DownloadItem::IN_PROGRESS) {
            SaveTerminalHistory();
          }
          return;
        }
      }
    }
    download_items_.RemoveObservation(item);
  }

  void OnDownloadDestroyed(download::DownloadItem* item) override {
    download_items_.RemoveObservation(item);
  }

  bool OpenStorefront(BrowserWindowInterface* browser, const std::string& id) {
    const auto* shop = Metadata().FindDict(id);
    const bool wdt = shop && Field(*shop, "platform") == kWangdiantongPlatform &&
                     HomeUrl(*shop) == kWangdiantongLoginUrl;
    if (!shop) {
      return false;
    }
    const auto home = HomeUrl(*shop);
    const auto entry = home == kAlibaba1688Storefront ? kAlibaba1688Login
                       : home == kBuyerHome ? kBuyerLogin : home;
    if (!wdt && !CanOpenSellerLogin(profile_, id, entry)) {
      return false;
    }
    Run(base::DictValue()
            .Set("method", "shops.open")
            .Set("containerId", id)
            .Set("service", "home"),
        base::BindOnce([](std::string) {}), browser->GetWeakPtr());
    return true;
  }

  using TargetWindow = std::optional<base::WeakPtr<BrowserWindowInterface>>;

  void Run(const base::DictValue& request,
           Reply callback,
           TargetWindow target_window = std::nullopt,
           bool storefront_checked = false) {
    if (target_window && !*target_window) {
      Send(std::move(callback), Error("WINDOW_NOT_FOUND"));
      return;
    }
    const auto method = Field(request, "method");
    if (profile_ && !profile_->IsOffTheRecord() && method == "shops.manage") {
      OpenShopManager(profile_);
      Send(std::move(callback),
           base::DictValue().Set("ok", true).Set("url", kShopManagerURL));
      return;
    }
    if (!profile_ || profile_->IsOffTheRecord() ||
        !base::FeatureList::IsEnabled(containers::features::kContainers) ||
        !profile_->GetPrefs()->GetBoolean(
            containers::prefs::kContainersEnabled)) {
      Send(std::move(callback), Error("CONTAINERS_UNAVAILABLE"));
      return;
    }
    if (method == "shops.platforms") {
      base::ListValue platforms;
      for (const auto& platform : kPlatforms) {
        auto services = base::ListValue();
        if (std::string_view(platform.id) == "taobao") {
          services.Append("qianniu");
          services.Append("sycm");
          services.Append("alimama");
        } else {
          services.Append("home");
        }
        platforms.Append(base::DictValue()
                             .Set("id", platform.id)
                             .Set("name", platform.name)
                             .Set("entryUrl", platform.entry)
                             .Set("services", std::move(services))
                             .Set("automaticVerification",
                                  SupportsVerification(base::DictValue()
                                                           .Set("platform", platform.id))));
      }
      Send(std::move(callback), base::DictValue()
                                    .Set("ok", true)
                                    .Set("platforms", std::move(platforms)));
      return;
    }
    if (method == "shops.refresh") {
      ScheduleChecks(true, request.FindBool("force").value_or(false));
      Send(std::move(callback), List());
      return;
    }
    if (method == "shops.group-save" || method == "shops.group-delete" ||
        method == "shops.group-assign") {
      Send(std::move(callback), UpdateGroups(request));
      return;
    }
    if (method == "shops.list") {
      Send(std::move(callback), List());
      return;
    }
    for (const auto& [key, values] :
         {std::pair<const char*, std::initializer_list<std::string_view>>{
              "browserLanguage", {"inherit", "zh-CN", "zh-TW", "en-US", "en-GB", "ja-JP", "ko-KR", "de-DE", "fr-FR"}},
          {"browserTimezone", {"inherit", "Asia/Shanghai", "Asia/Hong_Kong", "Asia/Tokyo", "Asia/Seoul", "Asia/Singapore", "Europe/London", "Europe/Paris", "America/New_York", "America/Los_Angeles", "UTC"}}}) {
      if (request.Find(key) &&
          std::ranges::find(values, Field(request, key)) == values.end()) {
        Send(std::move(callback), Error("INVALID_BROWSER_ENVIRONMENT"));
        return;
      }
    }
    if (request.Find("webRtcPolicy") &&
        Field(request, "webRtcPolicy") != "inherit" &&
        Field(request, "webRtcPolicy") != "disable-non-proxied-udp") {
      Send(std::move(callback), Error("INVALID_WEBRTC_POLICY"));
      return;
    }
    if (method == "shops.create") {
      auto name = Field(request, "name");
      base::TrimWhitespaceASCII(name, base::TRIM_ALL, &name);
      if (name.empty() || name.size() > 200) {
        Send(std::move(callback), Error("INVALID_SHOP_INPUT"));
        return;
      }
      if (!ValidPlatform(request)) {
        Send(std::move(callback), Error("INVALID_PLATFORM_INPUT"));
        return;
      }
      auto list = containers::GetContainersFromPrefs(*profile_->GetPrefs());
      for (const auto& c : list) {
        if (c->name == name &&
            SamePlatform(Metadata().FindDict(c->id), request)) {
          Send(std::move(callback), Error("CONTAINER_NAME_EXISTS"));
          return;
        }
      }
      auto c = containers::mojom::Container::New();
      c->id = base::Uuid::GenerateRandomV4().AsLowercaseString();
      c->name = name;
      c->icon = containers::mojom::Icon::kShopping;
      c->background_color = 0xFF007F83;
      if (!ApplyAppearance(request, c)) {
        Send(std::move(callback), Error("INVALID_SHOP_INPUT"));
        return;
      }
      const auto id = c->id;
      list.push_back(std::move(c));
      containers::SetContainersToPrefs(list, *profile_->GetPrefs());
      Configure(id, request);
      auto result = List();
      result.Set("createdContainerId", id);
      Send(std::move(callback), std::move(result));
      return;
    }
    const auto id = Field(request, "containerId");
    auto c = containers::GetContainerFromPrefs(*profile_->GetPrefs(), id);
    if (!c) {
      Send(std::move(callback), Error("CONTAINER_NOT_FOUND"));
      return;
    }
    if (method == "shops.login-status") {
      std::string status = "page-unavailable";
      size_t matches = 0;
      ForEachCurrentBrowserWindowInterfaceOrderedByActivation(
          [&](BrowserWindowInterface* browser) {
            if (browser->GetProfile() != profile_) {
              return true;
            }
            auto* tabs = browser->GetTabStripModel();
            auto* contents = tabs ? tabs->GetActiveWebContents() : nullptr;
            if (!contents ||
                containers::GetContainerIdForWebContents(contents) != id) {
              return true;
            }
            const auto origin = contents->GetPrimaryMainFrame()
                                    ->GetLastCommittedOrigin().Serialize();
            if (origin != "https://loginmyseller.taobao.com" &&
                origin != "https://myseller.taobao.com") {
              return true;
            }
            ++matches;
            if (contents->IsLoading() ||
                contents->GetController().GetPendingEntry()) {
              status = "loading";
            } else if (origin == "https://loginmyseller.taobao.com") {
              status = "login-page";
            } else {
              status = "backend-page";
            }
            return true;
          });
      auto result = base::DictValue()
                        .Set("ok", true)
                        .Set("containerId", id)
                        .Set("status", matches > 1 ? "ambiguous" : status);
      if (auto it = seller_opens_.find(id); it != seller_opens_.end()) {
        result.Set("lastHomeLogin", it->second->status());
      }
      Send(std::move(callback), std::move(result));
      return;
    }
    if (method == "shops.update") {
      if (!ApplyAppearance(request, c)) {
        Send(std::move(callback), Error("INVALID_CONTAINER_APPEARANCE"));
        return;
      }
      auto list = containers::GetContainersFromPrefs(*profile_->GetPrefs());
      for (const auto& other : list) {
        if (other->id != id && other->name == c->name &&
            SamePlatform(
                Metadata().FindDict(other->id),
                Metadata().FindDict(id) ? *Metadata().FindDict(id) : request)) {
          Send(std::move(callback), Error("CONTAINER_NAME_EXISTS"));
          return;
        }
      }
      if (request.FindString("platform") || request.Find("accountType") ||
          request.Find("homeUrl") || request.Find("sellerAutoLogin") ||
          request.Find("wdtAutoLogin") ||
          request.Find("buyerAutoLogin") || request.Find("storefrontAutoLogin") ||
          request.Find("customPlatformName") ||
          request.Find("entryUrl") || request.Find("webRtcPolicy") ||
          request.Find("browserLanguage") || request.Find("browserTimezone")) {
        const auto error = UpdateMetadata(id, request);
        if (!error.empty()) {
          Send(std::move(callback), Error(error));
          return;
        }
      }
      for (auto& other : list) {
        if (other->id == id) {
          other = c->Clone();
        }
      }
      delete_plans_.erase(id);
      containers::SetContainersToPrefs(list, *profile_->GetPrefs());
      Send(std::move(callback), List());
      return;
    }
    if (method == "shops.delete-preview") {
      const auto token = base::Uuid::GenerateRandomV4().AsLowercaseString();
      delete_plans_[id] = {token, c->name, base::Time::Now()};
      Send(std::move(callback),
           base::DictValue()
               .Set("ok", true)
               .Set("deletion", base::DictValue()
                                    .Set("containerId", id)
                                    .Set("name", c->name)
                                    .Set("openTabs", OpenTabCount(profile_, id))
                                    .Set("routingRules", UrlRoutingReferences(profile_, id))
                                    .Set("confirmationId", token)
                                    .Set("cleanup", "native-container-gc")
                                    .Set("reversible", false)));
      return;
    }
    if (method == "shops.delete") {
      for (const auto& reference : UrlRoutingReferences(profile_, id)) {
        if (reference.GetDict().FindBool("enabled").value_or(false)) {
          Send(std::move(callback), Error("CONTAINER_ROUTING_RULE_IN_USE"));
          return;
        }
      }
      auto plan = delete_plans_.find(id);
      if (plan == delete_plans_.end() ||
          plan->second.token != Field(request, "confirmationId") ||
          plan->second.name != c->name ||
          base::Time::Now() - plan->second.created > base::Minutes(5)) {
        Send(std::move(callback), Error("DELETE_CONFIRMATION_REQUIRED"));
        return;
      }
      if (OpenTabCount(profile_, id) > 0) {
        Send(std::move(callback), Error("CONTAINER_IN_USE"));
        return;
      }
      if (loaders_.contains(id)) {
        Send(std::move(callback), Error("BUSY"));
        return;
      }
      auto list = containers::GetContainersFromPrefs(*profile_->GetPrefs());
      std::erase_if(list, [&id](const auto& item) { return item->id == id; });
      {
        ScopedDictPrefUpdate update(profile_->GetPrefs(),
                                    containers::prefs::kShopContainers);
        update->Remove(id);
        ScopedListPrefUpdate groups(profile_->GetPrefs(),
                                    containers::prefs::kShopGroups);
        for (auto& group : *groups) {
          if (auto* members = group.GetDict().FindList("members")) {
            members->EraseValue(base::Value(id));
          }
        }
      }
      delete_plans_.erase(id);
      containers::SetContainersToPrefs(list, *profile_->GetPrefs());
      Send(std::move(callback), List());
      return;
    }
    if (method == "shops.configure") {
      const auto error = UpdateMetadata(id, request);
      if (!error.empty()) {
        Send(std::move(callback), Error(error));
        return;
      }
      Send(std::move(callback), List());
      return;
    }
    if (!Metadata().FindDict(id)) {
      Send(std::move(callback), Error("SHOP_NOT_CONFIGURED"));
      return;
    }
    if (method == "shops.open") {
      auto service = Field(request, "service");
      std::string url;
      const auto* metadata = Metadata().FindDict(id);
      const auto platform_id = Field(*metadata, "platform");
      const bool background = request.FindBool("background").value_or(false);
      const bool auto_wdt = metadata->FindBool("wdtAutoLogin").value_or(false);
      if (service == "buyer-login") {
        if (!UsesBuyerVerification(*metadata)) {
          Send(std::move(callback), Error("SERVICE_UNSUPPORTED"));
          return;
        }
        url = "https://login.taobao.com/member/login.jhtml";
      } else if (service == "xiaohongshu-front") {
        if (platform_id != "xiaohongshu") {
          Send(std::move(callback), Error("SERVICE_UNSUPPORTED"));
          return;
        }
        url = "https://www.xiaohongshu.com/explore";
      } else if (const auto* operation = request.FindString("businessOperation")) {
        if (const auto* route = request.Find("route");
            route && (!route->is_dict() ||
                      !MatchesBusinessReadRoute(*operation, route->GetDict()))) {
          Send(std::move(callback), Error("BUSINESS_ROUTE_UNSUPPORTED"));
          return;
        }
        const auto page = GetBusinessReadPage(*operation);
        if (!page || platform_id != "taobao") {
          Send(std::move(callback), Error("BUSINESS_PAGE_UNSUPPORTED"));
          return;
        }
        service = page->service;
        url = page->entry_url;
      } else if (service.empty() || service == "home") {
        url = HomeUrl(*metadata);
        if (!background && url == kBuyerHome &&
            Field(*metadata, "state") != "signed-in" &&
            CanOpenSellerLogin(profile_, id, kBuyerLogin) &&
            !LoginInProgress(id)) {
          url = kBuyerLogin;
        } else if (!background && url == kAlibaba1688Storefront &&
                   CanOpenSellerLogin(profile_, id, kAlibaba1688Login) &&
                   !LoginInProgress(id)) {
          // A previously authenticated session can expire between opens.
          // Reuse an in-flight check and revalidate the container on return.
          if (!storefront_checked && Field(*metadata, "state") == "signed-in") {
            auto resume = base::BindOnce(&ShopService::Run, weak_.GetWeakPtr(),
                                         request.Clone(), std::move(callback),
                                         target_window, true);
            auto pending = loaders_.find(id);
            if (pending != loaders_.end()) {
              auto& reply = pending->second.callback;
              reply = std::move(reply).Then(std::move(resume));
            } else {
              Verify(id, base::BindOnce([](std::string) {}).Then(std::move(resume)),
                     true);
            }
            return;
          }
          if (Field(*metadata, "state") != "signed-in") {
            url = kAlibaba1688Login;
          }
        }
        if (!SafeEntry(url)) {
          Send(std::move(callback), Error("INVALID_HOME_URL"));
          return;
        }
      } else if (platform_id != "taobao") {
        const auto* platform = Platform(platform_id);
        if (!platform || (!service.empty() && service != "home")) {
          Send(std::move(callback), Error("SERVICE_UNSUPPORTED"));
          return;
        }
        url = platform_id == "custom" ? Field(*metadata, "entryUrl")
                                      : platform->entry;
        if (!SafeEntry(url)) {
          Send(std::move(callback), Error("INVALID_PLATFORM_INPUT"));
          return;
        }
      } else if (service == "sycm" || service.empty() || service == "home") {
        url = kHome;
      } else if (service == "qianniu") {
        url = "https://myseller.taobao.com/";
      } else if (service == "alimama") {
        url = "https://one.alimama.com/";
      } else if (service == "taobao") {
        url = "https://www.taobao.com/";
      } else {
        Send(std::move(callback), Error("SERVICE_UNSUPPORTED"));
        return;
      }
      if (background && request.FindBool("reuse").value_or(false)) {
        bool reused = false;
        base::DictValue restoration;
        const GURL target(url);
        ForEachCurrentBrowserWindowInterfaceOrderedByActivation(
            [&](BrowserWindowInterface* browser) {
              if (browser->GetProfile() == profile_) {
                auto* tabs = browser->GetTabStripModel();
                for (int i = 0; tabs && i < tabs->count(); ++i) {
                  auto* contents = tabs->GetWebContentsAt(i);
                  const auto& current = contents->GetLastCommittedURL();
                  if (containers::GetContainerIdForWebContents(contents) ==
                          id &&
                      url::Origin::Create(current) ==
                          url::Origin::Create(target) &&
                      current.path() == target.path()) {
                    if (IsMemoryRestoreDeferred(contents) || contents->GetController().NeedsReload())
                      restoration=RequestMemoryRestore(contents,"service",true);
                    reused = true;
                    return false;
                  }
                }
              }
              return true;
            });
        if (reused && restoration.FindBool("ok")==false) {
          Send(std::move(callback),std::move(restoration));return;
        }
        if (reused) {
          Send(std::move(callback), base::DictValue()
                                        .Set("ok", true)
                                        .Set("containerId", id)
                                        .Set("service", service)
                                        .Set("requestedUrl", url)
                                        .Set("restoration",std::move(restoration))
                                        .Set("navigation", "reused"));
          return;
        }
      }
      const auto route = ResolveUrlRouting(profile_, GURL(url), id);
      if (!route.empty() && (!route.FindBool("available").value_or(false) ||
          *route.FindString("containerId") != id)) {
        Send(std::move(callback), Error("URL_CONTAINER_CONFLICT"));
        return;
      }
      auto params = target_window
                        ? NavigateParams(target_window->get(), GURL(url),
                                         ui::PAGE_TRANSITION_TYPED)
                        : NavigateParams(profile_, GURL(url),
                                         ui::PAGE_TRANSITION_FROM_API);
      params.disposition = background
                               ? WindowOpenDisposition::NEW_BACKGROUND_TAB
                               : WindowOpenDisposition::NEW_FOREGROUND_TAB;
      params.storage_partition_config = content::StoragePartitionConfig::Create(
          profile_, containers::kContainersStoragePartitionDomain, id, false);
      auto navigation = Navigate(&params);
      if (!params.navigated_or_inserted_contents ||
          containers::GetContainerIdForWebContents(
              params.navigated_or_inserted_contents) != id) {
        Send(std::move(callback), Error("CONTAINER_NAVIGATION_FAILED"));
        return;
      }
      if (!background && (service.empty() || service == "home" ||
                          service == "qianniu") &&
          !request.Find("businessOperation") &&
          CanOpenSellerLogin(profile_, id, url) && !LoginInProgress(id)) {
        seller_opens_[id] = std::make_unique<SellerOpen>(
            params.navigated_or_inserted_contents, id, url,
            base::BindOnce(&ShopService::Submitted, weak_.GetWeakPtr(), id));
      } else if ((platform_id == "custom" && IsMaterialLogin(GURL(url))) ||
                 (!background && platform_id == kWangdiantongPlatform &&
                  url == kWangdiantongLoginUrl && (service.empty() || service == "home"))) {
        VLOG(1) << "Homepage sign-in: observing account tab";
        static constexpr char kMaterialLoginKey[] = "ecom.materialLogin";
        content::WebContents* contents = params.navigated_or_inserted_contents;
        if (LoginInProgress(id)) {
          MaybeSelectShopHomepageLogin(navigation.get());
        } else {
          if (platform_id != kWangdiantongPlatform || auto_wdt) {
            homepage_logins_[id] = {contents->GetWeakPtr(),
                                    base::TimeTicks::Now() + base::Seconds(60)};
          }
          contents->SetUserData(
              kMaterialLoginKey, std::make_unique<AccountLoginObserver>(
                                     contents, GURL(url), id));
        }
      } else {
        MaybeSelectShopHomepageLogin(navigation.get());
      }
      Send(std::move(callback), base::DictValue()
                                    .Set("ok", true)
                                    .Set("containerId", id)
                                    .Set("service", service)
                                    .Set("requestedUrl", url)
                                    .Set("navigation", "started"));
      return;
    }
    const auto* shop = Metadata().FindDict(id);
    if ((method == "shops.verify" && !SupportsVerification(*shop)) ||
        (method == "shops.confirm" && Field(*shop, "platform") != "taobao")) {
      Send(std::move(callback), Error("PLATFORM_VERIFICATION_UNAVAILABLE"));
      return;
    }
    if (method == "shops.confirm") {
      const auto* old = Metadata().FindDict(id);
      const auto* candidate = old->FindDict("candidate");
      if (!candidate ||
          Field(*candidate, "shopId") != Field(request, "shopId") ||
          Field(*candidate, "candidateId") != Field(request, "candidateId")) {
        Send(std::move(callback), Error("STALE_IDENTITY_CANDIDATE"));
        return;
      }
      int64_t verified_at = 0;
      if (!base::StringToInt64(Field(*candidate, "verifiedAt"), &verified_at) ||
          base::Time::Now().ToTimeT() - verified_at > 300) {
        Send(std::move(callback), Error("STALE_IDENTITY_CANDIDATE"));
        return;
      }
      auto updated = old->Clone();
      auto identity = candidate->Clone();
      identity.Remove("candidateId");
      updated.Set("identity", std::move(identity));
      updated.Remove("candidate");
      updated.Set("state", "ready");
      Store(id, std::move(updated));
      Send(std::move(callback), List());
      return;
    }
    if (method == "shops.verify") {
      auto& checks = login_checks_[id];
      checks.push_back(std::move(callback));
      if (checks.size() == 1) {
        VerifySession(id, base::TimeTicks::Now() + base::Seconds(25));
      }
      return;
    }
    Send(std::move(callback), Error("UNSUPPORTED_COMMAND"));
  }

  bool ApiRead(const std::string& id, const std::string& container,
               const GURL& origin, bool create, std::string_view outcome,
               const GURL* challenge) {
    if (create) {
      PruneClosedTasks();
      if (tasks_.contains(id)) {
        return false;
      }
      OpenTask(id, base::DictValue().Set("containerId", container)
                                    .Set("url", origin.spec()),
               false, false, true);
    }
    auto it = tasks_.find(id);
    if (it == tasks_.end()) {
      return false;
    }
    auto& task = it->second;
    if (!task.api_only || task.control != TaskControl::kAgent ||
        task.container_id != container || task.initial_url != origin) {
      return false;
    }
    if (outcome.starts_with("waiting|")) {
      // Keep the original ID, timestamps and container through the handoff.
      const auto routing = ResolveUrlRouting(profile_, origin, container);
      std::string error;
      if (!containers::GetContainerFromPrefs(*profile_->GetPrefs(), container) ||
          (!routing.empty() && (!routing.FindBool("available").value_or(false) ||
                                Field(routing, "containerId") != container)) ||
          !AttachTaskPage(task, error)) {
        UpdateRead(task, "failed|TASK_OPEN_FAILED");
        return false;
      }
      task.api_only = false;
      UpdateRead(task, outcome);
      if (challenge && challenge->is_valid()) {
        task.page->GetController().LoadURL(*challenge, content::Referrer(),
                                            ui::PAGE_TRANSITION_FROM_API, {});
      }
      return true;
    }
    UpdateRead(task, outcome);
    return true;
  }

  content::WebContents* ReadPage(const std::string& id, const std::string& container,
                                 const GURL& url, bool create, std::string_view outcome) {
    if (create) {
      PruneClosedTasks();
      if (tasks_.contains(id)) return nullptr;
      OpenTask(id, base::DictValue().Set("containerId", container).Set("url", url.spec()), false, true);
    }
    auto it = tasks_.find(id);
    if (it == tasks_.end()) return nullptr;
    auto& task = it->second;
    if (!task.read_page || task.read_page.get() != task.page.get() ||
        task.container_id != container || task.initial_url != url ||
        task.control != TaskControl::kAgent || !TaskTabMatches(task)) return nullptr;
    auto* page = task.page.get();
    UpdateRead(task, outcome);
    return page;
  }

  NativeRead* ResearchReader(const std::string& id, const std::string& container,
                             const GURL& url, bool create, std::string_view step) {
    if (create) {
      PruneClosedTasks();
      if (tasks_.contains(id)) return nullptr;
      OpenTask(id, base::DictValue().Set("containerId", container).Set("url", url.spec()), true);
    }
    auto it = tasks_.find(id);
    if (it == tasks_.end()) return nullptr;
    auto& task = it->second;
    if (!task.research || task.research->web_contents() != task.page.get() ||
        task.container_id != container || task.initial_url != url ||
        task.control != TaskControl::kAgent || !TaskTabMatches(task) ||
        task.busy || task.query) return nullptr;
    task.last_activity = base::TimeTicks::Now();
    if (step != "reading") {
      task.query_step = step == "loading" ? "小红书 · 加载页面"
                        : step == "auth" ? "小红书 · 检查登录"
                        : step == "note-data" ? "小红书 · 读取笔记"
                        : step.starts_with("note-") ? "小红书 · 读取评论"
                        : step.starts_with("search-") ? "小红书 · 读取搜索结果"
                        : "小红书 · 等待页面响应";
    }
    return task.research.get();
  }

  void RunTask(const base::DictValue& request, TaskReply reply, content::WebContents* panel) {
    const bool from_panel = panel != nullptr;
    if (!profile_ || !profile_->IsRegularProfile() ||
        !base::FeatureList::IsEnabled(containers::features::kContainers) ||
        !profile_->GetPrefs()->GetBoolean(
            containers::prefs::kContainersEnabled)) {
      std::move(reply).Run(TaskError("CONTAINERS_UNAVAILABLE"));
      return;
    }
    const auto method = Field(request, "method");
    PruneClosedTasks();
    if (!from_panel && method == "task.input-state") {
      auto host = content::DevToolsAgentHost::GetForId(Field(request, "targetId"));
      auto* page = host ? host->GetWebContents() : nullptr;
      auto* tab = page ? tabs::TabInterface::MaybeGetFromContents(page) : nullptr;
      if (!tab || page->GetBrowserContext() != profile_ ||
          !tab->GetBrowserWindowInterface()) {
        std::move(reply).Run(TaskError("TASK_TAB_UNAVAILABLE"));
        return;
      }
      auto state = base::DictValue()
          .Set("ok", true)
          .Set("targetId", host->GetId())
          .Set("tabId", TaskTabId(page))
          .Set("containerId", containers::GetContainerIdForWebContents(page))
          .Set("windowId", tab->GetBrowserWindowInterface()->GetSessionID().id())
          .Set("yieldMs", Remaining(page))
          .Set("inputRevision", ActivityFor(page).revision());
      for (const auto& [owner, candidate] : tasks_) {
        if (FindTaskTab(candidate, TaskTabId(page)) == page) {
          state.Set("taskId", owner);
          state.Set("agentControlled", candidate.control == TaskControl::kAgent &&
                       !candidate.busy && candidate.page.get() == page);
          break;
        }
      }
      std::move(reply).Run(std::move(state));
      return;
    }
    if (method == "task.input-delays") {
      if (!ReadDelays(request)) {
        std::move(reply).Run(TaskError("INVALID_ARGUMENT"));
        return;
      }
      profile_->GetPrefs()->SetDict(containers::prefs::kTaskInputDelays, Delays());
      std::move(reply).Run(base::DictValue().Set("ok", true).Set("inputDelays", Delays()));
      return;
    }
    if (method == "task.list") {
      std::move(reply).Run(ListTasks(request.FindBool("includeFailed").value_or(false)));
      return;
    }
    const auto id = Field(request, "taskId");
    if (!base::Uuid::ParseLowercase(id).is_valid()) {
      std::move(reply).Run(TaskError("INVALID_ARGUMENT"));
      return;
    }
    if (method == "task.open") {
      std::move(reply).Run(OpenTask(id, request));
      return;
    }
    auto found = tasks_.find(id);
    if (found == tasks_.end()) {
      std::move(reply).Run(TaskError("TASK_NOT_FOUND"));
      return;
    }
    auto& task = found->second;
    if (task.page && !TaskTabMatches(task)) {
      std::move(reply).Run(TaskError("TASK_CONTAINER_MISMATCH"));
      return;
    }
    const auto* expected = request.FindString("expectedState");
    if (expected && *expected != PanelState(task)) {
      std::move(reply).Run(TaskError("TASK_STATE_CHANGED"));
      return;
    }
    if (from_panel && method == "task.unembed") {
      if (task.presentation && task.presentation->BelongsTo(panel)) {
        task.presentation.reset();
      }
      std::move(reply).Run(base::DictValue().Set("ok", true));
      return;
    }
    if (from_panel && method == "task.embed") {
      if (task.control != TaskControl::kHuman || !TaskTabMatches(task) ||
          request.FindInt("tabId") != task.tab_id || !EmbedTask(task, panel, request)) {
        std::move(reply).Run(TaskError("TASK_TAB_UNAVAILABLE"));
        return;
      }
      std::move(reply).Run(base::DictValue().Set("ok", true));
      return;
    }
    if (method == "task.preview" && from_panel) {
      PreviewTask(task, request, std::move(reply));
      return;
    }
    if (method == "task.status") {
      std::move(reply).Run(TaskReceipt(id, task));
      return;
    }
    if (task.api_only && !IsTerminal(task.control)) {
      std::move(reply).Run(TaskError("TASK_BUSY"));
      return;
    }
    // Status, list and preview are observations, never keep-alives.
    if (!from_panel && task.control == TaskControl::kAgent &&
        (method == "task.heartbeat" || method == "task.frames" ||
         method == "task.select" || method == "task.dialog-respond" ||
         method == "task.session-login" || method == "task.taobao-page" ||
         method == "task.snapshot" || method == "task.click" ||
         method == "task.fill" || method == "task.query" ||
         method == "task.wait")) {
      task.last_activity = base::TimeTicks::Now();
      if (method == "task.heartbeat") {
        std::move(reply).Run(TaskReceipt(id, task));
        return;
      }
    }
    if (method == "task.dialog-respond" || method == "task.dialog-takeover") {
      if (!from_panel && method == "task.dialog-respond" &&
          Remaining(task.page.get()) > 0) {
        std::move(reply).Run(TaskError("TASK_YIELDING"));
        return;
      }
      RespondToTaskDialog(id, task, request, from_panel, std::move(reply));
      return;
    }
    if (request.contains("frameId") && method != "task.snapshot" &&
        method != "task.click" && method != "task.fill") {
      std::move(reply).Run(TaskError("INVALID_ARGUMENT"));
      return;
    }
    if (method == "task.frames") {
      auto* main = TaskMainFrame(task);
      if (!main) {
        std::move(reply).Run(TaskError("TASK_PAGE_NOT_READY"));
        return;
      }
      if (!url::Origin::Create(task.page_url)
               .IsSameOriginWith(main->GetLastCommittedOrigin())) {
        std::move(reply).Run(TaskError("TASK_ORIGIN_CHANGED"));
        return;
      }
      std::move(reply).Run(TaskFrames(id, task, *main));
      return;
    }
    const auto tab_id = request.FindInt("tabId");
    if (request.contains("tabId") && (!tab_id || *tab_id < 0)) {
      std::move(reply).Run(TaskError("INVALID_ARGUMENT"));
      return;
    }
    auto* requested_page = tab_id ? FindTaskTab(task, *tab_id) : task.page.get();
    if (tab_id && !requested_page) {
      std::move(reply).Run(TaskError("TASK_TAB_UNAVAILABLE"));
      return;
    }
    if (!from_panel && requested_page &&
        (method == "task.click" || method == "task.fill" ||
         method == "task.close" || method == "task.session-login" ||
         method == "task.taobao-page" || method == "task.query") &&
        Remaining(requested_page) > 0) {
      std::move(reply).Run(TaskError("TASK_YIELDING"));
      return;
    }
    if (task.presentation && task.presentation->attached() &&
        (method == "task.show" || method == "task.handoff")) {
      std::move(reply).Run(TaskError("TASK_HUMAN_CONTROL"));
      return;
    }
    if (method == "task.show") {
      if (!requested_page || !ShowTaskTab(task, requested_page)) {
        std::move(reply).Run(TaskError("TASK_TAB_UNAVAILABLE"));
        return;
      }
      // A user opening the finished window owns its remaining tabs. Preserve
      // the terminal result and never grant the agent control again.
      if (from_panel && task.control == TaskControl::kCompleted) {
        task.retained_by_user = true;
      }
      std::move(reply).Run(TaskReceipt(id, task).Set("tabActivated", true));
      return;
    }
    const auto pending_dialog = std::ranges::any_of(
        task.dialogs, [](const auto& item) { return !!item.second.callback; });
    if (pending_dialog && method != "task.close" &&
        !(method == "task.handoff" &&
          request.FindBool("deferActivation").value_or(false))) {
      std::move(reply).Run(TaskError("TASK_DIALOG_PENDING"));
      return;
    }
    if (pending_dialog && method == "task.handoff") {
      if (task.control != TaskControl::kHuman) {
        SetTaskControl(task, TaskControl::kWaiting);
      }
      std::move(reply).Run(TaskReceipt(id, task).Set("tabActivated", false));
      return;
    }
    if (task.busy) {
      std::move(reply).Run(TaskError("TASK_BUSY"));
      return;
    }
    if (task.query && method != "task.handoff") {
      std::move(reply).Run(TaskError("TASK_BUSY"));
      return;
    }
    if (from_panel && method == "task.stop") {
      if (!expected || !tab_id || *tab_id != task.tab_id || !TaskTabMatches(task)) {
        std::move(reply).Run(TaskError("TASK_STATE_CHANGED"));
        return;
      }
      std::vector<base::WeakPtr<content::WebContents>> pages{task.page};
      for (const auto& member : task.other_tabs) {
        if (member.page && FindTaskTab(task, TaskTabId(member.page.get()))) {
          pages.push_back(member.page);
        }
      }
      if (!IsTerminal(task.control)) {
        task.failure_reason = "Stopped by user";
        EndTask(task, TaskControl::kFailed);
      }
      auto receipt = TaskReceipt(id, task);
      for (auto& page : pages) {
        if (page) {
          page->ClosePage();
        }
      }
      std::move(reply).Run(std::move(receipt));
      return;
    }
    if (method == "task.close" && (task.retained_by_user ||
        (task.shared_window && requested_page && task.window &&
         task.window->GetTabStripModel()->GetActiveWebContents() == requested_page))) {
      std::move(reply).Run(TaskError("TASK_HUMAN_CONTROL"));
      return;
    }
    if (method == "task.close" && requested_page &&
        (IsTerminal(task.control) || task.control == TaskControl::kAgent)) {
      auto receipt = TaskReceipt(id, task).Set("state", "close-requested");
      if (requested_page == task.page.get()) {
        task.snapshot_id.clear();
      }
      requested_page->ClosePage();
      std::move(reply).Run(std::move(receipt));
      return;
    }
    if (IsTerminal(task.control)) {
      const bool completed = task.control == TaskControl::kCompleted;
      const bool repeated = completed
          ? method == "task.finish"
          : method == "task.fail" && Field(request, "reason") == task.failure_reason;
      std::move(reply).Run(repeated ? TaskReceipt(id, task)
                                    : TaskError(completed ? "TASK_COMPLETED"
                                                          : "TASK_FAILED"));
      return;
    }
    if (method == "task.handoff") {
      const bool defer = request.FindBool("deferActivation").value_or(false);
      if (tab_id && *tab_id != task.tab_id) {
        if (task.query || task.control == TaskControl::kHuman) {
          std::move(reply).Run(TaskError(task.query ? "TASK_BUSY" : "TASK_HUMAN_CONTROL"));
          return;
        }
        SelectTaskTab(task, *tab_id);
      }
      const bool embedded = !task.shared_window && panel &&
                            request.FindBool("inline").value_or(false);
      if (!embedded && task.control != TaskControl::kHuman) {
        SetTaskControl(task, TaskControl::kWaiting);
      }
      task.snapshot_id.clear();
      const bool shown = !embedded && !defer && ShowTaskTab(task, task.page.get());
      if (embedded && (!expected || !tab_id || !TaskTabMatches(task) ||
                       !EmbedTask(task, panel, request))) {
        std::move(reply).Run(TaskError("TASK_TAB_UNAVAILABLE"));
        return;
      }
      if (shown || embedded) {
        SetTaskControl(task, TaskControl::kHuman);
      }
      if (task.query) {
        FinishTaskQuery(id, task, base::DictValue().Set("outcome", "interrupted"));
      }
      auto receipt = TaskReceipt(id, task);
      if (embedded) {
        receipt.Set("embedded", true);
      }
      std::move(reply).Run(std::move(receipt).Set("tabActivated", shown));
      return;
    }
    if (method == "task.resume") {
      if (task.control == TaskControl::kAgent) {
        std::move(reply).Run(TaskError("TASK_HANDOFF_REQUIRED"));
        return;
      }
      if (!task.shared_window && task.window && task.window->GetWindow()) {
        task.window->GetWindow()->Hide();
      }
      SetTaskControl(task, TaskControl::kAgent);
      if (task.query_status == "login-required" || task.query_status == "interrupted") {
        task.query_status = "resumed";
      }
      if (task.wait_status == "login-required" ||
          task.wait_status == "interrupted") {
        task.wait_status = "resumed";
      }
      std::move(reply).Run(TaskReceipt(id, task));
      return;
    }
    if (task.control != TaskControl::kAgent) {
      std::move(reply).Run(TaskError("TASK_HUMAN_CONTROL"));
      return;
    }
    if (method == "task.select") {
      if (!tab_id) {
        std::move(reply).Run(TaskError("INVALID_ARGUMENT"));
        return;
      }
      SelectTaskTab(task, *tab_id);
      std::move(reply).Run(TaskReceipt(id, task));
      return;
    }
    if (method == "task.finish" || method == "task.fail") {
      const bool failed = method == "task.fail";
      if (failed) {
        const auto reason = Field(request, "reason");
        if (reason.empty() || reason.size() > 240 ||
            std::ranges::any_of(reason, [](unsigned char ch) {
              return ch < 0x20 || ch == 0x7f;
            }) ||
            base::TrimWhitespaceASCII(reason, base::TRIM_ALL).empty()) {
          std::move(reply).Run(TaskError("INVALID_TASK_FAILURE"));
          return;
        }
        task.failure_reason = reason;
      }
      EndTask(task, failed ? TaskControl::kFailed : TaskControl::kCompleted);
      auto receipt = TaskReceipt(id, task);
      TrimTerminalTasks();
      SaveTerminalHistory();
      std::move(reply).Run(std::move(receipt));
      return;
    }
    if ((method == "task.session-login" || method == "task.dev-buyer-login" ||
         method == "task.dev-seller-login") &&
        !from_panel) {
      ProbeTaskLogin(id, task, request, std::move(reply));
      return;
    }
    if (method == "task.taobao-page") {
      ReadTaobaoTaskPage(id, task, request, std::move(reply));
      return;
    }
    if (method == "task.snapshot" || method == "task.click" ||
        method == "task.fill" || method == "task.query" ||
        method == "task.wait") {
      ExecuteTask(id, task, request, method.substr(5), std::move(reply));
      return;
    }
    std::move(reply).Run(TaskError("UNSUPPORTED_COMMAND"));
  }

  ShopTaskPopup PreparePopup(content::WebContents* source,
                             content::WebContents* popup,
                             const GURL& target_url) {
    for (auto& [id, task] : tasks_) {
      if (IsTerminal(task.control) ||
          (task.page.get() != source &&
           !std::ranges::any_of(task.other_tabs, [source](const auto& member) {
             return member.page.get() == source;
           }))) {
        continue;
      }
      std::erase_if(task.other_tabs, [](const auto& member) {
        return !member.page;
      });
      const auto& config = popup->GetSiteInstance()
                               ->GetSecurityPrincipal()
                               .GetStoragePartitionConfig();
      const GURL url = target_url.is_empty() || target_url.IsAboutBlank()
                           ? source->GetLastCommittedURL()
                           : target_url;
      const bool loopback = url.SchemeIs("http") && url.host() == "127.0.0.1";
      if (!InAgentWindow(task, source) || popup->GetBrowserContext() != profile_ ||
          containers::GetContainerIdFromStoragePartitionConfig(config) !=
              task.container_id ||
          task.other_tabs.size() + 1 >= kTaskTabLimit ||
          (!url.SchemeIs("https") && !loopback) ||
          url.has_username() || url.has_password()) {
        return ShopTaskPopup::kBlocked;
      }
      PinUrlRoutingPage(popup);
      task.other_tabs.push_back({popup->GetWeakPtr(), url, ProtectMemoryPageTask(popup)});
      task.updated_at = base::Time::Now();
      return ShopTaskPopup::kBackground;
    }
    return ShopTaskPopup::kUnmanaged;
  }

  TaskIndicator Indicator(content::WebContents* page) const {
    for (const auto& [id, task] : tasks_) {
      if (IsTerminal(task.control) || FindTaskTab(task, TaskTabId(page)) != page) {
        continue;
      }
      if (task.control == TaskControl::kWaiting) return TaskIndicator::kWaiting;
      if (task.control == TaskControl::kHuman) return TaskIndicator::kHuman;
      return Remaining(page) ? TaskIndicator::kYielding : TaskIndicator::kRunning;
    }
    return TaskIndicator::kNone;
  }

  bool HasLiveTaskWindow(BrowserWindowInterface* window) const {
    return std::ranges::any_of(tasks_, [&](const auto& entry) {
      const auto& task = entry.second;
      return !task.shared_window && task.window.get() == window && !IsTerminal(task.control) &&
             TaskTabMatches(task);
    });
  }

  int ActiveTaskCount() const {
    return std::ranges::count_if(tasks_, [this](const auto& entry) {
      const auto& task = entry.second;
      return !IsTerminal(task.control) && TaskTabMatches(task);
    });
  }

 private:
  enum class TaskControl { kAgent, kWaiting, kHuman, kCompleted, kFailed };

  static bool IsTerminal(TaskControl control) {
    return control == TaskControl::kCompleted || control == TaskControl::kFailed;
  }

  struct QueryWait {
    std::string id;
    content::WeakDocumentPtr document;
    GURL url;
    base::DictValue condition;
    TaskReply reply;
    base::OneShotTimer deadline;
  };

  struct TaskTab {
    base::WeakPtr<content::WebContents> page;
    GURL initial_url;
    base::ScopedClosureRunner keep_awake;
  };

  struct TaskDialog {
    std::string id;
    content::JavaScriptDialogType type = content::JAVASCRIPT_DIALOG_TYPE_ALERT;
    std::string message;
    std::string origin;
    content::WeakDocumentPtr document;
    std::u16string default_prompt;
    std::string status;
    DialogClosedCallback callback;
  };

  struct PageTask {
    std::unique_ptr<TaskPanelView> presentation;
    std::optional<int> shared_window;
    base::WeakPtr<BrowserWindowInterface> window;
    base::WeakPtr<content::WebContents> page;
    GURL page_url;
    std::string container_id;
    std::string shop_name;
    GURL initial_url;
    std::string target_id;
    int tab_id = -1;
    base::ScopedClosureRunner keep_awake;
    base::Time created_at = base::Time::Now();
    base::Time updated_at = created_at;
    base::TimeTicks last_activity = base::TimeTicks::Now();
    bool retained_by_user = false;
    std::string finished_title;
    std::string failure_reason;
    std::string snapshot_id;
    std::string followed_taobao_shop_id;
    std::unique_ptr<TaobaoShopNavigation> taobao_shop_navigation;
    content::WeakDocumentPtr snapshot_document;
    content::WeakDocumentPtr snapshot_main_document;
    std::optional<int> snapshot_frame_id;
    std::optional<int> frame_id;
    std::string frame_origin;
    std::string frame_status;
    base::WeakPtr<content::WebContents> read_page;
    std::unique_ptr<NativeRead> research;
    std::string query_step;
    std::string query_status;
    std::string wait_status;
    std::string click_status;
    std::unique_ptr<QueryWait> query;
    TaskReply script_reply;
    TaskControl control = TaskControl::kAgent;
    bool busy = false;
    bool account_clicked = false;
    bool session_login = false;
    bool switched_account_mode = false;
    bool merchant_terms_clicked = false;
    bool login_dispatched = false;
    base::TimeTicks login_verified_at;
    bool agreement_dispatched = false;
    content::WeakDocumentPtr login_document;
    bool api_only = false;
    bool archived = false;
    bool downloads_truncated = false;
    std::vector<TaskTab> other_tabs;
    base::ListValue downloads;
    std::map<int, TaskDialog> dialogs;
  };

  struct ActivityData : public base::SupportsUserData::Data {
    InputYield activity;
  };
  bool ReadDelays(const base::DictValue& values) {
    const auto move = values.FindInt("motionMs");
    const auto edit = values.FindInt("interactionMs");
    const auto leave = values.FindInt("leaveMs");
    if (!move || !edit || !leave || *leave < 100 || *move < *leave ||
        *edit < *move || *edit > 30000) {
      return false;
    }
    motion_ms_ = *move;
    interaction_ms_ = *edit;
    leave_ms_ = *leave;
    return true;
  }
  base::DictValue Delays() const {
    return base::DictValue().Set("motionMs", motion_ms_)
                            .Set("interactionMs", interaction_ms_)
                            .Set("leaveMs", leave_ms_);
  }
  static InputYield& ActivityFor(content::WebContents* page) {
    static constexpr char key[] = "ecom.input-yield";
    if (!page->GetUserData(key)) {
      page->SetUserData(key, std::make_unique<ActivityData>());
    }
    return static_cast<ActivityData*>(page->GetUserData(key))->activity;
  }
  static int64_t NowMs() {
    return base::TimeTicks::Now().since_origin().InMilliseconds();
  }
  static int Remaining(content::WebContents* page) {
    return page ? ActivityFor(page).Remaining(NowMs()) : 0;
  }

  // Only native application events reach the monitor. Renderer JavaScript and
  // CDP input do not move the OS pointer or renew a human activity lease.
  void OnEvent(const ui::Event& event) override {
    if (!profile_ || !input_monitor_) {
      return;
    }
    ForEachCurrentBrowserWindowInterfaceOrderedByActivation(
        [&](BrowserWindowInterface* browser) {
          if (browser->GetProfile() != profile_ || !browser->IsActive() ||
              !browser->GetWindow() || !browser->GetTabStripModel()) {
            return true;
          }
          auto* page = browser->GetTabStripModel()->GetActiveWebContents();
          if (!page || (!event.IsKeyEvent() &&
                        !browser->GetWindow()->GetBounds().Contains(
                            input_monitor_->GetLastMouseLocation()))) {
            return false;
          }
          if (interacting_ && interacting_.get() != page) {
            ActivityFor(interacting_.get()).Leave(NowMs(), leave_ms_);
          }
          interacting_ = page->GetWeakPtr();
          const bool strong = event.type() != ui::EventType::kMouseMoved;
          const bool invalidate = event.type() == ui::EventType::kMousePressed ||
                                  event.type() == ui::EventType::kKeyPressed ||
                                  event.type() == ui::EventType::kTouchPressed;
          ActivityFor(page).Activity(NowMs(), strong, motion_ms_, interaction_ms_, invalidate);
          keyboard_activity_ = event.IsKeyEvent();
          if (invalidate) {
            for (auto& [id, task] : tasks_) {
              if (task.page.get() == page) {
                task.snapshot_id.clear();
              }
            }
          }
          if (!leave_timer_.IsRunning()) {
            leave_timer_.Start(FROM_HERE, base::Milliseconds(100), this,
                               &ShopService::CheckDeparture);
          }
          return false;
        });
  }

  void CheckDeparture() {
    auto* page = interacting_.get();
    if (Remaining(page)) {
      auto* tab = tabs::TabInterface::MaybeGetFromContents(page);
      auto* browser = tab ? tab->GetBrowserWindowInterface() : nullptr;
      if (browser && browser->IsActive() && browser->GetTabStripModel() &&
          browser->GetTabStripModel()->GetActiveWebContents() == page &&
          browser->GetWindow() && (keyboard_activity_ ||
          browser->GetWindow()->GetBounds().Contains(
              input_monitor_->GetLastMouseLocation()))) {
        return;
      }
      ActivityFor(page).Leave(NowMs(), leave_ms_);
    }
    interacting_.reset();
    leave_timer_.Stop();
  }

  static content::JavaScriptDialogManager* NativeDialogs(
      content::WebContents* page) {
    return javascript_dialogs::TabModalDialogManager::FromWebContents(page);
  }

  PageTask* FindDialogTask(content::WebContents* page,
                           std::string* task_id = nullptr) {
    if (!page || page->GetBrowserContext() != profile_) {
      return nullptr;
    }
    const int tab_id = TaskTabId(page);
    if (tab_id < 0) {
      return nullptr;
    }
    for (auto& [id, task] : tasks_) {
      if (FindTaskTab(task, tab_id) == page && !IsTerminal(task.control)) {
        if (task_id) {
          *task_id = id;
        }
        return &task;
      }
    }
    return nullptr;
  }

  static const char* DialogType(content::JavaScriptDialogType type) {
    switch (type) {
      case content::JAVASCRIPT_DIALOG_TYPE_ALERT:
        return "alert";
      case content::JAVASCRIPT_DIALOG_TYPE_CONFIRM:
        return "confirm";
      case content::JAVASCRIPT_DIALOG_TYPE_PROMPT:
        return "prompt";
    }
  }

  static base::ListValue TaskDialogs(const PageTask& task) {
    base::ListValue list;
    for (const auto& [tab_id, dialog] : task.dialogs) {
      list.Append(base::DictValue()
                      .Set("dialogId", dialog.id)
                      .Set("tabId", tab_id)
                      .Set("type", DialogType(dialog.type))
                      .Set("origin", dialog.origin)
                      .Set("message", dialog.message)
                      .Set("status", dialog.status));
    }
    return list;
  }

  static DialogClosedCallback SettleDialog(PageTask& task,
                                            TaskDialog& dialog,
                                            std::string status) {
    dialog.status = std::move(status);
    dialog.default_prompt.clear();
    task.snapshot_id.clear();
    task.updated_at = base::Time::Now();
    return std::move(dialog.callback);
  }

  void ExpireDialog(const std::string& task_id,
                     int tab_id,
                     const std::string& dialog_id) {
    auto task = tasks_.find(task_id);
    if (task == tasks_.end()) {
      return;
    }
    auto found = task->second.dialogs.find(tab_id);
    if (found != task->second.dialogs.end() &&
        found->second.id == dialog_id && found->second.callback) {
      auto callback = SettleDialog(task->second, found->second, "timed-out");
      std::move(callback).Run(false, {});
    }
  }

  void RespondToTaskDialog(const std::string& id,
                           PageTask& task,
                           const base::DictValue& request,
                           bool from_panel,
                           TaskReply reply) {
    const auto dialog_id = Field(request, "dialogId");
    if (!base::Uuid::ParseLowercase(dialog_id).is_valid()) {
      std::move(reply).Run(TaskError("INVALID_ARGUMENT"));
      return;
    }
    auto found = std::ranges::find_if(task.dialogs, [&](const auto& item) {
      return item.second.id == dialog_id && item.second.callback;
    });
    if (found == task.dialogs.end()) {
      std::move(reply).Run(TaskError("TASK_DIALOG_UNAVAILABLE"));
      return;
    }
    auto& dialog = found->second;
    auto* frame = dialog.document.AsRenderFrameHostIfValid();
    const auto* page = FindTaskTab(task, found->first);
    if (!page || !frame || !frame->IsActive() ||
        content::WebContents::FromRenderFrameHost(frame) != page) {
      auto callback = SettleDialog(task, dialog, "closed");
      std::move(callback).Run(false, {});
      std::move(reply).Run(TaskError("TASK_DIALOG_UNAVAILABLE"));
      return;
    }
    if (Field(request, "method") == "task.dialog-takeover") {
      if (!from_panel) {
        std::move(reply).Run(TaskError("TASK_HUMAN_CONTROL"));
        return;
      }
      SetTaskControl(task, TaskControl::kHuman);
      task.snapshot_id.clear();
      std::move(reply).Run(TaskReceipt(id, task));
      return;
    }
    if (from_panel ? task.control != TaskControl::kHuman
                   : task.control != TaskControl::kAgent) {
      std::move(reply).Run(TaskError("TASK_HUMAN_CONTROL"));
      return;
    }
    const auto decision = Field(request, "decision");
    const auto* value = request.FindString("promptText");
    const bool accept = decision == "accept";
    if ((!accept && decision != "dismiss") ||
        (request.contains("promptText") &&
         (!value || value->size() > 1024 || !accept ||
          dialog.type != content::JAVASCRIPT_DIALOG_TYPE_PROMPT))) {
      std::move(reply).Run(TaskError("INVALID_ARGUMENT"));
      return;
    }
    const auto text = accept
                          ? value ? base::UTF8ToUTF16(*value)
                                  : dialog.default_prompt
                          : std::u16string();
    auto callback =
        SettleDialog(task, dialog, accept ? "accepted" : "dismissed");
    auto receipt = TaskReceipt(id, task);
    std::move(callback).Run(accept, text);
    std::move(reply).Run(std::move(receipt));
  }

  static void UpdateDownloadRecord(base::DictValue& record,
                                   const download::DownloadItem& item) {
    const char* status = "in-progress";
    const auto state = item.GetState();
    if (state == download::DownloadItem::COMPLETE) {
      status = "completed";
    } else if (state == download::DownloadItem::CANCELLED ||
               state == download::DownloadItem::INTERRUPTED) {
      status = "failed";
    } else if (item.IsDangerous() || item.IsInsecure()) {
      status = "needs-review";
    } else if (item.IsPaused()) {
      status = "paused";
    }
    const auto total = item.GetTotalBytes();
    record.Set("status", status);
    record.Set("filename", base::UTF16ToUTF8(
                               item.GetFileNameToReportUser().BaseName().LossyDisplayName()));
    record.Set("receivedBytes", static_cast<double>(item.GetReceivedBytes()));
    record.Set("totalBytes", total > 0 ? base::Value(static_cast<double>(total))
                                       : base::Value());
    std::string reason;
    if (state == download::DownloadItem::CANCELLED) {
      reason = "CANCELLED";
    } else if (state == download::DownloadItem::INTERRUPTED) {
      reason = download::DownloadInterruptReasonToString(item.GetLastReason());
    }
    record.Set("interruptReason", reason);
  }

  const char* PanelState(const PageTask& task) {
    switch (task.control) {
      case TaskControl::kAgent:
        return "running";
      case TaskControl::kWaiting:
        return "waiting";
      case TaskControl::kHuman:
        return "human";
      case TaskControl::kCompleted:
        return "completed";
      case TaskControl::kFailed:
        return "failed";
    }
  }

  void SetTaskControl(PageTask& task, TaskControl control) {
    if (control != TaskControl::kHuman) {
      task.presentation.reset();
    }
    task.control = control;
    task.last_activity = base::TimeTicks::Now();
    task.updated_at = base::Time::Now();
  }

  bool InAgentWindow(const PageTask& task, content::WebContents* page) const {
    auto* tab = page ? tabs::TabInterface::MaybeGetFromContents(page) : nullptr;
    return tab && task.window && !task.window->IsDeleteScheduled() &&
           tab->GetBrowserWindowInterface() == task.window.get();
  }

  bool TaskTabMatches(const PageTask& task) const {
    return InAgentWindow(task, task.page.get()) &&
           containers::GetContainerIdForWebContents(task.page.get()) ==
               task.container_id;
  }

  static int TaskTabId(content::WebContents* page) {
    const auto* tab = page ? tabs::TabInterface::MaybeGetFromContents(page) : nullptr;
    return tab ? tab->GetHandle().raw_value() : -1;
  }

  static content::RenderFrameHost* TaskMainFrame(const PageTask& task) {
    auto* main = task.page ? task.page->GetPrimaryMainFrame() : nullptr;
    if (!main || !main->IsRenderFrameLive() ||
        task.page->GetController().GetPendingEntry() ||
        main->GetLastCommittedOrigin().opaque()) {
      return nullptr;
    }
    return main;
  }

  static int TaskFrameId(content::RenderFrameHost& frame) {
    return frame.GetFrameTreeNodeId().value();
  }

  static bool IsTaskSubframe(content::RenderFrameHost& frame,
                             content::RenderFrameHost& main) {
    return frame.GetParent() && frame.GetMainFrame() == &main &&
           !frame.IsNestedWithinFencedFrame();
  }

  static const char* TaskFrameBlocker(content::RenderFrameHost& frame,
                                      content::RenderFrameHost& main) {
    if (!frame.IsActive() || !frame.IsRenderFrameLive()) {
      return "TASK_FRAME_NOT_READY";
    }
    if (frame.GetStoragePartition() != main.GetStoragePartition()) {
      return "TASK_FRAME_CONTAINER_MISMATCH";
    }
    if (frame.IsSandboxed(network::mojom::WebSandboxFlags::kScripts)) {
      return "TASK_FRAME_SANDBOXED";
    }
    const auto& origin = frame.GetLastCommittedOrigin();
    const auto& host = origin.host();
    if (origin.opaque() ||
        (origin.scheme() != "https" &&
         !(origin.scheme() == "http" &&
           (host == "127.0.0.1" || host == "localhost")))) {
      return "TASK_FRAME_UNSUPPORTED_ORIGIN";
    }
    return nullptr;
  }

  static content::RenderFrameHost* FindTaskFrame(
      content::RenderFrameHost& main, int frame_id) {
    content::RenderFrameHost* found = nullptr;
    using Iteration = content::RenderFrameHost::FrameIterationAction;
    main.ForEachRenderFrameHostWithAction([&](content::RenderFrameHost* frame) {
      if (frame != &main && !IsTaskSubframe(*frame, main)) {
        return Iteration::kSkipChildren;
      }
      if (frame != &main && TaskFrameId(*frame) == frame_id) {
        found = frame;
        return Iteration::kStop;
      }
      return Iteration::kContinue;
    });
    return found;
  }

  base::DictValue TaskFrames(const std::string& id,
                             const PageTask& task,
                             content::RenderFrameHost& main) {
    base::ListValue frames;
    bool truncated = false;
    using Iteration = content::RenderFrameHost::FrameIterationAction;
    main.ForEachRenderFrameHostWithAction([&](content::RenderFrameHost* frame) {
      if (frame == &main) {
        return Iteration::kContinue;
      }
      if (!IsTaskSubframe(*frame, main)) {
        return Iteration::kSkipChildren;
      }
      if (frames.size() >= kTaskFrameListLimit) {
        truncated = true;
        return Iteration::kStop;
      }
      const auto* blocker = TaskFrameBlocker(*frame, main);
      const auto& origin = frame->GetLastCommittedOrigin();
      auto parent_id = frame->GetParent() == &main
                           ? base::Value()
                           : base::Value(TaskFrameId(*frame->GetParent()));
      frames.Append(
          base::DictValue()
              .Set("frameId", TaskFrameId(*frame))
              .Set("parentFrameId", std::move(parent_id))
              .Set("name",
                   base::TruncateUTF8ToByteSize(frame->GetFrameName(), 240))
              .Set("origin", blocker ? std::string() : origin.Serialize())
              .Set("sameOrigin",
                   !blocker &&
                       origin.IsSameOriginWith(main.GetLastCommittedOrigin()))
              .Set("status", blocker ? blocker : "ready"));
      return Iteration::kContinue;
    });
    return TaskReceipt(id, task)
        .Set("frames", std::move(frames))
        .Set("framesTruncated", truncated);
  }

  static void SetTaskFrameStatus(PageTask& task, std::string status) {
    task.frame_status = std::move(status);
    task.updated_at = base::Time::Now();
  }

  content::WebContents* FindTaskTab(const PageTask& task, int id) const {
    if (id == task.tab_id && TaskTabMatches(task)) {
      return task.page.get();
    }
    for (const auto& member : task.other_tabs) {
      auto* page = member.page.get();
      if (InAgentWindow(task, page) && TaskTabId(page) == id &&
          containers::GetContainerIdForWebContents(page) == task.container_id) {
        return page;
      }
    }
    return nullptr;
  }

  void SelectTaskTab(PageTask& task, int id) {
    if (id == task.tab_id) {
      return;
    }
    auto* page = FindTaskTab(task, id);
    CHECK(page);
    auto member = std::ranges::find_if(task.other_tabs, [page](const auto& tab) {
      return tab.page.get() == page;
    });
    task.presentation.reset();
    std::swap(task.page, member->page);
    std::swap(task.page_url, member->initial_url);
    std::swap(task.keep_awake, member->keep_awake);
    task.tab_id = id;
    task.target_id = content::DevToolsAgentHost::GetOrCreateFor(page)->GetId();
    task.snapshot_id.clear();
    task.frame_id.reset();
    task.frame_origin.clear();
    task.frame_status.clear();
    task.updated_at = base::Time::Now();
    if (!member->page) {
      task.other_tabs.erase(member);
    }
  }

  base::ListValue TaskTabs(const PageTask& task) {
    auto tabs = base::ListValue();
    const auto append = [&](content::WebContents* page, bool selected) {
      const int id = TaskTabId(page);
      if (id < 0 || containers::GetContainerIdForWebContents(page) != task.container_id) {
        return;
      }
      const auto& title = page->GetTitle();
      tabs.Append(base::DictValue()
                      .Set("tabId", id)
                      .Set("targetId", content::DevToolsAgentHost::GetOrCreateFor(page)->GetId())
                      .Set("tabTitle", base::UTF16ToUTF8(title.substr(0, 256)))
                      .Set("selected", selected));
    };
    append(task.page.get(), true);
    for (const auto& member : task.other_tabs) {
      append(member.page.get(), false);
    }
    return tabs;
  }

  std::string TaskTabTitle(const PageTask& task) {
    if (IsTerminal(task.control)) {
      return task.finished_title;
    }
    if (!task.page) {
      return std::string(task.initial_url.host());
    }
    const auto& title = task.page->GetTitle();
    return title.empty() ? std::string(task.initial_url.host())
                         : base::UTF16ToUTF8(title.substr(0, 256));
  }

  base::DictValue TaskReceipt(const std::string& id, const PageTask& task) {
    const auto container =
        containers::GetContainerFromPrefs(*profile_->GetPrefs(), task.container_id);
    return base::DictValue()
        .Set("ok", true)
        .Set("taskId", id)
        .Set("containerId", task.container_id)
        .Set("shopName", container ? container->name : task.shop_name)
        .Set("targetId", task.target_id)
        .Set("tabId", (task.archived || task.api_only) ? base::Value() : base::Value(task.tab_id))
        .Set("tabTitle", TaskTabTitle(task))
        .Set("sharedWindow", task.shared_window.has_value())
        .Set("yieldMs", task.control == TaskControl::kAgent ? Remaining(task.page.get()) : 0)
        .Set("inputRevision", task.page ? ActivityFor(task.page.get()).revision() : 0)
        .Set("tabOpen", TaskTabMatches(task))
        .Set("retainedByUser", task.retained_by_user && TaskTabMatches(task))
        .Set("tabs", TaskTabs(task))
        .Set("downloads", task.downloads.Clone())
        .Set("downloadsTruncated", task.downloads_truncated)
        .Set("dialogs", TaskDialogs(task))
        .Set("archived", task.archived)
        .Set("createdAt",
             task.created_at.InMillisecondsFSinceUnixEpochIgnoringNull())
        .Set("updatedAt",
             task.updated_at.InMillisecondsFSinceUnixEpochIgnoringNull())
        .Set("panelState", PanelState(task))
        .Set("state", IsTerminal(task.control) ? PanelState(task)
                      : task.control == TaskControl::kAgent ? "agent" : "human")
        .Set("failureReason", task.failure_reason)
        .Set("step", task.query_step)
        .Set("queryStatus", task.query_status)
        .Set("waitStatus", task.wait_status)
        .Set("clickStatus", task.click_status)
        .Set("frameId", task.frame_id ? base::Value(*task.frame_id) : base::Value())
        .Set("frameOrigin", task.frame_origin)
        .Set("frameStatus", task.frame_status)
        .Set("busy", task.busy);
  }

  void UpdateRead(PageTask& task, std::string_view outcome) {
    task.last_activity = base::TimeTicks::Now();
    const auto split = outcome.find('|');
    task.query_step = std::string(split == std::string_view::npos ? outcome : outcome.substr(split + 1));
    outcome = outcome.substr(0, split);
    if (outcome == "completed" || outcome == "failed") {
      const bool failed = outcome == "failed";
      if (failed) {
        task.failure_reason = task.query_step;
        task.query_step.clear();
      }
      EndTask(task, failed ? TaskControl::kFailed : TaskControl::kCompleted);
      TrimTerminalTasks();
      SaveTerminalHistory();
    } else if (outcome == "waiting") {
      task.query_status = task.query_step.ends_with("VERIFICATION_REQUIRED")
                              ? "verification-required" : "login-required";
      SetTaskControl(task, TaskControl::kWaiting);
    }
  }

  void EndTask(PageTask& task, TaskControl control) {
    task.finished_title = TaskTabTitle(task);
    task.snapshot_id.clear();
    SetTaskControl(task, control);
    task.keep_awake.RunAndReset();
    for (auto& member : task.other_tabs) {
      member.keep_awake.RunAndReset();
    }
  }

  void ReapIdleTasks() {
    PruneClosedTasks();
    const auto now = base::TimeTicks::Now();
    bool live = false;
    bool changed = false;
    std::vector<base::WeakPtr<content::WebContents>> closing;
    for (auto& [id, task] : tasks_) {
      if (!task.page && task.other_tabs.empty()) {
        continue;
      }
      live = true;
      if (task.retained_by_user || task.control == TaskControl::kHuman ||
          task.control == TaskControl::kWaiting ||
          task.failure_reason.ends_with("ACCESS_RESTRICTED") ||
          task.failure_reason.ends_with("LIMITED_PRODUCT_PAGE") ||
          task.failure_reason.ends_with("RATE_LIMITED")) {
        continue;
      }
      if (task.busy || task.query ||
          std::ranges::any_of(task.dialogs, [](const auto& item) {
            return !!item.second.callback;
          }) ||
          std::ranges::any_of(task.downloads, [](const auto& value) {
            const auto status = Field(value.GetDict(), "status");
            return status != "completed" && status != "failed";
          })) {
        task.last_activity = now;
        continue;
      }
      if (now - task.last_activity < base::Minutes(5) || !task.window ||
          task.window->IsDeleteScheduled() || !task.window->GetWindow() ||
          task.window->GetWindow()->IsVisible()) {
        continue;
      }
      if (!IsTerminal(task.control)) {
        task.failure_reason = "Agent heartbeat timed out";
        EndTask(task, TaskControl::kFailed);
        changed = true;
      }
      if (TaskTabMatches(task)) {
        closing.push_back(task.page);
      }
      for (const auto& member : task.other_tabs) {
        if (member.page && FindTaskTab(task, TaskTabId(member.page.get()))) {
          closing.push_back(member.page);
        }
      }
      // Avoid repeated close requests if the page delays unloading.
      task.last_activity = now;
    }
    if (!live) {
      task_timer_.Stop();
    }
    if (changed) {
      SaveTerminalHistory();
    }
    // Closing WebContents can synchronously notify observers.
    for (auto& page : closing) {
      if (page) {
        page->ClosePage();
      }
    }
  }

  void PruneClosedTasks() {
    for (auto& [id, task] : tasks_) {
      std::erase_if(task.dialogs, [&](auto& item) {
        return !item.second.callback && !FindTaskTab(task, item.first);
      });
      std::erase_if(task.other_tabs, [](const auto& member) {
        return !member.page;
      });
      if (!task.page && !task.query && !task.busy &&
          (!IsTerminal(task.control) || task.retained_by_user)) {
        for (const auto& member : task.other_tabs) {
          const int tab_id = TaskTabId(member.page.get());
          if (tab_id >= 0 && FindTaskTab(task, tab_id)) {
            SelectTaskTab(task, tab_id);
            break;
          }
        }
      }
    }
    TrimTerminalTasks();
    std::erase_if(tasks_, [](const auto& entry) {
      return !entry.second.api_only && !entry.second.page &&
             !entry.second.query && !entry.second.busy &&
             !IsTerminal(entry.second.control);
    });
  }

  void TrimTerminalTasks() {
    // A history limit must never orphan a live window.
    std::vector<std::pair<base::Time, std::string>> closed;
    for (const auto& [id, task] : tasks_) {
      if (IsTerminal(task.control) && !task.page && task.other_tabs.empty()) {
        closed.emplace_back(task.updated_at, id);
      }
    }
    if (closed.size() > kTaskHistoryLimit) {
      std::ranges::sort(closed);
      for (size_t i = 0; i < closed.size() - kTaskHistoryLimit; ++i) {
        tasks_.erase(closed[i].second);
      }
    }
  }

  void LoadTerminalHistory() {
    const auto* prefs = profile_->GetPrefs();
    if (!profile_->IsRegularProfile() ||
        !prefs->FindPreference(containers::prefs::kShopTaskHistory)) {
      return;
    }
    for (const auto& item : prefs->GetList(containers::prefs::kShopTaskHistory)) {
      if (tasks_.size() == kTaskHistoryLimit) {
        break;
      }
      const auto* record = item.GetIfDict();
      if (!record) {
        continue;
      }
      const auto id = Field(*record, "taskId");
      const auto container_id = Field(*record, "containerId");
      const auto state = Field(*record, "panelState");
      const auto updated_at = record->FindDouble("updatedAt");
      if (!base::Uuid::ParseLowercase(id).is_valid() || container_id.empty() ||
          (state != "completed" && state != "failed") ||
          !updated_at || *updated_at <= 0) {
        continue;
      }
      PageTask task;
      task.container_id = container_id;
      task.shop_name = Field(*record, "shopName");
      task.finished_title = Field(*record, "tabTitle");
      task.query_step = Field(*record, "step");
      task.query_status = Field(*record, "queryStatus");
      task.wait_status = Field(*record, "waitStatus");
      task.click_status = Field(*record, "clickStatus");
      task.failure_reason = Field(*record, "failureReason");
      if (const auto* downloads = record->FindList("downloads")) {
        for (const auto& value : *downloads) {
          if (task.downloads.size() == kTaskDownloadLimit) {
            break;
          }
          if (const auto* saved = value.GetIfDict()) {
            auto copy = saved->Clone();
            const auto status = Field(copy, "status");
            if (status != "completed" && status != "failed") {
              copy.Set("status", "unavailable");
              copy.Set("interruptReason", "BROWSER_RESTARTED");
            }
            task.downloads.Append(std::move(copy));
          }
        }
      }
      task.downloads_truncated =
          record->FindBool("downloadsTruncated").value_or(false);
      task.updated_at = base::Time::FromMillisecondsSinceUnixEpoch(*updated_at);
      task.created_at = base::Time::FromMillisecondsSinceUnixEpoch(
          record->FindDouble("createdAt").value_or(*updated_at));
      task.control = state == "failed" ? TaskControl::kFailed : TaskControl::kCompleted;
      task.archived = true;
      tasks_.try_emplace(id, std::move(task));
    }
  }

  void SaveTerminalHistory() {
    auto* prefs = profile_->GetPrefs();
    if (!prefs->FindPreference(containers::prefs::kShopTaskHistory)) {
      return;
    }
    auto records = base::ListValue();
    std::vector<std::pair<base::Time, std::string>> history;
    for (const auto& [id, task] : tasks_) {
      if (IsTerminal(task.control)) {
        history.emplace_back(task.updated_at, id);
      }
    }
    std::ranges::sort(history, std::greater<>());
    for (const auto& entry : history) {
      if (records.size() >= kTaskHistoryLimit) {
        break;
      }
      const auto& id = entry.second;
      const auto& task = tasks_.at(id);
      records.Append(base::DictValue()
                         .Set("taskId", id)
                         .Set("containerId", task.container_id)
                         .Set("shopName", task.shop_name)
                         .Set("tabTitle", task.finished_title)
                         .Set("panelState", PanelState(task))
                         .Set("step", task.query_step)
                         .Set("queryStatus", task.query_status)
                         .Set("waitStatus", task.wait_status)
                         .Set("clickStatus", task.click_status)
                         .Set("failureReason", task.failure_reason)
                         .Set("downloads", task.downloads.Clone())
                         .Set("downloadsTruncated", task.downloads_truncated)
                         .Set("createdAt", task.created_at
                                               .InMillisecondsFSinceUnixEpochIgnoringNull())
                         .Set("updatedAt", task.updated_at
                                               .InMillisecondsFSinceUnixEpochIgnoringNull()));
    }
    prefs->SetList(containers::prefs::kShopTaskHistory, std::move(records));
  }

  base::DictValue ListTasks(bool include_failed) {
    auto list = base::ListValue();
    for (const auto& [id, task] : tasks_) {
      // Older CLIs reject a task list containing an unknown panel state.
      if (!include_failed && task.control == TaskControl::kFailed) {
        continue;
      }
      if (task.api_only || TaskTabMatches(task) || !task.other_tabs.empty() ||
          IsTerminal(task.control)) {
        list.Append(TaskReceipt(id, task));
      }
    }
    return base::DictValue().Set("ok", true).Set("tasks", std::move(list))
                            .Set("inputDelays", Delays());
  }

  // Only the local task panel can request a thumbnail. Do not store pixels
  // in task history or expose them over the CLI mailbox.
  void PreviewTask(const PageTask& task,
                   const base::DictValue& request,
                   TaskReply reply) {
    if (!TaskTabMatches(task) || request.FindInt("tabId") != task.tab_id ||
        !task.page->GetLastCommittedURL().SchemeIsHTTPOrHTTPS()) {
      std::move(reply).Run(TaskError("TASK_TAB_UNAVAILABLE"));
      return;
    }
    auto capture = task.page->IncrementCapturerCount(
        gfx::Size(), /*stay_hidden=*/true, /*stay_awake=*/false,
        /*is_activity=*/false);
    base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
        FROM_HERE,
        base::BindOnce(&ShopService::CopyTaskPreview, weak_.GetWeakPtr(),
                       Field(request, "taskId"), task.tab_id,
                       request.FindBool("expanded").value_or(false),
                       std::move(capture), std::move(reply)),
        base::Milliseconds(200));
  }

  void CopyTaskPreview(std::string id,
                       int tab_id,
                       bool expanded,
                       base::ScopedClosureRunner capture,
                       TaskReply reply) {
    auto it = tasks_.find(id);
    if (it == tasks_.end() || !TaskTabMatches(it->second) ||
        it->second.tab_id != tab_id ||
        !it->second.page->GetLastCommittedURL().SchemeIsHTTPOrHTTPS()) {
      std::move(reply).Run(TaskError("TASK_TAB_UNAVAILABLE"));
      return;
    }
    auto* view = it->second.page->GetRenderWidgetHostView();
    if (!view || !view->IsSurfaceAvailableForCopy()) {
      std::move(reply).Run(TaskError("TASK_PAGE_NOT_READY"));
      return;
    }
    // Copy native pixels unless the frame exceeds the preview budget.
    // CopyFromSurface stretches to an explicit output size, so scale both
    // dimensions together, including for the smaller grid thumbnails.
    const gfx::Size source = view->GetVisibleViewportSizeDevicePx();
    if (source.IsEmpty()) {
      std::move(reply).Run(TaskError("TASK_PAGE_NOT_READY"));
      return;
    }
    const gfx::Size limit = expanded ? gfx::Size(3840, 2400)
                                     : gfx::Size(960, 560);
    const float scale = std::min(static_cast<float>(limit.width()) / source.width(),
                                 static_cast<float>(limit.height()) / source.height());
    gfx::Size output;
    if (scale < 1.f) {
      output = gfx::ScaleToRoundedSize(source, scale);
      output.SetToMax(gfx::Size(1, 1));
    }
    view->CopyFromSurface(
        gfx::Rect(), output,
        base::Seconds(1),
        base::BindOnce(
            [](base::ScopedClosureRunner keep_alive, TaskReply done,
               const content::CopyFromSurfaceResult& result) {
              if (!result.has_value()) {
                std::move(done).Run(base::DictValue().Set("ok", false));
                return;
              }
              // Encoding a high-DPI PNG must not block browser input.
              base::ThreadPool::PostTaskAndReplyWithResult(
                  FROM_HERE, {base::TaskPriority::USER_VISIBLE},
                  base::BindOnce(
                      [](SkBitmap bitmap) {
                        base::DictValue response;
                        response.Set("image", webui::GetBitmapDataUrl(bitmap));
                        response.Set("ok", true);
                        return response;
                      },
                      result->bitmap),
                  std::move(done));
            },
            std::move(capture), std::move(reply)));
  }

  bool EmbedTask(PageTask& task, content::WebContents* panel,
                 const base::DictValue& request) {
    if (task.shared_window) {
      return false;
    }
    if (!task.presentation || !task.presentation->attached()) {
      for (const auto& [id, other] : tasks_) {
        if (&other != &task && other.presentation &&
            other.presentation->BelongsTo(panel)) {
          return false;
        }
      }
      auto* tabs = task.window->GetTabStripModel();
      const int index = tabs->GetIndexOfWebContents(task.page.get());
      if (index == TabStripModel::kNoTab) {
        return false;
      }
      if (tabs->active_index() != index) {
        tabs->ActivateTabAt(index);
      }
      task.presentation = std::make_unique<TaskPanelView>();
    }
    if (!task.presentation->Attach(panel, task.page.get(), request)) {
      return false;
    }
    // A previous explicit Locate may have made the source window visible.
    if (auto* window = task.window->GetWindow(); window && window->IsVisible()) {
      window->Hide();
    }
    return true;
  }

  bool ShowTaskTab(const PageTask& task, content::WebContents* page) {
    if (!InAgentWindow(task, page)) {
      return false;
    }
    auto* tabs = task.window->GetTabStripModel();
    const int index = tabs->GetIndexOfWebContents(page);
    if (index == TabStripModel::kNoTab) {
      return false;
    }
    tabs->ActivateTabAt(index);
    auto* window = task.window->GetWindow();
    if (window->IsMinimized()) {
      window->Restore();
    }
    window->Show();
    window->Activate();
    return true;
  }

  bool AttachTaskPage(PageTask& task, std::string& error) {
    auto page = CreateBackgroundContainerTab(task.container_id, task.initial_url,
                                             task.window, error, task.shared_window);
    if (!page) {
      return false;
    }
    task.page = page;
    task.target_id = content::DevToolsAgentHost::GetOrCreateFor(page.get())->GetId();
    task.tab_id = tabs::TabInterface::GetFromContents(page.get())->GetHandle().raw_value();
    task.keep_awake = ProtectMemoryPageTask(page.get());
    if (!task_timer_.IsRunning()) {
      task_timer_.Start(FROM_HERE, base::Seconds(1), this,
                        &ShopService::ReapIdleTasks);
    }
    if (!download_manager_.IsObserving()) {
      download_manager_.Observe(profile_->GetDownloadManager());
    }
    return true;
  }

  base::DictValue OpenTask(const std::string& id,
                           const base::DictValue& request, bool research = false, bool defer = false,
                           bool api_only = false) {
    const auto container_id = Field(request, "containerId");
    const GURL url(Field(request, "url"));
    const bool loopback =
        url.SchemeIs("http") && url.host() == "127.0.0.1";
    if (!url.is_valid() || (!url.SchemeIs("https") && !loopback) ||
        url.has_username() || url.has_password() || url.spec().size() > 8192) {
      return TaskError("INVALID_TASK_URL");
    }
    const auto container =
        containers::GetContainerFromPrefs(*profile_->GetPrefs(), container_id);
    if (!container) {
      return TaskError("CONTAINER_NOT_FOUND");
    }
    const bool login = request.FindBool("sessionLogin").value_or(false);
    const auto shared = request.FindInt("windowId");
    if (request.contains("windowId") &&
        (!shared || *shared <= 0 || login || research || defer)) {
      return TaskError("INVALID_ARGUMENT");
    }
    if (const auto existing = tasks_.find(id); existing != tasks_.end()) {
      auto& task = existing->second;
      return task.shared_window == shared && task.session_login == login && task.container_id == container_id &&
                     task.initial_url == url &&
                     (TaskTabMatches(task) || IsTerminal(task.control))
                 ? TaskReceipt(id, task)
                 : TaskError("TASK_ID_CONFLICT");
    }
    // Serialize recovery across CLI processes, including a pending handoff.
    if (login && LoginInProgress(container_id)) {
      return TaskError("SESSION_LOGIN_IN_PROGRESS");
    }
    if (std::ranges::count_if(tasks_, [](const auto& item) {
          return !IsTerminal(item.second.control);
        }) >= 32) {
      return TaskError("TASK_LIMIT_REACHED");
    }
    const auto routing = ResolveUrlRouting(profile_, url, container_id);
    if (!routing.empty() &&
        (!routing.FindBool("available").value_or(false) ||
         Field(routing, "containerId") != container_id)) {
      return TaskError("URL_CONTAINER_CONFLICT");
    }
    PageTask task{.shared_window = shared,
                  .page_url = url,
                  .container_id = container_id,
                  .shop_name = container->name,
                  .initial_url = url,
                  .api_only = api_only};
    if (api_only) {
      auto it = tasks_.emplace(id, std::move(task)).first;
      return TaskReceipt(id, it->second);
    }
    std::string error;
    if (!AttachTaskPage(task, error)) {
      return TaskError(std::move(error));
    }
    auto page = task.page;
    auto it = tasks_.emplace(id, std::move(task)).first;
    it->second.session_login = login;
    if (research) {
      page->SetAudioMuted(true);
      it->second.research = std::make_unique<NativeRead>(page.get());
    }
    if (defer) {
      it->second.read_page = page;
      return TaskReceipt(id, it->second);
    }
    page->GetController().LoadURL(url, content::Referrer(),
                                  ui::PAGE_TRANSITION_FROM_API, {});
    return TaskReceipt(id, it->second);
  }

  // Never accept caller-supplied input, coordinates,
  // credentials or selectors. Only inspect a dedicated login task.
  void ProbeTaskLogin(const std::string& id,
                       PageTask& task,
                       const base::DictValue& request,
                       TaskReply reply) {
    const auto& initial = task.initial_url;
    const bool fixture = initial.SchemeIs("http") &&
                         initial.host() == "127.0.0.1" &&
                         initial.path() == "/ecom-login-fixture";
    const bool native = Field(request, "method") == "task.session-login";
    const bool seller = native ? initial == GURL("https://myseller.taobao.com/")
                               : Field(request, "method") == "task.dev-seller-login";
    const bool buyer = !seller &&
        initial == GURL("https://login.taobao.com/member/login.jhtml") &&
        IsTaobaoBuyerContainer(profile_, task.container_id);
    const auto* shop = profile_->GetPrefs()
                           ->GetDict(containers::prefs::kShopContainers)
                           .FindDict(task.container_id);
    const bool red = native && shop &&
        GetXiaohongshuSurface(*shop) == XiaohongshuSurface::kMerchant &&
        initial == GURL(kXiaohongshuMerchantOrigin);
    const bool wholesale = native && shop && UsesAlibaba1688Verification(*shop) &&
        initial == GURL(kAlibaba1688Login);
    const bool pdd = native && shop && Field(*shop, "platform") == "pinduoduo" &&
                     initial == GURL(kPinduoduoAccountLoginUrl);
    const bool dev = base::CommandLine::ForCurrentProcess()->GetProgram()
                         .BaseName().AsUTF8Unsafe() == "Ecom Dev" &&
                     profile_->GetPath().DirName().BaseName().AsUTF8Unsafe() ==
                         "Ecom-Dev";
    if ((native ? (!task.session_login || fixture) : (!dev || !fixture)) ||
        (seller ? (!fixture && (initial != GURL("https://myseller.taobao.com/") ||
                                !IsTaobaoMerchantContainer(profile_, task.container_id)))
                : (!fixture && !buyer && !wholesale && !pdd && !red)) ||
        !TaskTabMatches(task) ||
        task.tab_id != request.FindInt("tabId") ||
        Field(request, "containerId") != task.container_id ||
        task.window->GetWindow()->IsVisible() || !task.other_tabs.empty()) {
      std::move(reply).Run(TaskError("LOGIN_TARGET_UNAVAILABLE"));
      return;
    }
    const bool agree = request.FindBool("acceptBuyerAgreement").value_or(false);
    if (((seller || wholesale || pdd || red) && agree) || task.login_dispatched != agree ||
        task.agreement_dispatched) {
      std::move(reply).Run(TaskError("LOGIN_ALREADY_DISPATCHED"));
      return;
    }
    const bool focus = request.FindBool("focusAccount").value_or(false);
    const bool submit = request.FindBool("submit").value_or(false);
    const bool mode = request.FindBool("selectAccountMode").value_or(false);
    const bool terms = request.FindBool("acceptMerchantTerms").value_or(false);
    if (((mode || terms) && (!red || focus || submit || agree)) ||
        (mode && (terms || task.switched_account_mode)) ||
        (terms && task.merchant_terms_clicked) ||
        (focus && (submit || task.account_clicked)) ||
        (agree && (focus || submit))) {
      std::move(reply).Run(TaskError("LOGIN_FOCUS_UNAVAILABLE"));
      return;
    }
    auto* frame = TaskMainFrame(task);
    if (!frame || task.page->IsLoading()) {
      std::move(reply).Run(TaskError("TASK_PAGE_NOT_READY"));
      return;
    }
    const auto& landing = frame->GetLastCommittedURL();
    if (agree && task.login_document.AsRenderFrameHostIfValid() != frame) {
      std::move(reply).Run(TaskError("LOGIN_PAGE_CHANGED"));
      return;
    }
    // The buyer entry redirects to the first-party Havana login page.
    // Keep the exact landing URL pinned across the asynchronous AX read.
    content::WeakDocumentPtr seller_document;
    if (seller) {
      if (!fixture && (frame->GetLastCommittedOrigin().Serialize() !=
                           "https://loginmyseller.taobao.com" ||
                       landing.path() != "/")) {
        std::move(reply).Run(TaskError("LOGIN_PAGE_CHANGED"));
        return;
      }
      int matches = 0;
      frame->ForEachRenderFrameHost([&](content::RenderFrameHost* child) {
        if (child->GetParent() != frame || TaskFrameBlocker(*child, *frame)) {
          return;
        }
        const auto& origin = child->GetLastCommittedOrigin();
        if (fixture ? origin.IsSameOriginWith(frame->GetLastCommittedOrigin())
                    : origin.Serialize() == "https://havanalogin.taobao.com") {
          ++matches;
          seller_document = child->GetWeakDocumentPtr();
        }
      });
      if (matches != 1) {
        std::move(reply).Run(TaskError(matches ? "LOGIN_FRAME_AMBIGUOUS"
                                              : "TASK_PAGE_NOT_READY"));
        return;
      }
    } else if (red) {
      if (!IsArkLoginLanding(landing) ||
          frame->GetLastCommittedOrigin() != url::Origin::Create(landing)) {
        std::move(reply).Run(TaskError("LOGIN_PAGE_CHANGED"));
        return;
      }
    } else if (wholesale || pdd) {
      if (landing.has_username() || landing.has_password() ||
          (wholesale ? !Is1688SignInLanding(landing)
                     : landing != GURL(kPinduoduoAccountLoginUrl))) {
        std::move(reply).Run(TaskError("LOGIN_PAGE_CHANGED"));
        return;
      }
    } else if (landing != initial &&
        !(buyer && landing == GURL("https://login.taobao.com/havanaone/"
                                   "login/login.htm?bizName=taobao"))) {
      std::move(reply).Run(TaskError("LOGIN_PAGE_CHANGED"));
      return;
    }
    task.busy = true;
    task.page->RequestAXTreeSnapshot(
        base::BindOnce(&ShopService::TaskLoginSnapshot, weak_.GetWeakPtr(),
                       id, frame->GetWeakDocumentPtr(), landing,
                       seller, seller_document, focus, submit, agree,
                       red, mode, terms, std::move(reply)),
        ui::kAXModeWebContentsOnly, 1500, base::Seconds(2),
        seller ? content::WebContents::AXTreeSnapshotPolicy::kAll
               : content::WebContents::AXTreeSnapshotPolicy::kSameOriginDirectDescendants);
  }

  void TaskLoginSnapshot(std::string id,
                          content::WeakDocumentPtr document,
                          GURL landing,
                          bool seller,
                          content::WeakDocumentPtr seller_document,
                          bool focus,
                          bool submit,
                          bool agree,
                          bool red,
                          bool mode,
                          bool terms,
                          TaskReply reply,
                          ui::AXTreeUpdate& update) {
    auto it = tasks_.find(id);
    if (it == tasks_.end()) {
      std::move(reply).Run(TaskError("TASK_NOT_FOUND"));
      return;
    }
    auto& task = it->second;
    task.busy = false;
    auto* frame = document.AsRenderFrameHostIfValid();
    if (!frame || !TaskTabMatches(task) || TaskMainFrame(task) != frame ||
        frame->GetLastCommittedURL() != landing ||
        task.control != TaskControl::kAgent || task.login_dispatched != agree ||
        task.agreement_dispatched ||
        task.window->GetWindow()->IsVisible() || !task.other_tabs.empty()) {
      std::move(reply).Run(TaskError("LOGIN_PAGE_CHANGED"));
      return;
    }
    auto finish = [&](std::string state) {
      std::move(reply).Run(base::DictValue().Set("ok", true)
                               .Set("loginProbe", state)
                               .Set("tabId", task.tab_id)
                               .Set("taskId", id));
    };
    auto mark = [&](base::TimeTicks) {
      if (mode) {
        task.switched_account_mode = true;
      } else if (terms) {
        task.merchant_terms_clicked = true;
      } else if (focus) {
        task.account_clicked = true;
      } else if (agree) {
        task.agreement_dispatched = true;
      } else {
        Submitted(task.container_id);
        task.login_dispatched = true;
        task.login_document = frame->GetWeakDocumentPtr();
      }
    };
    ActOnLoginForm(task.page.get(), frame, seller, seller_document, focus,
                   submit, agree, red, mode, terms, {}, update, mark, finish);
  }

  // Hidden Agent tasks and visible account tabs share the same AX validation
  // and native input. Neither receives the password from the password store.
  static void ActOnLoginForm(content::WebContents* page,
                             content::RenderFrameHost* frame,
                             bool seller,
                             content::WeakDocumentPtr seller_document,
                             bool focus,
                             bool submit,
                             bool agree,
                             bool red,
                             bool mode,
                             bool terms,
                             std::string_view foreground_entry,
                             ui::AXTreeUpdate& update,
                             base::FunctionRef<void(base::TimeTicks)> mark,
                             base::FunctionRef<void(std::string)> finish) {
    ui::AXTree tree;
    const bool buyer_home = foreground_entry == kBuyerLogin;
    ui::AXNode* login_root = nullptr;
    if (seller) {
      auto* child = seller_document.AsRenderFrameHostIfValid();
      if (!child || child->GetParent() != frame || TaskFrameBlocker(*child, *frame)) {
        finish("frame-changed");
        return;
      }
      // Combined AX trees link a child document to its iframe, but leave
      // its offset container unset. Anchor only the pinned login frame.
      std::map<ui::AXNodeID, ui::AXNodeID> parents;
      for (const auto& node : update.nodes) {
        for (auto child_id : node.child_ids) {
          parents[child_id] = node.id;
        }
      }
      ui::AXNodeID root_id = 0;
      for (auto& node : update.nodes) {
        if (node.role != ax::mojom::Role::kRootWebArea ||
            node.GetStringAttribute(ax::mojom::StringAttribute::kUrl) !=
                child->GetLastCommittedURL().spec()) {
          continue;
        }
        if (root_id || !parents.contains(node.id)) {
          finish("frame-ambiguous");
          return;
        }
        root_id = node.id;
        node.relative_bounds.offset_container_id = parents.at(node.id);
      }
      if (!root_id || !tree.Unserialize(update) ||
          !(login_root = tree.GetFromId(root_id))) {
        finish("frame-unavailable");
        return;
      }
    }
    int switches = 0;
    int sms_tabs = 0;
    int boxes = 0;
    int consent_labels = 0;
    ui::AXNodeID switch_id = 0;
    ui::AXNodeID box_id = 0;
    auto checked = ax::mojom::CheckedState::kNone;
    int accounts = 0;
    int passwords = 0;
    int buttons = 0;
    int accepts = 0;
    int declines = 0;
    int agreements = 0;
    int policies = 0;
    int client_terms = 0;
    int dialogs = 0;
    ui::AXNodeID accept = 0;
    bool filled = true;
    ui::AXNodeID account = 0;
    ui::AXNodeID button = 0;
    for (const auto& node : update.nodes) {
      if (node.IsInvisibleOrIgnored()) {
        continue;
      }
      auto name = node.GetStringAttribute(ax::mojom::StringAttribute::kName);
      base::RemoveChars(name, " \t\n", &name);
      if (name.find("安全验证") != std::string::npos ||
          name.find("滑块") != std::string::npos ||
          name.find("请完成验证") != std::string::npos ||
          (name.find("验证码") != std::string::npos &&
           !(red && (name == "验证码" || name == "收不到验证码" ||
                     name == "收不到验证码？" || name == "发送验证码"))) ||
          (node.role == ax::mojom::Role::kDialog && (!agree || ++dialogs > 1))) {
        finish("verification-required");
        return;
      }
      if (seller) {
        auto* owner = tree.GetFromId(node.id);
        while (owner && owner->GetRole() != ax::mojom::Role::kRootWebArea) {
          owner = owner->GetParent();
        }
        if (owner != login_root) {
          continue;
        }
      }
      if (agree) {
        if (node.role == ax::mojom::Role::kLink) {
          agreements += name == "《淘宝平台服务协议》";
          policies += name == "《隐私权政策》";
          client_terms += name == "《支付宝及客户端服务协议》";
        }
        if (node.role == ax::mojom::Role::kButton &&
            node.GetRestriction() == ax::mojom::Restriction::kNone) {
          declines += name == "不同意";
          if (name == "同意") {
            ++accepts;
            accept = node.id;
          }
        }
        continue;
      }
      if (red) {
        if (node.role == ax::mojom::Role::kStaticText) {
          if (name == "账号登录") {
            ++switches;
            switch_id = node.id;
          }
          sms_tabs += name == "短信登录";
          consent_labels += name == "登录即代表同意";
          agreements += name == "用户协议";
          policies += name == "隐私政策";
        }
        if (node.role == ax::mojom::Role::kCheckBox &&
            node.GetRestriction() == ax::mojom::Restriction::kNone) {
          ++boxes;
          box_id = node.id;
          checked = node.GetCheckedState();
        }
        if (name == "请选择选项") {
          continue;
        }
      }
      if (foreground_entry == kAlibaba1688Login &&
          (node.role == ax::mojom::Role::kCheckBox ||
           name.find("阅读并同意") != std::string::npos)) {
        finish("terms-unavailable");
        return;
      }
      if (buyer_home && node.role == ax::mojom::Role::kCheckBox) {
        ++boxes;
        if (node.GetRestriction() == ax::mojom::Restriction::kNone &&
            name == "*已阅读并同意以下协议淘宝平台服务协议、隐私权政策、"
                    "法律声明、支付宝及客户端服务协议") {
          box_id = node.id;
          checked = node.GetCheckedState();
        }
      }
      if (node.IsTextField()) {
        if (node.HasState(ax::mojom::State::kProtected)) {
          ++passwords;
        } else {
          ++accounts;
          account = node.id;
        }
        filled &= !node.GetStringAttribute(
                          ax::mojom::StringAttribute::kValue).empty();
      }
      if (node.role == ax::mojom::Role::kButton && name == "登录" &&
          node.GetRestriction() == ax::mojom::Restriction::kNone) {
        ++buttons;
        button = node.id;
      }
    }
    if (agree && (accepts != 1 || declines != 1 || agreements != 1 ||
                  policies != 1 || client_terms != 1)) {
      finish("agreement-unavailable");
      return;
    }
    const bool switchable = red && !passwords && switches == 1 && sms_tabs == 1;
    const bool ark_home = foreground_entry == kXiaohongshuMerchantOrigin;
    if (ark_home) {
      mode = mode && switchable;
    }
    if (mode != switchable) {
      finish(switchable ? "account-mode-required" : "form-unavailable");
      return;
    }
    if (!mode && !agree && (accounts != 1 || passwords != 1 || buttons != 1)) {
      finish("form-unavailable");
      return;
    }
    // Never toggle a checked box. Re-read the form after a single click.
    if ((buyer_home || ark_home) && filled && !mode) {
      if ((ark_home && (agreements != 1 || policies != 1 || consent_labels != 1)) ||
          boxes != 1 || (checked != ax::mojom::CheckedState::kTrue &&
                         checked != ax::mojom::CheckedState::kFalse)) {
        finish("terms-unavailable");
        return;
      }
      if (checked == ax::mojom::CheckedState::kFalse) {
        if (terms) {
          finish("terms-unconfirmed");
          return;
        }
        terms = true;
      } else {
        terms = false;
      }
    } else if (buyer_home || ark_home) {
      terms = false;
    }
    if (red && !ark_home && !mode && filled) {
      if (boxes != 1 || agreements != 1 || policies != 1 || consent_labels != 1 ||
          (checked != ax::mojom::CheckedState::kTrue &&
           checked != ax::mojom::CheckedState::kFalse)) {
        finish("terms-unavailable");
        return;
      }
      if (terms != (checked == ax::mojom::CheckedState::kFalse)) {
        finish(terms ? "terms-changed" : "merchant-terms-required");
        return;
      }
    }
    if (!mode && !agree && !(terms && filled) && (filled ? !submit : !focus)) {
      finish(filled ? "ready" : "prefill-required");
      return;
    }
    const auto target = mode ? switch_id : terms ? box_id :
                        agree ? accept : focus ? account : button;
    auto* view = page->GetRenderWidgetHostView();
    if (!view || (!seller && !tree.Unserialize(update)) || !tree.GetFromId(target) ||
        !tree.root()) {
      finish("layout-unavailable");
      return;
    }
    bool offscreen = false;
    auto rect = tree.GetTreeBounds(tree.GetFromId(target), &offscreen);
    const auto size = view->GetViewBounds().size();
    const auto root = tree.GetTreeBounds(tree.root());
    if (offscreen || rect.IsEmpty() || size.IsEmpty() || root.IsEmpty()) {
      finish("layout-unavailable");
      return;
    }
    rect.Scale(size.width() / root.width(), size.height() / root.height());
    auto point = rect.CenterPoint();
    if (seller) {
      auto* child_view = seller_document.AsRenderFrameHostIfValid()->GetView();
      if (!child_view || !tree.GetTreeBounds(login_root->GetParent()).Contains(
                             tree.GetTreeBounds(tree.GetFromId(target)).CenterPoint())) {
        finish("frame-layout-unavailable");
        return;
      }
      if (child_view != view) {
        point = child_view->TransformRootPointToViewCoordSpace(point);
        view = child_view;
      }
    }
    if (!gfx::RectF(gfx::Rect(view->GetViewBounds().size())).Contains(point)) {
      finish("layout-unavailable");
      return;
    }
    const auto click_time = base::TimeTicks::Now();
    mark(click_time);
    using Event = blink::WebMouseEvent;
    for (auto type : {Event::Type::kMouseDown, Event::Type::kMouseUp}) {
      const int flags = type == Event::Type::kMouseDown
                            ? blink::WebInputEvent::kLeftButtonDown
                            : 0;
      view->GetRenderWidgetHost()->ForwardMouseEvent(Event(
          type, point, point, Event::Button::kLeft, 1, flags,
          click_time));
    }
    finish(mode ? "mode-selected" : terms ? "terms-clicked" :
           agree ? "agreement-dispatched" :
                   (focus ? "account-clicked" : "dispatched"));
  }

  static constexpr char kBuyerHome[] = "https://www.taobao.com/";
  static constexpr char kBuyerLogin[] =
      "https://login.taobao.com/havanaone/login/login.htm?bizName=taobao"
      "&redirectURL=https%3A%2F%2Fwww.taobao.com%2F";
  static constexpr char kSellerHome[] = "https://myseller.taobao.com/";

  static bool CanOpenSellerLogin(Profile* profile,
                                 const std::string& id,
                                 const std::string& home) {
    const auto* shop = profile->GetPrefs()
                           ->GetDict(containers::prefs::kShopContainers)
                           .FindDict(id);
    if (home == kAlibaba1688Login) {
      if (!shop || !UsesAlibaba1688Verification(*shop) ||
          HomeUrl(*shop) != kAlibaba1688Storefront ||
          !shop->FindBool("storefrontAutoLogin").value_or(false)) {
        return false;
      }
      const auto origin = Field(*shop, "credentialOrigin");
      return (origin == "https://login.taobao.com" ||
              origin == "https://www.1688.com") &&
             shop->FindString("encryptedCredentials");
    }
    if (home == kBuyerLogin) {
      if (!shop || !UsesBuyerVerification(*shop) || HomeUrl(*shop) != kBuyerHome ||
          !shop->FindBool("buyerAutoLogin").value_or(false)) {
        return false;
      }
      const auto origin = Field(*shop, "credentialOrigin");
      return (origin == "https://login.taobao.com" ||
              origin == "https://www.taobao.com") &&
             shop->FindString("encryptedCredentials");
    }
    if (!shop || HomeUrl(*shop) != home ||
        !shop->FindBool("sellerAutoLogin").value_or(true)) {
      return false;
    }
    if (home == kXiaohongshuMerchantOrigin) {
      const auto origin = Field(*shop, "credentialOrigin");
      return GetXiaohongshuSurface(*shop) == XiaohongshuSurface::kMerchant &&
             shop->FindBool("sellerAutoLogin").value_or(false) &&
             (origin == "https://ark.xiaohongshu.com" ||
              origin == "https://customer.xiaohongshu.com") &&
             shop->FindString("encryptedCredentials");
    }
    if (home == kPinduoduoAccountLoginUrl) {
      return Field(*shop, "platform") == "pinduoduo" &&
             Field(*shop, "credentialOrigin") == "https://mms.pinduoduo.com" &&
             shop->FindString("encryptedCredentials");
    }
    return home == kSellerHome && IsTaobaoMerchantContainer(profile, id) &&
           (shop->FindDict("identity") ||
            Field(*shop, "credentialOrigin") == "https://havanalogin.taobao.com");
  }

  // Follow a single foreground open, stopping on user takeover or navigation
  // away from the seller login. Never act on a later sign-out in this tab.
  class SellerOpen final : public content::WebContentsObserver {
   public:
    SellerOpen(content::WebContents* page,
               std::string id,
               std::string entry,
               base::OnceClosure submitted)
        : content::WebContentsObserver(page),
          id_(std::move(id)),
          entry_(std::move(entry)),
          submitted_(std::move(submitted)) {
      Schedule();
    }

    bool Active() const {
      return web_contents() && base::TimeTicks::Now() < deadline_;
    }

    const std::string& status() const { return status_; }

   private:
    void Stop(std::string reason) {
      status_ = std::move(reason);
      timer_.Stop();
      weak_.InvalidateWeakPtrs();
      Observe(nullptr);
    }

    void WebContentsDestroyed() override { Stop("closed"); }
    void OnVisibilityChanged(content::Visibility visibility) override {
      if (visibility == content::Visibility::HIDDEN) {
        Stop("hidden");
      }
    }
    void DidGetUserInteraction(const blink::WebInputEvent& event) override {
      // Input notifications can arrive after ForwardMouseEvent returns.
      // Ignore only the exact mouse-down generated for this form.
      if (!click_time_.is_null() &&
          event.GetType() == blink::WebInputEvent::Type::kMouseDown &&
          event.TimeStamp() == click_time_) {
        return;
      }
      Stop("user-interaction");
    }
    void DidFinishNavigation(content::NavigationHandle* navigation) override {
      if (!navigation->IsInPrimaryMainFrame() || !navigation->HasCommitted() ||
          navigation->IsSameDocument()) {
        return;
      }
      const auto& url = navigation->GetURL();
      const auto origin = url::Origin::Create(url).Serialize();
      const bool allowed =
          entry_ == kSellerHome
              ? origin == "https://loginmyseller.taobao.com" ||
                    origin == "https://myseller.taobao.com"
              : url == GURL(entry_) ||
                    (entry_ == kXiaohongshuMerchantOrigin &&
                     (IsArkLoginLanding(url, /*allow_entry=*/true) ||
                      url::Origin::Create(url) == url::Origin::Create(GURL(entry_)))) ||
                    (entry_ == kAlibaba1688Login && Is1688SignInLanding(url));
      if (navigation->IsErrorPage() || pinned_ ||
          (!url.IsAboutBlank() && !allowed)) {
        Stop("navigation-changed");
      }
    }

    void Schedule() {
      timer_.Start(FROM_HERE, base::Milliseconds(500),
                   base::BindOnce(&SellerOpen::Probe, weak_.GetWeakPtr()));
    }

    bool Eligible() const {
      auto* page = web_contents();
      return Active() && page->GetVisibility() != content::Visibility::HIDDEN &&
             containers::GetContainerIdForWebContents(page) == id_ &&
             CanOpenSellerLogin(
                 Profile::FromBrowserContext(page->GetBrowserContext()), id_,
                 entry_);
    }

    content::RenderFrameHost* LoginFrame() const {
      auto* main = web_contents()->GetPrimaryMainFrame();
      const auto& url = main->GetLastCommittedURL();
      if (entry_ == kXiaohongshuMerchantOrigin) {
        return IsArkLoginLanding(url) &&
                       main->GetLastCommittedOrigin() == url::Origin::Create(url)
                   ? main
                   : nullptr;
      }
      if (entry_ == kAlibaba1688Login) {
        return Is1688SignInLanding(url) &&
                       main->GetLastCommittedOrigin().Serialize() ==
                           "https://login.taobao.com"
                   ? main
                   : nullptr;
      }
      if (entry_ != kSellerHome) {
        return url == GURL(entry_) &&
                       main->GetLastCommittedOrigin() == url::Origin::Create(url)
                   ? main
                   : nullptr;
      }
      if (main->GetLastCommittedOrigin().Serialize() !=
              "https://loginmyseller.taobao.com" ||
          url.path() != "/" || url.has_username() || url.has_password()) {
        return nullptr;
      }
      content::RenderFrameHost* result = nullptr;
      int matches = 0;
      main->ForEachRenderFrameHost([&](content::RenderFrameHost* child) {
        if (child->GetParent() == main && !TaskFrameBlocker(*child, *main) &&
            child->GetLastCommittedOrigin().Serialize() ==
                "https://havanalogin.taobao.com") {
          ++matches;
          result = child;
        }
      });
      return matches == 1 ? result : nullptr;
    }

    void Probe() {
      if (!Eligible()) {
        Stop(Active() ? "ineligible" : "timeout-" + status_);
        return;
      }
      auto* page = web_contents();
      auto* child = LoginFrame();
      if (!child || page->IsLoading()) {
        if (pinned_ && !document_.AsRenderFrameHostIfValid()) {
          Stop("frame-changed");
        } else if (!page->IsLoading() &&
                   (page->GetLastCommittedURL().host() == "myseller.taobao.com" ||
                    (entry_ == kXiaohongshuMerchantOrigin &&
                     page->GetLastCommittedURL().host() == "ark.xiaohongshu.com")) &&
                   base::TimeTicks::Now() - started_ > base::Seconds(4)) {
          Stop("backend-page");
        } else {
          status_ = child ? "loading" : "waiting-for-frame";
          Schedule();
        }
        return;
      }
      if (!pinned_) {
        pinned_ = true;
        document_ = child->GetWeakDocumentPtr();
        landing_ = page->GetLastCommittedURL();
      }
      if (child != document_.AsRenderFrameHostIfValid()) {
        Stop("frame-changed");
        return;
      }
      page->RequestAXTreeSnapshot(
          base::BindOnce(&SellerOpen::Snapshot, weak_.GetWeakPtr()),
          ui::kAXModeWebContentsOnly, 1500, base::Seconds(2),
          entry_ == kSellerHome
              ? content::WebContents::AXTreeSnapshotPolicy::kAll
              : content::WebContents::AXTreeSnapshotPolicy::kSameOriginDirectDescendants);
    }

    void Snapshot(ui::AXTreeUpdate& update) {
      auto* page = web_contents();
      auto* child = document_.AsRenderFrameHostIfValid();
      if (!Eligible() || !child || page->IsLoading() || LoginFrame() != child ||
          page->GetLastCommittedURL() != landing_ ||
          page->GetController().GetPendingEntry()) {
        Stop("snapshot-changed");
        return;
      }
      std::string state;
      const bool focus = !focused_ && probes_ >= 2;
      ++probes_;
      const bool ark = entry_ == kXiaohongshuMerchantOrigin;
      ActOnLoginForm(page, page->GetPrimaryMainFrame(), entry_ == kSellerHome,
                     document_, focus, !focus, false, ark, ark && !mode_selected_,
                     terms_clicked_, entry_, update,
                     [&](base::TimeTicks time) { click_time_ = time; },
                     [&](std::string result) { state = std::move(result); });
      if (!web_contents()) {
        return;
      }
      if (state == "dispatched") {
        std::move(submitted_).Run();
      }
      status_ = state;
      if (state == "mode-selected") {
        mode_selected_ = true;
        probes_ = 0;
        Schedule();
        return;
      }
      if (state == "terms-clicked") {
        terms_clicked_ = true;
        focused_ = true;
        Schedule();
        return;
      }
      if (state == "account-clicked") {
        focused_ = true;
      }
      if (state == "account-clicked" || state == "prefill-required" ||
          state == "form-unavailable" || state == "frame-unavailable" ||
          state == "layout-unavailable" || state == "ready") {
        if (state == "ready") {
          focused_ = true;
        }
        Schedule();
        return;
      }
      VLOG(1) << "Seller homepage login: " << state;
      Stop(std::move(state));
    }

    const std::string id_;
    const std::string entry_;
    base::OnceClosure submitted_;
    bool terms_clicked_ = false;
    bool mode_selected_ = false;
    const base::TimeTicks started_ = base::TimeTicks::Now();
    const base::TimeTicks deadline_ = started_ + base::Seconds(20);
    std::string status_ = "opening";
    content::WeakDocumentPtr document_;
    GURL landing_;
    int probes_ = 0;
    bool pinned_ = false;
    bool focused_ = false;
    base::TimeTicks click_time_;
    base::OneShotTimer timer_;
    base::WeakPtrFactory<SellerOpen> weak_{this};
  };

  // A dispatched click is not authentication. Keep the reservation even
  // after the form observer detaches or the submitting tab navigates away.
  void Submitted(const std::string& id) {
    submissions_[id] = base::TimeTicks::Now();
  }

  bool PendingSubmission(const std::string& id) const {
    auto it = submissions_.find(id);
    return it != submissions_.end() &&
           base::TimeTicks::Now() - it->second < base::Seconds(30);
  }

  // Join concurrent CLI preflights and post-login checks. The CLI's own
  // post-submit check must be able to proceed before task.finish.
  void VerifySession(const std::string& id, base::TimeTicks deadline) {
    const auto now = base::TimeTicks::Now();
    const auto* shop = Metadata().FindDict(id);
    if (!shop || !SupportsVerification(*shop) || now >= deadline) {
      Send(base::BindOnce(&ShopService::DeliverLoginChecks, weak_.GetWeakPtr(),
                          id, base::TimeTicks()),
           Error(shop ? "SESSION_LOGIN_IN_PROGRESS" : "CONTAINER_NOT_FOUND"));
      return;
    }
    auto* owner = AgentLogin(id);
    // A follower may have already verified this exact task while its
    // initiating CLI was waiting for the platform redirect.
    if (owner && !owner->login_verified_at.is_null() &&
        now - owner->login_verified_at < base::Seconds(5) &&
        LoginConfirmed(*shop)) {
      Send(base::BindOnce(&ShopService::DeliverLoginChecks, weak_.GetWeakPtr(),
                          id, base::TimeTicks()), List());
      return;
    }
    auto it = seller_opens_.find(id);
    const bool preparing =
        (it != seller_opens_.end() && it->second->Active() &&
         !LoginConfirmed(*shop)) ||
        (owner && !owner->login_dispatched);
    const auto started = PendingSubmission(id) ? submissions_.at(id)
                                               : base::TimeTicks();
    if (preparing || loaders_.contains(id) ||
        (!started.is_null() && now - started < base::Seconds(5))) {
      base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
          FROM_HERE, base::BindOnce(&ShopService::VerifySession,
                                    weak_.GetWeakPtr(), id, deadline),
          base::Milliseconds(250));
      return;
    }
    Verify(id, base::BindOnce(&ShopService::DeliverLoginChecks,
                              weak_.GetWeakPtr(), id, started), true);
  }

  PageTask* AgentLogin(const std::string& id) {
    for (auto& [key, task] : tasks_) {
      if (task.session_login && task.container_id == id &&
          task.control == TaskControl::kAgent) {
        return &task;
      }
    }
    return nullptr;
  }

  static bool LoginConfirmed(const base::DictValue& shop) {
    return Field(shop, "state") == "signed-in" || Field(shop, "state") == "ready";
  }

  void DeliverLoginChecks(const std::string& id,
                          base::TimeTicks started,
                          std::string result) {
    const auto* shop = Metadata().FindDict(id);
    if (!started.is_null() && shop && submissions_.contains(id) &&
        submissions_.at(id) == started && LoginConfirmed(*shop)) {
      if (auto* owner = AgentLogin(id); owner && owner->login_dispatched) {
        owner->login_verified_at = base::TimeTicks::Now();
      }
      submissions_.erase(id);
    }
    auto checks = std::move(login_checks_.at(id));
    login_checks_.erase(id);
    for (auto& check : checks) {
      std::move(check).Run(result);
    }
  }

  bool LoginInProgress(const std::string& id) const {
    auto home = homepage_logins_.find(id);
    if (PendingSubmission(id) ||
        (home != homepage_logins_.end() && home->second.first &&
         base::TimeTicks::Now() < home->second.second)) {
      return true;
    }
    auto it = seller_opens_.find(id);
    return (it != seller_opens_.end() && it->second->Active()) ||
           std::ranges::any_of(tasks_, [&](const auto& item) {
             const auto& other = item.second;
             return other.session_login && other.container_id == id &&
                    !IsTerminal(other.control);
           });
  }

  void ReadTaobaoTaskPage(const std::string& id,
                          PageTask& task,
                          const base::DictValue& request,
                          TaskReply reply) {
    auto* frame = TaskMainFrame(task);
    if (!frame) {
      std::move(reply).Run(TaskError("TASK_PAGE_NOT_READY"));
      return;
    }
    const GURL& url = frame->GetLastCommittedURL();
    if (!url.SchemeIs("https") ||
        (!url.DomainIs("taobao.com") && !url.DomainIs("tmall.com"))) {
      std::move(reply).Run(TaskError("TAOBAO_TASK_ORIGIN_UNSUPPORTED"));
      return;
    }
    const std::string href = Field(request, "href");
    const std::string keyword = Field(request, "keyword");
    if (href.size() > 8192 || keyword.size() > 240) {
      std::move(reply).Run(TaskError("TAOBAO_SHOP_LINK_INVALID"));
      return;
    }
    auto args = base::DictValue().Set("href", href).Set("keyword", keyword);
    if (!href.empty()) {
      task.taobao_shop_navigation =
          std::make_unique<TaobaoShopNavigation>(task.page.get(), GURL(href));
      task.followed_taobao_shop_id.clear();
    }
    task.busy = true;
    task.script_reply = std::move(reply);
    frame->ExecuteJavaScriptInIsolatedWorld(
        base::UTF8ToUTF16(std::string(kTaobaoTaskPage) + "(" +
                          base::WriteJson(args).value_or("{}") + ")"),
        base::BindOnce(&ShopService::TaobaoTaskPageDone, weak_.GetWeakPtr(), id,
                       task.target_id, frame->GetWeakDocumentPtr(), !href.empty()),
        ISOLATED_WORLD_ID_CHROME_INTERNAL);
  }

  void TaobaoTaskPageDone(const std::string& id,
                          const std::string& target_id,
                          content::WeakDocumentPtr document,
                          bool followed,
                          base::Value value) {
    auto found = tasks_.find(id);
    if (found == tasks_.end() || found->second.target_id != target_id) {
      return;
    }
    auto& task = found->second;
    auto reply = std::move(task.script_reply);
    task.busy = false;
    auto* frame = document.AsRenderFrameHostIfValid();
    if (!reply) {
      return;
    }
    if (!TaskTabMatches(task) || !frame || !frame->IsActive() ||
        task.page->GetPrimaryMainFrame() != frame || !value.is_dict()) {
      std::move(reply).Run(TaskError("TASK_PAGE_CHANGED", followed));
      return;
    }
    auto data = std::move(value.GetDict());
    if (const auto* error = data.FindString("error")) {
      if (followed) {
        task.taobao_shop_navigation.reset();
      }
      std::move(reply).Run(TaskError(*error));
      return;
    }
    if (followed) {
      if (Field(data, "status") == "started") {
        task.followed_taobao_shop_id = Field(data, "followedShopId");
      } else {
        task.taobao_shop_navigation.reset();
      }
    }
    if (data.FindBool("shelf").value_or(false) &&
        task.taobao_shop_navigation) {
      const auto shop_id = task.taobao_shop_navigation->ShopIdFor(frame);
      if (!shop_id.empty() &&
          (task.followed_taobao_shop_id.empty() ||
           task.followed_taobao_shop_id == shop_id)) {
        data.Set("followedShopId", shop_id);
      }
    }
    std::move(reply).Run(TaskReceipt(id, task).Set("result", std::move(data)));
  }

  void ExecuteTask(const std::string& id,
                   PageTask& task,
                   const base::DictValue& request,
                   const std::string& action,
                   TaskReply reply) {
    const auto requested_frame = request.FindInt("frameId");
    if (request.contains("frameId") &&
        (!requested_frame || *requested_frame <= 0)) {
      std::move(reply).Run(TaskError("INVALID_ARGUMENT"));
      return;
    }
    task.frame_id = requested_frame;
    task.frame_status.clear();
    task.frame_origin.clear();
    const auto refuse = [&](const char* code) {
      if (requested_frame) {
        SetTaskFrameStatus(task, code);
      } else if ((action == "click" || action == "query") &&
                 std::string_view(code) == "TASK_SNAPSHOT_STALE") {
        task.click_status = code;
        task.updated_at = base::Time::Now();
      }
      std::move(reply).Run(TaskError(code));
    };
    auto* main = TaskMainFrame(task);
    if (!main) {
      refuse("TASK_PAGE_NOT_READY");
      return;
    }
    if (!url::Origin::Create(task.page_url)
             .IsSameOriginWith(main->GetLastCommittedOrigin())) {
      refuse("TASK_ORIGIN_CHANGED");
      return;
    }
    auto* frame = main;
    if (requested_frame) {
      task.click_status.clear();
      frame = FindTaskFrame(*main, *requested_frame);
      if (!frame) {
        refuse("TASK_FRAME_NOT_FOUND");
        return;
      }
      if (const auto* blocker = TaskFrameBlocker(*frame, *main)) {
        refuse(blocker);
        return;
      }
      task.frame_origin = frame->GetLastCommittedOrigin().Serialize();
    }
    if (action == "wait") {
      StartTaskElementWait(id, task, request, *frame, std::move(reply));
      return;
    }
    const bool snapshot = action == "snapshot";
    auto snapshot_id = Field(request, "snapshotId");
    auto args = base::DictValue().Set("action", action)
                    .Set("origin", frame->GetLastCommittedOrigin().Serialize());
    if (snapshot) {
      snapshot_id = base::Uuid::GenerateRandomV4().AsLowercaseString();
    } else {
      const auto ref = request.FindInt("ref");
      if (snapshot_id.empty() || snapshot_id != task.snapshot_id) {
        refuse("TASK_SNAPSHOT_STALE");
        return;
      }
      if (task.snapshot_frame_id != requested_frame) {
        refuse(requested_frame ? "TASK_FRAME_TARGET_MISMATCH"
                               : "TASK_SNAPSHOT_STALE");
        return;
      }
      if (task.snapshot_document.AsRenderFrameHostIfValid() != frame ||
          task.snapshot_main_document.AsRenderFrameHostIfValid() != main) {
        refuse(requested_frame ? "TASK_FRAME_CHANGED" : "TASK_SNAPSHOT_STALE");
        return;
      }
      if (!ref || *ref < 1 || *ref > 150) {
        refuse("INVALID_ARGUMENT");
        return;
      }
      args.Set("ref", *ref);
      if (action == "fill") {
        const auto* value = request.FindString("value");
        if (!value || value->size() > 4096) {
          refuse("INVALID_ARGUMENT");
          return;
        }
        args.Set("value", *value);
      }
    }
    args.Set("snapshotId", snapshot_id);
    if (action == "query") {
      StartTaskQuery(id, task, request, *frame, std::move(args), std::move(reply));
      return;
    }
    if (action == "click") {
      task.query_step.clear();
      task.query_status.clear();
      task.wait_status.clear();
      task.click_status.clear();
    }
    if (requested_frame) {
      SetTaskFrameStatus(task, "running");
    }
    task.busy = true;
    task.script_reply = std::move(reply);
    task.snapshot_id.clear();
    frame->ExecuteJavaScriptInIsolatedWorld(
        base::UTF8ToUTF16(std::string(kShopTaskScript) + "(" +
                          base::WriteJson(args).value_or("{}") + ")"),
        base::BindOnce(&ShopService::TaskScriptDone, weak_.GetWeakPtr(), id,
                       task.target_id, main->GetWeakDocumentPtr(),
                       frame->GetWeakDocumentPtr(), snapshot,
                       action == "click", snapshot_id),
        ISOLATED_WORLD_ID_CHROME_INTERNAL);
  }

  void StartTaskQuery(const std::string& id,
                      PageTask& task,
                      const base::DictValue& request,
                      content::RenderFrameHost& frame,
                      base::DictValue args,
                      TaskReply reply) {
    const auto* options = request.FindDict("query");
    const auto step = options ? Field(*options, "step") : std::string();
    const int timeout = options ? options->FindInt("timeoutMs").value_or(0) : 0;
    if (step.empty() || step.size() > 240 ||
        step.find_first_of("\r\n") != std::string::npos ||
        timeout < 500 || timeout > 60000) {
      std::move(reply).Run(TaskError("INVALID_TASK_QUERY"));
      return;
    }
    auto signals = base::DictValue();
    for (auto key : {"results", "empty", "login", "loading"}) {
      if (std::string_view(key) == "loading" && !options->Find(key)) {
        continue;
      }
      const auto selector = Field(*options, key);
      if (selector.empty() || selector.size() > 256) {
        std::move(reply).Run(TaskError("INVALID_TASK_QUERY"));
        return;
      }
      signals.Set(key, selector);
    }
    if (signals.size() + 2 != options->size()) {
      std::move(reply).Run(TaskError("INVALID_TASK_QUERY"));
      return;
    }
    task.wait_status.clear();
    task.click_status.clear();
    task.query_status = "waiting";
    const auto duration = base::Milliseconds(timeout);
    auto& query = BeginTaskWait(id, task, frame, step, duration, std::move(reply));
    task.busy = true;
    args.Set("signals", std::move(signals));
    args.Set("queryId", query.id);
    args.Set("deadlineMs", (base::Time::Now() + duration)
                               .InMillisecondsFSinceUnixEpochIgnoringNull());
    RunQueryProbe(id, task, std::move(args), frame);
  }

  void StartTaskElementWait(const std::string& id,
                            PageTask& task,
                            const base::DictValue& request,
                            content::RenderFrameHost& frame,
                            TaskReply reply) {
    const auto* options = request.FindDict("wait");
    if (!options) {
      std::move(reply).Run(TaskError("INVALID_TASK_WAIT"));
      return;
    }
    const auto step = Field(*options, "step");
    const auto selector = Field(*options, "selector");
    const auto state = Field(*options, "state");
    const auto login = Field(*options, "login");
    const int timeout = options->FindInt("timeoutMs").value_or(0);
    const bool has_login = options->contains("login");
    if (step.empty() || step.size() > 240 ||
        step.find_first_of("\r\n") != std::string::npos ||
        selector.empty() || selector.size() > 256 ||
        (state != "attached" && state != "detached" && state != "visible") ||
        (has_login && (login.empty() || login.size() > 256)) ||
        options->size() != (has_login ? 5u : 4u) ||
        timeout < 500 || timeout > 60000) {
      std::move(reply).Run(TaskError("INVALID_TASK_WAIT"));
      return;
    }
    task.query_status.clear();
    task.click_status.clear();
    task.wait_status = "waiting";
    auto& wait = BeginTaskWait(id, task, frame, step, base::Milliseconds(timeout),
                               std::move(reply));
    wait.condition = base::DictValue()
                         .Set("selector", selector)
                         .Set("state", state)
                         .Set("login", login);
    PollTaskQuery(id, wait.id);
  }

  QueryWait& BeginTaskWait(const std::string& id,
                           PageTask& task,
                           content::RenderFrameHost& frame,
                           const std::string& step,
                           base::TimeDelta duration,
                           TaskReply reply) {
    task.query_step = step;
    task.updated_at = base::Time::Now();
    task.snapshot_id.clear();
    task.query = std::make_unique<QueryWait>();
    auto& query = *task.query;
    query.id = base::Uuid::GenerateRandomV4().AsLowercaseString();
    query.document = frame.GetWeakDocumentPtr();
    query.url = frame.GetLastCommittedURL();
    query.reply = std::move(reply);
    query.deadline.Start(
        FROM_HERE, duration,
        base::BindOnce(&ShopService::TaskQueryDeadline, weak_.GetWeakPtr(), id,
                       query.id));
    return query;
  }

  void RunQueryProbe(const std::string& id,
                     const PageTask& task,
                     base::DictValue args,
                     content::RenderFrameHost& frame) {
    frame.ExecuteJavaScriptInIsolatedWorld(
        base::UTF8ToUTF16(std::string(kShopTaskScript) + "(" +
                          base::WriteJson(args).value_or("{}") + ")"),
        base::BindOnce(&ShopService::TaskQueryProbeDone, weak_.GetWeakPtr(),
                       id, task.query->id),
        ISOLATED_WORLD_ID_CHROME_INTERNAL);
  }

  PageTask* FindTaskQuery(const std::string& id, const std::string& query_id) {
    auto found = tasks_.find(id);
    if (found == tasks_.end() || !found->second.query ||
        found->second.query->id != query_id) {
      return nullptr;
    }
    return &found->second;
  }

  void TaskQueryDeadline(const std::string& id, const std::string& query_id) {
    auto* task = FindTaskQuery(id, query_id);
    if (task) {
      FinishTaskQuery(id, *task, base::DictValue().Set(
          "outcome", QueryFrame(*task) ? "timeout" : "page-changed"));
    }
  }

  content::RenderFrameHost* QueryFrame(const PageTask& task) {
    auto* frame = task.query->document.AsRenderFrameHostIfValid();
    if (!frame || !TaskTabMatches(task) ||
        frame != task.page->GetPrimaryMainFrame() ||
        (!task.query->condition.empty() &&
         frame->GetLastCommittedURL() != task.query->url)) {
      return nullptr;
    }
    return frame;
  }

  void PollTaskQuery(const std::string& id, const std::string& query_id) {
    auto* task = FindTaskQuery(id, query_id);
    if (!task) {
      return;
    }
    auto* frame = QueryFrame(*task);
    if (!frame) {
      FinishTaskQuery(id, *task, base::DictValue().Set("outcome", "page-changed"));
      return;
    }
    auto args = base::DictValue()
                    .Set("origin", url::Origin::Create(task->page_url).Serialize());
    if (task->query->condition.empty()) {
      args.Set("action", "query-read");
      args.Set("queryId", query_id);
    } else {
      args.Set("action", "wait-read");
      args.Set("condition", task->query->condition.Clone());
    }
    RunQueryProbe(id, *task, std::move(args), *frame);
  }

  void TaskQueryProbeDone(const std::string& id,
                          const std::string& query_id,
                          base::Value value) {
    auto* task = FindTaskQuery(id, query_id);
    if (!task) {
      return;
    }
    task->busy = false;
    if (!QueryFrame(*task) || !value.is_dict()) {
      FinishTaskQuery(id, *task, base::DictValue().Set("outcome", "page-changed"));
      return;
    }
    auto data = std::move(value.GetDict());
    if (const auto* error = data.FindString("error")) {
      auto query = std::move(task->query);
      if (query->condition.empty()) {
        task->query_status = "query-error";
        task->click_status = *error;
      } else {
        task->wait_status = "wait-error";
      }
      task->updated_at = base::Time::Now();
      std::move(query->reply).Run(TaskError(*error));
      return;
    }
    if (Field(data, "outcome") == "pending") {
      base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
          FROM_HERE,
          base::BindOnce(&ShopService::PollTaskQuery, weak_.GetWeakPtr(), id, query_id),
          base::Milliseconds(200));
      return;
    }
    FinishTaskQuery(id, *task, std::move(data));
  }

  void FinishTaskQuery(const std::string& id,
                       PageTask& task,
                       base::DictValue result) {
    auto query = std::move(task.query);
    task.busy = false;
    const auto outcome = Field(result, "outcome");
    const bool is_element_wait = !query->condition.empty();
    (is_element_wait ? task.wait_status : task.query_status) = outcome;
    task.updated_at = base::Time::Now();
    if (outcome == "login-required") {
      SetTaskControl(task, TaskControl::kWaiting);
    }
    if (auto* frame = query->document.AsRenderFrameHostIfValid();
        !is_element_wait && frame && frame->IsRenderFrameLive()) {
      auto args = base::DictValue().Set("action", "query-clear")
                      .Set("origin", url::Origin::Create(task.page_url).Serialize())
                      .Set("queryId", query->id);
      frame->ExecuteJavaScriptInIsolatedWorld(
          base::UTF8ToUTF16(std::string(kShopTaskScript) + "(" +
                            base::WriteJson(args).value_or("{}") + ")"),
          {}, ISOLATED_WORLD_ID_CHROME_INTERNAL);
    }
    std::move(query->reply).Run(
        TaskReceipt(id, task).Set("result", std::move(result)));
  }

  void TaskScriptDone(const std::string& id,
                      const std::string& target_id,
                      content::WeakDocumentPtr main_document,
                      content::WeakDocumentPtr document,
                      bool snapshot,
                      bool click,
                      const std::string& snapshot_id,
                      base::Value value) {
    auto found = tasks_.find(id);
    if (found == tasks_.end() || found->second.target_id != target_id) {
      return;
    }
    auto& task = found->second;
    auto reply = std::move(task.script_reply);
    task.busy = false;
    auto* frame = document.AsRenderFrameHostIfValid();
    auto* main = main_document.AsRenderFrameHostIfValid();
    if (!task.page || !frame || !main || !frame->IsActive() ||
        task.page->GetPrimaryMainFrame() != main || !value.is_dict()) {
      const char* error =
          task.frame_id ? "TASK_FRAME_CHANGED" : "TASK_PAGE_CHANGED";
      if (task.frame_id) {
        SetTaskFrameStatus(task, error);
      } else if (click) {
        task.click_status = error;
        task.updated_at = base::Time::Now();
      }
      if (reply) {
        std::move(reply).Run(TaskError(error, !snapshot));
      }
      return;
    }
    auto data = std::move(value.GetDict());
    if (const auto* error = data.FindString("error")) {
      if (task.frame_id) {
        SetTaskFrameStatus(task, *error);
      } else if (click) {
        task.click_status = *error;
        task.updated_at = base::Time::Now();
      }
      if (reply) {
        std::move(reply).Run(TaskError(*error));
      }
      return;
    }
    if (task.frame_id) {
      SetTaskFrameStatus(
          task, snapshot ? "snapshot-ready" : click ? "dispatched" : "filled");
    } else if (click) {
      task.click_status = "dispatched";
      task.updated_at = base::Time::Now();
    }
    auto receipt = TaskReceipt(id, task);
    if (snapshot) {
      task.snapshot_id = snapshot_id;
      task.snapshot_document = document;
      task.snapshot_main_document = main_document;
      task.snapshot_frame_id = task.frame_id;
      receipt.Set("snapshotId", snapshot_id);
    }
    if (reply) {
      std::move(reply).Run(std::move(receipt).Set("result", std::move(data)));
    }
  }

  base::WeakPtr<content::WebContents> CreateBackgroundContainerTab(
      const std::string& id,
      const GURL& site,
      base::WeakPtr<BrowserWindowInterface>& window,
      std::string& error, std::optional<int> shared = std::nullopt) {
    // Bind the empty tab to the account before the CLI navigates it.
    const auto config = content::StoragePartitionConfig::Create(
        profile_, containers::kContainersStoragePartitionDomain, id, false);
    content::WebContents::CreateParams params(
        profile_, content::SiteInstance::CreateForFixedStoragePartition(
                      profile_, site, config));
    params.initially_hidden = true;
    params.desired_renderer_state = content::WebContents::CreateParams::
        kInitializeAndWarmupRendererProcess;
    auto contents = content::WebContents::Create(params);
    if (containers::GetContainerIdForWebContents(contents.get()) != id) {
      error = "CONTAINER_NAVIGATION_FAILED";
      return {};
    }
    PinUrlRoutingPage(contents.get());
    auto page = contents->GetWeakPtr();
    if (shared) {
      ForEachCurrentBrowserWindowInterfaceOrderedByActivation(
          [&](BrowserWindowInterface* candidate) {
            if (candidate->GetProfile() != profile_ ||
                candidate->GetSessionID().id() != *shared ||
                candidate->GetType() != BrowserWindowInterface::TYPE_NORMAL ||
                candidate->IsDeleteScheduled() || !candidate->GetWindow() ||
                !candidate->GetWindow()->IsVisible() || HasLiveTaskWindow(candidate) ||
                !candidate->GetTabStripModel()->GetActiveWebContents()) {
              return true;
            }
            window = candidate->GetWeakPtr();
            return false;
          });
      if (!window) {
        error = "BROWSER_WINDOW_REQUIRED";
        return {};
      }
      window->GetTabStripModel()->AddWebContents(
          std::move(contents), TabStripModel::kNoTab,
          ui::PAGE_TRANSITION_FROM_API, ADD_NONE);
      if (!page) {
        error = "CONTAINER_NAVIGATION_FAILED";
      }
      return page;
    }
    // A normal tab strip preserves container and popup semantics. Keep its
    // native window hidden until an explicit locate or takeover request.
    if (GetBrowserWindowCreationStatusForProfile(*profile_) !=
        BrowserWindowInterface::CreationStatus::kOk) {
      error = "BROWSER_WINDOW_REQUIRED";
      return {};
    }
    BrowserWindowCreateParams window_params(*profile_, false);
    window_params.user_title = "Ecom Agent";
    window_params.omit_from_session_restore = true;
    window_params.should_trigger_session_restore = false;
    auto* browser = CreateBrowserWindow(std::move(window_params));
    if (!browser) {
      error = "BROWSER_WINDOW_REQUIRED";
      return {};
    }
    window = browser->GetWeakPtr();
    auto* tabs = browser->GetTabStripModel();
    tabs->AddWebContents(std::move(contents), TabStripModel::kNoTab,
                         ui::PAGE_TRANSITION_FROM_API, ADD_NONE);
    if (!page) {
      error = "CONTAINER_NAVIGATION_FAILED";
    }
    return page;
  }

  void MigrateLegacyPlatformPresets() {
    for (const auto& container :
         containers::GetContainersFromPrefs(*profile_->GetPrefs())) {
      const auto* existing = Metadata().FindDict(container->id);
      if (!existing) {
        continue;
      }
      const auto platform = LegacyPresetPlatform(*existing);
      if (platform.empty()) {
        continue;
      }
      auto item = existing->Clone();
      item.Set("homeUrl", HomeUrl(item));
      item.Set("platform", std::string(platform));
      item.Remove("customPlatformName");
      item.Remove("customPlatformIconUrl");
      item.Remove("entryUrl");
      if (SupportsVerification(item)) {
        item.Set("state", "awaiting-login");
      }
      Store(container->id, std::move(item));
    }
  }

  void InvalidateLegacyBuyerChecks() {
    for (const auto& container :
         containers::GetContainersFromPrefs(*profile_->GetPrefs())) {
      const auto* existing = Metadata().FindDict(container->id);
      const auto* authentication =
          existing ? existing->FindDict("authentication") : nullptr;
      if (!authentication || Field(*authentication, "service") != "sycm" ||
          !UsesBuyerVerification(*existing)) {
        continue;
      }

      // A merchant result must not delay a storefront check after an upgrade.
      auto item = existing->Clone();
      for (const char* field : {"authentication", "candidate", "checkedAt",
                                "diagnostics", "expiry", "lastError"}) {
        item.Remove(field);
      }
      item.Set("state", "awaiting-login");
      Store(container->id, std::move(item));
    }
  }

  const base::DictValue& Metadata() {
    return profile_->GetPrefs()->GetDict(containers::prefs::kShopContainers);
  }
  void Store(const std::string& id, base::DictValue value) {
    ScopedDictPrefUpdate update(profile_->GetPrefs(),
                                containers::prefs::kShopContainers);
    update->Set(id, std::move(value));
  }
  std::string UpdateMetadata(const std::string& id,
                             const base::DictValue& request) {
    const auto* old = Metadata().FindDict(id);
    auto updated = old ? old->Clone() : base::DictValue();
    for (const char* key : {"platform", "accountType", "customPlatformName",
                            "entryUrl", "homeUrl", "webRtcPolicy", "browserLanguage",
                            "browserTimezone"}) {
      if (const auto* value = request.Find(key)) {
        updated.Set(key, value->Clone());
      }
    }
    if (Field(updated, "platform") == kWangdiantongPlatform &&
        HomeUrl(updated) == kWangdiantongLoginUrl) {
      if (auto enabled = request.FindBool("wdtAutoLogin")) {
        updated.Set("wdtAutoLogin", *enabled);
      }
    } else {
      updated.Remove("wdtAutoLogin");
    }
    if (UsesAlibaba1688Verification(updated) &&
        HomeUrl(updated) == kAlibaba1688Storefront) {
      if (auto enabled = request.FindBool("storefrontAutoLogin")) {
        updated.Set("storefrontAutoLogin", *enabled);
      }
    } else {
      updated.Remove("storefrontAutoLogin");
    }
    if (UsesBuyerVerification(updated) && HomeUrl(updated) == kBuyerHome) {
      if (auto enabled = request.FindBool("buyerAutoLogin")) {
        updated.Set("buyerAutoLogin", *enabled);
      }
    } else {
      updated.Remove("buyerAutoLogin");
    }
    if (auto enabled = request.FindBool("sellerAutoLogin");
        enabled && (Field(updated, "platform") == "pinduoduo" ||
                    GetXiaohongshuSurface(updated) == XiaohongshuSurface::kMerchant ||
                    (Field(updated, "platform") == "taobao" &&
                     !UsesBuyerVerification(updated)))) {
      updated.Set("sellerAutoLogin", *enabled);
    }
    if (old && Field(*old, "platform") != Field(updated, "platform")) {
      return "PLATFORM_CHANGE_REQUIRES_NEW_CONTAINER";
    }
    if (updated.Find("homeUrl") && !SafeEntry(Field(updated, "homeUrl"))) {
      return "INVALID_HOME_URL";
    }
    if (!ValidPlatform(updated)) {
      return "INVALID_PLATFORM_INPUT";
    }
    if (!old || UsesBuyerVerification(*old) != UsesBuyerVerification(updated) ||
        UsesAlibaba1688Verification(*old) !=
            UsesAlibaba1688Verification(updated) ||
        GetXiaohongshuSurface(*old) != GetXiaohongshuSurface(updated) ||
        GetFrontLoginCheck(*old) != GetFrontLoginCheck(updated)) {
      updated.Remove("candidate");
      for (const char* key : {"authentication", "diagnostics", "lastError",
                              "checkedAt", "expiry"}) {
        updated.Remove(key);
      }
      updated.Set("state", SupportsVerification(updated)
                               ? "awaiting-login"
                               : "verification-unavailable");
    }
    if (Field(updated, "platform") == "custom") {
      auto name = Field(updated, "customPlatformName");
      base::TrimWhitespaceASCII(name, base::TRIM_ALL, &name);
      updated.Set("customPlatformName", name);
      if (request.FindString("homeUrl")) {
        updated.Set("entryUrl", GURL(Field(updated, "homeUrl")).spec());
      }
    }
    updated.Set("homeUrl", HomeUrl(updated));
    Store(id, std::move(updated));
    return {};
  }
  void Configure(const std::string& id, const base::DictValue& request) {
    const auto platform = Field(request, "platform");
    auto item = base::DictValue().Set("platform", platform);
    if (platform == "custom") {
      auto name = Field(request, "customPlatformName");
      base::TrimWhitespaceASCII(name, base::TRIM_ALL, &name);
      item.Set("customPlatformName", name);
      const auto icon_url = Field(request, "customPlatformIconUrl");
      if (icon_url.size() <= 2048 && SafeEntry(icon_url)) {
        item.Set("customPlatformIconUrl", GURL(icon_url).spec());
      }
      item.Set("entryUrl",
               GURL(request.FindString("homeUrl") ? Field(request, "homeUrl")
                                                  : Field(request, "entryUrl"))
                   .spec());
    }
    item.Set("homeUrl", HomeUrl(request));
    if (platform == kWangdiantongPlatform && HomeUrl(item) == kWangdiantongLoginUrl) {
      item.Set("wdtAutoLogin", request.FindBool("wdtAutoLogin").value_or(false));
    }
    if (UsesAlibaba1688Verification(request) &&
        HomeUrl(request) == kAlibaba1688Storefront) {
      item.Set("storefrontAutoLogin",
               request.FindBool("storefrontAutoLogin").value_or(false));
    }
    if (UsesBuyerVerification(request) && HomeUrl(request) == kBuyerHome) {
      item.Set("buyerAutoLogin", request.FindBool("buyerAutoLogin").value_or(false));
    }
    if (Field(request, "platform") == "pinduoduo" ||
        GetXiaohongshuSurface(request) == XiaohongshuSurface::kMerchant ||
        (Field(request, "platform") == "taobao" && !UsesBuyerVerification(request))) {
      item.Set("sellerAutoLogin", request.FindBool("sellerAutoLogin").value_or(
          Field(request, "platform") != "xiaohongshu"));
    }
    item.Set("state", SupportsVerification(item) ? "awaiting-login"
                                                 : "verification-unavailable");
    if (const auto* type = request.FindString("accountType")) {
      item.Set("accountType", *type);
    }
    for (const char* key :
         {"webRtcPolicy", "browserLanguage", "browserTimezone"}) {
      if (const auto* value = request.FindString(key)) {
        item.Set(key, *value);
      }
    }
    Store(id, std::move(item));
  }
  base::DictValue UpdateGroups(const base::DictValue& request) {
    auto* prefs = profile_->GetPrefs();
    auto groups = prefs->GetList(containers::prefs::kShopGroups).Clone();
    // A second editor may have modified memberships while the dialog was open.
    const auto* expected = request.FindList("expectedGroups");
    if (!expected || *expected != groups) {
      return Error("GROUPS_CHANGED");
    }
    const auto method = Field(request, "method");
    auto id = Field(request, "groupId");
    auto it = std::ranges::find_if(groups, [&](const auto& entry) {
      return entry.is_dict() && Field(entry.GetDict(), "id") == id;
    });
    if (method == "shops.group-delete") {
      if (it == groups.end() || !request.FindBool("confirm").value_or(false)) {
        return Error("GROUP_DELETE_CONFIRMATION_REQUIRED");
      }
      groups.erase(it);
    } else if (method == "shops.group-assign") {
      const auto container = Field(request, "containerId");
      const auto* ids = request.FindList("groupIds");
      if (!ids || !containers::GetContainerFromPrefs(*prefs, container)) {
        return Error("INVALID_GROUP_MEMBER");
      }
      size_t selected = 0;
      for (auto& entry : groups) {
        auto& group = entry.GetDict();
        auto* members = group.FindList("members");
        if (!members) {
          return Error("INVALID_GROUP");
        }
        if (ids->contains(Field(group, "id"))) {
          ++selected;
          if (!members->contains(container)) {
            members->Append(container);
          }
        } else {
          members->EraseValue(base::Value(container));
        }
      }
      if (selected != ids->size()) {
        return Error("INVALID_GROUP");
      }
    } else {
      auto name = base::UTF8ToUTF16(Field(request, "name"));
      base::TrimWhitespace(name, base::TRIM_ALL, &name);
      if (name.empty() || name.size() > 40 || name == u"全部账号" ||
          name == u"未分类" ||
          base::EqualsCaseInsensitiveASCII(name, u"Uncategorized") ||
          base::EqualsCaseInsensitiveASCII(name, u"All accounts") ||
          std::ranges::any_of(name, [](char16_t c) { return c < 32; })) {
        return Error("INVALID_GROUP_NAME");
      }
      const auto label = base::UTF16ToUTF8(name);
      for (const auto& entry : groups) {
        if (Field(entry.GetDict(), "id") != id &&
            base::EqualsCaseInsensitiveASCII(Field(entry.GetDict(), "name"),
                                             label)) {
          return Error("DUPLICATE_GROUP");
        }
      }
      const auto* members = request.FindList("members");
      if (!members || (!id.empty() && it == groups.end())) {
        return Error("INVALID_GROUP");
      }
      base::ListValue valid;
      const auto accounts = containers::GetContainersFromPrefs(*prefs);
      for (const auto& member : *members) {
        if (!member.is_string() || valid.contains(member.GetString()) ||
            std::ranges::none_of(accounts, [&](const auto& account) {
              return account->id == member.GetString();
            })) {
          return Error("INVALID_GROUP_MEMBER");
        }
        valid.Append(member.Clone());
      }
      if (id.empty()) {
        id = base::Uuid::GenerateRandomV4().AsLowercaseString();
        groups.Append(base::DictValue().Set("id", id));
        it = groups.end() - 1;
      }
      it->GetDict().Set("name", label);
      it->GetDict().Set("members", std::move(valid));
    }
    prefs->SetList(containers::prefs::kShopGroups, std::move(groups));
    auto result = List();
    result.Set("groupId", id);
    return result;
  }

  base::DictValue List() {
    base::ListValue shops;
    for (const auto& c :
         containers::GetContainersFromPrefs(*profile_->GetPrefs())) {
      auto item = Metadata().FindDict(c->id)
                      ? Metadata().FindDict(c->id)->Clone()
                      : base::DictValue().Set("state", "unconfigured");
      item.Remove("encryptedCredentials");
      item.Remove("credentialOrigin");
      item.Remove("credentialImported");
      item.Set("verificationSupported", SupportsVerification(item));
      if (Field(item, "platform") == "taobao") {
        item.Set("accountType", UsesBuyerVerification(item) ? "buyer" : "merchant");
      }
      item.Set("homeUrl", HomeUrl(item));
      item.Set("id", c->id);
      item.Set("name", c->name);
      item.Set("icon", static_cast<int>(c->icon));
      item.Set("color",
               base::StringPrintf("#%06x", c->background_color & 0xFFFFFF));
      item.Set("openTabs", OpenTabCount(profile_, c->id));
      item.Set("checking", loaders_.contains(c->id) ||
          std::ranges::find(queue_, c->id, &QueuedCheck::id) != queue_.end());
      shops.Append(std::move(item));
    }
    return base::DictValue()
        .Set("ok", true)
        .Set("groups", profile_->GetPrefs()->GetList(
                           containers::prefs::kShopGroups).Clone())
        .Set("shops", std::move(shops));
  }
  void ScheduleChecks(bool manager_refresh, bool force) {
    if (!profile_ || !profile_->GetPrefs()->GetBoolean(
                         containers::prefs::kContainersEnabled)) {
      return;
    }
    for (const auto& container :
         containers::GetContainersFromPrefs(*profile_->GetPrefs())) {
      const auto* metadata = Metadata().FindDict(container->id);
      int64_t checked_at = 0;
      if (metadata) {
        base::StringToInt64(Field(*metadata, "checkedAt"), &checked_at);
      }
      const auto checked = checked_at > 0
          ? base::Time::FromSecondsSinceUnixEpoch(checked_at) : base::Time();
      const auto stagger = base::Seconds(base::PersistentHash(container->id) % 60);
      const auto now = base::Time::Now();
      if (!metadata || !SupportsVerification(*metadata) ||
          loaders_.contains(container->id)) {
        continue;
      }
      auto queued = std::ranges::find(queue_, container->id, &QueuedCheck::id);
      if (queued != queue_.end()) {
        queued->manual |= force;
        continue;
      }
      const auto* front_check = GetFrontLoginCheck(*metadata);
      const bool front_page_ready =
          front_check && Field(*metadata, "lastError") == front_check->page_required &&
          FindLoadedFrame(container->id, front_check->origin);
      const bool pinduoduo_login_retry =
          manager_refresh &&
          Field(*metadata, "platform") == "pinduoduo" &&
          Field(*metadata, "state") == "login-required" &&
          now - checked >= base::Seconds(30) &&
          FindLoadedFrame(container->id, kPinduoduoMerchantOrigin);
      if ((front_page_ready || pinduoduo_login_retry ||
           IsShopCheckDue(Field(*metadata, "state"), checked, now,
                          manager_refresh, force, stagger)) &&
          (force || !attempts_.contains(container->id) ||
           now - attempts_[container->id] >= base::Seconds(30))) {
        // A closed or unloaded Douyin tab does not invalidate a verified session.
        if (!force && front_check == &kDouyinFrontCheck &&
            Field(*metadata, "state") == "signed-in" &&
            !FindLoadedFrame(container->id, front_check->origin)) {
          continue;
        }
        queue_.push_back({container->id, force});
      }
    }
    PumpChecks();
  }
  void PumpChecks() {
    if (pump_timer_.IsRunning()) {
      return;
    }
    while (profile_ && loaders_.size() < 2 && !queue_.empty()) {
      auto [id, manual] = std::move(queue_.front());
      queue_.pop_front();
      if (!Metadata().FindDict(id) ||
          !SupportsVerification(*Metadata().FindDict(id)) ||
          loaders_.contains(id) ||
          (!manual && attempts_.contains(id) &&
           base::Time::Now() - attempts_[id] < base::Seconds(30))) {
        continue;
      }
      Verify(id, base::BindOnce(&ShopService::AutoChecked, weak_.GetWeakPtr()),
             manual);
      pump_timer_.Start(
          FROM_HERE, base::Seconds(3),
          base::BindOnce(&ShopService::PumpChecks, weak_.GetWeakPtr()));
      return;
    }
  }
  void AutoChecked(std::string) { PumpChecks(); }
  void ReadExpiry(const std::string& id) {
    const auto config = content::StoragePartitionConfig::Create(
        profile_, containers::kContainersStoragePartitionDomain, id, false);
    profile_->GetStoragePartition(config)
        ->GetCookieManagerForBrowserProcess()
        ->GetCookieList(
            GURL(kHome), net::CookieOptions::MakeAllInclusive(),
            net::CookiePartitionKeyCollection(),
            base::BindOnce(&ShopService::ExpiryRead, weak_.GetWeakPtr(), id));
  }
  void ExpiryRead(const std::string& id,
                  const net::CookieAccessResultList& cookies,
                  const net::CookieAccessResultList&) {
    if (!profile_ || !Metadata().FindDict(id)) {
      return;
    }
    base::Time earliest;
    bool session = false;
    for (const auto& result : cookies) {
      const auto& cookie = result.cookie;
      if (cookie.Name() != "cookie2" && cookie.Name() != "sgcookie" &&
          cookie.Name() != "unb") {
        continue;
      }
      if (!cookie.IsPersistent()) {
        session = true;
      } else if (cookie.ExpiryDate() > base::Time::Now() &&
                 (earliest.is_null() || cookie.ExpiryDate() < earliest)) {
        earliest = cookie.ExpiryDate();
      }
    }
    auto item = Metadata().FindDict(id)->Clone();
    base::DictValue expiry;
    expiry.Set("kind", session              ? "session"
                       : earliest.is_null() ? "unknown"
                                            : "cookie-reference");
    expiry.Set("checkedAt", base::NumberToString(base::Time::Now().ToTimeT()));
    if (!earliest.is_null()) {
      expiry.Set("cookieExpiresAt", base::NumberToString(earliest.ToTimeT()));
    }
    item.Set("expiry", std::move(expiry));
    Store(id, std::move(item));
  }
  void Redirected(const std::string& id,
                  const GURL&,
                  const net::RedirectInfo& redirect,
                  const network::mojom::URLResponseHead&,
                  std::vector<std::string>*) {
    auto found = loaders_.find(id);
    if (found == loaders_.end()) {
      return;
    }
    if (++found->second.redirects <= 3 &&
        url::Origin::Create(redirect.new_url) ==
            url::Origin::Create(GURL(kHome)) &&
        !redirect.new_url.has_username() && !redirect.new_url.has_password()) {
      return;
    }
    auto pending = std::move(found->second);
    loaders_.erase(found);
    if (Metadata().FindDict(id)) {
      auto item = Metadata().FindDict(id)->Clone();
      item.Set("state", "verification-required");
      item.Set("lastError", "LOGIN_REDIRECT");
      item.Set("diagnostics", base::DictValue()
                                  .Set("redirectSameOrigin",
                                       url::Origin::Create(redirect.new_url) ==
                                           url::Origin::Create(GURL(kHome)))
                                  .Set("redirectStatus", redirect.status_code));
      item.Set("checkedAt", base::NumberToString(base::Time::Now().ToTimeT()));
      Store(id, std::move(item));
    }
    Send(std::move(pending.callback), Error("LOGIN_REDIRECT"));
  }
  void Verify(const std::string& id, Reply callback, bool manual) {
    if (loaders_.contains(id)) {
      Send(std::move(callback), Error("BUSY"));
      return;
    }
    attempts_[id] = base::Time::Now();
    const auto& shop = *Metadata().FindDict(id);
    if (Field(shop, "platform") == "pinduoduo") {
      CheckAccountLogin(id, std::move(callback),
                        AccountLoginPlatform::kPinduoduo);
      return;
    }
    if (const auto* front_check = GetFrontLoginCheck(shop)) {
      CheckFrontLogin(id, std::move(callback), *front_check, manual);
      return;
    }
    if (GetXiaohongshuSurface(shop) == XiaohongshuSurface::kMerchant) {
      CheckAccountLogin(id, std::move(callback),
                        AccountLoginPlatform::kXiaohongshu);
      return;
    }
    if (UsesAlibaba1688Verification(shop)) {
      CheckAccountLogin(id, std::move(callback),
                        AccountLoginPlatform::kAlibaba1688);
      return;
    }
    if (UsesBuyerVerification(shop)) {
      loaders_[id] = {nullptr, std::move(callback), 0};
      ReadExpiry(id);
      ReadBuyerCookies(id, false);
      return;
    }
    auto resource = std::make_unique<network::ResourceRequest>();
    resource->url = GURL(kHome);
    resource->load_flags = net::LOAD_BYPASS_CACHE | net::LOAD_DISABLE_CACHE;
    resource->credentials_mode = network::mojom::CredentialsMode::kInclude;
    resource->redirect_mode = network::mojom::RedirectMode::kFollow;
    resource->site_for_cookies = net::SiteForCookies::FromUrl(resource->url);
    resource->request_initiator = url::Origin::Create(resource->url);
    resource->headers.SetHeader("Accept", "text/html,application/xhtml+xml");
    resource->headers.SetHeader("User-Agent", embedder_support::GetUserAgent());
    resource->mode = network::mojom::RequestMode::kNavigate;
    resource->destination = network::mojom::RequestDestination::kDocument;
    constexpr auto annotation =
        net::DefineNetworkTrafficAnnotation("ecom_shop_identity", R"(
      semantics { sender: "Ecom shop containers" description: "Checks shop identity in the selected container."
        trigger: "User requests shop verification." data: "Eligible container cookies." destination: WEBSITE }
      policy { cookies_allowed: YES cookies_store: "Selected container" setting: "Explicit shop verification."
        policy_exception_justification: "User managed local shop containers." })");
    auto loader =
        network::SimpleURLLoader::Create(std::move(resource), annotation);
    loader->SetTimeoutDuration(base::Seconds(8));
    loader->SetOnRedirectCallback(
        base::BindRepeating(&ShopService::Redirected, weak_.GetWeakPtr(), id));
    auto* pending = loader.get();
    loaders_[id] = {std::move(loader), std::move(callback), 0};
    ReadExpiry(id);
    const auto config = content::StoragePartitionConfig::Create(
        profile_, containers::kContainersStoragePartitionDomain, id, false);
    auto factory = profile_->GetStoragePartition(config)
                       ->GetURLLoaderFactoryForBrowserProcess();
    pending->DownloadToString(
        factory.get(),
        base::BindOnce(&ShopService::Verified, weak_.GetWeakPtr(), id),
        2 * 1024 * 1024);
  }
  void CheckAccountLogin(const std::string& id,
                         Reply callback,
                         AccountLoginPlatform platform) {
    auto request = std::make_unique<network::ResourceRequest>();
    switch (platform) {
      case AccountLoginPlatform::kPinduoduo:
        request->url = GURL(kPinduoduoLoginApi);
        request->method = "POST";
        break;
      case AccountLoginPlatform::kXiaohongshu:
        request->url = GURL(kXiaohongshuMerchantLoginApi);
        break;
      case AccountLoginPlatform::kAlibaba1688:
        request->url = GURL(kAlibaba1688AccountApi);
        request->referrer = GURL(kAlibaba1688Storefront);
        request->destination = network::mojom::RequestDestination::kScript;
        request->trusted_params = network::ResourceRequest::TrustedParams();
        request->trusted_params->isolation_info =
            net::IsolationInfo::CreateForInternalRequest(
                url::Origin::Create(request->referrer));
        break;
    }
    request->load_flags = net::LOAD_BYPASS_CACHE | net::LOAD_DISABLE_CACHE;
    request->credentials_mode = network::mojom::CredentialsMode::kInclude;
    request->redirect_mode = network::mojom::RedirectMode::kError;
    const GURL& site =
        request->referrer.is_empty() ? request->url : request->referrer;
    request->site_for_cookies = net::SiteForCookies::FromUrl(site);
    request->request_initiator = url::Origin::Create(site);
    request->headers.SetHeader(
        "Accept", platform == AccountLoginPlatform::kAlibaba1688
                      ? "*/*"
                      : "application/json");
    request->headers.SetHeader("User-Agent", embedder_support::GetUserAgent());
    constexpr auto annotation = net::DefineNetworkTrafficAnnotation(
        "ecom_platform_merchant_login_check", R"(
      semantics {
        sender: "Ecom shop containers"
        description: "Reads the current Pinduoduo or Xiaohongshu merchant login status or the 1688 storefront login status."
        trigger: "Periodic check or user refresh."
        data: "Selected container cookies. Pinduoduo also receives an empty JSON request."
        destination: WEBSITE
      }
      policy {
        cookies_allowed: YES
        cookies_store: "Selected container"
        setting: "Managed Pinduoduo, Xiaohongshu merchant, or 1688 storefront containers."
        policy_exception_justification: "User managed container login checks."
      })");
    auto loader =
        network::SimpleURLLoader::Create(std::move(request), annotation);
    loader->SetTimeoutDuration(base::Seconds(8));
    if (platform == AccountLoginPlatform::kXiaohongshu) {
      loader->SetAllowHttpErrorResults(true);
    } else if (platform == AccountLoginPlatform::kPinduoduo) {
      loader->AttachStringForUpload("{}", "application/json");
    }
    auto* pending = loader.get();
    loaders_[id] = {std::move(loader), std::move(callback), 0};
    const auto config = content::StoragePartitionConfig::Create(
        profile_, containers::kContainersStoragePartitionDomain, id, false);
    auto factory = profile_->GetStoragePartition(config)
                       ->GetURLLoaderFactoryForBrowserProcess();
    pending->DownloadToString(
        factory.get(),
        base::BindOnce(&ShopService::AccountLoginChecked, weak_.GetWeakPtr(),
                       id, platform),
        64 * 1024);
  }

  void AccountLoginChecked(const std::string& id,
                           AccountLoginPlatform platform,
                           std::optional<std::string> body) {
    const auto& loader = *loaders_.at(id).loader;
    const auto* response = loader.ResponseInfo();
    const int status = response && response->headers
                           ? response->headers->response_code()
                           : 0;
    const bool valid = body && loader.NetError() == net::OK;
    if (platform == AccountLoginPlatform::kXiaohongshu) {
      FinishSessionCheck(id, "xiaohongshu", "xiaohongshu-ark-seller-info",
                         valid ? ParseXiaohongshuMerchantLogin(status, *body)
                               : "unknown",
                         status);
      return;
    }
    if (platform == AccountLoginPlatform::kAlibaba1688) {
      FinishSessionCheck(id, "1688", "1688-storefront-account",
                         valid && status == 200
                             ? ParseAlibaba1688AccountLogin(*body)
                             : "unknown",
                         status);
      return;
    }
    FinishSessionCheck(id, "pinduoduo", "pinduoduo-merchant-check-login",
                       valid && status == 200
                           ? ParsePinduoduoMerchantLogin(*body)
                           : "unknown",
                       status);
  }

  content::RenderFrameHost* FindLoadedFrame(const std::string& id,
                                           const char* page_origin) {
    const auto origin = url::Origin::Create(GURL(page_origin));
    content::RenderFrameHost* target = nullptr;
    ForEachCurrentBrowserWindowInterfaceOrderedByActivation(
        [&](BrowserWindowInterface* browser) {
          if (browser->GetProfile() != profile_) {
            return true;
          }
          auto* tabs = browser->GetTabStripModel();
          for (int i = tabs ? tabs->count() - 1 : -1; i >= 0; --i) {
            auto* contents = tabs->GetWebContentsAt(i);
            auto* frame = contents->GetPrimaryMainFrame();
            if (frame && frame->IsRenderFrameLive() && !contents->IsLoading() &&
                frame->GetLastCommittedOrigin() == origin &&
                containers::GetContainerIdForWebContents(contents) == id) {
              target = frame;
              return false;
            }
          }
          return true;
        });
    return target;
  }

  void CheckFrontLogin(const std::string& id,
                       Reply callback,
                       FrontLoginCheck check,
                       bool manual) {
    auto* frame = FindLoadedFrame(id, check.origin);
    loaders_[id] = {nullptr, std::move(callback), 0};
    if (!frame) {
      if (manual && std::string_view(check.service) == kDouyinFrontCheck.service) {
        StartBackgroundDouyinCheck(id);
        return;
      }
      base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
          FROM_HERE,
          base::BindOnce(&ShopService::FinishSessionCheck, weak_.GetWeakPtr(),
                         id, std::string_view(check.service),
                         std::string_view(check.source),
                         std::string_view("unknown"), 0,
                         std::string_view(check.page_required)));
      return;
    }

    auto& pending = loaders_.at(id);
    pending.page_check_token = base::Uuid::GenerateRandomV4().AsLowercaseString();
    pending.page_timeout = std::make_unique<base::OneShotTimer>();
    pending.page_timeout->Start(
        FROM_HERE, base::Seconds(5),
        base::BindOnce(&ShopService::FrontLoginChecked,
                       weak_.GetWeakPtr(), id, check, pending.page_check_token,
                       content::WeakDocumentPtr(), base::Value()));
    frame->ExecuteJavaScriptInIsolatedWorld(
        check.script,
        base::BindOnce(&ShopService::FrontLoginChecked,
                       weak_.GetWeakPtr(), id, check, pending.page_check_token,
                       frame->GetWeakDocumentPtr()),
        ISOLATED_WORLD_ID_BRAVE_INTERNAL);
  }

  void StartBackgroundDouyinCheck(const std::string& id) {
    const GURL url(kDouyinFrontCheck.origin);
    const auto config = content::StoragePartitionConfig::Create(
        profile_, containers::kContainersStoragePartitionDomain, id, false);
    content::WebContents::CreateParams params(
        profile_, content::SiteInstance::CreateForFixedStoragePartition(
                      profile_, url, config));
    params.initially_hidden = true;
    params.is_never_composited = true;
    auto& pending = loaders_.at(id);
    pending.page = content::WebContents::Create(params);
    pending.page->SetAudioMuted(true);
    pending.page_check_token = base::Uuid::GenerateRandomV4().AsLowercaseString();
    pending.page_timeout = std::make_unique<base::OneShotTimer>();
    pending.page_timeout->Start(
        FROM_HERE, base::Seconds(15),
        base::BindOnce(&ShopService::FinishSessionCheck, weak_.GetWeakPtr(), id,
                       std::string_view(kDouyinFrontCheck.service),
                       std::string_view(kDouyinFrontCheck.source),
                       std::string_view("unknown"), 0,
                       std::string_view("LOGIN_CHECK_UNAVAILABLE")));
    pending.page->GetController().LoadURLWithParams(
        content::NavigationController::LoadURLParams(url));
    PollBackgroundDouyin(id, pending.page_check_token);
  }

  void PollBackgroundDouyin(const std::string& id, const std::string& token) {
    auto pending = loaders_.find(id);
    if (pending == loaders_.end() || pending->second.page_check_token != token) {
      return;
    }
    auto* page = pending->second.page.get();
    auto* frame = page->GetPrimaryMainFrame();
    if (!frame->IsRenderFrameLive() || page->IsLoading() ||
        frame->GetLastCommittedOrigin() !=
            url::Origin::Create(GURL(kDouyinFrontCheck.origin))) {
      BackgroundDouyinChecked(id, token, {}, {});
      return;
    }
    frame->ExecuteJavaScriptInIsolatedWorld(
        kDouyinFrontCheck.script,
        base::BindOnce(&ShopService::BackgroundDouyinChecked,
                       weak_.GetWeakPtr(), id, token, frame->GetWeakDocumentPtr()),
        ISOLATED_WORLD_ID_BRAVE_INTERNAL);
  }

  void BackgroundDouyinChecked(const std::string& id,
                               const std::string& token,
                               content::WeakDocumentPtr document,
                               base::Value result) {
    auto pending = loaders_.find(id);
    if (pending == loaders_.end() || pending->second.page_check_token != token) {
      return;
    }
    auto* frame = document.AsRenderFrameHostIfValid();
    const auto state = frame && frame->IsInPrimaryMainFrame() &&
                               result.is_string()
                           ? std::string_view(result.GetString())
                           : std::string_view();
    const auto now = base::TimeTicks::Now();
    auto& signed_out_since = pending->second.page_signed_out_since;
    if (state == "signed-out") {
      if (signed_out_since.is_null()) {
        signed_out_since = now;
      }
    } else {
      signed_out_since = {};
    }
    // The website can render a sign-in button before its session finishes loading.
    if (state == "authenticated" ||
        (!signed_out_since.is_null() &&
         now - signed_out_since >= base::Seconds(3))) {
      FinishSessionCheck(id, kDouyinFrontCheck.service, kDouyinFrontCheck.source,
                         state, 0);
      return;
    }
    base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
        FROM_HERE, base::BindOnce(&ShopService::PollBackgroundDouyin,
                                 weak_.GetWeakPtr(), id, token),
        base::Milliseconds(400));
  }

  void FrontLoginChecked(const std::string& id,
                         FrontLoginCheck check,
                         const std::string& token,
                         content::WeakDocumentPtr document,
                         base::Value result) {
    auto pending = loaders_.find(id);
    if (pending == loaders_.end() || pending->second.page_check_token != token) {
      return;
    }
    auto* frame = document.AsRenderFrameHostIfValid();
    const bool valid = frame && frame->IsInPrimaryMainFrame() &&
                       result.is_string();
    std::string_view state =
        valid ? std::string_view(result.GetString()) : "unknown";
    if (state != "authenticated" && state != "signed-out") {
      state = "unknown";
    }
    FinishSessionCheck(id, check.service, check.source, state, 0,
                       valid ? "LOGIN_CHECK_UNAVAILABLE"
                             : check.page_required);
  }

  void ReadBuyerCookies(const std::string& id, bool retried) {
    const auto config = content::StoragePartitionConfig::Create(
        profile_, containers::kContainersStoragePartitionDomain, id, false);
    profile_->GetStoragePartition(config)
        ->GetCookieManagerForBrowserProcess()
        ->GetCookieList(
            GURL(kBuyerApi), net::CookieOptions::MakeAllInclusive(),
            net::CookiePartitionKeyCollection(),
            base::BindOnce(&ShopService::BuyerCookiesRead, weak_.GetWeakPtr(),
                           id, retried));
  }
  void BuyerCookiesRead(const std::string& id, bool retried,
                       const net::CookieAccessResultList& cookies,
                       const net::CookieAccessResultList&) {
    if (!loaders_.contains(id)) {
      return;
    }
    std::string token;
    for (const auto& result : cookies) {
      if (result.cookie.Name() == "_m_h5_tk") {
        token = result.cookie.Value().substr(0, result.cookie.Value().find('_'));
        break;
      }
    }
    const auto timestamp = base::NumberToString(
        base::Time::Now().InMillisecondsSinceUnixEpoch());
    // MD5 is mandated by the site's MTop wire protocol, not a security choice.
    const auto material = token + "&" + timestamp + "&12574478&{}";
    std::array<uint8_t, MD5_DIGEST_LENGTH> digest;
    MD5(reinterpret_cast<const uint8_t*>(material.data()), material.size(),
        digest.data());
    auto resource = std::make_unique<network::ResourceRequest>();
    resource->url = GURL(std::string(kBuyerApi) +
        "?jsv=2.7.3&appKey=12574478&t=" + timestamp +
        "&sign=" + base::ToLowerASCII(base::HexEncode(digest)) +
        "&api=mtop.user.getUserSimple&v=1.0&type=originaljson&dataType=json&data=%7B%7D");
    resource->load_flags = net::LOAD_BYPASS_CACHE | net::LOAD_DISABLE_CACHE;
    resource->credentials_mode = network::mojom::CredentialsMode::kInclude;
    resource->redirect_mode = network::mojom::RedirectMode::kError;
    resource->site_for_cookies = net::SiteForCookies::FromUrl(GURL("https://www.taobao.com/"));
    resource->request_initiator = url::Origin::Create(GURL("https://www.taobao.com/"));
    resource->referrer = GURL("https://www.taobao.com/");
    resource->headers.SetHeader("Accept", "application/json");
    resource->headers.SetHeader("User-Agent", embedder_support::GetUserAgent());
    constexpr auto annotation =
        net::DefineNetworkTrafficAnnotation("ecom_buyer_login_check", R"(
      semantics { sender: "Ecom buyer login checks" description: "Checks the current buyer login using the same read-only user profile API as Taobao navigation. Returned profile values are discarded."
        trigger: "Periodic check or user refresh." data: "Selected container cookies and native MTop signature." destination: WEBSITE }
      policy { cookies_allowed: YES cookies_store: "Selected container" setting: "Taobao storefront containers."
        policy_exception_justification: "User requested container login monitoring." })");
    auto loader = network::SimpleURLLoader::Create(std::move(resource), annotation);
    loader->SetTimeoutDuration(base::Seconds(8));
    auto* pending = loader.get();
    loaders_.at(id).loader = std::move(loader);
    const auto config = content::StoragePartitionConfig::Create(
        profile_, containers::kContainersStoragePartitionDomain, id, false);
    pending->DownloadToString(
        profile_->GetStoragePartition(config)->GetURLLoaderFactoryForBrowserProcess().get(),
        base::BindOnce(&ShopService::BuyerVerified, weak_.GetWeakPtr(), id, retried),
        256 * 1024);
  }
  void BuyerVerified(const std::string& id, bool retried,
                     std::optional<std::string> body) {
    const auto& loader = loaders_.at(id).loader;
    const int status = loader->ResponseInfo() && loader->ResponseInfo()->headers
                           ? loader->ResponseInfo()->headers->response_code() : 0;
    const bool valid = body && loader->NetError() == net::OK && status == 200;
    // MTop may issue a fresh signing cookie on its first request. Only repeat
    // this read after an explicit token error, once, in the same partition.
    if (valid && !retried &&
        (body->find("FAIL_SYS_TOKEN_EMPTY::") != std::string::npos ||
         body->find("FAIL_SYS_TOKEN_EXPIRED::") != std::string::npos)) {
      ReadBuyerCookies(id, true);
      return;
    }
    FinishSessionCheck(id, "taobao", "taobao-user-simple-json",
                       valid ? ParseTaobaoBuyerLogin(*body) : "unknown", status);
  }

  void FinishSessionCheck(const std::string& id,
                          std::string_view service,
                          std::string_view source,
                          std::string_view state,
                          int status,
                          std::string_view unknown_error =
                              "LOGIN_CHECK_UNAVAILABLE") {
    auto pending = std::move(loaders_.at(id));
    loaders_.erase(id);
    const auto* metadata = Metadata().FindDict(id);
    if (!metadata ||
        !containers::GetContainerFromPrefs(*profile_->GetPrefs(), id)) {
      Send(std::move(pending.callback), Error("CONTAINER_NOT_FOUND"));
      return;
    }
    if (service == "xiaohongshu" &&
        GetXiaohongshuSurface(*metadata) !=
            (source == kXiaohongshuFrontSource ? XiaohongshuSurface::kFront
                                               : XiaohongshuSurface::kMerchant)) {
      Send(std::move(pending.callback), Error("LOGIN_CHECK_TARGET_CHANGED"));
      return;
    }
    if (service == kDouyinFrontCheck.service &&
        GetFrontLoginCheck(*metadata) != &kDouyinFrontCheck) {
      Send(std::move(pending.callback), Error("LOGIN_CHECK_TARGET_CHANGED"));
      return;
    }
    if (service == "1688" && !UsesAlibaba1688Verification(*metadata)) {
      Send(std::move(pending.callback), Error("LOGIN_CHECK_TARGET_CHANGED"));
      return;
    }
    auto item = metadata->Clone();
    const auto now = base::NumberToString(base::Time::Now().ToTimeT());
    auto auth = base::DictValue()
                    .Set("service", service)
                    .Set("source", source)
                    .Set("state", state)
                    .Set("checkedAt", now);
    if (state == "authenticated") {
      auth.Set("lastSuccessfulAt", now);
    }
    if (service == "taobao") {
      item.Set("accountType", "buyer");
    }
    item.Set("authentication", std::move(auth));
    item.Set("checkedAt", now);
    item.Set("state", state == "authenticated" ? "signed-in" :
                      state == "signed-out" ? "login-required" : "verification-required");
    item.Remove("candidate");
    item.Remove("diagnostics");
    item.Remove("lastError");
    if (state == "unknown") {
      item.Set("lastError", unknown_error);
      if (pending.loader) {
        item.Set("diagnostics", base::DictValue()
            .Set(service == "taobao" ? "buyerProbeHttpStatus" : "loginProbeHttpStatus",
                 status)
            .Set(service == "taobao" ? "buyerProbeNetworkError" : "loginProbeNetworkError",
                 pending.loader->NetError()));
      }
    }
    Store(id, std::move(item));
    Send(std::move(pending.callback), List());
  }
  void Verified(const std::string& id, std::optional<std::string> body) {
    auto pending = std::move(loaders_.at(id));
    loaders_.erase(id);
    auto loader = std::move(pending.loader);
    auto callback = std::move(pending.callback);
    if (!containers::GetContainerFromPrefs(*profile_->GetPrefs(), id) ||
        !Metadata().FindDict(id)) {
      Send(std::move(callback), Error("CONTAINER_NOT_FOUND"));
      return;
    }
    auto item = Metadata().FindDict(id)->Clone();
    item.Remove("candidate");
    item.Set("checkedAt", base::NumberToString(base::Time::Now().ToTimeT()));
    const bool trusted_page =
        body && loader->NetError() == net::OK && loader->ResponseInfo() &&
        loader->ResponseInfo()->headers &&
        loader->ResponseInfo()->headers->response_code() == 200 &&
        url::Origin::Create(loader->GetFinalURL()) ==
            url::Origin::Create(GURL(kHome));
    const auto identity =
        trusted_page ? ParseEmbeddedShopIdentity(*body) : std::nullopt;
    if (!identity) {
      base::DictValue diagnostics;
      diagnostics.Set("networkError", loader->NetError());
      diagnostics.Set("httpStatus",
                      loader->ResponseInfo() && loader->ResponseInfo()->headers
                          ? loader->ResponseInfo()->headers->response_code()
                          : 0);
      diagnostics.Set("hasBody", body.has_value());
      if (body) {
        diagnostics.Set("gConfigMarker",
                        body->find("g_config") != std::string::npos);
        diagnostics.Set("userInfoMarker",
                        body->find("userInfo") != std::string::npos);
        diagnostics.Set("loginPageMarker",
                        body->find("login.taobao.com") != std::string::npos);
        diagnostics.Set("challengeMarker",
                        body->find("punish") != std::string::npos ||
                            body->find("baxia") != std::string::npos);
        diagnostics.Set("metadataMarker",
                        body->find("metaCacheData") != std::string::npos);
        diagnostics.Set("shopIdField",
                        body->find("runAsShopId") != std::string::npos);
        diagnostics.Set("accountIdField",
                        body->find("loginUserId") != std::string::npos);
        diagnostics.Set("userIdField",
                        body->find("runAsUserId") != std::string::npos);
        base::DictValue field_shapes;
        for (const auto* key : {"runAsShopId", "loginUserId", "mainUserId",
                                "runAsUserId", "runAsShopTitle",
                                "runAsUserName", "mainUserName",
                                "loginUserName", "loginNick", "shopName"}) {
          std::string first;
          const std::string pattern =
              std::string(R"re(["']?)re") + key +
              R"re(["']?\s*[:=]\s*(["'0-9A-Za-z_]))re";
          if (re2::RE2::PartialMatch(*body, re2::RE2(pattern), &first)) {
            field_shapes.Set(key, first == "\"" || first == "'"
                                      ? "quoted-literal"
                                  : base::IsAsciiDigit(first[0])
                                      ? "numeric-literal"
                                      : "expression");
          } else {
            field_shapes.Set(key, "not-found");
          }
        }
        // Fixed field names and syntax classes only; values remain native.
        diagnostics.Set("identityFieldShapes", std::move(field_shapes));
        std::string block;
        bool object = re2::RE2::PartialMatch(
            *body,
            re2::RE2(
                R"re((?s)(?:window\.)?metaCacheData\s*=\s*(\{.+?\})\s*;)re"),
            &block);
        diagnostics.Set("objectAssignment", object);
        diagnostics.Set(
            "validJson",
            object && base::JSONReader::Read(
                          block, base::JSON_PARSE_CHROMIUM_EXTENSIONS)
                          .has_value());
        diagnostics.Set("jsonParseAssignment",
                        re2::RE2::PartialMatch(
                            *body, R"(metaCacheData\s*=\s*JSON\.parse)"));
      }
      item.Set("diagnostics", std::move(diagnostics));
      Store(id, std::move(item));
      if (trusted_page) {
        if (const auto token = ExtractSycmLegalityToken(*body)) {
          FetchPersonalView(id, *token, std::move(callback));
          return;
        }
      }
      ProbeLogin(id, std::move(callback));
      return;
    }
    IdentityVerified(id, *identity, std::move(callback), "sycm-embedded-metadata");
  }
  void IdentityVerified(const std::string& id,
                        const base::DictValue& identity,
                        Reply callback,
                        const std::string& source) {
    auto item = Metadata().FindDict(id)->Clone();
    item.Set("checkedAt", base::NumberToString(base::Time::Now().ToTimeT()));
    item.Set(
        "authentication",
        base::DictValue()
            .Set("state", "authenticated")
            .Set("service", "sycm")
            .Set("source", source)
            .Set("checkedAt", base::NumberToString(base::Time::Now().ToTimeT()))
            .Set("lastSuccessfulAt",
                 base::NumberToString(base::Time::Now().ToTimeT())));
    auto candidate = identity.Clone();
    candidate.Set("verifiedAt",
                  base::NumberToString(base::Time::Now().ToTimeT()));
    candidate.Set("source", source);
    const auto* bound = item.FindDict("identity");
    if (bound &&
        (Field(*bound, "shopId") != Field(candidate, "shopId") ||
         Field(*bound, "accountId") != Field(candidate, "accountId"))) {
      item.Set("state", "identity-mismatch");
      Store(id, std::move(item));
      Send(std::move(callback), Error("SHOP_IDENTITY_MISMATCH"));
      return;
    }
    item.Remove("lastError");
    item.Remove("diagnostics");
    const auto container =
        containers::GetContainerFromPrefs(*profile_->GetPrefs(), id);
    if (bound ||
        (container && container->name == Field(candidate, "platformName"))) {
      item.Set("identity", std::move(candidate));
      item.Set("state", "ready");
    } else {
      candidate.Set("candidateId",
                    base::Uuid::GenerateRandomV4().AsLowercaseString());
      item.Set("candidate", std::move(candidate));
      item.Set("state", "awaiting-confirmation");
    }
    Store(id, std::move(item));
    Send(std::move(callback), List());
  }
  void FetchPersonalView(const std::string& id,
                         const std::string& token,
                         Reply callback) {
    // This fixed endpoint and page-derived token stay inside the browser.
    // No caller-selected URL, credentials or script execution is introduced.
    // The platform emits a query-encoded token and appends it directly in its
    // own client. Preserve that representation; the parser excludes URL query
    // delimiters so it cannot change this fixed endpoint or add parameters.
    const GURL url(
        "https://sycm.taobao.com/custom/menu/getPersonalView.json?token=" + token);
    auto resource = std::make_unique<network::ResourceRequest>();
    resource->url = url;
    resource->load_flags = net::LOAD_BYPASS_CACHE | net::LOAD_DISABLE_CACHE;
    resource->credentials_mode = network::mojom::CredentialsMode::kInclude;
    resource->redirect_mode = network::mojom::RedirectMode::kError;
    resource->site_for_cookies = net::SiteForCookies::FromUrl(url);
    resource->request_initiator = url::Origin::Create(url);
    resource->headers.SetHeader("Accept", "application/json");
    resource->referrer = GURL(kHome);
    resource->mode = network::mojom::RequestMode::kCors;
    resource->headers.SetHeader("User-Agent", embedder_support::GetUserAgent());
    constexpr auto annotation =
        net::DefineNetworkTrafficAnnotation("ecom_shop_personal_view", R"(
      semantics { sender: "Ecom shop identity checks" description: "Reads the platform's fixed current-account identity endpoint using its own homepage token. Only whitelisted identity fields are retained."
        trigger: "User verification or automatic configured-account check." data: "Selected container cookies and page-provided request token." destination: WEBSITE }
      policy { cookies_allowed: YES cookies_store: "Selected container" setting: "Configured Taobao account verification."
        policy_exception_justification: "User managed local account containers." })");
    auto loader =
        network::SimpleURLLoader::Create(std::move(resource), annotation);
    loader->SetTimeoutDuration(base::Seconds(8));
    auto* pending = loader.get();
    loaders_[id] = {std::move(loader), std::move(callback), 0};
    const auto config = content::StoragePartitionConfig::Create(
        profile_, containers::kContainersStoragePartitionDomain, id, false);
    pending->DownloadToString(
        profile_->GetStoragePartition(config)
            ->GetURLLoaderFactoryForBrowserProcess()
            .get(),
        base::BindOnce(&ShopService::PersonalViewFetched, weak_.GetWeakPtr(), id),
        2 * 1024 * 1024);
  }
  void PersonalViewFetched(const std::string& id,
                           std::optional<std::string> body) {
    auto pending = std::move(loaders_.at(id));
    loaders_.erase(id);
    if (!Metadata().FindDict(id) ||
        !containers::GetContainerFromPrefs(*profile_->GetPrefs(), id)) {
      Send(std::move(pending.callback), Error("CONTAINER_NOT_FOUND"));
      return;
    }
    const int status = pending.loader->ResponseInfo() &&
                               pending.loader->ResponseInfo()->headers
                           ? pending.loader->ResponseInfo()->headers->response_code()
                           : 0;
    const auto identity = body && pending.loader->NetError() == net::OK &&
                                  status == 200
                              ? ParsePersonalViewShopIdentity(*body)
                              : std::nullopt;
    if (identity) {
      IdentityVerified(id, *identity, std::move(pending.callback),
                       "sycm-personal-view-json");
      return;
    }
    auto item = Metadata().FindDict(id)->Clone();
    auto diagnostics = item.FindDict("diagnostics")
                           ? item.FindDict("diagnostics")->Clone()
                           : base::DictValue();
    diagnostics.Set("identityProbeHttpStatus", status);
    diagnostics.Set("identityProbeNetworkError", pending.loader->NetError());
    diagnostics.Set("identityProbeValidIdentity", false);
    if (body) {
      const auto payload = base::JSONReader::Read(*body, base::JSON_PARSE_RFC);
      if (payload && payload->is_dict()) {
        if (const auto code = payload->GetDict().FindInt("code")) {
          diagnostics.Set("identityProbeCode", *code);
        }
        const auto* message = payload->GetDict().FindString("message");
        if (!message) {
          message = payload->GetDict().FindString("msg");
        }
        if (message) {
          base::DictValue classification;
          classification.Set("token",
                             base::ToLowerASCII(*message).find("token") !=
                                 std::string::npos);
          for (const auto* word : {"过期", "登录", "权限", "参数", "非法", "验证"}) {
            classification.Set(word, message->find(word) != std::string::npos);
          }
          diagnostics.Set("identityProbeMessageClass", std::move(classification));
          const auto query = pending.loader->GetFinalURL().query();
          diagnostics.Set("identityProbeMessage",
                          RedactIdentityError(
                              *message, query.starts_with("token=")
                                            ? query.substr(6)
                                            : std::string_view()));
        }
        if (const auto* data = payload->GetDict().FindDict("data")) {
          base::DictValue types;
          for (const auto* key : {"runAsShopId", "loginUserId", "mainUserId",
                                  "runAsShopTitle", "runAsUserName",
                                  "mainUserName"}) {
            const auto* value = data->Find(key);
            types.Set(key, value ? base::Value::GetTypeName(value->type())
                                 : "missing");
          }
          diagnostics.Set("identityProbeFieldTypes", std::move(types));
        }
      }
    }
    item.Set("diagnostics", std::move(diagnostics));
    Store(id, std::move(item));
    ProbeLogin(id, std::move(pending.callback));
  }
  // A successful registered SYCM JSON operation proves service login, not a
  // particular shop identity. Business values are inspected here and discarded.
  void ProbeLogin(const std::string& id, Reply callback) {
    base::Time::Exploded day;
    (base::Time::Now() - base::Days(1)).LocalExplode(&day);
    const auto date = base::StringPrintf("%04d-%02d-%02d", day.year, day.month,
                                         day.day_of_month);
    const GURL url(
        "https://sycm.taobao.com/bda/tradinganaly/overview/"
        "get_summary.json?dateType=recent1&device=0&dateRange=" +
        date + "%7C" + date);
    auto resource = std::make_unique<network::ResourceRequest>();
    resource->url = url;
    resource->load_flags = net::LOAD_BYPASS_CACHE | net::LOAD_DISABLE_CACHE;
    resource->credentials_mode = network::mojom::CredentialsMode::kInclude;
    resource->redirect_mode = network::mojom::RedirectMode::kError;
    resource->site_for_cookies = net::SiteForCookies::FromUrl(url);
    resource->request_initiator = url::Origin::Create(url);
    resource->headers.SetHeader("Accept", "application/json");
    resource->referrer = GURL(kHome);
    resource->mode = network::mojom::RequestMode::kCors;
    resource->headers.SetHeader("User-Agent", embedder_support::GetUserAgent());
    constexpr auto annotation =
        net::DefineNetworkTrafficAnnotation("ecom_shop_login_check", R"(
      semantics { sender: "Ecom shop login checks" description: "Checks whether the selected container can access a fixed read-only SYCM endpoint. Business values are discarded."
        trigger: "Periodic check or user refresh in shop manager." data: "Selected container cookies and previous-day date." destination: WEBSITE }
      policy { cookies_allowed: YES cookies_store: "Selected container" setting: "Configured Taobao shop containers."
        policy_exception_justification: "User requested automatic login monitoring." })");
    auto loader =
        network::SimpleURLLoader::Create(std::move(resource), annotation);
    loader->SetTimeoutDuration(base::Seconds(8));
    loader->SetAllowHttpErrorResults(true);
    auto* pending = loader.get();
    loaders_[id] = {std::move(loader), std::move(callback), 0};
    const auto config = content::StoragePartitionConfig::Create(
        profile_, containers::kContainersStoragePartitionDomain, id, false);
    pending->DownloadToString(
        profile_->GetStoragePartition(config)
            ->GetURLLoaderFactoryForBrowserProcess()
            .get(),
        base::BindOnce(&ShopService::LoginProbed, weak_.GetWeakPtr(), id),
        2 * 1024 * 1024);
  }
  void LoginProbed(const std::string& id, std::optional<std::string> body) {
    auto pending = std::move(loaders_.at(id));
    loaders_.erase(id);
    if (!Metadata().FindDict(id) ||
        !containers::GetContainerFromPrefs(*profile_->GetPrefs(), id)) {
      Send(std::move(pending.callback), Error("CONTAINER_NOT_FOUND"));
      return;
    }
    auto item = Metadata().FindDict(id)->Clone();
    const int status =
        pending.loader->ResponseInfo() &&
                pending.loader->ResponseInfo()->headers
            ? pending.loader->ResponseInfo()->headers->response_code()
            : 0;
    auto payload =
        body && pending.loader->NetError() == net::OK && status == 200
            ? base::JSONReader::Read(*body, base::JSON_PARSE_RFC)
            : std::nullopt;
    const auto* envelope =
        payload && payload->is_dict() ? &payload->GetDict() : nullptr;
    const auto code = envelope ? envelope->FindInt("code") : std::nullopt;
    const auto* data = envelope ? envelope->FindDict("data") : nullptr;
    const bool authenticated =
        code == 0 && data && data->Find("payAmt") && data->Find("uv");
    const auto now = base::NumberToString(base::Time::Now().ToTimeT());
    auto auth = item.FindDict("authentication")
                    ? item.FindDict("authentication")->Clone()
                    : base::DictValue();
    auth.Set("state", authenticated                   ? "authenticated"
                      : code == 5810 || status == 401 ? "signed-out"
                                                      : "unknown");
    auth.Set("service", "sycm");
    auth.Set("source", "sycm-authenticated-json");
    auth.Set("checkedAt", now);
    if (authenticated) {
      auth.Set("lastSuccessfulAt", now);
    }
    item.Set("authentication", std::move(auth));
    item.Set("checkedAt", now);
    if (auto* diagnostics = item.FindDict("diagnostics")) {
      diagnostics->Set("loginProbeHttpStatus", status);
      diagnostics->Set("loginProbeNetworkError", pending.loader->NetError());
      diagnostics->Set("loginProbeHasData", data != nullptr);
      if (code) {
        diagnostics->Set("loginProbeCode", *code);
      }
    }
    if (authenticated) {
      // Keep identity binding separate: successful data access cannot identify
      // which shop owns the session.
      item.Set("state", "signed-in");
      item.Remove("lastError");
      Store(id, std::move(item));
      Send(std::move(pending.callback), List());
    } else {
      item.Set("state", code == 5810 || status == 401
                            ? "login-required"
                            : "verification-required");
      item.Set("lastError", "LOGIN_CHECK_UNAVAILABLE");
      Store(id, std::move(item));
      Send(std::move(pending.callback), Error("LOGIN_CHECK_UNAVAILABLE"));
    }
  }
  raw_ptr<Profile> profile_;
  struct PendingCheck {
    std::unique_ptr<network::SimpleURLLoader> loader;
    Reply callback;
    int redirects = 0;
    std::string page_check_token = {};
    std::unique_ptr<base::OneShotTimer> page_timeout = nullptr;
    std::unique_ptr<content::WebContents> page = nullptr;
    base::TimeTicks page_signed_out_since = {};
  };
  struct QueuedCheck {
    std::string id;
    bool manual;
  };
  struct DeletePlan {
    std::string token;
    std::string name;
    base::Time created;
  };
  std::map<std::string, std::vector<Reply>> login_checks_;
  std::map<std::string, base::TimeTicks> submissions_;
  std::map<std::string,
           std::pair<base::WeakPtr<content::WebContents>, base::TimeTicks>>
      homepage_logins_;
  std::map<std::string, PendingCheck> loaders_;
  std::map<std::string, DeletePlan> delete_plans_;
  std::map<std::string, PageTask> tasks_;
  base::WeakPtr<content::WebContents> interacting_;
  bool keyboard_activity_ = false;
  int motion_ms_ = 3000;
  int interaction_ms_ = 5000;
  int leave_ms_ = 500;
  base::RepeatingTimer leave_timer_;
  std::unique_ptr<views::EventMonitor> input_monitor_;
  std::map<std::string, std::unique_ptr<SellerOpen>> seller_opens_;
  base::ScopedObservation<content::DownloadManager,
                          content::DownloadManager::Observer>
      download_manager_{this};
  base::ScopedMultiSourceObservation<download::DownloadItem,
                                     download::DownloadItem::Observer>
      download_items_{this};
  std::deque<QueuedCheck> queue_;
  std::map<std::string, base::Time> attempts_;
  base::RepeatingTimer timer_;
  base::RepeatingTimer task_timer_;
  base::OneShotTimer pump_timer_;
  base::WeakPtrFactory<ShopService> weak_{this};
};
class StoredUsernameLookup final : public password_manager::PasswordStoreConsumer {
 public:
  StoredUsernameLookup(std::string realm,
                       base::OnceCallback<void(std::string)> callback)
      : realm_(std::move(realm)), callback_(std::move(callback)) {}

  void Start(password_manager::PasswordStoreInterface& store, const GURL& url) {
    store.GetLogins({password_manager::PasswordForm::Scheme::kHtml, realm_, url},
                    weak_.GetWeakPtr());
  }

  void OnGetPasswordStoreResultsOrErrorFrom(
      password_manager::PasswordStoreInterface*,
      base::expected<std::vector<password_manager::StoredCredential>,
                     password_manager::PasswordStoreBackendError> results) override {
    std::u16string username;
    if (results.has_value()) {
      for (const auto& login : *results) {
        if (login.signon_realm != realm_ || login.username_value.empty() ||
            login.blocked_by_user) {
          continue;
        }
        if (!username.empty() && username != login.username_value) {
          username.clear();
          break;
        }
        username = login.username_value;
      }
    }
    std::move(callback_).Run(base::UTF16ToUTF8(username));
  }

 private:
  std::string realm_;
  base::OnceCallback<void(std::string)> callback_;
  base::WeakPtrFactory<StoredUsernameLookup> weak_{this};
};

class ShopSettingsHandler final : public content::WebUIMessageHandler {
 public:
  void RegisterMessages() override {
    web_ui()->RegisterMessageCallback(
        "ecomShopCommand", base::BindRepeating(&ShopSettingsHandler::Handle,
                                               base::Unretained(this)));
    web_ui()->RegisterMessageCallback(
        "ecomShopCredentials",
        base::BindRepeating(&ShopSettingsHandler::HandleCredentials,
                            base::Unretained(this)));
  }
  void OnJavascriptDisallowed() override { weak_.InvalidateWeakPtrs(); }

 private:
  void HandleCredentials(const base::ListValue& args) {
    if ((args.size() < 5 || args.size() > 7) ||
        !std::all_of(args.begin(), args.end(),
                     [](const base::Value& value) { return value.is_string(); })) {
      return;
    }
    AllowJavascript();
    auto* profile = Profile::FromWebUI(web_ui());
    const auto& id = args[1].GetString();
    auto reply = args[0].Clone();
    if (profile->IsOffTheRecord() ||
        !base::Uuid::ParseLowercase(id).is_valid() ||
        !containers::GetContainerFromPrefs(*profile->GetPrefs(), id)) {
      ResolveJavascriptCallback(reply, base::Value(Error("CONTAINER_NOT_FOUND")));
      return;
    }
    const auto* shop = profile->GetPrefs()
                           ->GetDict(containers::prefs::kShopContainers)
                           .FindDict(id);
    auto seller_account = args.size() >= 6 ? args[5].GetString() : std::string();
    base::TrimWhitespaceASCII(seller_account, base::TRIM_ALL, &seller_account);
    if (args[2].GetString().empty() && args[3].GetString().empty() &&
        args[4].GetString().empty() && seller_account.empty()) {
      const auto* origin = shop ? shop->FindString("credentialOrigin") : nullptr;
      auto result = base::DictValue().Set("ok", true).Set(
          "origin",
          EffectiveContainerPasswordOrigin(profile, id, origin ? *origin : ""));
      const auto* encrypted =
          shop ? shop->FindString("encryptedCredentials") : nullptr;
      result.Set("hasPassword", encrypted && !encrypted->empty());
      auto* crypto = g_browser_process->os_crypt_async();
      if (crypto && origin && encrypted) {
        // The password-store fallback can request the encryptor again.
        crypto->GetInstance(base::BindPostTaskToCurrentDefault(base::BindOnce(
            &ShopSettingsHandler::ReadCredentialUsername, weak_.GetWeakPtr(),
            std::move(reply), id, *encrypted, std::move(result))));
      } else {
        ResolveJavascriptCallback(reply, base::Value(std::move(result)));
      }
      return;
    }
    const auto& site = args[2].GetString();
    const auto& username = args[3].GetString();
    const auto& password = args[4].GetString();
    const bool wangdiantong =
        shop && Field(*shop, "platform") == kWangdiantongPlatform;
    if (site.size() > 2048 || !SafeEntry(site) || username.empty() ||
        username.size() > 1024 || password.empty() || password.size() > 4096) {
      ResolveJavascriptCallback(reply, base::Value(Error("INVALID_CREDENTIALS")));
      return;
    }
    const auto origin = EffectiveContainerPasswordOrigin(
        profile, id, url::Origin::Create(GURL(site)).Serialize());
    if ((wangdiantong &&
         (seller_account.empty() || seller_account.size() > 1024 ||
          origin != url::Origin::Create(GURL(kWangdiantongLoginUrl)).Serialize())) ||
        (!wangdiantong && !seller_account.empty())) {
      ResolveJavascriptCallback(
          reply, base::Value(Error("INVALID_WANGDIANTONG_CREDENTIALS")));
      return;
    }
    auto* crypto = g_browser_process->os_crypt_async();
    if (!crypto) {
      ResolveJavascriptCallback(reply, base::Value(Error("ENCRYPTION_UNAVAILABLE")));
      return;
    }
    auto credentials = base::DictValue()
                           .Set("containerId", id)
                           .Set("origin", origin)
                           .Set("username", username)
                           .Set("password", password);
    if (wangdiantong) {
      credentials.Set("sellerAccount", seller_account);
    }
    if (args.size() == 7 && shop && Field(*shop, "platform") == "custom") {
      const GURL home(args[6].GetString());
      if (IsMaterialLogin(home) && GURL(HomeUrl(*shop)) == home &&
          url::Origin::Create(home).Serialize() == origin) {
        credentials.Set("autoHome", home.spec());
      }
    }
    auto payload = base::WriteJson(credentials);
    if (!payload) {
      ResolveJavascriptCallback(reply, base::Value(Error("INVALID_CREDENTIALS")));
      return;
    }
    // Password-store initialization also requests the encryptor.
    crypto->GetInstance(base::BindPostTaskToCurrentDefault(base::BindOnce(
        &ShopSettingsHandler::SaveCredentials, weak_.GetWeakPtr(),
        std::move(reply), id, origin, std::move(*payload))));
  }

  void ReadCredentialUsername(
      base::Value reply,
      std::string id,
      std::string encrypted,
      base::DictValue result,
      scoped_refptr<os_crypt_async::Encryptor> encryptor) {
    if (!IsJavascriptAllowed()) {
      return;
    }
    const auto* shop = Profile::FromWebUI(web_ui())->GetPrefs()
                           ->GetDict(containers::prefs::kShopContainers)
                           .FindDict(id);
    const auto* current = shop ? shop->FindString("encryptedCredentials") : nullptr;
    const auto* saved_origin = shop ? shop->FindString("credentialOrigin") : nullptr;
    std::string ciphertext;
    std::string plaintext;
    if (current && *current == encrypted && encryptor &&
        base::Base64Decode(encrypted, &ciphertext) &&
        encryptor->DecryptString(ciphertext, &plaintext)) {
      auto data = base::JSONReader::ReadDict(plaintext, base::JSON_PARSE_RFC);
      if (data && saved_origin && Field(*data, "containerId") == id &&
          Field(*data, "origin") == *saved_origin) {
        if (const auto* username = data->FindString("username")) {
          result.Set("username", *username);
        }
        if (Field(*shop, "platform") == kWangdiantongPlatform) {
          if (const auto* seller = data->FindString("sellerAccount")) {
            result.Set("sellerAccount", *seller);
          }
        }
      }
    }
    if (!result.FindString("username") && current && *current == encrypted) {
      const GURL origin(Field(result, "origin"));
      auto* store = GetContainerPasswordStore(Profile::FromWebUI(web_ui()), id);
      if (store && origin.SchemeIs("https")) {
        auto lookup = std::make_unique<StoredUsernameLookup>(
            origin.spec(),
            base::BindOnce(&ShopSettingsHandler::FinishUsernameLookup,
                           weak_.GetWeakPtr(), std::move(reply),
                           std::move(result)));
        auto* pending = lookup.get();
        username_lookup_ = std::move(lookup);
        pending->Start(*store, origin);
        return;
      }
    }
    ResolveJavascriptCallback(reply, base::Value(std::move(result)));
  }

  void FinishUsernameLookup(base::Value reply,
                            base::DictValue result,
                            std::string username) {
    if (IsJavascriptAllowed()) {
      if (!username.empty()) {
        result.Set("username", std::move(username));
      }
      ResolveJavascriptCallback(reply, base::Value(std::move(result)));
    }
  }

  void SaveCredentials(base::Value reply,
                       std::string id,
                       std::string origin,
                       std::string payload,
                       scoped_refptr<os_crypt_async::Encryptor> encryptor) {
    auto* profile = Profile::FromWebUI(web_ui());
    if (!containers::GetContainerFromPrefs(*profile->GetPrefs(), id)) {
      ResolveJavascriptCallback(reply, base::Value(Error("CONTAINER_NOT_FOUND")));
      return;
    }
    std::string ciphertext;
    if (!encryptor || !encryptor->IsEncryptionAvailable() ||
        !encryptor->EncryptString(payload, &ciphertext)) {
      ResolveJavascriptCallback(reply, base::Value(Error("ENCRYPTION_UNAVAILABLE")));
      return;
    }
    ScopedDictPrefUpdate update(profile->GetPrefs(),
                                containers::prefs::kShopContainers);
    auto* shop = update->EnsureDict(id);
    shop->Set("credentialOrigin", origin);
    shop->Set("encryptedCredentials", base::Base64Encode(ciphertext));
    shop->Set("credentialImported", true);
    auto data = base::JSONReader::ReadDict(payload, base::JSON_PARSE_RFC);
    if (data && data->FindString("username") && data->FindString("password")) {
      AddContainerPassword(profile, id, origin, *data->FindString("username"),
                           *data->FindString("password"));
    }
    ResolveJavascriptCallback(
        reply, base::Value(base::DictValue().Set("ok", true).Set("origin", origin)));
  }

  void Handle(const base::ListValue& args) {
    if (args.size() != 2 || !args[0].is_string() || !args[1].is_string()) {
      return;
    }
    AllowJavascript();
    RunShopCommand(Profile::FromWebUI(web_ui()), args[1].GetString(),
                   base::BindOnce(&ShopSettingsHandler::Done,
                                  weak_.GetWeakPtr(), args[0].Clone()));
  }
  void Done(base::Value id, std::string value) {
    if (IsJavascriptAllowed()) {
      ResolveJavascriptCallback(id, base::Value(value));
    }
  }
  std::unique_ptr<StoredUsernameLookup> username_lookup_;
  base::WeakPtrFactory<ShopSettingsHandler> weak_{this};
};
}  // namespace

bool IsTaobaoBuyerContainer(Profile* profile, std::string_view container_id) {
  if (container_id.empty() ||
      !profile->GetPrefs()->FindPreference(containers::prefs::kShopContainers)) {
    return false;
  }
  const auto* shop = profile->GetPrefs()
                         ->GetDict(containers::prefs::kShopContainers)
                         .FindDict(container_id);
  return shop && UsesBuyerVerification(*shop);
}

bool IsMerchantShopContainer(Profile* profile, std::string_view container_id) {
  if (container_id.empty() ||
      !profile->GetPrefs()->FindPreference(containers::prefs::kShopContainers)) {
    return false;
  }
  const auto* shop = profile->GetPrefs()
                         ->GetDict(containers::prefs::kShopContainers)
                         .FindDict(container_id);
  return shop && Platform(Field(*shop, "platform")) &&
         Field(*shop, "platform") != kWangdiantongPlatform &&
         !UsesBuyerVerification(*shop) &&
         GetXiaohongshuSurface(*shop) != XiaohongshuSurface::kFront;
}

bool IsTaobaoMerchantContainer(Profile* profile, std::string_view container_id) {
  if (!IsMerchantShopContainer(profile, container_id)) return false;
  const auto* shop = profile->GetPrefs()
                         ->GetDict(containers::prefs::kShopContainers)
                         .FindDict(container_id);
  return shop && Field(*shop, "platform") == "taobao";
}

GURL GetShopHomepage(Profile* profile, const std::string& container_id) {
  if (!profile->IsRegularProfile() || container_id.empty() ||
      !profile->GetPrefs()->FindPreference(containers::prefs::kShopContainers)) {
    return GURL();
  }
  const auto* shop = profile->GetPrefs()
                         ->GetDict(containers::prefs::kShopContainers)
                         .FindDict(container_id);
  const auto homepage = shop ? HomeUrl(*shop) : std::string();
  return SafeEntry(homepage) ? GURL(homepage) : GURL();
}

void MaybeSelectShopHomepageLogin(content::NavigationHandle* navigation) {
  if (!navigation ||
      (navigation->GetURL() != GURL(kDouyinLoginUrl) &&
       navigation->GetURL() != GURL(kWangdiantongLoginUrl)) ||
      !base::FeatureList::IsEnabled(containers::features::kContainers)) {
    return;
  }
  auto* contents = navigation->GetWebContents();
  auto* profile = Profile::FromBrowserContext(contents->GetBrowserContext());
  if (!profile->IsRegularProfile() ||
      !profile->GetPrefs()->FindPreference(containers::prefs::kShopContainers)) {
    return;
  }
  const auto id = containers::GetContainerIdForWebContents(contents);
  const auto* shop = profile->GetPrefs()
                         ->GetDict(containers::prefs::kShopContainers)
                         .FindDict(id);
  if (!shop || GURL(HomeUrl(*shop)) != navigation->GetURL()) {
    return;
  }
  const auto platform = Field(*shop, "platform");
  if ((platform == "douyin" && navigation->GetURL() == GURL(kDouyinLoginUrl)) ||
      (platform == kWangdiantongPlatform &&
       navigation->GetURL() == GURL(kWangdiantongLoginUrl))) {
    ShopHomepageLoginSetup::CreateForNavigationHandle(*navigation, id);
  }
}

namespace {
ShopService* GetShopService(Profile* profile) {
  auto* service = static_cast<ShopService*>(profile->GetUserData(kServiceKey));
  if (!service) {
    auto owned = std::make_unique<ShopService>(profile);
    service = owned.get();
    profile->SetUserData(kServiceKey, std::move(owned));
  }
  return service;
}
}  // namespace

bool MaybeOpenStorefrontInContainer(BrowserWindowInterface* browser,
                                    const std::string& container_id) {
  auto* profile = browser->GetProfile();
  if (!GetShopHomepage(profile, container_id).is_valid()) {
    return false;
  }
  return GetShopService(profile)->OpenStorefront(browser, container_id);
}

void RunShopCommand(Profile* profile, std::string request, Reply callback) {
  if (request.size() > 32768) {
    Send(std::move(callback), Error("INVALID_ARGUMENT"));
    return;
  }
  auto parsed = base::JSONReader::Read(request, base::JSON_PARSE_RFC);
  if (!parsed || !parsed->is_dict() || request.size() > 32768) {
    Send(std::move(callback), Error("INVALID_ARGUMENT"));
    return;
  }
  if (profile->IsOffTheRecord()) {
    Send(std::move(callback), Error("PRIVATE_PROFILE_UNSUPPORTED"));
    return;
  }
  GetShopService(profile)->Run(parsed->GetDict(), std::move(callback));
}

bool ManagedApiRead(Profile* profile, const std::string& id,
                    const std::string& container, const GURL& origin,
                    bool create, std::string_view outcome, const GURL* challenge) {
  return GetShopService(profile)->ApiRead(id, container, origin, create, outcome,
                                          challenge);
}

content::WebContents* ManagedReadPage(Profile* profile, const std::string& id,
                                      const std::string& container, const GURL& url,
                                      bool create, std::string_view outcome) {
  return GetShopService(profile)->ReadPage(id, container, url, create, outcome);
}

NativeRead* XhsTaskReader(Profile* profile, const std::string& id,
                          const std::string& container, const GURL& url,
                          bool create, std::string_view step) {
  return GetShopService(profile)->ResearchReader(id, container, url, create, step);
}

void RunShopTaskCommand(Profile* profile,
                        const base::DictValue& request,
                        TaskReply callback,
                        content::WebContents* panel) {
  if (!profile->IsRegularProfile()) {
    std::move(callback).Run(TaskError("PRIVATE_PROFILE_UNSUPPORTED"));
    return;
  }
  GetShopService(profile)->RunTask(request, std::move(callback), panel);
}

content::JavaScriptDialogManager* GetShopTaskDialogManager(
    content::WebContents* source) {
  if (!source) {
    return nullptr;
  }
  auto* profile = Profile::FromBrowserContext(source->GetBrowserContext());
  auto* service = static_cast<ShopService*>(profile->GetUserData(kServiceKey));
  return service && service->OwnsDialogPage(source) ? service : nullptr;
}

bool IsLiveShopTaskWindow(BrowserWindowInterface* window) {
  const auto* service = static_cast<const ShopService*>(
      window->GetProfile()->GetUserData(kServiceKey));
  return service && service->HasLiveTaskWindow(window);
}

TaskIndicator GetTaskIndicator(content::WebContents* page) {
  auto* profile = page ? Profile::FromBrowserContext(page->GetBrowserContext()) : nullptr;
  auto* service = profile ? static_cast<ShopService*>(profile->GetUserData(kServiceKey)) : nullptr;
  return service ? service->Indicator(page) : TaskIndicator::kNone;
}

int GetActiveShopTaskCount(Profile* profile) {
  const auto* service =
      static_cast<const ShopService*>(profile->GetUserData(kServiceKey));
  return service ? service->ActiveTaskCount() : 0;
}

ShopTaskPopup PrepareShopTaskPopup(content::WebContents* source,
                                   content::WebContents* popup,
                                   const GURL& target_url) {
  if (!source || !popup ||
      !base::FeatureList::IsEnabled(containers::features::kContainers)) {
    return ShopTaskPopup::kUnmanaged;
  }
  auto* profile = Profile::FromBrowserContext(source->GetBrowserContext());
  auto* service = static_cast<ShopService*>(profile->GetUserData(kServiceKey));
  return service ? service->PreparePopup(source, popup, target_url)
                 : ShopTaskPopup::kUnmanaged;
}

std::unique_ptr<content::WebUIMessageHandler> CreateShopSettingsHandler() {
  return std::make_unique<ShopSettingsHandler>();
}
}  // namespace ecom
