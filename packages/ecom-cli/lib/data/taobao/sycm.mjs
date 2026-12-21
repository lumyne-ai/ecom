import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {setTimeout as pause} from 'node:timers/promises';
import {fail,exists,privatePath,writeNew} from '../../common.mjs';
import {discover,instanceOf,requestInConnection,registeredReadInConnection,openBusinessPageInConnection,callMailbox,readMailbox,resolveContainer,inspectInConnection} from '../../browser/session.mjs';
import {alimamaReportOperation,alimamaReportPageQueries,alimamaRegisteredReportQuery,readAlimamaReport} from './alimama-report.mjs';
import {ensureSession} from '../../login/native-session.mjs';
import {listOperations,operationRegistry,getService,validateOperationParams} from '../../sycm-vendor/operation-registry.mjs';
import {businessCapabilities,mutationCapabilities} from '../../sycm-vendor/business-capabilities.mjs';
import {audienceBehaviors,audienceDays,audienceDimensions,audienceOptions,audienceRequest,dmpFailure,dmpReads,dmpTerminalError} from './dmp-reads.mjs';
import {readAllRelatedWords,relatedWordsId,relatedWordsPagination,validateRelatedWordsPage,waitForRelatedWordsPage} from './sycm-word-related.mjs';

const ORIGIN='https://sycm.taobao.com';
const wordCategoryId='word.category';
const searchWordPeriodOperations=new Set([wordCategoryId,relatedWordsId]);
const shanghaiDate=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'});
const millisecondsPerDay=86400000;
const searchWordWindow={days:30,timeZone:'Asia/Shanghai',dateType:'recent30',
  end:'yesterday',fallback:'previous day when the default first page returns an empty unpaged response'};

function searchWordDateRange(now, lag=1) {
  const today=Date.parse(shanghaiDate.format(now));
  const date=days=>new Date(today-days*millisecondsPerDay).toISOString().slice(0,10);
  return date(lag+searchWordWindow.days-1)+'|'+date(lag);
}

