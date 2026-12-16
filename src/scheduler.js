import { errorMessage } from '../utils/error.js'
import { truncateText } from '../utils/string.js'
import { atTime, shiftDate, zonedTimestamp } from '../utils/time.js'
import { readHostConfig as readConfig, writeConfig } from './config.js'
import { normalizeSchedule } from './schedule.js'
import { today, NoDraftError } from './draft.js'
import { readState, patchState, sentOn } from './state.js'
import { invokeReview, invokeDirect, sendDraft } from './report.js'
import { log } from './log.js'

/** 用户只配置发送时间，草稿固定提前 30 分钟生成。 */
export const DRAFT_LEAD_MINUTES = 30

/** 一次性定时到点未发时，隔多久确认一次会话有没有真的投递。 */
const ONCE_WATCH_MS = 5 * 60 * 1000

/** 每次重排/销毁使旧异步回调失效，不能重启已经关闭的定时器。 */
export function createScheduler(ctx) {
  let askTimer = null
  let deadlineTimer = null
  let watchTimer = null
  let generation = 0
  let disposed = false

  function clearTimers() {
    ++generation
    for (const timer of [askTimer, deadlineTimer, watchTimer]) if (timer) clearTimeout(timer)
    askTimer = null
    deadlineTimer = null
    watchTimer = null
  }

  function disableSchedule(schedule) {
    writeConfig({ schedule: { ...schedule, enabled: false } })
  }

  // 一次性定时到点未发：等会话投递，确认已发就关闭；跨业务日仍未发也关闭（一次性已用掉）。
  function watchOnce(currentVersion, date) {
    watchTimer = setTimeout(() => {
      watchTimer = null
      if (!currentVersion()) return
      try {
        const config = readConfig()
        const latest = normalizeSchedule(config.schedule)
        if (latest.enabled && latest.mode === 'once') {
          const delivered = sentOn(date)
          if (delivered || today(config) !== date) {
            disableSchedule(latest)
            log('一次性定时结束：' + (delivered ? '确认已投递' : '跨业务日仍未投递'))
          }
        }
      } catch (error) { log('一次性定时复查失败：' + errorMessage(error)) }
      reschedule()
    }, ONCE_WATCH_MS)
    if (typeof watchTimer?.unref === 'function') watchTimer.unref()
  }

  function reschedule() {
    try {
      scheduleAll()
    } catch (error) { log('重排定时失败：' + errorMessage(error)) }
  }

  function scheduleAll() {
    if (disposed) return
    clearTimers()
    const version = generation
    const currentVersion = () => !disposed && version === generation
    let config, schedule, deadline
    const now = Date.now()
    try {
      config = readConfig()
      schedule = normalizeSchedule(config.schedule)
      if (!schedule.enabled) {
        patchState({ nextRunAt: null, deadlineAt: null })
        return
      }
      const date = today(config)
      const sent = sentOn(date)
      if (sent && schedule.mode === 'once') {
        // 一次性定时确认当天已投递：关掉，不再排明天。
        disableSchedule(schedule)
        patchState({ nextRunAt: null, deadlineAt: null })
        return
      }
      const todayDeadline = zonedTimestamp(date, schedule.deadline, schedule.timezone)
      if (schedule.mode === 'once' && now > todayDeadline) {
        // 一次性定时已到点未发：只等当天投递，不排到明天。
        patchState({ nextRunAt: null, deadlineAt: todayDeadline })
        watchOnce(currentVersion, date)
        return
      }
      // 每天定时当天已发过：从下一个业务日排起，今天不再重复询问与兜底。
      const base = sent ? zonedTimestamp(shiftDate(date, 1), '00:00', schedule.timezone) : now
      deadline = atTime(schedule.deadline, base, schedule.timezone)
    } catch (error) {
      log('定时配置失败：' + errorMessage(error))
      try {
        patchState({ nextRunAt: null, deadlineAt: null, lastResult: 'schedule-failed: ' + errorMessage(error) })
      } catch { /* 状态也写不进去就只留日志 */ }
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
        if (sentOn(date)) {
          changes.lastResult = 'already-sent'
        } else {
          changes.lastSessionId = await invokeReview(ctx, current, date)
          changes.lastResult = 'review-started'
        }
      } catch (error) {
        changes.lastResult = 'review-failed: ' + truncateText(errorMessage(error), 300)
      }
      if (!currentVersion()) return
      // 不使用 await 前的完整 state，避免抹掉期间完成的发送标记。
      try {
        patchState({ ...changes, nextRunAt: null, lastRunAt: Date.now() })
      } catch (error) {
        log('询问阶段写状态失败：' + errorMessage(error))
        return
      }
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
          changes.lastResult = result.ok ? (result.marked === false ? 'sent-unmarked' : 'auto-sent') : (result.reason || 'auto-failed')
        } catch (error) {
          if (!(error instanceof NoDraftError)) throw error
          changes.lastSessionId = await invokeDirect(ctx, current, date, '兜底：到截止时间草稿还没生成，直接生成并发送。')
          changes.lastResult = 'auto-generated'
        }
      } catch (error) {
        changes.lastResult = 'auto-failed: ' + truncateText(errorMessage(error), 300)
      }
      if (!currentVersion()) return
      try {
        patchState({ ...changes, lastRunAt: Date.now() })
      } catch (error) {
        log('兜底阶段写状态失败：' + errorMessage(error))
        return
      }
      log('兜底处理：' + changes.lastResult)
      reschedule()
    }, Math.max(1000, deadline - now))

    for (const timer of [askTimer, deadlineTimer]) {
      if (typeof timer?.unref === 'function') timer.unref()
    }
  }

  return { scheduleAll, dispose: () => { disposed = true; clearTimers() } }
}
