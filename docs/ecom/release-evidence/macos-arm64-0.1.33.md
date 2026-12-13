# Ecom macOS arm64 0.1.33

正式构建与 [Dev 验收](dev-0.1.33.md) 使用同一提交 `a8b4e11a0010828e1c9f484541a7954e540b1cd0`。

- Developer ID 签名与 Hardened Runtime 已验证。Apple 已接受公证 `4fa58e2b-1d71-4e24-b78c-d2850a8dfdb0`，送审 ZIP SHA-256 为 `6ad817688ae3b42ae07192321de945a8f375a210f926f151e488584b933173a8`。
- 实际更新载荷解包后通过附票、严格签名和 Gatekeeper 检查。隔离 Profile 启动稳定版，主进程无调试参数和 TCP 监听，CLI 核验原生会话与容器枚举成功。
- 使用已发布的 0.1.29 与 0.1.31 应用副本验证生产更新事务，覆盖签名迁移、激活、回滚、失败保留和隔离用户数据保护。该测试为本地事务验证。

公共 npm 已核对 `@lumyne/ecom-macos-arm64@0.1.33` 和 `latest`。下载制品的 SHA-256 为 `810b721878c20e79e437fe8730f7c339a37d1c103d0815e1a5cc94b13bda303c`，SHA-512 与发布回执一致。公共包实际解包后通过签名、附票、Gatekeeper、隔离启动和 CLI 读取验证。
