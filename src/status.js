import { maskWebhook } from '../utils/mask.js'
import { readHostConfig, resolvePrompt } from './config.js'
import { readState } from './state.js'
import { today, draftReady } from './draft.js'
import { PLUGIN_DIR } from './paths.js'

/** 所有页面状态使用同一快照，动作回执与 GET /state 保持一致。 */
export function readPublicState() {
  const config = readHostConfig()
  const state = readState()
  const date = today(config)
  const schedule = { enabled: false, mode: 'daily', time: '17:00', deadline: '17:30', timezone: 'Asia/Shanghai', ...config.schedule }
  delete schedule.askAheadMinutes
  return {
    webhookMasked: maskWebhook(config.webhook), webhookSet: Boolean(config.webhook),
    prompt: resolvePrompt(config), repositories: config.repositories || [], authors: config.authors || [], schedule,
    nextRunAt: state.nextRunAt ?? null, deadlineAt: state.deadlineAt ?? null,
    draftReady: draftReady(date), sentDate: state.sentDate || null, sentToday: state.sentDate === date,
    lastRunAt: state.lastRunAt ?? null, lastResult: state.lastResult ?? null, pluginDir: PLUGIN_DIR,
  }
}
