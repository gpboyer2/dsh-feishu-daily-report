/**
 * @file Host 与发送脚本共用的状态：加锁的读—合并—写、已发标记；文件损坏直接报错，不退回默认。
 */
import fs from 'node:fs'
import path from 'node:path'
import { PRIVATE_DIR_MODE } from '../utils/file.js'
import { writeJsonLocked } from '../utils/lock.js'
import { isJsonObject } from '../utils/json.js'
import { isBusinessDate } from '../utils/time.js'
import { STATE_PATH, PLUGIN_STATE_DIR } from './paths.js'
import { deliveredOn } from './delivery.js'

const LOCK_PATH = path.join(PLUGIN_STATE_DIR, 'state.lock')

const DEFAULTS = {
  nextRunAt: null, deadlineAt: null, lastRunAt: null, lastResult: null,
  lastSessionId: null, sentDate: null, sentAt: null,
}

const isStamp = (value) => value === null || (typeof value === 'number' && Number.isFinite(value))
const isText = (value) => value === null || typeof value === 'string'

/** 字段形状：类型不对就是损坏，不能让 sentDate 恒假导致当天重复发送。 */
const SHAPE = {
  nextRunAt: isStamp, deadlineAt: isStamp, lastRunAt: isStamp, sentAt: isStamp,
  lastResult: isText, lastSessionId: isText,
  sentDate: (value) => value === null || isBusinessDate(value),
}

/** 区分「还没有状态文件」与「状态文件坏了」：前者给默认值，后者必须让调用方失败。 */
export function readState() {
  let raw
  try {
    raw = fs.readFileSync(STATE_PATH, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return { ...DEFAULTS }
    throw error
  }
  const state = JSON.parse(raw)
  if (!isJsonObject(state)) throw new Error(`状态文件不是 JSON 对象：${STATE_PATH}`)
  for (const [key, valid] of Object.entries(SHAPE)) {
    if (Object.hasOwn(state, key) && !valid(state[key])) throw new Error(`状态文件字段 ${key} 格式不对：${STATE_PATH}`)
  }
  return { ...DEFAULTS, ...state }
}

function writeLocked(state) {
  fs.mkdirSync(PLUGIN_STATE_DIR, { recursive: true, mode: PRIVATE_DIR_MODE })
  return writeJsonLocked(LOCK_PATH, STATE_PATH, () => state, { directoryMode: PRIVATE_DIR_MODE })
}

export function writeState(state) {
  return writeLocked(state)
}

/** 只写本次变化：锁内重新读取，发送脚本写入的 sentDate 等字段不会被覆盖。 */
export function patchState(patch) {
  fs.mkdirSync(PLUGIN_STATE_DIR, { recursive: true, mode: PRIVATE_DIR_MODE })
  return writeJsonLocked(LOCK_PATH, STATE_PATH, () => ({ ...readState(), ...patch }), { directoryMode: PRIVATE_DIR_MODE })
}

export function markSent(date) {
  return patchState({ sentDate: date, sentAt: Date.now() })
}

/** 当天是否已投递：投递凭证与状态标记任一成立即可，标记失败不会抹掉已投递事实。 */
export function sentOn(date) {
  return deliveredOn(date) || readState().sentDate === date
}
