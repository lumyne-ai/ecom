import {soutui,validate as validateSoutui} from './actions/qianniu/soutui.mjs';
import {video as douyinVideo, validate as validateDouyin} from './actions/douyin/video.mjs';
import {videoCommand,validateVideo} from './actions/qianchuan.mjs';
import {listing,validateOptions as listingOptions} from './actions/qianniu/index.mjs';
import {compassPeriod,overview} from './data/douyin/compass.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {root,pkg,fail} from './common.mjs';
import {routingCommand,routingPayload} from './browser/routing.mjs';
import {discover,listContainers,inspectContainer,verifyContainer,requestSession,validateReadUrl,openContainerHome} from './browser/session.mjs';
import {qianniuLoginStep} from './login/qianniu.mjs';
import {cdpCommand} from './browser/cdp.mjs';
import {taskCommand} from './browser/task.mjs';
import {collectItemMedia,validateItemMediaOptions} from './data/taobao/item-media.mjs';
import {collectOfferMedia,offerMediaOptions} from './data/alibaba/offer-media.mjs';
import {buyerPageCommand,buyerPageOptions} from './data/taobao/buyer-pages.mjs';
import {pageCommand,validatePageOptions} from './browser/page.mjs';
import {searchXhs,searchXhsOptions} from './data/xiaohongshu/search.mjs';
import {noteReadOptions,readXhsNote} from './data/xiaohongshu/note-read.mjs';
import {storefront,validateStorefrontOptions} from './data/xiaohongshu/storefront.mjs';
import {noteCommand,validateNoteOptions} from './actions/xiaohongshu/note.mjs';
import {readMemory,tabMemoryAction,memoryOperation,validateTabTarget,autoMemory,protectTab,validateAutoOptions,restoreSettings,validateRestoreOptions} from './browser/memory.mjs';
import {source,status,installSkill,checkUpdate,updateInstall} from './maintenance.mjs';
import {installBrowser} from './browser/install.mjs';
import {dataRoutes,dataRouteSchema,readDataRoute} from './data/managed-routes.mjs';
import {exportWangdiantongOrders,wangdiantongExportOptions} from './data/erp/wangdiantong/export.mjs';
import {productOverview,productPeriod} from './data/pinduoduo/product-overview.mjs';
import {qianniuProducts,qianniuProductsOptions} from './data/taobao/qianniu-products.mjs';
import {alimamaRegisteredReportQuery} from './data/taobao/alimama-report.mjs';
import {alimamaKeywordTrendOptions,readAlimamaKeywordTrend} from './data/taobao/alimama-keyword-trend.mjs';
import {ensureSession} from './login/native-session.mjs';
import {inventory,operationSchema,runRead,openOperation,planMutation,showPlan,authorizePlan,nativeRegistryHash} from './data/taobao/sycm.mjs';
import {readItemLoss,validateItemLossOptions} from './data/taobao/item-loss.mjs';
import {readSycmShopOverview,validateSycmShopOverviewOptions} from './data/taobao/sycm-shop-overview.mjs';
import {chatRecordOptions,readSycmChatRecords} from './data/taobao/sycm-chat-records.mjs';
import {dmpCompetitorOptions,readDmpCompetitor} from './data/taobao/dmp-competitor.mjs';
import {itemRoiCatalog,createItemRoiReport,readItemRoiReport,cleanupItemRoiReport,listItemTables,validateItemRoiOptions} from './data/taobao/item-roi.mjs';
const itemRoiCommands = {catalog:itemRoiCatalog,create:createItemRoiReport,read:readItemRoiReport,cleanup:cleanupItemRoiReport};
const isItemReport = command => /^(sycm item-(roi|overall|report)) (catalog|create|read|cleanup)$/.test(command);
const pageCommands = ['page read', 'media download', 'taobao search'];
const buyerPageCommands = ['item open', 'shop search', 'shop open'];
export const capabilities=()=>JSON.parse(fs.readFileSync(path.join(root,'capabilities.json'),'utf8'));
export function parse(argv) {
  const positions=[],options={}, caps=capabilities();
  for(let i=0;i<argv.length;i++) {
    const word=argv[i];
    if(!word.startsWith('--')) {positions.push(word);continue;}
    if(word==='--version'&&argv.length===1){positions.push('version');continue;}
    const key=word.slice(2);
    if(Object.hasOwn(options,key)) throw fail('INVALID_ARGUMENT','Duplicate option '+word);
    if(['accept-xhs-merchant-terms','accept-buyer-agreement','json','help','yes','foreground','fixture','recover-login','all','defer','download-media'].includes(key))options[key]=true;
    else if(['cover','description-file','declaration','visibility','plan-id','product-id','video','workbook','group','category','from-package','rule-json','rule-id','rule-ids-json','transform','expected-revision','agent','target','profile','instance','name','version','id','container','window-id','url','method','operation','params-json','report','plan','confirm','service','keyword','period','via','manifest','account-id','account-nick','preparation','digest','fixture-port','tab','expected-page-version','operation-id','enabled','idle-seconds','keep-awake','lazy-startup','max-background','output','cdp-method','cdp-port','cdp-target','item-id','item-ids','date','start-date','end-date','date-type','device','dataset','filters-json','report-id','out','xlsx-out','from-receipt','pages','start-page','page-size','sort','note-type','published-within','scope','distance','comments','title','seller-code','shop-name','shop-id','task-id','search-task-id','snapshot-id','ref','frame','dialog-id','decision','anchor-id','days','comparison-start-date','comparison-end-date','audience-days','audience-type'].includes(key)&&argv[i+1]&&!argv[i+1].startsWith('--')) options[key]=argv[++i];
    else throw fail('INVALID_ARGUMENT','Unknown option or missing value: '+word);
  }
  if (positions.length===3 && positions[0]==='1688' && positions[1]==='media' && !options.help) {
    if (options.target!==undefined) throw fail('INVALID_ARGUMENT','Specify one 1688 offer target');
    options.target=positions.pop();
  }
  let command=positions.join(' ')||'help';
  const requested=command;
  if(options.help) command='help';
  if(!caps.commandContracts[command]) throw fail('INVALID_ARGUMENT','Unsupported command; use help --json');
  if(command!=='help')for(const key of Object.keys(options))if(!caps.commandContracts[command].options['--'+key])throw fail('INVALID_ARGUMENT','Option is not supported by this command: --'+key);
  if(options.name&&options.name!=='ecom-cli')throw fail('INVALID_ARGUMENT','Unknown Skill name');
  if(command.startsWith('soutui '))validateSoutui(command.slice(7),options);
  if(command.startsWith('douyin video '))validateDouyin(command.slice(13),options);
  if(command==='douyin compass overview')compassPeriod(options);
  if(command==='item media')validateItemMediaOptions(options);
  if(command==='1688 media')offerMediaOptions(options);
  if(buyerPageCommands.includes(command))buyerPageOptions(command,options);
  if(command==='sycm item-loss')validateItemLossOptions(options);
  if(command==='sycm shop-overview')validateSycmShopOverviewOptions(options);
  if(command==='sycm chat-records')chatRecordOptions(options);
  if(command==='alimama keyword-trend')alimamaKeywordTrendOptions(options);
  if(command==='dmp competitor-report')dmpCompetitorOptions(options);
  if(command.startsWith('routing '))routingPayload(command.slice(8),options);
  if(command==='xhs note get')noteReadOptions(options);
  else if(command.startsWith('xhs note '))validateNoteOptions(command.slice(9),options);
  if(command==='xhs search')searchXhsOptions(options);
  if(command==='xhs browser open'||command==='xhs auth status')validateStorefrontOptions(options);
  if(pageCommands.includes(command))validatePageOptions(command,options);
  if(command==='containers inspect'&&!options.container)throw fail('INVALID_ARGUMENT','containers inspect requires --container');
  if(command==='containers verify'&&!options.container?.trim())throw fail('INVALID_ARGUMENT','containers verify requires --container');
  if(['tabs discard','tabs wake','tabs protect'].includes(command))validateTabTarget(options);
  if(command==='tabs protect'&&!['on','off'].includes(options['keep-awake']))throw fail('INVALID_ARGUMENT','Specify --keep-awake on|off');
  if(command==='memory auto set')validateAutoOptions(options);
  if(command==='memory restore set')validateRestoreOptions(options);
  if(command==='memory operation'&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(options['operation-id']??''))throw fail('INVALID_ARGUMENT','Specify --operation-id UUID');
  if(command==='shops open'&&(!options.container||!['home','qianniu'].includes(options.service??'home'))) {
    throw fail('INVALID_ARGUMENT','Specify --container and optionally --service home|qianniu');
  }
  if(['session ensure','shops open-login'].includes(command)&&!options.container?.trim())throw fail('INVALID_ARGUMENT','Specify --container with the exact account name shown in Account manager');
  if(command==='shops login-status'&&(!options.container||options.service!=='qianniu')) {
    throw fail('INVALID_ARGUMENT','Specify --container and --service qianniu');
  }
  if(command==='session request') {
    if(!options.container||!options.url)throw fail('INVALID_ARGUMENT','session request requires --container and --url');
    options.url=validateReadUrl(options.url,options.method??'GET');
  }
  if(isItemReport(command)) {
    if(!options['from-receipt']&&!options.container?.trim())throw fail('INVALID_ARGUMENT','Specify --container');
    if(command.startsWith('sycm item-report ')&&!options.dataset&&!options['from-receipt'])throw fail('INVALID_ARGUMENT','Specify --dataset from sycm item-report list');
    validateItemRoiOptions(command.split(' ')[2],options,!command.startsWith('sycm item-roi '));
  }
  if(['sycm open','sycm run','sycm mutation plan','sycm mutation apply'].includes(command)&&!options.container?.trim())throw fail('INVALID_ARGUMENT','Specify --container');
  if(['sycm open','sycm schema','sycm run','sycm mutation plan'].includes(command)&&!options.operation)throw fail('INVALID_ARGUMENT','Specify --operation');
  if(['sycm mutation show','sycm mutation apply'].includes(command)&&!options.plan)throw fail('INVALID_ARGUMENT','Specify --plan');
  if(command==='sycm mutation apply'&&!options.confirm)throw fail('INVALID_ARGUMENT','Specify --confirm from the reviewed plan');
  if(command==='data read'&&!options.container?.trim())throw fail('INVALID_ARGUMENT','Specify --container');
  if(['data schema','data read'].includes(command)&&!options.operation)throw fail('INVALID_ARGUMENT','Specify --operation');
  if(command==='sycm run')alimamaRegisteredReportQuery(options);
  if(command==='pinduoduo product-overview')productPeriod(options);
  if(command==='taobao qianniu-products')qianniuProductsOptions(options);
  if(command==='erp wangdiantong-orders')wangdiantongExportOptions(options);
  if(command.startsWith('listing '))listingOptions(command.slice(8),options);
  if(command.startsWith('qianchuan video '))validateVideo(options,command.endsWith('upload'));
  return {command,options,requested};
}
export async function main(argv) {
  const {command,options,requested}=parse(argv);
  if(command.startsWith('routing ')){const update=await checkUpdate({automatic:true});if(update.available)process.stderr.write('Ecom CLI update available: '+update.latest+'\n');return routingCommand(command.slice(8),options);}
  if(command==='help')return {ok:true,package:pkg.name,version:pkg.version,usage:'ecom-cli douyin video preflight|prepare|verify|submit|list|status | qianchuan video check|upload | soutui locate|open|inspect|upload|cover|ai|fill|verify | listing columns|batch|edit|inspect|category|materials|title|attributes|media|sku|pricing|verify|drafts|save | douyin compass overview | browser install | routing list|inspect|save|set-container|set-transform|enable|disable|delete|reorder|test|set-enabled | containers list|inspect|verify | shops open|open-login|login-status | taobao search|qianniu-products | xhs search --via page | xhs note get|preflight|open|upload|fill|verify|status|prepare|submit | item media|open | shop search|open | cdp endpoint|tabs|snapshot|call | task open|list|input-delays|status|heartbeat|frames|dialog-respond|show|select|snapshot|click|fill|query|wait|handoff|resume|finish|fail|close | page read | media download | session request|ensure | data routes|schema|read | dmp competitor-report | erp wangdiantong-orders | pinduoduo product-overview | alimama keyword-trend | sycm operations|schema|run|open|capabilities|item-loss|shop-overview|chat-records|item-roi catalog|create|read|cleanup|item-overall catalog|create|read|cleanup|item-report list|catalog|create|read|cleanup|mutation plan|show|apply | skill source|status|install|update|migrate | update check|install | doctor; use help --json for required options',...capabilities(),...(capabilities().commandContracts[requested]??{})};
  if(command.startsWith('qianchuan video '))return videoCommand(options,command.endsWith('upload'));
  if(command.startsWith('soutui '))return soutui(command.slice(7),options);
  if(command.startsWith('douyin video '))return douyinVideo(command.slice(13),options);
  if(command==='douyin compass overview')return overview(options);
  if(command==='item media')return collectItemMedia(options);
  if(command==='1688 media')return collectOfferMedia(options);
  if(buyerPageCommands.includes(command))return buyerPageCommand(command,options);
  if(command.startsWith('listing '))return listing(command.slice(8),options);
  if(command.startsWith('cdp '))return cdpCommand(command.slice(4),options);
  if(command.startsWith('task '))return taskCommand(command,options);
  if(pageCommands.includes(command))return pageCommand(command,options);
  if(command==='version')return {ok:true,package:pkg.name,version:pkg.version,protocolVersion:1};
  if(['memory status','memory tabs','memory processes','memory containers'].includes(command))return readMemory(options);
  if(['tabs discard','tabs wake'].includes(command))return tabMemoryAction(command.slice(5),options);
  if(command==='memory operation')return memoryOperation(options);
  if(command==='memory restore status'||command==='memory restore set')return restoreSettings(command.slice(15),options);
  if(command==='memory auto status'||command==='memory auto set')return autoMemory(command.slice(12),options);
  if(command==='tabs protect')return protectTab(options);
  if(command==='capabilities'||command==='schema')return {ok:true,...capabilities()};
  if(command==='skill source') {const item=source();return {...capabilities(),...item,complete:true,items:[item]};}
  if(command==='skill status')return status(options);
  if(command==='skill migrate'){if(options['from-package']!=='@petercjl/ecom-cli')throw fail('INVALID_ARGUMENT','Specify --from-package @petercjl/ecom-cli');return installSkill(options);}
  if(command==='skill install'||command==='skill update')return installSkill(options);
  if(command==='update check')return checkUpdate();
  if(command==='update install')return updateInstall(options);
  if(command==='browser install')return installBrowser(options);
  if(command==='xhs browser open'||command==='xhs auth status')return storefront(command,options);
  if(command==='xhs note get')return readXhsNote(options);
  if(command.startsWith('xhs note '))return noteCommand(command.slice(9),options);
  if(command==='xhs search') {
    const update=await checkUpdate({automatic:true});
    if(update.available)process.stderr.write('Ecom CLI update available: '+update.latest+'\n');
    return searchXhs(options);
  }
  if(command==='shops open'&&options.service!=='qianniu')return openContainerHome(options);
  if(command==='containers verify')return verifyContainer(options);
  if(['session ensure','shops open-login'].includes(command)) {
    const update=await checkUpdate({automatic:true});
    if(update.available)process.stderr.write('Ecom CLI update available: '+update.latest+'\n');
    return ensureSession(options);
  }
  if(command==='shops open'||command==='shops login-status')return qianniuLoginStep(command.slice(6),options);
  if(command==='sycm capabilities')return inventory();
  if(command==='sycm item-loss')return readItemLoss(options);
  if(command==='sycm shop-overview')return readSycmShopOverview(options);
  if(command==='sycm chat-records')return readSycmChatRecords(options);
  if(command==='alimama keyword-trend')return readAlimamaKeywordTrend(options);
  if(command==='dmp competitor-report')return readDmpCompetitor(options);
  if(command==='sycm item-report list')return listItemTables();
  if(isItemReport(command))
    return itemRoiCommands[command.split(' ')[2]]({...options,reportCommand:command.split(' ')[1]},undefined,!command.startsWith('sycm item-roi '));
  if(command==='sycm operations'){const result=inventory();return {ok:true,schemaVersion:1,source:result.source,count:result.operations.length,operations:result.operations};}
  if(command==='sycm schema')return {ok:true,schemaVersion:1,operation:operationSchema(options.operation)};
  if(command==='data routes')return dataRoutes();
  if(command==='erp wangdiantong-orders')return exportWangdiantongOrders(options);
  if(command==='data schema')return dataRouteSchema(options.operation);
  if(command==='pinduoduo product-overview')return productOverview(options);
  if(command==='taobao qianniu-products')return qianniuProducts(options);
  if(command==='data read'){
    const update=await checkUpdate({automatic:true});
    if(update.available)process.stderr.write('Ecom CLI update available: '+update.latest+'\n');
    return readDataRoute(options);
  }
  if(command==='sycm mutation show')return showPlan(options.plan);
  if(['sycm open','sycm run','sycm mutation plan','sycm mutation apply'].includes(command)) {
    const update=await checkUpdate({automatic:true});
    if(update.available)process.stderr.write('Ecom CLI update available: '+update.latest+'\n');
    if(command==='sycm run')return runRead(options);
    if(command==='sycm open')return openOperation(options);
    if(command==='sycm mutation plan')return planMutation(options);
    return authorizePlan(options);
  }
  if(command==='doctor') {
    let instance,error;try{const found=discover(options);instance={id:found.endpoint.instanceId,pid:found.endpoint.pid,channel:found.channel,sessionLoginProtocol:found.endpoint.sessionLoginProtocol??0,nativeReadProtocol:found.endpoint.nativeReadProtocol??0,businessReadProtocol:found.endpoint.businessReadProtocol??0,businessRouteProtocol:found.endpoint.businessRouteProtocol??0,signedDataReadProtocol:found.endpoint.signedDataReadProtocol??0,sycmRoiReportProtocol:found.endpoint.sycmRoiReportProtocol??0,sycmItemOverallReportProtocol:found.endpoint.sycmItemOverallReportProtocol??0,sycmItemTableReportProtocol:found.endpoint.sycmItemTableReportProtocol??0,signedBusinessRouteProtocol:found.endpoint.signedBusinessRouteProtocol??0,businessPageOpenProtocol:found.endpoint.businessPageOpenProtocol??0,qianniuProductsProtocol:found.endpoint.qianniuProductsProtocol??0,qianniuProductsRawProtocol:found.endpoint.qianniuProductsRawProtocol??0,taobaoSearchProtocol:found.endpoint.taobaoSearchProtocol??0,taobaoTaskPageProtocol:found.endpoint.taobaoTaskPageProtocol??0,shopTaskLifetimeProtocol:found.endpoint.shopTaskLifetimeProtocol??0,xhsPageSearchProtocol:found.endpoint.xhsPageSearchProtocol??0,xhsNoteReadProtocol:found.endpoint.xhsNoteReadProtocol??0,managedPageReadProtocol:found.endpoint.managedPageReadProtocol??0,xhsTaskProtocol:found.endpoint.xhsTaskProtocol??0,xhsResearchProtocol:found.endpoint.xhsResearchProtocol??0,xhsNoteProtocol:found.endpoint.xhsNoteProtocol??0,xhsNoteReviewProtocol:found.endpoint.xhsNoteReviewProtocol??0,businessRegistryMatches:found.endpoint.businessReadRegistryHash===nativeRegistryHash()};}catch(e){error={code:e.code,message:e.message};}
    return {ok:!error,package:pkg.name,version:pkg.version,node:process.version,platform:process.platform,transport:'private-local-mailbox',debuggingRequired:false,instance,...(error?{error}:{}),loginTransport:'native-session',skillSource:source().path};
  }
  if(['containers list','containers inspect','session request'].includes(command)) {
    const update=await checkUpdate({automatic:true});
    if(update.available)process.stderr.write('Ecom CLI update available: '+update.latest+'; ask the current Agent to update the package and Skill.\n');
    if(command==='containers inspect')return inspectContainer(options);
    if(command==='session request')return requestSession(options);
    return listContainers(options);
  }
}
