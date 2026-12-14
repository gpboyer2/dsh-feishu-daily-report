import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import * as legacyHooks from '../src/client/hooks.js'
import * as sharedHooks from '../utils/react.js'
import { assertField } from '../src/client/model.js'
import { assertResponseField } from '../utils/http.js'

let loaderModule = null
globalThis.window = {
  __ModuleLoader__: { load: (module) => { loaderModule = module } },
}
globalThis.document = {
  createElement: () => ({ setAttribute() {}, parentNode: null }),
  head: { appendChild() {} },
}

await import('../client.js')

test('工具层不依赖业务层或 React 包，所有公共模块按职责独立构建', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const entryPoints = fs.readdirSync(new URL('../utils/', import.meta.url)).filter((file) => file.endsWith('.js')).map((file) => 'utils/' + file)
  const result = await build({
    absWorkingDir: root, entryPoints, bundle: true, platform: 'node', format: 'esm',
    outdir: 'utils-check', write: false, metafile: true,
  })
  for (const input of Object.keys(result.metafile.inputs)) {
    assert.ok(input.startsWith('utils/'), `工具层出现反向或包依赖：${input}`)
  }
})

test('旧 hooks 和响应断言路径只是兼容转发，不保留重复实现', () => {
  assert.equal(legacyHooks.createUseAction, sharedHooks.createUseAction)
  assert.equal(legacyHooks.createUseAutoSizeTextarea, sharedHooks.createUseAutoSizeTextarea)
  assert.equal(assertField, assertResponseField)
})

test('checked-in client bundle matches modular sources', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const result = await build({
    absWorkingDir: root, entryPoints: ['src/client/index.js'], bundle: true,
    format: 'iife', platform: 'browser', target: 'es2020', charset: 'utf8',
    outfile: 'client.js', write: false, metafile: true,
  })
  assert.ok(Object.hasOwn(result.metafile.inputs, 'utils/react.js'))
  for (const input of Object.keys(result.metafile.inputs)) {
    assert.doesNotMatch(input, /(?:node_modules\/|utils\/(?:file|cli|process)\.js)/, '浏览器不能引入 Node 工具或打包宿主 React')
  }
  assert.equal(fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8'), result.outputFiles[0].text,
    '改动 src/client 或浏览器 utils 后应执行 npm run build')
})

test('registers client module with the expected id', () => {
  assert.ok(loaderModule, 'client module must be loaded')
  assert.equal(loaderModule.id, 'dsh-feishu-daily-report')
})

test('apply registers a compact settings section', () => {
  const sections = []
  const slots = {
    inject: (name, factory) => {
      assert.equal(name, 'settings.section')
      sections.push(factory())
    },
    register: (meta, component) => ({ meta, component }),
  }
  const ctx = { slots, effect: () => {} }
  const plugin = loaderModule.factory(() => ({ createElement: () => ({}) }))
  plugin.apply(ctx)

  assert.equal(sections.length, 1)
  assert.equal(sections[0].meta.id, 'feishu-daily-report')
  assert.equal(sections[0].meta.label(), '飞书日报')
  assert.equal(typeof sections[0].component, 'function')
})
