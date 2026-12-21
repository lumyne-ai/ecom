import {spawnSync} from 'node:child_process';
import {ensureSession} from '../../login/native-session.mjs';
import {fail} from '../../common.mjs';
import {discover,inspectInConnection,instanceOf} from '../../browser/session.mjs';
import {requireNativeRead,readProduct} from '../native-product.mjs';

const origin = 'https://mms.pinduoduo.com';
const page = origin + '/sycm/goods_effect';
const metrics = {
  goods_visit_uv:'guv', goods_visit_pv:'gpv', goods_like_uv:'goodsFavCnt',
  goods_visit_num:'vstGoodsCnt', pay_money:'payOrdrAmt', pay_order_num:'payOrdrCnt',
  pay_uv:'payOrdrUsrCnt', pay_cvr:'payUvRto',
};
const isoDate = x => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) &&
  new Date(x).toJSON()?.slice(0,10) === x;
const dateAtShanghai = now => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(now);

export function productPeriod(options, now = new Date()) {
  const single = Object.hasOwn(options,'date');
  const hasRange = Object.hasOwn(options,'start-date') || Object.hasOwn(options,'end-date');
  const startDate = single ? options.date : options['start-date'];
  const endDate = single ? options.date : options['end-date'];
  const today = dateAtShanghai(now);
  if (!options.container?.trim() || (single && hasRange) || !isoDate(startDate) ||
      !isoDate(endDate) || startDate > endDate || endDate > today) {
    throw fail('INVALID_ARGUMENT','Specify --container and --date or an inclusive --start-date and --end-date (YYYY-MM-DD in Asia/Shanghai)');
  }
  const yesterday = new Date(Date.parse(today)-86400000).toISOString().slice(0,10);
  const mode = startDate === endDate && startDate === today ? 'realtime'
    : startDate === endDate && startDate === yesterday ? 'hourly' : 'daily';
  return {startDate,endDate,mode,timezone:'Asia/Shanghai'};
}

function ocrNumber(buffer, key, sourceValue, layouts) {
  const value = recognizeNumber(buffer,key,sourceValue,layouts);
  if (value !== null || !buffer.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))) return value;
  // Retry small rendered cards at half scale without relaxing confidence.
  const scaled = spawnSync('magick',['png:-','-resize','50%','png:-'],
    {input:buffer,timeout:3000,windowsHide:true});
  return scaled.status === 0 ? recognizeNumber(scaled.stdout,key,sourceValue,['7','8']) : null;
}

function recognizeNumber(buffer, key, sourceValue, layouts) {
  for(const layout of layouts) {
    const result=spawnSync('tesseract',['stdin','stdout','-l','eng','--psm',layout,
      '-c','tessedit_char_whitelist=0123456789.,%+-','tsv'],
    {input:buffer,encoding:'utf8',timeout:5000,windowsHide:true});
    const words=(result.stdout??'').split('\n').filter(x=>x.startsWith('5\t')).map(x=>x.split('\t'));
    if(result.status!==0||!words.length||words.some(x=>!(Number(x[10])>=65)))continue;
    let text=words.map(x=>x[11]).join('').replaceAll(',','');
    if(sourceValue.endsWith('%')&&/^\d+(?:\.\d+)?$/.test(text))text+='%';
    const pattern=key==='payUvRto'?/^\d+(?:\.\d+)?%$/:key==='payOrdrAmt'?/^\d+(?:\.\d{2})?$/:/^\d+$/;
    if(sourceValue.includes('.')!==text.includes('.'))continue;
    if(pattern.test(text))return text;
  }
  return null;
}

