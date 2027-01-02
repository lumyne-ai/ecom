# 千牛搜推视频表单

使用正式版已登录的商家容器。核对实例、容器与页面店名，生成独立 UUID。日常标签不参与操作。

```sh
ecom-cli task open --instance "$I" --container "$C" --task-id "$T" --url 'https://myseller.taobao.com/home.htm/material-center/material-management?tab=recommend' --json
```

等页面加载。每条命令形式为 `ecom-cli soutui <动作> --instance "$I" --container "$C" --task-id "$T" --shop-name "$SHOP" --item-id "$ID" --json`，按下表追加参数。SHOP 是页面店名。保持同一任务，工作间隔较长时每分钟用 task heartbeat 续期，普通任务闲置五分钟可能关闭。

|动作|追加参数|结果|
|---|---|---|
|locate|无|搜索商品 ID，读取精确商品行、空位和已有素材 ID|
|open|无|从首个空位进入发视频，核对关联商品|
|inspect|可同时传 --video "$MP4" --cover "$IMAGE"|只读检查原表单；传入两文件时回读 coverMatch 和当前阶段|
|upload|--video "$MP4" --yes|向平台上传授权文件，等待视频预览与初始封面，cover 布尔值只表示加载|
|cover|--video "$MP4" --cover "$IMAGE" --yes|应用指定 3:4 图片，回读 coverMatch。已匹配则复用|
|ai|--video "$MP4" --yes|获取平台 AI 标题和正文，读取 form.draft|
|fill|--video "$MP4" --plan "$JSON" --yes|回填调用方提供的终稿，回读核验|
|verify|--video "$MP4" --plan "$JSON" --cover "$IMAGE" --defer|核对视频摘要、封面、文案和确认按钮可用性，交接任务面板|

使用绝对路径。JSON 为单行字段 {"title":"…","body":"…"}，标题 1–20、正文 10–1000 个 UTF-16 单元。上传、AI、回填均有外部副作用。只在授权范围内使用 --yes。返回 submitted=false，确认发布由用户处理。遇验证、无空位、摘要不符、已有不同文案、初稿缺失或执行结果未知时保留任务并检查原页面，禁止盲重试。交接后表单依赖原标签，未证明平台保存草稿。

## 自定义封面

从 capabilities 的 soutui cover 和 soutui verify 核对 --cover 与 soutuiCoverProtocol=1。IMAGE 是绝对路径的正向 3:4 PNG/JPEG（本地上限 32 MiB），运行环境需 ffmpeg 与 ffprobe。选图和视觉判断由调用方完成。只在已授权的指定表单使用 cover --yes，上传后、AI 前执行。verify 从同一文件重新取摘要并检查当前页面，不替换图片。已有不同人工选择时由调用方先核对。

通过绑定任务中视频预览框的已选封面和局部图片控件执行。只操作唯一图片输入框，弹窗需能核对目标预览后才确认局部裁剪，绝不点击发布。回执 coverMatch.targetDigest 是文件 SHA-256，previewDigest 是可见封面的降采样摘要；matched 是 3:4 比例及图像近似匹配，允许轻微转码，不能代替实际目视检查商品和边界。平台图片尺寸不符、受跨域限制、编辑控件不唯一、预览不同或结果不明时暂停。保留原任务，inspect 后若已填文案可 verify 不加 --defer 只读复查。未填时先人工核对选中封面和未完成弹窗，已匹配的 cover 操作复用同一选择。不得盲重试。页面控制基于已知主预览与局部控件特征，真实店铺的上传弹窗与跨域读图仍待授权实测。

## 页面 API 对照

由页面原生会话发起请求，自动化操作表单并读取可见结果。接口用于诊断，不保存签名、授权头或会话值。

- 千牛商品查询 GET h5api.m.taobao.com/h5/mtop.taobao.feeds.material.item.list/1.0/，data 包含 pageNo、pageSize、scene=material_center、condition（itemIds 数组的 JSON 对象字符串）、statWindow、source=qn_material_center。核对 ret、data.fail、model 和实际商品列。
- huodong.taobao.com/wow/z/guang/publish-feeds/videoPreview 的 content_data.items[0].itemId 对应商品。POST mtop.taobao.media.guang.session.generate 返回 data.publishSession，mtop.taobao.media.guang.item.listitems 使用 source、item_id_pool，返回 data.data、cursor、hasNext、size。
- 文件控件触发 upload.media.aliyun.com/api/gateway/bizConfig、mtop.video.second.upload.taobao（bizCode、requestId、uploadId、sdkVersion 等，返回 data.model）及 stream-upload.taobao.com/api/upload.api。以实际页面上传状态及预览 blob 的 SHA-256 校验文件。
- 智能封面 mtop.taobao.media.guang.publish.intelligent.productpic/4.0 使用 itemId、picUrls、templateSize、fileId、title、summary、coverScale，以 reqId、status 和对应 .result/1.0 查询。核对当前选中封面已加载。
- AI 文案 mtop.taobao.feeds.content.copywriter.submit/1.0 的 request 含 itemIds、images、fileId、num，后续 .get 按 request.reqId 查询。以关联商品页面实际显示的标题、正文为准。未调用最终发布接口。
