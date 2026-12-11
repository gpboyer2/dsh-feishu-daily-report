#!/usr/bin/env node
/**
 * 把一段已经组织好的日报文本发到飞书自定义机器人 Webhook。
 * 用法：
 *   node send.mjs --text-file /tmp/report.md
 *   cat /tmp/report.md | node send.mjs --title "今日日报"
 *
 * 幂等：同一天默认只发一次；--force 强制发；--no-mark 发送但不占用当天名额（测试用）。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const HERE = path.dirname(new URL(import.meta.url).pathname)
const CONFIG_PATH = process.env.CC_DR_CONFIG || path.resolve(HERE, '../config.json')
const STATE_DIR = process.env.CC_DR_STATE_DIR || path.join(os.homedir(), '.dsh/dsh-feishu-daily-report')
const STATE_PATH = path.join(STATE_DIR, 'state.json')

function readState() {
  try { return JSON.parse(fs.readFileSync(STATE_PATH, 'utf8')) } catch { return {} }
}

function markSent(date) {
  fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 })
  const state = { ...readState(), sentDate: date, sentAt: Date.now() }
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n', 'utf8')
}

function emit(body) {
  process.stdout.write(JSON.stringify(body, null, 2) + '\n')
}

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

async function readStdin() {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'))
const webhook = arg('webhook', config.webhook)
if (!webhook) throw new Error('缺少飞书 Webhook：请在 config.json 填写或用 --webhook 传入')

let text = ''
const textFile = arg('text-file', null)
if (textFile) {
  text = fs.readFileSync(path.resolve(textFile), 'utf8')
} else {
  text = await readStdin()
}
text = text.trim()
if (!text) throw new Error('日报内容为空，拒绝发送')

const date = arg('date', new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' }))
const title = arg('title', `📮 今日工作日报 · ${date}`)
const force = process.argv.includes('--force')
const noMark = process.argv.includes('--no-mark')

// 同一天只发一次：定时兜底与会话里用户确认可能同时到位，幂等防止发两份。
if (!force && readState().sentDate === date) {
  emit({ ok: false, reason: 'already-sent', date })
  process.exit(0)
}

// 文件锁：两个进程同一秒抢发时，只让一个真正 POST。
const lockPath = path.join(STATE_DIR, `send-${date}.lock`)
let lockFd = null
try {
  fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 })
  lockFd = fs.openSync(lockPath, 'wx')
} catch {
  // 锁已存在：等对方最多 10 秒；期间若已标记发送，就按已发处理。
  for (let i = 0; i < 20; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 500))
    if (readState().sentDate === date) {
      emit({ ok: false, reason: 'already-sent', date })
      process.exit(0)
    }
  }
  // 陈旧锁（例如上次进程崩溃）：超过 2 分钟就清掉重试一次。
  try {
    if (Date.now() - fs.statSync(lockPath).mtimeMs > 120000) {
      fs.unlinkSync(lockPath)
      lockFd = fs.openSync(lockPath, 'wx')
    }
  } catch { /* 忽略 */ }
  if (lockFd === null) {
    emit({ ok: false, reason: 'busy', date })
    process.exit(0)
  }
}

try {
  const card = {
    config: { wide_screen_mode: true },
    header: {
      title: { tag: 'plain_text', content: title },
      template: 'blue',
    },
    elements: [
      { tag: 'div', text: { tag: 'lark_md', content: text } },
      { tag: 'hr' },
      { tag: 'note', elements: [{ tag: 'plain_text', content: '由 DSH 日报插件发送' }] },
    ],
  }

  const response = await fetch(webhook, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ msg_type: 'interactive', card }),
    signal: AbortSignal.timeout(10000),
  })
  const bodyText = await response.text().catch(() => '')
  let payload = {}
  try { payload = bodyText ? JSON.parse(bodyText) : {} } catch { payload = { raw: bodyText.slice(0, 200) } }
  const code = payload.code ?? payload.StatusCode ?? payload.status ?? 0
  if (!response.ok || Number(code) !== 0) {
    throw new Error(`飞书 Webhook 返回失败：HTTP ${response.status}，code=${code}，msg=${payload.msg || payload.StatusMessage || payload.raw || ''}`)
  }
  if (!noMark) markSent(date)
  emit({ ok: true, httpStatus: response.status, code: Number(code), chars: text.length, date, marked: !noMark })
} finally {
  try { if (lockFd !== null) fs.closeSync(lockFd) } catch { /* ignore */ }
  try { fs.unlinkSync(lockPath) } catch { /* ignore */ }
}
