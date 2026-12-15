/** 纯文本工具：转义、逐行顶格、非空判定。不绑定业务字段或落盘路径。 */

/** 按字面量拼进正则前转义元字符。 */
export function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 整段去首尾空白，再逐行去掉行首空白，让首行和其余行一样顶格。 */
export function stripLineIndent(text) {
  return String(text).trim().split(/\r?\n/).map((line) => line.replace(/^\s+/, '')).join('\n').trim()
}

/** 是否有非空白正文：非字符串与纯空白都算没有。 */
export function hasText(value) {
  return typeof value === 'string' && value.trim().length > 0
}
