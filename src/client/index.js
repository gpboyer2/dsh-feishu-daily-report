// 客户端装配入口；运行时仍由宿主提供 React，并注册同一个 settings.section。
import { createComponents } from './page.js'
import { CSS } from './styles.js'

const PLUGIN_ID = 'dsh-feishu-daily-report'
const BUILD = '0.1.0'

if (typeof globalThis !== 'undefined') {
  globalThis.__FEISHU_DAILY_REPORT_INTERNALS__ = { createComponents, BUILD }
}

if (typeof window !== 'undefined' && window.__ModuleLoader__ && typeof window.__ModuleLoader__.load === 'function') {
  window.__ModuleLoader__.load({
    id: PLUGIN_ID,
    factory: function (require) {
      return {
        inject: ['slots'],
        apply: function (ctx) {
          const components = createComponents(require('react'))
          ctx.effect(() => {
            const style = document.createElement('style')
            style.setAttribute('data-plugin', PLUGIN_ID)
            style.textContent = CSS
            document.head.appendChild(style)
            return () => { if (style.parentNode) style.parentNode.removeChild(style) }
          }, 'feishu-daily-report: stylesheet')
          ctx.slots.inject('settings.section', () => ctx.slots.register({
            name: 'settings.section', id: 'feishu-daily-report', order: 19,
            label: () => '飞书日报',
          }, components.Page))
        },
      }
    },
  })
}
