import {fail} from '../../common.mjs';
import {inCompassTask} from './compass-task.mjs';

const types = {realtime:1, '1d':20, '7d':21, '30d':23, custom:999};
const day = 86400000;
const iso = ms => new Date(ms).toISOString().slice(0,10);
const invalid = message => { throw fail('INVALID_ARGUMENT',message); };

export function compassPeriod(options, now = Date.now()) {
  if (!options.container?.trim()) invalid('Specify a Douyin --container');
  if (options['task-id'] !== undefined &&
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(options['task-id']))
    invalid('Use the original task UUID');
  const start = options['start-date'], end = options['end-date'];
  const custom = start !== undefined || end !== undefined;
  const period = options.period ?? (custom ? 'custom' : '7d');
  if (!Object.hasOwn(types,period) || custom !== (period === 'custom'))
    invalid('Use realtime, 1d, 7d, 30d or custom with both dates');
  const today = iso(now + 8 * 3600000);
  const valid = s => /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && iso(Date.parse(s)) === s;
  if (custom && (!valid(start) || !valid(end) || end < start || end >= today ||
      Date.parse(end)-Date.parse(start) >= 31*day))
    invalid('Use 1–31 completed Shanghai calendar days, YYYY-MM-DD, inclusive');
  const realtime = period === 'realtime';
  return {period, dateType:types[period], timeZone:'Asia/Shanghai',
    start:start ?? iso(Date.parse(today)-(realtime ? 0 : parseInt(period,10))*day),
    end:end ?? iso(Date.parse(today)-(realtime ? 0 : day)),
    ...(custom ? {peopleAggregation:'sum-of-daily-counts'} : {})};
}

export function plan(period, metrics) {
  const date = s => s.replaceAll('-','/')+' 00:00:00';
  const base = {begin_date:date(period.start),end_date:date(period.end),
    date_type:period.dateType,activity_id:'',operate_type:0};
  const codes = metrics.map(m=>m.code);
  if (metrics.some(m=>!m.name || /[\r\n]/.test(m.name) || Buffer.byteLength(m.name)>140) ||
      !codes.includes('income_amt') || new Set(codes).size !== codes.length ||
      codes.some(k=>!/^\w{1,96}$/.test(k)) || codes.length>150)
    throw fail('COMPASS_METRICS_CHANGED','Check the overview metric list');
  // Separate marginal breakdowns. Never multiply terminal, operation and content filters.
  const work = ['全店','自营','合作'].map((label,mode)=>({
    key:'overview/'+mode, label, api:'core_index', params:{...base,operate_type:mode,
      terminal_code:'all',index_selected:codes.join(',')}}));
  for (const {code,name} of metrics) {
    for (const [api,label] of [['core_trend','趋势'],['content_detail','载体'],['terminal_detail','终端']])
      work.push({key:api+'/'+code,label:name+' · '+label,api,params:{...base,
        ...(api==='terminal_detail'?{}:{terminal_code:'all'}),index_name:code}});
  }
  return work;
}

export function coverage(job, body) {
  const module = body?.data?.module_data;
  if (job.api==='core_trend') {
    const chart = module?.homepage_core_index_trend?.unify_chart_info;
    const points = chart?.axis_data?.[job.params.index_name];
    return Array.isArray(points) && points.length ? [] : [job.params.index_name];
  }
  const cards = module?.homepage_core_index?.compass_general_multi_index_card_value;
  const dimensions = job.api==='content_detail' ? ['product_card','artc_video','live','video','other_content']
    : ['aweme','douyin_lite','douyinecommerce','hongguo','nova_ai','other'];
  const fields = job.params.index_selected?.split(',') ??
    [...new Set([...dimensions,...(cards?.basic_meta ?? []).map(m=>m.index_name)])];
  if (!fields?.length) return ['breakdown'];
  return fields.filter(k=>!cards?.data?.some(row=>row[k]?.index_value?.value?.value != null));
}

export async function overview(options) {
  const period = compassPeriod(options);
  return inCompassTask(options,period,({metrics,read})=>readAll(period,metrics,read));
}

export async function readAll(period,metrics,read) {
  const jobs = plan(period,metrics);
  const responses = {}, missing = {}, noValue = {};
  for (const [index,job] of jobs.entries()) {
    const response = await read(job,index,jobs.length);
    responses[job.key] = response;
    const gaps = coverage(job,response.body);
    for (const key of gaps) {
      const rows = response.body.data.module_data?.homepage_core_index?.compass_general_multi_index_card_value?.data;
      const group = job.api!=='core_trend' && rows?.some(row=>row[key]?.index_value?.value != null) ? noValue : missing;
      (group[job.key] ??= []).push(key);
    }
  }
  return {metrics,responses,coverage:{metricCount:metrics.length,requested:jobs.length,
    received:Object.keys(responses).length,missing,noValue,complete:!Object.keys(missing).length}};
}
