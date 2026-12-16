/**
 * @file 投递凭证：把「已投递」做成独立、原子、跨入口共享的权威事实，并串行化投递闸门。
 * 凭证不依赖 state.json：标记失败时仍能证明已投递，重开页面也不会重投。
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { sleep } from '../utils/async.js'
import { readJson, writeJson, PRIVATE_DIR_MODE } from '../utils/file.js'
import { withFileLock } from '../utils/lock.js'
import { isJsonObject } from '../utils/json.js'
import { isFiniteNumber } from '../utils/number.js'
import { PLUGIN_STATE_DIR } from './paths.js'

const LOCK_PATH = path.join(PLUGIN_STATE_DIR, 'delivery.lock')
const CLAIM_STALE_MS = 60000
const QUEUE_WAIT_MS = 15000

function pathFor(date) {
  return path.join(PLUGIN_STATE_DIR, `delivery-${date}.json`)
}

function read(date) {
  let value
  try { value = readJson(pathFor(date)) } catch (error) {
    if (error.code === 'ENOENT') return null
    if (error instanceof SyntaxError) throw new Error(`投递凭证损坏：${pathFor(date)}`)
    throw error
  }
  if (!isJsonObject(value) || value.date !== date || !['pending', 'delivered'].includes(value.status)
    || typeof value.token !== 'string' || !isFiniteNumber(value.at)) {
    throw new Error(`投递凭证损坏：${pathFor(date)}`)
  }
  return value
}

/** 当天是否已投递；凭证损坏时按已投递处理，绝不因读不出来而重投。 */
export function deliveredOn(date) {
  try { return read(date)?.status === 'delivered' } catch { return true }
}

/** 认领投递权：pending 期间排队等待，delivered 直接拒绝，崩溃残留超时接管。 */
export async function acquireDelivery(date, { force = false } = {}) {
  const deadline = Date.now() + QUEUE_WAIT_MS
  for (;;) {
    const decision = withFileLock(LOCK_PATH, () => {
      const current = read(date)
      if (current?.status === 'delivered' && !force) return { ok: false, reason: 'already-sent' }
      const fresh = current?.status === 'pending' && Date.now() - current.at < CLAIM_STALE_MS
      if (fresh && !force) return { ok: false, reason: 'queue' }
      const token = randomBytes(12).toString('hex')
      writeJson(pathFor(date), { date, status: 'pending', token, at: Date.now() }, { directoryMode: PRIVATE_DIR_MODE })
      return { ok: true, token }
    })
    if (decision.ok) return decision
    if (decision.reason !== 'queue') return { ok: false, reason: decision.reason }
    if (Date.now() >= deadline) return { ok: false, reason: 'busy' }
    await sleep(50)
  }
}

/** 只有认领者能把 pending 定案为 delivered，避免易主后覆盖他人结果。 */
export function finalizeDelivery(date, token) {
  withFileLock(LOCK_PATH, () => {
    const current = read(date)
    if (!current || current.status !== 'pending' || current.token !== token) throw new Error('投递凭证已易主，本次不提交')
    writeJson(pathFor(date), { ...current, status: 'delivered', at: Date.now() }, { directoryMode: PRIVATE_DIR_MODE })
  })
}

/** 投递失败释放认领，让下一次重试可以重新排队。 */
export function abortDelivery(date, token) {
  withFileLock(LOCK_PATH, () => {
    const current = read(date)
    if (!current || current.token !== token || current.status !== 'pending') return
    try { fs.unlinkSync(pathFor(date)) } catch { /* 已被清掉 */ }
  })
}
