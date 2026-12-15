import { maskWebhook } from '../utils/mask.js'
import { hasText } from '../utils/string.js'
import { readHostConfig, resolvePrompt, exampleRepositories } from './config.js'
import { readState } from './state.js'
import { today, draftReady } from './draft.js'
import { readPreview } from './preview.js'
import { normalizeSchedule } from './schedule.js'
import { PLUGIN_DIR } from './paths.js'

/** 所有页面状态使用同一快照，动作回执与 GET /state 保持一致。 */
export function readPublicState() {
  const config = readHostConfig()
  const state = readState()
  const date = today(config)
  const now = Date.now()
  const schedule = normalizeSchedule(config.schedule)
  // 定时停摆时状态里的旧时间不再显示成「下次发送」。
  const upcoming = (value) => (typeof value === 'number' && value > now ? value : null)
  return {
    date,
    webhook: config.webhook || '',
    webhookMasked: maskWebhook(config.webhook), webhookSet: Boolean(config.webhook),
    prompt: resolvePrompt(config), repositories: config.repositories || [],
    defaultRepositories: exampleRepositories(),
    schedule,
    savedTimezone: schedule.timezone,
    nextRunAt: upcoming(state.nextRunAt), deadlineAt: upcoming(state.deadlineAt),
    draftReady: draftReady(date), previewReady: hasText(readPreview(date)), sentDate: state.sentDate || null, sentToday: state.sentDate === date,
    lastRunAt: state.lastRunAt ?? null, lastResult: state.lastResult ?? null, pluginDir: PLUGIN_DIR,
  }
}
