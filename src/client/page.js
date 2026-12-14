import { toggleItem } from '../../utils/array.js'
import { api } from './api.js'
import { initialData, configBody, formatPreview } from './model.js'
import { createUseAction, createUseAutoSizeTextarea } from './hooks.js'
import { createFields } from './components.js'

export function createComponents(React, options = {}) {
  const h = React.createElement
  const pickDirectory = typeof options.pickDirectory === 'function' ? options.pickDirectory : null
  const { Field, Button, RepositoryFields, ScheduleFields, DraftEditor, PreviewPanel } = createFields(React)
  const useAction = createUseAction(React)
  const useAutoSizeTextarea = createUseAutoSizeTextarea(React)

  function Page() {
    const [data, setData] = React.useState(initialData())
    const [preview, setPreview] = React.useState('')
    const [draftText, setDraftText] = React.useState('')
    function patch(next) { setData((prev) => ({ ...prev, ...next })) }
    const { busy, status, setStatus, run } = useAction(patch)
    const promptRef = useAutoSizeTextarea(data.prompt)

    React.useEffect(() => {
      api('/state').then((result) => {
        setData(result)
        if (result.draftReady) return api('/draft').then((draft) => setDraftText(draft.text || ''))
      }).catch((error) => setStatus('读取配置失败：' + error.message))
    }, [])

    function reloadDraft() {
      return api('/draft').then((result) => {
        setDraftText(result.text || '')
        patch({ draftReady: Boolean(result.ready) })
      }).catch((error) => setStatus('读取草稿失败：' + error.message))
    }

    function save() {
      return run('save', () => api('/config', { method: 'POST', body: configBody(data) }), '配置已保存')
    }

    function pickRepo() {
      if (!pickDirectory) {
        setStatus('当前环境不支持目录选择，请在 DSH 桌面端使用')
        return
      }
      return run('pick', () => pickDirectory(), '', '正在打开目录选择…').then((picked) => {
        if (!picked) { setStatus('已取消选择'); return }
        if (data.repositories.includes(picked)) {
          setStatus('这个目录已经在列表里了：' + picked)
          return
        }
        patch({ repositories: data.repositories.concat([picked]) })
        setStatus('已添加：' + picked + '（记得点「保存配置」）')
      })
    }

    function previewReport() {
      return run('preview', () => api('/preview', { method: 'POST', body: {} }),
        '预览已生成（未发送），可以直接改', '正在收集提交并生成日报文案，约 20–60 秒…').then((result) => {
        if (result) setPreview(formatPreview(result))
      })
    }

    function sendPreview() {
      return run('preview-send', () => api('/draft/send', { method: 'POST', body: { text: preview } }), '预览已发送')
    }

    function savePreviewAsDraft() {
      return run('preview-save', () => api('/draft', { method: 'POST', body: { text: preview } }), '已存为待确认草稿')
    }

    const connected = Boolean(data.webhookSet || data.webhook)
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
            value: data.webhook, onChange: (event) => patch({ webhook: event.target.value }),
          })
        ),
        h(Field, { label: '日报提示词', hint: '决定日报怎么写' },
          h('textarea', {
            className: 'fdr-textarea fdr-prompt', ref: promptRef,
            placeholder: '例如：按项目分组，4 段以内，写清做了什么、解决了什么问题、带来什么价值',
            value: data.prompt, onChange: (event) => patch({ prompt: event.target.value }),
          })
        ),
        h('div', { className: 'fdr-sep' }),
        h(RepositoryFields, {
          repositories: data.repositories, onPick: pickRepo, picking: busy === 'pick',
          onToggle: (repo) => patch({ repositories: toggleItem(data.repositories, repo) }),
        }),
        h('div', { className: 'fdr-sep' }),
        h(ScheduleFields, { data, onChange: (next) => patch({ schedule: { ...data.schedule, ...next } }) }),
        h('div', { className: 'fdr-actions' },
          h(Button, { primary: true, disabled: busy === 'save', onClick: save }, '保存配置'),
          h(Button, { disabled: busy === 'test', onClick: () => run('test', () => api('/test', { method: 'POST', body: {} }), '测试消息已发出') }, '测试 Webhook'),
          h(Button, { disabled: busy === 'preview', onClick: previewReport }, '预览提交'),
          h(Button, { primary: true, disabled: busy === 'now', onClick: () => run('now', () => api('/now', { method: 'POST', body: {} }), '已在后台新会话中生成并发送') }, '立即生成并发送')
        ),
        (data.draftReady || draftText) ? h(DraftEditor, {
          text: draftText, busy, onChange: setDraftText, onReload: reloadDraft,
          onSend: () => run('draft-send', () => api('/draft/send', { method: 'POST', body: { text: draftText } }), '草稿已发送'),
        }) : null,
        status ? h('div', { className: 'fdr-hint', style: { color: status.indexOf('失败') === 0 ? '#d92d20' : 'var(--dsw-alias-state-success-primary,#17803d)' } }, status) : null,
        preview ? h(PreviewPanel, {
          text: preview, onChange: setPreview, onSend: sendPreview, onSave: savePreviewAsDraft, busy,
        }) : null
      )
    )
  }
  return { Page }
}
