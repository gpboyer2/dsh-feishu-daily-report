/** 纯文本工具：转义、逐行顶格、非空判定、路径短名、截断与补零。不绑定业务字段或落盘路径。 */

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

/** 取路径式字符串的末段作短名：仓库路径与 URL 共用，浏览器侧不引入 Node 的 path。 */
export function shortName(text) {
  const parts = String(text ?? '').split(/[\\/]/).filter(Boolean)
  return parts.length ? parts[parts.length - 1] : ''
}

/** 按长度截断文本，只留前 max 个字符。 */
export function truncateText(text, max) {
  return String(text).slice(0, max)
}

/** 两位补零：日期时间格式化与时钟选项共用。 */
export function pad2(value) {
  return String(value).padStart(2, '0')
}
