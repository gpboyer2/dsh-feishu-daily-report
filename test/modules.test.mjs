import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { parseGitLog, collectRepositories } from '../src/collect.js'
import { dateInTimezone } from '../utils/time.js'
import { postReportText } from '../src/feishu.js'
import { stripLineIndent } from '../utils/string.js'
import { initialData, configBody, formatPreview } from '../src/client/model.js'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fdr-modules-'))
process.env.CC_DR_CONFIG = path.join(tmp, 'config.json')
process.env.CC_DR_STATE_DIR = path.join(tmp, 'state')
const { readConfig, readHostConfig, writeConfig, configPatch, applyConfig, resolvePrompt, promptFilePath } = await import('../src/config.js')
const { readState, writeState, markSent } = await import('../src/state.js')
const { readDraft, writeDraft, draftReady } = await import('../src/draft.js')
const { previewPath, waitForPreview } = await import('../src/preview.js')
const { apply } = await import('../index.js')
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }))

test('Git log parsing preserves commit fields and ignores empty separators', () => {
  assert.deepEqual(parseGitLog(''), [])
  assert.deepEqual(parseGitLog('abcdef1234\x1f2026-12-14 09:00\x1f修复配置\x1e\n'), [
    { hash: 'abcdef12', time: '2026-12-14 09:00', subject: '修复配置' },
  ])
  const result = collectRepositories({ repositories: [path.join(tmp, 'not-a-repo')] }, { date: '2026-12-14' })
  assert.equal(result.since, '2026-12-14T00:00:00+08:00')
  assert.equal(result.until, '2026-12-14T23:59:59+08:00')
  assert.equal(result.timezone, 'Asia/Shanghai')
  assert.equal(result.repositories[0].error, '目录不存在或不是 Git 仓库')
  assert.deepEqual(result.repositories[0].commits, [])
})

test('collection reads the Git identity from each repository automatically', () => {
  const repo = path.join(tmp, 'identity-repo')
  fs.mkdirSync(repo, { recursive: true })
  execFileSync('git', ['init', '-q', repo])
  execFileSync('git', ['-C', repo, 'config', 'user.name', '自动作者'])
  execFileSync('git', ['-C', repo, 'config', 'user.email', 'auto@example.test'])
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a')
  execFileSync('git', ['-C', repo, 'add', 'a.txt'])
  execFileSync('git', ['-C', repo, 'commit', '-q', '-m', '本人提交'])
  fs.writeFileSync(path.join(repo, 'b.txt'), 'b')
  execFileSync('git', ['-C', repo, 'add', 'b.txt'])
  execFileSync('git', ['-C', repo, '-c', 'user.name=别人', '-c', 'user.email=other@example.test', 'commit', '-q', '-m', '他人提交'])
  const result = collectRepositories({ repositories: [repo] }, { date: dateInTimezone('Asia/Shanghai') })
  assert.equal(result.repositories[0].author, '自动作者|auto@example.test')
  assert.deepEqual(result.repositories[0].commits.map((item) => item.subject), ['本人提交'])
})

test('configuration separates CLI strict reads from Host seeding and limits editable fields', () => {
  assert.throws(() => readConfig(), /缺少配置文件/)
  assert.equal(readHostConfig().webhook, '')
  writeConfig({ webhook: 'https://example.test/abcdefghijkl' })
  const { patch } = configPatch({ webhook: 'https://example.test/abcd…ijkl', repositories: [' repo ', ''], authors: [' name '], ignored: 'field' })
  assert.deepEqual(patch, { repositories: ['repo'] })
  assert.equal(configPatch({ authors: [' name '] }).patch.authors, undefined, '作者身份自动读取，不再从配置写入')
  assert.equal(writeConfig(patch).webhook, 'https://example.test/abcdefghijkl')
  assert.throws(() => configPatch({ schedule: { mode: 'invalid' } }), /定时模式/)
  assert.throws(() => configPatch({ schedule: { deadline: 'bad' } }), /HH:mm/)
  // 提前量已下线：旧设置页或旧配置带来的字段直接丢弃，草稿固定提前 30 分钟生成。
  assert.equal(configPatch({ schedule: { mode: 'daily', askAheadMinutes: 0 } }).patch.schedule.askAheadMinutes, undefined)
})

