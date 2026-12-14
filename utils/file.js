/**
 * @file 文件读写：JSON 与文本的原子写入、私有权限、跨进程文件锁、缺失与损坏的区分。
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

/** 同步等待：等锁期间不占事件循环。 */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/** 清掉同目录下崩溃残留的临时文件。 */
function sweepStaleTemps(dir, base) {
  try {
    for (const name of fs.readdirSync(dir)) {
      if (!name.startsWith(`.${base}.`) || !name.endsWith('.tmp')) continue
      const file = path.join(dir, name)
      try {
        if (Date.now() - fs.statSync(file).mtimeMs > TEMP_STALE_MS) fs.unlinkSync(file)
      } catch { /* 已被别的进程清掉 */ }
    }
  } catch { /* 目录读不了就不清 */ }
}

/** 原子写：内容先落临时文件并刷盘，再改名覆盖，读者不会读到半截内容。 */
export function writeFileAtomic(file, text, { directoryMode, fileMode = PRIVATE_FILE_MODE } = {}) {
  const dir = path.dirname(file)
  const base = path.basename(file)
  fs.mkdirSync(dir, { recursive: true, mode: directoryMode })
  sweepStaleTemps(dir, base)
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
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
}

export function writeText(file, text, options) {
  writeFileAtomic(file, text, options)
}

/** 锁的持有者是否已经不在了：进程没了立即接管，没有令牌信息才按超时判断。 */
function isAbandoned(lockPath, staleMs) {
  let raw
  let stat
  try {
    raw = fs.readFileSync(lockPath, 'utf8')
    stat = fs.statSync(lockPath)
  } catch {
    return true
  }
  const pid = Number(String(raw).split(':')[0])
  if (Number.isInteger(pid) && pid > 0) {
    try {
      process.kill(pid, 0)
      return false
    } catch (error) {
      return error.code !== 'EPERM'
    }
  }
  return Date.now() - stat.mtimeMs > staleMs
}

/** 抢锁：成功返回句柄，已被占用返回 null；写令牌失败时清掉自己刚建的空锁。 */
function tryAcquire(lockPath, token) {
  let handle
  try {
    handle = fs.openSync(lockPath, 'wx', PRIVATE_FILE_MODE)
  } catch (error) {
    if (error.code === 'EEXIST') return null
    throw error
  }
  try {
    fs.writeFileSync(handle, token)
    return handle
  } catch (error) {
    try { fs.closeSync(handle) } catch { /* 句柄已失效 */ }
    try { fs.unlinkSync(lockPath) } catch { /* 锁已被别人接管 */ }
    throw error
  }
}

/** 放锁：只删自己令牌的那把锁，别人的锁不动。 */
function release(lockPath, token, handle) {
  try { fs.closeSync(handle) } catch { /* 句柄已失效 */ }
  try { if (fs.readFileSync(lockPath, 'utf8') === token) fs.unlinkSync(lockPath) } catch { /* 锁已不在或已易主 */ }
}

/** 接管陈旧锁：rename 原子取走再校验，抢错了用硬链接放回且不覆盖别人的新锁。 */
function shouldTakeOver(lockPath, staleMs) {
  const trash = `${lockPath}.${randomBytes(6).toString('hex')}.stale`
  try { fs.renameSync(lockPath, trash) } catch { return false }
  let gone = false
  try {
    gone = isAbandoned(trash, staleMs)
  } finally {
    if (!gone) { try { fs.linkSync(trash, lockPath) } catch { /* 别人已建新锁，这把作废 */ } }
    try { fs.unlinkSync(trash) } catch { /* 已清理 */ }
  }
  return gone
}

/** 跨进程互斥（同步）：锁文件写持有者 pid 与令牌，释放时只删自己的锁，崩溃的持有者立刻被接管。 */
export function withFileLock(lockPath, action, { timeoutMs = 1000, staleMs = 15000 } = {}) {
  const token = `${process.pid}:${randomBytes(8).toString('hex')}`
  const deadline = Date.now() + timeoutMs
  fs.mkdirSync(path.dirname(lockPath), { recursive: true })
  for (;;) {
    const handle = tryAcquire(lockPath, token)
    if (handle) {
      try { return action() } finally { release(lockPath, token, handle) }
    }
    if (shouldTakeOver(lockPath, staleMs)) continue
    if (Date.now() >= deadline) throw new Error(`文件锁被占用：${lockPath}`)
    sleepSync(5)
  }
}

/** 跨进程互斥（异步）：动作里可以 await，等待期间不占事件循环。 */
export async function withFileLockAsync(lockPath, action, { timeoutMs = 10000, staleMs = 15000 } = {}) {
  const token = `${process.pid}:${randomBytes(8).toString('hex')}`
  const deadline = Date.now() + timeoutMs
  fs.mkdirSync(path.dirname(lockPath), { recursive: true })
  for (;;) {
    const handle = tryAcquire(lockPath, token)
    if (handle) {
      try { return await action() } finally { release(lockPath, token, handle) }
    }
    if (shouldTakeOver(lockPath, staleMs)) continue
    if (Date.now() >= deadline) throw new Error(`文件锁被占用：${lockPath}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}
