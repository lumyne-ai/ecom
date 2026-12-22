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

// Stable shop overview fields from the Compass metric picker. No user settings are needed.
const metrics = [
  ['income_amt','成交金额'],
  ['pay_amt','用户支付金额'],
  ['pay_qc_plat_coupon_amt','智能优惠券金额'],
  ['pay_plat_cost_amt','平台补贴金额'],
  ['author_subsidy_amt','达人补贴金额'],
  ['deposit_pay_amt','预售定金'],
  ['pay_cnt','成交订单数'],
  ['pay_combo_cnt','成交件数'],
  ['per_usr_pay_amt','客单价'],
  ['per_pay_combo_price','件单价'],
  ['pay_ucnt','成交人数'],
  ['net_income_amt','净成交金额'],
  ['net_pay_cnt','净成交订单量'],
  ['ship_amt','发货用户支付金额（发货时间）'],
  ['payin3d_pay_ship_amt_rate','两日内发货率'],
  ['settlement_amt_pay_time','结算金额'],
  ['settlement_amt_pay_time_7d','7日结算金额'],
  ['settlement_amt_pay_time_14d','14日结算金额'],
  ['settlement_amt','结算金额（退款时间）'],
  ['refunded_pay_amt_pay_time','退款后用户支付金额（支付时间）'],
  ['refund_pay_qc_plat_coupon_amt_pay_time','退款后智能优惠券金额（支付时间）'],
  ['refund_pay_plat_cost_amt_pay_time','退款后平台补贴金额（支付时间）'],
  ['refund_author_subsidy_amt_pay_amt','退款后达人补贴金额（支付时间）'],
  ['refund_amt_pay_time','成交退款金额（支付时间）'],
  ['rfndsuc_amt_pay_time','退款金额（支付时间）'],
  ['refund_amt_rate','退款率（支付时间）'],
  ['saling_refund_amt_rate_pay_time','发货前退款率（支付时间）'],
  ['ship_refund_amt_rate_pay_time','未收货退款率（支付时间）'],
  ['received_refund_amt_rate_pay_time','已收货退款率（支付时间）'],
  ['received_return_good_amt_rate_pay_time','已收货退货退款率（支付时间）'],
  ['refund_order_cnt_pay_time','退款订单数（支付时间）'],
  ['refund_amt','成交退款金额（退款时间）'],
  ['rfndsuc_amt','退款金额（退款时间）'],
  ['refund_order_cnt','退款订单数（退款时间）'],
  ['refund_amt_one_hour_pay_time','1小时成交退款金额（支付时间）'],
  ['refund_order_cnt_one_hour_pay_time','1小时退款订单数（支付时间）'],
  ['refund_amt_ratio_one_hour_pay_time','1小时成交退款率（支付时间）'],
  ['product_show_ucnt','商品曝光人数'],
  ['product_click_ucnt','商品点击人数'],
  ['product_show_click_ucnt_ratio','商品曝光-点击转化率（人数）'],
  ['product_click_pay_ucnt_ratio','商品点击-成交转化率（人数）'],
  ['product_show_pay_ucnt_ratio','商品曝光-成交转化率（人数）'],
  ['product_show_cnt','商品曝光次数'],
  ['product_click_cnt','商品点击次数'],
  ['product_show_click_cnt_ratio','商品曝光-点击转化率（次数）'],
  ['product_click_pay_cnt_ratio','商品点击-成交转化率（次数）'],
  ['product_show_pay_cnt_ratio','商品曝光-成交转化率（次数）'],
  ['gpm','千次曝光用户支付金额'],
].map(([code,name])=>({name,code}));

export function summaryQuery(period) {
  const date = s => s.replaceAll('-','/')+' 00:00:00';
  return {key:'overview/0',params:{
    begin_date:date(period.start),end_date:date(period.end),date_type:period.dateType,
    activity_id:'',operate_type:0,terminal_code:'all',
    index_selected:metrics.map(m=>m.code).join(','),
  }};
}

export async function readSummary(period,read) {
  const query = summaryQuery(period);
  const response = await read(query);
  const rows = response.body.data.module_data.homepage_core_index?.compass_general_multi_index_card_value?.data;
  const missing = {}, noValue = {};
  for (const {code} of metrics) {
    const field = Array.isArray(rows) && rows.find(row=>row?.[code]?.index_value?.value!=null);
    if (!field) (missing[query.key] ??= []).push(code);
    else if (field[code].index_value.value.value==null) (noValue[query.key] ??= []).push(code);
  }
  return {metrics,responses:{[query.key]:response},
    coverage:{metricCount:metrics.length,requested:1,received:1,missing,noValue,complete:!missing[query.key]}};
}

export async function overview(options) {
  const period = compassPeriod(options);
  return inCompassTask(options,period,read=>readSummary(period,read));
}
