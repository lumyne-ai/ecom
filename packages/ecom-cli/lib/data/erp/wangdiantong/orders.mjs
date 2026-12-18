import {fail} from '../../../common.mjs';

export const wangdiantongOrders = 'data.wangdiantong-orders';

function isDateTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) return false;
  const iso = value.replace(' ', 'T') + '.000Z';
  return new Date(iso).toJSON() === iso;
}

export function validateOrderPeriod({payTimeBegin, payTimeEnd}) {
  if (!isDateTime(payTimeBegin) || !isDateTime(payTimeEnd) || payTimeBegin > payTimeEnd) {
    throw fail('INVALID_ARGUMENT', 'Specify ascending payTimeBegin and payTimeEnd as YYYY-MM-DD HH:mm:ss in Asia/Shanghai');
  }
}

const scalar = value => typeof value === 'string' || typeof value === 'boolean' ||
  (typeof value === 'number' && Number.isFinite(value)) ? value : null;
export const fields = (row, keys) => Object.fromEntries(keys.map(key => [key, scalar(row?.[key])]));
const orderFields = [
  'tradeId', 'tradeNo', 'tid', 'shopId', 'shopName', 'platformId', 'platformName',
  'warehouseId', 'warehouseName', 'tradeStatus', 'tradeStatusFrontText',
  'refundStatus', 'refundStatusText', 'tradeTime', 'payTime', 'consignTime',
  'logisticsNo', 'logisticsName', 'logisticsStatus', 'weight', 'volume',
  'goodsCount', 'paid', 'realAmount', 'refundAmount', 'goodsCost',
  'refCostPrice', 'postCost', 'packCost', 'fenxiaoCostPrice', 'grossProfit',
];
const itemFields = [
  'id', 'tradeItemId', 'srcTid', 'srcOid', 'skuId', 'skuNo', 'skuName',
  'apiSpuId', 'platSpuNo', 'apiSkuId',
  'spuNo', 'spuName', 'suiteNo', 'suiteNum', 'skuNum', 'refundNum',
  'weight', 'volume', 'logisticsNo', 'shareAmount', 'paid', 'giftType', 'tradeStatusName', 'refundStatusName',
  'goodsCost', 'refCostPrice', 'skuRefCostPrice', 'suiteRefCostPrice',
  'suiteSelfRefCostPrice',
];

export function pagination(result, params) {
  const page = result.data.data;
  const pageValue = (value, min) => {
    const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
    return Number.isSafeInteger(number) && number >= min ? number : null;
  };
  const requestedPage = params.currentPage ?? 1;
  const requestedSize = params.pageSize ?? 50;
  const currentPage = pageValue(page.currentPage, 1);
  const pageSize = pageValue(page.pageSize, 1);
  const totalCount = pageValue(page.totalCount, 0);
  const totalPage = pageValue(page.totalPage, 0);
  if (currentPage !== requestedPage || pageSize !== requestedSize ||
      totalCount === null || totalPage === null || page.data.length > pageSize) {
    throw fail('BUSINESS_RESPONSE_INVALID', 'Wangdiantong returned unexpected pagination',
      {operationId:result.operationId, executed:true});
  }
  return {currentPage,pageSize,totalCount,totalPage,returned:page.data.length,hasMore:currentPage<totalPage};
}

export function orderResult(result, params) {
  const paging = pagination(result, params);
  const orders = result.data.data.data.map(order => ({
    ...fields(order, orderFields),
    ...(Array.isArray(order.logisticsNoInfoList) ? {
      logisticsNoInfoList:order.logisticsNoInfoList.map(row =>
        fields(row, ['logisticsNo','logisticsName','tradeItemId','weight','volume'])),
    } : {}),
    items: Array.isArray(order.orderItemList) ? order.orderItemList.map(item => fields(item, itemFields)) : [],
  }));
  return {
    query:{payTimeBegin:params.payTimeBegin,payTimeEnd:params.payTimeEnd,timezone:'Asia/Shanghai'},
    pagination:paging,
    orders,
  };
}
