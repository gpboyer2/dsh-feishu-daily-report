import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'

const execFileAsync = promisify(execFile)
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fdr-plugin-'))
const configPath = path.join(tmp, 'config.json')
const stateDir = path.join(tmp, 'state')
const received = []
const sessionPrompts = []

const server = http.createServer((req, res) => {
  let body = ''
  req.on('data', (chunk) => { body += chunk })
  req.on('end', () => {
    received.push({ url: req.url, body: JSON.parse(body || '{}') })
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ code: 0, msg: 'ok' }))
  })
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const port = server.address().port

const original = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.example.json'), 'utf8'))
fs.writeFileSync(configPath, JSON.stringify({ ...original, webhook: `http://127.0.0.1:${port}/hook`, schedule: { enabled: false, mode: 'daily', time: '17:00', deadline: '17:30' } }, null, 2))
process.env.CC_DR_CONFIG = configPath
process.env.CC_DR_STATE_DIR = stateDir
// 本地 mock webhook 不能被环境代理劫持，真实生产不受影响。
process.env.NODE_USE_ENV_PROXY = '0'

const { apply, atTime, invokeReview, sendDraft } = await import('../index.js')
const { acquireDelivery, finalizeDelivery, abortDelivery } = await import('../src/delivery.js')

const routes = new Map()
const providers = []
// 预览接口会开会话让模型写预览文件；测试里用假 controller 直接写文件模拟模型产出。
const sessionController = {
  create: async () => ({ sessionId: 'preview-session' }),
  rename: async () => {},
  prompt: async (spec) => {
    sessionPrompts.push(spec.content[0].text)
    const date = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' })
    fs.mkdirSync(stateDir, { recursive: true })
    fs.writeFileSync(path.join(stateDir, `preview-${date}-${Date.now()}.md`), '今日完成：把预览接口改成返回日报正文。', 'utf8')
  },
}
apply({
  get: (name) => (name === 'sessionController' ? sessionController : undefined),
  inject: (names, callback) => {
    if (names.includes('skills')) {
      callback({ skills: { registerProvider: (factory) => providers.push(factory) } })
      return
    }
    callback({
      connection: { fetch: { register: (spec) => routes.set(spec.path, spec) } },
      effect: (fn) => fn(),
    })
  },
})

async function call(name, method = 'GET', body) {
  const route = routes.get(`/api/feishu-daily-report/${name}`)
  assert.ok(route, `route ${name} should be registered`)
  const init = { method }
  if (body !== undefined) {
    init.headers = { 'content-type': 'application/json' }
    init.body = JSON.stringify(body)
  }
  return route.fetch(new Request(`http://local/api/feishu-daily-report/${name}`, init))
}

test('SKILL.md 不在时不注册技能；文件在时 provider 仍按原样提供', async () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'SKILL.md')), false, '技能文件已从仓库删除')
  assert.equal(providers.length, 0, '技能文件缺失时不能把 ENOENT 抛给宿主技能列表')
  const file = path.join(tmp, 'SKILL.md')
  fs.writeFileSync(file, '---\nname: cc-feishu-daily-report\ndescription: 测试技能\n---\n\n流程：collect.mjs\n', 'utf8')
  const { dailyReportSkillProvider } = await import('../src/skill.js')
  const provider = dailyReportSkillProvider(file)
  assert.equal((await provider.list())[0].name, 'cc-feishu-daily-report')
  assert.match((await provider.get()).content, /collect\.mjs/)
})

test('registers all seven host routes', () => {
  assert.deepEqual([...routes.keys()].sort(), [
    '/api/feishu-daily-report/config',
    '/api/feishu-daily-report/draft',
    '/api/feishu-daily-report/draft/send',
    '/api/feishu-daily-report/now',
    '/api/feishu-daily-report/preview',
    '/api/feishu-daily-report/state',
    '/api/feishu-daily-report/test',
  ])
})

test('state exposes webhook echo and config', async () => {
  const res = await call('state')
  assert.equal(res.status, 200)
  const data = await res.json()
  assert.equal(data.webhookSet, true)
  assert.equal(data.webhook, `http://127.0.0.1:${port}/hook`, '设置页要回显已保存的 Webhook 原文')
  assert.ok(data.webhookMasked.includes('…') || data.webhookMasked.endsWith('****'), 'webhook 必须掩码')
  assert.equal(data.repositories.length, 0, '示例不带作者本机仓库路径')
  assert.equal(data.defaultRepositories.length, 0, '页面候选来源来自随包示例，只定义一次')
  assert.match(data.prompt, /生成今日工作日报/, '设置页拿到的应是提示词正文，不是文件路径')
  assert.equal(data.schedule.enabled, false)
  assert.equal(data.schedule.deadline, '17:30')
  assert.equal(data.schedule.askAheadMinutes, undefined, '提前量不应再出现在状态里')
})

