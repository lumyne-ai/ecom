import {cdpCommand,withCdpTarget} from '../../browser/cdp.mjs';
import {guardInput} from '../../browser/input-yield.mjs';
import {fail} from '../../common.mjs';

export async function searchEndpoint(connection) {
  const profile = connection.endpoint.userDataDir;
  if (!profile) throw fail('CDP_NOT_ENABLED','Select the Ecom profile with CDP enabled');
  return cdpCommand('endpoint',{profile});
}

// Runs only on the task target. No navigation, fetch, login or synthetic URLs.
export function cardStep({action,argument,keyword,id,ids}) {
  const visible = e => e && e.getClientRects().length && getComputedStyle(e).visibility === 'visible' && getComputedStyle(e).opacity !== '0';
  const warning = document.title + '\n' + (document.body?.innerText.slice(0,500) || '');
  if (/请求过于频繁|访问过于频繁|操作频繁|稍后再试.*频繁|Too Many Requests/i.test(warning)) return {state:'rate-limited'};
  if (/安全限制|访问受限|禁止访问|暂时无法访问/.test(warning)) return {state:'access-restricted'};
  if (/安全验证|请完成验证|滑动验证/.test(warning) ||
      [...document.querySelectorAll('iframe[src*=captcha],[class*=captcha]')].some(visible)) return {state:'verification-required'};
  if (['passport.xiaohongshu.com','login.xiaohongshu.com'].includes(location.hostname) ||
      /^\/login(?:\/|$)/.test(location.pathname) ||
      [...document.querySelectorAll('.login-container,.login-modal')].some(visible)) return {state:'login-required'};
  if (location.origin !== 'https://www.xiaohongshu.com') return {state:'search-changed'};
  const atSearch = location.pathname === '/search_result' &&
    new URLSearchParams(location.search).get('keyword') === keyword;
  const current = /^\/(?:explore|search_result|discovery\/item)\/([a-f0-9]{24})$/.exec(location.pathname)?.[1];
  if (action === 'card-prepare' || action === 'card-open') {
    if (current === id) return {state:'already-open'};
    if (action === 'card-prepare' && current && ids.includes(current)) {
      const close = document.querySelector('.note-detail-mask .close-circle, .note-detail-mask .close, .close-circle');
      if (!visible(close)) return {state:'card-unavailable'};
      close.click();
      return {state:'returning'};
    }
    if (!atSearch) return {state:'search-changed'};
    if (action === 'card-prepare') return {state:'card-ready'};
    const covers = [...document.querySelectorAll('section.note-item a.cover[href]')].filter(a => {
      const u = new URL(a.href, location.href);
      return u.origin === location.origin && !u.username && !u.password && (!a.target || a.target === '_self') &&
        ['/explore/','/search_result/','/discovery/item/'].some(p => u.pathname === p + id) && visible(a);
    });
    if (covers.length !== 1) return {state:'card-unavailable'};
    const cover = covers[0];
    cover.scrollIntoView({block:'center',behavior:'instant'});
    const r = cover.getBoundingClientRect();
    if (!cover.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))) return {state:'card-unavailable'};
    cover.click();
    return {state:'advanced'};
  }
  if (action === 'poll' && atSearch && !visible(document.querySelector('.note-detail-mask'))) return {state:'card-ready'};
  if (current !== id) return {state:'waiting'};
  if (action === 'note-data') {
    const ref = window.__INITIAL_STATE__?.note?.noteDetailMap;
    const item = (ref?.__v_isRef ? ref.value ?? ref._value : ref)?.[id]?.note;
    // The route changes before the site replaces the sparse search preview.
    const ready = item?.noteId === id && typeof item.desc === 'string' &&
      item.time && item.imageList?.length && item.imageList.every(image =>
        image.urlDefault || image.url || image.infoList?.some(info => info.url)) &&
      (item.type !== 'video' || item.video?.media?.stream) &&
      visible(document.querySelector('#noteContainer, .note-detail-mask'));
    return ready ? {state:'ready',note:item} : {state:'waiting'};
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
  return {state:'ready'};
}

function sanitize(value) {
  if (!value || typeof value !== 'object') return value;
  for (const key of Object.keys(value)) {
    if (/token|cookie|csrf|password|^authorization$|^secret$|^session(id)?$|^__d?tk$|^loginpointid$/i.test(key))
      value[key]='[REDACTED]';
    else sanitize(value[key]);
  }
  return value;
}

export function commentResponse(response,id) {
  const url = new URL(response.url);
  const kind = url.pathname === '/api/sns/web/v2/comment/page' ? 'top'
    : url.pathname === '/api/sns/web/v2/comment/sub/page' ? 'sub' : null;
  if (!kind || url.origin !== 'https://edith.xiaohongshu.com' || url.searchParams.get('note_id') !== id) return null;
  return {kind,noteId:id,httpStatus:response.status,cursor:url.searchParams.get('cursor') ?? '',
    rootCommentId:url.searchParams.get('root_comment_id') ?? ''};
}

export async function withSearchCard(connection,card,id,status,run,comments) {
  const readControl = guardInput(status);
  const {httpUrl} = await searchEndpoint(connection);
  const {targetId} = card;
  if (!/^[a-f0-9]{32}$/i.test(targetId)) throw fail('TASK_STATE_CHANGED','Missing original search tab');
  const events = [], requests = new Map();
  let error;
  function observe({method,params},send) {
    if (!comments) return;
    const key = params?.requestId;
    if (method === 'Network.responseReceived' && ['XHR','Fetch'].includes(params.type)) {
      const match = commentResponse(params.response,id);
      if (match) requests.set(key,match);
    }
    if (!requests.has(key) || !['Network.loadingFinished','Network.loadingFailed'].includes(method)) return;
    const match = requests.get(key);
    requests.delete(key);
    if (method === 'Network.loadingFailed' || match.httpStatus !== 200) {
      events.push(match);
      return;
    }
    send('Network.getResponseBody',{requestId:key}).then(({body,base64Encoded})=>{
      const json = base64Encoded ? Buffer.from(body,'base64').toString() : body;
      if (json.length > 2*1024*1024) throw new Error();
      events.push({...match,response:sanitize(JSON.parse(json))});
    }).catch(()=>{error=fail('XHS_COMMENT_RESPONSE_MISSING','Unable to read a comment response',{executed:true});});
  }
  return withCdpTarget(httpUrl.replace(/^http:/,'ws:')+'/devtools/page/'+targetId,observe,async send=>{
    if (comments) await send('Network.enable');
    return run(async (action,argument)=>{
      const task = await readControl();
      if (!task.tabOpen || task.state !== 'agent' || task.busy || task.targetId !== targetId || task.tabId !== card.tabId)
        throw fail('TASK_STATE_CHANGED','Original task changed or control was transferred',{executed:'unknown'});
      if (error) throw error;
      if (events.some(e=>[401,403,429].includes(e.httpStatus) || e.response?.success === false))
        return {state:'waiting',events:events.splice(0)};
      const input = {action,argument,id,keyword:card.keyword,ids:card.ids};
      const {result,exceptionDetails} = await send('Runtime.evaluate',{
        expression:'('+cardStep.toString()+')('+JSON.stringify(input)+')',returnByValue:true});
      if (exceptionDetails || !result?.value)
        throw fail('CDP_COMMAND_FAILED','Cannot confirm the requested card action',{executed:'unknown'});
      return {...sanitize(result.value),events:events.splice(0)};
    });
  });
}
