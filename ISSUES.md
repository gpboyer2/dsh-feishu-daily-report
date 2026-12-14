# 暂缓处理的问题

按组件化、模块化思路整理公共函数时看到的问题。这里只登记，不在本轮改动。

| 位置 | 现象 | 暂缓原因 |
| --- | --- | --- |
| `scripts/check-config-plumbing.mjs:21`、`utils/file.js:16` | 两个 `readJson`：检查器那份文件不存在返回 `null`、解析失败带文件名报错；工具那份缺文件时按 fallback 处理。 | 语义不同，统一会改变提交门禁判定，需要单独对比门禁输出。 |
| `scripts/check-utils/common.mjs:33`、`.github/guard/guard.mjs:6`、`utils/process.js:14` | 三处 git 包装：cwd、`core.quotePath`、`maxBuffer`、超时与 trim 口径互不相同。 | CI 守卫依赖现有行为，合并后要在 PR 环境实测，本轮不动。 |
| `src/config.js:123` | 提示词先写文件、配置写失败回滚时，原文件不存在会被写成空文件，而不是恢复成「不存在」。 | 需要「删掉回滚」语义，涉及文件工具接口与用例，单独处理。 |
| `scripts/send.mjs:63` | 卡片已投递但写已发标记失败时返回 `marked: false`；用户再点一次发送仍会再投一条。 | 先定业务口径：补标记还是禁止重发。本轮只如实回报，不改幂等规则。 |
| `src/report.js:36` | 会话失败日志用 `appendFileSync` 追加，并发写可能交错。 | 只影响排查可读性，不影响发送，优先级低。 |
| `scripts/check-utils/common.mjs:48`、`utils/file.js:74` | `readIfExists` 与 `readTextIfExists` 是同一行实现，分属检查器工具树与运行时工具树。 | 先决定是否允许检查器依赖运行时 `utils/`，再谈合并；两套依赖边界目前刻意分开。 |
| `config.json:17-18` | 本机真实配置里 `time` 与 `deadline` 并存，`config.example.json` 已只留 `deadline`；门禁放行 legacy 键，读路径自动迁移。 | 清理未完成但不影响运行；改真实配置属于用户环境，本轮不动。 |
| `src/client/hooks.js:2` | 仅重导出 `utils/react.js`，生产代码已直连工具，唯一引用是 `test/client.test.mjs:6` 的同一性断言。 | 删除会破测试入口，先记录死引用，待测试策略一并调整。 |
| `src/client/index.js:6`、`package.json:3` | 构建号 `BUILD` 与包版本两处维护，当前一致但升级易漏。 | 需要定版本来源与打包注入方式，本轮不动。 |
| `src/feishu.js:16` 与 `utils/http.js:4` | 卡片投递自带 fetch/超时/错误解析，与 `fetchJson` 传输层重叠。 | 飞书回执的 `code`/`StatusCode` 契约特殊，属有意分离，不机械合并。 |
| `scripts/check-test-count.mjs:35`、`scripts/check-utils/common.mjs:14`、`scripts/check-file-length.mjs:25` | 三份近似的 `SKIP_DIRS` 清单，各自多几个专项目录。 | 有口径漂移风险，但改动会牵动多个门禁，单独处理。 |
| `utils/time.js:56` `zonedTimestamp` | 夏令时判据只核对时分、不核对年月日；整日被跳过的时区里，不存在的日期会静默落到相邻一天。实测 `zonedTimestamp('2011-12-30','17:30','Pacific/Apia')` 返回 2011-12-31 17:30 而不报错。 | 当前业务时区无此情形，但要支持任意时区需补日期核对；牵涉工具语义与回归，单独处理。 |
| `src/collect.js:43` | 注释称「rebase 或 amend 过的旧提交不会混进当天日报」，但 `--since` 与 `%cd` 都按提交时间，rebase/amend 会把提交时间改成当天，旧工作反而会进入当天日报；注释与行为口径不符。 | 先确认产品口径：按提交时间还是作者时间归属日报，再决定改注释还是改取数。 |
| 推送流程 | 三批提交直接推到 main 时，远端提示 `Bypassed rule violations`：PR 要求与 `PR Guard / pr-guard` 状态检查被绕过，CI 守卫没跑。 | 属流程隐患，需确认是否要求走 PR；本轮只记录。 |
| `utils/file.js:130-139` `shouldTakeOver` | rename 把锁移到 trash 的瞬间 lockPath 不存在，等锁进程可用 `wx` 抢建新锁进入临界区，而原持锁者仍在 action 内；旧锁随后 linkSync 撞 EEXIST 作废。 | 互斥保证被打破，并发 `patchState` 读—合并—写会互相覆盖字段，send 锁场景可同日重复投递；需重设计接管协议，单独处理。 |
| `utils/file.js:83-103` `isAbandoned` | 只凭锁文件里的 pid 判活（`process.kill(pid,0)`），不看 mtime/staleMs；token 未用于身份核对。pid 被复用或持锁者卡死时 `staleMs` 永不生效。 | 所有写操作每次等到 timeout 抛「文件锁被占用」，只能人工删锁；需补 token 核对与超时兜底，单独处理。 |
| `scripts/send.mjs` 末尾 catch | `String(error?.message).includes('文件锁被占用')` 用字符串匹配当 busy 并 `exit(0)`。 | 任何含该字样的异常都会被吞成 busy，掩盖真实失败；内层 markSent 已自吞标记失败，外层仍脆弱，单独处理。 |
| `src/routes.js:76-81` send 路由 | 仅当 body 带 text 时才 `assertCurrentDate`；旧客户端不带 text/draftDate 可直接发送。 | 发的仍是服务端当天草稿，风险低；为兼容性暂留，单独确认是否收紧。 |
