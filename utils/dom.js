/** 先恢复自动高度再测量，输入与回填都能撑高，也能在删字后缩回。 */
export function resizeTextarea(element) {
  if (!element) return
  element.style.height = 'auto'
  element.style.height = element.scrollHeight + 'px'
}
