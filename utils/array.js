/** 不改变原数组，便于 React 状态与其他列表复用。 */
export function toggleItem(items, item) {
  return items.includes(item) ? items.filter((value) => value !== item) : items.concat([item])
}

export function mergeUnique(items, extra) {
  return [...new Set([...items, ...extra])]
}

/** 按值移除且不改原数组；不在列表里时同样返回新数组。 */
export function removeItem(items, item) {
  return items.filter((value) => value !== item)
}

/** 字符串数组判定：数组且每一项都是字符串。 */
export function isStringArray(value) {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

/** 依次取第一个通过校验的值，全都不合格就用兜底；空值与缺失直接跳过。 */
export function firstValid(values, check, fallback) {
  for (const value of values) {
    if (value === undefined || value === null) continue
    try {
      check(value)
      return value
    } catch { /* 换下一个候选 */ }
  }
  return fallback
}
