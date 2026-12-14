import { errorMessage } from '../../utils/error.js'
import { api } from './api.js'
import { initialData, runtimePatch } from './model.js'

/** 页面业务状态：初始化、权威状态刷新和本地编辑分开管理。 */
export function createUseReportState(React) {
  return function useReportState(busy) {
    const [data, setData] = React.useState(initialData)
    const [draftText, setDraftText] = React.useState('')
    const [loaded, setLoaded] = React.useState(false)
    const [error, setError] = React.useState('')
    const mounted = React.useRef(false)
    const initialized = React.useRef(false)
    const requestId = React.useRef(0)
    const configDirty = React.useRef(false)
    const draftDirty = React.useRef(false)
    const draftRevision = React.useRef(0)

    const refresh = React.useCallback(async ({ draft = false, signal } = {}) => {
      const id = ++requestId.current
      const revision = draftRevision.current
      const current = () => mounted.current && requestId.current === id
      const result = await api('/state', { signal }).catch((failure) => {
        if (!current() || signal?.aborted) return null
        throw failure
      })
      if (!result || !current()) return
      const hydrate = !initialized.current || !configDirty.current
      initialized.current = true
      setData((prev) => hydrate ? { ...result, webhook: prev.webhook } : { ...prev, ...runtimePatch(result) })
      setLoaded(true)
      setError('')
      if (draft || (result.draftReady && !draftDirty.current)) {
        const content = await api('/draft', { signal }).catch((failure) => {
          if (!current() || signal?.aborted) return null
          throw failure
        })
        if (!content || !current() || revision !== draftRevision.current) return
        setDraftText(content.text)
        draftDirty.current = false
        setData((prev) => ({ ...prev, draftReady: content.ready }))
      } else if (!draftDirty.current) {
        setDraftText('')
      }
    }, [])

    React.useEffect(() => {
      mounted.current = true
      const controller = new AbortController()
      refresh({ signal: controller.signal }).catch((failure) => {
        if (mounted.current && !controller.signal.aborted) setError('读取配置失败：' + errorMessage(failure))
      })
      return () => {
        mounted.current = false
        ++requestId.current
        controller.abort()
      }
    }, [refresh])

    // 后台会话与定时器不走页面动作；定期/回到页面时刷新，但绝不覆盖本地草稿编辑。
    React.useEffect(() => {
      if (!loaded || busy) return
      const controller = new AbortController()
      const update = () => refresh({ signal: controller.signal }).catch((failure) => {
        if (mounted.current && !controller.signal.aborted) setError('状态刷新失败：' + errorMessage(failure))
      })
      const timer = setInterval(update, 15000)
      if (typeof window !== 'undefined') window.addEventListener('focus', update)
      return () => {
        clearInterval(timer)
        controller.abort()
        if (typeof window !== 'undefined') window.removeEventListener('focus', update)
      }
    }, [loaded, busy, refresh])

    function patch(next) {
      configDirty.current = true
      setData((prev) => ({ ...prev, ...next }))
    }
    function editDraft(text) {
      draftDirty.current = true
      ++draftRevision.current
      setDraftText(text)
    }
    function applyRuntime(result) {
      if (!mounted.current) return
      ++requestId.current
      setData((prev) => ({ ...prev, ...runtimePatch(result) }))
    }
    function saved() {
      if (!mounted.current) return
      configDirty.current = false
      setData((prev) => ({ ...prev, webhook: '' }))
    }
    return { data, patch, draftText, editDraft, loaded, error, refresh, applyRuntime, saved }
  }
}
