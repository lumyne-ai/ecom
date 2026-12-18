# 旺店通 ERP 售后单

对应旺店通 ERP 售后单查询。按申请时间分页，覆盖所选店铺在申请窗口内的售后状态，包括未结算、部分入库和未入库。该候选接口依据网页客户端契约接入，真实会话待验收。

用 `data routes` 发现 `data.wangdiantong-refunds`，用 `data schema --operation data.wangdiantong-refunds --json` 核对签名参数。要求 Ecom signedDataReadProtocol 1 和已登录的 ERP 容器。

```sh
ecom-cli data read --instance INSTANCE --container ERP_CONTAINER --operation data.wangdiantong-refunds --shop-id 7 --params-json '{"applyTimeBegin":"2026-12-01 00:00:00","applyTimeEnd":"2026-12-01 23:59:59","currentPage":1,"pageSize":50}' --json
```

原生会话只读 POST 到 `https://erp.huice.com/api/main/oms/trade/refund/order/page/query`，固定 `pageTab=AFTER_SALE`。两个北京时间字符串必填，按示例格式升序传入。页码默认 1，每页 1–200 条，默认 50。要求 success 为 true、errorCode 为 200、data.data 为数组。CLI 在 ERP 页内按必填正整数店铺 ID 筛选，仅交付目标店铺的业务字段。收件信息、备注等隐私字段剔除。

- `data.pagination` 的 totalCount、totalPage 和 returned 是 ERP 范围，matched 是本页匹配数。即使 matched 为零也要按 hasMore 继续。固定窗口和页大小顺序查询，适当间隔，核对累计 returned 和总数。总数漂移、重复主键或分页错误时标记不完整。验证提示出现时暂停，交由用户处理。
- `data.refunds` 按 ERP 账号、shopId 和 refundNo 去重。按已有网页客户端口径，platformStatus 为 5、有 settlementTime 且 actualRefundAmount 大于零为已结算退款候选。保留金额原值，币种和单位以平台为准。申请窗口无法保证覆盖当天全部结算和入库。
- `tradeRefundItemVOList` 按售后单和行 id 查重，以 tradeId、tradeItemId 回挂原订单行。用 oid 对照 `refundApiItemVOList[].srcOid`，唯一匹配时可核对 apiSpuId 和 apiSkuId。平台明细和 ERP 明细分别保留，避免重复加总单头金额。
- stockinNo、stockinStatus、stockinTime 和行级 stockinNum、defectStockinNum 用于核对退货入库。售后单状态快照不能代替逐笔入库流水。缺失标量为 null，缺失列表省略，零值保留。

模拟片段

```json
{"shopId":7,"refundNo":"R1","tradeId":"T1","platformStatus":5,"actualRefundAmount":"12.00","settlementTime":"2026-12-03 10:00:00","tradeRefundItemVOList":[{"id":"I1","oid":"O1","stockinNum":0}],"refundApiItemVOList":[{"srcOid":"O1","apiSpuId":"P1"}]}
```
