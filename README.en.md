# dsh-feishu-daily-report

> One line: fill in a Feishu bot webhook and a prompt, pick a send time, and the report goes out on time; the draft is generated ahead of time so you can read and edit it first.

[简体中文](README.md) · [English](README.en.md)

![DSH](https://img.shields.io/badge/DSH-DeepSeek%20Harness-1F6FEB?style=flat-square)
![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?style=flat-square&logo=node.js&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-ESM-F7DF1E?style=flat-square&logo=javascript&logoColor=black)
![Cordis](https://img.shields.io/badge/Cordis-plugin-FF6B6B?style=flat-square)
![tests](https://img.shields.io/badge/tests-150-brightgreen?style=flat-square)
![license](https://img.shields.io/badge/license-MIT-brightgreen?style=flat-square)

A DeepSeek Harness plugin that turns selected Git repositories into a daily report sent through a Feishu custom bot. You only set the send time; the plugin collects your own commits, prepares the draft ahead of time so you can review and edit it, and sends on time.

## How it works

- Configure the webhook, prompt, repositories and send time (24-hour clock) in DSH settings.
- 30 minutes before the send time: a new session generates the draft and asks `ask_user_question` whether to edit it.
- The settings page also shows an editable textarea with the full draft; "预览提交" shows that draft directly and only generates a fresh preview when no draft exists yet.
- At the send time the saved draft is sent; if none exists, one is generated on the spot.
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

Edited from Settings → 飞书日报, persisted to `config.json` in the plugin directory. The public repo ships only `config.example.json`; the first run copies it. The prompt lives in its own `prompt.txt` and the config keeps only the pointer; a missing default file is copied from `prompt.txt.example`.

| Key | Default | Meaning |
| --- | --- | --- |
| `webhook` | empty | Feishu custom bot URL (required). |
| `prompt` | `./prompt.txt` | The prompt text, or a path to a prompt file (relative to `config.json`). The settings page edits the file content. |
| `authors` | see example | Your Git author names, multiple aliases allowed. |
| `repositories` | see example | Local repository paths to collect from. |
| `schedule.deadline` | `17:30` | Send time; the draft is always generated 30 minutes earlier. |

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

- `utils/error.js` extracts messages and subprocess diagnostics; business prefixes and truncation stay with callers.
- `utils/object.js` copies allowlisted own fields, preserving null and falsy values; field lists remain in business modules.
- `utils/time.js` parses clocks and validates timezones without owning report defaults or scheduling policy.
- `utils/http.js` owns JSON transport, combined cancellation/timeouts and response assertions; endpoint contracts remain in the client API.
- `utils/react.js` shares action and textarea hooks with injected Host React. `src/client/hooks.js` is only a compatibility re-export.
- Draft and preview components reuse `ReportTextEditor` layout while keeping their distinct actions.

Build tests guard the utility dependency direction, browser safety, compatibility exports and generated bundle consistency. Deferred findings are recorded in [ISSUES.md](ISSUES.md).

## Development and tests

```sh
npm ci
npm run build
npm test   # 150 checks including parameterized subtests
```

Edit `src/client/` or its browser-safe utilities, then rebuild `client.js`; do not hand-edit the generated bundle. All testing packages are development-only; React remains provided by the Host and there are no new production dependencies. Development tests require Node.js 22.13+ for jsdom 29; plugin runtime support stays at Node.js 22+.

The 150 checks use real React/ReactDOM with StrictMode, React Testing Library, user-event and jsdom rather than a hand-written React simulation. Coverage includes JSON null/non-JSON/falsy bodies, action mutexes, state hydration, stale responses, unmount cleanup, local edit preservation, editable empty previews, concurrent delivery, and timer disposal. An end-to-end local test uses actual Host routes, the sender subprocess and a localhost webhook, with only the model session replaced by a deterministic fixture. No private `config.json` or production webhook is required.

### State contract

`src/status.js` supplies the shared authoritative snapshot for state reads and mutation receipts. Actions are serialized through completion of their follow-up refresh; refresh failures are distinguished from mutation failures to avoid accidental resubmission. The page refreshes on focus and every 15 seconds without overwriting unsaved edits. The server calculates `sentToday` using the configured timezone. HTTP success alone is insufficient: successful responses must be valid JSON objects with endpoint-specific fields, and sending must receive an explicit success code before recording delivery.

## Security

The webhook can post to your group. Only `config.example.json` (empty webhook) is committed; `config.json` is ignored, and the browser sees only a masked value.

## License

MIT
