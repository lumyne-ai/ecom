# 旺店通 ERP 订单查询

从旺店通 ERP「订单 → 订单管理 → 全部订单」读取订单及随单成本。选用已登录的旺店通容器，通过该容器的网页会话读取。以付款时间筛选，范围是该 ERP 会话有权查看的订单，包含取消订单。跨店分析时使用返回的店铺标识区分。

## 调用

查询指定 ERP 店铺完整日期范围时，使用双表命令。按原生会话的网页订单分页读取，逐日核对总数，仅输出匹配店铺的数据。提供店铺名称或 ERP 店铺 ID。同名匹配到多个店铺时，使用 ID 明确目标。

```sh
ecom-cli erp wangdiantong-orders --container ERP_CONTAINER --instance INSTANCE --shop-name '示例旗舰店' --start-date 2026-12-01 --end-date 2026-12-02 --json
```

`data.orders` 为订单表，`data.orderItems` 为商品明细表。通过 `orders[].tradeId = orderItems[].orderTradeId` 关联，`itemIndex` 是订单内的明细顺序。查询使用北京时间付款日期，首尾均包含。`coverage` 报告逐日扫描、匹配和总明细数量。若分页不完整，命令返回错误。成功时 `shop=null` 表示所查询时段内没有观察到这个店铺的订单。

单页查询使用签名路由，订单和明细以嵌套格式返回。

从 `data routes --json` 的 ERP 分类定位 `data.wangdiantong-orders`。用 `data schema --operation data.wangdiantong-orders --json` 查参数，固定实例与容器后查询：

```sh
ecom-cli data read --operation data.wangdiantong-orders --container ERP_CONTAINER --instance INSTANCE --params-json '{"payTimeBegin":"2026-12-01 00:00:00","payTimeEnd":"2026-12-01 23:59:59","currentPage":1,"pageSize":50}' --json
```

| 参数 | 口径 |
| --- | --- |
| `payTimeBegin`、`payTimeEnd` | 必填，北京时间 `YYYY-MM-DD HH:mm:ss`，起点不晚于终点 |
| `currentPage` | 页码，从 1 开始，默认 1 |
| `pageSize` | 1–200，默认 50 |

返回 `data.pagination` 的平台总数、总页数和 `hasMore`，以及 `data.orders`。逐页保留同一时间范围，按订单标识查重。单页结果只代表该页。首次运行如需登录，在同一 ERP 容器手动处理后重试。

## 成本口径

| 路径 | 含义与处理 |
| --- | --- |
| `orders[].goodsCost` | 旺店通整单货品成本字段，保留原值。字段为零时，结合明细确认 |
| `orders[].refCostPrice` | 旺店通订单层参考成本字段，保留原值 |
| `orders[].items[].goodsCost` | 旺店通订单行货品成本，用于汇总平台返回的明细商品成本 |
| `orders[].items[].refCostPrice` | 订单行参考成本单价，可用于解释单价与数量的关系 |
| `postCost`、`packCost`、`grossProfit` | 旺店通返回的邮资成本、包材成本与毛利字段，独立解释 |

样本中部分已取消、全额退款的行仍有参考成本单价，行成本为零。计算时保留取消、退款、赠品和组合装标记，区分零值和缺失值。对明细缺失或口径未经验证的订单保留待核实状态，避免用单价乘原始数量覆盖平台行成本。随单返回的商品成本与财务实际出库或结算成本仍需按各自报表口径核实。

## 按月核算单个商品

用月份的北京时间付款范围读完分页。限定平台和 ERP 店铺 `shopId`，用订单行的 `apiSpuId` 匹配销售渠道提供的平台商品 ID。同一商品的规格用 `apiSkuId` 区分。将 `platSpuNo` 和 ERP 内部的 `skuId`、`skuNo` 保留作核对，各字段按自身含义匹配。

以 ERP 订单与订单行标识查重，只汇总匹配行的 `goodsCost`。用 `srcTid`、`srcOid` 与平台订单和子单对账，混合订单仅计目标商品的明细行。分别记录不同订单状态、缺失成本及分页覆盖。销售额、退款、其他成本采用同一店铺、商品和统计期的口径。

## 网页接口

固定向 `https://erp.huice.com/api/main/oms/tradeQuery/query` 发起只读 JSON POST。签名定义固定 `pageTab=ALL_ORDER` 和总数查询。要求平台响应 `success=true`、`errorCode=200`，并校验订单列表和分页元数据。CLI 返回订单、订单明细及成本字段，收件资料和备注不进入结果。

## 运单和商品

在订单头查看 `logisticsNo`、`logisticsName`、`logisticsStatus` 和可选的 `logisticsNoInfoList`。同店同单按承运商和运单号查重，单号与列表重复时只计一次。商品行按店铺、`tradeId`、行 `id`（缺失时核对 `tradeItemId`）识别。只有明确的行号或运单号对应关系才能用于多包裹分配。缺少关系时保持订单级关联。

例如模拟订单 `{"tradeId":"T1","logisticsNoInfoList":[{"logisticsNo":"L1"},{"logisticsNo":"L2"}],"items":[{"id":"I1","weight":"0.30","goodsCost":"2.30"}]}` 无法确定 I1 属于哪个包裹。订单、运单及商品行的 `weight`、`volume` 仅在源返回时具有数值，单位和体积可用性待实测。缺失标量为 null。付款窗口无法覆盖此前付款的订单在窗口内的变更。
