# dsh-feishu-daily-report

> 一句话：填一次飞书机器人 Webhook 和提示词，定好发送时间，到点自动发日报；草稿会提前生成，你可以先看先改。

[简体中文](README.md) · [English](README.en.md)

![DSH](https://img.shields.io/badge/DSH-DeepSeek%20Harness-1F6FEB?style=flat-square)
![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?style=flat-square&logo=node.js&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-ESM-F7DF1E?style=flat-square&logo=javascript&logoColor=black)
![Cordis](https://img.shields.io/badge/Cordis-plugin-FF6B6B?style=flat-square)
![tests](https://img.shields.io/badge/tests-automated-brightgreen?style=flat-square)
![license](https://img.shields.io/badge/license-MITNC--1.0-red?style=flat-square)

一个 DeepSeek Harness（DSH）插件。它把「挑几个 Git 仓库 → 收集你本人的提交 → 按提示词组织日报 → 发到飞书机器人」做成一条定时流水线。你只定发送时间；插件提前把草稿生成好给你看、允许直接改全文，到点自动发出去。

## 工作方式

- 设置页填一次 Webhook、提示词，勾选本地仓库，打开定时开关并设发送时间（24 小时制）。
- 发送前按配置的提前量：开一个新会话生成草稿，用 `ask_user_question` 弹卡片问你要不要改；选「直接发送」或填入改后的内容都行。提前量以调度器 `src/scheduler.js` 的 `DRAFT_LEAD_MINUTES` 为准，不在文档里写死。
- 草稿就绪时，点「预览发送内容」：当天已有草稿或预览就直接显示这一块「预览草稿」，没有才现场生成；设置页始终只有这一块可编辑文本框，能改完整篇再点「发送这份日报」，不想发就点「弃用这份草稿」。发出去的就是这块里的正文，以纯文本形式投递、逐行顶格。
- 到截止时间仍没发：插件用草稿兜底自动发；草稿没生成就现场生成再发。
- 同一天只发一次：投递前先用独立凭证串行化投递权，成功后立即定案「已发」，再尽力写状态标记；标记失败不影响已投递事实，页面与后续投递都以凭证为准，绝不重发；当天已发就把定时排到下一个业务日。
- 一次性定时只有确认当天真的投递成功才关闭；只触发了生成会话或发送失败都保持启用。
- Webhook 是自定义机器人地址，机器人配在哪就发到哪，没有「群」的概念。

## 与「到点直接发」的区别

| 项 | 直接发 | 本插件 |
|---|---|---|
| 到点动作 | 立刻 POST Webhook | 先生成草稿、弹窗问你要不要改 |
| 修改日报 | 做不到 | 会话里回答，或设置页直接编辑全文 |
| 没人回复 | 已发出 | 截止时间前用草稿自动发，不会漏 |
| 重复发送 | 可能撞车发两份 | 同日幂等 + 文件锁，只发一条 |
| 维护方式 | 改代码 | 设置页可视化改配置，源码随插件分发 |

## 快速开始

```sh
# 直接从 GitHub 安装（命令行管理的 profile）
dsh plugin --profile <你的profile> add github:gpboyer2/dsh-feishu-daily-report

# 本地开发：克隆后改用本地软链
git clone https://github.com/gpboyer2/dsh-feishu-daily-report.git
dsh plugin --profile <你的profile> add link:$PWD/dsh-feishu-daily-report

# 重启 DSH
```

`desktop` profile 由 DeepSeek Harness.app 独占，命令行会被拒。桌面版在应用内「插件」页安装，或手动改 profile 的 `dependencies` 加软链后重启。

包内的 `cordis.patch.yml` 会把本插件插入插件树，不用手改 profile 配置。

安装后到「设置 → 飞书日报」填 Webhook，点「测试 Webhook」验证；打开定时开关后，默认 17:30 发送，草稿按配置的提前量生成（提前量以 `src/scheduler.js` 的 `DRAFT_LEAD_MINUTES` 为准）。

验证：日报以纯文本消息出现在机器人所在的飞书会话里，正文逐行左对齐，回执为 `code: 0`。

## 核心功能

| 能力 | 说明 |
| --- | --- |
| 取数 | 每次按各仓库当前的 Git 身份（`user.name` / `user.email`）收集当日提交，跨仓库身份不同也能自动匹配。 |
| 组织语言 | 模型按你的提示词写日报，脚本只负责取数和投递。 |
| 先确认再发 | 会话弹卡片问「要不要修改」，选项和自由输入都支持。 |
| 可视化编辑 | 设置页只展示一块「预览草稿」，可直接改完点「发送这份日报」，或点「弃用这份草稿」放弃。 |
| 定时兜底 | 到截止时间自动发，没草稿就现生成；`daily` 每天重复，`once` 只在当天有效：确认投递后关闭，到点未发就等当天，跨业务日仍未发也关闭。 |
| 防重复 | 同一天最多一条；测试消息不占用当天名额。 |
| 配置安全 | 设置页的 Webhook 输入框回显已保存的原文（只在本机设置页可见），掩码只用于占位，原文不进公开仓库。 |

## 配置

配置在设置页改，落盘到插件目录的 `config.json`。公开仓库只带 `config.example.json`，首次运行会自动复制一份。提示词单独放 `prompt.txt`，配置里只留指针；默认文件缺失时从 `prompt.txt.example` 补一份。设置页「日报来源」里没勾选的候选也来自 `config.example.json`，不在页面里另写一份。

会话提示词已自包含「取数 → 写草稿 → 发送」的完整流程，不再依赖技能。`~/.dsh/skills` 里若还留着旧的 `cc-feishu-daily-report` 技能，可以删掉。

| 配置 | 默认 | 说明 |
| --- | --- | --- |
| `webhook` | 空 | 飞书自定义机器人地址，必填。 |
| `prompt` | `./prompt.txt` | 提示词正文，或指向提示词文件的路径（相对 `config.json` 所在目录）。设置页改的是文件内容。 |
| `repositories` | 空 | 要统计的本地仓库绝对路径；示例不带任何仓库路径，装上后自己加。本人身份每次取数时自动从各仓库的 Git 配置读取，不需要另配作者名。 |
| `schedule.enabled` | `false` | 定时开关。 |
| `schedule.mode` | `daily` | `daily` 每天，`once` 确认投递成功后自动关闭。 |
| `schedule.deadline` | `17:30` | 发送时间；草稿提前量以调度器 `src/scheduler.js` 的 `DRAFT_LEAD_MINUTES` 为准，不在文档里写死。旧配置里的 `time` 读时自动当成 `deadline`，保存后统一写回 `deadline`。 |
| `schedule.timezone` | `Asia/Shanghai` | 业务时区：日报归属哪一天、几点到点、取数区间都按它算，与本机时区无关。 |

## 架构

```
index.js              Host 装配入口：按需技能注册、定时器生命周期、路由注册
client.js             Web 单文件构建产物：保留宿主 ModuleLoader 加载方式
utils/                按职责分组的公共工具：JSON、文件、文件锁、HTTP、日期、CLI、进程、数组、DOM 等
src/schedule.js       调度配置的唯一口径：默认值、time→deadline 迁移、业务日期与时区
src/config.js         配置读取、首次生成、更新与字段校验
src/state.js          Host 与发送脚本共用的状态读写、跨进程锁、已发标记与已投递口径
src/delivery.js       投递凭证：投递权串行闸门与已投递事实的独立持久化
src/status.js         所有页面接口共用的权威状态快照
src/draft.js          草稿路径、读取、写入、就绪判断
src/report.js         会话触发、草稿发送、连接测试、提交取数
src/preview.js        正文预览：独立文件、等待写稳、不覆盖草稿
src/prompt.js         日报提示词公共段：取数说明、预览/草稿共用上下文与发送命令
src/scheduler.js      两阶段定时器：询问、兜底、重排与释放
src/routes.js         设置页 API 及统一错误边界
src/collect.js        Git 提交解析与跨仓库取数
src/identity.js       从各仓库 Git 配置自动读取本人身份与日报署名
src/feishu.js         纯文本正文归一化、Webhook 投递与回执校验
src/client/           Web 源码：装配、页面、组件、请求、模型、样式
scripts/collect.mjs   取数 CLI：参数、结果输出与私有目录快照
scripts/send.mjs      发送 CLI：输入、同日幂等、投递凭证串行化、调用纯文本投递
src/skill.js          可选技能提供者：仓库里没有 SKILL.md 时不注册
test/                 工具、业务、客户端与 Host 回归；Webhook 用本地回环 mock
```

### 模块边界

- 通用函数放在 `utils/` 对应职责文件，直接引用具体模块，不放到一个大杂烩 `utils/index.js`。
- 日报配置、草稿、会话、投递等业务留在 `src/`；工具层不反向依赖业务层。
- 浏览器只引用不依赖 Node.js 的工具（HTTP、JSON、日期、数组、DOM）；文件、CLI、进程工具只用于 Host/脚本。
- 页面负责组合与业务动作；Field、Button、仓库、定时及预览草稿组件通过 props 接收数据和回调，发送与测试的业务阻断原因由页面算好传入，按钮统一区分原生禁用与可点击的 `aria-disabled` 提示；反馈、自动高度、按业务日期作废的本地值与回到页面/定时刷新逻辑由 hooks 复用。
- 入口只装配，CLI 只处理输入输出与发送互斥；原 `index.js` 的公开导出保持兼容。

公共能力的归属：

- `utils/error.js`：异常消息与子进程诊断；是否截断、展示什么业务前缀由调用方决定。
- `utils/object.js`：自有字段白名单复制，保留空值和假值；业务字段名单留在模型/配置模块。
- `utils/action.js`：动作可用性与按钮交互属性，按顺序取首个阻断原因，区分系统忙碌的原生禁用与业务阻断的提示点击；业务条件与文案留在调用方。
- `utils/time.js`：时钟解析、时区校验、业务日期校验、按指定时区换算绝对时刻；发送时刻的默认值与草稿提前量属于业务，留在 `src/schedule.js` 与调度器里。
- `utils/array.js`：列表切换与去重、从多个候选里取首个通过校验的值；业务字段名单与业务默认值留在调用方。
- `utils/string.js`：文本字面量转义、逐行顶格、非空判定、路径短名、按长度截断与两位补零；不绑定业务字段。
- `utils/number.js`：有限数字与可空有限数字判定，跨端校验共用一套口径。
- `utils/file.js`：文件与 JSON 原子写、私有权限与过期临时文件清理。
- `utils/http.js`：JSON 传输、超时与取消组合、通用响应断言；各接口的字段契约和超时文案留在 API 层。
- `utils/react.js`：宿主注入 React 的动作互斥、自动高度、对话框开关、按业务日期作废的本地值与回到页面/定时轮询刷新 hooks，不打包 React；页面直接引用它，不再保留转发层。
- `utils/lock.js`：跨进程互斥的全部协议（带内容抢锁、租约、接管、令牌核对、提交前守卫），文件读写只管落盘。
- 预览草稿只有一个可编辑文本框：已有内容直接显示，发送或弃用都由页面决定，动作由 hooks 串行执行。

构建测试会检查工具层不反向依赖业务层、浏览器不引入 Node 工具或 React 包，以及入库 `client.js` 与模块化源码、`package.json` 版本号完全一致。

## 开发与测试

```sh
npm ci
npm run build
npm test
```

改 Web 页面或浏览器公共工具后，编辑 `src/client/` 或对应 `utils/`，再运行 `npm run build` 更新 `client.js`，不要直接修改构建产物；构建号只在 `package.json` 维护，打包脚本负责注入。esbuild 只作为开发依赖；运行时仍使用宿主提供的 React，不引入新的运行时依赖。

自动化回归（含参数化子测试）覆盖 Host 全部路由、配置与错误边界、JSON null/非 JSON/假值请求体、完整状态回填、并发发送文件锁及定时器重排和销毁。客户端使用真实 React/ReactDOM（StrictMode）、React Testing Library、user-event 与 jsdom，覆盖互斥操作、迟到响应、卸载、未保存编辑保护及清空预览。完整业务测试贯穿「保存 → 预览 → 编辑存草稿 → 编辑发送 → 状态刷新 → 已发后测试连接」，使用实际 Host 路由、真实发送子进程和本地回环 Webhook；会话模型仅用确定性测试替身，不依赖生产 Webhook 或本机真实 `config.json`。测试同时检查 `client.js` 与模块化源码构建结果完全一致。

测试开发环境要求 Node.js 22.13+（jsdom 29 的兼容范围）；插件运行时仍支持 Node.js 22+，不增加生产依赖。

### 状态与交互约定

- `src/status.js` 提供唯一的服务端页面快照；保存、草稿变更和发送回执与 `/state` 使用相同字段。
- 业务日期只有一个口径：配置时区决定日报归属哪天、几点到点、取数区间到哪。草稿与预览的写入必须带业务日期，跨日的内容发不出去；日期未知时页面照常可用，只禁用草稿与预览的写入动作。
- 调度配置只有一个口径：`src/schedule.js` 负责默认值与 `time`→`deadline` 迁移，读路径遇坏字段回退、写路径遇坏字段拒绝落盘。
- 配置先校验后落盘：任何字段不合法时，`config.json` 与提示词文件都保持原样。
- 状态与配置都是原子写（临时文件 + 刷盘 + 改名），状态读—合并—写在跨进程锁内完成；锁文件带持有者令牌、持锁者按时续租，进程崩溃或租约过期才被接管，接管用原地覆盖（锁路径不消失），被接管的旧持有者提交前会被守卫拦下；状态文件损坏或字段类型不对时读取直接失败，不会退回默认值把已发标记抹掉。
- 发送脚本只发当天的日报；补发历史日期要显式加 `--force`。消息投递前先以独立的投递凭证串行化投递权，投递成功后立即用凭证定案「已发」，再尽力写状态标记；标记失败不影响已投递事实，页面与后续投递都以凭证为准，绝不重发。
- 通用 action hook 只负责互斥、生命周期和反馈，页面业务 hook 区分已保存状态与本地未保存编辑。动作成功先回填回执，再刷新权威状态；刷新失败明确提示不要重复提交。
- 所有共享状态动作串行执行，包括草稿重读与目录选择，锁覆盖刷新阶段；卸载后不再回填。
- 页面定期以及重新获得焦点时刷新后台状态（刷新间隔以客户端刷新 hook `useAutoRefresh` 为准，见 `src/client/state.js`），不覆盖未保存配置和草稿。`sentToday` 由服务端按配置时区判断，而非仅检查历史 `sentDate` 是否存在。
- 成功 HTTP 响应必须是合法 JSON 对象，并通过各接口的字段契约验证；飞书回执缺少明确成功码时，不写入已发标记。

## 安全

Webhook 是能往你群里发消息的凭据。仓库里只放 `config.example.json`（`webhook` 为空），真实 `config.json` 被 `.gitignore` 排除；设置页通过本机接口回显已保存的 Webhook 原文，掩码只用来做占位提示。配置、状态、草稿、预览与取数快照都落在私有目录，文件权限 0600、目录 0700，不会落到世界可读的 `/tmp`。不要把填好的 `config.json` 提交或贴到公开地方。

## License

MITNC-1.0（MIT + NO CLAUDE）—— 见 [LICENSE](LICENSE)。
