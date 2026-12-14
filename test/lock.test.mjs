// 文件锁协议回归：带内容抢锁、租约接管、令牌核对、提交前守卫与跨进程互斥。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { withFileLock, withFileLockAsync, writeJsonLocked, LockBusyError, LockLostError } from '../utils/lock.js'

const execFileAsync = promisify(execFile)
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fdr-lock-'))
const lockPath = (name) => path.join(dir, name)
const readOwner = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
/** 锁文件里写一个持有者；pid 用本进程表示「活着」，用不存在的 pid 表示「崩溃」。 */
const plant = (file, pid, token, ageMs = 0) => {
  fs.writeFileSync(file, JSON.stringify({ pid, token, at: Date.now() - ageMs }), { mode: 0o600 })
  if (ageMs > 0) {
    const past = new Date(Date.now() - ageMs)
    fs.utimesSync(file, past, past)
  }
}
test.after(() => fs.rmSync(dir, { recursive: true, force: true }))

test('抢锁即带内容：临界区里读到的锁文件始终是完整的持有者记录', () => {
  const file = lockPath('content.lock')
  let owner
  withFileLock(file, () => { owner = readOwner(file) })
  assert.equal(owner.pid, process.pid)
  assert.equal(typeof owner.token, 'string')
  assert.ok(owner.token.length > 0)
  assert.equal(fs.existsSync(file), false, '放锁后不留锁文件')
  assert.deepEqual(fs.readdirSync(dir).filter((name) => name.endsWith('.new')), [], '不留抢锁临时文件')
})

test('崩溃的持有者立刻被接管，活着的持有者租约没过期就不被碰', () => {
  const file = lockPath('lease.lock')
  plant(file, 999999, 'dead-holder')
  assert.equal(withFileLock(file, () => 'taken'), 'taken')

  plant(file, process.pid, 'live-holder')
  const before = fs.statSync(file).ino
  assert.throws(() => withFileLock(file, () => 'never', { timeoutMs: 120 }), (error) => {
    assert.ok(error instanceof LockBusyError)
    assert.equal(error.code, 'LOCK_BUSY')
    assert.equal(error.lockPath, file)
    return true
  })
  assert.equal(fs.statSync(file).ino, before, '等锁期间不搬动活着的锁')
  assert.equal(readOwner(file).token, 'live-holder')
})

test('持有者还活着但租约过期：照样接管，卡死的锁不会永久占位', () => {
  const file = lockPath('expired.lock')
  plant(file, process.pid, 'hung-holder', 60000)
  assert.equal(withFileLock(file, () => 'taken', { staleMs: 1000 }), 'taken')
  assert.equal(fs.existsSync(file), false)
})

test('接管后旧持有者提交被守卫拒绝，放锁也不会删掉别人的锁', () => {
  const file = lockPath('fence.lock')
  let guard
  const result = withFileLock(file, (passed) => {
    guard = passed
    const other = `${file}.other`
    fs.writeFileSync(other, JSON.stringify({ pid: process.pid, token: 'other-holder' }), { mode: 0o600 })
    fs.renameSync(other, file)
    assert.throws(() => guard(), (error) => error instanceof LockLostError && error.code === 'LOCK_LOST')
    return 'done'
  })
  assert.equal(result, 'done')
  assert.equal(readOwner(file).token, 'other-holder', '易主的锁必须原样留着')
  fs.rmSync(file)
})

test('持有者在临界区内时，等锁者抢不到锁文件', async () => {
  const file = lockPath('inside.lock')
  plant(file, 999999, 'dead-holder')
  let intruded = false
  await withFileLockAsync(file, async () => {
    try { fs.openSync(file, 'wx').close(); intruded = true } catch (error) { intruded = error.code !== 'EEXIST' }
    await new Promise((resolve) => setTimeout(resolve, 30))
  }, { timeoutMs: 1000, staleMs: 1000 })
  assert.equal(intruded, false, '临界区内锁路径必须存在且被别人占着')
})

test('两个进程同时接管同一把死锁：只有一个进入临界区', async () => {
  const file = lockPath('race.lock')
  const script = path.join(dir, 'taker.mjs')
  fs.writeFileSync(script, [
    'import fs from \'node:fs\'',
    `import { withFileLock } from ${JSON.stringify(path.join(ROOT, 'utils/lock.js'))}`,
    'const [lock, marker] = process.argv.slice(2)',
    'try {',
    '  withFileLock(lock, () => {',
    '    fs.writeFileSync(marker, String(process.pid))',
    '    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200)',
    '  }, { timeoutMs: 150, staleMs: 5000 })',
    '  process.exit(0)',
    '} catch (error) { process.exit(error.code === \'LOCK_BUSY\' ? 3 : 4) }',
  ].join('\n'))
  plant(file, 999999, 'dead-holder')
  const run = (name) => execFileAsync(process.execPath, [script, file, path.join(dir, name)])
    .then(() => 0, (error) => error.code)
  const codes = await Promise.all([run('marker-a'), run('marker-b')])
  assert.deepEqual([...codes].sort(), [0, 3], '一个进入临界区，另一个如实报告占用')
  const markers = fs.readdirSync(dir).filter((name) => name.startsWith('marker-'))
  assert.equal(markers.length, 1, '只有进入临界区的进程留下标记')
  assert.equal(fs.existsSync(file), false)
})

test('writeJsonLocked 在锁内算值并落盘，锁易主时一个字节都不写', () => {
  const file = lockPath('locked-state.json')
  const lock = lockPath('locked-state.lock')
  assert.deepEqual(writeJsonLocked(lock, file, () => ({ a: 1 })), { a: 1 })
  assert.deepEqual(readOwner(file), { a: 1 })
  assert.equal(fs.existsSync(lock), false, '写完必须放锁')
  assert.deepEqual(writeJsonLocked(lock, file, () => ({ ...readOwner(file), b: 2 })), { a: 1, b: 2 })

  let computed = false
  assert.throws(() => writeJsonLocked(lock, file, () => {
    const intruder = `${lock}.intruder`
    fs.writeFileSync(intruder, JSON.stringify({ pid: process.pid, token: 'intruder' }), { mode: 0o600 })
    fs.renameSync(intruder, lock)
    computed = true
    return { a: 99 }
  }), (error) => error instanceof LockLostError)
  assert.equal(computed, true)
  assert.deepEqual(readOwner(file), { a: 1, b: 2 }, '锁易主后算出的值不得覆盖磁盘内容')
  fs.rmSync(lock)
})
