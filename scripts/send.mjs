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
import { arg, emit, readStdin } from '../utils/cli.js'
import { errorMessage } from '../utils/error.js'
import { readConfig } from '../src/config.js'
import { readState, markSent, sentOn } from '../src/state.js'
import { acquireDelivery, finalizeDelivery, abortDelivery } from '../src/delivery.js'
import { assertDate, businessDate } from '../src/schedule.js'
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
  // 测试消息不占当天名额：既不看已投递事实，也不碰投递凭证。
  const alreadySent = () => !force && !noMark && sentOn(date)

  // 只发当天的日报：传错日期会绕过同日幂等；补发历史日期要显式加 --force。
  if (!force && date !== businessDate(config)) {
    throw new Error(`只发送当天（${businessDate(config)}）的日报；补发 ${date} 请加 --force`)
  }

  if (alreadySent()) {
    emit({ ok: false, reason: 'already-sent', date })
    return
  }

  // 投递凭证串行化投递：拿到令牌才 POST，POST 在锁外执行。
  let claim = null
  try {
    if (!noMark) {
      claim = await acquireDelivery(date, { force })
      if (!claim.ok) {
        emit({ ok: false, reason: claim.reason, date })
        return
      }
      if (alreadySent()) {
        abortDelivery(date, claim.token)
        emit({ ok: false, reason: 'already-sent', date })
        return
      }
    }
    const receipt = await postReportText(webhook, text)
    // 投递成功即以凭证定案「已投递」；这一步不依赖 state.json，标记失败也抹不掉事实。
    if (claim) finalizeDelivery(date, claim.token)
    const delivered = true
    if (noMark) return emit({ ok: true, ...receipt, chars: text.length, date, delivered, marked: false })
    let marked = false
    let markError
    try {
      markSent(date)
      marked = true
    } catch (error) {
      // 标记失败如实报告，但 delivered 让调用方认定已投递，绝不重投。
      markError = errorMessage(error)
    }
    emit({ ok: true, ...receipt, chars: text.length, date, delivered, marked, markError })
  } catch (error) {
    if (claim) abortDelivery(date, claim.token)
    throw error
  }
}

await main()
