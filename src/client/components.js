import { formatTime, parseTime } from '../../utils/time.js'
import { DEFAULT_DEADLINE, SCHEDULE_MODES } from '../schedule.js'
import { mergeUnique } from '../../utils/array.js'
import { hasReportText } from './model.js'

const HOURS = Array.from({ length: 24 }, (_, index) => String(index).padStart(2, '0'))
const MINUTES = Array.from({ length: 60 }, (_, index) => String(index).padStart(2, '0'))
const MODE_LABELS = { daily: '每天', once: '指定一次' }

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

  function RepositoryFields({ repositories, candidates, onToggle, onPick, picking, disabled }) {
    return h(React.Fragment, null,
      h('div', { className: 'fdr-label' }, '日报来源', h('span', { className: 'fdr-hint' }, '只统计你本人的提交')),
      h('div', { className: 'fdr-repos' }, mergeUnique(candidates, repositories).map((repo) => {
        const on = repositories.includes(repo)
        return h('label', { key: repo, className: 'fdr-chip ' + (on ? 'fdr-chip-on' : '') },
          h('input', { type: 'checkbox', checked: on, disabled, onChange: () => onToggle(repo) }), repo.split('/').pop()
        )
      })),
      h('div', { className: 'fdr-add' },
        h(Button, { onClick: onPick, disabled: disabled || picking }, picking ? '正在选择目录…' : '选择目录…')
      )
    )
  }

  function ScheduleFields({ data, onChange, disabled }) {
    const schedule = data.schedule
    const current = String(schedule.deadline || DEFAULT_DEADLINE)
    let clock
    try { clock = parseTime(current) } catch { clock = parseTime(DEFAULT_DEADLINE) }
    const hour = String(clock.hour).padStart(2, '0')
    const minute = String(clock.minute).padStart(2, '0')
    const pick = (nextHour, nextMinute) => onChange({ deadline: `${nextHour}:${nextMinute}` })
    return h('div', { className: 'fdr-sched' },
      h('button', {
        type: 'button', role: 'switch', className: 'fdr-switch', disabled, 'aria-label': '定时发送',
        'aria-checked': schedule.enabled ? 'true' : 'false',
        onClick: () => onChange({ enabled: !schedule.enabled }),
      }, h('span', { className: 'fdr-switch-thumb' })),
      h('span', { className: 'fdr-label', style: { margin: 0 } }, '定时发送'),
      h('select', { className: 'fdr-select', value: schedule.mode, disabled, 'aria-label': '定时模式', onChange: (event) => onChange({ mode: event.target.value }) },
        SCHEDULE_MODES.map((value) => h('option', { key: value, value }, MODE_LABELS[value] || value))
      ),
      // 浏览器原生时间框按系统区域显示，12 小时制下 17:00 会看成凌晨 5 点；改用 24 小时制下拉。
      h('select', {
        className: 'fdr-select fdr-time', 'aria-label': '发送小时', value: hour, disabled,
        onChange: (event) => pick(event.target.value, minute),
      }, HOURS.map((value) => h('option', { key: value, value }, value))),
      h('span', { className: 'fdr-hint' }, ':'),
      h('select', {
        className: 'fdr-select fdr-time', 'aria-label': '发送分钟', value: minute, disabled,
        onChange: (event) => pick(hour, event.target.value),
      }, MINUTES.map((value) => h('option', { key: value, value }, value))),
      h('span', { className: 'fdr-hint' }, '到点自动发送'),
      h('span', { className: 'fdr-next' },
        '下次发送 ' + formatTime(data.deadlineAt, data.savedTimezone) +
        (data.sentToday ? ' · 今日已发' : (data.draftReady ? ' · 草稿已就绪' : ''))
      )
    )
  }

  /** 编辑区只复用布局和输入行为；草稿/预览各自决定动作及业务文案。 */
  function ReportTextEditor({ label, hint, text, onChange, disabled, children }) {
    return h('div', { className: 'fdr-draft' },
      h('div', { className: 'fdr-label' }, label, h('span', { className: 'fdr-hint' }, hint)),
      h('textarea', { className: 'fdr-textarea fdr-draft-text', 'aria-label': label, value: text, disabled, onChange: (event) => onChange(event.target.value) }),
      h('div', { className: 'fdr-actions' }, children)
    )
  }

  function DraftEditor({ text, onChange, onSend, onReload, disabled, sent, ready }) {
    return h(ReportTextEditor, { label: '待确认草稿', hint: '可直接改，改完点发送', text, onChange, disabled },
      h(Button, { primary: true, disabled: disabled || sent || !ready || !hasReportText(text), onClick: onSend }, '发送这份草稿'),
      h(Button, { disabled, onClick: onReload }, '重新读取')
    )
  }

  function PreviewPanel({ text, onChange, onSend, onSave, disabled, sent, ready }) {
    return h(ReportTextEditor, { label: '日报预览', hint: '不满意可以直接改，改完点发送；不改就是这份发出去', text, onChange, disabled },
      h(Button, { primary: true, disabled: disabled || sent || !ready || !hasReportText(text), onClick: onSend }, '发送这份预览'),
      h(Button, { disabled: disabled || !ready || !hasReportText(text), onClick: onSave }, '存为待确认草稿')
    )
  }

  function Dialog({ label, title, text, onCancel, children }) {
    return h('div', { className: 'fdr-modal-backdrop', role: 'presentation', onClick: onCancel },
      h('div', {
        className: 'fdr-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': label,
        onClick: (event) => event.stopPropagation(),
      },
        h('div', { className: 'fdr-modal-title' }, title),
        text ? h('p', { className: 'fdr-modal-text' }, text) : null,
        h('div', { className: 'fdr-actions' }, children)
      )
    )
  }

  function DraftChoiceDialog({ onViewDraft, onRegenerate, onCancel }) {
    return h(Dialog, {
      label: '今天已有草稿', title: '今天已经有草稿了',
      text: '要看当天草稿，还是重新收集提交生成一份新的？', onCancel,
    },
      h(Button, { primary: true, onClick: onViewDraft }, '看草稿'),
      h(Button, { onClick: onRegenerate }, '重新生成新的'),
      h(Button, { onClick: onCancel }, '取消')
    )
  }

  return { Field, Button, RepositoryFields, ScheduleFields, DraftEditor, PreviewPanel, DraftChoiceDialog }
}
