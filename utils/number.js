/** 数字判定：跨端校验共用一套口径。 */

/** 有限数字：排除 NaN、Infinity 与字符串数字。 */
export function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

/** 可空有限数字：null 表示未设置，其余必须是有限数字。 */
export function isFiniteNumberOrNull(value) {
  return value === null || isFiniteNumber(value)
}
