# 千牛我的商品

## 业务位置与口径

千牛商家后台 → 商品 → 商品管理 → 我的商品 → 出售中。入口为 [千牛出售中商品](https://myseller.taobao.com/home.htm/SellManage/on_sale)。该表展示指定店铺的在售商品，包含商品 ID、标题、缩略图链接、价格、库存、累计销量、30 日销量、质量分、创建时间和商品状态。店铺页面有「发布时间」列时一并读取。页面为其他状态提供标签和管理操作。

- 原始创建时间是 `upShelfDate_m.value`，已观察到的原始发布时间是 `startDate_m`。两者使用平台原值。千牛页面未标注该发布时间是否为历史首次发布。
- `pages[].items` 是沿用的页面商品视图。其 `createdAt` 和 `publishedAt` 对应各自列名，页面缺列或平台无值时保留 `null`。查看是否有界面未显示的字段时，以同页 `response.body` 为准。

## CLI 调用

```text
ecom-cli taobao qianniu-products --container <店铺容器> --json
ecom-cli taobao qianniu-products --container <店铺容器> --item-ids <商品ID,商品ID> --json
ecom-cli taobao qianniu-products --container <店铺容器> --all --json
```

`--title`、`--item-ids` 和 `--seller-code` 分别对应商品标题、商品 ID 和商家编码搜索，默认读取第一页。用 `--pages` 读取从第一页开始指定的页数（最多 40 页）。用 `--all` 逐页读取全部匹配内容，每次最多 800 件，超出时缩小筛选范围。每页以表格显示的 20 条为准，按页面提供的总数停止。CLI 逐页执行并核对页码，发现读到重复商品或总数变化时报告分页状态变化。

完整响应要求浏览器提供 `qianniuProductsRawProtocol=1`。普通模式可通过 `doctor --json` 查看。Ecom 在指定容器的 Agent 任务窗口读取，结果包含实例、容器、查询条件、分页覆盖、逐页商品、可见标签对照和后台资源清理状态。需要重新登录时，单独记录登录准备。平台已有的安全验证按平台提示处理。

## 完整响应

每个 `pages[].response` 包含实际 `endpoint`、`httpStatus` 和完整的 `body`。当平台用 JSON 字符串封装 `body.data.result` 时，CLI 交付解码后的同一对象。结果保留平台字段名、嵌套结构和缺项，包括隐藏字段、页面配置及新增字段。认证信息由浏览器托管并按既有规则脱敏。上层应用 Skill 决定读取和呈现哪些字段。

列表响应中，商品原始行是 `response.body.data.result.data.table.dataSource`，列定义是同级 `table.column`。若第一页来自初始化响应，`response.body.data.result.data` 是平台返回的组件数组，按 `name: "table"` 和 `name: "pagination"` 查找对应组件。CLI 核对每页计数、页码与商品 ID，原始响应缺失时显式报错。出现 `QIANNIU_RESPONSE_TOO_LARGE` 时缩小每次查询覆盖范围。

## 页面接口

初始化使用 `POST https://h5api.m.taobao.com/h5/mtop.{taobao|tmall}.sell.pc.manage.render/1.0/`。列表使用同一主机上的 `POST /h5/mtop.{taobao|tmall}.sell.pc.manage.async/1.0/`。实际路径由当前店铺页面选择。

| 字段 | 已观察到的业务值 |
| --- | --- |
| 表单 `data.url` | `/taobao/manager/table.htm` 或 `/tmall/manager/table.htm` |
| `data.jsonBody.tab` | `on_sale` |
| `data.jsonBody.pagination` | `current` 从 1 开始，`pageSize` 为 20 |
| `data.jsonBody.filter` | 默认空对象。商品 ID 查询为 `queryItemId` 字符串 |
| `data.jsonBody.filtertab`、`data.jsonBody.table` | 空字符串、空对象，页面根据筛选和排序生成 |

外层 `ret` 为 `SUCCESS`，将 `data.result` 解析成 JSON 后校验 `success: true`。分页来自 `data.pagination`，行位于 `data.table.dataSource`，列名位于 `data.table.column`。

| 行字段 | 页面含义 |
| --- | --- |
| `itemId`、`itemDesc` | 商品 ID 和标题区 |
| `managerPrice.currentPrice`、`managerQuantityNew.text` | 价格、库存 |
| `catId` | 类目 ID |
| `soldQuantityPromotion.soldQuantity` 或 `soldQuantity_m`、`monthlySoldQuantity.value` | 累计销量、30 日销量 |
| `diagnoseInfoV3` | 基础分、扶优分和相关提示 |
| `upShelfDate_m.value`、`upShelfDate_m.status.text` | 创建时间、商品状态，已对照 9223 店铺列头 |
| `startDate_m` | 页面独立「发布时间」 |
| `operator_m` | 平台返回的商品行操作配置 |

9223 样本的「创建时间」与原截图对照一致。正式版验收店铺的两列时间在同一商品上可以不同。
