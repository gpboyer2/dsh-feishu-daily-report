#!/usr/bin/env node
/**
 * @file 把一段已经组织好的日报文本发到飞书自定义机器人 Webhook。
 * 用法：node send.mjs --text-file <日报文件>；或 cat 日报 | node send.mjs --title "今日日报"
 * 幂等：同一天默认只发一次；--force 强制发；--no-mark 发送但不占用当天名额（测试用）。
 * 状态文件读不出来时直接失败：宁可停发，也不把「读不到已发标记」当成「今天没发过」。
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { arg, emit, readStdin } from '../utils/cli.js'
import { withFileLockAsync } from '../utils/file.js'
import { errorMessage } from '../utils/error.js'
import { readConfig } from '../src/config.js'
import { readState, markSent } from '../src/state.js'
import { assertDate, businessDate } from '../src/schedule.js'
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

const date = assertDate(arg('date', businessDate(config)))
const title = arg('title', `📮 今日工作日报 · ${date}`)
const force = process.argv.includes('--force')
const noMark = process.argv.includes('--no-mark')
const alreadySent = () => !force && !noMark && readState().sentDate === date

// 只发当天的日报：传错日期会绕过同日幂等；补发历史日期要显式加 --force。
if (!force && date !== businessDate(config)) {
  throw new Error(`只发送当天（${businessDate(config)}）的日报；补发 ${date} 请加 --force`)
}

if (alreadySent()) {
  emit({ ok: false, reason: 'already-sent', date })
  process.exit(0)
}

// 文件锁：两个进程同一秒抢发时只让一个真正 POST；持锁进程崩溃会被下一个进程接管。
const lockPath = path.join(STATE_DIR, noMark ? `test-${randomUUID()}.lock` : `send-${date}.lock`)
let outcome
try {
  outcome = await withFileLockAsync(lockPath, async () => {
    if (alreadySent()) return { ok: false, reason: 'already-sent', date }
    const receipt = await postReportCard(webhook, title, text)
    if (noMark) return { ok: true, ...receipt, chars: text.length, date, marked: false }
    try {
      markSent(date)
      return { ok: true, ...receipt, chars: text.length, date, marked: true }
    } catch (error) {
      // 卡片已经发出：如实报告「已投递但没标记」，调用方不要再重发。
      return { ok: true, ...receipt, chars: text.length, date, marked: false, markError: errorMessage(error) }
    }
  })
} catch (error) {
  if (!String(error?.message).includes('文件锁被占用')) throw error
  emit({ ok: false, reason: 'busy', date })
  process.exit(0)
}
emit(outcome)
