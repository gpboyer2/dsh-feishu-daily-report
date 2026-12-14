/** 不改变原数组，便于 React 状态与其他列表复用。 */
export function toggleItem(items, item) {
  return items.includes(item) ? items.filter((value) => value !== item) : items.concat([item])
}

export function mergeUnique(items, extra) {
  return items.concat(extra.filter((item) => !items.includes(item)))
}
