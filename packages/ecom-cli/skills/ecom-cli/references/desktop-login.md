# Ecom native session recovery

Use the installed CLI with an authorized account in a running Ecom instance. Pin the instance and stable container ID. Keep passwords and session secrets in Ecom.

1. For a standalone check and recovery, run `session ensure --instance INSTANCE --container ID --json`. The compatible alias is `shops open-login`. For a check without submission use `containers verify`.
2. A verified session returns `reused=true`. When recovery is needed, protocol 1 uses a dedicated task window. The browser checks the platform, form, document and prefill. A single submission is followed by verification. Use `--accept-buyer-agreement` only with explicit permission for this Taobao buyer agreement.
   For Xiaohongshu merchant accounts only, switch from SMS to account mode through the native task. Use `--accept-xhs-merchant-terms` only with explicit consent for this submission. If prompted for SMS, verification, or fresh terms, hand off.
3. For a challenge, unsupported form or unresolved status, keep the task ID, ask the user to locate the window in Agent tasks and complete the step, then verify the same container. After a handoff, check control and task state before resuming or closing the task. On `SESSION_LOGIN_IN_PROGRESS`, inspect the existing task and wait for verification. On timeout inspect the result before any further submission.
4. A verified account does not prove access to a particular service. Retry only the interrupted read once. Preserve the exact filters, dates and account. Stop on verification, rate limits, permission errors or uncertain execution.

## Qianniu recovery

The Taobao seller path requires an existing identity binding. A login click or page title alone is insufficient. Require a matching verified identity before returning to the business read. A buyer session is separate. When automatic form handling is unavailable use the dedicated handoff task. Never substitute a different account.
