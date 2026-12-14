/**
 * @file 跨进程文件锁：带内容的原子抢锁、原地接管的租约、令牌核对与提交前守卫。
 * 锁路径任何时刻都存在：接管是改名覆盖旧锁，不把锁搬走，等锁者看不到「没有锁」的窗口。
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { sleep, sleepSync } from './async.js'
import { PRIVATE_DIR_MODE, PRIVATE_FILE_MODE, writeJson } from './file.js'
import { isJsonObject } from './json.js'

/** 接管仲裁目录的保鲜期：接管者只做几次系统调用，超过这个时长就是崩溃残留。 */
const BREAKER_STALE_MS = 2000
/** 崩溃残留的抢锁临时文件超过这个时长就清掉。 */
const CLAIM_STALE_MS = 3600000
/** 不支持硬链接的文件系统：退回独占创建再写内容。 */
const NO_HARDLINK = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'EMLINK'])

/** 等到超时也没抢到锁：调用方按「别人正在做」处理，不能当成成功。 */
export class LockBusyError extends Error {
  constructor(lockPath) {
    super(`文件锁被占用：${lockPath}`)
    this.name = 'LockBusyError'
    this.code = 'LOCK_BUSY'
    this.lockPath = lockPath
  }
}

/** 自己的锁已被接管：提交前复核失败，宁可不写也不覆盖别人的结果。 */
export class LockLostError extends Error {
  constructor(lockPath) {
    super(`文件锁已易主，本次操作没有提交：${lockPath}`)
    this.name = 'LockLostError'
    this.code = 'LOCK_LOST'
    this.lockPath = lockPath
  }
}

/** 锁文件内容：持有者 pid、随机令牌与创建时刻。 */
function serialize(record) {
  return JSON.stringify(record)
}

/** 读锁文件里的持有者；旧格式 `pid:token` 与空内容都认，认不出就当没有持有者。 */
function parseOwner(raw) {
  const text = String(raw).trim()
  if (!text) return null
  if (text.startsWith('{')) {
    try {
      const value = JSON.parse(text)
      if (!isJsonObject(value)) return null
      const token = typeof value.token === 'string' ? value.token : ''
      return token ? { pid: Number(value.pid), token } : null
    } catch { return null }
  }
  const [pid, token] = text.split(':')
  return token ? { pid: Number(pid), token } : null
}

/** 锁的当前身份与新鲜度；读不到锁文件返回 null。 */
function readLock(lockPath) {
  try {
    const stat = fs.statSync(lockPath)
    return { ino: stat.ino, mtimeMs: stat.mtimeMs, owner: parseOwner(fs.readFileSync(lockPath, 'utf8')) }
  } catch { return null }
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try { process.kill(pid, 0); return true } catch (error) { return error.code === 'EPERM' }
}

/** 是否可以接管：进程没了立即接管；进程还在就看租约，租约过期同样接管。 */
function isAbandoned(lock, staleMs) {
  if (!lock) return true
  const expired = Date.now() - lock.mtimeMs > staleMs
  if (!lock.owner || !Number.isInteger(lock.owner.pid) || lock.owner.pid <= 0) return expired
  return pidAlive(lock.owner.pid) ? expired : true
}

/** 清掉同目录下崩溃残留的抢锁临时文件。 */
function sweepStaleClaims(lockPath) {
  const dir = path.dirname(lockPath)
  const prefix = `${path.basename(lockPath)}.`
  try {
    for (const name of fs.readdirSync(dir)) {
      if (!name.startsWith(prefix) || !name.endsWith('.new')) continue
      const file = path.join(dir, name)
      try {
        if (Date.now() - fs.statSync(file).mtimeMs > CLAIM_STALE_MS) fs.unlinkSync(file)
      } catch { /* 已被别的进程清掉 */ }
    }
  } catch { /* 目录读不了就不清 */ }
}

/** 备好带内容的抢锁文件：锁一出现就是完整的，不会出现「空锁」窗口。 */
function writeClaim(lockPath, record) {
  const temp = `${lockPath}.${process.pid}.${randomBytes(6).toString('hex')}.new`
  fs.writeFileSync(temp, serialize(record), { mode: PRIVATE_FILE_MODE })
  return temp
}

/** 抢锁：硬链接把备好的内容挂到锁名上，目标已存在就失败；不支持硬链接时退回独占创建并复核。 */
function claim(lockPath, temp, record) {
  try {
    fs.linkSync(temp, lockPath)
    return true
  } catch (error) {
    if (error.code === 'EEXIST') return false
    if (!NO_HARDLINK.has(error.code)) throw error
  }
  let handle
  try { handle = fs.openSync(lockPath, 'wx', PRIVATE_FILE_MODE) } catch (error) {
    if (error.code === 'EEXIST') return false
    throw error
  }
  try { fs.writeFileSync(handle, serialize(record)) } finally { fs.closeSync(handle) }
  return readLock(lockPath)?.owner?.token === record.token
}

/** 接管仲裁：同一时刻只让一个进程接管，接管者崩溃留下的空目录超时后可以清掉重抢。 */
function withBreaker(lockPath, action) {
  const breaker = `${lockPath}.break`
  let held = false
  for (let attempt = 0; attempt < 2 && !held; attempt += 1) {
    try { fs.mkdirSync(breaker); held = true } catch (error) {
      if (error.code !== 'EEXIST') throw error
      try {
        if (Date.now() - fs.statSync(breaker).mtimeMs > BREAKER_STALE_MS) fs.rmdirSync(breaker)
      } catch { /* 已被别的接管者清掉 */ }
    }
  }
  if (!held) return null
  try { return action() } finally {
    try { fs.rmdirSync(breaker) } catch { /* 已被清掉 */ }
  }
}

