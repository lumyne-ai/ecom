# Ecom 0.1.38 Windows x64

构建提交 b65e0587df3e94374070f50a8ab62486400cab92。SignTool 校验通过，发布者为 Suzhou Guance Consulting Co., Ltd.，Certum SHA-256 签名附带 RFC 3161 时间戳。更新器自测、npm 五个分片重组、损坏分片拒绝及官网向导内嵌安装器验证通过。

- 更新安装器 SHA-256 为 ac79014d1c8fc2108a4491494a069adb0d0a89dd305f859dc16f19fa7d374f71。
- 官网安装向导共 211021680 字节，SHA-256 为 620a51a40291c81070c366d40f81f3c975016cd655a03e41ab31647c424d526b。
- npm 主包 SHA-256 为 d9230052aade8fa6c84bbbf7fabcd4b10db9a0fb6a662ef5197aa6e80f43e194。

公共 npm latest 已指向 0.1.38。主包与五个分片均已完整下载，SHA-512 与发布清单一致。用相同散列的本地分片重组后，安装器 SHA-256 与签名原件一致。官网 Windows 安装向导分两段回读，均返回 HTTP 206，合并后的长度和 SHA-256 与签名原件一致。

Windows 应用内更新及原账号保留待用户验收。