test('提示词既可以是正文也可以是文件路径，默认文件缺失时从随包示例补一份', () => {
  const file = path.join(tmp, 'prompt.txt')
  fs.rmSync(file, { force: true })
  assert.equal(promptFilePath('直接写在配置里的提示词'), null, '正文不该被当成路径')
  assert.equal(resolvePrompt({ prompt: '直接写在配置里的提示词' }), '直接写在配置里的提示词')

  const seeded = resolvePrompt({ prompt: './prompt.txt' })
  assert.ok(fs.existsSync(file), '默认提示词文件缺失时应从示例复制')
  assert.match(seeded, /生成今日工作日报/)

  writeConfig({ prompt: './prompt.txt' })
  const applied = applyConfig({ prompt: '改过的提示词' })
  assert.equal(applied.prompt, './prompt.txt', '配置里只留指针，正文写回文件')
  assert.equal(fs.readFileSync(file, 'utf8'), '改过的提示词')
  assert.equal(resolvePrompt(readHostConfig()), '改过的提示词')

  assert.throws(() => resolvePrompt({ prompt: './missing-prompt.md' }), /提示词文件不存在/, '指向缺失文件要报错，不能静默用空提示词')
})

test('配置校验失败时提示词文件与配置都不落盘', () => {
  const file = path.join(tmp, 'prompt.txt')
  const before = fs.readFileSync(file, 'utf8')
  const configBefore = fs.readFileSync(process.env.CC_DR_CONFIG, 'utf8')
  assert.throws(() => applyConfig({ prompt: '不该写进去的提示词', schedule: { mode: 'invalid' } }), /定时模式/)
  assert.throws(() => applyConfig({ prompt: '不该写进去的提示词', repositories: [{}] }), /字符串数组/)
  assert.equal(fs.readFileSync(file, 'utf8'), before, '后续字段校验失败时提示词文件必须保持原样')
  assert.equal(fs.readFileSync(process.env.CC_DR_CONFIG, 'utf8'), configBefore)
})

test('Host and sender share state while preview remains separate from editable drafts', async () => {
  const date = '2026-12-14'
  writeState({ lastResult: 'review-started' })
  markSent(date)
  assert.equal(readState().lastResult, 'review-started')
  assert.equal(readState().sentDate, date)
  assert.equal(draftReady(date), false)
  writeDraft(date, '用户修改过的草稿\n')
  assert.equal(draftReady(date), true)
  fs.writeFileSync(previewPath('2026-12-14-120000'), '另一份预览')
  assert.equal(readDraft(date), '用户修改过的草稿\n')
  await assert.rejects(waitForPreview(new Set(), 0), /生成预览超时/)
})

test('纯文本投递保留正文并校验 HTTP 与飞书回执，正文逐行顶格', async (t) => {
  assert.equal(stripLineIndent('  - 第一行\n  - 第二行\n'), '- 第一行\n- 第二行')
  assert.equal(stripLineIndent('  第一行\n\t第二行'), '第一行\n第二行')
  let sent
  const stub = t.mock.method(globalThis, 'fetch', async (url, init) => {
    sent = JSON.parse(init.body)
    return new Response('{"StatusCode":0}', { status: 200 })
  })
  assert.deepEqual(await postReportText('https://example.test/hook', '正文'), { httpStatus: 200, code: 0 })
  assert.deepEqual(sent, { msg_type: 'text', content: { text: '正文' } })
  stub.mock.mockImplementation(async () => new Response('{"code":123,"msg":"rejected"}', { status: 200 }))
  await assert.rejects(postReportText('https://example.test/hook', '正文'), /code=123.*rejected/)
  stub.mock.mockImplementation(async () => new Response('bad-gateway', { status: 502 }))
  await assert.rejects(postReportText('https://example.test/hook', '正文'), /HTTP 502/)
})

test('client model emits only configuration fields and keeps preview to the report body', () => {
  const data = initialData()
  data.lastResult = 'internal'
  assert.deepEqual(Object.keys(configBody(data)), ['webhook', 'prompt', 'repositories', 'schedule'])
  assert.equal(formatPreview({ text: ' 日报正文 ', repositories: [{ name: 'repo', commits: [1, 2] }] }), '日报正文')
  assert.equal(formatPreview({ text: '今天没有提交' }), '今天没有提交')
  assert.notEqual(initialData().schedule, initialData().schedule)
})

test('invalid Feishu receipts never become successful deliveries', async (t) => {
  const stub = t.mock.method(globalThis, 'fetch', async () => new Response('{}'))
  for (const text of ['null', '', 'not-json', '[]', '{}', '{"code":null}', '{"code":false}', '{"code":""}', '{"code":{}}']) {
    await t.test(JSON.stringify(text), async () => {
      stub.mock.mockImplementation(async () => new Response(text))
      await assert.rejects(postReportText('http://test.invalid/hook', '正文'), /JSON|状态码/)
    })
  }
  stub.mock.mockImplementation(async () => new Response('null', { status: 500 }))
  await assert.rejects(postReportText('http://test.invalid/hook', '正文'), /HTTP 500/)
})

