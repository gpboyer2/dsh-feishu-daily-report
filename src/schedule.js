/**
 * @file 调度配置的唯一口径：默认值、time→deadline 迁移、字段校验与业务日期。
 */
import { DEFAULT_TIMEZONE, dateInTimezone, isBusinessDate, parseTime, validateTimezone } from '../utils/time.js'
import { firstValid } from '../utils/array.js'
import { isJsonObject } from '../utils/json.js'

export const SCHEDULE_MODES = ['daily', 'once']
/** 发送时刻的业务默认值；只在这里定义，客户端与服务端共用。 */
export const DEFAULT_DEADLINE = '17:30'

/** 写路径：任何字段不合法都抛错，由调用方保证配置不落盘。 */
export function parseSchedule(raw) {
  const source = isJsonObject(raw) ? raw : {}
  if (source.enabled !== undefined && typeof source.enabled !== 'boolean') throw new Error('定时开关必须是布尔值')
  if (source.mode !== undefined && !SCHEDULE_MODES.includes(source.mode)) throw new Error('定时模式只能是 daily 或 once')
  for (const key of ['deadline', 'time']) {
    if (source[key] !== undefined) {
      if (typeof source[key] !== 'string') throw new Error(`${key} 格式应为 HH:mm`)
      parseTime(source[key])
    }
  }
  if (source.timezone !== undefined) {
    try { validateTimezone(source.timezone) } catch { throw new Error('定时时区无效') }
  }
  return {
    enabled: source.enabled ?? false,
    mode: source.mode ?? 'daily',
    deadline: source.deadline ?? source.time ?? DEFAULT_DEADLINE,
    timezone: source.timezone ?? DEFAULT_TIMEZONE,
  }
}

const isBoolean = (value) => { if (typeof value !== 'boolean') throw new Error('需要布尔值') }

/** 读路径：坏字段逐个回退到默认，流水线不因一份旧配置整体停摆。 */
export function normalizeSchedule(raw) {
  const source = isJsonObject(raw) ? raw : {}
  return {
    enabled: firstValid([source.enabled], isBoolean, false),
    mode: firstValid([source.mode], (value) => { if (!SCHEDULE_MODES.includes(value)) throw new Error('未知模式') }, 'daily'),
    deadline: firstValid([source.deadline, source.time], parseTime, DEFAULT_DEADLINE),
    timezone: firstValid([source.timezone], validateTimezone, DEFAULT_TIMEZONE),
  }
}

/** 业务日期：日报归属哪一天，只由配置时区决定。 */
export function businessDate(config, from = Date.now()) {
  return dateInTimezone(normalizeSchedule(config?.schedule).timezone, from)
}

/** 配置生效的时区；非法值回退默认，与业务日期同一口径。 */
export function scheduleTimezone(config) {
  const { timezone } = normalizeSchedule(config?.schedule)
  return timezone
}

/** 业务日期必须是真实存在的 YYYY-MM-DD；模型或命令行传错时当场拒绝，不让错日期进入取数与幂等。 */
export function assertDate(value) {
  if (!isBusinessDate(value)) throw new Error(`日期格式应为 YYYY-MM-DD，收到：${value}`)
  return value
}
