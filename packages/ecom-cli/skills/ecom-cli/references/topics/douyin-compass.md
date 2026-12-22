# 抖音电商罗盘 → 经营 → 首页 → 经营概况

“罗盘经营概况”“抖音经营概况”均指经营首页的经营概况卡片。收支概况、经营诊断和店铺排行属于其他模块。

## 入口与时间

确认已授权的抖音商家容器，固定 Ecom 实例。检查 capabilities 中的 douyin compass overview、Agent 任务、任务面板、元素等待和该实例开放的本机 CDP。普通查询只需要店铺，可选时间。使用唯一容器 ID 或精确名称。

```sh
ecom-cli douyin compass overview --instance INSTANCE --container SHOP --json
ecom-cli douyin compass overview --instance INSTANCE --container SHOP --period 1d --json
ecom-cli douyin compass overview --instance INSTANCE --container SHOP --start-date YYYY-MM-DD --end-date YYYY-MM-DD --json
```

- 省略时间默认 7d。1d、7d、30d 为上海时区截至昨日的完整自然日。realtime 为当天截至各响应时刻，连续读取期间数值可能更新。
- 自定义传两个日期，可显式加 --period custom。包含起止日，最多 31 个已结束的连续自然日。平台提示自定义人数指标按日直接相加，不代表跨日去重。历史可用范围以平台实际响应为准。
- 运行一次即可。任务面板显示实际查询日期、进度和当前步骤。页面首页可能保留默认实时筛选，取数范围以请求参数和回执为准。只读打开指标配置，读取可用指标代码后取消，保留原勾选。全量查询需要数分钟，应用层负责命令间隔、业务过滤与保存。

## 字段和查询归属

CLI 在指定容器的 Agent 任务页打开 https://compass.jinritemai.com/shop 并核对当前店铺。固定 CDP target，在原页会话内串行 GET 同源 /compass_api/shop/common/homepage/ 下的四种接口。运行已接入任务时直接使用 CLI，页面不匹配则停止并报告。

| 响应键 | 接口 | 查询范围 |
| --- | --- | --- |
| overview/0、overview/1、overview/2 | core_index_v3 | 全店、自营、合作分别一次，index_selected 为全部指标代码的逗号列表 |
| core_trend/指标代码 | core_trend_v3 | 全店按指标取全部时间序列，含实际返回的比较序列 |
| content_detail/指标代码 | content_detail_v3 | 全店按商品卡、直播、短视频、图文、其他分布 |
| terminal_detail/指标代码 | terminal_detail_v3 | 全店按抖音、极速版、商城 APP、红果短剧、豆包、其他分布 |

四种接口无分页。begin_date、end_date 使用 YYYY/MM/DD 00:00:00，date_type 分别为实时 1、近一天 20、近七天 21、近三十天 23、自定义 999。activity_id 为空，operate_type 为 0、1、2。除终端分布外 terminal_code 为 all。三种明细按 index_name 查，保持原生维度独立。

核对 instance、container、shop、period 和 taskId。metrics 给出页面名称与代码。以返回清单为准，已观察到交易、结算、退款、流量共 48 项。responses 每项包含路径、参数、获取时间、HTTP 状态和脱敏 body，要求 HTTP 200 且 st 为 0。通过响应键关联指标和维度。

- body.data.module_data.homepage_core_index.compass_general_multi_index_card_value.data 中每行按字段取 index_value。value、last_value、last_period_change、out_period_ratio、benchmark 和 value_ratio 分别为本期、上期、变化量、相对变化、同行参考和占比。extra_value.benchmark_type.value 为 1 时表示同行标杆，0 为同行基准。金额单位 3 为分，比例单位 4 为小数。保留原值和单位。
- 趋势在 body.data.module_data.homepage_core_index_trend.unify_chart_info。按 axis_config 和 axis_data 的键关联，保留 x_str、y 和所有实际时间点。趋势可能包含对照周期。全天总额使用汇总，人数跨载体或终端可能重复。
- 核对 coverage.requested 和 received，查看 complete、missing 与 noValue。平台仅给单位的项不填零。原始结构缺失时说明缺口。仅在核对完成后向调用方交付并返回主流程。

## 接管与恢复

登录、验证码、访问受限、限流、目标变化或请求结果不明时停止，保留原页和 error.recovery.taskId。检查 task status，必要时由用户在原页处理并交还控制权。确认限制解除、日期和账号仍一致后，在原命令上加 --task-id TASK，复用已完成响应。跨日或实例、标签、容器、店铺不符时停止核对。保持本机私有进度文件，成功后 CLI 清理本任务进度并结束任务。核对 taskState 和 pageClosed。禁止并行重发、切换账号重试或另开镜像页面。
