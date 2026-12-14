// 时区口径、调度规范化、状态锁与落盘原子性的回归。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { atTime, isBusinessDate, shiftDate, zonedIso, zonedTimestamp } from '../utils/time.js'
import { parseSchedule, normalizeSchedule, businessDate, assertDate, DEFAULT_DEADLINE } from '../src/schedule.js'
import { dayRange } from '../src/collect.js'

const execFileAsync = promisify(execFile)
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fdr-schedule-'))
process.env.CC_DR_CONFIG = path.join(tmp, 'config.json')
process.env.CC_DR_STATE_DIR = path.join(tmp, 'state')
const { readState, writeState, patchState, markSent } = await import('../src/state.js')
const { writeJson } = await import('../utils/file.js')
const { writeConfig, readHostConfig } = await import('../src/config.js')
const { today } = await import('../src/draft.js')
const { STATE_PATH } = await import('../src/paths.js')
const { createScheduler } = await import('../src/scheduler.js')
const LOCAL_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }))

async function flush() { for (let i = 0; i < 16; ++i) await Promise.resolve() }

test('指定时区的到点时刻与本机时区无关', () => {
  assert.equal(zonedTimestamp('2026-12-14', '17:30', 'Asia/Shanghai'), Date.UTC(2026, 11, 14, 9, 30))
  assert.equal(zonedTimestamp('2026-12-14', '17:30', 'America/Los_Angeles'), Date.UTC(2026, 11, 15, 1, 30))
  assert.equal(zonedIso(Date.UTC(2026, 11, 14, 9, 30), 'Asia/Shanghai'), '2026-12-14T17:30:00+08:00')
  assert.equal(atTime('17:30', Date.UTC(2026, 11, 14, 10, 0), 'Asia/Shanghai'), Date.UTC(2026, 11, 15, 9, 30))
  assert.equal(shiftDate('2026-12-31', 1), '2027-01-01')
  assert.equal(shiftDate('2026-03-01', -1), '2026-02-28')
})

test('调度配置只有一个口径：time 迁移成 deadline，坏字段读写分开处理', () => {
  assert.deepEqual(parseSchedule({}), { enabled: false, mode: 'daily', deadline: DEFAULT_DEADLINE, timezone: 'Asia/Shanghai' })
  assert.deepEqual(parseSchedule({ time: '09:05', askAheadMinutes: 45 }), { enabled: false, mode: 'daily', deadline: '09:05', timezone: 'Asia/Shanghai' })
  assert.equal(parseSchedule({ deadline: '09:05', time: '10:00' }).deadline, '09:05')
  for (const bad of [{ enabled: 'yes' }, { mode: 'weekly' }, { deadline: '24:00' }, { timezone: 'Invalid/Zone' }]) {
    assert.throws(() => parseSchedule(bad))
  }
  assert.deepEqual(normalizeSchedule({ enabled: 'yes', mode: 'weekly', deadline: '24:00', timezone: 'Invalid/Zone' }), {
    enabled: false, mode: 'daily', deadline: DEFAULT_DEADLINE, timezone: 'Asia/Shanghai',
  })
  assert.equal(normalizeSchedule({ time: '08:00' }).deadline, '08:00')
  assert.equal(normalizeSchedule(null).deadline, DEFAULT_DEADLINE)
  assert.equal(businessDate({ schedule: { timezone: 'America/Los_Angeles' } }, Date.UTC(2026, 11, 14, 0, 30)), '2026-12-13')
  assert.equal(assertDate('2026-12-14'), '2026-12-14')
  for (const bad of ['2026-13-45', '2026-2-4', '昨天', '', null]) assert.throws(() => assertDate(bad), /日期格式/)
})

test('取数区间按配置时区，跨时区也落在同一个业务日', () => {
  assert.deepEqual(dayRange({ schedule: { timezone: 'America/Los_Angeles' } }, '2026-12-14'), {
    since: '2026-12-14T00:00:00-08:00', until: '2026-12-14T23:59:59-08:00', timezone: 'America/Los_Angeles',
  })
})

test('状态文件损坏时读取直接失败，不退回默认状态', () => {
  fs.rmSync(STATE_PATH, { force: true })
  assert.equal(readState().sentDate, null)
  writeState({ sentDate: '2026-12-14' })
  fs.writeFileSync(STATE_PATH, '{"sentDate": "2026-12-')
  assert.throws(() => readState(), SyntaxError)
  fs.writeFileSync(STATE_PATH, '[]')
  assert.throws(() => readState(), /不是 JSON 对象/)
  assert.throws(() => patchState({ lastResult: 'x' }), /不是 JSON 对象/)
  assert.equal(fs.readFileSync(STATE_PATH, 'utf8'), '[]', '读不出来时不能把损坏内容覆盖成默认值')
})

test('状态字段类型不对按损坏处理，不会让已发标记恒假', () => {
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true })
  for (const bad of [{ sentDate: 20261214 }, { nextRunAt: 'tomorrow' }, { lastResult: 7 }]) {
    fs.writeFileSync(STATE_PATH, JSON.stringify(bad))
    assert.throws(() => readState(), /格式不对/)
  }
})

test('崩溃的持锁者立刻被接管，活着的持锁者不会被抢', () => {
  fs.rmSync(STATE_PATH, { force: true })
  const lock = path.join(path.dirname(STATE_PATH), 'state.lock')
  fs.mkdirSync(path.dirname(lock), { recursive: true })
  fs.writeFileSync(lock, '999999:deadbeef')
  patchState({ takenOver: true })
  assert.equal(readState().takenOver, true)
  assert.equal(fs.existsSync(lock), false, '接管后旧锁要清掉')
  fs.writeFileSync(lock, `${process.pid}:other-token`)
  assert.throws(() => patchState({ blocked: true }), /文件锁被占用/)
  fs.rmSync(lock, { force: true })
})

