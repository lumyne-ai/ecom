# 1688 商品详情

输入数字商品 ID，或商品详情页链接 `https://detail.1688.com/offer/ID.html`。使用支持 1688 原生取数的 Ecom 和其中已登录的 1688 账号。仅有一个 1688 账号时自动选用，有多个时通过 `--container` 指定。Ecom 在该账号的Agent 任务窗口加载商品并读取详情及资质响应，任务管理器保留执行状态。

```text
ecom-cli 1688 media <商品ID或详情链接> --json
ecom-cli 1688 media <商品ID或详情链接> --container <Ecom账号> --out <新JSON文件> --json
```

默认在当前目录生成 `1688-<商品ID>.json`，命令回执包含实际文件路径及覆盖状态。图片、视频和证书附件以链接写入报告。报告按来源保留顺序与同一素材的多处关联。

## 页面和接口

- **主图与完整图库**来自商品详情页的 GET 响应。页面初始化 `window.context.result.data.gallery.fields`，以 `offerId` 核对商品，`mainImage` 为主图，`offerImgList` 为完整图库，`video` 为图库视频信息。必要时读取同一图库组件中已出现的播放源。响应无分页。
- **SKU 与价格**来自 `Root.fields.dataJson.skuModel.skuInfoMap` 及 `skuProps`。按组合的选项名称关联图片，保留平台的 `price`、`discountPrice` 等原字段及价格精度。顶部展示价来自 `mainPrice.fields.priceModel.specificSkuPriceModel` 等商品价格字段。它可能对应某个热销款，按 SKU 读取时使用 `skus` 中该款的价格。金额单位为人民币。
- **商品属性**来自 `productAttributes.fields.data`，保留完整字段名称和值，规格文本含页面截断部分。
- **商品资质证书**使用页面 `productWarning.fields.officialDocInfos` 和页面自然请求的资质响应。响应为 GET `h5api.m.1688.com/h5/mtop.1688.mmga.offerdetail.service/1.0/`，其 `data.mmgaRequest.serviceName` 为 `pcOfferCertificateService`，`offerId` 必须等于请求商品。以 `ret` 中的 `SUCCESS` 及响应商品 ID 核对结果。平台证照展示只反映网页信息。
- **包装信息**来自 `productPackInfo.fields`。按 `pieceWeightScale.columnList` 解释包装行的字段和单位，使用每行 `skuId` 关联 SKU。页面确实没有包装块时返回 `null`。
- **详情素材**来自 `description.fields.detailUrl`。已核对页面以 GET 加载 `itemcdn.tmall.com/1688offer/…`，响应将详情 HTML 放入 `offer_details.content`。命令在当前商品文档中按正文顺序识别图片、视频源、视频封面、行内背景图及嵌入链接。样本页同时发起多个 MTOP 服务请求，图库和正文素材可从上述页面与 CDN 载荷直接核对。

## 结果与恢复

- `coverage` 逐类提供计数和状态。`captured` 表示取得该类信息，`absent` 表示页面明确为空或未展示可选模块，`partial` 或 `unavailable` 表示存在缺项、接口失败或来源没有准备好。
- 发生登录、访问验证、商品跳转或商品不可用时，CLI 返回结构化原因。请在同一个 Ecom 账号内处理平台提示，再按同一商品 ID 调用。`BROWSER_UPGRADE_REQUIRED` 表示当前 Ecom 版本尚未提供原生取数能力。
