import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { arg, emit, readStdin } from '../utils/cli.js'
import { stringifyJson, parseJsonResponse } from '../utils/json.js'
import { readJson, writeJson, readTextIfExists, writeText, sweepStaleFiles } from '../utils/file.js'
import { json, readBody, fetchJson, assertResponseField } from '../utils/http.js'
import { dateInTimezone, atTime, formatTime, isBusinessDate, parseTime, validateTimezone, zonedIso } from '../utils/time.js'
import { errorMessage, errorDiagnostic } from '../utils/error.js'
import { pickOwn } from '../utils/object.js'
import { isFiniteNumber, isFiniteNumberOrNull } from '../utils/number.js'
import { maskWebhook } from '../utils/mask.js'
import { toggleItem, mergeUnique, firstValid, removeItem, isStringArray } from '../utils/array.js'
import { firstBlockedReason, actionButtonProps } from '../utils/action.js'
import { resizeTextarea } from '../utils/dom.js'
import { runJsonScript } from '../utils/process.js'
import { sleep, sleepSync } from '../utils/async.js'
import { escapeRegExp, stripLineIndent, hasText, shortName, truncateText, pad2 } from '../utils/string.js'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fdr-utils-'))
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }))

test('异常信息工具兼容 Error、原始值与子进程 stderr，不擅自截断', () => {
  assert.equal(errorMessage(new Error('失败原因')), '失败原因')
  assert.equal(errorMessage('直接抛出的字符串'), '直接抛出的字符串')
  assert.equal(errorMessage(null), 'null')
  assert.equal(errorMessage(undefined), 'undefined')
  assert.equal(errorMessage({ message: '', toString: () => 'fallback' }), 'fallback')
  assert.equal(errorDiagnostic({ stderr: Buffer.from('Git 执行失败\n'), message: '进程退出' }), 'Git 执行失败\n')
  assert.equal(errorDiagnostic(new Error('进程退出')), '进程退出')
  assert.equal(errorMessage(new Error('x'.repeat(400))).length, 400)
})

test('字段白名单仅保留自有字段和全部假值，不修改源对象或原型', () => {
  const source = Object.assign(Object.create({ inherited: '不要回填' }), { nil: null, empty: '', no: false, zero: 0, missingValue: undefined, secret: '不要回填' })
  const result = pickOwn(source, ['nil', 'empty', 'no', 'zero', 'missingValue', 'absent', 'inherited'])
  assert.deepEqual(result, { nil: null, empty: '', no: false, zero: 0, missingValue: undefined })
  assert.equal(source.secret, '不要回填')
  const special = pickOwn(JSON.parse('{"__proto__":{"polluted":true}}'), ['__proto__'])
  assert.equal(Object.getPrototypeOf(special), Object.prototype)
  assert.equal(Object.hasOwn(special, '__proto__'), true)
  assert.equal({}.polluted, undefined)
})

test('时钟解析与时区校验可独立用于表单，不触发日期调度', () => {
  assert.deepEqual(parseTime(' 7:05 '), { hour: 7, minute: 5 })
  assert.deepEqual(parseTime('00:00'), { hour: 0, minute: 0 })
  assert.deepEqual(parseTime('23:59'), { hour: 23, minute: 59 })
  for (const value of ['24:00', '12:60', '7:5', 'bad', '', null]) assert.throws(() => parseTime(value), /HH:mm/)
  assert.doesNotThrow(() => validateTimezone('Asia/Shanghai'))
  assert.doesNotThrow(() => validateTimezone('America/Los_Angeles'))
  assert.throws(() => validateTimezone('Invalid/Zone'), RangeError)
})

test('公共 HTTP 断言只处理错误边界，不绑定某个业务字段', () => {
  assert.doesNotThrow(() => assertResponseField(true, 'custom.field'))
  assert.throws(() => assertResponseField(false, 'custom.field'), { message: '接口响应格式错误：custom.field' })
})

