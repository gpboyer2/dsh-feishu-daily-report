// 使用真实 React/ReactDOM 生命周期，测试最终构建产物，不再手工展开函数组件。
import test from 'node:test'
import assert from 'node:assert/strict'
import { React, render, renderHook, screen, waitFor, act, cleanup, userEvent, fixture, deferred, response } from './runtime.mjs'
import { createUseAction, createUseAutoRefresh, createUseDatedValue, createUseDialog } from '../utils/react.js'

window.__ModuleLoader__ = { load() {} }
await import('../client.js')
const { createComponents } = globalThis.__FEISHU_DAILY_REPORT_INTERNALS__
test.afterEach(cleanup)

const button = (name) => screen.getByRole('button', { name, exact: true })
async function page(options = {}) {
  const user = userEvent.setup()
  const { Page } = createComponents(React, options)
  const view = render(React.createElement(React.StrictMode, null, React.createElement(Page)))
  await waitFor(() => assert.equal(button('保存配置').disabled, false))
  return { user, ...view }
}

test('保存配置回填两个时间、Webhook 状态，并重新获取权威状态', async (t) => {
  const f = fixture(t)
  const { user, container } = await page()
  await user.clear(screen.getByRole('textbox', { name: '日报提示词' }))
  await user.type(screen.getByRole('textbox', { name: '日报提示词' }), '新的日报要求')
  await user.click(button('保存配置'))
  await waitFor(() => assert.match(screen.getByRole('status').textContent, /配置已保存/))
  assert.equal(screen.getByRole('textbox', { name: '日报提示词' }).value, '新的日报要求')
  assert.equal(screen.getByLabelText('机器人 Webhook').placeholder, 'masked-after-save')
  assert.doesNotMatch(container.querySelector('.fdr-next').textContent, /未安排/)
  assert.equal(f.calls.find((c) => c.path === '/config').body.prompt, '新的日报要求')
  assert.ok(f.calls.filter((c) => c.path === '/state').length >= 3)
})

test('已保存的 Webhook 原文回显在输入框，未保存编辑不被刷新覆盖，保存后仍回显', async (t) => {
  const f = fixture(t)
  const { user } = await page()
  const field = screen.getByLabelText('机器人 Webhook')
  assert.equal(field.value, f.state.webhook)
  assert.equal(field.type, 'text')
  await user.clear(field)
  await user.type(field, 'https://example.test/hook/new')
  const before = f.calls.filter((c) => c.path === '/state').length
  await act(async () => window.dispatchEvent(new window.Event('focus')))
  await waitFor(() => assert.equal(f.calls.filter((c) => c.path === '/state').length, before + 1))
  assert.equal(screen.getByLabelText('机器人 Webhook').value, 'https://example.test/hook/new')
  await user.click(button('保存配置'))
  await waitFor(() => assert.match(screen.getByRole('status').textContent, /配置已保存/))
  assert.equal(screen.getByLabelText('机器人 Webhook').value, 'https://example.test/hook/new')
})

test('保存成功但刷新失败，保留回执时间并提示不要重复提交', async (t) => {
  const f = fixture(t)
  const { user, container } = await page()
  f.handlers.set('GET /state', () => response({ error: '暂时不可用' }, 503))
  await user.click(button('保存配置'))
  await waitFor(() => assert.match(screen.getByRole('status').textContent, /配置已保存；状态刷新失败/))
  assert.match(screen.getByRole('status').textContent, /不要重复提交/)
  assert.doesNotMatch(container.querySelector('.fdr-next').textContent, /未安排/)
  assert.equal(button('保存配置').disabled, false)
})

test('关闭定时后 null 也完整回填，而不是保留旧时间', async (t) => {
  const f = fixture(t)
  f.state.nextRunAt = 1000; f.state.deadlineAt = 2000
  f.handlers.set('POST /config', () => {
    f.state.nextRunAt = null; f.state.deadlineAt = null; f.state.schedule.enabled = false
    return response({ ok: true, ...f.state })
  })
  const { user, container } = await page()
  await user.click(screen.getByRole('switch'))
  await user.click(button('保存配置'))
  await waitFor(() => assert.match(container.querySelector('.fdr-next').textContent, /未安排/))
})