test('夏令时跳变里不存在的时刻直接报错，不静默偏移', () => {
  assert.throws(() => zonedTimestamp('2026-03-08', '02:30', 'America/New_York'), /不存在/)
  assert.equal(zonedTimestamp('2026-03-08', '03:30', 'America/New_York'), Date.UTC(2026, 2, 8, 7, 30))
  assert.equal(isBusinessDate('2026-02-30'), false)
  assert.equal(isBusinessDate('2026-12-14'), true)
})

test('原子写不留临时文件，落盘文件只给本人读写', () => {
  const file = path.join(tmp, 'atomic.json')
  const stale = path.join(tmp, '.atomic.json.1234.deadbeef.tmp')
  fs.writeFileSync(stale, '崩溃残留')
  const past = new Date(Date.now() - 3600000)
  fs.utimesSync(stale, past, past)
  writeJson(file, { text: '中文' })
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { text: '中文' })
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  assert.deepEqual(fs.readdirSync(tmp).filter((name) => name.endsWith('.tmp')), [])
})

test('跨进程并发写状态不丢字段', async () => {
  fs.rmSync(STATE_PATH, { force: true })
  const script = path.join(tmp, 'patch.mjs')
  fs.writeFileSync(script, [
    `import { patchState } from ${JSON.stringify(path.join(ROOT, 'src/state.js'))}`,
    'const [key, count] = process.argv.slice(2)',
    'for (let i = 0; i < Number(count); i += 1) patchState({ [key]: i })',
  ].join('\n'))
  const run = (key) => execFileAsync(process.execPath, [script, key, '20'])
  await Promise.all([run('alpha'), run('beta'), run('gamma')])
  const state = readState()
  assert.equal(state.alpha, 19)
  assert.equal(state.beta, 19)
  assert.equal(state.gamma, 19)
})

test('当天已发时定时排到下一个业务日', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 11, 20, 12).getTime() })
  writeState({})
  writeConfig({ schedule: { enabled: true, mode: 'daily', deadline: '12:02', timezone: LOCAL_TZ } })
  markSent(today(readHostConfig()))
  const scheduler = createScheduler({ get: () => ({ create: async () => ({ sessionId: 'x' }), rename: async () => {}, prompt: async () => {} }) })
  scheduler.scheduleAll()
  assert.ok(readState().deadlineAt > Date.now() + 12 * 3600 * 1000, '已发的当天不再排今天')
  scheduler.dispose()
})

test('当天已发时询问回调也清掉 nextRunAt', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 11, 21, 11).getTime() })
  writeState({})
  writeConfig({ schedule: { enabled: true, mode: 'daily', deadline: '12:02', timezone: LOCAL_TZ } })
  let prompts = 0
  const scheduler = createScheduler({ get: () => ({ create: async () => { ++prompts; return { sessionId: 'x' } }, rename: async () => {}, prompt: async () => {} }) })
  scheduler.scheduleAll()
  markSent(today(readHostConfig()))
  t.mock.timers.tick(32 * 60 * 1000)
  await flush()
  assert.equal(prompts, 0, '已发当天不再开会话')
  assert.equal(readState().nextRunAt, null, '提前退出也要清掉过期的 nextRunAt')
  assert.equal(readState().lastResult, 'already-sent')
  scheduler.dispose()
})

test('定时回调写状态失败只记日志，不产生未处理拒绝', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 11, 24, 11).getTime() })
  writeState({})
  writeConfig({ schedule: { enabled: true, mode: 'daily', deadline: '12:02', timezone: LOCAL_TZ } })
  const scheduler = createScheduler({ get: () => ({ create: async () => ({ sessionId: 's' }), rename: async () => {}, prompt: async () => {} }) })
  scheduler.scheduleAll()
  fs.writeFileSync(STATE_PATH, 'not-json')
  t.mock.timers.tick(32 * 60 * 1000)
  await flush()
  assert.throws(() => readState(), SyntaxError)
  scheduler.dispose()
})

test('一次性定时只触发会话时保持启用', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 11, 22, 11).getTime() })
  writeState({})
  writeConfig({ schedule: { enabled: true, mode: 'once', deadline: '12:02', timezone: LOCAL_TZ } })
  let prompts = 0
  const scheduler = createScheduler({ get: () => ({ create: async () => ({ sessionId: 's' }), rename: async () => {}, prompt: async () => { ++prompts } }) })
  scheduler.scheduleAll()
  t.mock.timers.tick(62 * 60 * 1000)
  await flush()
  assert.equal(prompts, 2, '询问与兜底各触发一次会话')
  assert.equal(readState().lastResult, 'auto-generated')
  assert.equal(readHostConfig().schedule.enabled, true, '只触发会话不等于投递成功，不能关闭')
  scheduler.dispose()
})

test('一次性定时在确认当天已投递后关闭', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 11, 23, 11).getTime() })
  writeState({})
  writeConfig({ schedule: { enabled: true, mode: 'once', deadline: '12:02', timezone: LOCAL_TZ } })
  const scheduler = createScheduler({ get: () => ({ create: async () => ({ sessionId: 's' }), rename: async () => {}, prompt: async () => {} }) })
  scheduler.scheduleAll()
  markSent(today(readHostConfig()))
  t.mock.timers.tick(62 * 60 * 1000)
  await flush()
  assert.equal(readHostConfig().schedule.enabled, false, '确认当天已投递后关闭')
  assert.equal(readHostConfig().schedule.time, undefined, '关闭时写回的是规范化后的 schedule')
  scheduler.dispose()
})
