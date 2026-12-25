// Copyright 2026 The Ecom Authors. All rights reserved.
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. https://mozilla.org/MPL/2.0/
#ifndef BRAVE_BROWSER_ECOM_PRODUCT_READ_H_
#define BRAVE_BROWSER_ECOM_PRODUCT_READ_H_

namespace ecom {
inline constexpr char kItemMedia[] = R"JS((async ({itemId,skuId,search})=>{
  const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const limit=Date.now()+(search?15000:26000);
  const error=code=>({errorCode:code});
  function pageState(itemId) {
  const text = document.body?.innerText ?? '';
  const hosts = ['item.taobao.com', 'detail.tmall.com'];
  if (hosts.includes(location.hostname) &&
      new URL(location.href).searchParams.get('id') !== itemId) return {mismatch:true};
  if (/请求过于频繁|操作过于频繁|访问过于频繁|Too Many Requests/i.test(text)) return {rateLimited:true};
  if (/安全验证|请完成验证|滑动验证|拖动滑块/.test(text)) return {blocked:true};
  if (/^(login|passport)([.-]|$)/.test(location.hostname)) return {login:true};
  if (!hosts.includes(location.hostname)) return null;
  const result = window.__ICE_APP_CONTEXT__?.loaderData?.home?.data?.res;
  const limited = /访问异常提示|当前访问存在异常/.test(text);
  if (!result?.item) return {limited};
  const pick = (source, names) => Object.fromEntries(names.map(name => [name, source?.[name]]));
  const videos = result.componentsVO?.headImageVO?.videos;
  const sku2info = result.skuCore?.sku2info;
  const skuPrices = sku2info ? Object.fromEntries(Object.entries(sku2info).map(([skuId, info]) => {
    const prices = [info?.subPrice, info?.price].filter(price => {
      const value = typeof price?.priceText === 'string' ? price.priceText.trim() : '';
      return value && !/^0+(?:\.0+)?$/.test(value);
    });
    const paid = prices.find(price => price.priceTitle === '到手价');
    const quoted = prices.find(price => price.priceTitle !== '到手价');
    return [skuId, {
      paid: paid?.priceText ?? null,
      quoted: quoted?.priceText ?? null,
      quotedLabel: quoted?.priceTitle ?? null,
    }];
  })) : null;
  return {
    limited,
    item: pick(result.item, ['itemId','title','images']),
    shop: pick(result.seller, ['shopName','shopId']),
    props: result.skuBase?.props?.map(p => ({...pick(p,['pid','name']), values:p.values?.map(v=>pick(v,['vid','name','image']))})),
    skus: result.skuBase?.skus?.map(sku=>pick(sku,['skuId','propPath'])),
    skuPrices,
    videos: Array.isArray(videos) ? videos.map(v => typeof v === 'string' ? v :
      pick(v,['url','videoUrl','videoPlayUrl','playUrl','videoThumbnailURL','coverUrl','videoCover','cover','picUrl'])) : null,
  };
}