test('投递成功但状态未标记时，仍锁定发送按钮并明确提示已发送', async (t) => {
  const f = fixture(t)
  f.setDraft('今天完成了日报。')
  // 回执 delivered 为真，但权威状态仍是 sentToday:false，模拟标记失败。
  f.handlers.set('POST /draft/send', () => response({
    ok: true, result: { ok: true, delivered: true, marked: false }, ...f.state,
  }))
  const { user } = await page()
  const draft = await screen.findByRole('textbox', { name: '待确认草稿' })
  await user.click(button('发送这份草稿'))
  await waitFor(() => assert.match(screen.getByRole('status').textContent, /今日日报已发送，不会重复投递/))
  assert.equal(button('发送这份草稿').disabled, true, '已投递必须禁用发送，不能再点出第二张卡')
  assert.equal(button('立即发送').disabled, true)
  assert.equal(f.calls.filter((c) => c.path === '/draft/send').length, 1, '只投递一次')
})

test('操作未完成时所有业务按钮与编辑禁用，直到状态刷新也完成', async (t) => {
  const f = fixture(t)
  const saving = deferred(), refreshing = deferred()
  f.handlers.set('POST /config', () => saving.promise)
  const { user } = await page()
  await user.click(button('保存配置'))
  assert.equal(button('测试 Webhook').disabled, true)
  assert.equal(button('预览发送内容').disabled, true)
  assert.equal(screen.getByRole('textbox', { name: '日报提示词' }).disabled, true)
  await user.click(button('测试 Webhook'))
  assert.equal(f.calls.some((c) => c.path === '/test'), false)
  f.handlers.set('GET /state', () => refreshing.promise)
  await act(async () => saving.resolve(response({ ok: true, ...f.state })))
  assert.equal(button('保存配置').disabled, true)
  await act(async () => refreshing.resolve(response(f.state)))
  assert.equal(button('保存配置').disabled, false)
})

test('ref 锁拒绝同一事件轮次的并行动作，被拒绝者不会清除在途 busy', async () => {
  const useAction = createUseAction(React)
  const { result } = renderHook(() => useAction())
  const pending = deferred()
  let first, second, called = 0
  act(() => {
    first = result.current.run('a', () => pending.promise, 'A 完成')
    second = result.current.run('b', () => { ++called }, 'B 完成')
  })
  assert.equal(await second, null)
  assert.equal(called, 0)
  assert.equal(result.current.busy, 'a')
  await act(async () => { pending.resolve({}); await first })
  assert.equal(result.current.busy, '')
  assert.equal(result.current.status, 'A 完成')
  await act(async () => result.current.run('b', () => { ++called }, 'B 完成'))
  assert.equal(called, 1)
})

test('动作异常释放锁且不调用成功回调；卸载后迟到动作没有业务回填', async () => {
  const useAction = createUseAction(React)
  const { result, unmount } = renderHook(() => useAction())
  let callbacks = 0
  await act(async () => result.current.run('fail', () => { throw new Error('失败原因') }, '', '', () => ++callbacks))
  assert.equal(result.current.busy, '')
  assert.match(result.current.status, /失败原因/)
  assert.equal(callbacks, 0)
  const d = deferred()
  let running
  act(() => { running = result.current.run('late', () => d.promise, '', '', () => ++callbacks) })
  unmount()
  await act(async () => { d.resolve({}); await running })
  assert.equal(callbacks, 0)
})

test('公共动作 hook 区分动作失败与后续刷新失败，兼容非 Error 异常', async () => {
  const useAction = createUseAction(React)
  const { result } = renderHook(() => useAction(), { wrapper: React.StrictMode })
  await act(async () => result.current.run('fail', () => { throw '直接失败' }))
  assert.equal(result.current.status, '失败：直接失败')
  assert.equal(result.current.busy, '')
  let received
  await act(async () => {
    received = await result.current.run('save', async () => ({ ok: true }), '已保存', '', () => { throw null })
  })
  assert.deepEqual(received, { ok: true })
  assert.match(result.current.status, /已保存；状态刷新失败：null.*不要重复提交/)
  assert.equal(result.current.busy, '')
})

