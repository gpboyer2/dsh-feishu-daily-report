import { JSDOM } from 'jsdom'
import React from 'react'

const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url: 'http://localhost/' })
for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'MutationObserver', 'Event', 'MouseEvent']) {
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: dom.window[name] })
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const rtl = await import('@testing-library/react/pure.js')
const { default: userEvent } = await import('@testing-library/user-event')
export { React, userEvent }
export const { render, renderHook, screen, waitFor, act, cleanup, fireEvent } = rtl

export function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

export function response(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
}

export function fixture(t) {
  const state = {
    date: '2026-12-14',
    webhook: 'https://example.test/hook/4f42fc70-a847-437c-a122-0565c41d359b',
    webhookSet: true, webhookMasked: 'masked', prompt: '按项目分组写日报',
    repositories: ['/test/repo'], authors: ['tester'],
    schedule: { enabled: true, mode: 'daily', deadline: '17:00', timezone: 'Asia/Shanghai' },
    nextRunAt: null, deadlineAt: null, draftReady: false, sentDate: null, sentToday: false,
  }
  const calls = []
  const handlers = new Map()
  let draft = ''
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const path = String(url).replace('/api/feishu-daily-report', '')
    const method = init.method || 'GET'
    const body = init.body === undefined ? undefined : JSON.parse(init.body)
    calls.push({ path, method, body, init })
    const handler = handlers.get(method + ' ' + path)
    if (handler) return handler(body, init)
    if (path === '/state') return response(state)
    if (path === '/config') {
      Object.assign(state, body, { webhookMasked: 'masked-after-save', webhookSet: true })
      state.nextRunAt = 1797237000000
      state.deadlineAt = 1797238800000
      return response({ ok: true, ...state })
    }
    if (path === '/draft' && method === 'GET') return response({ ok: true, date: state.date, text: draft, ready: Boolean(draft.trim()) })
    if (path === '/draft' && method === 'POST') {
      draft = body.text
      state.draftReady = Boolean(draft.trim())
      return response({ ok: true, date: state.date, chars: draft.length, ...state })
    }
    if (path === '/draft/send') {
      draft = body.text
      state.sentDate = '2026-12-14'; state.sentToday = true; state.draftReady = true
      return response({ ok: true, result: { ok: true }, ...state })
    }
    if (path === '/preview') return response({ ok: true, date: state.date, text: '今天完成了状态同步修复。', repositories: [] })
    if (path === '/now') return response({ ok: true, sessionId: 'session-test' })
    if (path === '/test') return response({ ok: true, result: { code: 0 } })
    return response({ error: 'not found' }, 404)
  })
  return { state, calls, handlers, setDraft: (text) => { draft = text; state.draftReady = Boolean(text.trim()) } }
}
