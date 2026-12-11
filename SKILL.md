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

- 中文，按项目分组，4 段以内，每段 1-3 句；
- 写清做了什么、解决了什么问题、带来什么价值；
- 体现主力开发对进度的推进，不堆砌术语、不罗列 commit hash。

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