test('dated value clears after the business date changes', () => {
  const useDatedValue = createUseDatedValue(React)
  const { result, rerender } = renderHook(({ date }) => useDatedValue(date), { initialProps: { date: '2026-12-14' } })
  act(() => result.current.set('body', '2026-12-14'))
  assert.equal(result.current.value, 'body')
  assert.equal(result.current.date, '2026-12-14')
  rerender({ date: '2026-12-15' })
  assert.equal(result.current.value, null)
  assert.equal(result.current.date, null)
})

test('dialog hook only owns visibility', () => {
  const useDialog = createUseDialog(React)
  const { result } = renderHook(() => useDialog())
  assert.equal(result.current.open, false)
  act(() => result.current.show())
  assert.equal(result.current.open, true)
  act(() => result.current.hide())
  assert.equal(result.current.open, false)
})

test('auto refresh fires on focus and aborts in-flight work on unmount', async () => {
  const useAutoRefresh = createUseAutoRefresh(React)
  const signals = []
  const refresh = async ({ signal }) => { signals.push(signal) }
  const { unmount } = renderHook(() => useAutoRefresh(refresh, { enabled: true, intervalMs: 0 }))
  await act(async () => { window.dispatchEvent(new window.Event('focus')); await Promise.resolve() })
  assert.equal(signals.length, 1)
  unmount()
  assert.equal(signals[0].aborted, true)
})

test('预览可编辑，发送编辑后的正文，随后显示今日已发', async (t) => {
  const f = fixture(t)
  const { user, container } = await page()
  await user.click(button('预览发送内容'))
  const editor = await screen.findByRole('textbox', { name: '日报预览' })
  assert.equal(editor.value, '今天完成了状态同步修复。')
  await user.clear(editor); await user.type(editor, '我改过的日报正文')
  await user.click(button('发送这份预览'))
  await waitFor(() => assert.match(container.querySelector('.fdr-next').textContent, /今日已发/))
  assert.equal(f.calls.find((c) => c.path === '/draft/send').body.text, '我改过的日报正文')
  assert.equal(button('发送这份预览').disabled, true)
})

test('预览存为草稿后刷新 draftReady 与正文，草稿发送后刷新 sentDate', async (t) => {
  const f = fixture(t)
  const { user, container } = await page()
  await user.click(button('预览发送内容'))
  await screen.findByRole('textbox', { name: '日报预览' })
  await user.click(button('存为待确认草稿'))
  const draft = await screen.findByRole('textbox', { name: '待确认草稿' })
  assert.equal(draft.value, '今天完成了状态同步修复。')
  assert.match(container.querySelector('.fdr-next').textContent, /草稿已就绪/)
  await user.clear(draft); await user.type(draft, '最终草稿')
  await user.click(button('发送这份草稿'))
  await waitFor(() => assert.match(container.querySelector('.fdr-next').textContent, /今日已发/))
  assert.equal(f.calls.find((c) => c.path === '/draft/send').body.text, '最终草稿')
})

test('当天已有草稿时点预览发送内容先弹窗，选看草稿显示本地草稿，不重新生成', async (t) => {
  const f = fixture(t); f.setDraft('当天定时草稿')
  const { user } = await page()
  const editor = await screen.findByRole('textbox', { name: '待确认草稿' })
  await user.clear(editor); await user.type(editor, '本地修改')
  await user.click(button('预览发送内容'))
  const dialog = await screen.findByRole('dialog', { name: '今天已有草稿' })
  assert.match(dialog.textContent, /看草稿/)
  await user.click(button('看草稿'))
  assert.equal((await screen.findByRole('textbox', { name: '日报预览' })).value, '本地修改')
  assert.equal(f.calls.some((c) => c.path === '/preview'), false)
  assert.equal(screen.queryByRole('dialog'), null)
})

test('当天已有草稿时选重新生成新的，会忽略草稿现场生成新预览', async (t) => {
  const f = fixture(t); f.setDraft('当天定时草稿')
  const { user } = await page()
  await screen.findByRole('textbox', { name: '待确认草稿' })
  await user.click(button('预览发送内容'))
  await screen.findByRole('dialog', { name: '今天已有草稿' })
  await user.click(button('重新生成新的'))
  const preview = await screen.findByRole('textbox', { name: '日报预览' })
  assert.equal(preview.value, '今天完成了状态同步修复。')
  assert.ok(f.calls.some((c) => c.path === '/preview' && c.method === 'POST'))
})

