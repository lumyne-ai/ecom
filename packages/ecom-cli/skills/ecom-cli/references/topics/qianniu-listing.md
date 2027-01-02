# 千牛商品草稿

## 素材上传和交接检查

已有商品上传 SKU 搜索图、商品视频或材质 Live 前，核对 ecom-cli capabilities 中 commandContracts 的 listing edit.output.fileChooserGuard 为 1。缺少该约定时暂停媒体写入，保留已完成项并提示更新 CLI。只由 listing edit 处理本地上传，禁止另点本地上传或单独调用文件注入接口。

逐项核对媒体回执。新增素材须有 chooser 为 direct 或 intercepted，且 surface 为 clear。preview_required 仅在 surface 为 preview 时进入材质预览，核对视频、模板与文案后仅确认组件。取得成品编号后带 mediaId 只读复核。已匹配的素材直接跳过。inspect、blocked、标识不符、回执缺失或残留遮罩时保留原任务，检查素材库和目标槽，避免重复上传。

交接前对同一任务执行只读比对，确认全部已授权媒体 matched、顶层 surface 为 clear、页面错误为零、任务无对话框或接管信号。核对任务窗口没有系统选文件窗口或编辑遮罩。网页回读不能证明操作系统窗口状态。只能处理明确属于本次操作且用户未介入的窗口；归属不清、用户正在操作或无法核实时，保留现场并说明情况。禁止全局发送退出键、关闭其他窗口或提交商品。


用户请求示例：「用千牛商品草稿把指定目录的商品填到我的店铺，保存草稿。」

覆盖新版千牛新建商品页面、单维销售规格及本地图片。终点为保存草稿。所有命令使用同一实例、店铺、任务与选中标签，保持用户前台焦点。正式发品、删除草稿、覆盖同名记录均不在该能力范围内。

## 已有商品快速回填

调用方负责核对用户保存的审核版本、字段清册、平台最新值及媒体依据，生成只含已授权差异的操作清单。既有商品始终使用原编辑页。CLI 复用 Ecom 正式版卖家任务，在页面控件内输入和选择，读取表单模型验证；不调用商品提交、保存草稿、上下架或删除。平台可能自动暂存。

1. 使用 task status 确认原任务的店铺、编辑标签和商品。只接受带 itemId 的千牛商品编辑页。准备私有 operations.json，文件路径相对清单所在目录。示例中的版本摘要、商品、店铺、规格与选项均应来自本次审核。

```json
{"revision":1,"version":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","identity":{"shop":"示例店","item":"123","category":"213002"},"operations":[{"id":"title1","target":{"field":"shopping_title"},"action":"custom","old":"","value":"蓝橙两色月亮毛绒抱枕"},{"id":"pattern1","target":{"field":"skuParam_p-20603","sku":"456","name":"蓝色款"},"action":"accept","old":"","value":"几何"}]}
```

2. 运行 `ecom-cli listing edit --instance I --container C --task-id T --shop-name SHOP --item-id ID --plan /absolute/operations.json --json`。核对 digest、results、media 和页面错误。ready 为待执行，matched 已一致。经授权后同一命令追加 `--yes --digest 摘要`。商品、店铺、类目、规格名称或原值不符即复核，禁止改 ID 绕过。命令只接受 accept、custom，保留项不传。主表 shopping_title、purchaseTips 必须传准确 old。当前支持单维规格空位 skuTitle、skuParam_p-20603 图案、skuParam_p-554361099 厘米长度、sellPointCollection 店长主推。SKU 目标都带字符串 sku、name。导购标题当前校验 20–30 单位，汉字计 2，最终以页面提示为准。
3. 素材另需上传授权。value 为审核文件相对路径，hash 为文件 SHA-256 小写十六进制。skuPicture 绑定指定 SKU 搜索主图。auctionVideos 仅追加，target 包含 append=true、videoType=宝贝展示 或 宝贝讲解。按类型独立查重和回读，旧计划沿用展示回执。yinHeWhiteBgImage 使用 800×800、3MB 以内的纯白底 PNG 或 JPEG，空位 old 为空串。仅替换明确拒审的原图时，old 传原图完整 URL，target.replaceRejected=true。使用原生替换，旧图保留至选择新图。缺少替换控件、状态不明或原值变化时停下检查，禁止盲重传。uspImageV3 仅空槽材质 Live，target 包含 mode=material、previewRequired=true，操作的 fields 包含 tab=材质卖点图、template、headline、description。调用方先检查格式、尺寸、时长、版权和素材内容。收到 preview_required 停在制作器，必须查看实际画面、模板和文案，核对后仅确认组件渲染，回读卖点位。保留原页给商家。
4. 复核原值保护摘要、价格库存、优惠、物流、售后以及所有结果。错误数为零不代表媒体审核通过。保留私有 .ecom-edit 记录。occupied、blocked 或 inspect 时先核对现场，尤其是已上传素材，禁止盲目重传。已有独立核实的素材回执可给对应操作传字符串 mediaId（SKU 图片 URL 末段、视频编号或材质成品编号），只用于比对。确认所有目标后用 task handoff --defer 交还编辑页。记录回填和待审状态，不代商家提交。

