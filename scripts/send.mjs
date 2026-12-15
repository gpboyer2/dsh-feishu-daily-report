#!/usr/bin/env node
/**
 * @file 把一段已经组织好的日报文本发到飞书自定义机器人 Webhook。
 * 用法：node send.mjs --text-file <日报文件>；或 cat 日报 | node send.mjs --title "今日日报"
 * 幂等：同一天默认只发一次；--force 强制发；--no-mark 发送但不占用当天名额（测试用）。
 * 状态文件读不出来时直接失败：宁可停发，也不把「读不到已发标记」当成「今天没发过」。
 * 结果一律从 stdout 以完整 JSON 写出：不靠 process.exit 收尾，避免管道里的输出被截断。
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { arg, emit, readStdin } from '../utils/cli.js'
import { withFileLockAsync, LockBusyError } from '../utils/lock.js'
import { errorMessage } from '../utils/error.js'
import { readConfig } from '../src/config.js'
import { readState, markSent } from '../src/state.js'
import { assertDate, businessDate } from '../src/schedule.js'
import { PLUGIN_STATE_DIR as STATE_DIR } from '../src/paths.js'
import { stripLineIndent } from '../utils/string.js'
import { postReportText } from '../src/feishu.js'

async function main() {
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
  text = stripLineIndent(text)
  if (!text) throw new Error('日报内容为空，拒绝发送')

  const date = assertDate(arg('date', businessDate(config)))
  const force = process.argv.includes('--force')
  const noMark = process.argv.includes('--no-mark')
  const alreadySent = () => !force && !noMark && readState().sentDate === date

  // 只发当天的日报：传错日期会绕过同日幂等；补发历史日期要显式加 --force。
  if (!force && date !== businessDate(config)) {
    throw new Error(`只发送当天（${businessDate(config)}）的日报；补发 ${date} 请加 --force`)
  }

  if (alreadySent()) {
    emit({ ok: false, reason: 'already-sent', date })
    return
  }

  // 文件锁：两个进程同一秒抢发时只让一个真正 POST；持锁进程崩溃或租约过期会被下一个进程接管。
  const lockPath = path.join(STATE_DIR, noMark ? `test-${randomUUID()}.lock` : `send-${date}.lock`)
  let outcome
  try {
    outcome = await withFileLockAsync(lockPath, async (guard) => {
      guard()
      if (alreadySent()) return { ok: false, reason: 'already-sent', date }
      guard()
      const receipt = await postReportText(webhook, text)
      // 投递成功后无条件标记 sentDate，是否易主不影响已投递事实。
      const delivered = true
      if (noMark) return { ok: true, ...receipt, chars: text.length, date, delivered, marked: false }
      try {
        markSent(date)
        return { ok: true, ...receipt, chars: text.length, date, delivered, marked: true }
      } catch (error) {
        // 标记失败（状态文件损坏等）如实报告，但 delivered 让调用方认定已投递，绝不重投。
        return { ok: true, ...receipt, chars: text.length, date, delivered, marked: false, markError: errorMessage(error) }
      }
    })
  } catch (error) {
    if (!(error instanceof LockBusyError)) throw error
    emit({ ok: false, reason: 'busy', date })
    return
  }
  emit(outcome)
}

await main()
