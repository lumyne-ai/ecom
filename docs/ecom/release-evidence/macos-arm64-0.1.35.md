# Ecom 0.1.35 macOS arm64 正式更新

构建源码 `87ddb2bc16a2d2563b6f88a79e9c4e94ad0ff6cf`，仓库 [lumyne-ai/ecom](https://github.com/lumyne-ai/ecom)。使用正式构建入口生成 npm 应用内更新载荷。

- Developer ID 签名和 Apple 公证通过。提交编号 `f9004983-6347-4c5d-97b8-92d8011d3296`，提交文件 SHA-256 为 `c514130885ef10603ab3d22d7322d95ca10398f9f61bfd4edfa73b8e0835dacc`。
- npm 制品 SHA-256 为 `dbd528ce051677b604495977d0ae7911be48969d3ad620b6f6062f05fbe47255`。构建脚本回读压缩包，核对应用签名、票据、Gatekeeper 和更新器自检。
- 在隔离目录验证 0.1.28 历史签名副本迁移、回滚、失败恢复及测试数据保留。此项为离线文件测试，没有启动浏览器。
- 保留现有正式安装，由使用者验收应用内更新、重启和数据保留。
- npm 稳定渠道 `@lumyne/ecom-macos-arm64@0.1.35` 于 `2026-12-14T08:45:11.204Z` 发布。从 latest 回读并下载，SHA-512 完整性和本地制品逐字节比对通过。下载后的应用通过签名、附票和 Gatekeeper 检查。
