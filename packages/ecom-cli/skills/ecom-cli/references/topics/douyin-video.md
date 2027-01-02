# 抖音视频发布与作品数据

本页用于当前 Agent 在已授权的抖音创作者账号准备视频、提交作品和回查数据。执行后回到原任务报告实际状态。上传和提交是两个独立动作。仅读取作品时直接进入第 4 步。

## 1. 检查素材

Agent 负责准备视频、标题、纯正文和一张封面。优先使用已确认的图片。缺少封面或返回 DOUYIN_COVER_REQUIRED 时，由 Agent 按用户的生成工具与预算约定先制作一张 3:4 竖图，建议 1080×1440。标题和主体放在中央 1080×810，关键信息向内留边。横版由 CLI 居中裁切。先检查当前 Agent 可用的生成能力，遇到缺失或授权不足时报告缺项。

需要本地 ffmpeg 和 ffprobe。材料参数为 --video MP4、--cover 单张正向 PNG/JPEG、--title 标题、--description-file UTF-8 纯正文、--declaration ai-generated 或 none、--visibility public。根据实际内容选择声明。首版仅支持公开、允许下载、立即发布。其他范围和定时需求请停在提交前。

运行 ecom-cli douyin video preflight 加材料参数与 --json。此步不打开网页。读取 digest、fields 和 previews，实际查看竖图及横版，检查文字、裁切与可读性。必要时重新排版原图并重做预检。核对文案后再准备。

## 2. 准备作品

先用 doctor、containers inspect 和 cdp endpoint 确认用户指定的 Ecom 实例和容器。线上命令都带 --instance 实例 UUID、--container 容器 UUID、--account-id 目标抖音号、--json。缺少账号信息时先只读核对。凭据留在 Ecom。

明确可上传时执行 ecom-cli douyin video prepare，带上述身份和材料参数及 --digest 预检摘要。保留 preparation 和原任务。CLI 用原生任务打开创作者中心，核对账号后经绑定的 CDP 操作视频文件框、编辑器、声明、竖横封面，等待平台检测。等待期间保留任务。摘要变化重新预检。验证或接管时停止写入，按 [任务交接](shop-tasks.md) 在原标签操作，核对任务归属和页面变化。部分上传或任务超时先检查原页面，避免重传。

## 3. 核对并提交

用 ecom-cli douyin video verify 加身份参数和 --preparation 准备编号，检查 checks 和 ready。回看原页面的封面、视频和文字。页面变化或检测未完成时停止提交。只要求准备时在这里结束。只有用户授权发布这份作品且 ready 为真时，才执行 ecom-cli douyin video submit 加相同身份、--preparation 编号、--confirm 复核值。确认值只用于绑定表单，不能代替授权。

当前用户主目录下的 .ecom-cli-douyin 私有目录保存预览和准备记录，含表单文本和提交尝试，留在本机，勿放进共享文件。提交前写入一次性记录。acknowledged 或 redirected 只表示收到网页提示或跳转。出现超时、回执缺失、DOUYIN_ALREADY_ATTEMPTED 时进入回查，不重复点击。

## 4. 查询作品

ecom-cli douyin video list 加身份参数，读取创作者中心作品管理页面实际加载的列表响应，按作品 ID 去重。包括私密作品，向用户只展示任务所需内容。输出 coverage 和 items。核对 complete、total 和 unique。分批加载不足时报告实际覆盖量。metrics 保留平台原值，例如 view_count、completion_rate、bounce_rate_2s、subscribe_count。小数比率转百分数需乘 100，空值不作零处理。区分 metrics 和 statistics 的更新口径。

ecom-cli douyin video status 加身份参数，选择 --item-id 作品 ID 或 --preparation 准备编号。后者按提交时间范围与文案匹配候选。检查 lookup、review、status、可见范围和作品链接，遇到 ambiguous 或 unknown 继续人工核对。链接存在不能证明审核通过。成功后按任务交接说明结束原准备任务。
