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
