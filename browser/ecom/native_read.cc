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
  if (!rule || window.__ecomReadBatch) return;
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
    if (url && url!==req.url) {
      const actual=identify(req.method,url);
      if (!actual || new URL(actual.url).pathname!==new URL(req.url).pathname) return;
      req=actual;
    }
    if (typeof body!=='string') body=JSON.stringify(body??null);
    if (queue.length>=40 || body.length>4194304 || (bytes+=body.length)>8388608) {overflow=true;return;}
    queue.push({...req,status,body,postData:typeof postData==='string'?postData.slice(0,16384):''});
  }
  const text=data=>typeof data==='string'?data:data instanceof URLSearchParams?data.toString():
    data instanceof ArrayBuffer || ArrayBuffer.isView(data)?new TextDecoder().decode(data):'';
  const proto=XMLHttpRequest.prototype, open=proto.open, send=proto.send;
  proto.open=function(method,url,...rest){
    requests.set(this,{method,req:identify(method,url)});
    return open.call(this,method,url,...rest);
  };
  proto.send=function(data){
    const {req,method}=requests.get(this)??{};
    if (req) ++pending;
    const complete=()=>{
      if(this.readyState!==4)return;
      this.removeEventListener('readystatechange',complete,true);
      if(req)--pending;
      try {
        const match=req??identify(method,this.responseURL);
        if(match)record(match,this.status,this.responseURL,
            this.responseType==='arraybuffer'?text(this.response):this.response,text(data));
      }catch{}
    };
    this.addEventListener('readystatechange',complete,true);
    return send.apply(this,arguments);
  };
  // A product description may arrive in a script callback instead of XHR.
  // Observe only the site's own one-shot product callbacks in this document.
  if (host==='item.taobao.com' || host==='detail.tmall.com') {
    const scripts=new MutationObserver(records=>{
      for(const change of records)for(const node of change.addedNodes){
        if(node.localName!=='script'||!node.src)continue;
        const req=identify('GET',node.src);
        if(!req)continue;
        const name=new URL(req.url).searchParams.get('callback');
        if(!/^mtopjsonp\d+$/.test(name??''))continue;
        const originalCallback=window[name];
        if(typeof originalCallback!=='function')continue;
        window[name]=function(payload){
          window[name]=originalCallback;
          try{record(req,200,req.url,payload,'');}catch{}
          return originalCallback.apply(this,arguments);
        };
      }
    });
    scripts.observe(document,{childList:true,subtree:true});
  }
  const original=window.fetch;
  window.fetch=function(input,init){
    const req=identify(init?.method??input?.method??'GET',input?.url??input);
    let data=init?.body;
    if(req && input instanceof Request && !data && req.method==='POST'){
      try{data=input.clone().text().catch(()=>'');}catch{}
    }
    const promise=original.apply(this,arguments);
    if(req){
      ++pending;
      promise.then(async r=>record(req,r.status,r.url,await r.clone().text(),text(await data)))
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
  // A same-document navigation can reuse a document without the start hook.
  const auto script = base::UTF16ToUTF8(kObserve) +
      ";(async()=>{const value=await (" + expression +
      ");return {value,batch:window.__ecomReadBatch?.()}})()";
  injector_->RequestAsyncExecuteScript(
      0, base::UTF8ToUTF16(script), blink::mojom::UserActivationOption::kDoNotActivate,
      blink::mojom::PromiseResultOption::kAwait,
      mojo::WrapCallbackWithDefaultInvokeIfNotRun(std::move(done), base::Value()));
}

}  // namespace ecom
