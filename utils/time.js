/**
 * @file 时钟与时区工具：业务日期、时钟解析、时区校验、按指定时区换算绝对时刻。
 * 发送时刻与草稿提前量属于业务策略，不在这里。
 */
export const DEFAULT_TIMEZONE = 'Asia/Shanghai'

export function dateInTimezone(timeZone = DEFAULT_TIMEZONE, from = Date.now()) {
  const parts = zonedParts(timeZone, from)
  const pad = (value) => String(value).padStart(2, '0')
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`
}

/** 仅解析 24 小时时钟，不计算日期；供表单、配置校验和调度共同使用。 */
export function parseTime(hhmm) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim())
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) throw new Error('时间格式应为 HH:mm（00:00–23:59）')
  return { hour: Number(match[1]), minute: Number(match[2]) }
}

export function validateTimezone(timeZone) {
  new Intl.DateTimeFormat('en', { timeZone }).format()
}

/** 业务日期必须是真实存在的 YYYY-MM-DD；格式对但日子不存在（如 2026-02-30）同样不算。 */
export function isBusinessDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

/** 某个时刻在某时区下的年月日时分秒。 */
function zonedParts(timeZone, from) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(from))
  const value = (type) => Number(parts.find((part) => part.type === type).value)
  return { year: value('year'), month: value('month'), day: value('day'), hour: value('hour'), minute: value('minute'), second: value('second') }
}

/** 某时区相对 UTC 的偏移毫秒数。 */
function offsetMs(timeZone, utcMs) {
  const parts = zonedParts(timeZone, utcMs)
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
  return asUtc - Math.floor(utcMs / 1000) * 1000
}

/** 纯日期加减：按 UTC 算，不受本机时区与夏令时影响。 */
export function shiftDate(date, days) {
  const [year, month, day] = String(date).split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

/** 某时区的 date（YYYY-MM-DD）当天 hhmm 对应的绝对时间；夏令时跳变或整日被跳过的日期直接报错。 */
export function zonedTimestamp(date, hhmm, timeZone = DEFAULT_TIMEZONE) {
  const { hour, minute } = parseTime(hhmm)
  const [year, month, day] = String(date).split('-').map(Number)
  const guess = Date.UTC(year, month - 1, day, hour, minute, 0, 0)
  const first = guess - offsetMs(timeZone, guess)
  const at = guess - offsetMs(timeZone, first)
  const parts = zonedParts(timeZone, at)
  const sameDay = parts.year === year && parts.month === month && parts.day === day
  if (!sameDay || parts.hour !== hour || parts.minute !== minute) {
    throw new Error(`时区 ${timeZone} 在 ${date} 不存在 ${hhmm}（夏令时跳变）`)
  }
  return at
}

/** 下一次到点时刻：不传时区按本机时钟（兼容旧调用），传了时区按该时区的当天与次日。 */
export function atTime(hhmm, from = Date.now(), timeZone) {
  const { hour, minute } = parseTime(hhmm)
  if (!timeZone) {
    const date = new Date(from)
    date.setHours(hour, minute, 0, 0)
    if (date.getTime() <= from) date.setDate(date.getDate() + 1)
    return date.getTime()
  }
  const today = dateInTimezone(timeZone, from)
  const at = zonedTimestamp(today, hhmm, timeZone)
  return at > from ? at : zonedTimestamp(shiftDate(today, 1), hhmm, timeZone)
}

export function formatTime(ms, timeZone) {
  if (ms == null) return '未安排'
  return new Date(ms).toLocaleString('zh-CN', {
    ...(timeZone ? { timeZone } : {}),
    hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  })
}

/** 绝对时刻在某时区下的 ISO 串（带偏移）：git 的 --since/--until 与排查日志都能直接用。 */
export function zonedIso(ms, timeZone = DEFAULT_TIMEZONE) {
  const parts = zonedParts(timeZone, ms)
  const offset = offsetMs(timeZone, ms)
  const totalMinutes = Math.abs(offset) / 60000
  const pad = (value) => String(value).padStart(2, '0')
  const sign = offset < 0 ? '-' : '+'
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}:${pad(parts.second)}`
    + `${sign}${pad(Math.floor(totalMinutes / 60))}:${pad(totalMinutes % 60)}`
}
