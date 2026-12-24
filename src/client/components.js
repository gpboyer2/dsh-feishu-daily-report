import { formatTime, parseTime } from '../../utils/time.js'
import { DEFAULT_DEADLINE, SCHEDULE_MODES } from '../schedule.js'
import { mergeUnique } from '../../utils/array.js'
import { actionButtonProps } from '../../utils/action.js'
import { pad2, shortName } from '../../utils/string.js'

const HOURS = Array.from({ length: 24 }, (_, index) => pad2(index))
const MINUTES = Array.from({ length: 60 }, (_, index) => pad2(index))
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

  /** 按钮：系统忙碌用 disabled 真禁用；reason 为业务阻断原因，点击时把原因交给 onBlocked。 */
  function Button({ primary, disabled, reason, onClick, onBlocked, children }) {
    return h('button', {
      type: 'button', className: 'fdr-btn ' + (primary ? 'fdr-btn-primary' : 'fdr-btn-ghost'),
      ...actionButtonProps({ disabled, reason, onClick, onBlocked }),
    }, children)
  }

  function RepositoryFields({ repositories, candidates, onToggle, onRemove, onPick, picking, disabled }) {
    return h(React.Fragment, null,
      h('div', { className: 'fdr-label' }, '日报来源', h('span', { className: 'fdr-hint' }, '只统计你本人的提交')),
      h('div', { className: 'fdr-repos' }, mergeUnique(candidates, repositories).map((repo) => {
        const on = repositories.includes(repo)
        const name = shortName(repo)
        return h('div', { key: repo, className: 'fdr-chip ' + (on ? 'fdr-chip-on' : '') },
          h('label', { className: 'fdr-chip-label' },
            h('input', { type: 'checkbox', checked: on, disabled, onChange: () => onToggle(repo) }), name
          ),
          h('button', {
            type: 'button', className: 'fdr-chip-remove', 'aria-label': '移除来源 ' + name,
            title: '移除来源', disabled, onClick: () => onRemove(repo),
          }, '×')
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
    const hour = pad2(clock.hour)
    const minute = pad2(clock.minute)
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

  /** 预览草稿：一个可编辑文本框，发送或弃用，不再分预览与草稿。 */
  function PreviewDraftEditor({ text, onChange, onSend, onDiscard, onBlocked, disabled, reason }) {
    return h('div', { className: 'fdr-draft' },
      h('div', { className: 'fdr-label' }, '预览草稿', h('span', { className: 'fdr-hint' }, '不满意可以直接改，改完点发送；不改就是这份发出去')),
      h('textarea', { className: 'fdr-textarea fdr-draft-text', 'aria-label': '预览草稿', value: text, disabled, onChange: (event) => onChange(event.target.value) }),
      h('div', { className: 'fdr-actions' },
        h(Button, { primary: true, disabled, reason, onBlocked, onClick: onSend }, '发送这份日报'),
        h(Button, { disabled, onClick: onDiscard }, '弃用这份草稿')
      )
    )
  }

  return { Field, Button, RepositoryFields, ScheduleFields, PreviewDraftEditor }
}
