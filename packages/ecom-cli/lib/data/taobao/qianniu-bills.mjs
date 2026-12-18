import {fail} from '../../common.mjs';

export const billCatalog = 'data.qianniu-bill-catalog';
export const billDetail = 'data.qianniu-bill-detail';

const codes = ['billCode','bizCode','subBizCode'];
const date = value => /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  new Date(value).toJSON()===value+'T00:00:00.000Z';

export function validateBillQuery(operation, params) {
  if (!['EXPENSE','INCOME'].includes(params.billDirection)) {
    throw fail('INVALID_ARGUMENT','billDirection must be EXPENSE or INCOME');
  }
  if (operation===billDetail && (!date(params.billCycleFrom) || !date(params.billCycleTo) ||
      params.billCycleFrom>params.billCycleTo ||
      codes.some(key=>!/^[A-Za-z0-9_.-]{1,128}$/.test(params[key])))) {
    throw fail('INVALID_ARGUMENT','Use ascending YYYY-MM-DD billing dates and three codes from the shop catalog');
  }
}

// Bill layouts vary by business. Only expose reviewed accounting fields.
const publicFields = new Set([
  ...codes,'billCycle','bizDate','gmtModified','bizNo','bizTradeFlowNo','flowNum',
  'originalBizNo','originalBizTradeFlowNo','status','direction','itemName','currency',
  'mainTradeIdAdd','tradeId','orderId','subOrderId','auctionId','auctionName',
  'auctionPrice','auctionPriceYuan','buyAmount','orderAmount','actualOrderAmountYuan',
  'refundAmountAdd','refundAmountYuan','refundNo','deductAmount','curAmount',
  'deductionBasis','feeRate','alipayTradeNo','writeoffChannelTypeAdd','outPayNo',
  'billAmount','billDate','confirmTime','paymentChannel','paymentTime','paymentModifyTime','confirmReceivingTime','orderCreateTime',
]);

export function billResult(operation, result, params) {
  const page = result.data.content;
  const invalid = () => {
    throw fail('BUSINESS_RESPONSE_INVALID','Unexpected Qianniu bill page, scope or field type',
      {operationId:result.operationId,executed:true});
  };
  if (operation===billCatalog) {
    const branch = (nodes, depth) => nodes.map(node=>{
      if (typeof node?.name!=='string' || typeof node.code!=='string' ||
          (node.child!=null && (!Array.isArray(node.child) || depth>=3 && node.child.length))) invalid();
      return {name:node.name,code:node.code,child:node.child==null ? null : branch(node.child,depth+1)};
    });
    return {query:params,billTypeTreeVO:branch(page.billTypeTreeVO,1)};
  }
  const {curPage,pageSize,count,hasNext,data} = page;
  // The service can echo page 1 for distinct later pages.
  const pageNo = params.pageNo??1;
  if ((curPage!==1 && curPage!==pageNo) || pageSize!==(params.pageSize??10) ||
      typeof hasNext!=='boolean' || data.length>pageSize || (hasNext && !data.length)) invalid();
  const from=params.billCycleFrom.replaceAll('-',''), to=params.billCycleTo.replaceAll('-','');
  const omitted = new Set();
  const rows = data.map(row=>{
    if (typeof row?.billCycle!=='string' || !/^\d{8}$/.test(row.billCycle) ||
        row.billCycle<from || row.billCycle>to || codes.some(k=>row[k]!==params[k])) invalid();
    const fields = {};
    for (const [key,value] of Object.entries(row)) {
      if (!publicFields.has(key)) { omitted.add(key); continue; }
      if (value!==null && !['string','boolean','number'].includes(typeof value)) invalid();
      fields[key] = value;
    }
    return fields;
  });
  return {query:params,pagination:{pageNo,curPage,pageSize,count,hasNext,returned:rows.length},
    rows,omittedFieldCount:omitted.size};
}