test('当天没有草稿时点预览发送内容直接生成最新预览', async (t) => {
  const f = fixture(t)
  const { user } = await page()
  await user.click(button('预览发送内容'))
  assert.equal((await screen.findByRole('textbox', { name: '日报预览' })).value, '今天完成了状态同步修复。')
  assert.equal(screen.queryByRole('dialog'), null)
  assert.ok(f.calls.some((c) => c.path === '/preview' && c.method === 'POST'))
})

test('空白草稿和空白预览不可发送，避免误用服务端旧内容', async (t) => {
  fixture(t).setDraft('旧草稿')
  const { user } = await page()
  await user.clear(await screen.findByRole('textbox', { name: '待确认草稿' }))
  assert.equal(button('发送这份草稿').disabled, true)
  await user.click(button('预览发送内容'))
  await user.click(button('看草稿'))
  await user.clear(await screen.findByRole('textbox', { name: '日报预览' }))
  assert.equal(button('发送这份预览').disabled, true)
  assert.equal(button('立即发送').disabled, true)
  assert.equal(button('存为待确认草稿').disabled, true)
})

test('后台刷新保持本地未保存配置与草稿，历史发送日期不会显示今日已发', async (t) => {
  const f = fixture(t); f.setDraft('原始草稿'); f.state.sentDate = '2026-12-13'
  const { user, container } = await page()
  const prompt = screen.getByRole('textbox', { name: '日报提示词' })
  await user.clear(prompt); await user.type(prompt, '未保存提示词')
  const draft = await screen.findByRole('textbox', { name: '待确认草稿' })
  await user.clear(draft); await user.type(draft, '未保存草稿')
  f.setDraft('后台新版本'); f.state.prompt = '服务端旧配置'
  const before = f.calls.filter((c) => c.path === '/state').length
  await act(async () => window.dispatchEvent(new window.Event('focus')))
  await waitFor(() => assert.equal(f.calls.filter((c) => c.path === '/state').length, before + 1))
  assert.equal(prompt.value, '未保存提示词')
  assert.equal(draft.value, '未保存草稿')
  assert.doesNotMatch(container.querySelector('.fdr-next').textContent, /今日已发/)
})

test('跨日后本地草稿编辑作废并提示，不会把昨天的内容发出去', async (t) => {
  const f = fixture(t); f.setDraft('昨天的草稿')
  const { user } = await page()
  const draft = await screen.findByRole('textbox', { name: '待确认草稿' })
  await user.clear(draft); await user.type(draft, '昨天改的正文')
  f.state.date = '2026-12-15'
  f.setDraft('今天的新草稿')
  await act(async () => window.dispatchEvent(new window.Event('focus')))
  await waitFor(() => assert.match(screen.getByRole('status').textContent, /草稿编辑已作废/))
  assert.equal((await screen.findByRole('textbox', { name: '待确认草稿' })).value, '今天的新草稿')
})

test('发送与存草稿都带上业务日期', async (t) => {
  const f = fixture(t); f.setDraft('当天草稿')
  const { user } = await page()
  await screen.findByRole('textbox', { name: '待确认草稿' })
  await user.click(button('发送这份草稿'))
  await waitFor(() => assert.match(screen.getByRole('status').textContent, /草稿已发送/))
  assert.equal(f.calls.find((c) => c.path === '/draft/send').body.date, '2026-12-14')
})

test('focus 刷新接收后台完成状态，不需要重新打开设置页', async (t) => {
  const f = fixture(t)
  const { container } = await page()
  f.state.sentToday = true; f.state.sentDate = '2026-12-14'
  await act(async () => window.dispatchEvent(new window.Event('focus')))
  await waitFor(() => assert.match(container.querySelector('.fdr-next').textContent, /今日已发/))
})

