# ecom-cli 已接入取数命令的 CDP 依赖核查

迁移结果见[七项原生取数与桌面登录验收](release-evidence/dev-native-seven-2026-12-13.md)。以下保留迁移前的调查记录。

2026-12-13，源码基线 `18c3dbe9a`。从 [CLI 分发入口](../../packages/ecom-cli/lib/cli.mjs) 核查业务模块、共享会话和 [Ecom 原生路由](../../browser/ecom/native_session_service.cc)。以下 7 个命令存在调用 CDP 的执行路径，均待迁移。结论来自静态调用链核查，未逐项发起线上请求。

| 命令 | 调用路径 | 依赖 |
| --- | --- | --- |
| `item media` | [淘宝／天猫商品素材](../../packages/ecom-cli/lib/data/taobao/item-media.mjs) | 获取 Ecom 调试端点并连接商品页目标 |
| `pinduoduo product-overview` | [拼多多商品概览](../../packages/ecom-cli/lib/data/pinduoduo/product-overview.mjs) | 通过 Ecom 调试端点查找、读取和关闭目标页 |
| `1688 media` | `1688.offer.get` → [商品详情采集](../../browser/ecom/alibaba1688_offer_capture.cc) | 进程内执行页面脚本、读取资质响应 |
| `taobao qianniu-products` | `qianniu.products.raw` → [原始响应采集](../../browser/ecom/qianniu_products_response.cc) | 进程内监听网络并读取商品列表响应 |
| `xhs search` | [搜索](../../packages/ecom-cli/lib/data/xiaohongshu/search.mjs) → 小红书研究会话 | 支持研究会话的实例使用该路径 |
| `xhs note get` | [笔记与评论](../../packages/ecom-cli/lib/data/xiaohongshu/note-read.mjs) → 小红书研究会话 | 支持研究会话的实例使用该路径，包括不读评论时 |
| `xhs auth status` | [前台登录核验](../../packages/ecom-cli/lib/data/xiaohongshu/storefront.mjs) → 小红书研究会话 | 登录状态辅助查询，单独打开首页不走该分支 |

后三项共享 [xhs.research.*](../../packages/ecom-cli/lib/data/xiaohongshu/research.mjs) 和[原生研究会话](../../browser/ecom/xhs_research_session.cc)。该会话通过 DevToolsAgentHost 发送 Runtime 和 Network 指令。进程内协议调用无需开放调试端口。

本机全局安装的 0.11.1 中，`1688 media` 固定访问外部 Chrome 9223。上述源码已移除这一端点，[关闭监听的实测](release-evidence/dev-1688-native-offer-2026-12-13.md)仅验证了外部依赖已消除。其余已接入的取数路径（含生意参谋）未发现 CDP 取数调用。显式调试命令、仅允许识别调试实例的选项、仅获取目标标识的代码不计为业务协议调用。
