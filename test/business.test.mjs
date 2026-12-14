// 真实 React + 插件 Host 路由 + 真正的发送子进程 + 本地 Webhook；不接触生产配置。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { React, render, screen, waitFor, cleanup, userEvent } from './runtime.mjs'
import { createComponents } from '../src/client/page.js'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fdr-business-'))
const configPath = path.join(tmp, 'config.json')
const stateDir = path.join(tmp, 'state')
const received = []
const webhook = http.createServer((request, response) => {
  let body = ''
  request.on('data', (chunk) => { body += chunk })
  request.on('end', () => {
    received.push(JSON.parse(body))
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end('{"code":0,"msg":"ok"}')
  })
})
await new Promise((resolve) => webhook.listen(0, '127.0.0.1', resolve))
fs.writeFileSync(configPath, JSON.stringify({
  webhook: `http://127.0.0.1:${webhook.address().port}/hook`, prompt: '测试提示词', authors: [], repositories: [],
  schedule: { enabled: false, mode: 'daily', deadline: '17:00', timezone: 'Asia/Shanghai' },
}))
process.env.CC_DR_CONFIG = configPath
process.env.CC_DR_STATE_DIR = stateDir
process.env.NODE_USE_ENV_PROXY = '0'
const { apply } = await import('../index.js')
const { today } = await import('../src/draft.js')
const { readHostConfig } = await import('../src/config.js')
const { readState } = await import('../src/state.js')
const routes = new Map()
const dispose = []
const controller = {
  create: async () => ({ sessionId: 'integration-session' }), rename: async () => {},
  prompt: async () => {
    fs.mkdirSync(stateDir, { recursive: true })
    fs.writeFileSync(path.join(stateDir, `preview-${today(readHostConfig())}.md`), '集成测试生成的日报正文')
  },
}
apply({
  get: (name) => name === 'sessionController' ? controller : undefined,
  effect: (fn) => dispose.push(fn()),
  inject: (names, fn) => {
    assert.deepEqual(names, ['connection'], '技能文件已删除，不应再注入 skills')
    fn({ connection: { fetch: { register: (spec) => routes.set(spec.path, spec) } }, effect: (fn) => fn() })
  },
})

test.after(() => { cleanup(); for (const fn of dispose) fn?.(); webhook.close(); fs.rmSync(tmp, { recursive: true, force: true }) })

test('保存 → 预览 → 编辑存草稿 → 编辑发送 → 刷新状态 → 已发后测试连接全业务闭环', async (t) => {
  const nativeFetch = globalThis.fetch
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const route = routes.get(String(url))
    if (!route) return nativeFetch(url, init)
    calls.push({ path: String(url), init })
    return route.fetch(new Request('http://host' + url, init))
  })
  const user = userEvent.setup()
  const { Page } = createComponents(React)
  const { container } = render(React.createElement(React.StrictMode, null, React.createElement(Page)))
  const button = (name) => screen.getByRole('button', { name, exact: true })
  await waitFor(() => assert.equal(button('保存配置').disabled, false))
  const prompt = screen.getByRole('textbox', { name: '日报提示词' })
  await user.clear(prompt); await user.type(prompt, '按项目汇报业务成果')
  await user.click(button('保存配置'))
  await waitFor(() => assert.match(screen.getByRole('status').textContent, /配置已保存/))
  assert.equal(readHostConfig().prompt, '按项目汇报业务成果')
  await user.click(button('预览提交'))
  const preview = await screen.findByRole('textbox', { name: '日报预览' }, { timeout: 10000 })
  assert.equal(preview.value, '集成测试生成的日报正文')
  assert.equal(received.length, 0)
  await user.clear(preview); await user.type(preview, '编辑后的预览正文')
  await user.click(button('存为待确认草稿'))
  const draft = await screen.findByRole('textbox', { name: '待确认草稿' })
  await waitFor(() => assert.equal(draft.value, '编辑后的预览正文'))
  assert.match(container.querySelector('.fdr-next').textContent, /草稿已就绪/)
  await user.clear(draft); await user.type(draft, '最终编辑的日报正文')
  await user.click(button('发送这份草稿'))
  await waitFor(() => assert.match(screen.getByRole('status').textContent, /今日日报已发送，不会重复投递/), { timeout: 10000 })
  assert.equal(received.length, 1)
  assert.equal(received[0].card.elements[0].text.content, '最终编辑的日报正文')
  assert.equal(readState().sentDate, today(readHostConfig()))
  assert.match(container.querySelector('.fdr-next').textContent, /今日已发/)
  assert.equal(button('发送这份草稿').disabled, true)
  assert.equal(button('立即生成并发送').disabled, true)
  const mark = readState().sentDate
  await user.click(button('测试 Webhook'))
  await waitFor(() => assert.match(screen.getByRole('status').textContent, /测试消息已发出/), { timeout: 10000 })
  assert.equal(received.length, 2)
  assert.match(received[1].card.header.title.content, /连接测试/)
  assert.equal(readState().sentDate, mark)
  assert.ok(calls.filter((call) => call.path.endsWith('/state')).length >= 5)
  cleanup()
})
