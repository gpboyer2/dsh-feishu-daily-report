export const DEFAULT_TIMEZONE = 'Asia/Shanghai'

export function dateInTimezone(timeZone = DEFAULT_TIMEZONE, from = Date.now()) {
  return new Date(from).toLocaleDateString('en-CA', { timeZone })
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

/** 当天本机时区 HH:mm 的绝对时间；已过去就顺延到明天。 */
export function atTime(hhmm, from = Date.now()) {
  const { hour, minute } = parseTime(hhmm)
  const date = new Date(from)
  date.setHours(hour, minute, 0, 0)
  if (date.getTime() <= from) date.setDate(date.getDate() + 1)
  return date.getTime()
}

export function formatTime(ms) {
  if (ms == null) return '未安排'
  return new Date(ms).toLocaleString('zh-CN', {
    hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  })
}
