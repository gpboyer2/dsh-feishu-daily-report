/** JSON 边界工具；宽容解析仅用于外部响应，不用于配置文件。 */
export function stringifyJson(value) {
  return JSON.stringify(value, null, 2) + '\n'
}

export function parseJsonResponse(text, rawLimit = 300) {
  try { return text ? JSON.parse(text) : {} } catch { return { raw: text.slice(0, rawLimit) } }
}
