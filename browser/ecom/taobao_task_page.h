#ifndef BRAVE_BROWSER_ECOM_TAOBAO_TASK_PAGE_H_
#define BRAVE_BROWSER_ECOM_TAOBAO_TASK_PAGE_H_

namespace ecom {

inline constexpr char kTaobaoTaskPage[] = R"JS((({href, keyword}) => {
  const current = new URL(location.href);
  const text = document.body?.innerText ?? '';
  if (/^(login|passport)([.-]|$)/.test(current.hostname)) return {status: 'login'};
  if (/请求过于频繁|操作过于频繁|访问过于频繁|Too Many Requests/i.test(text)) return {status:'rate-limited'};
  if (/安全验证|请完成验证|滑动验证|拖动滑块/.test(text) ||
      document.querySelector('#baxia-punish #nocaptcha')) return {status:'verification'};
  if (/安全限制|访问受限|访问异常提示|当前访问存在异常/.test(text)) return {status:'restricted'};
  const productHosts = ['item.taobao.com', 'detail.tmall.com'];
  const product = url => productHosts.includes(url.hostname) && url.pathname === '/item.htm';
  const digitId = value => /^\d{1,30}$/.test(value ?? '');
  const asUrl = value => {
    try {
      const url = new URL(value);
      if (url.protocol === 'https:' && !url.username && !url.password && !url.port &&
          url.href.length <= 8192) return url;
    } catch {}
    return null;
  };
  const shopLink = url => url && /^shop\d{1,30}\.taobao\.com$/.test(url.hostname) &&
    ['/category.htm', '/shop/view_shop.htm', '/'].includes(url.pathname);
  const storeLink = url => url?.hostname === 'store.taobao.com' &&
    url.pathname === '/category.htm' && Boolean(url.searchParams.get('appUid'));
  const storeName = anchor => anchor.querySelector('[class*="shopNameText"]')?.textContent.trim();
  const links = [...document.querySelectorAll('a[href]')];
  if (href) {
    const destination = asUrl(href);
    if (current.hostname !== 's.taobao.com' || current.pathname !== '/search' ||
        !(shopLink(destination) || storeLink(destination))) return {error: 'TAOBAO_SHOP_LINK_INVALID'};
    const gateway = storeLink(destination);
    const anchor = links.find(link => link.href === destination.href &&
      (!gateway || (keyword === current.searchParams.get('q') && keyword === storeName(link))));
    if (!anchor) return {error: 'TAOBAO_SHOP_LINK_CHANGED'};
    anchor.target = '_self';
    setTimeout(() => { if (anchor.isConnected) anchor.click(); }, 0);
    return {status: 'started', followedShopUrl: destination.href,
      followedShopId: destination.hostname.match(/^shop(\d+)/)?.[1] ?? ''};
  }
  const shops = [];
  const shopProducts = [];
  const storeEntries = [];
  for (const anchor of links) {
    const url = asUrl(anchor.href);
    if (current.hostname === 's.taobao.com' && storeLink(url) && storeEntries.length < 40) {
      const name = storeName(anchor);
      if (!name || name.length > 240) continue;
      storeEntries.push({name, url: url.href});
      const card = anchor.closest('a[class*="CardWrapper"], a[class*="cardWrapper"]') ??
        anchor.parentElement?.closest('[class*="CardWrapper"], [class*="cardWrapper"]');
      const item = asUrl(card?.href || card?.querySelector('a[href]')?.href);
      const itemId = item?.searchParams.get('id');
      if (item && product(item) && digitId(itemId)) {
        shopProducts.push({name, itemId, url: item.origin + item.pathname + '?id=' + itemId});
      }
    }
    if (!shopLink(url)) continue;
    const named = anchor.querySelector('[class*="shopName"], [class*="ShopName"]');
    const name = (named?.textContent || anchor.getAttribute('title') || anchor.innerText || '')
      .trim().split('\n')[0].trim();
    if (!name || name.length > 240) continue;
    shops.push({name, shopId: url.hostname.match(/^shop(\d+)/)[1], url: url.href});
    if (shops.length === 100) break;
  }
  const result = {status: 'observed', host: current.hostname, path: current.pathname,
    loaded: document.readyState === 'complete', shops};
  if (current.hostname === 's.taobao.com' && current.pathname === '/search') {
    result.keyword = current.searchParams.get('q');
    result.searchTab = current.searchParams.get('tab');
    result.shopProducts = shopProducts;
    result.storeEntries = storeEntries;
    result.empty = /没有找到|未找到相关|暂无相关|没有相关|没有搜索到/.test(text);
    result.searchResults = shops.length > 0 || storeEntries.length > 0 ||
      !!document.querySelector('[class*="CardWrapper"], [class*="cardWrapper"]');
    return result;
  }
  if (product(current)) {
    result.itemId = current.searchParams.get('id');
    const pictures = document.querySelectorAll(
      '[class*="PicGallery"], [class*="picGallery"], [class*="thumbnail"], [class*="Thumbnail"]');
    const images = new Set([...pictures].flatMap(node => [...node.querySelectorAll('img')])
      .map(img => img.currentSrc || img.src).filter(Boolean));
    result.mainImageCount = images.size;
    result.titleReady = !!document.querySelector('h1,[class*="mainTitle"]') || !!document.title.trim();
    result.url = current.origin + current.pathname + '?id=' + encodeURIComponent(result.itemId ?? '');
    const source = current.searchParams.get('mi_id');
    if (source && source.length < 512) result.url += '&mi_id=' + encodeURIComponent(source);
    return result;
  }
  const shelf = document.querySelector('#shopProductShelfArea, [id*="shopProductShelfArea"]') ??
    document.querySelector('#ice-container');
  result.itemCount = new Set([...((shelf ?? document).querySelectorAll('a[href]'))]
    .map(a => asUrl(a.href)).filter(url => url && product(url))
    .map(url => url.searchParams.get('id')).filter(digitId)).size;
  result.shelf = Boolean(shelf) && result.itemCount > 0;
  const navShop = current.hostname.match(/^shop(\d{1,30})\.taobao\.com$/);
  const explicit = current.searchParams.get('shopId') ?? current.searchParams.get('shop_id');
  result.shopId = navShop?.[1] ?? (digitId(explicit) ? explicit : null);
  result.title = document.title.slice(0, 240);
  result.url = current.origin + current.pathname;
  return result;
}))JS";

}  // namespace ecom

#endif  // BRAVE_BROWSER_ECOM_TAOBAO_TASK_PAGE_H_