test('JSON 请求支持超时与外部取消，保留首个取消原因，不向 fetch 泄漏工具选项', async (t) => {
  const controller = new AbortController()
  const reason = new Error('用户离开页面')
  controller.abort(reason)
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push(init)
    init.signal.throwIfAborted()
    return new Response('{}')
  })
  await assert.rejects(fetchJson('/api/test', { signal: controller.signal, timeoutMs: 10000 }), (error) => error === reason)
  assert.equal(Object.hasOwn(calls[0], 'timeoutMs'), false)
  assert.equal(calls[0].signal.aborted, true)
  await fetchJson('/api/test', { timeoutMs: 10000 })
  assert.equal(calls[1].signal.aborted, false)
  const timeout = new DOMException('已超时', 'TimeoutError')
  t.mock.method(AbortSignal, 'timeout', () => AbortSignal.abort(timeout))
  await assert.rejects(fetchJson('/api/test', { timeoutMs: 1 }), (error) => error === timeout)
})

test('JSON output preserves indentation and trailing newline', () => {
  assert.equal(stringifyJson({ ok: true }), '{\n  "ok": true\n}\n')
  let output = ''
  emit({ ok: true }, { write: (text) => { output += text } })
  assert.equal(output, stringifyJson({ ok: true }))
})

test('external JSON responses tolerate empty or non-JSON bodies with bounded raw text', () => {
  assert.deepEqual(parseJsonResponse(''), {})
  assert.deepEqual(parseJsonResponse('{"ok":true}'), { ok: true })
  assert.deepEqual(parseJsonResponse('not-json', 3), { raw: 'not' })
})

test('file helpers keep strict config parsing and fresh fallback state', () => {
  const file = path.join(tmp, 'nested', 'config.json')
  assert.throws(() => readJson(file), { code: 'ENOENT' })
  writeJson(file, { text: '中文', count: 1 }, { directoryMode: 0o700, fileMode: 0o600 })
  assert.deepEqual(readJson(file), { text: '中文', count: 1 })
  assert.ok(fs.readFileSync(file, 'utf8').endsWith('\n'))
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  fs.writeFileSync(file, 'invalid')
  assert.throws(() => readJson(file), SyntaxError)
  const first = readJson(file, () => ({ last: null }))
  first.last = 'changed'
  assert.deepEqual(readJson(file, () => ({ last: null })), { last: null })
})

test('text helpers distinguish absent files from exact draft contents', () => {
  const file = path.join(tmp, 'drafts', 'draft.md')
  assert.equal(readTextIfExists(file), '')
  writeText(file, '草稿\n', { directoryMode: 0o700 })
  assert.equal(readTextIfExists(file), '草稿\n')
})

test('CLI arguments preserve fallback semantics and read UTF-8 stdin chunks', async () => {
  const argv = ['node', 'send.mjs', '--date', '2026-12-14', '--title', '']
  assert.equal(arg('date', 'fallback', argv), '2026-12-14')
  assert.equal(arg('title', 'fallback', argv), 'fallback')
  assert.equal(arg('missing', null, argv), null)
  const bytes = Buffer.from('中文日报\n')
  assert.equal(await readStdin(Readable.from([bytes.subarray(0, 2), bytes.subarray(2)])), '中文日报\n')
})

test('HTTP body parsing accepts absent/empty requests but rejects malformed JSON', async () => {
  assert.deepEqual(await readBody(null), {})
  assert.deepEqual(await readBody({ text: async () => '' }), {})
  assert.deepEqual(await readBody({ text: async () => '{"text":"日报"}' }), { text: '日报' })
  await assert.rejects(readBody({ text: async () => 'bad' }), /请求体不是合法的 JSON/)
  const response = json({ ok: false }, 400)
  assert.equal(response.status, 400)
  assert.match(response.headers.get('content-type'), /application\/json/)
  assert.deepEqual(await response.json(), { ok: false })
})

test('请求体上限按 UTF-8 字节判定，中文按实际字节而非字符计', async () => {
  const body = (text) => ({ text: async () => JSON.stringify({ text }) })
  // 90 个中文只有 90 字符，但 UTF-8 是 270 字节：按字符会漏过，按字节必须拒。
  await assert.rejects(readBody(body('日'.repeat(90)), { maxBytes: 100 }), /请求体超过上限 100 字节/)
  // 同样 200 个字符，ASCII 200 字节在 400 字节上限内应通过，证明拒的是字节不是字符数。
  assert.deepEqual(await readBody(body('a'.repeat(200)), { maxBytes: 400 }), { text: 'a'.repeat(200) })
  // 声明的 content-length 也按字节提前拒，分块传输没有它时仍由实读字节兜底。
  await assert.rejects(readBody({ headers: { get: () => '301' }, text: async () => '{}' }, { maxBytes: 300 }), /请求体超过上限 300 字节/)
})

