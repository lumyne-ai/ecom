# 巨量千川乘方商品计划视频

用户要把指定 MP4 加入已有乘方商品计划时使用。典型请求「用 Ecom 浏览器操作与授权网页探索，把这条视频加入指定乘方计划」。由调用方选择视频和广告标题，确认商品、出资账户和写入授权。只允许一条明确的本地 MP4。要求已登录的 Ecom 容器、任务能力与该实例已开启的本机 CDP。登录凭证由浏览器托管。

## 1. 核对计划

用 containers list、doctor 核实实例及容器 UUID。广告账户、计划和商品 ID 以原始十进制字符串传入。按下列命令执行，不临时抓包、拼接脚本或改用普通标签页。

    ecom-cli qianchuan video check --instance INSTANCE --container CONTAINER --account-id ACCOUNT --plan-id PLAN --product-id PRODUCT --video ABSOLUTE_MP4 --json

命令在独立任务中打开乘方商品计划列表，进入目标计划的素材页，核验所选商品和可见视频列表。命中同名文件返回 existing 和素材 ID，跳过上传。同名仅表示文件名匹配，sha256 只来自本地文件。文件改名、隐藏、已删除或未展示的历史记录须另外核对。未发现同名时检查上传面板并返回 uploadReady，不选择文件。适用范围为列表首页可定位、有可见视频的单商品计划。页面不匹配时停止并报告。

## 2. 上传一条

    ecom-cli qianchuan video upload --instance INSTANCE --container CONTAINER --account-id ACCOUNT --plan-id PLAN --product-id PRODUCT --video ABSOLUTE_MP4 --title "广告标题" --yes --json

仅在授权关联这条视频后使用。命令内置同样的核对，可直接调用。标题长度为 1 至 55，平台要求时才填写。上传使用受控文件选择器和目标页面原生提交逻辑。按计划串行执行，禁止并发重复提交。在投计划通过审核后可能消耗原预算。此操作不公开发布抖音作品，不变更出价或预算，不启动额外追投。

## 3. 核验结果

仅 added 且出现新素材 ID 并验证数量变化才报告本次添加成功。review 单独报告，审核通过也不表示获得消耗。保存任务、操作、计划及素材 ID。若接管、登录、验证、限流或网络中断，保留任务并检查 recovery.taskId 和 phase。文件上传与计划关联是两个阶段。结果未知先核对素材库、原任务与计划记录，用 check 复核已显示的素材。不得盲重传或重复关联。操作路径变化交由能力维护方修复。

已在 macOS Ecom Dev 验证既有视频回读、跨页检查和上传面板。新建关联流程基于已跑通的 CDP 路径及模拟测试，其他操作系统另行验收。
