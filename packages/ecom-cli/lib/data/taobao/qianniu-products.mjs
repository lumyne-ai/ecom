import {requireNativeRead} from '../native-product.mjs';
import {readMemoryInConnection} from '../../browser/memory.mjs';
import {callMailbox,discover,inspectInConnection,instanceOf} from '../../browser/session.mjs';
import {fail} from '../../common.mjs';
import {ensureSession} from '../../login/native-session.mjs';

const page='https://myseller.taobao.com/home.htm/SellManage/on_sale';
const pageSize=20;
const maxPages=40;
const digits=/^\d{6,24}$/;

export function qianniuProductsOptions(options) {
  const pages=Number(options.pages??1);
  const ids=options['item-ids']?.split(/[,，]/).map(id=>id.trim());
  const filters={
    title:options.title?.trim(),
    itemIds:ids?.join(','),
    sellerCode:options['seller-code']?.trim(),
  };
  if(!options.container?.trim() || !/^[1-9]\d*$/.test(options.pages??'1') ||
      !Number.isSafeInteger(pages) || pages>maxPages ||
      (options.all&&Object.hasOwn(options,'pages')) ||
      (ids&&(ids.length>100||ids.some(id=>!digits.test(id)))) ||
      Object.values(filters).some(v=>v!==undefined&&(!v||Buffer.byteLength(v)>2500||/[\r\n\t]/.test(v)))) {
    throw fail('INVALID_ARGUMENT','Specify --container, optionally --pages (1–40) or --all, and valid product filters');
  }
  return {maxPages:pages,all:options.all===true,filters,ids};
}

function validateResponse(page,total) {
  const {response}=page;
  const endpoint=/^https:\/\/h5api\.m\.taobao\.com\/h5\/mtop\.(taobao|tmall)\.sell\.pc\.manage\.(async|render)\/1\.0\/$/
    .exec(response?.endpoint??'');
  const body=response?.body;
  const result=body?.data?.result;
  const data=result?.data;
  const section=name=>Array.isArray(data)?data.find(part=>part?.name===name):data?.[name];
  const pagination=section('pagination');
  const rows=section('table')?.dataSource;
  if(!endpoint||response.httpStatus!==200||(!Array.isArray(body?.ret)||!/^SUCCESS/.test(body.ret[0]??''))||
      result?.success!==true||pagination?.current!==page.page||pagination?.total!==total||
      !Array.isArray(rows)||rows.length!==page.items.length||
      rows.some((row,i)=>String(row?.itemId)!==page.items[i].itemId)){
    throw fail('PROTOCOL_MISMATCH','The Qianniu raw response does not match the selected product page');
  }
}

export function validateQianniuProductResult(result,containerId,input) {
  const {pagination,pages}=result;
  if(result.containerId!==containerId||result.visibleTabsCreated!==false||result.closeRequested!==false||!result.taskId||result.taskState!=='completed'||
      !Number.isSafeInteger(pagination?.total)||pagination.total<0||pagination.pageSize!==pageSize||
      !Array.isArray(pages)||!pages.length||pages.length!==pagination.pages||
      typeof pagination.complete!=='boolean'||pages.length>(input.all?maxPages:input.maxPages)) {
    throw fail('PROTOCOL_MISMATCH','The Qianniu result does not match the selected container and background read contract');
  }
  const seen=new Set();
  for(const [index,page] of pages.entries()){
    const expected=Math.min(pageSize,Math.max(0,pagination.total-index*pageSize));
    if(page.page!==index+1||typeof page.hasPublishedAt!=='boolean'||!Array.isArray(page.items)||
        page.items.length!==expected)throw fail('PROTOCOL_MISMATCH','The Qianniu result has incomplete or inconsistent pagination');
    for(const item of page.items){
      if(typeof item?.itemId!=='string'||!digits.test(item.itemId)||typeof item.title!=='string'||!item.title||
          seen.has(item.itemId)||(input.ids&&!input.ids.includes(item.itemId))||
          (!page.hasPublishedAt&&item.publishedAt!==null)){
        throw fail('PROTOCOL_MISMATCH','The Qianniu result contains an invalid or unexpected product row');
      }
      seen.add(item.itemId);
    }
    validateResponse(page,pagination.total);
  }
  if(pagination.complete!==(seen.size===pagination.total)||(input.all&&!pagination.complete))
    throw fail('PROTOCOL_MISMATCH','The Qianniu result does not cover the requested pages');
  return {pages,pagination};
}

function tabState(snapshot) {
  return snapshot.tabs.map(({windowId,tabId,containerId,selected,index})=>
    JSON.stringify([windowId,tabId,containerId,selected,index])).sort().join('\n');
}

export async function qianniuProducts(options) {
  const input=qianniuProductsOptions(options);
  const connection=discover(options);
  requireNativeRead(connection);
  if(connection.endpoint.qianniuProductsRawProtocol!==1)
    throw fail('BROWSER_UPGRADE_REQUIRED','The selected Ecom build does not support complete My Products responses');
  const {container}=await inspectInConnection(connection,options.container);
  if(container.platform!=='taobao')
    throw fail('CONTAINER_PLATFORM_MISMATCH','Use a Taobao or Tmall shop container');
  const recoverLogin=async()=>{
    const login=await ensureSession({instance:connection.endpoint.instanceId,container:container.id},{connection,expectedId:container.id,expectedSeller:true});
    if(login.status!=='backend-page')
      throw fail('AUTH_REQUIRED','Complete Qianniu sign-in in the selected container',{recovery:{taskId:login.taskId,containerId:container.id}});
  };
  let recovered=false;
  if(['sycm','qianniu'].includes(container.login?.service)&&container.login.authenticationState==='signed-out'){
    await recoverLogin();
    recovered=true;
  }
  const payload={method:'qianniu.products.raw',containerId:container.id,
    maxPages:input.maxPages,all:input.all,...input.filters};
  let before,result;
  const snapshot=async()=>tabState(await readMemoryInConnection(connection));
  const read=async()=>{
    before=await snapshot();
    return callMailbox(connection,payload,250000);
  };
  try {
    result=await read();
  } catch(error) {
    if(error.recovery?.taskId||recovered||error.executed==='unknown'||error.code!=='QIANNIU_LOGIN_REQUIRED')throw error;
    await recoverLogin();
    recovered=true;
    result=await read();
  }
  const data=validateQianniuProductResult(result,container.id,input);
  const unchanged=before===await snapshot();
  return {ok:true,schemaVersion:1,businessStatus:'success',operationId:result.operationId,taskId:result.taskId,taskState:result.taskState,
    instance:instanceOf(connection),container:{id:container.id,name:container.name},source:page,
    transport:'qianniu-background-page',filters:input.filters,...data,loginRecovered:recovered,
    visibleTabs:{createdByRead:false,unchanged},cleanup:'task-managed'};
}
