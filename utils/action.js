/**
 * @file 动作可用性：业务阻断与系统忙碌分开表达，判定和按钮属性可跨页面复用。
 * 这里不决定业务条件与文案，调用方按顺序给条件与原因。
 */

/** 按顺序取首个命中条件的原因；全不命中返回空串，表示可以执行。 */
export function firstBlockedReason(rules) {
  for (const [blocked, reason] of rules) if (blocked) return reason || ''
  return ''
}

/**
 * 按钮交互属性：系统忙碌走原生 disabled；业务阻断只标 aria-disabled，
 * 点击仍可聚焦并回调原因，不让用户对着灰按钮猜。
 */
export function actionButtonProps({ disabled, reason, onClick, onBlocked } = {}) {
  const blocked = !disabled && Boolean(reason)
  return {
    disabled: Boolean(disabled),
    'aria-disabled': disabled || blocked ? 'true' : undefined,
    onClick: disabled ? undefined : blocked ? () => onBlocked && onBlocked(reason) : onClick,
  }
}