function applySearchWordDefault(params, now) {
  if(Object.hasOwn(params,'dateRange'))return false;
  if(Object.hasOwn(params,'dateType')&&params.dateType!==searchWordWindow.dateType)
    throw fail('MISSING_ARGUMENT','Specify dateRange when selecting a dateType other than recent30');
  params.dateType=searchWordWindow.dateType;
  params.dateRange=searchWordDateRange(now);
  return true;
}
// Additional first-class reads implemented outside the source registry in src/sycm.mjs.
const legacyReads=[
 ['category.tree','/mc/common/free/getCateInfo.json',[],{marketVersion:'free'}],
 ['category.main','/portal/shop/getMainCateInfo.json',[],{}],
 ['market.item-rank','/mc/mq/mkt/item/offline/rank.json',['cateId','dateRange'],{rankType:'gmv',indexCode:'payByrCnt,uv',page:1,pageSize:10,marketVersion:'free',sellerType:'-1',cateFlag:'2'}],
 ['market.item-flow-rank','/mc/mq/mkt/item/offline/rank/search.json',['cateId','dateRange'],{rankType:'flow',indexCode:'uv,searchUv',page:1,pageSize:10,marketVersion:'free',sellerType:'-1',cateFlag:'2'}],
 ['market.item-add-rank','/mc/mq/mkt/item/offline/rank/purpose.json',['cateId','dateRange'],{rankType:'add',indexCode:'cartByrCnt,cltByrCnt,uv',page:1,pageSize:10,marketVersion:'free',sellerType:'-1',cateFlag:'2'}],
 ['market.price-segments','/mc/mq/mkt/priceSeg/list.json',['cateId','dateRange'],{sellerType:'0',marketVersion:'free'}],
 ['market.keyword-rank','/mc/mq/mkt/keyword/rank/pro.json',['cateId','dateRange'],{kwType:'search',order:'desc',orderBy:'seIpvUvHits',rankType:'hot',page:1,pageSize:10,marketVersion:'free',device:'0'}],
 ['word.overview','/mc/free/searchword/overview.json',['keyword','dateRange'],{device:'0',marketVersion:'free'}],
 ['word.trend','/mc/free/searchword/propertyTrend.json',['keyword','dateRange'],{device:'0',marketVersion:'free'}],
 ['word.related','/mc/mq/mkt/keyword/relate/analysis.json',['keyWord','dateRange'],{cycleFlag:'cycle',order:'desc',orderBy:'seIpvUvHits',rankType:'related',page:1,pageSize:10,device:'0',marketVersion:'free'}],
 ['word.category','/mc/mq/mkt/keyword/cate/analysis.json',['keyWord','dateRange'],{order:'desc',orderBy:'clickHitsRatio',page:1,pageSize:10,device:'0',marketVersion:'free'}]
].map(([id,path,requiredParams,defaultParams])=>({id,service:'sycm',method:'GET',path,requiredParams,defaultParams,sideEffect:'none',source:'src/sycm.mjs'}));
const itemFirstListed = {
  id: 'alimama.item-first-listed',
  service: 'alimama',
  method: 'POST',
  path: '/material/item/findPage.json',
  requiredParams: [],
  sideEffect: 'none',
  encoding: 'json',
  requestShape: 'alimama-item-material-page',
  defaultParams: {
    offset: 0, pageSize: 50, needQualification: true, materialType: 1,
    bizCode: 'onebpDisplay', promotionScene: 'promotion_scene_display_laxin',
    itemSelectedMode: 'user_define', subPromotionType: 'item', promotionType: 'item',
  },
};
const keywordTrendEntry = 'https://one.alimama.com/index.html#!/insight/search/traffic-analysis/index';
const keywordTrendModules = [
  ['alimama.keyword-categories', 1571, ['originalWordList'], {bizCode:'onebpSearch',adgroupIds:''}],
  ['alimama.keyword-market-trend', 1541, ['wordCategoryList','startTime','endTime','wordList','strategyBidwordNameEqual'],
    {isShowWordVs:1,isShowAdgroupVs:0,isShowShopVs:0,vsName:'',campaignAdgroupText:'&nbsp;'}],
].map(([id,moduleId,requiredParams,params]) => ({
  id, moduleId, requiredParams, service:'alimama', method:'POST', path:'/cube/triggerDynamicModule.json',
  entryUrl:keywordTrendEntry, encoding:'json', requestShape:'alimama-dynamic-module', sideEffect:'none',
  bizCode:'universalBP', accessBizCode:'universalBP', defaultParams:{...params,needGray:true,sortGray:true},
}));
const browserOperations=()=>[...listOperations(),...legacyReads,itemFirstListed,...dmpReads,...keywordTrendModules];
const dailyTrade={
  ...operationRegistry['shop.trade-summary'],
  id:'shop.trade-daily',
  browserOperation:'shop.trade-summary',
  requiredParams:['date'],
  defaultParams:{...operationRegistry['shop.trade-summary'].defaultParams,dateType:'recent1'},
};
const tradeOverviewPageQuery={
  name:'生意参谋-交易-销售分析-交易概况',
  pageSection:'交易总览',
  pageUrl:'https://sycm.taobao.com/fa/trade/detail?activeKey=overview',
  aliases:['店铺交易概况','交易概况','交易总览'],
  searchHints:['店铺交易数据','店铺支付金额','店铺支付买家数','店铺访客数'],
  input:'统计时间',
  accountContext:'Ecom 店铺账号',
  output:'返回平台在所选时间口径下提供的全部业务字段',
  modes:{
    daily:{operation:'shop.trade-daily',description:'按日查询；分日查询时，每个日期调用一次'},
    summary:{operation:'shop.trade-summary',description:'按区间汇总；已验证最近 7 天和自然周'},
  },
};
const pageQueries=new Map(Object.values(tradeOverviewPageQuery.modes).map(
  ({operation})=>[operation,tradeOverviewPageQuery],
));
const audienceDimension=dmpReads.at(-1);
const competitorAudience={
  ...audienceDimension,id:'dmp.competitor-audience',browserOperation:audienceDimension.id,
  defaultParams:{days:30,audienceType:'purchase'},
  dimensions:Object.keys(audienceDimensions),days:audienceDays,audienceTypes:Object.keys(audienceBehaviors),
  behavior:'Omit dimension to retrieve all dimensions. Set dimension to preserve the single-response contract.',
};
const allOperations=()=>[...browserOperations(),dailyTrade,competitorAudience];
const resolveOperation=id=>{
  if(id===dailyTrade.id)return dailyTrade;
  if(id===competitorAudience.id)return competitorAudience;
  if(id===itemFirstListed.id)return itemFirstListed;
  const found=legacyReads.find(x=>x.id===id)??dmpReads.find(x=>x.id===id)??keywordTrendModules.find(x=>x.id===id)??(Object.hasOwn(operationRegistry,id)?operationRegistry[id]:null);
  if(!found)throw fail('UNKNOWN_OPERATION','Choose a registered operation from sycm operations');
  return found;
};

