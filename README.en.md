# dsh-feishu-daily-report

> One line: fill in a Feishu bot webhook and a prompt, pick a send time, and the report goes out on time; the draft is generated ahead of time so you can read and edit it first.

[简体中文](README.md) · [English](README.en.md)

![DSH](https://img.shields.io/badge/DSH-DeepSeek%20Harness-1F6FEB?style=flat-square)
![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?style=flat-square&logo=node.js&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-ESM-F7DF1E?style=flat-square&logo=javascript&logoColor=black)
![Cordis](https://img.shields.io/badge/Cordis-plugin-FF6B6B?style=flat-square)
![tests](https://img.shields.io/badge/tests-automated-brightgreen?style=flat-square)
![license](https://img.shields.io/badge/license-MITNC--1.0-red?style=flat-square)

A DeepSeek Harness plugin that turns selected Git repositories into a daily report sent through a Feishu custom bot. You only set the send time; the plugin collects your own commits, prepares the draft ahead of time so you can review and edit it, and sends on time.

## How it works

- Configure the webhook, prompt, repositories and send time (24-hour clock) in DSH settings.
- Ahead of the send time: a new session generates the draft and asks `ask_user_question` whether to edit it. The exact lead time is defined by `DRAFT_LEAD_MINUTES` in `src/scheduler.js`, not fixed in the docs.
- The settings page shows a single editable “预览草稿” area. Clicking “预览发送内容” displays today's draft or preview directly when one exists, and generates a fresh one only when none exists. Send the exact text with “发送这份日报”, or drop it with “弃用这份草稿”. Delivery is plain text with every line left-aligned.
- At the send time the saved draft is sent; if none exists, one is generated on the spot.
- One send per day: a delivery receipt serializes delivery and records the sent fact independently of the state marker; once the day is sent, scheduling moves to the next business day.
- A one-off schedule is switched off only after a confirmed delivery; merely triggering a generation session or a failed send keeps it enabled.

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

Edited from Settings → 飞书日报, persisted to `config.json` in the plugin directory. The public repo ships only `config.example.json`; the first run copies it. The prompt lives in its own `prompt.txt` and the config keeps only the pointer; a missing default file is copied from `prompt.txt.example`. Unchecked repository candidates on the settings page also come from `config.example.json` instead of a second hard-coded list.

Session prompts now carry the full collect → draft → send flow and no longer depend on a skill. A leftover `cc-feishu-daily-report` skill under `~/.dsh/skills` can be deleted.

| Key | Default | Meaning |
| --- | --- | --- |
| `webhook` | empty | Feishu custom bot URL (required). |
| `prompt` | `./prompt.txt` | The prompt text, or a path to a prompt file (relative to `config.json`). The settings page edits the file content. |
| `repositories` | empty | Local repository paths to collect from; the example ships none, add your own. Your identity is read automatically from each repository's Git config on every collection; no author list is needed. |
| `schedule.deadline` | `17:30` | Send time; the draft lead time is defined by `DRAFT_LEAD_MINUTES` in `src/scheduler.js`, not fixed in the docs. A legacy `time` is read as `deadline` and saved back as `deadline`. |
| `schedule.timezone` | `Asia/Shanghai` | Business timezone: the report date, the trigger instant and the collection range all follow it, independent of the machine timezone. |

## Layout

```
index.js              host composition and plugin lifecycle
client.js             generated single-file browser bundle for ModuleLoader
utils/                focused JSON, file, HTTP, time, CLI, process, list and DOM helpers
src/schedule.js       single source for schedule defaults, time→deadline migration and business date
src/config.js         configuration persistence and editable-field validation
src/state.js          shared Host/sender state and sent-date marking (mutex lives in utils/lock.js)
src/draft.js          draft storage and readiness
src/report.js         sessions, draft delivery, connection tests and collection
src/preview.js        isolated report preview and stable-file waiting
src/prompt.js         shared report prompt sections: collection guide, context and send command
src/scheduler.js      two-stage scheduling, rescheduling and disposal
src/routes.js         settings API and error boundary
src/collect.js        Git log parsing and multi-repository collection
src/identity.js       Auto-reads the user's Git identity from each repository and picks the signature
src/feishu.js         plain-text body normalization, webhook delivery and receipt validation
src/client/           entry, page, components, API, model and styles
scripts/collect.mjs   collection CLI input/output and private-directory snapshot
scripts/send.mjs      delivery CLI input, same-day idempotency, delivery-receipt serialization
src/skill.js          optional skill provider; not registered when SKILL.md is absent
test/                 utilities, modules, client and Host; localhost webhook mocks
```

### Module boundaries

Generic helpers live in focused `utils/` modules and never depend on report business modules. Browser code imports only browser-safe utilities; Node file/CLI/process helpers stay in the Host and scripts. Stateless UI components receive data and callbacks through props; the page computes blocked reasons for sending and testing, and the shared button distinguishes native disabling from a clickable `aria-disabled` explanation. Hooks share feedback, textarea sizing, dialog visibility, business-date invalidation and focus/interval refresh. The Host entry keeps its existing public exports.

- `utils/error.js` extracts messages and subprocess diagnostics; business prefixes and truncation stay with callers.
- `utils/object.js` copies allowlisted own fields, preserving null and falsy values; field lists remain in business modules.
- `utils/action.js` derives action availability and button interaction props: it returns the first blocked reason and separates native busy disabling from a clickable business-block explanation; conditions and wording stay with callers.
- `utils/time.js` parses clocks, validates timezones and business dates, and converts instants in a given zone; the send-time default and the draft lead stay in `src/schedule.js` and the scheduler.
- `utils/array.js` toggles and deduplicates lists and picks the first candidate passing a check; business defaults stay with callers.
- `utils/string.js` escapes regex literals, strips line indent, tests for text, takes path short names, truncates text and pads two-digit numbers; no business fields.
- `utils/number.js` decides finite numbers and nullable finite numbers for shared cross-end validation.
- `utils/file.js` owns atomic file and JSON writes, private permissions and stale temp-file sweeps.
- `utils/http.js` owns JSON transport, combined cancellation/timeouts and response assertions; endpoint contracts remain in the client API.
- `utils/react.js` shares action, textarea, dialog visibility, business-date invalidation and focus/interval refresh hooks with injected Host React; pages import it directly, with no re-export layer.
- The page has one editable preview-draft area: existing content is shown directly, and sending or discarding is decided by the page and serialized through hooks.

Build tests guard the utility dependency direction, browser safety, generated bundle consistency and the single version source in `package.json`.

## Development and tests

```sh
npm ci
npm run build
npm test   # automated regression suite, including parameterized subtests
```

Edit `src/client/` or its browser-safe utilities, then rebuild `client.js`; do not hand-edit the generated bundle. All testing packages are development-only; React remains provided by the Host and there are no new production dependencies. Development tests require Node.js 22.13+ for jsdom 29; plugin runtime support stays at Node.js 22+.

The automated regression suite uses real React/ReactDOM with StrictMode, React Testing Library, user-event and jsdom rather than a hand-written React simulation. Coverage includes JSON null/non-JSON/falsy bodies, action mutexes, state hydration, stale responses, unmount cleanup, local edit preservation, editable empty previews, concurrent delivery, and timer disposal. An end-to-end local test uses actual Host routes, the sender subprocess and a localhost webhook, with only the model session replaced by a deterministic fixture. No private `config.json` or production webhook is required.

### State contract

`src/status.js` supplies the shared authoritative snapshot for state reads and mutation receipts. Actions are serialized through completion of their follow-up refresh; refresh failures are distinguished from mutation failures to avoid accidental resubmission. The page refreshes on focus and periodically (interval configured by the client refresh hook `useAutoRefresh` in `src/client/state.js`) without overwriting unsaved edits. The server calculates `sentToday` using the configured timezone. HTTP success alone is insufficient: successful responses must be valid JSON objects with endpoint-specific fields, and sending must receive an explicit success code before recording delivery.

The business date has a single source: the configured timezone decides which day a report belongs to, when it fires and which commit range is collected. Drafts and previews carry that date, so content from a previous day is never sent as today's. Schedule defaults and the `time`→`deadline` migration live in `src/schedule.js`; reads fall back on bad fields, writes reject them. Configuration is validated before anything is written, so a rejected save leaves `config.json` and the prompt file untouched. State and configuration are written atomically and state merges run inside a cross-process lock whose file carries an owner token, is renewed as a lease, is taken over in place only when the holder is gone or its lease expired, and fences the previous holder out before it commits; a corrupted state file or a mistyped field fails the read instead of silently resetting the sent marker. The sender only delivers the current business day; backfilling an older date requires `--force`. A delivery is serialized by a receipt that records the sent fact independently of the state marker: the receipt is finalized immediately after a successful POST, and a later state-marking failure cannot erase it. The page and all later sends rely on that receipt, so an already-delivered report is never sent twice.

## Security

The webhook can post to your group. Only `config.example.json` (empty webhook) is committed; `config.json` is ignored. The settings page echoes the saved webhook back into its input through the local settings API, with the masked form kept only as a placeholder. Configuration, state, drafts, previews and collection snapshots live in a private directory with 0600 files and 0700 directories, never in world-readable `/tmp`.

## License

MITNC-1.0 (MIT + NO CLAUDE) — see [LICENSE](LICENSE).
