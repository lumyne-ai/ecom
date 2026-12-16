# 千牛容器打开时自动登录

2026-12-16，macOS arm64 Ecom Dev，原生提交 `564da48b9`，未发布。

账号管理的「打开」和 ecom-cli 的 `shops open --service home` 通过同一原生入口打开已配置的千牛首页。淘宝商家账号可在添加或编辑时关闭「打开时自动登录」。默认开启，要求首页为 https://myseller.taobao.com/ 且已绑定店铺身份或配置过千牛登录站点凭据。淘宝买家、其他首页、普通手动导航和后台业务请求保持原有流程。

仅在新开的选中标签中等待登录表单，最长 20 秒。登录页和唯一的直接子框架必须分别属于千牛登录站点和淘宝 Havana 登录站点。原生无障碍树检查与 Agent 登录任务共用，必要时先聚焦账号框，预填完成后最多提交一次。手动操作、切走标签、验证提示、页面身份变化会停止本次操作。关闭开关保留密码管理器和 Agent 独立登录入口。

原生信箱 shops.login-status 的 lastHomeLogin 仅记录当前进程中此容器最近一次前台登录尝试的阶段。公开 CLI 继续返回页面状态，登录成功通过 containers verify 的认证及身份字段核验。账号开关通过管理页设置，CLI 尚未开放设置写入。

## 验收

- 一个已绑定卖家容器由 signed-out 到 account-clicked、dispatched、backend-page。原生核验返回 authenticated、identityBound 和 identityConfirmed 均为 true、ready。保留 Dev 调试监听，开发观察用于检查页面状态，登录、点击及身份核验走原生入口。
- 本机运行 `ecom/test-seller-home-dev.mjs`，全新隔离测试配置和本地 HTTPS 模拟站点，开启、需要聚焦、关闭、验证提示、切换标签五项通过。只在登录子框架接收预期点击。单次测试证书仅用于隔离进程。
- 账号管理、素材网站表单和 CLI 登录相关 23 项测试通过。未覆盖 Windows、正式版或其他真实店铺。