test('config route persists prompt and schedule', async () => {
  const res = await call('config', 'POST', {
    prompt: '测试提示词',
    schedule: { enabled: false, mode: 'once', deadline: '09:05', askAheadMinutes: 45 },
  })
  assert.equal(res.status, 200)
  const receipt = await res.json()
  assert.equal(receipt.deadlineAt, null)
  assert.equal(receipt.nextRunAt, null)
  assert.equal(receipt.webhookSet, true)
  const saved = JSON.parse(fs.readFileSync(configPath, 'utf8'))
  assert.equal(saved.prompt, './prompt.txt', '配置里只留提示词文件的指针')
  assert.equal(fs.readFileSync(path.join(tmp, 'prompt.txt'), 'utf8'), '测试提示词', '设置页改的是提示词文件内容')
  assert.equal(saved.schedule.mode, 'once')
  assert.equal(saved.schedule.deadline, '09:05')
  assert.equal(saved.schedule.askAheadMinutes, undefined, '旧页面带来的提前量应被丢弃')
})

test('preview returns the report body without sending', async () => {
  const res = await call('preview', 'POST', {})
  assert.equal(res.status, 200)
  const data = await res.json()
  assert.match(data.text, /把预览接口改成返回日报正文/)
  assert.equal(received.length, 0, 'preview must not POST to webhook')
  const prompt = sessionPrompts[sessionPrompts.length - 1]
  assert.match(prompt, /^最终目的：生成符合团队规范/, '预览提示词应以完整提示词开头')
  assert.doesNotMatch(prompt, /技能/, '提示词里不应出现技能字样')
  assert.match(prompt, /只取每个仓库 `git config user\.name` \/ `user\.email` 对应的提交/, '取数说明应写清自动读取本人身份')
  assert.match(prompt, /严禁混入他人提交/)
  assert.match(prompt, /该仓库未取到提交/, '取数说明应写清仓库出错时的口径')
  assert.match(prompt, /不要发送空日报/, '取数说明应写清空提交时的口径')
  assert.match(prompt, /collect\.mjs/, '取数命令应带实际插件路径')
  assert.doesNotMatch(prompt, /\d{4}-\d{2}-\d{2}/, '提示词不应出现写死的日期')
  assert.match(prompt, /preview-<年月日时分秒>\.md/, '预览文件名按生成时刻自动生成')
  assert.doesNotMatch(prompt, /插件已经取好的当日提交/, '预览不再把取数结果塞进提示词，改为自己跑取数命令')
  const state = await (await call('state')).json()
  assert.equal(state.previewReady, true, '预览生成后状态应标记当天已有预览')
  const existing = await (await call('preview', 'GET')).json()
  assert.equal(existing.ready, true)
  assert.match(existing.text, /把预览接口改成返回日报正文/)
})

test('test route posts a plain text message to webhook', async () => {
  const res = await call('test', 'POST', {})
  assert.equal(res.status, 200)
  const data = await res.json()
  assert.equal(data.ok, true)
  assert.equal(data.result.code, 0)
  assert.equal(received.length, 1)
  assert.equal(received[0].body.msg_type, 'text')
  assert.match(received[0].body.content.text, /连接测试/)
})

test('draft can be edited from the settings page and sent', async () => {
  const date = (await (await call('state')).json()).date
  const saved = await call('draft', 'POST', { text: '草稿初版\n', date })
  assert.equal(saved.status, 200)
  const loaded = await (await call('draft')).json()
  assert.equal(loaded.text, '草稿初版\n')
  assert.equal(loaded.ready, true)

  const before = received.length
  const sent = await call('draft/send', 'POST', { text: '用户改好的日报\n', date })
  assert.equal(sent.status, 200)
  const receipt = await sent.json()
  assert.equal(receipt.result.ok, true)
  assert.equal(receipt.sentToday, true)
  assert.equal(receipt.draftReady, true)
  const current = await (await call('state')).json()
  assert.equal(receipt.sentDate, current.sentDate)
  assert.equal(received.length, before + 1)
  assert.match(received[received.length - 1].body.content.text, /用户改好的日报/)
})

