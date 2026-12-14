import path from 'node:path'
import { readTextIfExists, writeText } from '../utils/file.js'
import { dateInTimezone } from '../utils/time.js'
import { PLUGIN_STATE_DIR } from './paths.js'

export function today(config) {
  return dateInTimezone(config.schedule?.timezone || undefined)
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
  writeText(draftPath(date), text, { directoryMode: 0o700 })
}
