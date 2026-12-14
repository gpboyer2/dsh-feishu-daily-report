/** 异常可以是 Error、对象或原始值；不在工具层决定业务文案和截断长度。 */
export function errorMessage(error) {
  return String(error?.message || error)
}

/** 子进程优先保留 stderr，便于定位实际执行错误。 */
export function errorDiagnostic(error) {
  return error?.stderr ? String(error.stderr) : errorMessage(error)
}
