import { parseJsonResponse } from '../utils/json.js'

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
  const bodyText = await response.text().catch(() => '')
  const payload = parseJsonResponse(bodyText, 200)
  const code = payload.code ?? payload.StatusCode ?? payload.status ?? 0
  if (!response.ok || Number(code) !== 0) {
    throw new Error(`飞书 Webhook 返回失败：HTTP ${response.status}，code=${code}，msg=${payload.msg || payload.StatusMessage || payload.raw || ''}`)
  }
  return { httpStatus: response.status, code: Number(code) }
}
