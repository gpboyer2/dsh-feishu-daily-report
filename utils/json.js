/** JSON 边界工具；宽容解析只用于诊断，不得作为操作成功的依据。 */
import { truncateText } from './string.js'

export function isJsonObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function parseJsonObject(text, label = '响应') {
  let value
  try { value = JSON.parse(text) } catch { throw new Error(`${label}不是合法的 JSON`) }
  if (!isJsonObject(value)) throw new Error(`${label}必须是 JSON 对象`)
  return value
}

export function stringifyJson(value) {
  return JSON.stringify(value, null, 2) + '\n'
}

export function parseJsonResponse(text, rawLimit = 300) {
  try { return text ? JSON.parse(text) : {} } catch { return { raw: truncateText(text, rawLimit) } }
}
