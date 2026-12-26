# 千牛商品草稿

用户请求示例：「用千牛商品草稿把指定目录的商品填到我的店铺，保存草稿。」

覆盖新版千牛新建商品页面、单维销售规格及本地图片。终点为保存草稿。所有命令使用同一实例、店铺、任务与选中标签，保持用户前台焦点。正式发品、删除草稿、覆盖同名记录均不在该能力范围内。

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