async function todayOf() {
  return (await (await call('state')).json()).date
}

function clearState() {
  fs.rmSync(path.join(stateDir, 'state.json'), { force: true })
  // 投递凭证是新增的已投递事实，必须与状态文件一起清理，否则测试间串味。
  if (!fs.existsSync(stateDir)) return
  for (const name of fs.readdirSync(stateDir)) {
    if (name.startsWith('delivery-') && name.endsWith('.json')) fs.rmSync(path.join(stateDir, name), { force: true })
  }
}

async function sendViaCli(date, extra = []) {
  const draft = path.join(tmp, `draft-${date}.md`)
  fs.writeFileSync(draft, '测试日报正文\n', 'utf8')
  const { stdout } = await execFileAsync(process.execPath, [
    path.join(ROOT, 'scripts/send.mjs'),
    '--text-file', draft, '--date', date, ...extra,
  ], { encoding: 'utf8' })
  return JSON.parse(stdout.trim())
}

test('review prompt asks the user before sending', async () => {
  const prompts = []
  const ctx = {
    get: () => ({
      create: async () => ({ sessionId: 'session-test' }),
      rename: async () => {},
      prompt: async (spec) => { prompts.push(spec) },
    }),
  }
  const repo = path.join(tmp, 'identity-repo')
  fs.mkdirSync(repo, { recursive: true })
  await execFileAsync('git', ['init', '-q', repo])
  await execFileAsync('git', ['-C', repo, 'config', 'user.name', '卿贵鹏'])
  await execFileAsync('git', ['-C', repo, 'config', 'user.email', 'qingguipeng@qq.com'])
  const sessionId = await invokeReview(ctx, { ...original, repositories: [repo] }, '2026-12-11')
  assert.equal(sessionId, 'session-test')
  const text = prompts[0].content[0].text
  assert.match(text, /ask_user_question/)
  assert.match(text, /署名：卿贵鹏/, '提示词应带上自动读到的中文署名')
  assert.match(text, /draft-<当天日期>\.md/, '草稿文件名按当天日期自动生成')
  assert.doesNotMatch(text, /\d{4}-\d{2}-\d{2}/, '提示词不应出现写死的日期')
  assert.match(text, /不要发送/)
  assert.match(text, /日报提示词（格式、文风、条数一律以它为准）/, '会话里应直接带上提示词正文')
  assert.match(text, /测试提示词|生成今日工作日报/, '带上的是提示词文件的内容')
  assert.doesNotMatch(text, /技能/, '提示词里不应出现技能字样')
  assert.match(text, /collect\.mjs/, '取数命令带实际插件路径')
  assert.match(text, /^最终目的：生成符合团队规范/, '提示词应以完整提示词开头')
  assert.match(text, /输出 JSON：`date` \/ `since` \/ `repositories/, '取数说明应写清输出结构')
  assert.match(text, /同时落盘 .*（文件名按当天日期自动生成）/, '取数说明应写清快照落盘口径')
  assert.match(text, /严禁混入他人提交/, '取数说明应写清只统计本人提交')
  assert.match(text, /该仓库未取到提交/, '取数说明应写清仓库出错时的口径')
  assert.match(text, /不要发送空日报/, '取数说明应写清空提交时的口径')
})

test('fallback sends an existing draft and marks the date', async () => {
  clearState()
  const date = await todayOf()
  fs.mkdirSync(stateDir, { recursive: true })
  fs.writeFileSync(path.join(stateDir, `draft-${date}.md`), '兜底日报正文\n', 'utf8')
  const result = await sendDraft(date)
  assert.equal(result.ok, true)
  assert.equal(result.marked, true)
})

test('deadline rolls to tomorrow once passed', () => {
  const base = new Date(2026, 11, 11, 17, 0, 0).getTime()
  assert.equal(atTime('17:30', base), new Date(2026, 11, 11, 17, 30, 0).getTime())
  const after = new Date(2026, 11, 11, 18, 0, 0).getTime()
  assert.equal(atTime('17:30', after), new Date(2026, 11, 12, 17, 30, 0).getTime())
})

test('same date sends once; no-mark never consumes the slot', async () => {
  clearState()
  const date = await todayOf()
  const first = await sendViaCli(date)
  assert.equal(first.ok, true)
  assert.equal(first.marked, true)
  const second = await sendViaCli(date)
  assert.equal(second.ok, false)
  assert.equal(second.reason, 'already-sent')

  const testSend = await sendViaCli(date, ['--no-mark'])
  assert.equal(testSend.marked, false)
  const realSend = await sendViaCli(date, ['--force'])
  assert.equal(realSend.ok, true)
  const afterSent = await sendViaCli(date, ['--no-mark'])
  assert.equal(afterSent.ok, true, '当天已发日报后仍能测试 Webhook')
  assert.equal(afterSent.marked, false)
})

test('concurrent CLI sends preserve the single-delivery file lock', async () => {
  clearState()
  const date = await todayOf()
  const before = received.length
  const results = await Promise.all([sendViaCli(date), sendViaCli(date)])
  assert.equal(results.filter((result) => result.ok).length, 1)
  assert.equal(results.filter((result) => result.reason === 'already-sent').length, 1)
  assert.equal(received.length, before + 1)
})

test('只发当天的日报：非当天日期必须显式 --force', async () => {
  const draft = path.join(tmp, 'draft-past.md')
  fs.writeFileSync(draft, '历史日报\n', 'utf8')
  const run = (extra) => execFileAsync(process.execPath, [
    path.join(ROOT, 'scripts/send.mjs'), '--text-file', draft, '--date', '2020-01-01',
    '--webhook', `http://127.0.0.1:${port}/hook`, ...extra,
  ], { encoding: 'utf8' })
  const before = received.length
  await assert.rejects(run([]), /只发送当天/)
  assert.equal(received.length, before, '被拒绝的补发不能投递')
  assert.equal(JSON.parse((await run(['--force'])).stdout.trim()).ok, true)
})

