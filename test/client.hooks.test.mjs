// 回归测试：设置页按钮必须真的能触发状态变化。
// 背景：曾把 useState 的 setter 取成 state 值本身（var setBusy = busy[0]），
// 于是每个按钮的 onClick 在 setBusy(...) 处抛 TypeError，页面静默无反馈。
import test from 'node:test'
import assert from 'node:assert/strict'

let loaderModule = null
globalThis.window = {
  __ModuleLoader__: { load: (module) => { loaderModule = module } },
}
globalThis.document = {
  createElement: () => ({ setAttribute() {}, parentNode: null }),
  head: { appendChild() {} },
}

await import('../client.js')

const internals = globalThis.__FEISHU_DAILY_REPORT_INTERNALS__
assert.ok(internals && typeof internals.createComponents === 'function')

let nextPickedPath = '/Users/peng/Desktop/Project/picked-repo'
const pickDirectory = () => Promise.resolve(nextPickedPath)

// —— 极简 React 运行时：只实现本插件用到的 useState / useEffect / createElement ——
function createMiniReact() {
  const hooks = []
  let cursor = 0
  let dirty = false
  const pendingEffects = []

  const React = {
    createElement(type, props, ...children) {
      // 展开抽出的无状态组件，继续验证真实 DOM 按钮而非工厂节点。
      if (typeof type === 'function') return type({ ...props, children: children.flat(Infinity) })
      const node = { type, props: props || {}, children: children.flat(Infinity) }
      // 模拟 React 的 ref：把节点挂到 ref.current，方便断言自动高度逻辑
      if (props && props.ref && typeof props.ref === 'object') props.ref.current = node
      if (type === 'textarea') {
        node.style = {}
        node.scrollHeight = 120
      }
      return node
    },
    useState(initial) {
      const index = cursor++
      if (!(index in hooks)) hooks[index] = initial
      const set = (value) => {
        const next = typeof value === 'function' ? value(hooks[index]) : value
        if (!Object.is(next, hooks[index])) {
          hooks[index] = next
          dirty = true
        }
      }
      return [hooks[index], set]
    },
    useEffect(fn, deps) {
      const index = cursor++
      const prev = hooks[index]
      const changed = !prev
        || !deps
        || !prev.deps
        || deps.length !== prev.deps.length
        || deps.some((value, i) => value !== prev.deps[i])
      if (changed) {
        hooks[index] = { deps: deps || [] }
        pendingEffects.push(fn)
      }
    },
    useRef(initial) {
      const index = cursor++
      if (!(index in hooks)) hooks[index] = { current: initial }
      return hooks[index]
    },
  }

  function render(Component) {
    cursor = 0
    dirty = false
    const tree = Component()
    const effects = pendingEffects.splice(0)
    for (const effect of effects) effect()
    return tree
  }

  return { React, render, isDirty: () => dirty }
}

function textOf(node) {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  return (node.children || []).map(textOf).join('')
}

function walk(node, visit) {
  if (!node || typeof node !== 'object') return
  visit(node)
  for (const child of node.children || []) walk(child, visit)
}

function find(tree, predicate) {
  let found = null
  walk(tree, (node) => { if (!found && predicate(node)) found = node })
  return found
}

function buttonByText(tree, label) {
  return find(tree, (node) => node.type === 'button' && textOf(node).trim() === label)
}

const STATE = {
  webhook: '',
  webhookSet: true,
  webhookMasked: 'https://open.feishu.cn/open-apis/bot/v2/hook/masked',
  prompt: '按项目分组写日报',
  repositories: ['/Users/peng/Desktop/Project/software-factory'],
  authors: ['qingguipeng'],
  schedule: { enabled: true, mode: 'daily', deadline: '17:00', askAheadMinutes: 30 },
  nextRunAt: null,
  deadlineAt: null,
  draftReady: false,
  sentDate: null,
}

const calls = []

function jsonResponse(data, status = 200) {
  return {
    ok: status < 400,
    status,
    text: async () => JSON.stringify(data),
  }
}

globalThis.fetch = async (url, init) => {
  const path = String(url).replace('/api/feishu-daily-report', '')
  calls.push({ path, method: (init && init.method) || 'GET', body: init && init.body })
  if (path === '/state') return jsonResponse(STATE)
  if (path === '/config') return jsonResponse({ ok: true, webhookMasked: 'masked-after-save', nextRunAt: null })
  if (path === '/test') return jsonResponse({ ok: true })
  if (path === '/preview') return jsonResponse({ ok: true, text: '今天补齐了预览接口，现在能看到会发出去的日报正文。', repositories: [{ name: 'software-factory', commits: [1, 2] }] })
  if (path === '/now') return jsonResponse({ ok: true })
  if (path === '/draft') return jsonResponse({ ready: false, text: '' })
  if (path === '/draft/send') return jsonResponse({ ok: true, result: { ok: true } })
  return jsonResponse({ error: 'not found' }, 404)
}

async function settle(render, Component, rounds = 12) {
  let tree = null
  for (let i = 0; i < rounds; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
    tree = render(Component)
  }
  return tree
}

