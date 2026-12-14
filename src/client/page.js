import { toggleItem } from '../../utils/array.js'
import { api } from './api.js'
import { configBody, formatPreview } from './model.js'
import { createUseAction, createUseAutoSizeTextarea } from '../../utils/react.js'
import { createUseReportState } from './state.js'
import { createFields } from './components.js'

export function createComponents(React, options = {}) {
  const h = React.createElement
  const pickDirectory = typeof options.pickDirectory === 'function' ? options.pickDirectory : null
  const { Field, Button, RepositoryFields, ScheduleFields, DraftEditor, PreviewPanel } = createFields(React)
  const useAction = createUseAction(React)
  const useAutoSizeTextarea = createUseAutoSizeTextarea(React)
  const useReportState = createUseReportState(React)

  function Page() {
    const [preview, setPreview] = React.useState(null)
    const [previewDate, setPreviewDate] = React.useState(null)
    const [deliveredToday, setDeliveredToday] = React.useState(null)
    const { busy, status, setStatus, run } = useAction()
    const { data, patch, draftText, draftDate, editDraft, loaded, error, notice, refresh, applyRuntime, saved } = useReportState(busy)
    const promptRef = useAutoSizeTextarea(data.prompt)
    const blocked = Boolean(busy) || !loaded

    // 业务日期变了：预览文本属于上一天，直接作废；本地「已投递」标记也随新一天清空。
    React.useEffect(() => {
      if (previewDate && data.date && previewDate !== data.date) {
        setPreview(null)
        setPreviewDate(null)
      }
      if (deliveredToday && data.date && deliveredToday !== data.date) setDeliveredToday(null)
    }, [data.date, previewDate, deliveredToday])

    // 投递成功即本地锁定发送按钮：即使服务端标记 sentDate 失败，回执的 delivered 也禁止再点出第二张卡。
    const sent = Boolean(data.sentToday) || (Boolean(deliveredToday) && deliveredToday === data.date)

    function mutate(key, path, body, message, { draft = false, config = false } = {}) {
      // 失败后也刷新一次：跨日被拒时页面立刻拿到新日期与作废后的草稿。
      return run(key, async () => {
        try {
          return await api(path, { method: 'POST', body })
        } catch (error) {
          await refresh().catch(() => {})
          throw error
        }
      }, message, '正在处理…', async (result) => {
        applyRuntime(result)
        if (result?.result?.delivered && data.date) setDeliveredToday(data.date)
        if (config) saved()
        await refresh({ draft })
      })
    }

    function reloadDraft() {
      return run('draft-load', () => refresh({ draft: true }), '草稿已重新读取', '正在读取草稿…')
    }

    function save() {
      return mutate('save', '/config', configBody(data), '配置已保存', { config: true })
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
        const next = data.repositories.concat([picked])
        patch({ repositories: next })
        return mutate('save', '/config', configBody({ ...data, repositories: next }), '已添加并保存：' + picked, { config: true })
      })
    }

    function previewReport() {
      // 已有草稿优先使用本地编辑；没有则读取当天草稿，不重复生成。
      return run('preview', async () => {
        if (draftText.trim()) return { text: draftText, fromDraft: true, date: draftDate }
        const draft = await api('/draft')
        if (draft.ready) return { text: draft.text, fromDraft: true, date: draft.date }
        return api('/preview', { method: 'POST', body: {} })
      }, (result) => result.fromDraft ? '已显示当天生成的草稿（未发送），可以直接改' : '预览已生成（未发送），可以直接改',
      '正在收集提交并生成日报文案，约 20–60 秒…', (result) => {
        setPreview(formatPreview(result))
        setPreviewDate(result.date ?? null)
      })
    }

    // 投递回执明确告知已发送；sent 本地锁定按钮，用户不会再点出第二张卡。
    const sendMessage = (label) => (result) => {
      const outcome = result.result || {}
      if (outcome.reason === 'already-sent') return '今日日报已经发送，无需重复发送'
      if (outcome.delivered) return '今日日报已发送，不会重复投递'
      return label
    }
    function sendPreview() {
      return mutate('preview-send', '/draft/send', { text: preview, date: previewDate }, sendMessage('预览已发送'))
    }

    function savePreviewAsDraft() {
      return mutate('preview-save', '/draft', { text: preview, date: previewDate }, '已存为待确认草稿', { draft: true })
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
            className: 'fdr-input', type: 'password', placeholder: data.webhookMasked || 'https://open.feishu.cn/open-apis/bot/v2/hook/…',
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
          onToggle: (repo) => patch({ repositories: toggleItem(data.repositories, repo) }),
        }),
        h('div', { className: 'fdr-sep' }),
        h(ScheduleFields, { data, disabled: blocked, onChange: (next) => patch({ schedule: { ...data.schedule, ...next } }) }),
        h('div', { className: 'fdr-actions' },
          h(Button, { primary: true, disabled: blocked, onClick: save }, '保存配置'),
          h(Button, { disabled: blocked || !connected, onClick: () => run('test', () => api('/test', { method: 'POST', body: {} }), '测试消息已发出') }, '测试 Webhook'),
          h(Button, { disabled: blocked, onClick: previewReport }, '预览提交'),
          h(Button, { primary: true, disabled: blocked || !connected || sent, onClick: () => mutate('now', '/now', {}, '已在后台新会话中生成并发送') }, '立即生成并发送'),
          h(Button, { disabled: Boolean(busy), onClick: () => run('state-load', () => refresh(), '状态已重新读取', '正在读取状态…') }, '重新读取状态')
        ),
        (data.draftReady || draftText) ? h(DraftEditor, {
          text: draftText, disabled: blocked, sent, ready: Boolean(draftDate), onChange: editDraft, onReload: reloadDraft,
          onSend: () => mutate('draft-send', '/draft/send', { text: draftText, date: draftDate }, sendMessage('草稿已发送')),
        }) : null,
        (error || status || notice || !loaded) ? h('div', {
          className: 'fdr-hint', role: 'status',
          style: { color: error || /失败|作废/.test(status + notice) ? '#d92d20' : 'var(--dsw-alias-state-success-primary,#17803d)' },
        }, error || [status, notice].filter(Boolean).join('；') || '正在读取配置…') : null,
        preview !== null ? h(PreviewPanel, {
          text: preview, onChange: setPreview, onSend: sendPreview, onSave: savePreviewAsDraft, disabled: blocked, sent, ready: Boolean(previewDate),
        }) : null
      )
    )
  }
  return { Page }
}
