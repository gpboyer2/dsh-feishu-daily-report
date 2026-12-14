# dsh-feishu-daily-report

> One line: fill in a Feishu bot webhook and a prompt; before the deadline the plugin shows you a draft you can edit, and if you never answer it sends the draft automatically.

[简体中文](README.md) · [English](README.en.md)

![DSH](https://img.shields.io/badge/DSH-DeepSeek%20Harness-1F6FEB?style=flat-square)
![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?style=flat-square&logo=node.js&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-ESM-F7DF1E?style=flat-square&logo=javascript&logoColor=black)
![Cordis](https://img.shields.io/badge/Cordis-plugin-FF6B6B?style=flat-square)
![tests](https://img.shields.io/badge/tests-42-brightgreen?style=flat-square)
![license](https://img.shields.io/badge/license-MIT-brightgreen?style=flat-square)

A DeepSeek Harness plugin that turns selected Git repositories into a daily report sent through a Feishu custom bot. It collects only your own commits, asks you to review the draft, and falls back to an automatic send at the deadline.

## How it works

- Configure the webhook, prompt, repositories, deadline and lead time in DSH settings.
- N minutes before the deadline: a new session generates the draft and asks `ask_user_question` whether to edit it.
- The settings page also shows an editable textarea with the full draft.
- At the deadline the saved draft is sent; if none exists, one is generated on the spot.
- One send per day: `sentDate` plus a file lock prevent duplicate delivery.

## Quick start

```sh
dsh plugin --profile <profile> add github:gpboyer2/dsh-feishu-daily-report
# or, for local development:
git clone https://github.com/gpboyer2/dsh-feishu-daily-report.git
dsh plugin --profile <profile> add link:$PWD/dsh-feishu-daily-report
# restart DSH
```

Desktop profiles are owned by DeepSeek Harness.app; install from the in-app plugin page or add the link manually.

The bundled `cordis.patch.yml` inserts the plugin into the tree; no manual patch is needed.

## Configuration

Edited from Settings → 飞书日报, persisted to `config.json` in the plugin directory. The public repo ships only `config.example.json`; the first run copies it.

| Key | Default | Meaning |
| --- | --- | --- |
| `webhook` | empty | Feishu custom bot URL (required). |
| `prompt` | see example | How the model should write the report. |
| `authors` | see example | Your Git author names, multiple aliases allowed. |
| `repositories` | see example | Local repository paths to collect from. |
| `schedule.deadline` | `17:30` | Latest send time. |
| `schedule.askAheadMinutes` | `30` | How early to show the draft. |

## Layout

```
index.js              host composition and plugin lifecycle
client.js             generated single-file browser bundle for ModuleLoader
utils/                focused JSON, file, HTTP, time, CLI, process, list and DOM helpers
src/config.js         configuration persistence and editable-field validation
src/state.js          shared Host/sender state and sent-date marking
src/draft.js          draft storage and readiness
src/report.js         sessions, draft delivery, connection tests and collection
src/preview.js        isolated report preview and stable-file waiting
src/scheduler.js      two-stage scheduling, rescheduling and disposal
src/routes.js         settings API and error boundary
src/collect.js        Git log parsing and multi-repository collection
src/feishu.js         report cards, webhook delivery and receipt validation
src/client/           entry, page, components, API, hooks, model and styles
scripts/collect.mjs   collection CLI input/output and local snapshot
scripts/send.mjs      delivery CLI input, same-day idempotency and file lock
src/skill.js          bundled skill provider for SKILL.md
SKILL.md              skill body shipped inside the plugin
test/                 utilities, modules, client and Host; localhost webhook mocks
```

### Module boundaries

Generic helpers live in focused `utils/` modules and never depend on report business modules. Browser code imports only browser-safe utilities; Node file/CLI/process helpers stay in the Host and scripts. Stateless UI components receive data and callbacks through props, while hooks share feedback and textarea sizing. The Host entry keeps its existing public exports.

## Development and tests

```sh
npm ci
npm run build
npm test   # 42 tests
```

Edit `src/client/` or its browser-safe utilities, then rebuild `client.js`; do not hand-edit the generated bundle. esbuild is a development-only dependency and React remains provided by the Host. Tests verify that the checked-in bundle matches the sources, cover concurrent delivery and timer disposal, and do not require a private local `config.json`.

## Security

The webhook can post to your group. Only `config.example.json` (empty webhook) is committed; `config.json` is ignored, and the browser sees only a masked value.

## License

MIT
