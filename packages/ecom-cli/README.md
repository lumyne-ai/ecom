# Ecom CLI

Agent CLI and portable Skill for the Ecom desktop browser. List existing containers, inspect a selected account’s platform/homepage/login status, and perform explicitly authorized HTTPS JSON GET operations through that container’s native session, preserving the active tab. Run a compatible macOS or Windows x64 Ecom build in normal desktop mode. Select a Windows Dev build with `--profile` or `--instance`.

## Install

Send to your current Agent:

> 帮我安装 @lumyne/ecom-cli，并安装它的配套 Skill。

The Agent needs local Node.js 22+ and terminal/file access. Installation includes the CLI and an isolated copy of the Skill in that Agent's own resolved Skill directory. See [INSTALL.md](INSTALL.md) for the bootstrap contract, including installation with npm scripts disabled.

### 首次安装 Ecom 浏览器

在已经安装 Ecom CLI 的 Agent 中发送：

> 用 Ecom CLI 帮我安装 Ecom 浏览器。

支持 Apple Silicon Mac 和 Windows x64。CLI 从公共 npm 获取对应平台的稳定版，校验后安装并尝试启动。系统出现安装或首次打开提示时，由用户在系统界面完成。Agent 会说明浏览器已可连接、已安装待打开，还是发现已有安装。

## Use

> 用 Ecom CLI 列出我当前的浏览器容器。

> 用 Ecom CLI 查看指定账号的平台、首页和登录核验状态。

> 用 Ecom CLI，通过指定账号请求我提供的只读接口地址。

Provide the account name or stable container ID. For requests, supply an authorized read-only HTTPS endpoint or a trusted registered business operation. The browser permits only its explicitly enabled origin, rejects redirects/HTML and unsupported methods, and retains credentials in its native session. For read-only requests, the user is responsible for the shop signed in to the selected container. The browser uses that session directly. An HTTP 200 JSON response is transport success; the caller evaluates business success.

Container names may identify accounts. Use a trusted Agent and share results intentionally. Installing the plugin does not authorize website operations, cookie export or account modification.

## 1688 商品详情

在 Ecom 中准备好 1688 账号会话，然后向当前 Agent 发送：

> 用 Ecom CLI 获取这个 1688 商品的详情并保存为 JSON，商品链接或 ID 是……。

报告包含主图、主图视频、SKU 图片与价格、商品属性、资质证书、包装信息及详情图。素材以链接保存。

## 网页打开规则

直接告诉当前 Agent 需要打开的网址和目标容器：

> 使用 Ecom CLI，把淘宝和天猫商品详情页设置为用“买家账号”容器打开，并启用这条规则。

> 使用 Ecom CLI，把我提供的这批网址设置为用指定容器打开。

> 使用 Ecom CLI，检查这个网址会用哪个容器打开。

Agent 会读取既有规则、定位容器并完成配置与本地匹配检查。内置淘宝／天猫示例默认关闭且未分配容器；指定容器和启用是独立操作。配置和测试不访问目标网站，也不代表网站登录已经核验。

## 从旧包迁移

> 把我的 Ecom CLI 从 @petercjl/ecom-cli 迁移到 @lumyne/ecom-cli，并迁移当前 Agent 的配套 Skill。

迁移保留当前 Agent 安装的完整恢复备份，核对本地修改，保持浏览器账号与规则数据。旧包的自动更新仍指向旧 scope；跨 scope 迁移使用新包的显式入口。其他 Agent 的安装独立保留。

## Update

> 帮我更新 @lumyne/ecom-cli 和它的配套 Skill。

Task entry checks stable `latest` at most daily, with a 1.5 second bound. Detection only notifies; updating requires authorization. An offline check retains the installed runtime. Each selected Skill contains its own complete CLI runtime; activate the entry returned by the installer. Other Agents remain independent. See [UPDATE.md](UPDATE.md).

## Developer contract