test('browser JSON requests serialize bodies and surface API/HTTP errors', async (t) => {
  const calls = []
  const stub = t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, init })
    return new Response('{"ok":true}', { status: 200 })
  })
  assert.deepEqual(await fetchJson('/api/test', { method: 'POST', body: {} }), { ok: true })
  assert.equal(calls[0].init.method, 'POST')
  assert.equal(calls[0].init.body, '{}')
  assert.equal(calls[0].init.headers.get('content-type'), 'application/json')
  stub.mock.mockImplementation(async () => new Response('{"error":"配置错误"}', { status: 400 }))
  await assert.rejects(fetchJson('/api/test'), /配置错误/)
  stub.mock.mockImplementation(async () => new Response('not-json', { status: 502 }))
  await assert.rejects(fetchJson('/api/test'), /HTTP 502/)
})

test('JSON body/response boundaries cover null, primitives, arrays and invalid success responses', async (t) => {
  for (const text of ['null', 'false', '0', '""', '[]', '[{}]']) {
    await t.test('Host rejects non-object body ' + text, async () => {
      await assert.rejects(readBody({ text: async () => text }), /请求体必须是 JSON 对象/)
    })
  }
  const stub = t.mock.method(globalThis, 'fetch', async () => new Response('{}'))
  for (const text of ['', ' ', 'not-json', '<html>login</html>', 'null', 'false', '0', '""', '[]']) {
    await t.test('browser rejects invalid successful response ' + JSON.stringify(text), async () => {
      stub.mock.mockImplementation(async () => new Response(text, { status: 200 }))
      await assert.rejects(fetchJson('/api/test'), /响应.*JSON/)
    })
  }
  for (const text of ['null', 'false', '[]', '"error"', '{"error":{}}', '{"error":""}', '<html>error</html>']) {
    await t.test('HTTP error is predictable for ' + text, async () => {
      stub.mock.mockImplementation(async () => new Response(text, { status: 503 }))
      await assert.rejects(fetchJson('/api/test'), (error) => error.message === 'HTTP 503' && !(error instanceof TypeError))
    })
  }
})

test('all legal falsy JSON bodies are sent, absent body is omitted, headers and signal are preserved', async (t) => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => { calls.push(init); return new Response('{}') })
  const controller = new AbortController()
  for (const body of [false, 0, '', null, {}, []]) {
    await fetchJson('/api/test', { method: 'POST', body, headers: { authorization: 'test-only' }, signal: controller.signal })
    const init = calls.at(-1)
    assert.equal(init.body, JSON.stringify(body))
    assert.equal(init.headers.get('content-type'), 'application/json')
    assert.equal(init.headers.get('authorization'), 'test-only')
    assert.equal(init.signal, controller.signal)
  }
  await fetchJson('/api/test', { method: 'POST' })
  assert.equal(Object.hasOwn(calls.at(-1), 'body'), false)
  await assert.rejects(fetchJson('/api/test', { method: 'POST', body: () => {} }), /不能序列化/)
  await assert.rejects(fetchJson('/api/test', { method: 'POST', body: 1n }), TypeError)
})

test('invalid 24-hour clock values are rejected instead of rolling into a different day', () => {
  for (const time of ['24:00', '99:59', '12:60', '-1:00']) assert.throws(() => atTime(time), /HH:mm/)
})

test('date utilities retain timezone date and next-local-day scheduling behavior', () => {
  const now = Date.UTC(2026, 11, 14, 0, 30)
  assert.equal(dateInTimezone('Asia/Shanghai', now), '2026-12-14')
  assert.equal(dateInTimezone('America/Los_Angeles', now), '2026-12-13')
  const base = new Date(2026, 11, 14, 17, 30).getTime()
  assert.equal(atTime('17:30', base), new Date(2026, 11, 15, 17, 30).getTime())
  assert.throws(() => atTime('bad'), /HH:mm/)
  assert.equal(formatTime(null), '未安排')
})