async function flush() { for (let i = 0; i < 16; ++i) await Promise.resolve() }
// 定时断言按本机时区写时刻，配置时区跟着本机走，跨时区机器上结果一致。
const LOCAL_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone
function deferred() {
  let resolve
  const promise = new Promise((yes) => { resolve = yes })
  return { promise, resolve }
}

test('询问回调跨 await 后保留发送脚本刚写入的 sentDate', async (t) => {
  const { createScheduler } = await import('../src/scheduler.js')
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 11, 20, 12).getTime() })
  writeState({})
  writeConfig({ schedule: { enabled: true, mode: 'daily', deadline: '12:02', timezone: LOCAL_TZ } })
  const waiting = deferred()
  let prompts = 0
  const scheduler = createScheduler({ get: () => ({ create: async () => ({ sessionId: 'review' }), rename: async () => {}, prompt: async () => { ++prompts; await waiting.promise } }) })
  scheduler.scheduleAll()
  t.mock.timers.tick(1000)
  await flush()
  assert.equal(prompts, 1)
  markSent('2026-12-20')
  waiting.resolve(); await flush()
  assert.equal(readState().sentDate, '2026-12-20')
  assert.equal(readState().lastResult, 'review-started')
  assert.equal(readState().nextRunAt, null)
  scheduler.dispose()
})

test('重新保存关闭定时时，旧在途询问不能覆盖最新状态', async (t) => {
  const { createScheduler } = await import('../src/scheduler.js')
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 11, 21, 12).getTime() })
  writeState({})
  writeConfig({ schedule: { enabled: true, mode: 'daily', deadline: '12:02', timezone: LOCAL_TZ } })
  const waiting = deferred()
  const scheduler = createScheduler({ get: () => ({ create: async () => ({ sessionId: 'old' }), rename: async () => {}, prompt: () => waiting.promise }) })
  scheduler.scheduleAll(); t.mock.timers.tick(1000); await flush()
  writeConfig({ schedule: { enabled: false, mode: 'daily', deadline: '12:02', timezone: LOCAL_TZ } })
  scheduler.scheduleAll()
  writeState({ ...readState(), lastResult: 'new-state' })
  waiting.resolve(); await flush()
  assert.equal(readState().lastResult, 'new-state')
  assert.equal(readState().deadlineAt, null)
  scheduler.dispose()
})

test('销毁发生在兜底会话等待期间，完成后不能重新启动定时器', async (t) => {
  const { createScheduler } = await import('../src/scheduler.js')
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 11, 22, 12).getTime() })
  writeState({})
  writeConfig({ schedule: { enabled: true, mode: 'once', deadline: '12:02', timezone: LOCAL_TZ } })
  const waiting = deferred()
  let prompts = 0
  const scheduler = createScheduler({ get: () => ({ create: async () => ({ sessionId: 'session' }), rename: async () => {}, prompt: async (request) => {
    ++prompts
    if (request.content[0].text.includes('兜底：')) await waiting.promise
  } }) })
  scheduler.scheduleAll(); t.mock.timers.tick(120000); await flush()
  assert.equal(prompts, 2)
  scheduler.dispose()
  waiting.resolve(); await flush()
  t.mock.timers.tick(86400000); await flush()
  assert.equal(prompts, 2)
  assert.equal(readHostConfig().schedule.enabled, true, '销毁后的旧回调不能改配置')
})

test('plugin owns scheduler cleanup and does not trigger sessions after disposal', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 11, 14, 12).getTime() })
  writeConfig({ schedule: { enabled: true, mode: 'daily', deadline: '17:30', timezone: LOCAL_TZ } })
  const cleanups = []
  let prompts = 0
  const ctx = {
    get: () => ({ create: async () => { prompts += 1; return { sessionId: 'never-needed' } } }),
    effect: (fn) => { cleanups.push(fn()) },
    inject: (services, fn) => {
      assert.deepEqual(services, ['connection'], '技能文件已删除，不应再注入 skills')
      fn({ connection: { fetch: { register() {} } }, effect: (effect) => effect() })
    },
  }
  apply(ctx)
  assert.ok(readState().nextRunAt > Date.now())
  assert.equal(typeof cleanups[0], 'function')
  cleanups[0]()
  t.mock.timers.tick(24 * 60 * 60 * 1000)
  assert.equal(prompts, 0)
})