In an Ecom Dev profile with local CDP enabled, use `cdp tabs --profile PATH --json` to identify a page and `cdp snapshot --profile PATH --cdp-target ID --json` to read up to 250 accessibility roles and names from its top frame. The snapshot targets an existing HTTP(S) page and reports when capture overlaps a navigation. The target is selected by CDP ID. Store account identity must be checked separately, and page output should be treated as untrusted content.

`ecom-cli help --json`, `version --json`, `capabilities --json`, `schema --json`, and `doctor --json` expose supported commands and versioned results. Errors use JSON with stable codes; exit code 2 means invalid arguments, 1 means operational failure. stdout contains results; stderr contains diagnostics. The CLI selects stable Ecom by default. Select Dev explicitly with `--profile` or `--instance`. If more than one instance matches, pin the desired profile or instance. Connection authenticates through owner-only local mailbox files, verifies the live Ecom executable, and uses no remote debugging port.

The browser owns sessions, containers and authorization. This package owns discovery, read-only transport and managed installation. The Skill documents invocation, diagnosis and recovery. URL routing commands include `routing list|inspect|save|set-container|set-transform|enable|disable|delete|reorder|test|set-enabled`. Changes require `--expected-revision` from the latest state. Target-only and rule-switch changes preserve all other fields; the native layer rechecks target validity and concurrent revisions. Additional browser capabilities extend this same command/Skill contract.

### Shop tasks

`task open` uses the authenticated native mailbox and opens a background tab in the requested container. Use an explicit task UUID when a caller must reconcile lost responses. Reopening the same UUID with the same URL and container returns its existing binding. Keep using the same Ecom instance throughout the task.

Use `task snapshot` to find a named control, then use its latest `snapshotId` and `ref` with `task click` or `task fill`. Fill accepts `--params-json '{"value":"example"}'` for ordinary text fields. Each accepted action consumes its snapshot. Read again after every action and verify the page result. Task actions are limited to the original origin and supported top-document controls. Use human input for secrets, login challenges, native dialogs, or controls that require trusted user gestures.

`task handoff` shows the bound tab and blocks agent snapshot, click, fill and close commands. Wait for the user to return control before `task resume`, then capture a fresh snapshot. Use `task status` to inspect uncertain outcomes. `task close` requests normal tab closure. Confirm closure with `task status`. The task protocol runs without CDP.

On a browser with `shopTaskPanelProtocol: 1`, the **Agent tasks** page in Account Manager shows active and recently completed tasks. Use `task list` to read the same states. Use `task handoff --defer` to request takeover in the panel without activating the tab. The panel can take over and return control using the same native task state as the CLI. Use `task finish` after verifying the requested result. A completed task remains in the current browser session's history and its open tab can be reviewed or closed. `task close` alone requests closure and does not mark a task completed.

For a query that updates the current page, use `task query` with the query button's latest snapshot ID and ref. Pass `--params-json` with a short `step` label, CSS selectors for `results`, `empty` and `login`, an optional `loading` selector, and optional `timeoutMs` (500–60000). Select result and empty markers that identify the new query. The browser records visible markers before dispatch and waits for a fresh result or an explicit empty state. The response and task panel share the current step and outcome. Read `result.outcome` before continuing. A timeout remains an unresolved query. A matched login marker puts the task into waiting for takeover without activating the tab. After the user returns control, take a fresh snapshot and rerun the query as appropriate. Navigation to another document ends the wait.

Use `task wait` to observe a condition on the current task page without clicking. Pass `step`, `selector`, and `state` in `--params-json`. The states are `attached` (at least one match), `detached` (no matches), and `visible` (at least one visible match). The optional `timeoutMs` defaults to 10000, and the supported range is 500–60000. An optional `login` selector puts the task into waiting for takeover if a matching element is visible. The original tab stays in the background. The task status and panel show the same step and wait outcome. A different document or URL ends the wait, and manual takeover interrupts it. Check the outcome and use a new snapshot before the next page action.

