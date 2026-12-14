import { resizeTextarea } from './dom.js'
import { errorMessage } from './error.js'

/** React 由宿主注入，工具不依赖 React 包或日报业务模块。 */
export function createUseAutoSizeTextarea(React) {
  return function useAutoSizeTextarea(value) {
    const ref = React.useRef(null)
    React.useEffect(() => resizeTextarea(ref.current), [value])
    return ref
  }
}

/** 同一页面共享状态的动作串行执行；ref 锁覆盖 React 尚未重绘的同一事件轮次。 */
export function createUseAction(React) {
  return function useAction() {
    const [busy, setBusy] = React.useState('')
    const [status, setStatus] = React.useState('')
    const active = React.useRef(null)
    const mounted = React.useRef(false)
    React.useEffect(() => {
      mounted.current = true
      return () => { mounted.current = false; active.current = null }
    }, [])
    async function run(key, fn, okText, busyText, onSuccess) {
      if (!mounted.current || active.current) return null
      const token = {}
      active.current = token
      const current = () => mounted.current && active.current === token
      setBusy(key)
      setStatus(busyText || '')
      try {
        const result = await fn()
        if (!current()) return null
        const message = typeof okText === 'function' ? okText(result) : (okText || '完成')
        try {
          if (onSuccess) await onSuccess(result)
        } catch (error) {
          if (current()) setStatus(message + '；状态刷新失败：' + errorMessage(error) + '。请重新读取状态，不要重复提交')
          return result
        }
        if (current()) setStatus(message)
        return result
      } catch (error) {
        if (current()) setStatus('失败：' + errorMessage(error))
        return null
      } finally {
        if (current()) { active.current = null; setBusy('') }
      }
    }
    return { busy, status, setStatus, run }
  }
}
