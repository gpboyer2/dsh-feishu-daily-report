import fs from 'node:fs'
import path from 'node:path'
import { sleep } from '../utils/async.js'
import { readTextIfExists } from '../utils/file.js'
import { CONFIG_PATH, PLUGIN_STATE_DIR } from './paths.js'
import { newSession } from './report.js'
import { displayName } from './config.js'

/** 预览与草稿隔离，不能覆盖用户编辑后的草稿。 */
export function previewPath(date) {
  return path.join(PLUGIN_STATE_DIR, `preview-${date}.md`)
}

export function invokePreview(ctx, config, date) {
  const file = previewPath(date)
  try { fs.unlinkSync(file) } catch { /* 没有旧预览文件 */ }
  const prompt = [
    '调用技能 cc-feishu-daily-report，只生成日报预览，不要发送、不要弹窗、不要写草稿文件。',
    `配置文件：${CONFIG_PATH}`,
    `日期：${date}；署名：${displayName(config)}`,
    '1. 用 collect 收集配置中仓库当日提交（只统计本人的提交）。',
    `2. 按配置里的提示词把提交组织成日报正文，写入 ${file}。文件里只放正文，不要标题、不要解释、不要清单符号。`,
    '3. 若所有仓库都没有提交，就在文件里写一行「今天没有提交」。',
    '4. 写完后回复一句话即可，不要重复正文。',
  ].join('\n')
  return newSession(ctx, `飞书日报预览 · ${date}`, prompt)
}

/** 等预览写稳；仅返回非空、连续 1.6 秒不变的正文。 */
export async function waitForPreview(date, timeoutMs = 150000) {
  const started = Date.now()
  let last = ''
  let stableSince = 0
  while (Date.now() - started < timeoutMs) {
    await sleep(800)
    const text = readTextIfExists(previewPath(date))
    if (!text.trim()) continue
    if (text !== last) {
      last = text
      stableSince = Date.now()
      continue
    }
    if (Date.now() - stableSince > 1600) return text
  }
  throw new Error('生成预览超时（150 秒），请看新会话里的进展，或稍后重试')
}