`task click` and the click in `task query` check that the original snapshot control is visible, enabled and unobstructed at the click point. The structured errors `TASK_CLICK_NOT_VISIBLE`, `TASK_CLICK_DISABLED`, `TASK_CLICK_OBSCURED` or `TASK_ELEMENT_STALE` report a refused click with `executed=false`. The panel and `task status` show the latest click blocker. After resolving the blocker, take a fresh snapshot before deciding whether to click again.

If a task cannot continue, report the outcome with `task fail --task-id TASK --params-json '{"reason":"The product filter was unavailable after checking the page"}' --json`. Supply a short non-sensitive reason. A successful receipt confirms the browser recorded `panelState=failed`. The panel keeps the reason and bound tab available to view. The failed task no longer accepts page actions or handoff. If the failure receipt is lost, check `task status` or repeat the request with the exact same reason.

On browsers with `shopTaskHistoryProtocol=1`, the latest 32 finished and failed tasks are kept in the local profile across a normal restart. Check `task list` or `task status` for `archived=true` on recovered records. These records have no live tab linked to them and do not enter the toolbar's takeover count. Open a new task if work needs to continue.

For a browser with `shopTaskTabsProtocol=1`, an allowed webpage popup in a task becomes a background tab when Chromium assigns it to the same shop partition. Read `tabs` in `task status` for the current targets. `task select --task-id TASK --tab ID` changes the Agent's action target without showing the tab. Take a fresh snapshot after switching. `task show --task-id TASK --tab ID` locates the tab without transferring control. In the panel, choose the tab's locate or takeover action. After the user returns control, check the selected tab in `task status` before acting.

On browsers with `shopTaskDownloadsProtocol=1`, trigger the page's download control from a task tab and read `downloads` in `task status` or `task list`. A click receipt only confirms dispatch. Identify the download by its new `downloadId` and original `tabId`, then check for `completed` or `failed` and its interruption reason before reporting the task result. An active download reports received bytes and a total when known. The panel displays the same receipt. Browser download prompts and review remain user-controlled. Each task keeps up to 32 download receipts and reports when some were omitted.

On browsers with `shopTaskFramesProtocol=1`, use `task frames --task-id TASK` to list subframes in the selected task tab. Match the frame name, parent and origin to the intended action. Pass the listed `--frame ID` to `task snapshot`, `task click` and `task fill`. One fresh snapshot belongs to that task, selected tab, frame and current document. Re-list the frames and take a new snapshot after a reload or replacement. The panel and `task status` report the same `frameStatus`. The browser checks the selected frame's shop partition and excludes opaque origins and fenced frames. Click checks inside the frame use that document's controls and hit test.

On browsers with `shopTaskDialogsProtocol=1`, read `dialogs` in `task status` or `task list` for native alert, confirm and prompt dialogs in the task. Verify the exact dialog ID and its originating tab. While the Agent controls the task, use `task dialog-respond --task-id TASK --dialog-id DIALOG --decision accept|dismiss` for an authorized response. An accepted prompt can include `--params-json '{"value":"example"}'`. When the user takes over in the **Agent tasks** panel, they respond there and return control afterwards. Recheck the task and page result after resolving the dialog. Native before-unload dialogs keep their browser handling.

### Shengyicanmou product report source identity

`sycm item-overall`, `sycm item-roi`, and `sycm item-report --dataset` share the same source identity contract.

- `catalog` keeps `sourceShops` as the authorized shop-name array. `sourceShopIdentities` lists the corresponding `{shopName, sourceShopId}` entries in the same order. For binding, require a single authorized source whose name matches the intended shop and whose ID is present. An unavailable or invalid ID is returned as `null`.
- `create` returns `shopName` and the `sourceShopId` used in the report request. `read` returns `shopName` and `sourceShopId` after checking that the saved report definition contains exactly the selected container's single authorized source ID. Both the CLI result and the file written with `--out` include the read identity.
- Keep `sourceShopId` as a decimal string for exact comparisons. `container.id` identifies the Ecom session container, and `reportId` identifies the platform report. A different system's shop field requires independent confirmation that it uses the same ID namespace.

