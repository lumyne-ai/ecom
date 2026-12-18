import {fail} from '../../../common.mjs';
import {fields, pagination, validateOrderPeriod} from './orders.mjs';

export const wangdiantongRefunds = 'data.wangdiantong-refunds';

export function validateRefundQuery(params, shopId) {
  if (typeof shopId !== 'string' || !/^[1-9]\d*$/.test(shopId)) {
    throw fail('INVALID_ARGUMENT','Specify a positive Wangdiantong --shop-id');
  }
  try {
    validateOrderPeriod({payTimeBegin:params.applyTimeBegin,payTimeEnd:params.applyTimeEnd});
  } catch {
    throw fail('INVALID_ARGUMENT','Specify ascending applyTimeBegin and applyTimeEnd as YYYY-MM-DD HH:mm:ss');
  }
}

const header = [
  'refundNo','tradeId','tradeNo','shopId','shopName','type','typeText','status','statusText',
  'platformStatus','platformStatusText','applyTime','settlementTime','closeTime','payTime',
  'actualRefundAmount','refundedAmount','returnAmount','refundedNum','returnSkuCount',
  'stockinStatus','stockinStatusText','stockinTime','stockinNo','returnWarehouseId',
  'returnLogisticsNo','consignTime','logisticsNo',
];
const line = [
  'id','tradeItemId','tid','oid','srcTid','srcOid','skuId','skuNo','spuNo','suiteNo',
  'apiSkuId','apiSpuId','num','refundNum','returnedNum','refundAmount','actualRefundAmount',
  'refundedAmount','status','stockinStatus','stockinNum','defectStockinNum','stockinTime',
];

export function refundResult(result, params, shopId) {
  const page = pagination(result,params);
  const invalid = () => {
    throw fail('BUSINESS_RESPONSE_INVALID','Incomplete refund page or invalid refund identity',
      {operationId:result.operationId,executed:true});
  };
  const {totalCount,totalPage,pageSize,currentPage,returned} = page;
  const remaining = totalCount-(currentPage-1)*pageSize;
  if (totalPage!==Math.ceil(totalCount/pageSize) || remaining<0 ||
      returned!==Math.min(pageSize,remaining) || currentPage>Math.max(1,totalPage)) invalid();
  const refunds = [];
  const seen = new Set();
  for (const row of result.data.data.data) {
    if (!row?.shopId || (typeof row.shopId==='number' && !Number.isSafeInteger(row.shopId))) invalid();
    if (String(row.shopId)!==shopId) continue;
    if (!row.refundNo || seen.has(String(row.refundNo))) invalid();
    seen.add(String(row.refundNo));
    const refund = fields(row,header);
    for (const key of ['tidList','platformRefundNos','tradeLogisticsNos']) {
      const value = row[key];
      if (value == null) continue;
      if (![value].flat().every(x => typeof x==='string' || Number.isSafeInteger(x))) invalid();
      refund[key] = value;
    }
    for (const key of ['tradeRefundItemVOList','refundApiItemVOList']) {
      if (row[key]==null) continue;
      if (!Array.isArray(row[key]) || row[key].some(item=>!item || typeof item!=='object' || Array.isArray(item))) invalid();
      refund[key] = row[key].map(item=>fields(item,line));
    }
    refunds.push(refund);
  }
  return {
    query:{...params,shopId,timezone:'Asia/Shanghai',timeField:'applyTime'},
    pagination:{...page,scope:'erp',matched:refunds.length},refunds,
  };
}
