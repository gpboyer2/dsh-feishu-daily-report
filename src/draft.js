import path from 'node:path'
import { readTextIfExists, writeText, PRIVATE_DIR_MODE } from '../utils/file.js'
import { businessDate } from './schedule.js'
import { PLUGIN_STATE_DIR } from './paths.js'

/** 业务日期：调度、取数、草稿与发送共用同一个时区口径。 */
export function today(config, from = Date.now()) {
  return businessDate(config, from)
}

export function draftPath(date) {
  return path.join(PLUGIN_STATE_DIR, `draft-${date}.md`)
}

export function readDraft(date) {
  return readTextIfExists(draftPath(date))
}

export function draftReady(date) {
  return Boolean(readDraft(date).trim())
}

export function writeDraft(date, text) {
  writeText(draftPath(date), text, { directoryMode: PRIVATE_DIR_MODE })
}