test('config routes preserve JSON and validation error boundaries', async () => {
  const route = routes.get('/api/feishu-daily-report/config')
  const response = await route.fetch(new Request('http://local/api/feishu-daily-report/config', { method: 'POST', body: 'not-json' }))
  assert.equal(response.status, 400)
  assert.match((await response.json()).error, /请求体不是合法的 JSON/)
  const invalid = await call('config', 'POST', { schedule: { mode: 'bad' } })
  assert.equal(invalid.status, 400)
  assert.match((await invalid.json()).error, /定时模式/)
})

test('各对象路由拒绝 JSON null/数组/标量，返回可读错误而不是 TypeError', async (t) => {
  for (const name of ['config', 'draft', 'draft/send']) {
    for (const body of [null, false, 0, '', []]) {
      await t.test(name + JSON.stringify(body), async () => {
        const res = await call(name, 'POST', body)
        assert.equal(res.status, 400)
        const error = (await res.json()).error
        assert.match(error, /请求体必须是 JSON 对象/)
        assert.doesNotMatch(error, /Cannot read|TypeError/)
      })
    }
  }
})

test('空白发送不偷偷使用旧草稿，也不覆盖现有草稿', async () => {
  const before = received.length
  const previous = await (await call('draft')).json()
  for (const text of ['', '  ', null, 0]) {
    const res = await call('draft/send', 'POST', { text })
    assert.equal(res.status, 400)
    assert.match((await res.json()).error, /拒绝发送/)
  }
  assert.equal(received.length, before)
  assert.equal((await (await call('draft')).json()).text, previous.text)
})

test('历史发送日期不会被快照标成今日已发，定时时间对所有操作回执一致', async () => {
  clearState()
  const { writeState } = await import('../src/state.js')
  writeState({ sentDate: '1999-01-01' })
  const snapshot = await (await call('state')).json()
  assert.equal(snapshot.sentDate, '1999-01-01')
  assert.equal(snapshot.sentToday, false)
  const receipt = await (await call('config', 'POST', { schedule: { enabled: false } })).json()
  assert.equal(receipt.sentToday, false)
  assert.equal(receipt.deadlineAt, null)
  assert.equal(receipt.nextRunAt, null)
})

test('非法配置时钟和类型不落盘', async () => {
  const originalText = fs.readFileSync(configPath, 'utf8')
  for (const body of [{ schedule: [] }, { schedule: { enabled: 'true' } }, { schedule: { deadline: '24:00' } }, { schedule: { timezone: 'Invalid/Zone' } }, { repositories: [{}] }]) {
    const res = await call('config', 'POST', body)
    assert.equal(res.status, 400)
    assert.equal(fs.readFileSync(configPath, 'utf8'), originalText)
  }
})

