# Ecom 0.1.35 Windows x64 正式更新

构建源码 `bbb39b6b7cb891e3a146cfbe50f2ab7b50a51929`，仓库 [lumyne-ai/ecom](https://github.com/lumyne-ai/ecom)。正式构建入口为 `node ecom/build-windows.mjs`。

- 正式签名和验签通过，发布者为 Suzhou Guance Consulting Co., Ltd.，时间戳为 Certum SHA-256 RFC 3161。协议 1 的 signing 字段为旧版兼容值，签名信息见 authenticode。
- 更新器自检、完整载荷验证和损坏分片拒绝测试通过。按顺序重组 5 个分片，核对签名文件 SHA-256 为 `a0ec6ff6af9bae9a44b662559f8508a684ed510313e19b20b3f963d31b375424`。
- Windows 端 CLI 登录模块 10 项测试通过。此次保留现有正式版，由使用者验收应用内更新、重启和用户数据保留。
- npm 稳定渠道 `@lumyne/ecom-windows-x64@0.1.35` 于 `2026-12-14T08:53:44.480Z` 发布。从 latest 回读并下载，SHA-512 完整性和本地制品逐字节比对通过。从公开渠道下载全部 5 个分片，重组后与已验签的安装器一致。
