# 千牛收支账单

千牛 → 财务 → 收支账单 → 支出账单或收入账单 → 支出明细或收入明细。选择已核实店铺的淘宝容器。店铺由原生会话决定，固定实例和容器，分别查询每家店的目录。日期为页面账期（中国自然日），与支付时间、退款结算时间、修改时间分别记录。没有独立的精确记账时间筛选证据。

## 查目录和明细

通过 `data routes` 发现操作，使用 `data schema --operation ID --json` 核对参数。要求原生 signedDataReadProtocol 1，明细还需支持签名字段位置 `body-object` 的桌面版本。旧版拒绝该路由时使用匹配的 Ecom 构建。

```sh
ecom-cli data read --instance INSTANCE --container STORE --operation data.qianniu-bill-catalog --params-json '{"billDirection":"EXPENSE"}' --json
ecom-cli data read --instance INSTANCE --container STORE --operation data.qianniu-bill-detail --params-json '{"billDirection":"EXPENSE","billCode":"settle_common","bizCode":"jcrjf","subBizCode":"ptjyrjfwf","billCycleFrom":"2026-12-17","billCycleTo":"2026-12-17","pageNo":1,"pageSize":10}' --json
```

两个接口均使用 https://fundtax.taobao.com 和 `_input_charset=utf-8`，要求 success 为 true。浏览器托管凭证。

1. GET `/api/union/billDetail/renderBillDetailPage` 必填 billDirection，支出 EXPENSE，收入 INCOME。响应 content.billTypeTreeVO 对应 data.billTypeTreeVO。依次读取账单类型、业务大类、业务小类的 name 和 code，沿 child 下钻。不同店铺可用项目不同。
2. POST `/api/union/billDetail/queryBillDetail`。JSON 顶层是方向、页码、页大小和 searchCondition。CLI 将三个必填 code 和两端必填日期（YYYY-MM-DD，起始不晚于结束）放进 searchCondition。pageNo 从 1 开始，pageSize 默认 10，建议使用已验证的 10。响应 content.data 对应 data.rows。仅交付核对过的业务字段，用户昵称、支付账号、备注等剔除。omittedFieldCount 为本页省略的不同字段名数量。金额保留平台字符串和币种，缺失项不补零。
3. 固定查询逐页串行，保持适当间隔。按 data.pagination.hasNext 决定是否递增请求 pageNo。平台 count 可能一直为 0，curPage 可能一直为 1，两者按原值返回。出现重复页、标识冲突、业务失败或身份变化时停止并标记不完整。风控或验证由用户处理。

## 明细粒度和去重

以店铺绑定、方向和三级费项作为去重范围，以下字段按账单类型使用。保留原响应的业务编号，跨账期重新读取时检查冲突。flowNum 不能作为流水主键。

| 样本 | 标识和金额 |
| --- | --- |
| 基础软件服务费 | bizNo 为候选业务键，alipayTradeNo 为支付宝商户订单号。mainTradeIdAdd、tradeId 分别是交易主单、子单。deductAmount 为扣费，refundAmountAdd 为退款，curAmount 是本月付款。样本无商品 ID，可按同店主子单核对商品 |
| 货款收入 | 优先核对 bizTradeFlowNo 和 bizNo。orderId、subOrderId、auctionId 对应订单、子单、商品。actualOrderAmountYuan、refundAmountYuan 为金额字段，refundNo 可用于核对退款 |
| 商责免费退物流服务费 | 核对 bizNo、orderId、refundNo、billAmount。单独记录冲抵费项。该费用不能证明运费险保费 |

模拟片段

```json
{"query":{"billDirection":"EXPENSE"},"pagination":{"pageNo":2,"curPage":1,"count":0,"hasNext":true},"rows":[{"billCycle":"20261217","bizNo":"B1","mainTradeIdAdd":"T1","tradeId":"O1","deductAmount":"0.60","refundAmountAdd":"0.00"}]}
```

已核对基础软件服务费、货款收入和商责免费退物流服务费的样本。原流水、独立退费、状态、罚款和运费险的覆盖待逐项核实。保留未匹配记录，缺项不能据此推断没有费用。