const sensitive=/token|cookie|csrf|password|passwd|authorization|secret|sessionid|credential|api[-_]?key|^__d?tk$|^session$|^loginpointid$/i;
export function assertPublicParams(value) {
  if(Array.isArray(value)){for(const child of value)assertPublicParams(child);return;}
  if(value&&typeof value==='object')for(const [key,child]of Object.entries(value)) {
    if(sensitive.test(key)||['__proto__','constructor','prototype'].includes(key))throw fail('CREDENTIAL_INPUT_REJECTED','Use browser-managed authentication; credential or prototype fields are forbidden');
    assertPublicParams(child);
  }
  if(typeof value==='string'&&/(?:token|cookie|csrf(?:id)?|password|authorization|__tk|__dtk|loginpointid)=/i.test(value))throw fail('CREDENTIAL_INPUT_REJECTED','Credential-bearing strings are forbidden');
}
export function paramsObject(value) {
  if(value===undefined)return {};
  let text=value;
  if(!text.trimStart().startsWith('{')) {
    const info=fs.lstatSync(text);
    if(!info.isFile()||info.size>262144)throw fail('INVALID_ARGUMENT','Parameter input must be a JSON object or a file at most 256 KiB');
    text=fs.readFileSync(text,'utf8');
  }
  if(Buffer.byteLength(text)>262144)throw fail('INVALID_ARGUMENT','Parameter input is too large');
  let result;try{result=JSON.parse(text);}catch{throw fail('INVALID_ARGUMENT','Invalid parameter JSON');}
  if(!result||typeof result!=='object'||Array.isArray(result))throw fail('INVALID_ARGUMENT','Parameters must be a JSON object');
  assertPublicParams(result);return result;
}
const transportFor=op=>op.method==='GET'&&getService(op.service).origin===ORIGIN?'native-session-get':'adapter-required';
export function operationSchema(id) {
  const op=resolveOperation(id), service=getService(op.service);
  const pageQuery=pageQueries.get(op.id);
  return {...op,...(pageQuery?{pageQuery}:{}),origin:op.origin??service.origin,entryUrl:op.entryUrl??service.entryUrl,tokenStrategy:service.tokenStrategy,transport:'native-business-read',legacyTransport:transportFor(op),runtimeVerified:false,
    ...(searchWordPeriodOperations.has(id)?{requiredParams:['keyWord'],periodDefault:searchWordWindow}:{}),
    ...(id===relatedWordsId?{pagination:relatedWordsPagination}:{}),
    ...(op===itemFirstListed?{pagination:{offset:{default:0,min:0,max:2147483647},pageSize:{default:50,min:1,max:200},totalPath:'data.data.count',rowsPath:'data.data.list'},resultFields:{itemId:'商品 ID',firstStartsTime:'商品首次上架时间，保留平台原值'}}:{}),
    ...(id===alimamaReportOperation?{
      pageQuery:alimamaReportPageQueries.item_promotion,
      pageQueries:alimamaReportPageQueries,
    }:{}),
    minimumBrowserCapability:'businessReadProtocol=1 with businessRouteProtocol=1 or matching legacy registry hash',limits:'Credentials remain native. Per-endpoint permissions, CSRF, date semantics and service login require real validation.'};
}
export function nativeRegistry() {
  return Object.fromEntries(browserOperations().map(({id})=>operationSchema(id)).map(op=>[op.id,{
    id:op.id,service:op.service,method:op.method,path:op.path,origin:op.origin,
    entryUrl:op.entryUrl,tokenStrategy:op.tokenStrategy,requiredParams:op.id===audienceDimension.id
      ? ['appCode','needUnknown','tagId','selectTagOptionSetDTO'] : resolveOperation(op.id).requiredParams,
    defaultParams:op.defaultParams??{},...(op.encoding?{encoding:op.encoding}:{}),
    ...(op.requestShape?{requestShape:op.requestShape,moduleId:op.moduleId,bizCode:op.bizCode,accessBizCode:op.accessBizCode}:{})
  }]));
}
function browserRoute(id) {
  const {id: routeId, defaultParams, ...route}=nativeRegistry()[id];
  return route;
}
export const nativeRegistryHash=()=>crypto.createHash('sha256').update(JSON.stringify(nativeRegistry())).digest('hex');
export function inventory() {
  return {ok:true,schemaVersion:1,source:{package:'@petercjl/sycmcli',version:'0.4.0',license:'MIT'},
    operations:allOperations().map(op=>operationSchema(op.id)),businessCapabilities,
    mutations:mutationCapabilities.map(x=>({...x,execution:'plan-and-authorization-only',automaticSubmission:false}))};
}
export function buildRead(id,input) {
  const params=searchWordPeriodOperations.has(id)&&input&&typeof input==='object'&&!Array.isArray(input)?{...input}:input;
  if(params!==input)applySearchWordDefault(params,new Date());
  const op=resolveOperation(id);assertPublicParams(params);validateOperationParams(op,params);
  if((id.startsWith('market.')||['word.related','word.category'].includes(id))&&params.pageSize!==undefined&&(!Number.isInteger(Number(params.pageSize))||Number(params.pageSize)<1||Number(params.pageSize)>20))throw fail('INVALID_ARGUMENT','Market pageSize must be an integer from 1 through 20');
  if(transportFor(op)!=='native-session-get')throw fail('SERVICE_ADAPTER_REQUIRED','This registered operation requires a native '+op.service+' adapter; no alternate browser will be opened');
  const url=new URL(op.path,ORIGIN);
  for(const [key,value]of Object.entries({...op.defaultParams,...params})) {
    if(value===undefined||value===null)continue;
    if(!['string','number','boolean'].includes(typeof value))throw fail('INVALID_ARGUMENT','Native GET parameters must be scalar values');
    url.searchParams.set(key,String(value));
  }
  return {operation:id,service:op.service,url:url.href};
}
function sanitized(value) {
  if(Array.isArray(value))return value.map(sanitized);
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,child])=>[key,sensitive.test(key)?'[REDACTED]':sanitized(child)]));
  if(typeof value==='string'&&/(?:token|cookie|csrf(?:id)?|password|authorization|__tk|__dtk|loginpointid)=/i.test(value))return '[REDACTED]';
  return value;
}
export function businessResponse(value) {
  if(!value||typeof value!=='object'||Array.isArray(value))throw fail('BUSINESS_RESPONSE_INVALID','Missing business envelope',{executed:true});
  for(const envelope of [value,value.content].filter(x=>x&&typeof x==='object')) {
    const failed=(envelope.code!==undefined&&envelope.code!==null&&![0,200,'0','200','SUCCESS'].includes(envelope.code))||envelope.success===false||envelope.info?.ok===false||envelope.hasError===true;
    if(failed) {
      const text=String(envelope.message??envelope.msg??envelope.info?.message??'');
      const code=/验证|风控|captcha|risk/i.test(text)?'RISK_VERIFICATION_REQUIRED':/权限|授权|permission|forbidden/i.test(text)?'PERMISSION_REQUIRED':/login|登录|会话|session/i.test(text)?'AUTH_REQUIRED':'BUSINESS_REQUEST_FAILED';
      throw fail(code,'Platform rejected the registered read; resolve login, verification or permissions in the selected container',{executed:true});
    }
  }
  if(!Object.hasOwn(value,'data')&&!Object.hasOwn(value,'result')&&!Object.hasOwn(value.content??{},'data'))throw fail('BUSINESS_RESPONSE_INVALID','Unrecognized business data envelope',{executed:true});
  return sanitized(value);
}
const template=value=>typeof value==='string'&&/^##[^#]+##$/.test(value);
const hasTemplate=value=>template(value)||Boolean(value&&typeof value==='object'&&Object.values(value).some(hasTemplate));
// Template semantics follow the pinned sycmcli MIT Alimama insight reader.
export function resolveModuleResponse(response,flows) {
  const results=flows.flatMap(flow=>businessResponse(flow.response)?.data?.resultList??[]);
  const resolve=value=>{
    if(template(value)) {
      const ref=value.slice(2,-2),index=ref.match(/^result\[(\d+)\]$/);
      if(index) {
        for(const candidate of results)if(Array.isArray(candidate?.result)&&candidate.result[Number(index[1])]!==undefined)return candidate.result[Number(index[1])];
        return results[Number(index[1])]??value;
      }
      for(const candidate of results) {
        let current=candidate;
        for(const key of ref.replace(/\[(\d+)\]/g,'.$1').split('.'))current=current&&typeof current==='object'&&Object.hasOwn(current,key)?current[key]:undefined;
        if(current!==undefined)return current;
      }
      return value;
    }
    if(Array.isArray(value))return value.map(resolve);
    if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,child])=>[key,resolve(child)]));
    return value;
  };
  const resolved=resolve(response);
  if(hasTemplate(resolved)&&!flows.length)throw fail('DATA_FLOW_EXPANSION_REQUIRED','Registered module needs native data-flow expansion; retain the operation ID and inspect browser support',{executed:true});
  return sanitized(resolved);
}
function failedSycmInitialization(error) {
  return error.code==='REQUEST_FAILED'&&error.executed===false&&error.diagnostics?.phase==='auth-sycm-home';
}
function recentlySignedOut(login) {
  const age=Math.floor(Date.now()/1000)-Number(login.checkedAt);
  return login.service==='sycm'&&login.authenticationState==='signed-out'&&!login.checking&&age>=0&&age<=300;
}
async function classifySycmReadFailure(error, connection, inspect) {
  if(!failedSycmInitialization(error)||!error.targetContainerId)return error;
  let account;
  try { account=await inspect(connection,error.targetContainerId); } catch { return error; }
  const {container,instance}=account;
  const login=container.login;
  if(!recentlySignedOut(login))return error;
  return fail('AUTH_REQUIRED','The selected container recently reported that it was signed out of Shengyicanmou.',{
    operationId:error.operationId,executed:false,httpStatus:error.httpStatus,
    diagnostics:{...error.diagnostics,authenticationState:'signed-out',authenticationCheckedAt:login.checkedAt},
    recovery:{command:'shops open-login',containerId:container.id,options:{'--container':container.name,'--instance':instance.id,'--json':true},
      action:'For authorized login recovery, run the native sign-in once and retry the original read after authentication. Leave platform verification to the user in the same container.'},
  });
}
async function readWithSycmSignIn(options, connection, read, {inspect=inspectInConnection,signIn=ensureSession}) {
  const {container,instance}=await inspect(connection,options.container);
  const readOptions={...options,container:container.id};
  if(container.platform!=='taobao')return read(readOptions);
  if(!recentlySignedOut(container.login)) {
    try { return await read(readOptions); }
    catch(error) {
      // Chromium can surface a blocked login redirect as ERR_FAILED during bootstrap.
      const authRequired=!error.recovery?.taskId&&error.code==='AUTH_REQUIRED'&&error.executed!=='unknown';
      if(!authRequired&&!(failedSycmInitialization(error)&&error.diagnostics.netError===-2))throw error;
    }
  }
  const login=await signIn({container:container.name,instance:instance.id},{connection,expectedId:container.id,expectedSeller:true});
  if(login.instance?.id!==instance.id||login.container?.id!==container.id||login.container?.name!==container.name) {
    throw fail('PROTOCOL_MISMATCH','Native login receipt differs from the pinned account.',{operationId:login.operationId,executed:'unknown'});
  }
  const loginRecovery={taskId:login.taskId,operationId:login.operationId,status:login.status,loginClick:login.loginClick};
  if(login.status!=='backend-page') {
    const verification=login.status==='verification-required';
    throw fail(verification?'RISK_VERIFICATION_REQUIRED':'AUTH_REQUIRED',
      verification?'Complete platform verification in the selected Ecom container.':'Sign-in is still unconfirmed in the selected Ecom container.',{
        operationId:login.operationId,executed:false,diagnostics:{login:loginRecovery},
        recovery:{taskId:login.taskId,containerId:container.id,instanceId:instance.id,action:'Inspect the original browser tab, then retry the original read after sign-in.'},
      });
  }
  try { return {...await read(readOptions),loginRecovery}; }
  catch(error) {
    error.diagnostics={...error.diagnostics,login:loginRecovery};
    throw error;
  }
}

