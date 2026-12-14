import { isJsonObject, parseJsonObject, parseJsonResponse } from '../utils/json.js'

export function reportCard(title, text) {
  return {
    config: { wide_screen_mode: true },
    header: { title: { tag: 'plain_text', content: title }, template: 'blue' },
    elements: [
      { tag: 'div', text: { tag: 'lark_md', content: text } },
      { tag: 'hr' },
      { tag: 'note', elements: [{ tag: 'plain_text', content: '由 DSH 日报插件发送' }] },
    ],
  }
}

/** 只负责卡片投递与回执校验；同日幂等由发送脚本负责。 */
export async function postReportCard(webhook, title, text) {
  const response = await fetch(webhook, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ msg_type: 'interactive', card: reportCard(title, text) }),
    signal: AbortSignal.timeout(10000),
  })
  const bodyText = await response.text()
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