test('点击「保存配置」有状态反馈，且真的发出 POST /config', async () => {
  calls.length = 0
  const mini = createMiniReact()
  const { Page } = internals.createComponents(mini.React, { pickDirectory })
  const renderPage = () => mini.render(Page)

  let tree = await settle(renderPage, Page)
  assert.match(textOf(tree), /Webhook 已配置/)

  const save = buttonByText(tree, '保存配置')
  assert.ok(save, '应渲染出「保存配置」按钮')
  assert.doesNotThrow(() => save.props.onClick(), 'onClick 不应抛 TypeError')

  tree = await settle(renderPage, Page)
  assert.match(textOf(tree), /配置已保存/, '点击后应出现成功反馈')
  assert.ok(calls.some((c) => c.path === '/config' && c.method === 'POST'), '应发出 POST /config')
})

test('点击「测试 Webhook」有状态反馈', async () => {
  calls.length = 0
  const mini = createMiniReact()
  const { Page } = internals.createComponents(mini.React, { pickDirectory })
  const renderPage = () => mini.render(Page)

  let tree = await settle(renderPage, Page)
  const button = buttonByText(tree, '测试 Webhook')
  assert.ok(button)
  assert.doesNotThrow(() => button.props.onClick())

  tree = await settle(renderPage, Page)
  assert.match(textOf(tree), /测试消息已发出/)
  assert.ok(calls.some((c) => c.path === '/test' && c.method === 'POST'))
})

test('点击「预览提交」得到可编辑的日报正文，不含提交条数统计', async () => {
  calls.length = 0
  const mini = createMiniReact()
  const { Page } = internals.createComponents(mini.React, { pickDirectory })
  const renderPage = () => mini.render(Page)

  let tree = await settle(renderPage, Page)
  const button = buttonByText(tree, '预览提交')
  assert.ok(button)
  assert.doesNotThrow(() => button.props.onClick())

  tree = await settle(renderPage, Page)
  const editor = find(tree, (node) => node.type === 'textarea' && node.props && String(node.props.className).includes('fdr-draft-text'))
  assert.ok(editor, '预览应是可编辑的文本框')
  assert.match(editor.props.value, /今天补齐了预览接口/, '文本框里应是日报正文')
  assert.doesNotMatch(editor.props.value, /software-factory：2 条/, '预览里不应出现提交条数统计')
  assert.doesNotMatch(editor.props.value, /——/, '预览里不应出现分隔线')
  assert.doesNotThrow(() => editor.props.onChange({ target: { value: '我改过的日报正文' } }))

  tree = await settle(renderPage, Page)
  const send = buttonByText(tree, '发送这份预览')
  assert.ok(send, '应有发送预览按钮')
  assert.doesNotThrow(() => send.props.onClick())

  tree = await settle(renderPage, Page)
  const sent = calls.find((call) => call.path === '/draft/send')
  assert.ok(sent, '应发出 /draft/send')
  assert.match(String(sent.body), /我改过的日报正文/, '发送的应是编辑后的文本')
})

test('日报提示词框自动撑高，不出现滚动条', () => {
  const mini = createMiniReact()
  const { Page } = internals.createComponents(mini.React, { pickDirectory })
  const tree = mini.render(Page)
  const ta = find(tree, (node) => node.type === 'textarea' && String(node.props.className).includes('fdr-prompt'))
  assert.ok(ta, '提示词框应带 fdr-prompt 类')
  assert.equal(ta.style.height, '120px', '高度应等于内容高度，不出现滚动条')
})

test('定时开关可切换 aria-checked', async () => {
  const mini = createMiniReact()
  const { Page } = internals.createComponents(mini.React, { pickDirectory })
  const renderPage = () => mini.render(Page)

  let tree = await settle(renderPage, Page)
  const toggle = find(tree, (node) => node.type === 'button' && node.props && node.props.role === 'switch')
  assert.ok(toggle, '应渲染出定时开关')
  assert.equal(toggle.props['aria-checked'], 'true', '默认定时发送应已开启')
  assert.doesNotThrow(() => toggle.props.onClick())

  tree = await settle(renderPage, Page)
  const after = find(tree, (node) => node.type === 'button' && node.props && node.props.role === 'switch')
  assert.equal(after.props['aria-checked'], 'false', '再点一次应关闭')
})

test('点「选择目录」直接把绝对路径加进来源列表，没有手输框', async () => {
  const mini = createMiniReact()
  nextPickedPath = '/Users/peng/Desktop/Project/other-repo'
  const { Page } = internals.createComponents(mini.React, { pickDirectory })
  const renderPage = () => mini.render(Page)

  let tree = await settle(renderPage, Page)
  const manual = find(tree, (node) => node.type === 'input' && node.props && node.props.placeholder === '追加其它本地仓库绝对路径')
  assert.equal(manual, null, '不应再有手输路径的输入框')

  const pick = buttonByText(tree, '选择目录…')
  assert.ok(pick, '应有选择目录按钮')
  assert.doesNotThrow(() => pick.props.onClick())

  tree = await settle(renderPage, Page)
  assert.match(textOf(tree), /other-repo/, '选中的目录应出现在 chip 列表')
  assert.match(textOf(tree), /已添加：\/Users\/peng\/Desktop\/Project\/other-repo/, '应提示已添加的绝对路径')
})

test('点击「立即生成并发送」有状态反馈', async () => {
  const mini = createMiniReact()
  const { Page } = internals.createComponents(mini.React, { pickDirectory })
  const renderPage = () => mini.render(Page)

  let tree = await settle(renderPage, Page)
  const button = buttonByText(tree, '立即生成并发送')
  assert.ok(button)
  assert.doesNotThrow(() => button.props.onClick())

  tree = await settle(renderPage, Page)
  assert.match(textOf(tree), /已在后台新会话中生成并发送/)
})
