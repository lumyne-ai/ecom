# Ecom 0.1.33 Windows x64 发布验收

2026-12-14，构建提交 `a8b4e11a0010828e1c9f484541a7954e540b1cd0`。开发版验收见 [Dev 记录](dev-0.1.33.md)。

- 正式构建使用 `node ecom/build-windows.mjs`。SignTool 验证企业发布者 Suzhou Guance Consulting Co., Ltd.、SHA-256 和 RFC 3161 时间戳。协议 1 的 signing 字段沿用兼容值，签名身份见发布清单 authenticode。
- 更新器自检通过，载荷校验成功，损坏分片被拒绝。5 个 npm 分片还原的 EcomSetup.exe 共 209258864 字节，SHA-256 为 `c96d054ab326e15fea5c6499f1aa2d0aed481513eae4a8e1cde901cbeffdf903`。
- 使用还原的安装包直接从 0.1.23 升级，安装退出码 0。安装元数据中的版本和提交一致。逐项验证 Ecom.exe、chrome.dll、chrome_elf.dll、chrome_proxy.exe、EcomUpdater.exe 和 Installer/setup.exe 的发布者、证书指纹与时间戳。主程序、核心 DLL 和更新器的散列均与签名记录一致。
- 原用户数据 2966 个文件的 SHA-256 与升级前备份全部一致。用独立数据目录启动安装版，未开启调试端口，CLI 成功列举容器后正常关闭。此轮未测试菜单自动更新或回滚。
- 签名机重启后曾出现 SignerSign 0xc0000225。通过 certutil -csplist 确认缺少 SimplySign KSP。修复官方安装组件并完成已验签的 64 位和 32 位 KSP 注册后，单文件和正式构建均通过签名验证。
