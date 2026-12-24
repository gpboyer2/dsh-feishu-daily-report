import { removeItem, toggleItem } from '../../utils/array.js'
import { api } from './api.js'
import { configBody, formatPreview, sendBlockedReason } from './model.js'
import { hasText, shortName } from '../../utils/string.js'
import { createUseAction, createUseAutoSizeTextarea, createUseDatedValue } from '../../utils/react.js'
import { createUseReportState } from './state.js'
import { createFields } from './components.js'

export function createComponents(React, options = {}) {
  const h = React.createElement
  const pickDirectory = typeof options.pickDirectory === 'function' ? options.pickDirectory : null
  const { Field, Button, RepositoryFields, ScheduleFields, PreviewDraftEditor } = createFields(React)
  const useAction = createUseAction(React)
  const useAutoSizeTextarea = createUseAutoSizeTextarea(React)
  const useDatedValue = createUseDatedValue(React)
  const useReportState = createUseReportState(React)

  function Page() {
    const { busy, status, setStatus, run } = useAction()
    const { data, patch, draftText, draftDate, loaded, error, notice, refresh, applyRuntime, saved } = useReportState(busy)
    const preview = useDatedValue(data.date)
    const delivered = useDatedValue(data.date)
    const promptRef = useAutoSizeTextarea(data.prompt)
    const blocked = Boolean(busy) || !loaded

    // 投递成功即本地锁定发送按钮：即使服务端标记 sentDate 失败，回执的 delivered 也禁止再点出第二张卡。
    const sent = Boolean(data.sentToday) || (Boolean(delivered.value) && delivered.date === data.date)

    function mutate(key, path, body, message, { config = false } = {}) {
      // 失败后也刷新一次：跨日被拒时页面立刻拿到新日期与作废的内容。
      return run(key, async () => {
        try {
          return await api(path, { method: 'POST', body })
        } catch (error) {
          await refresh().catch(() => {})
          throw error
        }
      }, message, '正在处理…', async (result) => {
        applyRuntime(result)
        if (result?.result?.delivered && data.date) delivered.set(true, data.date)
        if (config) saved()
        await refresh()
      })
    }

    // 所有配置写入共用一条保存路径：先更新本地配置，再落盘并刷新权威状态。
    function persistConfig(next, message) {
      patch({ repositories: next })
      return mutate('save', '/config', configBody({ ...data, repositories: next }), message, { config: true })
    }

    function save() {
      return persistConfig(data.repositories, '配置已保存')
    }

    function pickRepo() {
      if (!pickDirectory) {
        setStatus('当前环境不支持目录选择，请在 DSH 桌面端使用')
        return null
      }
      // 选完即存：pick 与 save 串成两次独立动作（动作锁在 pick 结算后才释放，不能嵌套）。
      return run('pick', pickDirectory, (picked) => !picked ? '已取消选择'
        : data.repositories.includes(picked) ? '这个目录已经在列表里了：' + picked : '',
      '正在打开目录选择…').then((picked) => {
        if (!picked || data.repositories.includes(picked)) return null
        return persistConfig(data.repositories.concat([picked]), '已添加并保存：' + picked)
      })
    }

    // 来源变更即落盘：取消勾选与移除都走同一条保存路径，重开弹窗不会读回旧配置。
    function toggleRepo(repo) {
      const next = toggleItem(data.repositories, repo)
      const verb = next.includes(repo) ? '已勾选并保存' : '已取消并保存'
      return persistConfig(next, verb + '：' + shortName(repo))
    }
    function removeRepo(repo) {
      return persistConfig(removeItem(data.repositories, repo), '已移除并保存：' + shortName(repo))
    }

    function showPreview(result) {
      preview.set(formatPreview(result), result.date ?? null)
    }

    function previewContent() {
      // 已有内容直接显示，缺失才现场生成；一个动作锁内完成。
      return run('preview-content', async () => {
        if (hasText(draftText)) return { text: draftText, date: draftDate, source: 'existing' }
        if (data.draftReady) {
          const draft = await api('/draft')
          if (draft.ready) return { text: draft.text, date: draft.date, source: 'existing' }
        }
        if (hasText(preview.value)) return { text: preview.value, date: preview.date, source: 'existing' }
        if (data.previewReady) {
          const existing = await api('/preview')
          if (existing.ready) return { text: existing.text, date: existing.date, source: 'existing' }
        }
        const generated = await api('/preview', { method: 'POST', body: {} })
        return { text: generated.text, date: generated.date, source: 'generated' }
      }, (result) => result.source === 'generated'
        ? '预览已生成（未发送），可以直接改'
        : '已显示当天已有内容（未发送），可以直接改',
      '正在收集提交并生成日报文案，约 20–60 秒…', showPreview)
    }

    // 投递回执明确告知已发送；sent 本地锁定按钮，用户不会再点出第二张卡。
    const sendMessage = (label) => (result) => {
      const outcome = result.result || {}
      if (outcome.reason === 'already-sent') return '今日日报已经发送，无需重复发送'
      if (outcome.delivered) return '今日日报已发送，不会重复投递'
      return label
    }
    function sendPreview() {
      return mutate('preview-send', '/draft/send', { text: preview.value, date: preview.date }, sendMessage('预览已发送'))
    }
    function discardPreview() {
      preview.set(null, null)
      setStatus('已弃用这份草稿，可以重新预览')
    }

    const connected = data.webhookSet
    return h('div', { className: 'fdr-page' },
      h('div', { className: 'fdr-head' },
        h('div', null,
          h('h2', { className: 'fdr-title' }, '飞书日报机器人'),
          h('p', { className: 'fdr-sub' }, '填一次 Webhook 和提示词，勾选仓库、选好时间；到点自动收集提交、组织日报并发送。')
        ),
        h('span', { className: 'fdr-badge ' + (connected ? 'fdr-badge-on' : 'fdr-badge-off') }, connected ? 'Webhook 已配置' : '未配置 Webhook')
      ),
      h('div', { className: 'fdr-card' },
        h(Field, { label: '机器人 Webhook', hint: '机器人配在哪就发到哪，无需选群' },
          h('input', {
            className: 'fdr-input', type: 'text', placeholder: data.webhookMasked || 'https://open.feishu.cn/open-apis/bot/v2/hook/…',
            value: data.webhook, disabled: blocked, 'aria-label': '机器人 Webhook', onChange: (event) => patch({ webhook: event.target.value }),
          })
        ),
        h(Field, { label: '日报提示词', hint: '决定日报怎么写' },
          h('textarea', {
            className: 'fdr-textarea fdr-prompt', ref: promptRef,
            placeholder: '例如：按项目分组，4 段以内，写清做了什么、解决了什么问题、带来什么价值',
            value: data.prompt, disabled: blocked, 'aria-label': '日报提示词', onChange: (event) => patch({ prompt: event.target.value }),
          })
        ),
        h('div', { className: 'fdr-sep' }),
        h(RepositoryFields, {
          repositories: data.repositories, candidates: data.defaultRepositories, onPick: pickRepo, picking: busy === 'pick', disabled: blocked,
          onToggle: toggleRepo, onRemove: removeRepo,
        }),
        h('div', { className: 'fdr-sep' }),
        h(ScheduleFields, { data, disabled: blocked, onChange: (next) => patch({ schedule: { ...data.schedule, ...next } }) }),
        h('div', { className: 'fdr-actions' },
          h(Button, { primary: true, disabled: blocked, onClick: save }, '保存配置'),
          h(Button, {
            disabled: blocked, reason: connected ? '' : '请先保存机器人 Webhook 再测试', onBlocked: setStatus,
            onClick: () => run('test', () => api('/test', { method: 'POST', body: {} }), '测试消息已发出'),
          }, '测试 Webhook'),
          h(Button, { disabled: blocked, onClick: previewContent }, '预览发送内容')
        ),
        (error || status || notice || !loaded) ? h('div', {
          className: 'fdr-hint', role: 'status',
          style: { color: error || /失败|作废/.test(status + notice) ? '#d92d20' : 'var(--dsw-alias-state-success-primary,#17803d)' },
        }, error || [status, notice].filter(Boolean).join('；') || '正在读取配置…') : null,
        preview.value !== null ? h(PreviewDraftEditor, {
          text: preview.value, onChange: (text) => preview.set(text, preview.date),
          onSend: sendPreview, onDiscard: discardPreview,
          disabled: blocked, onBlocked: setStatus,
          reason: sendBlockedReason({ sent, ready: Boolean(preview.date), text: preview.value }),
        }) : null
      )
    )
  }
  return { Page }
}