## 批量新建草稿

适用于可直接打开空白表单、以颜色分类为唯一销售规格的类目。应用负责选品、审核事实与图包、指定类目和授权店铺。CLI 从选定的正式版 Ecom 卖家会话读类目，上传图片并串行新建草稿。运行时无需外部发品助手。单款编辑页按下方 1–3 节操作。

1. 用 task open 在指定实例和容器的新任务打开 `https://item.upload.taobao.com/sell/ai/category.htm`。核对店名和登录状态，另在草稿箱核对同名记录及可用容量。遇到验证、同名或满额先停下。不要混用买家会话。
2. 在项目私有目录准备 batch.json。第一种输入沿用下方单款计划，每个 key 用稳定的文本商品编号。价格取最低 SKU 价，库存取合计。可附白底图字段 white 和导购标题 guide。freight 只用于回读比对，运费沿用新建表单。应用另行核对物流、品牌、视频和其他类目要求。

```json
{"products":[{"key":"001","catId":"213002","plan":"001/plan.json"},{"key":"002","catId":"213002","plan":"002/plan.json"}]}
```

第二种输入为 `{"catId":"213002","workbook":"商品模板.xlsx"}`。使用千牛「商品信息」「规格信息」表，首行表头，商品编号和商家编码按文本保存。商品填宝贝标题、类目完整路径、一口价、总库存及实时属性列。多选用顿号分隔。当属性重名时，在 batch.json 的 workbook 同级用 `attributeIds` 显式指定经核实的编号，例如 `{"适用空间":"676153541"}`。仍会校验列名与选项。规格填颜色分类、价格、数量及唯一商家编码。Excel 同级按商品编号建目录，内含主图、3比4主图、详情图、SKU图和可选白底图。SKU 图主文件名与颜色分类完全相同。其余图片按自然文件名排序。使用本地 JPEG、PNG 或 WebP，单张至多 10 MiB。主图、SKU 图、白底图为正方形。其他规格轴、前置关键属性或缺失事实交回应用处理。

3. 预检运行 `ecom-cli listing batch --instance ID --container C --task-id T --shop-name SHOP --plan /absolute/batch.json --json`。检查 rows 中每款的标题、类目、最低价、库存、规格和图片数。预检会读取在线表单，不上传或保存。用户授权批量上传并保存草稿后，在相同命令追加 `--yes --digest 预检返回值`。不提供发布、覆盖或删除操作。
4. 逐款检查 draftId、status 和 gaps。verified 表示新开任务回读标题、价格库存、规格编码与各组图片通过，skipped 表示本地已有已验证回执。unverified 有编号，原批次恢复仅重读此款。blocked 停止核查原任务、素材和草稿箱，禁止自动重放。unstarted 尚未执行。退出非零时仍收集逐款结果。保留清单同目录的私有 .ecom-drafts 记录。去重范围是该目录、容器、店名及商品编号，移动目录时一起保留。不可通过改编号或清空记录绕过待核实状态。完成后关闭本次任务，交给商家检查草稿。

## 1. 核对任务

通过 [店铺任务](shop-tasks.md) 的 task open 在已指定的卖家容器进入千牛。通过商品菜单找到发布商品，若新开标签，核对 task status 并 task select。每次使用 ecom-cli listing 子命令时携带 --instance ID --task-id TASK --container 容器ID --shop-name 页面显示的店铺名称 --json。写操作另需 --yes，使用前核实用户授权。需要选中实例的 CDP 端点，默认正式版，用户明确指定才用 Dev。

