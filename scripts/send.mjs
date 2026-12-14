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
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { arg, emit, readStdin } from '../utils/cli.js'
import { dateInTimezone } from '../utils/time.js'
import { sleep } from '../utils/async.js'
import { readConfig } from '../src/config.js'
import { readState, markSent } from '../src/state.js'
import { PLUGIN_STATE_DIR as STATE_DIR } from '../src/paths.js'
import { postReportCard } from '../src/feishu.js'

const config = readConfig()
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

const date = arg('date', dateInTimezone(config.schedule?.timezone))
const title = arg('title', `📮 今日工作日报 · ${date}`)
const force = process.argv.includes('--force')
const noMark = process.argv.includes('--no-mark')

// 同一天只发一次：定时兜底与会话里用户确认可能同时到位，幂等防止发两份。
if (!force && !noMark && readState().sentDate === date) {
  emit({ ok: false, reason: 'already-sent', date })
  process.exit(0)
}

// 文件锁：两个进程同一秒抢发时，只让一个真正 POST。
const lockPath = path.join(STATE_DIR, noMark ? `test-${randomUUID()}.lock` : `send-${date}.lock`)
let lockFd = null
try {
  fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 })
  lockFd = fs.openSync(lockPath, 'wx')
} catch {
  // 锁已存在：等对方最多 10 秒；期间若已标记发送，就按已发处理。
  for (let i = 0; i < 20; i += 1) {
    await sleep(500)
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
  if (!force && !noMark && readState().sentDate === date) {
    emit({ ok: false, reason: 'already-sent', date })
  } else {
    const receipt = await postReportCard(webhook, title, text)
    if (!noMark) markSent(date)
    emit({ ok: true, ...receipt, chars: text.length, date, marked: !noMark })
  }
} finally {
  try { if (lockFd !== null) fs.closeSync(lockFd) } catch { /* ignore */ }
  try { fs.unlinkSync(lockPath) } catch { /* ignore */ }
}
