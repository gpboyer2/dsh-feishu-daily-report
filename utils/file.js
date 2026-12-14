import fs from 'node:fs'
import path from 'node:path'
import { stringifyJson } from './json.js'

/** 不提供 fallback 时，让读取／解析错误原样抛出。 */
export function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch (error) {
    if (arguments.length < 2) throw error
    return typeof fallback === 'function' ? fallback() : fallback
  }
}

export function writeJson(file, value, { directoryMode, fileMode } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: directoryMode })
  fs.writeFileSync(file, stringifyJson(value), 'utf8')
  if (fileMode !== undefined) {
    try { fs.chmodSync(file, fileMode) } catch { /* 非 POSIX 文件系统忽略 */ }
  }
}

export function readTextIfExists(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
}

export function writeText(file, text, { directoryMode } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: directoryMode })
  fs.writeFileSync(file, text, 'utf8')
}