  let state,description,end=limit,scrolled=false;
  do {
    const ids=new URL(location.href).searchParams.getAll('skuId');
    if(!search && (ids.length>1 || (skuId && ids.length && ids[0]!==skuId)))
      return error('PAGE_TARGET_UNAVAILABLE');
    const current=pageState(itemId);
    if(current?.rateLimited)return error('RATE_LIMITED');
    if(current?.blocked || document.querySelector('#baxia-punish #nocaptcha'))
      return error('TAOBAO_VERIFICATION_REQUIRED');
    if(current?.limited && !current.item)return error('TAOBAO_ACCESS_RESTRICTED');
    if(current?.login)return error('TAOBAO_LOGIN_REQUIRED');
    if(search){
      if(location.origin!=='https://s.taobao.com'||location.pathname!=='/search')return error('ITEM_STORE_PAGE_UNAVAILABLE');
      for(const card of document.querySelectorAll('a[class*="CardWrapper"][href]')){
        const url=new URL(card.href);
        if(url.protocol!=='https:'||url.port||url.username||url.password)continue;
        if((['item.taobao.com','detail.tmall.com'].includes(url.hostname)&&url.pathname==='/item.htm')||
           (['click.simba.taobao.com','mclick.simba.taobao.com'].includes(url.hostname)&&url.pathname==='/cc_im'))
          return {link:url.href};
      }
      await delay(300);
      continue;
    }
    if(current?.mismatch)return error('ITEM_ID_MISMATCH');
    if(current?.item && !state){state=current;end=Math.min(limit,Date.now()+10000);}
    if(current?.limited && current.item)return {state:current,errorCode:'TAOBAO_LIMITED_PRODUCT_PAGE'};
    const batch=window.__ecomReadBatch?.();
    if(batch?.overflow)return error('DESCRIPTION_TOO_LARGE');
    for(const event of batch?.events??[]){
      try{
        const url=new URL(event.url);
        if(url.pathname!=='/h5/mtop.taobao.detail.getdesc/7.0/')continue;
        const data=JSON.parse(url.searchParams.get('data')??new URLSearchParams(event.postData).get('data'));
        if(String(data.itemId??data.auctionNumId??data.id)===itemId)description=event.body;
      }catch{}
    }
    if(state&&description)break;
    if(state&&!scrolled){
      const detail=document.querySelector('.descV8-container, #description, [id="moduleDesc"]');
      if(detail){detail.scrollIntoView({block:'start'});scrolled=true;}
    }
    await delay(250);
  }while(Date.now()<end);
  if(search)return error('ITEM_STORE_PRODUCT_NOT_FOUND');
  if(!state)return error('DETAIL_STATE_UNAVAILABLE');
  if(description)return {state,description};
  const detail=document.querySelector('.descV8-container');
  if(!detail)return {state};
  const images=[...detail.querySelectorAll('img')].filter(img=>
    !img.closest('[id^="detail_pic_tmallPriceDesc_"]'));
  const sources=images.map(img=>['data-original','data-src','data-lazy-src','data-ks-lazyload','src']
    .map(key=>img.getAttribute(key)).find(src=>src&&/^(https?:)?\/\//.test(src))??null);
  return {state,renderedImages:sources};
}))JS";