export async function runRead(options,deps={}) {
  const op=resolveOperation(options.operation);
  const query=alimamaRegisteredReportQuery(options);
  const browserOperation=op.browserOperation??op.id;
  if(query) {
    const connection=(deps.discover??discover)(options);
    const listed=await (deps.list??readMailbox)(connection);
    const container=resolveContainer(listed.containers,options.container);
    const selected={...options,container:container.id};
    return readAlimamaReport(query,params=>
      readRegisteredOperation(op,browserOperation,params,connection,selected,deps),deps);
  }
  const params=paramsObject(options['params-json']);
  const now=searchWordPeriodOperations.has(op.id)?(deps.now??(()=>new Date()))():null;
  const defaulted=now!==null&&applySearchWordDefault(params,now);
  const relatedAll=op.id===relatedWordsId&&!Object.hasOwn(params,'page');
  if(op.id===relatedWordsId) {
    validateRelatedWordsPage(params);
    if(relatedAll) {
      params.page=1;
      params.pageSize=Number(params.pageSize??relatedWordsPagination.defaultPageSize);
    }
  }
  if(op.id===dailyTrade.id) {
    const date=params.date;
    if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||
        new Date(date).toJSON()?.slice(0,10)!==date||Object.hasOwn(params,'dateRange')) {
      throw fail('INVALID_ARGUMENT','Specify one valid YYYY-MM-DD date for shop.trade-daily');
    }
    delete params.date;
    params.dateRange=date+'|'+date;
    params.dateType='recent1';
  }
  if (op === itemFirstListed) {
    const {offset = 0, pageSize = 50} = params;
    if (Object.keys(params).some(key => !['offset', 'pageSize'].includes(key)) ||
        !Number.isInteger(offset) || offset < 0 || offset > 2147483647 ||
        !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 200) {
      throw fail('INVALID_ARGUMENT', 'Supply an integer offset from 0 to 2147483647 and pageSize from 1 to 200');
    }
  }
  assertPublicParams(params);validateOperationParams(resolveOperation(browserOperation),params);
  const audience=browserOperation===audienceDimension.id ? audienceOptions(params) : null;
  if(op===audienceDimension&&!audience.dimension)
    throw fail('INVALID_ARGUMENT','Select a dimension or use dmp.competitor-audience for all dimensions');
  if(Buffer.byteLength(JSON.stringify(params))>24576)throw fail('INVALID_ARGUMENT','Read parameters exceed the native 24 KiB limit');
  if(options['recover-login']&&!['sycm','sycm-trade'].includes(op.service))
    throw fail('INVALID_ARGUMENT','--recover-login is available for Shengyicanmou reads.');
  const connection=(deps.discover??discover)(options);
  if(audience) {
    const readDimension=(target,dimension)=>readRegisteredOperation(op,browserOperation,
      audienceRequest({...audience,dimension}),connection,target,deps);
    if(audience.dimension)return readDimension(options,audience.dimension);
    return readAllDmpDimensions(options,audience,connection,readDimension,deps);
  }
  const read=async targetOptions=>{
    let selected=targetOptions;
    const readPage=pageParams=>readRegisteredOperation(op,browserOperation,pageParams,connection,selected,deps);
    let result=await readPage(params);
    if(now===null)return result;
    if(result.container?.id)selected={...targetOptions,container:result.container.id};
    let effective=params;
    let previousDayFallback=false;
    if(defaulted&&Number(params.page??1)===1&&Array.isArray(result.data.data)&&result.data.data.length===0) {
      if(op.id===relatedWordsId)await waitForRelatedWordsPage(deps);
      else await (deps.pause??pause)(2500);
      const earlier={...params,dateRange:searchWordDateRange(now,2)};
      const prior=await readPage(earlier);
      if(prior.data.data?.data?.length>0) {
        result=prior;
        effective=earlier;
        previousDayFallback=true;
      }
    }
    const queryPeriod={dateRange:effective.dateRange,dateType:effective.dateType??null,defaulted,
      ...(previousDayFallback?{previousDayFallback:true}:{})};
    if(relatedAll)result=await readAllRelatedWords({result,params:effective},readPage,deps);
    return {...result,queryPeriod};
  };
  return (options['recover-login'] || (connection.endpoint.sessionLoginProtocol===1 && ['sycm','sycm-trade'].includes(op.service)))?readWithSycmSignIn(options,connection,read,deps):read(options);
}
async function readAllDmpDimensions(options,audience,connection,read,deps) {
  const listed=await (deps.list??readMailbox)(connection);
  const container=resolveContainer(listed.containers,options.container);
  const dimensions={};
  let stopped;
  for(const dimension of Object.keys(audienceDimensions)){
    if(stopped){
      dimensions[dimension]={status:'skipped',reason:stopped};
      continue;
    }
    if(Object.keys(dimensions).length)await (deps.pause??pause)(4000);
    try {
      const result=await read({...options,container:container.id},dimension);
      const chart=result.data.data?.result?.chartDataFull??result.data.data?.chartDataFull;
      dimensions[dimension]={status:chart.length?'returned':'empty',...result};
    }catch(error) {
      dimensions[dimension]={status:'unavailable',error:dmpFailure(error)};
      if(dmpTerminalError(error))stopped=error.code;
    }
  }
  const results=Object.values(dimensions);
  const partial=results.some(x=>['unavailable','skipped'].includes(x.status));
  const ok=results.some(x=>['returned','empty'].includes(x.status));
  return {ok,operation:competitorAudience.id,service:'dmp',instance:instanceOf(connection),container,
    itemId:audience.itemId,window:{kind:'rolling',days:audience.days,dateCoverage:'not-echoed'},
    audienceType:audience.audienceType,businessStatus:partial?'partial':'success',dimensions,
    ...(stopped?{stopped}:{}),fetchedAt:new Date().toISOString()};
}
async function readRegisteredOperation(op,browserOperation,params,connection,options,deps) {
  let result;
  if(connection.endpoint.businessReadProtocol===1) {
    const supportsRoute=connection.endpoint.businessRouteProtocol===1;
    const effective=supportsRoute&&op!==itemFirstListed?{...op.defaultParams,...params}:params;
    assertPublicParams(effective);
    if(Buffer.byteLength(JSON.stringify(effective))>24576)throw fail('INVALID_ARGUMENT','Read parameters exceed the native 24 KiB limit');
    try {
      result=await (deps.registeredRequest??registeredReadInConnection)(
        connection,options,browserOperation,effective,supportsRoute?undefined:nativeRegistryHash(),
        supportsRoute?browserRoute(browserOperation):undefined);
    } catch(error) {
      throw options['recover-login']?error:await classifySycmReadFailure(error,connection,deps.inspect??inspectInConnection);
    }
  }
  else {
    if(transportFor(op)!=='native-session-get')throw fail('BROWSER_UPGRADE_REQUIRED','Upgrade Ecom to native business read protocol 1 for this registered service; keep the existing container login');
    const built=buildRead(browserOperation,params);
    result=await (deps.request??requestInConnection)(connection,{...options,url:built.url,method:'GET'});
  }
  try {
    const data=businessResponse(result.data),flows=result.dataFlows??[];
    if (op === itemFirstListed &&
        (!Array.isArray(data.data?.list) || !/^\d+$/.test(String(data.data.count)))) {
      throw fail('BUSINESS_RESPONSE_INVALID', 'Alimama did not return a material page with a count and a list', {executed:true});
    }
    const expanded=op.requestShape==='alimama-dynamic-module'&&hasTemplate(data)?resolveModuleResponse(data,flows):undefined;
    if(browserOperation===audienceDimension.id&&(data.info?.ok!==true||
        !Array.isArray(data.data?.result?.chartDataFull??data.data?.chartDataFull))) {
      throw fail('BUSINESS_RESPONSE_INVALID','DMP did not return a verified audience chart',{executed:true});
    }
    const partial=Boolean(expanded&&hasTemplate(expanded));
    return {...result,...(flows.length?{dataFlows:sanitized(flows)}:{}),...(expanded?{resolvedResponse:expanded,completeness:{complete:!partial,scope:'registered-module-response',...(partial?{reason:'Platform data flows returned successfully but some template references have no returned value; inspect resolvedResponse and do not infer missing values.'}:{})}}:{}),operation:op.id,service:op.service,data,businessStatus:partial?'partial':'success',fetchedAt:new Date().toISOString(),dataDateVerification:'caller-must-check-requested-period-and-platform-update-time'};
  }catch(error){
    error.operationId=result.operationId;
    if (result.taskId) error.recovery={taskId:result.taskId,containerId:result.container.id,instanceId:result.instance.id};
    if(op.service==='dmp'&&result.data&&!dmpTerminalError(error))error.platformResponse=sanitized(result.data);
    throw error;
  }
}
export async function openOperation(options,deps={}) {
  const op=operationSchema(options.operation);
  if(op.id===competitorAudience.id)throw fail('BUSINESS_PAGE_UNSUPPORTED','The audience bundle is a read-only operation');
  const connection=(deps.discover??discover)(options);
  const supportsRoute=connection.endpoint.businessRouteProtocol===1;
  const browserOperation=op.browserOperation??op.id;
  const result=await (deps.open??openBusinessPageInConnection)(connection,options,browserOperation,op.entryUrl,
    supportsRoute?undefined:nativeRegistryHash(),supportsRoute?browserRoute(browserOperation):undefined);
  return {...result,operation:op.id};
}
async function account(connection,selector) {
  const list=await callMailbox(connection,{method:'shops.list'});
  if(!Array.isArray(list.shops))throw fail('PROTOCOL_MISMATCH','Missing account metadata');
  const row=resolveContainer(list.shops,selector);
  await callMailbox(connection,{method:'shops.verify',containerId:row.id},60000);
  const refreshed=await callMailbox(connection,{method:'shops.list'});
  const current=resolveContainer(refreshed.shops,row.id);
  if(current.state!=='ready'||!current.identity?.shopId||!current.identity?.accountId)throw fail('AUTH_REQUIRED','A verified bound platform identity is required');
  return {id:current.id,name:current.name,identity:{shopId:String(current.identity.shopId),accountId:String(current.identity.accountId)}};
}
function planDirectory(create=false) {
  const state=process.env.ECOM_CLI_STATE_DIR??path.join(os.homedir(),'.ecom-cli');
  if(!path.isAbsolute(state))throw fail('INVALID_ARGUMENT','State directory must be absolute');
  const dir=path.join(state,'sycm-plans');
  for(let p=dir;p!==path.dirname(p);p=path.dirname(p))if(exists(p)&&fs.lstatSync(p).isSymbolicLink()&&!(process.platform==='darwin'&&['/var','/tmp'].includes(p)&&fs.lstatSync(p).uid===0))throw fail('UNSAFE_PATH','Plan state must use physical directories');
  if(create)fs.mkdirSync(dir,{recursive:true,mode:0o700});privatePath(dir,true);return dir;
}
function planFile(id) {
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id??''))throw fail('INVALID_ARGUMENT','Invalid plan ID');
  return path.join(planDirectory(),id+'.json');
}
const digest=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
function mutation(id) {
  const item=mutationCapabilities.find(x=>x.id===id);
  if(!item)throw fail('UNKNOWN_MUTATION','Choose a registered mutation from sycm capabilities');
  return item;
}
export async function planMutation(options,deps={}) {
  const cap=mutation(options.operation),payload=paramsObject(options['params-json']);
  for(const key of cap.requiredFields)if(payload[key]===undefined||payload[key]===null)throw fail('INVALID_ARGUMENT','Missing mutation field: '+key);
  const connection=(deps.discover??discover)(options),target=await (deps.account??account)(connection,options.container);
  const planId=crypto.randomUUID(),confirmationCode=crypto.randomBytes(4).toString('hex').toUpperCase(),now=Date.now();
  const plan={schemaVersion:1,planId,capabilityId:cap.id,idempotencyKey:crypto.randomUUID(),container:target,instanceId:connection.endpoint.instanceId,payload,payloadDigest:digest(payload),confirmationDigest:digest({planId,confirmationCode}),createdAt:new Date(now).toISOString(),expiresAt:new Date(now+900000).toISOString()};
  planDirectory(true);
  writeNew(planFile(planId),plan);
  return {ok:true,plan:{...publicPlan(plan),confirmationCode,payload:sanitized(payload)},executed:false,automaticSubmission:false};
}
function loadPlan(id) {const file=planFile(id);privatePath(file);return JSON.parse(fs.readFileSync(file,'utf8'));}
function publicPlan(plan) {
  const {payload,confirmationDigest,...result}=plan;
  return {...result,payloadFields:Object.keys(payload).sort(),status:exists(planFile(plan.planId)+'.authorized')?'authorized':'planned'};
}
export function showPlan(id) {return {ok:true,plan:publicPlan(loadPlan(id)),executed:false,automaticSubmission:false};}
export async function authorizePlan(options,deps={}) {
  const plan=loadPlan(options.plan),cap=mutation(plan.capabilityId),file=planFile(plan.planId)+'.authorized';
  if(exists(file))throw fail('PLAN_ALREADY_USED','Plan already authorized; inspect it before further action');
  if(Date.parse(plan.expiresAt)<=Date.now())throw fail('PLAN_EXPIRED','Create and review a new plan');
  if(plan.payloadDigest!==digest(plan.payload))throw fail('PLAN_TAMPERED','Payload digest mismatch');
  if(plan.confirmationDigest!==digest({planId:plan.planId,confirmationCode:(options.confirm??'').toUpperCase()}))throw fail('CONFIRMATION_FAILED','Wrong confirmation code');
  const connection=(deps.discover??discover)(options),target=await (deps.account??account)(connection,options.container);
  if(connection.endpoint.instanceId!==plan.instanceId||target.id!==plan.container.id||JSON.stringify(target.identity)!==JSON.stringify(plan.container.identity))throw fail('STORE_IDENTITY_MISMATCH','Instance, container or platform identity differs from the reviewed plan');
  try{writeNew(file,{planId:plan.planId,authorizedAt:new Date().toISOString(),payloadDigest:plan.payloadDigest});}catch(e){if(e.code==='EEXIST')throw fail('PLAN_ALREADY_USED','Plan already authorized');throw e;}
  return {ok:true,planId:plan.planId,status:'authorized',executed:false,automaticSubmission:false,container:target,payload:sanitized(plan.payload),workflow:{...cap,readbackRequired:true},nextAction:'Execute only the reviewed workflow using an explicitly supported browser capability; return real readback evidence. This command performs no platform mutation.'};
}
