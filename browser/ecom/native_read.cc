// Copyright 2026 The Ecom Authors. All rights reserved.
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. https://mozilla.org/MPL/2.0/

#include "brave/browser/ecom/native_read.h"

#include <utility>
#include "base/strings/utf_string_conversions.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "mojo/public/cpp/bindings/callback_helpers.h"
#include "third_party/blink/public/common/associated_interfaces/associated_interface_provider.h"

namespace ecom {
namespace {
// Capture only responses already readable by this task's own main document.
// Never forward headers, cookies or a general network stream to the caller.
constexpr char16_t kObserve[] = uR"JS((() => {
  const host = location.hostname;
  if (location.protocol !== 'https:' || location.port) return;
  const rules = {
    'myseller.taobao.com': /^https:\/\/h5api\.m\.taobao\.com\/h5\/mtop\.(taobao|tmall)\.sell\.pc\.manage\.(async|render)\/1\.0\/$/,
    'detail.1688.com': /^https:\/\/h5api\.m\.1688\.com\/h5\/mtop\.1688\.mmga\.offerdetail\.service\/1\.0\/$/,
    'www.xiaohongshu.com': /^https:\/\/(edith|so)\.xiaohongshu\.com\/api\/sns\/web\/(v[12]\/search\/notes|v2\/comment\/(sub\/)?page)$/,
    'mms.pinduoduo.com': /^https:\/\/mms\.pinduoduo\.com\/sydney\/api\/goodsDataShow\/(queryGoodsPageOverviewForMms|queryGoodsDataDayTrendForMms|queryGoodsPagePlnOstListByDate|queryGoodsPageOverView)$/,
    'item.taobao.com': /^https:\/\/[\w.-]+\.(taobao|tmall)\.com\/h5\/mtop\.taobao\.detail\.getdesc\/7\.0\/$/
  };
  const rule = rules[host === 'detail.tmall.com' ? 'item.taobao.com' : host];
  if (!rule) return;
  const queue = [], requests = new WeakMap();
  let overflow = false, pending = 0, bytes = 0;
  Object.defineProperty(window,'__ecomReadBatch',{value:()=>{
    const batch={events:queue.splice(0),overflow,pending};
    bytes=0;
    return batch;
  }});
  function identify(method,address){
    try {
      const u=new URL(address,location.href);
      if (!u.username && !u.password && rule.test(u.origin+u.pathname))
        return {method:String(method).toUpperCase(),url:u.href};
    } catch {}
  }
  function record(req,status,url,body,postData){
    if (url && url!==req.url) return;
    if (typeof body!=='string') body=JSON.stringify(body??null);
    if (queue.length>=40 || body.length>4194304 || (bytes+=body.length)>8388608) {overflow=true;return;}
    queue.push({...req,status,body,postData:typeof postData==='string'?postData.slice(0,16384):''});
  }
  const proto=XMLHttpRequest.prototype, open=proto.open, send=proto.send;
  proto.open=function(method,url,...rest){
    requests.set(this,identify(method,url));
    return open.call(this,method,url,...rest);
  };
  proto.send=function(data){
    const req=requests.get(this);
    if (req) {
      ++pending;
      this.addEventListener('loadend',()=>{
        --pending;
        record(req,this.status,this.responseURL,this.response,data instanceof URLSearchParams?String(data):data);
      },{once:true});
    }
    return send.apply(this,arguments);
  };
  const original=window.fetch;
  window.fetch=function(input,init){
    const req=identify(init?.method??input?.method??'GET',input?.url??input);
    const data=req && input instanceof Request && !init?.body?input.clone().text().catch(()=>''):init?.body;
    const promise=original.apply(this,arguments);
    if(req){
      ++pending;
      promise.then(async r=>record(req,r.status,r.url,await r.clone().text(),await data))
        .catch(()=>record(req,0,'','',null)).finally(()=>--pending);
    }
    return promise;
  };
})())JS";
}  // namespace

NativeRead::NativeRead(content::WebContents* page) : WebContentsObserver(page) {}
NativeRead::~NativeRead() = default;

void NativeRead::ReadyToCommitNavigation(content::NavigationHandle* handle) {
  if (!handle->IsInPrimaryMainFrame() || handle->IsSameDocument())
    return;
  injector_.reset();
  handle->GetRenderFrameHost()->GetRemoteAssociatedInterfaces()->GetInterface(&injector_);
  injector_->PrepareDocument(kObserve);
}

void NativeRead::Read(std::string expression, base::OnceCallback<void(base::Value)> done) {
  if (!web_contents() || !injector_.is_bound() || !injector_.is_connected() ||
      !web_contents()->GetPrimaryMainFrame()->IsRenderFrameLive()) {
    std::move(done).Run(base::Value());
    return;
  }
  const auto script = "(async()=>{const value=await (" + expression +
      ");return {value,batch:window.__ecomReadBatch?.()}})()";
  injector_->RequestAsyncExecuteScript(
      0, base::UTF8ToUTF16(script), blink::mojom::UserActivationOption::kDoNotActivate,
      blink::mojom::PromiseResultOption::kAwait,
      mojo::WrapCallbackWithDefaultInvokeIfNotRun(std::move(done), base::Value()));
}

}  // namespace ecom
