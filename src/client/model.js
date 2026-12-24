import { isJsonObject } from '../../utils/json.js'
import { isBusinessDate, parseTime, validateTimezone } from '../../utils/time.js'
import { normalizeSchedule, SCHEDULE_MODES } from '../schedule.js'
import { pickOwn } from '../../utils/object.js'
import { assertResponseField as assertField } from '../../utils/http.js'
import { isFiniteNumberOrNull } from '../../utils/number.js'
import { isStringArray } from '../../utils/array.js'
import { firstBlockedReason } from '../../utils/action.js'
import { hasText } from '../../utils/string.js'

export function initialData() {
  return {
    date: null,
    webhook: '', webhookSet: false, webhookMasked: '', prompt: '', repositories: [], defaultRepositories: [],
    schedule: normalizeSchedule({}), savedTimezone: normalizeSchedule({}).timezone,
    nextRunAt: null, deadlineAt: null, draftReady: false, previewReady: false, sentDate: null, sentToday: false,
  }
}

const RUNTIME_FIELDS = ['date', 'webhookSet', 'webhookMasked', 'nextRunAt', 'deadlineAt', 'draftReady', 'previewReady', 'sentDate', 'sentToday', 'lastRunAt', 'lastResult', 'defaultRepositories', 'savedTimezone']

/** 刷新不得覆盖正在编辑的配置；缺失字段不回填，null 则必须回填。 */
export function runtimePatch(result) {
  return pickOwn(result, RUNTIME_FIELDS)
}

export function validateRuntime(result) {
  for (const key of ['webhookSet', 'draftReady', 'previewReady', 'sentToday']) {
    if (Object.hasOwn(result, key)) assertField(typeof result[key] === 'boolean', key)
  }
  for (const key of ['nextRunAt', 'deadlineAt', 'lastRunAt']) {
    if (Object.hasOwn(result, key)) assertField(isFiniteNumberOrNull(result[key]), key)
  }
  for (const key of ['webhookMasked', 'sentDate', 'lastResult']) {
    if (Object.hasOwn(result, key)) assertField(typeof result[key] === 'string' || (key !== 'webhookMasked' && result[key] === null), key)
  }
  if (Object.hasOwn(result, 'webhook')) assertField(typeof result.webhook === 'string', 'webhook')
  // 日期未知（老服务端或回执未带）不算格式错误：页面照常可用，只禁用草稿与预览的写入动作。
  if (Object.hasOwn(result, 'date')) assertField(result.date === null || isBusinessDate(result.date), 'date')
  if (Object.hasOwn(result, 'defaultRepositories')) {
    assertField(isStringArray(result.defaultRepositories), 'defaultRepositories')
  }
  if (Object.hasOwn(result, 'savedTimezone')) assertField(typeof result.savedTimezone === 'string', 'savedTimezone')
  return result
}

export function stateData(result) {
  validateRuntime(result)
  for (const key of ['repositories']) {
    assertField(isStringArray(result[key]), key)
  }
  assertField(typeof result.prompt === 'string', 'prompt')
  assertField(typeof result.webhookMasked === 'string' && typeof result.webhookSet === 'boolean', 'webhook')
  assertField(typeof result.draftReady === 'boolean', 'draftReady')
  const schedule = result.schedule
  assertField(isJsonObject(schedule), 'schedule')
  assertField(typeof schedule.enabled === 'boolean', 'schedule.enabled')
  assertField(SCHEDULE_MODES.includes(schedule.mode), 'schedule.mode')
  for (const key of ['time', 'deadline', 'timezone']) {
    if (Object.hasOwn(schedule, key)) assertField(typeof schedule[key] === 'string', `schedule.${key}`)
  }
  for (const key of ['time', 'deadline']) {
    if (Object.hasOwn(schedule, key)) {
      try { parseTime(schedule[key]) } catch { assertField(false, `schedule.${key}`) }
    }
  }
  if (Object.hasOwn(schedule, 'timezone')) {
    try { validateTimezone(schedule.timezone) } catch { assertField(false, 'schedule.timezone') }
  }
  const defaults = initialData()
  return {
    ...defaults, ...runtimePatch(result), prompt: result.prompt,
    webhook: result.webhook ?? '',
    repositories: result.repositories,
    schedule: normalizeSchedule(schedule),
  }
}

export function configBody(data) {
  const { webhook, prompt, repositories, schedule } = data
  return { webhook, prompt, repositories, schedule }
}

/** 发送前提按「已发 → 未生成草稿 → 内容为空」判定，返回首个阻断原因；空串表示可以发送。 */
export function sendBlockedReason({ sent, ready, text }) {
  return firstBlockedReason([
    [sent, '今日日报已经发送，不能重复发送'],
    [!ready, '请先点「预览发送内容」生成草稿，再发送'],
    [!hasText(text), '日报内容为空，不能发送'],
  ])
}

/** 预览只放日报正文：提交条数是给开发者看的，不进汇报内容。 */
export function formatPreview(result) {
  return (result.text || '').trim()
}
