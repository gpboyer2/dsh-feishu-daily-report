import { formatTime } from '../../utils/time.js'
import { mergeUnique } from '../../utils/array.js'
import { DEFAULT_REPOS } from './model.js'

/** 在工厂里绑定宿主 React；组件不持有业务状态，通过 props 组合。 */
export function createFields(React) {
  const h = React.createElement

  function Field(props) {
    return h('div', null,
      h('div', { className: 'fdr-label' }, props.label, props.hint ? h('span', { className: 'fdr-hint' }, props.hint) : null),
      props.children
    )
  }

  function Button(props) {
    return h('button', {
      type: 'button', className: 'fdr-btn ' + (props.primary ? 'fdr-btn-primary' : 'fdr-btn-ghost'),
      disabled: props.disabled, onClick: props.onClick,
    }, props.children)
  }

  function RepositoryFields({ repositories, onToggle, onPick, picking }) {
    return h(React.Fragment, null,
      h('div', { className: 'fdr-label' }, '日报来源', h('span', { className: 'fdr-hint' }, '只统计你本人的提交')),
      h('div', { className: 'fdr-repos' }, mergeUnique(DEFAULT_REPOS, repositories).map((repo) => {
        const on = repositories.includes(repo)
        return h('label', { key: repo, className: 'fdr-chip ' + (on ? 'fdr-chip-on' : '') },
          h('input', { type: 'checkbox', checked: on, onChange: () => onToggle(repo) }), repo.split('/').pop()
        )
      })),
      h('div', { className: 'fdr-add' },
        h(Button, { onClick: onPick, disabled: picking }, picking ? '正在选择目录…' : '选择目录…')
      )
    )
  }

  function ScheduleFields({ data, onChange }) {
    const schedule = data.schedule
    return h('div', { className: 'fdr-sched' },
      h('button', {
        type: 'button', role: 'switch', className: 'fdr-switch',
        'aria-checked': schedule.enabled ? 'true' : 'false',
        onClick: () => onChange({ enabled: !schedule.enabled }),
      }, h('span', { className: 'fdr-switch-thumb' })),
      h('span', { className: 'fdr-label', style: { margin: 0 } }, '定时发送'),
      h('select', { className: 'fdr-select', value: schedule.mode, onChange: (event) => onChange({ mode: event.target.value }) },
        h('option', { value: 'daily' }, '每天'), h('option', { value: 'once' }, '指定一次')
      ),
      h('input', {
        className: 'fdr-input fdr-time', type: 'time', value: schedule.deadline || schedule.time || '17:30',
        onChange: (event) => onChange({ deadline: event.target.value }),
      }),
      h('span', { className: 'fdr-hint' }, '前'),
      h('select', {
        className: 'fdr-select', value: String(schedule.askAheadMinutes || 30),
        onChange: (event) => onChange({ askAheadMinutes: Number(event.target.value) }),
      },
        h('option', { value: '15' }, '15 分钟'), h('option', { value: '30' }, '30 分钟'),
        h('option', { value: '60' }, '60 分钟'), h('option', { value: '120' }, '2 小时')
      ),
      h('span', { className: 'fdr-hint' }, '弹草稿给你改；不回复到点自动发'),
      h('span', { className: 'fdr-next' },
        '询问 ' + formatTime(data.nextRunAt) + ' · 兜底 ' + formatTime(data.deadlineAt) +
        (data.sentDate ? ' · 今日已发' : (data.draftReady ? ' · 草稿已就绪' : ''))
      )
    )
  }

  function DraftEditor({ text, onChange, onSend, onReload, busy }) {
    return h('div', { className: 'fdr-draft' },
      h('div', { className: 'fdr-label' }, '待确认草稿', h('span', { className: 'fdr-hint' }, '可直接改，改完点发送')),
      h('textarea', { className: 'fdr-textarea fdr-draft-text', value: text, onChange: (event) => onChange(event.target.value) }),
      h('div', { className: 'fdr-actions' },
        h(Button, { primary: true, disabled: busy === 'draft-send', onClick: onSend }, '发送这份草稿'),
        h(Button, { onClick: onReload }, '重新读取')
      )
    )
  }

  function PreviewPanel({ text, onChange, onSend, onSave, busy }) {
    return h('div', { className: 'fdr-draft' },
      h('div', { className: 'fdr-label' }, '日报预览',
        h('span', { className: 'fdr-hint' }, '不满意可以直接改，改完点发送；不改就是这份发出去')),
      h('textarea', { className: 'fdr-textarea fdr-draft-text', value: text, onChange: (event) => onChange(event.target.value) }),
      h('div', { className: 'fdr-actions' },
        h(Button, { primary: true, disabled: busy === 'preview-send', onClick: onSend }, '发送这份预览'),
        h(Button, { disabled: busy === 'preview-save', onClick: onSave }, '存为待确认草稿')
      )
    )
  }

  return { Field, Button, RepositoryFields, ScheduleFields, DraftEditor, PreviewPanel }
}
