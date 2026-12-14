import { atTime } from '../utils/time.js'
import { readHostConfig as readConfig, writeConfig } from './config.js'
import { today } from './draft.js'
import { readState, writeState } from './state.js'
import { invokeReview, invokeDirect, sendDraft } from './report.js'
import { log } from './log.js'

/** 两阶段定时器属于单次插件实例；调用方负责销毁。 */
export function createScheduler(ctx) {
  let askTimer = null
  let deadlineTimer = null

  function clearTimers() {
    if (askTimer) clearTimeout(askTimer)
    if (deadlineTimer) clearTimeout(deadlineTimer)
    askTimer = null
    deadlineTimer = null
  }

  function scheduleAll() {
    clearTimers()
    let config
    try { config = readConfig() } catch { return }
    const schedule = config.schedule || {}
    const state = readState()
    if (!schedule.enabled) {
      state.nextRunAt = null
      state.deadlineAt = null
      writeState(state)
      return
    }
    const now = Date.now()
    const deadline = atTime(schedule.deadline || schedule.time, now)
    const ahead = Math.max(1, Number(schedule.askAheadMinutes) || 30) * 60 * 1000
    const ask = Math.max(now + 1000, deadline - ahead)
    state.nextRunAt = ask
    state.deadlineAt = deadline
    writeState(state)

    askTimer = setTimeout(async () => {
      askTimer = null
      const current = readConfig()
      const date = today(current)
      const latest = readState()
      try {
        latest.lastSessionId = await invokeReview(ctx, current, date)
        latest.lastResult = 'review-started'
        log(`已生成草稿并弹窗询问，会话 ${latest.lastSessionId}`)
      } catch (error) {
        latest.lastResult = `review-failed: ${String(error?.message || error).slice(0, 300)}`
        log(`询问阶段失败：${latest.lastResult}`)
      }
      latest.lastRunAt = Date.now()
      writeState(latest)
    }, Math.max(1000, ask - now))

    deadlineTimer = setTimeout(async () => {
      deadlineTimer = null
      const current = readConfig()
      const date = today(current)
      const latest = readState()
      try {
        const result = await sendDraft(date)
        latest.lastResult = result.ok ? 'auto-sent' : (result.reason || 'auto-sent')
        log(`兜底发送：${latest.lastResult}`)
      } catch (error) {
        if (String(error?.message).includes('NO_DRAFT')) {
          try {
            latest.lastSessionId = await invokeDirect(ctx, current, date, '兜底：到截止时间草稿还没生成，直接生成并发送。')
            latest.lastResult = 'auto-generated'
          } catch (inner) {
            latest.lastResult = `auto-failed: ${String(inner?.message || inner).slice(0, 300)}`
          }
        } else {
          latest.lastResult = `auto-failed: ${String(error?.message || error).slice(0, 300)}`
        }
        log(`兜底处理：${latest.lastResult}`)
      }
      if (current.schedule?.mode === 'once') {
        writeConfig({ schedule: { ...current.schedule, enabled: false } })
      }
      latest.lastRunAt = Date.now()
      writeState(latest)
      scheduleAll()
    }, Math.max(1000, deadline - now))

    for (const timer of [askTimer, deadlineTimer]) {
      if (timer && typeof timer.unref === 'function') timer.unref()
    }
  }

  return { scheduleAll, dispose: clearTimers }
}
