---
name: cc-feishu-daily-report
description: '按用户配置的 Webhook 和提示词，把指定 Git 仓库的当日工作组织成日报并发送到飞书机器人。触发：飞书日报、发日报到飞书、日报机器人、定时日报。'
allowed-tools: Bash(*), Read, Write
---

# 飞书日报机器人

把一个 Webhook + 一段提示词 + 若干本地 Git 仓库，变成一份发到飞书的日报。**发送前必须由你（模型）组织语言**，脚本只负责取数和投递。

## 配置

配置文件：`~/Desktop/Project/dsh-feishu-daily-report/config.json`

```json
{
  "webhook": "https://open.feishu.cn/open-apis/bot/v2/hook/...",
  "prompt": "用户期待的日报提示词",
  "authors": ["qingguipeng", "卿贵鹏"],
  "repositories": ["仓库绝对路径", "..."],
  "schedule": { "enabled": false, "mode": "daily", "time": "17:00", "deadline": "17:30", "askAheadMinutes": 30, "timezone": "Asia/Shanghai" }
}
```

本技能由 DSH 插件 `dsh-feishu-daily-report` 随包提供，不依赖 `~/.dsh/skills` 下的独立副本。
用户改 Webhook、提示词、仓库、时间，走插件设置页（设置 → 飞书日报）；页面写的就是这个文件。

## 执行流程（必须按顺序）

### 1. 取数

```bash
node ~/Desktop/Project/dsh-feishu-daily-report/scripts/collect.mjs
```

输出 JSON：`date` / `since` / `repositories[].{name, author, branch, commits[{hash,time,subject}], error}`。
同时落盘 `/tmp/cc-feishu-daily-report-<日期>.json`。

- 只取每个仓库 `git config user.name` 对应的提交；若配置里有 `authors`，则以 `authors` 为准（跨仓库作者名不一致时用它统一匹配），严禁混入他人提交。
- 若用户指定了日期或时间范围，加 `--since="YYYY-MM-DD 00:00:00"` / `--until=...`。
- 若某个仓库 `error` 非空，在日报里如实说明「该仓库未取到提交」，不要编造。
- 若所有仓库都没有提交，**不要发送空日报**，直接告诉用户今天没有提交。

### 2. 组织语言（你的活）

读配置里的 `prompt`，把第 1 步的提交按它写成日报。默认要求：

- 中文，按项目分组，4 条以内，每条 1 句（最多 2 句）；
- 每条只回答两件事：**改了什么**、**现在什么能用 / 什么毛病好了**；
- 开头直接写模块名或功能名，不写「完成了…工作」「配置了…流程」这类笼统动作；
- 体现主力开发对进度的推进，不堆砌术语、不罗列 commit hash。

#### 写给谁看

看日报的是上级领导，他只想在 10 秒内知道三件事：今天推进了哪块、现在到了什么状态、有没有卡住。他不关心技术栈、架构分层、组件怎么拆。判断标准很简单：**这条能不能让领导说出「哦，那现在这个东西能用了 / 这个问题没了」**。说不出来，这条就是废话。

#### 硬性禁止（AI 味的来源）

1. **不解释技术栈**。不要出现「这是一个集成了 Electron、SQLite、REST API 的桌面应用脚手架」「采用前后端分离架构」这类定义句——领导不需要知道它是什么，只需要知道它能干什么。
2. **不编数字**。没有依据的「节省 80% 时间」「提升 3 倍效率」一律不写；有真实进度就写进度，没有就不写。
3. **不写三段式**。「做了 A，解决了 B，带来了 C」是最典型的 AI 腔，C 往往是硬拔的价值。一件事一句话说完就停。
4. **不重复同一件事**。发布模板、配好构建、写文档如果是同一件事的三个面，合成一条；分开写会让领导以为你干了三件事。
5. **不把过程当结果**。「熟悉了代码」「梳理了流程」「配置了环境」都不是产出，除非能说清现在因此能做什么。
6. **信息不足就少写**。commit 只写了「fix」就如实写短，宁可一条，不要靠形容词凑长度。

#### 对照示例

反例（AI 味重，领导看完不知道能干什么）：

> 完成 Electron SQLite REST Boilerplate 桌面应用模板的发布工作，将项目代码推送到远程仓库。这是一个集成了 Electron、SQLite、REST API 的桌面应用脚手架，为后续开发提供了完整的项目结构和基础功能。

正例（同一件事，领导能立刻判断状态）：

> 桌面应用模板已发布并推到远程仓库，克隆下来装好依赖就能跑；模板里带好 SQLite 数据模型和 REST 接口示例，新项目直接在上面改，不用从零搭。

反例（空泛，无法验证）：

> 解决vpn软件不能连接问题。

正例（有原因、有结果）：

> 修好了 VPN 客户端连不上的问题（证书过期），现在能正常连接，已让同事复测通过。

拿不到原因或结果时，至少写清「哪台机器、什么现象、现在是否恢复」，不要只写「解决」。

把成稿写到 `/tmp/cc-feishu-daily-report-<日期>.md`，**文件里只放日报正文**，不要标题、不要解释、不要清单符号（段落之间空行）。

### 3. 发送

```bash
node ~/Desktop/Project/dsh-feishu-daily-report/scripts/send.mjs --text-file /tmp/cc-feishu-daily-report-<日期>.md
```

成功回执：`{"ok":true,"httpStatus":200,"code":0,"chars":N}`。`code` 非 0 就是失败，把飞书返回的错误原文告诉用户。

可以显式指定 Webhook：`--webhook "https://open.feishu.cn/open-apis/bot/v2/hook/..."`。

## 定时：先给用户看草稿，没人回复就兜底发

`schedule.enabled=true` 时，插件在 `deadline` 前 `askAheadMinutes` 分钟（默认 30 分钟）开会话调用本技能：

1. 只做上面第 1、2 步，生成日报草稿写入 `~/.dsh/dsh-feishu-daily-report/draft-<日期>.md`，**先不要发送**。
2. 用 `ask_user_question` 弹卡片问用户：「今日日报已就绪，要修改后再发吗？」选项「直接发送」「我要修改」，并允许用户输入自己的答案（可以直接贴改写后的日报）。
3. 用户选「直接发送」就用草稿；选「我要修改」或输入了内容，就按用户内容覆盖草稿，再执行第 3 步发送。
4. 同一天已经发过时（`send.mjs` 返回 `already-sent`）不要重发。

到 `deadline` 若仍未发出，插件用草稿兜底自动发送；草稿不存在就开会话现生成并发送。
`mode=daily` 每天重复，`mode=once` 兜底后自动关闭开关。

## 边界

- Webhook 是自定义机器人地址，机器人配在哪里就发到哪里，没有「群」的概念，不要问用户发到哪个群。
- 不要在日志、日报或回复里回显完整 Webhook。
- 用户没给提示词时用配置里的默认值；用户临时给了提示词，以临时的为准。