test('显式草稿重读受互斥保护，失败不清空当前正文', async (t) => {
  const f = fixture(t); f.setDraft('仍需保留的草稿')
  const { user } = await page()
  await screen.findByRole('textbox', { name: '待确认草稿' })
  f.handlers.set('GET /draft', () => response({ error: '读取失败' }, 500))
  await user.click(button('重新读取'))
  await waitFor(() => assert.match(screen.getByRole('status').textContent, /失败/))
  assert.equal(screen.getByRole('textbox', { name: '待确认草稿' }).value, '仍需保留的草稿')
  assert.equal(button('重新读取').disabled, false)
})

test('目录选择错误不被改写成取消，成功选择追加来源并立即保存', async (t) => {
  const f = fixture(t)
  let fail = true
  const { user } = await page({ pickDirectory: async () => { if (fail) throw new Error('目录服务失败'); return '/test/new-repo' } })
  await user.click(button('选择目录…'))
  await waitFor(() => assert.match(screen.getByRole('status').textContent, /失败：目录服务失败/))
  assert.equal(f.calls.some((c) => c.path === '/config'), false)
  fail = false
  await user.click(button('选择目录…'))
  await waitFor(() => assert.match(screen.getByRole('status').textContent, /已添加并保存/))
  assert.ok(screen.getByRole('checkbox', { name: 'new-repo' }).checked)
  const saved = f.calls.find((c) => c.path === '/config')
  assert.ok(saved.body.repositories.includes('/test/new-repo'))
})

test('提示词在真实 DOM ref 与 effect 中自动撑高，定时为 24 小时制', async (t) => {
  fixture(t)
  const { user, container } = await page()
  const prompt = screen.getByRole('textbox', { name: '日报提示词' })
  Object.defineProperty(prompt, 'scrollHeight', { configurable: true, value: 180 })
  await user.type(prompt, '追加内容')
  assert.equal(prompt.style.height, '180px')
  assert.equal(screen.getByLabelText('发送小时').value, '17')
  assert.equal(screen.getByLabelText('发送分钟').value, '00')
  await user.selectOptions(screen.getByLabelText('发送小时'), '09')
  assert.equal(screen.getByLabelText('发送小时').value, '09')
  assert.doesNotMatch(container.textContent, /提前量|2 小时/)
  assert.equal(container.querySelector('input[type="time"]'), null)
  const toggle = screen.getByRole('switch')
  await user.click(toggle)
  assert.equal(toggle.getAttribute('aria-checked'), 'false')
})

test('测试 Webhook 与立即发送保留反馈，必须先预览才能发送当前预览内容', async (t) => {
  const f = fixture(t)
  const { user } = await page()
  assert.equal(button('立即发送').disabled, true)
  await user.click(button('测试 Webhook'))
  await waitFor(() => assert.match(screen.getByRole('status').textContent, /测试消息已发出/))
  await user.click(button('预览发送内容'))
  await screen.findByRole('textbox', { name: '日报预览' })
  assert.equal(button('立即发送').disabled, false)
  await user.click(button('立即发送'))
  await waitFor(() => assert.match(screen.getByRole('status').textContent, /预览已发送/))
  assert.equal(f.calls.some((c) => c.path === '/now'), false)
  assert.equal(f.calls.find((c) => c.path === '/draft/send').body.text, '今天完成了状态同步修复。')
})

test('发送 busy 不显示已发送；already-sent 明确提示已发而不是本次发送成功', async (t) => {
  const f = fixture(t); f.setDraft('草稿')
  f.handlers.set('POST /draft/send', () => response({ ok: true, result: { ok: false, reason: 'busy' } }))
  const { user } = await page()
  await screen.findByRole('textbox', { name: '待确认草稿' })
  await user.click(button('发送这份草稿'))
  await waitFor(() => assert.match(screen.getByRole('status').textContent, /另一份日报正在发送/))
  f.handlers.set('POST /draft/send', () => response({ ok: true, result: { ok: false, reason: 'already-sent' } }))
  await user.click(button('发送这份草稿'))
  await waitFor(() => assert.match(screen.getByRole('status').textContent, /无需重复发送/))
})

