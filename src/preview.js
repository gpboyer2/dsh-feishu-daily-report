import fs from 'node:fs'
import path from 'node:path'
import { sleep } from '../utils/async.js'
import { readTextIfExists } from '../utils/file.js'
import { hasText } from '../utils/string.js'
import { PLUGIN_STATE_DIR } from './paths.js'
import { newSession } from './report.js'
import { collectGuide, reportContext } from './prompt.js'

const PREVIEW_FILE = /^preview-.*\.md$/

/** 预览文件按生成时刻命名，同一天多次生成互不覆盖。 */
export function previewPath(stamp) {
  return path.join(PLUGIN_STATE_DIR, `preview-${stamp}.md`)
}

function previewFiles() {
  try {
    return fs.readdirSync(PLUGIN_STATE_DIR)
      .filter((name) => PREVIEW_FILE.test(name))
      .map((name) => {
        const file = path.join(PLUGIN_STATE_DIR, name)
        return { name, file, mtime: fs.statSync(file).mtimeMs }
      })
  } catch { return [] }
}

/** 读取当天最新一份预览正文；没有就返回空串。 */
export function readPreview(date) {
  const candidates = previewFiles()
    .filter((item) => item.name.startsWith(`preview-${date}`))
    .sort((a, b) => b.mtime - a.mtime)
  for (const item of candidates) {
    const text = readTextIfExists(item.file)
    if (hasText(text)) return text
  }
  return ''
}

/** 调用预览前记录已有文件名，等待时只认本次新生成的那一份。 */
export function previewSnapshot() {
  return new Set(previewFiles().map((item) => item.name))
}

export function invokePreview(ctx, config, date) {
  const prompt = [
    collectGuide(),
    '',
    '只生成日报预览，不要发送、不要弹窗、不要写草稿文件。',
    reportContext(config),
    '1. 用 collect 收集配置中仓库当日提交（只统计本人的提交）。',
    `2. 按上面的日报提示词把提交组织成日报正文，写入 ${PLUGIN_STATE_DIR}/preview-<年月日时分秒>.md（文件名用当前时间生成，例如 \`date +%Y-%m-%d-%H%M%S\`，不要写死日期）。文件里只放这份日报正文本身，不要额外解释、不要包代码块。`,
    '3. 若所有仓库都没有提交，就在文件里写一行「今天没有提交」。',
    '4. 写完后回复一句话即可，不要重复正文。',
  ].join('\n')
  return newSession(ctx, `飞书日报预览 · ${date}`, prompt)
}

/** 等新预览写稳；仅返回本次新生成、非空且连续 1.6 秒不变的正文。 */
export async function waitForPreview(before, timeoutMs = 150000) {
  const started = Date.now()
  let last = ''
  let stableSince = 0
  while (Date.now() - started < timeoutMs) {
    await sleep(800)
    const fresh = previewFiles().filter((item) => !before.has(item.name)).sort((a, b) => b.mtime - a.mtime)
    const text = fresh.length ? readTextIfExists(fresh[0].file) : ''
    if (!hasText(text)) continue
    if (text !== last) {
      last = text
      stableSince = Date.now()
      continue
    }
    if (Date.now() - stableSince > 1600) return text
  }
  throw new Error('生成预览超时（150 秒），请看新会话里的进展，或稍后重试')
}
