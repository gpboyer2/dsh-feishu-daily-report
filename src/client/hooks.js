import { resizeTextarea } from '../../utils/dom.js'

export function createUseAutoSizeTextarea(React) {
  return function useAutoSizeTextarea(value) {
    const ref = React.useRef ? React.useRef(null) : { current: null }
    React.useEffect(() => resizeTextarea(ref.current), [value])
    return ref
  }
}

/** 统一操作中的状态、成功反馈和错误反馈，页面只传业务动作。 */
export function createUseAction(React) {
  return function useAction(patch) {
    const [busy, setBusy] = React.useState('')
    const [status, setStatus] = React.useState('')
    async function run(key, fn, okText, busyText) {
      setBusy(key)
      setStatus(busyText || '')
      try {
        const result = await fn()
        setStatus(okText || '完成')
        if (result && result.webhookMasked) patch({ webhookMasked: result.webhookMasked })
        if (result && result.nextRunAt !== undefined) patch({ nextRunAt: result.nextRunAt })
        return result
      } catch (error) {
        setStatus('失败：' + (error && error.message ? error.message : String(error)))
        return null
      } finally {
        setBusy('')
      }
    }
    return { busy, status, setStatus, run }
  }
}
