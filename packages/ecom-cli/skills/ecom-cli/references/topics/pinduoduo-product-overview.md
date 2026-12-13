# 拼多多商品概况

## 业务位置

拼多多商家后台 → 商品数据 → 商品概况。页面地址为 `https://mms.pinduoduo.com/sycm/goods_effect`。读取上方指标卡和趋势图。

## 调用

```text
ecom-cli pinduoduo product-overview --container <拼多多店铺容器> --date 2026-12-03 --json
ecom-cli pinduoduo product-overview --container <拼多多店铺容器> --start-date 2026-12-01 --end-date 2026-12-03 --json
```

单日或含首尾的日期区间二选一，按北京时间。指定的日期须在商家后台日历可选范围内。当天为平台实时累计，昨日为分时趋势，其余用自定义日历的期间汇总及分日趋势。自定义日期即使只有一天，也采用页面自定义筛选的口径。

使用支持原生后台取数的 Ecom 和 Tesseract 英文 OCR。Ecom 在指定店铺容器创建隐藏页面，通过页面正常日期筛选读取平台显示的指标卡，并接收该页实际返回的趋势。CLI 会核对页面显示的期间。缺记录和无法可靠读取的值分别通过 `trendComplete`、`unread` 和 `businessStatus` 报告。

会话失效时，商品概况命令会按[桌面登录](../desktop-login.md)流程在原实例和店铺恢复登录。确认进入商家后台后，重试原查询一次，结果带有 `loginRecovered`。需要验证时保留原页面，交由用户处理。

平台卡片显示的 `--` 原样保留。识别置信度不足时，如已安装 ImageMagick，可用缩小后的卡片再次识别。仍未能读取的指标保留空值并列入 `unread`。

## 平台响应与指标

观察到的请求均为 `POST https://mms.pinduoduo.com/sydney/api/goodsDataShow/<接口名>`，平台成功条件为 `success=true`、`errorCode=1000000`。

| 接口名 | 请求业务参数 | 结果 |
| --- | --- | --- |
| `queryGoodsPageOverviewForMms` | 实时模式由页面发起 | `result.todayData`、`result.todayList` 等 |
| `queryGoodsPageOverView` | 昨日传 `queryType=0`、`queryDate`。自定义传 `queryType=7`、`startDate`、`endDate`、`queryDate=endDate` | `result` 的总览指标及对比，界面显示的数字取自指标卡 |
| `queryGoodsDataDayTrendForMms` | `statDate` | `result[]`，时间点为 `statHr`。当前签名读取操作为 `data.pinduoduo-product-overview-hourly` |
| `queryGoodsPagePlnOstListByDate` | `queryType=7`、`startDate`、`endDate`、`queryDate=endDate` | `result[]`，日期为 `statDate`。平台可能附带额外周期，CLI 按请求区间筛选 |

页面自行携带平台的会话和请求校验材料。结果的 responses 保留本次时间范围对应的趋势和汇总响应。实时模式下两者共用 chart。

| 字段 | 对应指标卡 |
| --- | --- |
| `guv` | 商品访客数 |
| `gpv` | 商品浏览量 |
| `goodsFavCnt` | 商品收藏用户数 |
| `vstGoodsCnt` | 被访问商品数 |
| `payOrdrAmt` | 成交金额 |
| `payOrdrCnt` | 成交订单数 |
| `payOrdrUsrCnt` | 成交买家数 |
| `payUvRto` | 成交转化率 |

`summary` 保留卡片显示值和标注单位。趋势保留平台返回的业务字段原值，包括分时或分日时间点和可用对比字段。区间汇总直接读取页面显示值。
