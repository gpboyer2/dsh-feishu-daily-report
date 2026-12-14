export const DEFAULT_TIMEZONE = 'Asia/Shanghai'

export function dateInTimezone(timeZone = DEFAULT_TIMEZONE, from = Date.now()) {
  return new Date(from).toLocaleDateString('en-CA', { timeZone })
}

/** 当天本机时区 HH:mm 的绝对时间；已过去就顺延到明天。 */
export function atTime(hhmm, from = Date.now()) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim())
  if (!match) throw new Error('时间格式应为 HH:mm')
  const date = new Date(from)
  date.setHours(Number(match[1]), Number(match[2]), 0, 0)
  if (date.getTime() <= from) date.setDate(date.getDate() + 1)
  return date.getTime()
}

export function formatTime(ms) {
  if (!ms) return '未安排'
  return new Date(ms).toLocaleString('zh-CN', {
    hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  })
}
