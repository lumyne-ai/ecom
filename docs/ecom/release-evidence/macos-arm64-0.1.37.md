# Ecom 0.1.37 macOS arm64 应用内更新

构建提交 45d6d75c33717b8a6c639086fdcd4fbe4d63f51e。Developer ID 签名、Apple 公证、附票、Gatekeeper 和 npm 解包检查通过。公证编号为 e4ad067d-0928-4173-abf8-ae8e425ddcaf。

使用 0.1.28、0.1.36 的真实应用副本在隔离目录验证更新替换、回滚、失败恢复和测试数据保留。未操作用户日常安装。

npm 包 SHA-256 为 d7be9d9c9b0c52490659c688ef3a5ea66a8dd5a91442c33c52410df55d19ff8f。

官网 DMG 复用 npm 载荷内的已附票应用。Apple 公证编号为 43c73703-9ae5-4b31-9eef-17901c659c9a，签名、附票和挂载复制后的应用验收通过。DMG 共 202013128 字节，SHA-256 为 49ca6c14f16a53c555b909c7d43cceab765a98260ffca33097571582e1e63c99。

npm latest 已指向 0.1.37，公开下载与固定制品逐字节相同，解包后的应用通过签名、附票及 Gatekeeper 校验。官网两段 HTTPS 请求返回 206，合计字节与 SHA-256 一致，下载页已切换至 0.1.37。
