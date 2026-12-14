# dsh-feishu-daily-report

> 一句话：填一次飞书机器人 Webhook 和提示词，定好发送时间，到点自动发日报；草稿会提前生成，你可以先看先改。

[简体中文](README.md) · [English](README.en.md)

![DSH](https://img.shields.io/badge/DSH-DeepSeek%20Harness-1F6FEB?style=flat-square)
![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?style=flat-square&logo=node.js&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-ESM-F7DF1E?style=flat-square&logo=javascript&logoColor=black)
![Cordis](https://img.shields.io/badge/Cordis-plugin-FF6B6B?style=flat-square)
![tests](https://img.shields.io/badge/tests-150-brightgreen?style=flat-square)
![license](https://img.shields.io/badge/license-MIT-brightgreen?style=flat-square)

一个 DeepSeek Harness（DSH）插件。它把「挑几个 Git 仓库 → 收集你本人的提交 → 按提示词组织日报 → 发到飞书机器人」做成一条定时流水线。你只定发送时间；插件提前把草稿生成好给你看、允许直接改全文，到点自动发出去。

## 工作方式

- 设置页填一次 Webhook、提示词，勾选本地仓库，打开定时开关并设发送时间（24 小时制）。
- 发送前 30 分钟：开一个新会话生成草稿，用 `ask_user_question` 弹卡片问你要不要改；选「直接发送」或填入改后的内容都行。
- 草稿就绪时，设置页也显示可编辑文本框，能改完整篇再点「发送这份草稿」；点「预览提交」直接显示这份草稿，当天还没草稿才现场生成一份。
- 到截止时间仍没发：插件用草稿兜底自动发；草稿没生成就现场生成再发。
- 同一天只发一次：`sentDate` 加文件锁防止会话确认和兜底撞车时发两份。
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

安装后到「设置 → 飞书日报」填 Webhook，点「测试 Webhook」验证；打开定时开关后，默认 17:30 发送，草稿 17:00 生成。

验证：日报以 interactive 卡片出现在机器人所在的飞书会话里，回执为 `code: 0`。

## 核心功能

| 能力 | 说明 |
| --- | --- |
| 取数 | 按配置的作者名收集多个 Git 仓库当日提交，跨仓库作者名不一致也能统一匹配。 |
| 组织语言 | 模型按你的提示词写日报，脚本只负责取数和投递。 |
| 先确认再发 | 会话弹卡片问「要不要修改」，选项和自由输入都支持。 |
| 可视化编辑 | 设置页展示草稿全文，可直接改完点发送。 |
| 定时兜底 | 到截止时间自动发，没草稿就现生成；`daily` 每天重复，`once` 发完自动关。 |
| 防重复 | 同一天最多一条；测试消息不占用当天名额。 |
| 配置安全 | Webhook 只显示掩码，原文不进浏览器日志，也不进公开仓库。 |

## 配置

配置在设置页改，落盘到插件目录的 `config.json`。公开仓库只带 `config.example.json`，首次运行会自动复制一份。提示词单独放 `prompt.txt`，配置里只留指针；默认文件缺失时从 `prompt.txt.example` 补一份。

| 配置 | 默认 | 说明 |
| --- | --- | --- |
| `webhook` | 空 | 飞书自定义机器人地址，必填。 |
| `prompt` | `./prompt.txt` | 提示词正文，或指向提示词文件的路径（相对 `config.json` 所在目录）。设置页改的是文件内容。 |
| `authors` | 见示例 | 本人 Git 作者名，支持多个别名。 |
| `repositories` | 见示例 | 要统计的本地仓库绝对路径。 |
| `schedule.enabled` | `false` | 定时开关。 |
| `schedule.mode` | `daily` | `daily` 每天，`once` 兜底后自动关闭。 |
| `schedule.deadline` | `17:30` | 发送时间；草稿固定提前 30 分钟生成。 |
| `schedule.timezone` | `Asia/Shanghai` | 时间解释时区。 |

## 架构

```
index.js              Host 装配入口：技能注册、定时器生命周期、路由注册
client.js             Web 单文件构建产物：保留宿主 ModuleLoader 加载方式
utils/                按职责分组的公共工具：JSON、文件、HTTP、日期、CLI、进程、数组、DOM 等
src/config.js         配置读取、首次生成、更新与字段校验
src/state.js          Host 与发送脚本共用的状态读写、已发标记
src/status.js         所有页面接口共用的权威状态快照
src/draft.js          草稿路径、读取、写入、就绪判断
src/report.js         会话触发、草稿发送、连接测试、提交取数
src/preview.js        正文预览：独立文件、等待写稳、不覆盖草稿
src/scheduler.js      两阶段定时器：询问、兜底、重排与释放
src/routes.js         设置页 API 及统一错误边界
src/collect.js        Git 提交解析与跨仓库取数
src/feishu.js         卡片组装、Webhook 投递与回执校验
src/client/           Web 源码：装配、页面、组件、请求、hooks、模型、样式
scripts/collect.mjs   取数 CLI：参数、结果输出与本地快照
scripts/send.mjs      发送 CLI：输入、同日幂等/文件锁、调用卡片投递
src/skill.js          技能提供者：SKILL.md 随插件分发，不依赖 ~/.dsh/skills
SKILL.md              技能本体：取数 → 组织语言 → 发送的流程约定
test/                 工具、业务、客户端与 Host 回归；Webhook 用本地回环 mock
```

### 模块边界

- 通用函数放在 `utils/` 对应职责文件，直接引用具体模块，不放到一个大杂烩 `utils/index.js`。
- 日报配置、草稿、会话、投递等业务留在 `src/`；工具层不反向依赖业务层。
- 浏览器只引用不依赖 Node.js 的工具（HTTP、JSON、日期、数组、DOM）；文件、CLI、进程工具只用于 Host/脚本。
- 页面负责组合与业务动作；Field、Button、仓库、定时、草稿及预览组件通过 props 接收数据和回调，反馈与自动高度逻辑由 hooks 复用。
- 入口只装配，CLI 只处理输入输出与发送互斥；原 `index.js` 的公开导出保持兼容。

公共能力的归属：

- `utils/error.js`：异常消息与子进程诊断；是否截断、展示什么业务前缀由调用方决定。
- `utils/object.js`：自有字段白名单复制，保留空值和假值；业务字段名单留在模型/配置模块。
- `utils/time.js`：时钟解析、时区校验和时间格式化；发送默认值与两阶段策略不下沉到工具层。
- `utils/http.js`：JSON 传输、超时与取消组合、通用响应断言；各接口的字段契约和超时文案留在 API 层。
- `utils/react.js`：宿主注入 React 的动作互斥与自动高度 hooks，不打包 React；`src/client/hooks.js` 仅保留兼容转发。
- 草稿与预览共用 `ReportTextEditor` 布局，发送、重读、存草稿等动作仍由各自组件和页面决定。

构建测试会检查工具层不反向依赖业务层、浏览器不引入 Node 工具或 React 包，以及旧引用路径与公共实现完全一致。本次审查发现但暂不修改的问题记录在 [ISSUES.md](ISSUES.md)。

## 开发与测试

```sh
npm ci
npm run build
npm test
```

改 Web 页面或浏览器公共工具后，编辑 `src/client/` 或对应 `utils/`，再运行 `npm run build` 更新 `client.js`，不要直接修改构建产物。esbuild 只作为开发依赖；运行时仍使用宿主提供的 React，不引入新的运行时依赖。

150 项回归（含参数化子测试）覆盖 Host 七条路由、配置与错误边界、JSON null/非 JSON/假值请求体、完整状态回填、并发发送文件锁及定时器重排和销毁。客户端使用真实 React/ReactDOM（StrictMode）、React Testing Library、user-event 与 jsdom，覆盖互斥操作、迟到响应、卸载、未保存编辑保护及清空预览。完整业务测试贯穿「保存 → 预览 → 编辑存草稿 → 编辑发送 → 状态刷新 → 已发后测试连接」，使用实际 Host 路由、真实发送子进程和本地回环 Webhook；会话模型仅用确定性测试替身，不依赖生产 Webhook 或本机真实 `config.json`。测试同时检查 `client.js` 与模块化源码构建结果完全一致。

测试开发环境要求 Node.js 22.13+（jsdom 29 的兼容范围）；插件运行时仍支持 Node.js 22+，不增加生产依赖。

### 状态与交互约定

- `src/status.js` 提供唯一的服务端页面快照；保存、草稿变更和发送回执与 `/state` 使用相同字段。
- 通用 action hook 只负责互斥、生命周期和反馈，页面业务 hook 区分已保存状态与本地未保存编辑。动作成功先回填回执，再刷新权威状态；刷新失败明确提示不要重复提交。
- 所有共享状态动作串行执行，包括草稿重读与目录选择，锁覆盖刷新阶段；卸载后不再回填。
- 页面每 15 秒以及重新获得焦点时刷新后台状态，不覆盖未保存配置和草稿。`sentToday` 由服务端按配置时区判断，而非仅检查历史 `sentDate` 是否存在。
- 成功 HTTP 响应必须是合法 JSON 对象，并通过各接口的字段契约验证；飞书回执缺少明确成功码时，不写入已发标记。

## 安全

Webhook 是能往你群里发消息的凭据。仓库里只放 `config.example.json`（`webhook` 为空），真实 `config.json` 被 `.gitignore` 排除；浏览器只拿到掩码。不要把填好的 `config.json` 提交或贴到公开地方。

## License

MIT
