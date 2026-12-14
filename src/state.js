import { readJson, writeJson } from '../utils/file.js'
import { isJsonObject } from '../utils/json.js'
import { STATE_PATH } from './paths.js'

export function readState() {
  const defaults = { nextRunAt: null, deadlineAt: null, lastRunAt: null, lastResult: null }
  const state = readJson(STATE_PATH, () => ({}))
  return { ...defaults, ...(isJsonObject(state) ? state : {}) }
}

export function writeState(state) {
  writeJson(STATE_PATH, state, { directoryMode: 0o700, fileMode: 0o600 })
}

/** 跨 await 后只写本次变化，重新读取发送脚本写入的 sentDate 等字段。 */
export function patchState(patch) {
  writeState({ ...readState(), ...patch })
}

export function markSent(date) {
  patchState({ sentDate: date, sentAt: Date.now() })
}
