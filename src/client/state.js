import { errorMessage } from '../../utils/error.js'
import { api } from './api.js'
import { initialData, runtimePatch } from './model.js'

/** 页面业务状态：初始化、权威状态刷新和本地编辑分开管理。 */
export function createUseReportState(React) {
  return function useReportState(busy) {
    const [data, setData] = React.useState(initialData)
    const [draftText, setDraftText] = React.useState('')
    const [draftDate, setDraftDateState] = React.useState(null)
    const [loaded, setLoaded] = React.useState(false)
    const [error, setError] = React.useState('')
    const [notice, setNotice] = React.useState('')
    const mounted = React.useRef(false)
    const initialized = React.useRef(false)
    const requestId = React.useRef(0)
    const configDirty = React.useRef(false)
    const draftDirty = React.useRef(false)
    const draftRevision = React.useRef(0)
    const draftDateRef = React.useRef(null)

    // 正文属于哪一天：发送与存草稿都带它，不用「当前日期」冒充文本来源日期。
    function setDraftDate(value) {
      draftDateRef.current = value
      setDraftDateState(value)
    }

    const refresh = React.useCallback(async ({ draft = false, signal } = {}) => {
      const id = ++requestId.current
      let revision = draftRevision.current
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
      // 业务日期变了：本地编辑属于上一天，立刻作废；重读成功前正文为空，发送按钮不可用。
      const stale = draftDateRef.current !== null && result.date !== draftDateRef.current
      if (stale) {
        if (draftDirty.current) setNotice(`日期已变为 ${result.date}，之前未发送的草稿编辑已作废`)
        draftDirty.current = false
        ++draftRevision.current
        revision = draftRevision.current
        setDraftText('')
        setDraftDate(null)
      }
      if (draft || stale || (result.draftReady && !draftDirty.current)) {
        const content = await api('/draft', { signal }).catch((failure) => {
          if (!current() || signal?.aborted) return null
          throw failure
        })
        if (!content || !current() || revision !== draftRevision.current) return
        setDraftText(content.text)
        draftDirty.current = false
        setDraftDate(content.date)
        setData((prev) => ({ ...prev, draftReady: content.ready }))
      } else if (!draftDirty.current) {
        setDraftText('')
        setDraftDate(result.date ?? null)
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
      setNotice('')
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
    return { data, patch, draftText, draftDate, editDraft, loaded, error, notice, refresh, applyRuntime, saved }
  }
}
