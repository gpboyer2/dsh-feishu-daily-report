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

/** 对话框显隐：只保存开关，内容与确认动作由调用方决定。 */
export function createUseDialog(React) {
  return function useDialog() {
    const [open, setOpen] = React.useState(false)
    return { open, show: () => setOpen(true), hide: () => setOpen(false) }
  }
}

/** 带业务日期的本地值：业务日期切换后自动清空，昨天的内容不会带到今天。 */
export function createUseDatedValue(React) {
  return function useDatedValue(currentDate) {
    const [entry, setEntry] = React.useState({ value: null, date: null })
    React.useEffect(() => {
      if (entry.date && currentDate && entry.date !== currentDate) setEntry({ value: null, date: null })
    }, [currentDate, entry.date])
    function set(value, date) {
      setEntry({ value, date })
    }
    return { value: entry.value, date: entry.date, set }
  }
}

/** 回到页面与定时轮询共用一次刷新；开关变化或卸载时中止在途请求。 */
export function createUseAutoRefresh(React) {
  return function useAutoRefresh(refresh, { enabled = true, intervalMs = 0, onError } = {}) {
    const errorRef = React.useRef(onError)
    React.useEffect(() => { errorRef.current = onError }, [onError])
    React.useEffect(() => {
      if (!enabled) return undefined
      const controller = new AbortController()
      const update = () => refresh({ signal: controller.signal }).catch((failure) => {
        if (!controller.signal.aborted) errorRef.current?.(failure)
      })
      const timer = intervalMs ? setInterval(update, intervalMs) : null
      if (typeof window !== 'undefined') window.addEventListener('focus', update)
      return () => {
        if (timer) clearInterval(timer)
        controller.abort()
        if (typeof window !== 'undefined') window.removeEventListener('focus', update)
      }
    }, [enabled, intervalMs, refresh])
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
          if (current()) setStatus(message + '；状态刷新失败：' + errorMessage(error) + '。请刷新页面确认，不要重复提交')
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