test('迟到状态响应不能覆盖较新的状态，迟到草稿不能覆盖用户已编辑文本', async (t) => {
  const f = fixture(t); f.setDraft('初始草稿')
  const { container, user } = await page()
  await screen.findByRole('textbox', { name: '待确认草稿' })
  const old = deferred(), latest = deferred()
  let count = 0
  f.handlers.set('GET /state', () => (++count === 1 ? old.promise : latest.promise))
  await act(async () => window.dispatchEvent(new window.Event('focus')))
  await act(async () => window.dispatchEvent(new window.Event('focus')))
  await act(async () => latest.resolve(response({ ...f.state, sentToday: true, sentDate: '2026-12-14' })))
  await act(async () => old.resolve(response(f.state)))
  assert.match(container.querySelector('.fdr-next').textContent, /今日已发/)
  f.handlers.delete('GET /state')
  const slowDraft = deferred()
  f.handlers.set('GET /draft', () => slowDraft.promise)
  await act(async () => window.dispatchEvent(new window.Event('focus')))
  const draft = screen.getByRole('textbox', { name: '待确认草稿' })
  await user.clear(draft); await user.type(draft, '请求期间编辑')
  await act(async () => slowDraft.resolve(response({ ok: true, date: f.state.date, ready: true, text: '过时草稿' })))
  assert.equal(draft.value, '请求期间编辑')
  assert.equal(screen.queryByRole('status'), null, '迟到的草稿响应应被接受，不该报错')
})

test('跨日后重读草稿失败，旧正文不会带着今天的日期发出去', async (t) => {
  const f = fixture(t); f.setDraft('昨天的草稿')
  const { user } = await page()
  const draft = await screen.findByRole('textbox', { name: '待确认草稿' })
  await user.clear(draft); await user.type(draft, '昨天改的正文')
  f.state.date = '2026-12-15'
  f.handlers.set('GET /draft', () => response({ error: '读取失败' }, 500))
  await act(async () => window.dispatchEvent(new window.Event('focus')))
  await waitFor(() => assert.match(screen.getByRole('status').textContent, /失败/))
  assert.equal(screen.getByRole('textbox', { name: '待确认草稿' }).value, '', '重读失败不能留着昨天的正文')
  assert.equal(button('发送这份草稿').disabled, true)
  assert.equal(f.calls.some((c) => c.path === '/draft/send'), false)
})

test('日期未知时页面照常可用，草稿与预览都不可发送', async (t) => {
  const f = fixture(t); f.setDraft('当天草稿'); f.state.date = null
  const { user } = await page()
  await waitFor(() => assert.match(screen.getByRole('status').textContent, /格式错误/))
  assert.equal(button('保存配置').disabled, false, '配置动作不该被日期未知挡住')
  assert.equal(document.querySelector('textarea[aria-label="待确认草稿"]').value, '', '日期未知时不能留着可发送的正文')
  assert.equal(button('发送这份草稿').disabled, true)
  assert.equal(f.calls.some((c) => c.path === '/draft/send'), false)
})

test('卸载清理初始化请求、轮询及 focus 订阅，迟到响应不会复活页面', async (t) => {
  const f = fixture(t)
  const { unmount } = await page()
  const before = f.calls.length
  unmount()
  await act(async () => window.dispatchEvent(new window.Event('focus')))
  assert.equal(f.calls.length, before)
  const pending = deferred()
  f.handlers.set('GET /state', (body, init) => { assert.ok(init.signal); return pending.promise })
  const { Page } = createComponents(React)
  const view = render(React.createElement(Page))
  const last = f.calls.at(-1)
  view.unmount()
  assert.equal(last.init.signal.aborted, true)
  await act(async () => pending.resolve(response(f.state)))
  assert.equal(document.body.textContent, '')
})

test('异常初始状态不渲染崩溃或开放写入，允许重试恢复', async (t) => {
  const f = fixture(t)
  f.handlers.set('GET /state', () => response({ repositories: [] }))
  const { Page } = createComponents(React)
  const user = userEvent.setup()
  render(React.createElement(Page))
  await waitFor(() => assert.match(screen.getByRole('status').textContent, /读取配置失败.*格式错误/))
  assert.equal(button('保存配置').disabled, true)
  f.handlers.delete('GET /state')
  await act(async () => window.dispatchEvent(new window.Event('focus')))
  await waitFor(() => assert.equal(button('保存配置').disabled, false))
})