test('missing config is seeded from config.example.json', async () => {
  fs.unlinkSync(configPath)
  const res = await call('state')
  assert.equal(res.status, 200)
  assert.ok(fs.existsSync(configPath), '首次运行应从示例生成 config.json')
  const seeded = JSON.parse(fs.readFileSync(configPath, 'utf8'))
  assert.equal(seeded.webhook, '', '示例配置不能带真实 Webhook')
})

test('草稿与发送拒绝非当天的业务日期', async () => {
  const stale = await call('draft', 'POST', { text: '昨天的草稿', date: '2020-01-01' })
  assert.equal(stale.status, 400)
  assert.match((await stale.json()).error, /今天已是/)
  const before = (await (await call('draft')).json()).text
  const send = await call('draft/send', 'POST', { text: '昨天的草稿', date: '2020-01-01' })
  assert.equal(send.status, 400)
  assert.equal((await (await call('draft')).json()).text, before, '被拒绝的发送不能改写当天草稿')
  const date = (await (await call('state')).json()).date
  assert.match(date, /^\d{4}-\d{2}-\d{2}$/)
  const missing = await call('draft', 'POST', { text: '不带日期的草稿' })
  assert.equal(missing.status, 400, '写入类请求必须带业务日期')
  assert.match((await missing.json()).error, /缺少草稿日期/)
  assert.equal((await call('draft', 'POST', { text: '今天的草稿', date })).status, 200)
})

test('状态损坏或日期非法时发送脚本直接失败，不当成今天没发过', async () => {
  clearState()
  const draft = path.join(tmp, 'draft-guard.md')
  fs.writeFileSync(draft, '测试日报正文\n', 'utf8')
  const send = (date) => execFileAsync(process.execPath, [
    path.join(ROOT, 'scripts/send.mjs'), '--text-file', draft, '--date', date, '--webhook', `http://127.0.0.1:${port}/hook`,
  ], { encoding: 'utf8' })
  const before = received.length
  await assert.rejects(send('2026-13-45'), /日期格式/)
  const date = await todayOf()
  fs.mkdirSync(stateDir, { recursive: true })
  fs.writeFileSync(path.join(stateDir, 'state.json'), 'not-json')
  await assert.rejects(send(date))
  fs.rmSync(path.join(stateDir, 'state.json'), { force: true })
  assert.equal(received.length, before, '两次失败都不能投递')
})

test('投递凭证让已投递事实独立于状态标记：标记丢失后仍判已发且拒绝重投', async () => {
  clearState()
  const date = await todayOf()
  const webhook = `http://127.0.0.1:${port}/hook`
  const draft = path.join(tmp, `draft-receipt-${date}.md`)
  fs.writeFileSync(draft, '投递凭证回归正文\n', 'utf8')
  const send = () => execFileAsync(process.execPath, [
    path.join(ROOT, 'scripts/send.mjs'), '--text-file', draft, '--date', date, '--webhook', webhook,
  ], { encoding: 'utf8' }).then(({ stdout }) => JSON.parse(stdout.trim()))
  const first = await send()
  assert.equal(first.ok, true)
  assert.equal(first.delivered, true)
  assert.equal(first.marked, true)
  // 抹掉 state.json 里的标记，模拟「已投递但状态标记失败/丢失」——这正是原缺陷场景。
  fs.rmSync(path.join(stateDir, 'state.json'), { force: true })
  const snapshot = await (await call('state')).json()
  assert.equal(snapshot.sentToday, true)
  const second = await send()
  assert.equal(second.ok, false)
  assert.equal(second.reason, 'already-sent')
})

test('投递凭证串行化并发投递：pending 期间排队，定案后拒绝，force 才覆盖', async () => {
  clearState()
  const date = '2026-12-19'
  const first = await acquireDelivery(date)
  assert.equal(first.ok, true)
  // 第一份还 pending（POST 未定案）时，第二份不能拿到投递权，只能排队。
  const blocked = await Promise.race([
    acquireDelivery(date).then(() => 'acquired'),
    new Promise((resolve) => setTimeout(() => resolve('queued'), 120)),
  ])
  assert.equal(blocked, 'queued')
  finalizeDelivery(date, first.token)
  const afterDelivered = await acquireDelivery(date)
  assert.equal(afterDelivered.ok, false)
  assert.equal(afterDelivered.reason, 'already-sent')
  const forced = await acquireDelivery(date, { force: true })
  assert.equal(forced.ok, true)
  abortDelivery(date, forced.token)
})

test.after(() => {
  server.close()
  fs.rmSync(tmp, { recursive: true, force: true })
})