test('业务日期校验只认真实存在的 YYYY-MM-DD，不靠格式放行坏日期', () => {
  assert.equal(isBusinessDate('2026-12-14'), true)
  assert.equal(isBusinessDate('2026-02-30'), false)
  assert.equal(isBusinessDate('2026-13-45'), false)
  assert.equal(isBusinessDate('2026-2-4'), false)
  for (const value of ['昨天', '', null, 20261214]) assert.equal(isBusinessDate(value), false)
})

test('带时区的格式化按指定时区显示，不跟本机走', () => {
  const ms = Date.UTC(2026, 11, 14, 9, 30)
  assert.equal(formatTime(ms, 'Asia/Shanghai'), '12/14 17:30')
  assert.equal(formatTime(ms, 'UTC'), '12/14 09:30')
  assert.equal(zonedIso(ms, 'UTC'), '2026-12-14T09:30:00+00:00')
})

test('webhook masks never return a complete token', () => {
  assert.equal(maskWebhook(null), '')
  assert.equal(maskWebhook('token'), '****')
  assert.equal(maskWebhook('https://example.test/abc'), 'https://example.test/****')
  assert.equal(maskWebhook('https://example.test/abcdefghijkl'), 'https://example.test/abcd…ijkl')
})

test('list helpers toggle and deduplicate without mutating inputs', () => {
  const items = ['one', 'two']
  assert.deepEqual(toggleItem(items, 'one'), ['two'])
  assert.deepEqual(toggleItem(items, 'three'), ['one', 'two', 'three'])
  assert.deepEqual(mergeUnique(items, ['two', 'three', 'three']), ['one', 'two', 'three'])
  assert.deepEqual(removeItem(items, 'one'), ['two'])
  assert.deepEqual(removeItem(items, 'missing'), ['one', 'two'])
  assert.deepEqual(items, ['one', 'two'])
  assert.equal(isStringArray(['a', 'b']), true)
  assert.equal(isStringArray(['a', 1]), false)
  assert.equal(isStringArray('a'), false)
})

test('首个通过校验的候选由公共工具选出，坏值不遮蔽后面的合法值', () => {
  const positive = (value) => { if (value <= 0) throw new Error('需要正数') }
  assert.equal(firstValid([null, undefined, -1, 3, 4], positive, 0), 3)
  assert.equal(firstValid([-1, 0], positive, 0), 0)
  assert.equal(firstValid([], positive, 'fallback'), 'fallback')
  const items = ['a']
  const numeric = (value) => { if (typeof value !== 'number') throw new Error('需要数字') }
  assert.equal(firstValid(items, numeric, 'fallback'), 'fallback')
  assert.deepEqual(items, ['a'])
})

test('动作工具按顺序取首个阻断原因，并把系统禁用与业务阻断交给同一套按钮属性', () => {
  assert.equal(firstBlockedReason([[false, '不提示'], [true, '原因一'], [true, '原因二']]), '原因一')
  assert.equal(firstBlockedReason([[false, '不提示']]), '')
  assert.equal(firstBlockedReason([]), '')
  const disabled = actionButtonProps({ disabled: true, reason: '业务原因', onClick: () => { throw new Error('不该触发') } })
  assert.equal(disabled.disabled, true)
  assert.equal(disabled['aria-disabled'], 'true')
  assert.equal(disabled.onClick, undefined)
  const seen = []
  const blocked = actionButtonProps({ reason: '还没准备好', onClick: () => seen.push('动作'), onBlocked: (text) => seen.push(text) })
  assert.equal(blocked.disabled, false)
  assert.equal(blocked['aria-disabled'], 'true')
  blocked.onClick()
  assert.deepEqual(seen, ['还没准备好'])
  const ready = actionButtonProps({ onClick: () => seen.push('动作') })
  assert.equal(ready.disabled, false)
  assert.equal(ready['aria-disabled'], undefined)
  ready.onClick()
  assert.deepEqual(seen, ['还没准备好', '动作'])
})

