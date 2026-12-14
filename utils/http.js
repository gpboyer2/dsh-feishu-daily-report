import { isJsonObject, parseJsonObject, parseJsonResponse } from './json.js'

/** 传输层只保证 JSON 对象；业务字段由 API 层验证。 */
export async function fetchJson(url, options = {}) {
  const { timeoutMs, ...requestOptions } = options
  const init = { ...requestOptions, method: options.method || 'GET', headers: new Headers(options.headers) }
  if (timeoutMs !== undefined) {
    const timeout = AbortSignal.timeout(timeoutMs)
    init.signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
  }
  if (options.body !== undefined) {
    const body = JSON.stringify(options.body)
    if (body === undefined) throw new Error('请求体不能序列化为 JSON')
    init.headers.set('content-type', 'application/json')
    init.body = body
  } else {
    delete init.body
  }
  const response = await fetch(url, init)
  const text = await response.text()
  if (!response.ok) {
    const data = parseJsonResponse(text)
    const message = isJsonObject(data) && typeof data.error === 'string' && data.error.trim()
    throw new Error(message || ('HTTP ' + response.status))
  }
  return parseJsonObject(text)
}

/** 通用响应断言；字段名及其有效条件仍由各接口契约决定。 */
export function assertResponseField(valid, field) {
  if (!valid) throw new Error(`接口响应格式错误：${field}`)
}

export function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

/** 本插件的路由均接收对象，拒绝 null/数组/标量，避免业务代码意外解引用。 */
export async function readBody(request) {
  if (!request || typeof request.text !== 'function') return {}
  const text = await request.text()
  if (!text) return {}
  return parseJsonObject(text, '请求体')
}
