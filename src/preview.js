import fs from 'node:fs'
import path from 'node:path'
import { sleep } from '../utils/async.js'
import { readTextIfExists } from '../utils/file.js'
import { CONFIG_PATH, PLUGIN_STATE_DIR } from './paths.js'
import { newSession } from './report.js'
import { displayName, resolvePrompt } from './config.js'

/** 预览与草稿隔离，不能覆盖用户编辑后的草稿。 */
export function previewPath(date) {
  return path.join(PLUGIN_STATE_DIR, `preview-${date}.md`)
}

export function invokePreview(ctx, config, date, collected) {
  const file = previewPath(date)
  try { fs.unlinkSync(file) } catch { /* 没有旧预览文件 */ }
  const prompt = [
    '按下面的步骤直接执行，不要调用任何技能。',
    `配置文件：${CONFIG_PATH}`,
    `日期：${date}；署名：${displayName(config)}`,
    `日报提示词（格式、文风、条数一律以它为准）：\n${resolvePrompt(config) || '（未配置提示词）'}`,
    `1. 下面是插件已经取好的当日提交，直接用它组织日报，不要再运行取数命令：\n${JSON.stringify(collected ?? {})}`,
    `2. 按上面的日报提示词把提交组织成日报正文，写入 ${file}。文件里只放这份日报正文本身，不要额外解释、不要包代码块。`,
    '3. 若所有仓库都没有提交，就在文件里写一行「今天没有提交」。',
    '4. 写完后回复一句话即可，不要重复正文。',
    '5. 不要发送、不要弹窗、不要写草稿文件。',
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
