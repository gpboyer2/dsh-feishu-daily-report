/** Host 入口只负责插件装配；两阶段日报业务见 src/report.js、src/scheduler.js。 */
import { existsSync } from 'node:fs'
import { bundledSkillPath, dailyReportSkillProvider } from './src/skill.js'
import { createScheduler } from './src/scheduler.js'
import { createRoutes, registerRoutes } from './src/routes.js'
import { log } from './src/log.js'

export const name = 'dsh-feishu-daily-report'

// 保留原入口的公开导出，现有消费者无需改路径。
export { atTime } from './utils/time.js'
export { invokeReview, invokeDirect, sendDraft } from './src/report.js'
export { invokePreview } from './src/preview.js'

export function apply(ctx) {
  // 技能文件不在就不注册：会话提示词已自包含流程，不再依赖技能。
  if (typeof ctx.inject === 'function' && existsSync(bundledSkillPath())) {
    try {
      ctx.inject(['skills'], (skillCtx) => {
        skillCtx.skills.registerProvider(() => dailyReportSkillProvider())
      })
    } catch (error) {
      log(`技能注册失败：${String(error?.message || error)}`)
    }
  }

  const scheduler = createScheduler(ctx)
  function startScheduler() {
    try { scheduler.scheduleAll() } catch (error) { log(`初始化定时器失败：${error?.message || error}`) }
    return scheduler.dispose
  }
  // Cordis effect 保证插件卸载时释放实例持有的定时器。
  if (typeof ctx.effect === 'function') ctx.effect(startScheduler, `${name}: scheduler`)
  else startScheduler()
  registerRoutes(ctx, createRoutes(ctx, scheduler.scheduleAll), name)
}
