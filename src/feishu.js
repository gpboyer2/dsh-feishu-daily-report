import { isJsonObject, parseJsonObject, parseJsonResponse } from '../utils/json.js'
import { requestText } from '../utils/http.js'

/** 只负责纯文本投递与回执校验；同日幂等由发送脚本负责。 */
export async function postReportText(webhook, text) {
  const { response, text: bodyText } = await requestText(webhook, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: { msg_type: 'text', content: { text } },
    timeoutMs: 10000,
  })
  if (!response.ok) {
    const diagnostic = parseJsonResponse(bodyText, 200)
    const message = isJsonObject(diagnostic) ? (diagnostic.msg || diagnostic.StatusMessage || '') : ''
    throw new Error(`飞书 Webhook 返回失败：HTTP ${response.status}，msg=${message}`)
  }
  const payload = parseJsonObject(bodyText, '飞书回执')
  const code = payload.code ?? payload.StatusCode ?? payload.status
  if (!['number', 'string'].includes(typeof code) || String(code).trim() === '' || !Number.isFinite(Number(code))) {
    throw new Error('飞书回执缺少有效的状态码，无法确认发送成功')
  }
  if (Number(code) !== 0) {
    throw new Error(`飞书 Webhook 返回失败：HTTP ${response.status}，code=${code}，msg=${payload.msg || payload.StatusMessage || ''}`)
  }
  return { httpStatus: response.status, code: Number(code) }
}
