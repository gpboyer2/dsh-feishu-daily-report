import { parseJsonResponse } from './json.js'

/** 浏览器 JSON 请求；不依赖插件地址，也不依赖 Node.js。 */
export async function fetchJson(url, options = {}) {
  const init = { method: options.method || 'GET', headers: {} }
  if (options.body) {
    init.headers['content-type'] = 'application/json'
    init.body = JSON.stringify(options.body)
  }
  const response = await fetch(url, init)
  const data = parseJsonResponse(await response.text())
  if (!response.ok) throw new Error(data.error || ('HTTP ' + response.status))
  return data
}

export function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

export async function readBody(request) {
  if (!request || typeof request.text !== 'function') return {}
  const text = await request.text()
  if (!text) return {}
  try { return JSON.parse(text) } catch { throw new Error('请求体不是合法的 JSON') }
}
