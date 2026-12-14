import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseGitLog, collectRepositories } from '../src/collect.js'
import { reportCard, postReportCard } from '../src/feishu.js'
import { initialData, configBody, formatPreview } from '../src/client/model.js'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fdr-modules-'))
process.env.CC_DR_CONFIG = path.join(tmp, 'config.json')
process.env.CC_DR_STATE_DIR = path.join(tmp, 'state')
const { readConfig, readHostConfig, writeConfig, configPatch } = await import('../src/config.js')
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
  const result = collectRepositories({ repositories: [path.join(tmp, 'not-a-repo')] }, { date: '2026-12-14', since: '2026-12-14 00:00:00', until: null })
  assert.equal(result.until, 'now')
  assert.equal(result.repositories[0].error, '目录不存在或不是 Git 仓库')
  assert.deepEqual(result.repositories[0].commits, [])
})

test('configuration separates CLI strict reads from Host seeding and limits editable fields', () => {
  assert.throws(() => readConfig(), /缺少配置文件/)
  assert.equal(readHostConfig().webhook, '')
  writeConfig({ webhook: 'https://example.test/abcdefghijkl' })
  const patch = configPatch({ webhook: 'https://example.test/abcd…ijkl', repositories: [' repo ', ''], authors: [' name '], ignored: 'field' })
  assert.deepEqual(patch, { repositories: ['repo'], authors: ['name'] })
  assert.equal(writeConfig(patch).webhook, 'https://example.test/abcdefghijkl')
  assert.throws(() => configPatch({ schedule: { mode: 'invalid' } }), /定时模式/)
  assert.throws(() => configPatch({ schedule: { deadline: 'bad' } }), /HH:mm/)
  assert.throws(() => configPatch({ schedule: { askAheadMinutes: 0 } }), /提前询问分钟数/)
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
  fs.writeFileSync(previewPath(date), '另一份预览')
  assert.equal(readDraft(date), '用户修改过的草稿\n')
  await assert.rejects(waitForPreview('never-created', 0), /生成预览超时/)
})

test('card delivery preserves content and validates HTTP plus Feishu receipt codes', async (t) => {
  assert.equal(reportCard('标题', '正文').elements[0].text.content, '正文')
  const stub = t.mock.method(globalThis, 'fetch', async () => new Response('{"StatusCode":0}', { status: 200 }))
  assert.deepEqual(await postReportCard('https://example.test/hook', '标题', '正文'), { httpStatus: 200, code: 0 })
  stub.mock.mockImplementation(async () => new Response('{"code":123,"msg":"rejected"}', { status: 200 }))
  await assert.rejects(postReportCard('https://example.test/hook', '标题', '正文'), /code=123.*rejected/)
  stub.mock.mockImplementation(async () => new Response('bad-gateway', { status: 502 }))
  await assert.rejects(postReportCard('https://example.test/hook', '标题', '正文'), /HTTP 502/)
})

test('client model emits only configuration fields and combines preview text with commit counts', () => {
  const data = initialData()
  data.lastResult = 'internal'
  assert.deepEqual(Object.keys(configBody(data)), ['webhook', 'prompt', 'repositories', 'authors', 'schedule'])
  assert.equal(formatPreview({ text: ' 日报正文 ', repositories: [{ name: 'repo', commits: [1, 2] }] }), '日报正文\n\n——\nrepo：2 条')
  assert.equal(formatPreview({ text: '今天没有提交' }), '今天没有提交')
  assert.notEqual(initialData().schedule, initialData().schedule)
})

test('plugin owns scheduler cleanup and does not trigger sessions after disposal', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 11, 14, 12).getTime() })
  writeConfig({ schedule: { enabled: true, mode: 'daily', deadline: '17:30', askAheadMinutes: 30 } })
  const cleanups = []
  let prompts = 0
  const ctx = {
    get: () => ({ create: async () => { prompts += 1; return { sessionId: 'never-needed' } } }),
    effect: (fn) => { cleanups.push(fn()) },
    inject: (services, fn) => {
      if (services.includes('skills')) fn({ skills: { registerProvider() {} } })
      else fn({ connection: { fetch: { register() {} } }, effect: (effect) => effect() })
    },
  }
  apply(ctx)
  assert.ok(readState().nextRunAt > Date.now())
  assert.equal(typeof cleanups[0], 'function')
  cleanups[0]()
  t.mock.timers.tick(24 * 60 * 60 * 1000)
  assert.equal(prompts, 0)
})