export function projectOverview(period,data,recognize=ocrNumber) {
  if (data.errorCode) throw fail(data.errorCode,'Ecom could not verify the Pinduoduo overview');
  const {chart,overview,banner,cards}=data;
  const dates=banner?.match(/\d{4}-\d{2}-\d{2}/g)??[];
  if (dates[0]!==period.startDate||dates.at(-1)!==period.endDate)
    throw fail('PDD_PERIOD_MISMATCH','Unexpected product overview dates');
  if ([chart,...(period.mode==='realtime'?[]:[overview])].some(x=>x?.success!==true||x.errorCode!==1000000))
    throw fail('PDD_OVERVIEW_REJECTED','Invalid product overview response');
  const rows=period.mode==='realtime'?chart.result?.todayList:chart.result;
  if (!Array.isArray(rows)) throw fail('PDD_TREND_REJECTED','Missing trend rows');
  const daily=period.mode==='daily';
  const trend=rows.flatMap(row=>{
    const key=daily?row.statDate:row.statHr;
    if (daily?!isoDate(key)||key<period.startDate||key>period.endDate:!/^([01]\d|2[0-3])$/.test(key??''))return [];
    return [{...row,[daily?'date':'hour']:key}];
  }).sort((a,b)=>String(a.date??a.hour).localeCompare(String(b.date??b.hour)));
  if (!Array.isArray(cards)||cards.length!==Object.keys(metrics).length||
      new Set(cards.map(x=>x.id)).size!==cards.length||cards.some(x=>!Object.hasOwn(metrics,x.id)))
    throw fail('PDD_PAGE_LAYOUT_CHANGED','Expected eight unique product overview cards');
  const summary={};
  for (const {id,label,unit,png,sourceValue} of cards) {
    const key=metrics[id];
    const displayValue=sourceValue==='--' ? '--' : recognize(Buffer.from(png,'base64'),key,sourceValue,['7','8','10','13']);
    summary[key]={label,displayValue,unit};
  }
  const unread=Object.keys(summary).filter(key=>summary[key].displayValue===null);
  const size=daily?(Date.parse(period.endDate)-Date.parse(period.startDate))/86400000+1:24;
  const count=new Set(trend.map(point=>point.date??point.hour)).size;
  const trendComplete=period.mode==='realtime'?count>0&&count===trend.length:count===size&&trend.length===size;
  return {businessStatus:unread.length||!trendComplete?'partial':'success',period,banner,summary,trend,
    trendComplete,unread,responses:{chart,overview}};
}

export async function readWithLogin(connection,container,period,read=readProduct,signIn=ensureSession) {
  const request = () => read(connection,container,{method:'pinduoduo.overview',...period});
  try {
    const result = await request();
    if (result.productRead.errorCode !== 'AUTH_REQUIRED') return {...result,loginRecovered:false};
  } catch (error) {
    if (error.recovery?.taskId || error.executed === 'unknown' || error.code !== 'AUTH_REQUIRED') throw error;
  }
  const instance = connection.endpoint.instanceId;
  const login = await signIn({instance,container:container.name},{connection,expectedHost:'mms.pinduoduo.com',expectedId:container.id});
  if (login.instance?.id !== instance || login.container?.name !== container.name ||
      login.status !== 'backend-page' || login.host !== 'mms.pinduoduo.com') {
    throw fail('AUTH_REQUIRED','Complete Pinduoduo login in the original container.',
      {recovery:{taskId:login.taskId,containerId:container.id},diagnostics:{status:login.status,loginClick:login.loginClick,agreementClick:login.agreementClick}});
  }
  return {...await request(),loginRecovered:true};
}

export async function productOverview(options) {
  const period=productPeriod(options);
  const connection=discover(options);
  requireNativeRead(connection);
  const probe=spawnSync('tesseract',['--version'],{timeout:5000,windowsHide:true,stdio:'ignore'});
  if(probe.status!==0)throw fail('OCR_REQUIRED','Tesseract with English data is required to read the rendered metric cards');
  const {container}=await inspectInConnection(connection,options.container);
  if(container.platform!=='pinduoduo')throw fail('CONTAINER_PLATFORM_MISMATCH','Select a Pinduoduo shop container');
  const {productRead,operationId,taskId,taskState,loginRecovered}=await readWithLogin(connection,container,period);
  return {ok:true,schemaVersion:1,instance:instanceOf(connection),container:{id:container.id,name:container.name},
    operationId,taskId,taskState,loginRecovered,source:page,transport:'native-ecom-background-page',...projectOverview(period,productRead),cleanup:'task-managed'};
}
