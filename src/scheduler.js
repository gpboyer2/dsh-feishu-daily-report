import { errorMessage } from '../utils/error.js'
import { atTime } from '../utils/time.js'
import { readHostConfig as readConfig, writeConfig } from './config.js'
import { today } from './draft.js'
import { readState, patchState } from './state.js'
import { invokeReview, invokeDirect, sendDraft } from './report.js'
import { log } from './log.js'

/** 用户只配置发送时间，草稿固定提前 30 分钟生成。 */
export const DRAFT_LEAD_MINUTES = 30

/** 每次重排/销毁使旧异步回调失效，不能重启已经关闭的定时器。 */
export function createScheduler(ctx) {
  let askTimer = null
  let deadlineTimer = null
  let generation = 0
  let disposed = false

  function clearTimers() {
    ++generation
    if (askTimer) clearTimeout(askTimer)
    if (deadlineTimer) clearTimeout(deadlineTimer)
    askTimer = null
    deadlineTimer = null
  }

  function scheduleAll() {
    if (disposed) return
    clearTimers()
    const version = generation
    const currentVersion = () => !disposed && version === generation
    let config, deadline
    const now = Date.now()
    try {
      config = readConfig()
      if (!config.schedule?.enabled) {
        patchState({ nextRunAt: null, deadlineAt: null })
        return
      }
      deadline = atTime(config.schedule.deadline || config.schedule.time, now)
    } catch (error) {
      patchState({ nextRunAt: null, deadlineAt: null, lastResult: 'schedule-failed: ' + errorMessage(error) })
      log('定时配置失败：' + errorMessage(error))
      return
    }
    const ask = Math.max(now + 1000, deadline - DRAFT_LEAD_MINUTES * 60 * 1000)
    patchState({ nextRunAt: ask, deadlineAt: deadline })

    askTimer = setTimeout(async () => {
      askTimer = null
      const changes = {}
      try {
        const current = readConfig()
        const date = today(current)
        if (readState().sentDate === date) return
        changes.lastSessionId = await invokeReview(ctx, current, date)
        changes.lastResult = 'review-started'
      } catch (error) {
        changes.lastResult = 'review-failed: ' + errorMessage(error).slice(0, 300)
      }
      if (!currentVersion()) return
      // 不使用 await 前的完整 state，避免抹掉期间完成的发送标记。
      patchState({ ...changes, nextRunAt: null, lastRunAt: Date.now() })
      log('询问阶段：' + changes.lastResult)
    }, Math.max(1000, ask - now))

    deadlineTimer = setTimeout(async () => {
      deadlineTimer = null
      const changes = {}
      try {
        const current = readConfig()
        const date = today(current)
        try {
          const result = await sendDraft(date)
          changes.lastResult = result.ok ? 'auto-sent' : (result.reason || 'auto-failed')
        } catch (error) {
          if (!String(error?.message).includes('NO_DRAFT')) throw error
          changes.lastSessionId = await invokeDirect(ctx, current, date, '兜底：到截止时间草稿还没生成，直接生成并发送。')
          changes.lastResult = 'auto-generated'
        }
      } catch (error) {
        changes.lastResult = 'auto-failed: ' + errorMessage(error).slice(0, 300)
      }
      if (!currentVersion()) return
      patchState({ ...changes, lastRunAt: Date.now() })
      log('兜底处理：' + changes.lastResult)
      try {
        const latest = readConfig()
        if (latest.schedule?.mode === 'once') writeConfig({ schedule: { ...latest.schedule, enabled: false } })
      } catch (error) { log('更新定时配置失败：' + errorMessage(error)) }
      scheduleAll()
    }, Math.max(1000, deadline - now))

    for (const timer of [askTimer, deadlineTimer]) {
      if (typeof timer?.unref === 'function') timer.unref()
    }
  }

  return { scheduleAll, dispose: () => { disposed = true; clearTimers() } }
}
