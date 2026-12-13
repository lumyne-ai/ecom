# macOS Ecom Dev 卖家登录验证

2026-12-13，原生版本 `815c16a999463d62d2f5784b9caf95c083d1d337`。通过 `node ecom/build-dev.mjs` 增量编译并重启。仅验证一个已有身份绑定的淘宝卖家持久容器。

1. 本地运行 `node ecom/test-agent-login-dev.mjs`。嵌套登录表单收到一次点击，主页面同名按钮未收到点击。验证提示、目标不唯一和空表单均未提交。
2. 经授权使用 Dev 脚本的 `--seller-once` 入口。初次核验不可用，独立任务窗口实际进入千牛登录页。原生点击账号框后预填就绪，提交一次后进入商家后台，平台店铺身份与绑定一致。
3. 任务完成后自动关闭。CLI 回查任务为 completed，tabOpen 为 false，该容器无打开的标签。再次执行 containers verify 返回 ready，identityBound 和 identityConfirmed 均为 true。

登录走 Dev 原生任务通道，保留已有调试监听，未调用 CDP、desktop-agent 或页面脚本注入。两次点击前后前台应用一致。517 次指针采样中有 174 次位置变化，来源未确定，无法证明鼠标全程静止。未遇到额外验证。未覆盖其他店铺、重启后的会话、Windows 或正式版。

本轮 Dev 运行日志位于 `.brave-build/dev-restart-eFFJaW`，随运行实例保留。源码恢复副本位于 `.brave-build/seller-login.vvB4rt`，约 200 KiB，供本轮开发回溯，提交同步后可复核清理。
