import { toggleItem } from '../../utils/array.js'
import { api } from './api.js'
import { configBody, formatPreview, hasReportText } from './model.js'
import { createUseAction, createUseAutoSizeTextarea, createUseDatedValue, createUseDialog } from '../../utils/react.js'
import { createUseReportState } from './state.js'
import { createFields } from './components.js'

export function createComponents(React, options = {}) {
  const h = React.createElement
  const pickDirectory = typeof options.pickDirectory === 'function' ? options.pickDirectory : null
  const { Field, Button, RepositoryFields, ScheduleFields, DraftEditor, PreviewPanel, DraftChoiceDialog } = createFields(React)
  const useAction = createUseAction(React)
  const useAutoSizeTextarea = createUseAutoSizeTextarea(React)
  const useDatedValue = createUseDatedValue(React)
  const useDialog = createUseDialog(React)
  const useReportState = createUseReportState(React)

  function Page() {
    const { busy, status, setStatus, run } = useAction()
    const { data, patch, draftText, draftDate, editDraft, loaded, error, notice, refresh, applyRuntime, saved } = useReportState(busy)
    const preview = useDatedValue(data.date)
    const draftChoice = useDialog()
    const delivered = useDatedValue(data.date)
    const promptRef = useAutoSizeTextarea(data.prompt)
    const blocked = Boolean(busy) || !loaded

    // 投递成功即本地锁定发送按钮：即使服务端标记 sentDate 失败，回执的 delivered 也禁止再点出第二张卡。
    const sent = Boolean(data.sentToday) || (Boolean(delivered.value) && delivered.date === data.date)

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
        if (result?.result?.delivered && data.date) delivered.set(true, data.date)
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

    function showPreview(result) {
      preview.set(formatPreview(result), result.date ?? null)
    }

    function generatePreview() {
      return run('preview', () => api('/preview', { method: 'POST', body: {} }),
        '预览已生成（未发送），可以直接改', '正在收集提交并生成日报文案，约 20–60 秒…', showPreview)
    }

    function loadDraftPreview() {
      return run('preview-draft', async () => {
        if (hasReportText(draftText)) return { text: draftText, date: draftDate }
        const draft = await api('/draft')
        if (!draft.ready) throw new Error('今天还没有草稿')
        return { text: draft.text, date: draft.date }
      }, '已显示当天草稿（未发送），可以直接改', '正在读取当天草稿…', showPreview)
    }

    function previewContent() {
      if (data.draftReady) {
        draftChoice.show()
        return null
      }
      return generatePreview()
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

    function savePreviewAsDraft() {
      return mutate('preview-save', '/draft', { text: preview.value, date: preview.date }, '已存为待确认草稿', { draft: true })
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
          onToggle: (repo) => patch({ repositories: toggleItem(data.repositories, repo) }),
        }),
        h('div', { className: 'fdr-sep' }),
        h(ScheduleFields, { data, disabled: blocked, onChange: (next) => patch({ schedule: { ...data.schedule, ...next } }) }),
        h('div', { className: 'fdr-actions' },
          h(Button, { primary: true, disabled: blocked, onClick: save }, '保存配置'),
          h(Button, { disabled: blocked || !connected, onClick: () => run('test', () => api('/test', { method: 'POST', body: {} }), '测试消息已发出') }, '测试 Webhook'),
          h(Button, { disabled: blocked, onClick: previewContent }, '预览发送内容'),
          h(Button, { primary: true, disabled: blocked || !connected || sent || !preview.date || !hasReportText(preview.value), onClick: sendPreview }, '立即发送')
        ),
        (data.draftReady || draftText) ? h(DraftEditor, {
          text: draftText, disabled: blocked, sent, ready: Boolean(draftDate), onChange: editDraft, onReload: reloadDraft,
          onSend: () => mutate('draft-send', '/draft/send', { text: draftText, date: draftDate }, sendMessage('草稿已发送')),
        }) : null,
        (error || status || notice || !loaded) ? h('div', {
          className: 'fdr-hint', role: 'status',
          style: { color: error || /失败|作废/.test(status + notice) ? '#d92d20' : 'var(--dsw-alias-state-success-primary,#17803d)' },
        }, error || [status, notice].filter(Boolean).join('；') || '正在读取配置…') : null,
        preview.value !== null ? h(PreviewPanel, {
          text: preview.value, onChange: (text) => preview.set(text, preview.date), onSend: sendPreview, onSave: savePreviewAsDraft,
          disabled: blocked, sent, ready: Boolean(preview.date),
        }) : null,
        draftChoice.open ? h(DraftChoiceDialog, {
          onViewDraft: () => { draftChoice.hide(); loadDraftPreview() },
          onRegenerate: () => { draftChoice.hide(); generatePreview() },
          onCancel: draftChoice.hide,
        }) : null
      )
    )
  }
  return { Page }
}
