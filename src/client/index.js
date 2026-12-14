// 客户端装配入口；运行时仍由宿主提供 React，并注册同一个 settings.section。
import { createComponents } from './page.js'
import { CSS } from './styles.js'

const PLUGIN_ID = 'dsh-feishu-daily-report'
// 构建号由 scripts/build-client.mjs 从 package.json 注入；源码未经打包直接加载时显示 dev。
const BUILD = typeof __PLUGIN_VERSION__ === 'string' ? __PLUGIN_VERSION__ : 'dev'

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
          // 目录选择走宿主 preload 桥（与侧边栏「打开文件夹」同一条路）；uiWorkspace.pickDirectory 在 macOS 上落到无父窗口的 JXA 面板，点不动。
          const pickDirectory = function () {
            const desktop = globalThis.__DSH_DIRECTORY_PICKER__
            if (desktop && typeof desktop.pick === 'function') return desktop.pick()
            const workspace = typeof ctx.get === 'function' ? ctx.get('uiWorkspace') : undefined
            if (!workspace || typeof workspace.pickDirectory !== 'function') {
              return Promise.reject(new Error('当前环境不支持目录选择，请在 DSH 桌面端使用'))
            }
            return workspace.pickDirectory()
          }
          const components = createComponents(require('react'), { pickDirectory })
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
