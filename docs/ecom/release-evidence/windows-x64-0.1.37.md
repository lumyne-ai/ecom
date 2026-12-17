# Ecom 0.1.37 Windows x64

构建提交 45d6d75c33717b8a6c639086fdcd4fbe4d63f51e。SignTool 验证 Certum 企业签名及 RFC 3161 时间戳，更新器自检、分片重组、损坏分片拒绝和官网向导内嵌载荷检查通过。Windows 安装器、发布合同与构建工具链测试共 12 项通过。

- 更新安装器 SHA-256 为 b44a7e837c4c80134a41c9261ac5df52a9d04bcc3d8393ffd8e9a200cbe3b248。
- 官网安装向导共 211025264 字节，SHA-256 为 dd435ba35189ed57c72faf7148b39439a25621d4033beefa4e3c5d6874cb1d73。
- npm 主包 SHA-256 为 febf7f875427c7688472221b1daeca832c37d9bb1be49b85d6f5bda2bcf202bf。

npm latest 已指向 0.1.37。公开主包与五个分片均与已校验制品逐字节一致，分片重组通过。官网[Windows 安装向导](https://download.lumyne.cn/files/Ecom-0.1.37-windows-x64.exe)已上线，两段 HTTPS 请求均返回 206，合计字节数与 SHA-256 匹配。用户从 0.1.35 通过内置更新重启后的版本与账号配置保留情况待验证。
