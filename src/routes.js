import { errorMessage } from '../utils/error.js'
import { json, readBody } from '../utils/http.js'
import { readPublicState } from './status.js'
import { readHostConfig as readConfig, writeConfig, configPatch } from './config.js'
import { patchState } from './state.js'
import { today, readDraft, writeDraft } from './draft.js'
import { invokeDirect, sendDraft, sendTestCard, previewCollect } from './report.js'
import { invokePreview, waitForPreview } from './preview.js'
import { log } from './log.js'

const API = '/api/feishu-daily-report'

export function createRoutes(ctx, scheduleAll) {
  let previewRunning = false
  return [
    {
      path: `${API}/state`, methods: ['GET'],
      handler: () => json(readPublicState()),
    },
    {
      path: `${API}/config`, methods: ['POST'],
      handler: async (request) => {
        const body = await readBody(request)
        writeConfig(configPatch(body))
        scheduleAll()
        return json({ ok: true, ...readPublicState() })
      },
    },
    {
      path: `${API}/test`, methods: ['POST'],
      handler: async () => json({ ok: true, result: await sendTestCard() }),
    },
    {
      path: `${API}/preview`, methods: ['POST'],
      handler: async () => {
        if (previewRunning) throw new Error('上一份预览还在生成，请稍候')
        previewRunning = true
        try {
          const config = readConfig()
          const date = today(config)
          const stats = await previewCollect()
          await invokePreview(ctx, config, date)
          const text = await waitForPreview(date)
          return json({ ok: true, date, text, repositories: stats.repositories || [] })
        } finally {
          previewRunning = false
        }
      },
    },
    {
      path: `${API}/draft`, methods: ['GET', 'POST'],
      handler: async (request) => {
        const date = today(readConfig())
        if (request.method === 'GET') {
          const text = readDraft(date)
          return json({ ok: true, date, text, ready: Boolean(text.trim()) })
        }
        const body = await readBody(request)
        if (typeof body.text !== 'string') throw new Error('缺少 text')
        writeDraft(date, body.text)
        return json({ ok: true, date, chars: body.text.length, ...readPublicState() })
      },
    },
    {
      path: `${API}/draft/send`, methods: ['POST'],
      handler: async (request) => {
        const date = today(readConfig())
        const body = await readBody(request)
        if (Object.hasOwn(body, 'text')) {
          if (typeof body.text !== 'string' || !body.text.trim()) throw new Error('日报内容为空或不是文本，拒绝发送')
          writeDraft(date, body.text)
        }
        const result = await sendDraft(date)
        patchState({ lastRunAt: Date.now(), lastResult: result.ok ? 'sent-by-user' : (result.reason || 'not-sent') })
        return json({ ok: true, result, ...readPublicState() })
      },
    },
    {
      path: `${API}/now`, methods: ['POST'],
      handler: async () => {
        const config = readConfig()
        const sessionId = await invokeDirect(ctx, config, today(config), '用户点了「立即生成并发送」，跳过询问。')
        patchState({ lastRunAt: Date.now(), lastSessionId: sessionId, lastResult: 'triggered' })
        return json({ ok: true, sessionId, note: '已在新会话中直接生成并发送', ...readPublicState() })
      },
    },
  ]
}

export function registerRoutes(ctx, routes, name) {
  ctx.inject(['connection'], (scope) => {
    const connection = scope.connection
    if (!connection || typeof connection.fetch?.register !== 'function') {
      log('connection.fetch 不可用，设置页无法访问 Host 路由')
      return
    }
    for (const route of routes) {
      scope.effect(() => connection.fetch.register({
        path: route.path, methods: route.methods, requestBody: 'buffered',
        fetch: async (request) => {
          try { return await route.handler(request) } catch (error) {
            const message = errorMessage(error)
            log(`${request.method} ${route.path}: ${message}`)
            return json({ error: message }, 400)
          }
        },
      }), `${name}: ${route.path}`)
    }
  })
}