inline constexpr char kProductOverview[] = R"JS((async ({startDate,endDate,mode})=>{
  const delay=ms=>new Promise(r=>setTimeout(r,ms));
  const visible=e=>e?.getBoundingClientRect().height>0;
  const all=q=>[...document.querySelectorAll(q)].filter(visible);
  const wait=async(fn,code)=>{
    for(let i=0;i<60;i++){
      if(location.origin!=='https://mms.pinduoduo.com'||location.pathname!=='/sycm/goods_effect')throw 'PDD_PAGE_UNAVAILABLE';
      if(/安全验证|滑动验证|请求过于频繁/.test(document.body?.innerText.slice(0,600)))throw 'PDD_VERIFICATION_REQUIRED';
      const value=fn();if(value)return value;
      await delay(250);
    }
    throw code;
  };
  const filter='[class*="goods-overview-new_rightWrapper"]';
  const header='[class*="RPR_panelHeader"]';
  const select=async date=>{
    const [y,m,d]=date.split('-').map(Number),target=y*12+m;
    for(let i=0;i<48;i++){
      const months=all(header).map(el=>{
        const v=/^(\d{4})年(\d{1,2})月$/.exec(el.textContent.trim());
        return v?+v[1]*12+Number(v[2]):0;
      });
      if(months.length!==2||months.includes(0))throw 'PDD_PAGE_LAYOUT_CHANGED';
      const index=months.indexOf(target);
      if(index>=0){
        const q='td[role="date-cell"]',table=all('table').filter(t=>t.querySelector(q))[index];
        const el=table&&[...table.querySelectorAll(q)].find(x=>!/(outOfMonth|disabled)/.test(x.className)&&x.textContent.trim()===String(d));
        if(!el)throw 'PDD_DATE_UNAVAILABLE';
        (el.firstElementChild??el).click();await delay(350);return;
      }
      const dir=target<months[0]?'left':'right';
      const el=all('[class*="RPR_headerWrapper"] [data-testid="beast-core-icon-'+dir+'"]:not([class*="disabled"])')[0];
      if(!el)throw 'PDD_DATE_UNAVAILABLE';
      el.click();await delay(220);
    }
    throw 'PDD_DATE_UNAVAILABLE';
  };
  try{
    await wait(()=>all(filter)[0]&&document.body.innerText.includes('商品概况'),'PDD_PAGE_UNAVAILABLE');
    if(mode!=='realtime'){
      await delay(2200);
      const label=mode==='hourly'?'昨日':'自定义';
      const option=all(filter+' label').find(x=>x.innerText.trim()===label);
      if(!option)throw 'PDD_CONTROL_UNAVAILABLE';
      option.click();
      if(mode==='daily'){
        await wait(()=>all(header).length===2,'PDD_CONTROL_UNAVAILABLE');
        await select(startDate);await select(endDate);
        const confirm=all('button').find(x=>x.innerText.trim()==='确认'&&!x.disabled);
        if(!confirm)throw 'PDD_CONTROL_UNAVAILABLE';
        confirm.click();
      }
    }
    const banner=await wait(()=>{
      const text=all(filter)[0]?.innerText.split('\n').find(x=>x.startsWith('统计时间'))??'';
      const dates=text.match(/\d{4}-\d{2}-\d{2}/g)??[];
      return dates[0]===startDate&&dates.at(-1)===endDate&&text;
    },'PDD_PERIOD_MISMATCH');
    const route={realtime:'queryGoodsPageOverviewForMms',hourly:'queryGoodsDataDayTrendForMms',daily:'queryGoodsPagePlnOstListByDate'}[mode];
    let chart,overview;
    await wait(()=>{
      const batch=window.__ecomReadBatch?.();
      if(batch?.overflow)throw 'PDD_RESPONSE_TOO_LARGE';
      for(const event of batch?.events??[]){
        const path=new URL(event.url).pathname.split('/').pop(),trend=path===route;
        if(event.method!=='POST'||(!trend&&(mode==='realtime'||path!=='queryGoodsPageOverView')))continue;
        const q=JSON.parse(event.postData||'{}');
        if(mode==='daily'&&(q.startDate!==startDate||q.endDate!==endDate))continue;
        if(mode==='hourly'&&(trend?q.statDate!==startDate:q.queryType!==0||q.queryDate!==startDate))continue;
        const response=JSON.parse(event.body);
        if(response.success!==true||response.errorCode!==1000000)throw 'PDD_OVERVIEW_REJECTED';
        if(trend)chart=response;
        if(!trend||mode==='realtime')overview=response;
      }
      return chart&&overview;
    },'PDD_TREND_UNAVAILABLE');
    const summary=mode==='realtime'?overview.result.todayData:overview.result;
    const keys={goods_visit_uv:'guv',goods_visit_pv:'gpv',goods_like_uv:'goodsFavCnt',goods_visit_num:'vstGoodsCnt'};
    const cards=await wait(()=>{
      const cards=all('[class*="goods-overview-new_cardBox"] [class*="card_cardItem"]');
      return cards.length===8&&Object.entries(keys).every(([id,key])=>{
        if(mode==='realtime'&&key==='goodsFavCnt')return true;
        const text=cards.find(x=>x.dataset.trackingClickViewid===id)?.querySelector('[class*="card_cardVal"]')?.textContent.trim();
        return summary[key]==null?/^[-–—\s]*$/.test(text):text===String(summary[key]).trim();
      })&&cards;
    },'PDD_SUMMARY_NOT_READY');
    await document.fonts.ready;
    return {banner,chart,overview:mode==='realtime'?null:overview,cards:cards.map(x=>{
      const e=x.querySelector('[class*="card_cardVal"]'),style=getComputedStyle(e);
      const sourceValue=e.textContent.trim().slice(0,64);
      const canvas=document.createElement('canvas');
      canvas.width=Math.min(1200,Math.ceil(e.getBoundingClientRect().width+30)*3);
      canvas.height=Math.min(300,Math.ceil(e.getBoundingClientRect().height+16)*3);
      const ctx=canvas.getContext('2d');ctx.scale(3,3);ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.fillStyle='black';ctx.font=style.fontWeight+' '+style.fontSize+' '+style.fontFamily;
      ctx.textBaseline='middle';ctx.fillText(sourceValue,12,canvas.height/6);
      return {id:x.dataset.trackingClickViewid,label:x.firstElementChild.innerText.trim(),sourceValue,
        unit:x.querySelector('[class*="card_unit"]')?.textContent.trim()??'',png:canvas.toDataURL().split(',')[1]};
    })};
  }catch(e){return {errorCode:typeof e==='string'?e:'PDD_PAGE_LAYOUT_CHANGED'};}
}))JS";
}  // namespace ecom
#endif
