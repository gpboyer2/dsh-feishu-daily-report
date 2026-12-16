/**
 * @file 文件读写：JSON 与文本的原子写入、私有权限、缺失与损坏的区分。跨进程互斥见 utils/lock.js。
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { stringifyJson } from './json.js'

/** 本插件落盘的都是私有数据（Webhook、草稿、状态），默认只给本人读写。 */
export const PRIVATE_FILE_MODE = 0o600
/** 承载这些文件的目录同样只给本人进入。 */
export const PRIVATE_DIR_MODE = 0o700

/** 崩溃留下的临时文件超过这个时长就清掉。 */
const TEMP_STALE_MS = 600000

/** 不提供 fallback 时，让读取／解析错误原样抛出。 */
export function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch (error) {
    if (arguments.length < 2) throw error
    return typeof fallback === 'function' ? fallback() : fallback
  }
}

/** 清掉目录里过期的残留文件：前后缀框定归属，超龄才删。 */
export function sweepStaleFiles(dir, { prefix, suffix, staleMs }) {
  try {
    for (const name of fs.readdirSync(dir)) {
      if (!name.startsWith(prefix) || !name.endsWith(suffix)) continue
      const file = path.join(dir, name)
      try {
        if (Date.now() - fs.statSync(file).mtimeMs > staleMs) fs.unlinkSync(file)
      } catch { /* 已被别的进程清掉 */ }
    }
  } catch { /* 目录读不了就不清 */ }
}

/** 原子写：内容先落临时文件并刷盘，再改名覆盖，读者不会读到半截内容。 */
export function writeFileAtomic(file, text, { directoryMode, fileMode = PRIVATE_FILE_MODE } = {}) {
  const dir = path.dirname(file)
  const base = path.basename(file)
  fs.mkdirSync(dir, { recursive: true, mode: directoryMode })
  sweepStaleFiles(dir, { prefix: `.${base}.`, suffix: '.tmp', staleMs: TEMP_STALE_MS })
  const temp = path.join(dir, `.${base}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`)
  try {
    const handle = fs.openSync(temp, 'w', fileMode)
    try {
      fs.writeFileSync(handle, text, 'utf8')
      fs.fsyncSync(handle)
    } finally {
      fs.closeSync(handle)
    }
    fs.renameSync(temp, file)
  } catch (error) {
    try { fs.unlinkSync(temp) } catch { /* 临时文件没生成就算了 */ }
    throw error
  }
  try { fs.chmodSync(file, fileMode) } catch { /* 非 POSIX 文件系统忽略 */ }
  try {
    const dirHandle = fs.openSync(dir, 'r')
    try { fs.fsyncSync(dirHandle) } finally { fs.closeSync(dirHandle) }
  } catch { /* 目录刷盘不支持就算了 */ }
}

export function writeJson(file, value, options) {
  writeFileAtomic(file, stringifyJson(value), options)
}

export function readTextIfExists(file) {
  try { return fs.readFileSync(file, 'utf8') } catch (error) {
    if (error.code === 'ENOENT') return ''
    throw error
  }
}

export function writeText(file, text, options) {
  writeFileAtomic(file, text, options)
}
