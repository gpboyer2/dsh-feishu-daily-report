import test from 'node:test'
import assert from 'node:assert/strict'
import { api } from '../src/client/api.js'
import { initialData, runtimePatch } from '../src/client/model.js'

function state() {
  return { ...initialData(), date: '2026-12-14', webhookSet: true, schedule: { enabled: true, mode: 'daily', deadline: '17:00' } }
}

test('状态 API 验证数组、嵌套 schedule 和运行字段，不把不完整对象交给组件', async (t) => {
  const stub = t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(state())))
  for (const patch of [
    { repositories: null }, { repositories: [{}] }, { authors: 'name' }, { prompt: null },
    { schedule: null }, { schedule: [] }, { schedule: {} }, { schedule: { enabled: 'true', mode: 'daily' } },
    { webhookSet: 1 }, { webhook: 1 }, { draftReady: 'true' }, { sentToday: 'false' }, { nextRunAt: 'tomorrow' }, { deadlineAt: {} },
    { date: '2026-13-45' }, { date: 20261214 },
    { schedule: { enabled: true, mode: 'daily', deadline: '24:00' } },
    { schedule: { enabled: true, mode: 'daily', timezone: 'Invalid/Zone' } },
  ]) {
    await t.test(JSON.stringify(patch), async () => {
      stub.mock.mockImplementation(async () => new Response(JSON.stringify({ ...state(), ...patch })))
      await assert.rejects(api('/state'), /接口响应格式错误/)
    })
  }
  // 日期未知（老服务端或回执未带）不算格式错误：页面照常可用，只禁用草稿与预览的写入动作。
  stub.mock.mockImplementation(async () => new Response(JSON.stringify({ ...state(), date: null })))
  assert.equal((await api('/state')).date, null)
  stub.mock.mockImplementation(async () => new Response(JSON.stringify({ ...state(), webhook: 'https://example.test/hook/abcdef' })))
  const normalized = await api('/state')
  assert.equal(normalized.webhook, 'https://example.test/hook/abcdef')
  assert.equal(normalized.deadlineAt, null)
  assert.equal(normalized.date, '2026-12-14')
  assert.equal(normalized.schedule.timezone, 'Asia/Shanghai')
})

test('动作 API 拒绝缺少成功标志、无效草稿/预览正文和未确认发送结果', async (t) => {
  const stub = t.mock.method(globalThis, 'fetch', async () => new Response('{}'))
  const cases = [
    ['/config', 'POST', {}], ['/config', 'POST', { ok: true }],
    ['/preview', 'POST', { ok: true, text: {} }], ['/preview', 'POST', { ok: true, text: '正文' }],
    ['/draft', 'GET', { ok: true, text: '', ready: 'false' }], ['/draft', 'GET', { ok: true, text: '', ready: true }],
    ['/draft', 'POST', { ok: true }], ['/test', 'POST', { ok: true }], ['/now', 'POST', { ok: true }],
    ['/draft/send', 'POST', { ok: true, result: null }], ['/draft/send', 'POST', { ok: true, result: {} }],
  ]
  for (const [path, method, result] of cases) {
    await t.test(path + JSON.stringify(result), async () => {
      stub.mock.mockImplementation(async () => new Response(JSON.stringify(result)))
      await assert.rejects(api(path, { method }), /接口响应格式错误/)
    })
  }
})

test('请求超时或取消可控退出，不把可能已完成的写操作引导成重试', async (t) => {
  const controller = new AbortController()
  controller.abort(new DOMException('timed out', 'TimeoutError'))
  t.mock.method(AbortSignal, 'timeout', () => controller.signal)
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.signal.aborted, true)
    throw init.signal.reason
  })
  await assert.rejects(api('/config', { method: 'POST', body: {} }), /请求超时.*不要重复提交/)
})

test('运行字段回填包括 falsy 值，不修改配置和草稿正文', () => {
  assert.deepEqual(runtimePatch({ webhookMasked: '', webhookSet: false, nextRunAt: null, deadlineAt: null, sentToday: false, draftReady: false, sentDate: null, prompt: 'overwrite', schedule: {}, text: 'overwrite' }), {
    webhookMasked: '', webhookSet: false, nextRunAt: null, deadlineAt: null, sentToday: false, draftReady: false, sentDate: null,
  })
})
