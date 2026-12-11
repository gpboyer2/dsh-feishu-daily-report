# dsh-feishu-daily-report

> 一句话：填一次飞书机器人 Webhook 和提示词，到点先让你看草稿、直接改，没人回复就在截止时间前自动发日报。

[简体中文](README.md) · [English](README.en.md)

![DSH](https://img.shields.io/badge/DSH-DeepSeek%20Harness-1F6FEB?style=flat-square)
![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?style=flat-square&logo=node.js&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-ESM-F7DF1E?style=flat-square&logo=javascript&logoColor=black)
![Cordis](https://img.shields.io/badge/Cordis-plugin-FF6B6B?style=flat-square)
![tests](https://img.shields.io/badge/tests-13-brightgreen?style=flat-square)
![license](https://img.shields.io/badge/license-MIT-brightgreen?style=flat-square)

一个 DeepSeek Harness（DSH）插件。它把「挑几个 Git 仓库 → 收集你本人的提交 → 按提示词组织日报 → 发到飞书机器人」做成一条定时流水线。到点不是闷头发，而是先生成草稿给你看、允许直接改全文；你一直不理，就在截止时间前用草稿自动发。

## 工作方式

- 设置页填一次 Webhook、提示词，勾选本地仓库，设截止时间和提前询问的分钟数。
- 截止前 N 分钟：开一个新会话生成草稿，用 `ask_user_question` 弹卡片问你要不要改；选「直接发送」或填入改后的内容都行。
- 草稿就绪时，设置页也显示可编辑文本框，能改完整篇再点「发送这份草稿」。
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

安装后到「设置 → 飞书日报」填 Webhook，点「测试 Webhook」验证；打开定时开关后，默认 17:00 弹草稿、17:30 兜底发。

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

配置在设置页改，落盘到插件目录的 `config.json`。公开仓库只带 `config.example.json`，首次运行会自动复制一份。

| 配置 | 默认 | 说明 |
| --- | --- | --- |
| `webhook` | 空 | 飞书自定义机器人地址，必填。 |
| `prompt` | 见示例 | 告诉模型怎么写日报。 |
| `authors` | 见示例 | 本人 Git 作者名，支持多个别名。 |
| `repositories` | 见示例 | 要统计的本地仓库绝对路径。 |
| `schedule.enabled` | `false` | 定时开关。 |
| `schedule.mode` | `daily` | `daily` 每天，`once` 兜底后自动关闭。 |
| `schedule.deadline` | `17:30` | 最晚发送时间。 |
| `schedule.askAheadMinutes` | `30` | 提前多少分钟弹草稿。 |
| `schedule.timezone` | `Asia/Shanghai` | 时间解释时区。 |

## 架构

```
index.js              Host：配置、路由、两阶段定时器、会话触发、兜底发送
client.js             Web：设置页的紧凑配置卡片与草稿编辑框
scripts/collect.mjs   取数：各仓库本人当日提交，输出 JSON
scripts/send.mjs      投递：interactive 卡片 + 同日幂等/文件锁
src/skill.js          技能提供者：SKILL.md 随插件分发，不依赖 ~/.dsh/skills
SKILL.md              技能本体：取数 → 组织语言 → 发送的流程约定
test/                 13 条测试，Webhook 用本地回环 mock，不出网
```

## 测试

```sh
npm test
```

13/13 通过：Host 七条路由、配置持久化、取数不误发、Webhook 卡片格式、客户端注册、插件自带技能提供者、截止时间顺延、同日幂等与文件锁、草稿编辑与发送、两阶段提示词、兜底发送。

## 安全

Webhook 是能往你群里发消息的凭据。仓库里只放 `config.example.json`（`webhook` 为空），真实 `config.json` 被 `.gitignore` 排除；浏览器只拿到掩码。不要把填好的 `config.json` 提交或贴到公开地方。

## License

MIT