/** 接管：复核仍是同一把旧锁后，用自己的令牌原地覆盖，锁路径自始至终都在。 */
function takeOver(lockPath, record, staleMs) {
  const observed = readLock(lockPath)
  if (!observed || !isAbandoned(observed, staleMs)) return false
  return withBreaker(lockPath, () => {
    const latest = readLock(lockPath)
    if (!latest || latest.ino !== observed.ino || !isAbandoned(latest, staleMs)) return false
    const temp = writeClaim(lockPath, record)
    try { fs.renameSync(temp, lockPath) } catch (error) {
      try { fs.unlinkSync(temp) } catch { /* 临时文件已失效 */ }
      throw error
    }
    return readLock(lockPath)?.owner?.token === record.token
  }) === true
}

/**
 * 放锁：与接管共用同一把 breaker 串行，读令牌到删除之间不会被换锁，只删自己令牌的那把。
 * 拿不到 breaker（此刻有人正在接管）就不动锁——锁已归或被归新持有者，本持有者无权删。
 */
function release(lockPath, token) {
  return withBreaker(lockPath, () => {
    const lock = readLock(lockPath)
    if (!lock || lock.owner?.token !== token) return false
    try {
      if (fs.statSync(lockPath).ino === lock.ino) fs.unlinkSync(lockPath)
      return true
    } catch { return false }
  }) === true
}

/** 提交前守卫：锁已易主就抛错，被接管的旧持有者写不进任何东西。 */
function makeGuard(lockPath, token) {
  return function guard() {
    const lock = readLock(lockPath)
    if (!lock || lock.owner?.token !== token) throw new LockLostError(lockPath)
  }
}

/**
 * 续租：同样进 breaker 串行，刷新保鲜时间到删除/换锁之间不会被接管插队，只续自己令牌的那把。
 */
function renewLease(lockPath, token) {
  withBreaker(lockPath, () => {
    try {
      const lock = readLock(lockPath)
      if (!lock || lock.owner?.token !== token) return
      const now = new Date()
      if (fs.statSync(lockPath).ino === lock.ino) fs.utimesSync(lockPath, now, now)
    } catch { /* 锁已不在或已被接管，等 release 收尾 */ }
  })
}

function prepare(lockPath) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true, mode: PRIVATE_DIR_MODE })
  sweepStaleClaims(lockPath)
}

/**
 * 跨进程互斥（同步）：动作必须短于租约；动作收到一个提交前守卫，守卫失败说明锁被接管。
 * @param {string} lockPath 锁文件路径
 * @param {(guard: () => void) => unknown} action 临界区动作
 * @param {{timeoutMs?: number, staleMs?: number}} options 等锁上限与租约时长
 */
export function withFileLock(lockPath, action, { timeoutMs = 1000, staleMs = 15000 } = {}) {
  const record = { pid: process.pid, token: randomBytes(8).toString('hex'), at: Date.now() }
  const deadline = Date.now() + timeoutMs
  prepare(lockPath)
  const temp = writeClaim(lockPath, record)
  try {
    for (;;) {
      if (claim(lockPath, temp, record) || takeOver(lockPath, record, staleMs)) {
        const guard = makeGuard(lockPath, record.token)
        try { return action(guard) } finally { release(lockPath, record.token) }
      }
      if (Date.now() >= deadline) throw new LockBusyError(lockPath)
      sleepSync(5)
    }
  } finally {
    try { fs.unlinkSync(temp) } catch { /* 临时名已不存在 */ }
  }
}

/**
 * 跨进程互斥（异步）：动作里可以 await，等待与执行期间不占事件循环，租约由定时器续。
 * @param {string} lockPath 锁文件路径
 * @param {(guard: () => void) => unknown} action 临界区动作
 * @param {{timeoutMs?: number, staleMs?: number}} options 等锁上限与租约时长
 */
export async function withFileLockAsync(lockPath, action, { timeoutMs = 10000, staleMs = 15000 } = {}) {
  const record = { pid: process.pid, token: randomBytes(8).toString('hex'), at: Date.now() }
  const deadline = Date.now() + timeoutMs
  prepare(lockPath)
  const temp = writeClaim(lockPath, record)
  try {
    for (;;) {
      if (claim(lockPath, temp, record) || takeOver(lockPath, record, staleMs)) {
        const guard = makeGuard(lockPath, record.token)
        const lease = setInterval(() => renewLease(lockPath, record.token), Math.max(50, Math.floor(staleMs / 3)))
        if (typeof lease.unref === 'function') lease.unref()
        try { return await action(guard) } finally {
          clearInterval(lease)
          release(lockPath, record.token)
        }
      }
      if (Date.now() >= deadline) throw new LockBusyError(lockPath)
      await sleep(20)
    }
  } finally {
    try { fs.unlinkSync(temp) } catch { /* 临时名已不存在 */ }
  }
}

/**
 * 锁内写 JSON 的标准动作：算值 → 提交前守卫 → 原子写。
 * 算值阶段可读旧文件、合并字段；一旦锁已易主，守卫抛错，绝不覆盖别人的结果。
 * @param {string} lockPath 锁文件路径
 * @param {string} file 要写的 JSON 文件
 * @param {(guard: () => void) => unknown} compute 在锁内算出下一次完整内容
 * @param {{directoryMode?: number, fileMode?: number}} writeOptions 原子写选项
 */
export function writeJsonLocked(lockPath, file, compute, writeOptions = {}) {
  return withFileLock(lockPath, (guard) => {
    const next = compute(guard)
    guard()
    writeJson(file, next, writeOptions)
    return next
  })
}
