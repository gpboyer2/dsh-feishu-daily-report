/** 按白名单复制自有字段；保留 null/undefined/false/0，不修改输入或带入原型字段。 */
export function pickOwn(source, keys) {
  return Object.fromEntries(keys.filter((key) => Object.hasOwn(source, key)).map((key) => [key, source[key]]))
}
