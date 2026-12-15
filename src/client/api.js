import { fetchJson, assertResponseField as assertField } from '../../utils/http.js'
import { isJsonObject } from '../../utils/json.js'
import { isBusinessDate } from '../../utils/time.js'
import { stateData, validateRuntime } from './model.js'

const API = '/api/feishu-daily-report'

/** 在边界拒绝伪成功；组件不负责猜测接口返回的形状。 */
export async function api(path, options = {}) {
  const result = await fetchJson(API + path, { ...options, timeoutMs: path === '/preview' ? 180000 : 30000 }).catch((error) => {
    if (error?.name === 'TimeoutError') throw new Error('请求超时，服务器可能已完成操作；请刷新页面确认，不要重复提交')
    throw error
  })
  if (path === '/state') return stateData(result)
  assertField(result.ok === true, `${path}.ok`)
  validateRuntime(result)
  const method = options.method || 'GET'
  if (path === '/preview' || (path === '/draft' && method === 'GET')) {
    assertField(typeof result.text === 'string', `${path}.text`)
    assertField(isBusinessDate(result.date), `${path}.date`)
    if (path === '/draft') assertField(typeof result.ready === 'boolean', 'draft.ready')
    if (path === '/preview' && method === 'GET') assertField(typeof result.ready === 'boolean', 'preview.ready')
  }
  if (path === '/config') {
    assertField(typeof result.webhookMasked === 'string', 'config.webhookMasked')
    assertField(Object.hasOwn(result, 'nextRunAt') && Object.hasOwn(result, 'deadlineAt'), 'config.schedule')
  }
  if (path === '/draft' && method === 'POST') assertField(Number.isInteger(result.chars) && result.chars >= 0, 'draft.chars')
  if (path === '/now') assertField(typeof result.sessionId === 'string' && result.sessionId.length > 0, 'now.sessionId')
  if (path === '/test') assertField(isJsonObject(result.result) && result.result.code === 0, 'test.result')
  if (path === '/draft/send') {
    assertField(isJsonObject(result.result) && typeof result.result.ok === 'boolean', 'draft/send.result')
    if (!result.result.ok && result.result.reason !== 'already-sent') {
      throw new Error(result.result.reason === 'busy' ? '另一份日报正在发送，请稍后重读状态' : '日报未发送：' + (result.result.reason || '未知原因'))
    }
  }
  return result
}