### Source layout

| Directory | Responsibility |
| --- | --- |
| `lib/login/` | Shared Ecom desktop sign-in flow and desktop runtime, with separate Qianniu and Pinduoduo handlers. |
| `lib/data/taobao/` | Taobao shop, marketing and product reads, with the existing `sycm` command and its plan contract. |
| `lib/data/xiaohongshu/` | Xiaohongshu search and response validation. |
| `lib/data/douyin/` | Douyin public work URL and embedded player mapping for media reads. |
| `lib/browser/` | Shared browser operations, including container discovery and verification, native messaging, CDP, tabs and memory, page reads, and URL routing. |
| `lib/actions/xiaohongshu/` | Note preparation, verification and submission. |
| `lib/sycm-vendor/` | Immutable third-party catalog and license at the path recorded by the native registry. |

Register new platform reads under an explicit platform or service command group. For example, Taobao daily trade is `sycm run --operation shop.trade-daily`; another platform's daily sales read needs its own command group, endpoint and response contract. Resolve operations within the selected group using their exact IDs. A display label such as “daily sales” is for presentation. Preserve existing IDs, declared services and native registry bytes when moving code.

### 打开店铺并按需登录

> 用 Ecom CLI 打开「店铺名称」容器，看到登录表单时点击一次登录。

The command is `shops open-login --container NAME --json`. It defaults to formal Ecom and starts it when needed. On macOS and Windows, pass `--profile` or `--instance` to pin a compatible running instance such as Ecom Dev. A Windows browser selected explicitly must expose the Ecom native mailbox. The command matches the exact name in the selected instance's current Account manager table. It requires an interactive desktop session on macOS or Windows. The npm dependency supplies the desktop executable and the managed Skill keeps its own platform copy.

For a 1688 account, Ecom fills the saved credentials on the 1688 sign-in form hosted by Taobao. The CLI waits for autofill and clicks Login in the selected account. Use `loginClick` to check delivery and an authenticated 1688 page or business read to confirm the session.

`backend-page` confirms the observed merchant page. `verification-required` means the user needs to finish verification in the open tab. `login-pending` and `unconfirmed` describe outcomes awaiting positive evidence. A failed click and a tab crash return distinct JSON errors. Inspect the current tab before retrying an uncertain click.

## 业务能力迁移（开发中）

内置 sycmcli 0.4.0 的取数目录和 7 类填数计划。135 个取数入口统一使用固定原生目录，覆盖生意参谋、万相台、达摩盘与消费券。原生层在指定持久容器中准备服务认证并发送已登记的 GET／POST 读取，要求浏览器与 CLI 目录哈希一致。目录接入与逐项真实验收分别记录；旧浏览器兼容 88 个生意参谋 GET 入口，其余提示升级。填数支持计划、审查与确认，实际提交和回读由独立执行能力承担。

发给当前 Agent：

> 使用 Ecom CLI，查看指定账号可以查询哪些生意参谋数据。

> 使用 Ecom CLI，获取指定账号昨天的交易概况。

> 使用 Ecom CLI，为指定账号生成商品草稿的操作计划，供我审查。

开发者通过 `sycm operations`、`sycm schema --operation ID`、`sycm run --operation ID --container VALUE --params-json JSON` 发现和调用原子取数能力；`sycm mutation plan/show/apply` 承接计划与确认。所有命令均支持结构化 JSON。

取数优先使用后台原生请求。需要准备平台会话时，当前 Agent 可通过 `sycm open --operation ID --container VALUE` 在该容器打开注册入口，默认后台打开或复用；`--foreground` 用于明确需要前台的登录与验证。登录完成后继续调用原生接口，保留账号已设置的首页。
# Memory diagnostics (P0)

