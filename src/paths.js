import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

export const HOME = os.homedir()
export const PLUGIN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const CONFIG_PATH = process.env.CC_DR_CONFIG || path.join(PLUGIN_DIR, 'config.json')
export const PLUGIN_STATE_DIR = process.env.CC_DR_STATE_DIR || path.join(HOME, '.dsh/dsh-feishu-daily-report')
export const STATE_PATH = path.join(PLUGIN_STATE_DIR, 'state.json')
export const COLLECT = path.join(PLUGIN_DIR, 'scripts/collect.mjs')
export const SEND = path.join(PLUGIN_DIR, 'scripts/send.mjs')
