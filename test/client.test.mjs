import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

let loaderModule = null
globalThis.window = {
  __ModuleLoader__: { load: (module) => { loaderModule = module } },
}
globalThis.document = {
  createElement: () => ({ setAttribute() {}, parentNode: null }),
  head: { appendChild() {} },
}

await import('../client.js')

test('checked-in client bundle matches modular sources', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const result = await build({
    absWorkingDir: root, entryPoints: ['src/client/index.js'], bundle: true,
    format: 'iife', platform: 'browser', target: 'es2020', charset: 'utf8',
    outfile: 'client.js', write: false,
  })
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
