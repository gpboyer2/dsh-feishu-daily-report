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