- 在类目页面用 listing category --keyword 品名 --category 完整类目路径 --yes。类目路径以 > 分隔。已有同词查询时优先通过同源 retrievalDataAsyncOpt 复核，再操作类目页。仅自动接受相符的首项。品牌、型号等额外步骤需在原任务中核实。
- listing inspect 读取发布页标题、属性 ID、星号项、销售行、素材标识和物流选择。listing materials 通过页面 MTOP 的 picturecenter.console.dir.query 读取素材目录。listing drafts 通过当前类目页面已加载的 draftList.json 获取条数与记录。可用空位不足时保留任务并通知用户。

## 2. 填写商品

由调用方将用户确认的商品事实整理为私有 UTF-8 JSON 文件。后续命令均带 --plan 绝对文件名。相对路径从 JSON 文件所在目录解析，引用文件位于该目录内。示意结构如下，属性编号、物流与规格由当前页面和实际资料决定。

```json
{
  "title": "商品标题",
  "category": "一级类目>二级类目",
  "attributes": {"123": "属性值", "456": ["选择一", "选择二"]},
  "freight": "指定运费模板",
  "square": ["square/01.jpg"],
  "portrait": ["portrait/01.jpg"],
  "detail": ["detail/01.jpg"],
  "skus": [{"model":"型号一","style":"款式一","code":"A1","stock":10,"price":12.5,"image":"sku/a.jpg"}]
}
```

可用 workbook 相对路径配合 images 对象替代 skus。images 按规格编码映射图片路径。先用 listing columns --workbook 工作簿绝对路径 --json 在本地扫描。该命令无需浏览器。识别单位、同义列、表头所在行和工作表，按字段含义选择销售明细。核对 candidates 的 missing、conflicts 以及 sheets 中的表头。型号、销售价、库存、规格编码均唯一匹配时可自动映射。款式和图片路径为可选列，images 按编码优先。

遇到跨行表头、不同命名、重复候选或多个规格列时，Agent 结合原表上下文和商品档案，按列的业务含义生成计划中的 mapping，示例为 `{"sheet":2,"header":4,"start":5,"end":11,"map":{"model":[5,7],"stock":2,"price":4,"code":1,"image":6}}`。序号均从 1 起算，sheet 取扫描结果序号，start、end 为可选数据行范围。model 可以是单列，也可以按颜色、尺码等顺序组合。避免小计、说明行、采购表和定价依据表，歧义未消除时暂停。复核总行数、规格组合、文本编码前导零、币种、含税口径及最低价。仅重建临时导入表，保留用户原表。旧版 xls、无计算结果的公式、缺失合并值需要先在本地整理成经核对的计划行或 xlsx 副本。价格采用元，保留至分。用已核实的标题，最多 60 字符。先准备完整计划，保持商品事实和图片顺序可追溯。

1. listing title --yes 填空标题。listing attributes --yes 按属性 ID 选择候选。联动出现新选项时重新检查，缺少依据的必填项交给用户。核实运费模板和上架时间的当前选择。
2. 依次用 listing media --group square、portrait、detail，各带 --yes。按组向空槽投放，素材选择器根据文件名及内容摘要匹配，回读顺序。缺少对应入口时保留已有图。透明图和视频需另行处理。
3. listing sku --yes 生成仅含五列销售数据的临时工作簿。页面通过 skuAiBatchImportAsyncRender 识别。仅在空表且预览规格一致时追加，再比对价格和数量。已有规格时核对原行。使用 listing pricing --yes 补录编码、一口价取全部 SKU 最低价，启用满 2 件默认 9.5 折。优惠与上架时间不符时人工核对。listing media --group sku --yes 逐行填入 SKU 搜索主图。
4. 核对每批返回的 media 标识与 listing inspect 的回读。计划中增加 materialIds，其中 square、portrait、detail 分别为对应顺序的标识数组，sku 为编码到素材标识的映射。已有素材需先独立核实归属，不能仅靠张数或复制当前页面状态认定。listing verify 检查识别的必填项、库存、价格、配图及默认设置。遇到未适配控件、登录、限流或人工接管，停止动作，保留任务并核实原页面。

## 3. 保存草稿

listing save --yes 仅在已核对素材标识和表单内容后使用。优先读列表检查同名和容量。满 10 条返回 full，保留页面，请用户自行处理。existing 核实同名草稿。incomplete 根据 issues 补齐。保存依赖千牛页面，预览接口不算保存。保存后以列表中唯一新增且标题匹配的 ID 为准，saved 返回 draftId。unknown 或超时仅用 listing drafts 复查，禁止重复写入。处理完后按任务契约结束本任务。