test('textarea resizing resets height before measuring and supports a missing ref', () => {
  assert.doesNotThrow(() => resizeTextarea(null))
  const element = { style: { height: '999px' }, get scrollHeight() { assert.equal(this.style.height, 'auto'); return 123 } }
  resizeTextarea(element)
  assert.equal(element.style.height, '123px')
})

test('JSON script runner preserves spaced paths, arguments and failure boundaries', async () => {
  const script = path.join(tmp, 'with spaces.mjs')
  fs.writeFileSync(script, 'process.stdout.write(JSON.stringify({ args: process.argv.slice(2) }))')
  assert.deepEqual(await runJsonScript(script, ['two words']), { args: ['two words'] })
  fs.writeFileSync(script, 'process.stdout.write("not-json")')
  await assert.rejects(runJsonScript(script), SyntaxError)
  fs.writeFileSync(script, 'process.exit(2)')
  await assert.rejects(runJsonScript(script), (error) => error.code === 2)
})

test('等待工具归一：同步阻塞当前线程，异步让出事件循环', async () => {
  const syncStart = Date.now()
  sleepSync(30)
  assert.ok(Date.now() - syncStart >= 25, 'sleepSync 必须真的阻塞到指定时长')
  const asyncStart = Date.now()
  await sleep(30)
  assert.ok(Date.now() - asyncStart >= 25, 'sleep 必须真的异步等待到指定时长')
})

test('文本工具按字面量转义、逐行顶格并对纯空白判无正文', () => {
  assert.equal(escapeRegExp('a.b*c+d?'), 'a\\.b\\*c\\+d\\?')
  assert.equal(new RegExp(`^${escapeRegExp('a.b')}$`).test('a.b'), true)
  assert.equal(new RegExp(`^${escapeRegExp('a.b')}$`).test('axb'), false)
  assert.equal(stripLineIndent('  第一行\n\t第二行\n'), '第一行\n第二行')
  assert.equal(stripLineIndent('  - 一\n  - 二'), '- 一\n- 二')
  assert.equal(shortName('/Users/peng/Project/demo'), 'demo')
  assert.equal(shortName('/Users/peng/Project/demo/'), 'demo')
  assert.equal(shortName('https://example.test/a/b'), 'b')
  assert.equal(shortName('demo'), 'demo')
  assert.equal(shortName(''), '')
  assert.equal(hasText(' 日报正文 '), true)
  assert.equal(hasText(' \n '), false)
  assert.equal(hasText(null), false)
  assert.equal(hasText(123), false)
  assert.equal(truncateText('abcdef', 3), 'abc')
  assert.equal(truncateText('abc', 10), 'abc')
  assert.equal(truncateText(12345, 2), '12')
  assert.equal(pad2(7), '07')
  assert.equal(pad2(23), '23')
})

test('数字判定共用一份口径：NaN、无穷与字符串都不是有限数字', () => {
  assert.equal(isFiniteNumber(1.5), true)
  assert.equal(isFiniteNumber(0), true)
  assert.equal(isFiniteNumber(NaN), false)
  assert.equal(isFiniteNumber(Infinity), false)
  assert.equal(isFiniteNumber('1'), false)
  assert.equal(isFiniteNumberOrNull(null), true)
  assert.equal(isFiniteNumberOrNull(0), true)
  assert.equal(isFiniteNumberOrNull(undefined), false)
})

test('过期临时文件按前缀后缀与时长清理，未超龄或不匹配的不动', () => {
  const dir = path.join(tmp, 'sweep')
  fs.mkdirSync(dir, { recursive: true })
  const stale = path.join(dir, '.x.tmp')
  fs.writeFileSync(stale, 'stale')
  const old = new Date(Date.now() - 60000)
  fs.utimesSync(stale, old, old)
  const freshFile = path.join(dir, '.x.fresh.tmp')
  fs.writeFileSync(freshFile, 'fresh')
  const other = path.join(dir, '.x.other')
  fs.writeFileSync(other, 'other')
  fs.utimesSync(other, old, old)
  sweepStaleFiles(dir, { prefix: '.x.', suffix: '.tmp', staleMs: 1000 })
  assert.equal(fs.existsSync(stale), false)
  assert.equal(fs.existsSync(freshFile), true)
  assert.equal(fs.existsSync(other), true)
})
