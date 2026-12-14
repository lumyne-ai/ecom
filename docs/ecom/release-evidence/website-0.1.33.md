# Ecom 0.1.33 官网首装包验收

2026-12-14，[下载中心](https://download.lumyne.cn/) 已切换到原生提交 `a8b4e11a0010828e1c9f484541a7954e540b1cd0` 的两个正式制品。官网仅替换 Ecom 卡片和对应的旧版升级提示。

- [Windows x64](https://download.lumyne.cn/files/Ecom-0.1.33-windows-x64.exe) 共 209258864 字节，SHA-256 为 `c96d054ab326e15fea5c6499f1aa2d0aed481513eae4a8e1cde901cbeffdf903`。从正式 npm 分片重组，公开下载后通过 SignTool 验证企业签名与 RFC 3161 时间戳。保留原用户数据、应用已卸载的 Windows 机器安装成功。核对安装版本、提交、六个原生文件签名和快捷方式路径。独立测试目录启动后 CLI 列举容器成功，正常关闭。
- [Mac Apple 芯片](https://download.lumyne.cn/files/Ecom-0.1.33-macos-arm64.dmg) 共 201987238 字节，SHA-256 为 `fe212aa507a8a723bc88067d3644a2bb8ac58e3d1d575ab262b84e67832493a6`。复用已发布 npm 包中的已公证应用，按项目 DMG 打包步骤签名、公证和附票。Apple 提交 `70de4bc5-541a-4141-b37a-d30fad7fa112` 已获接受。挂载复制后的应用通过严格签名、附票和 Gatekeeper 校验。
- 官网两个文件各使用两段不重叠的 HTTPS 范围请求覆盖全部字节。四段响应均为 206，下载日志对应范围完整，两份 SHA-256 与正式制品一致。