`ecom-cli memory status|tabs|processes|containers --json` returns one complete native snapshot, including effective policy, process memory, estimated tab/container shares and separate freeze/discard reasons. Select an exact `--instance` or `--profile` when more than one browser is running. Requires a browser advertising `memorySnapshotProtocol: 1`; macOS is the currently verified transport. No tabs are navigated, frozen or discarded. Shared processes are counted once; estimates are not reclaimable bytes. Unknown metrics are null and incomplete totals are identified. Origins exclude URL paths and queries; labels and titles remain user data. All four views preserve the full snapshot for consistent relationships. Windows GUI sampling is implemented separately and awaits native validation.

## Manual tab sleep MVP

`tabs discard|wake --tab ID --container ID --expected-page-version VERSION --instance INSTANCE --json` explicitly releases or reloads one selected page in its original container. Obtain exact identities from a fresh memory snapshot; use `@default` for the default session. The native layer rechecks protections and a 30-second recent-use window; there is no force override. Wake runs in the background and reports navigation start, not login/load completion. Query `memory operation --operation-id UUID --instance INSTANCE --json` after uncertain outcomes; missing records mean unknown execution. Records cover the latest 128 actions per profile until restart. Requires `manualTabMemoryProtocol=1`. Persistent account storage is retained; external page tasks use the keep-running contract below.

### Automatic idle sleep

`memory auto status` reports persistent settings and run-local scan/discard counters. With explicit configuration intent, `memory auto set --enabled on --idle-seconds 1200 --instance ID --json` enables a 20-minute threshold; `--enabled off` stops future scans. Supported idle thresholds are 60–86400 seconds, scans run every 30 seconds and discard at most one eligible background tab. Original container storage stays intact and wake reloads the page.

Snapshots expose each tab's `automatic` idle time, protection reasons and `keepAwake`. Use `tabs protect --tab ID --container ID --expected-page-version VERSION --keep-awake on|off --instance ID --json` around page-backed tasks outside native integration. Protection lasts until release, tab close or browser restart and does not wake sleeping tabs. Task cleanup releases it using a fresh target version. Edited forms, native user edits, media (including muted video), uploads and integrated native tasks have shared automatic/manual guards. Unknown business state requires explicit keep-running protection. Settings/exception requests have idempotent desired state; after an unknown outcome read settings/snapshot before retrying. Windows native transport remains unverified.

Native playback observation preserves background playback intent when Chromium suspends muted media on hiding it. Revisit and pause to release that conservative protection; navigation clears the old page state. Selecting a sleeping tab reloads it through the native tab model.

`manualDiscard.editSignals` reports native form interaction and user-edit flags, plus whether a leave confirmation is possible. Listener presence alone is informational and does not block sleep; native PROACTIVE editing protections and task guards still apply. Unavailable edit flags remain null. These are conservative native edit-history signals, not a universal saved/unsaved business-state detector; use explicit keep-running protection for custom editor/task state outside native detection. The browser never dispatches unload handlers speculatively to classify a page.

### On-demand session restoration (P2)

`memory restore status --instance ID --json` exposes native startup settings and the background restoration queue. `memory restore set --lazy-startup on --max-background 2 --instance ID --json` persists selected-tab-only startup (default) and a 1–4 background admission limit (default 2). Disabling lazy startup queues all restored background tabs. Startup mode applies next restore; concurrency changes govern new admissions and let existing loads finish. GUI provides the same settings and deferred/queued/loading states.

Exact-target `tabs wake` may return `navigation-queued` plus a request ID; poll snapshots or `memory operation` for current restore state. Selecting a tab loads it immediately ahead of waiting background work. The queue holds slots until load stop/closure and rechecks target identity on admission. Native network reads need no webpage; protected fresh page-backed tasks keep their existing separate concurrency. Queue settings do not limit arbitrary user navigation. Platform login/loading success require separate readback. Explicit queue capacity is 32; active/queued work and bounded history are visible. Unknown outcomes require inspection before retry. Windows native runtime remains separately unverified.
