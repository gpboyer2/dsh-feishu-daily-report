import { readJson, writeJson } from '../utils/file.js'
import { STATE_PATH } from './paths.js'

export function readState() {
  return readJson(STATE_PATH, () => ({ nextRunAt: null, deadlineAt: null, lastRunAt: null, lastResult: null }))
}

export function writeState(state) {
  writeJson(STATE_PATH, state, { directoryMode: 0o700, fileMode: 0o600 })
}

export function markSent(date) {
  writeState({ ...readState(), sentDate: date, sentAt: Date.now() })
}
