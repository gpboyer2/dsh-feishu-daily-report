import { errorMessage } from '../utils/error.js'
import { hasText } from '../utils/string.js'
import { json, readBody } from '../utils/http.js'
import { readPublicState } from './status.js'
import { readHostConfig as readConfig, applyConfig } from './config.js'
import { patchState, markSent } from './state.js'
import { today, readDraft, writeDraft } from './draft.js'
import { invokeDirect, sendDraft, sendTestCard } from './report.js'
import { invokePreview, waitForPreview, readPreview, previewSnapshot } from './preview.js'
import { log } from './log.js'

const API = '/api/feishu-daily-report'

/** 草稿与预览都归属业务日期：写入类请求必须带日期，且必须是今天，避免把昨天的编辑当今天发出去。 */
function assertCurrentDate(body, date) {
  if (typeof body.date !== 'string') throw new Error('缺少草稿日期 date，请重新读取草稿后再操作')
  if (body.date !== date) throw new Error(`这份内容属于 ${body.date}，今天已是 ${date}；请重新读取后再发送`)
}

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
        applyConfig(body)
        scheduleAll()
        return json({ ok: true, ...readPublicState() })
      },
    },
    {
      path: `${API}/test`, methods: ['POST'],
      handler: async () => json({ ok: true, result: await sendTestCard() }),
    },
    {
      path: `${API}/preview`, methods: ['GET', 'POST'],
      handler: async (request) => {
        if (request.method === 'GET') {
          const date = today(readConfig())
          const text = readPreview(date)
          return json({ ok: true, date, text, ready: hasText(text) })
        }
        if (previewRunning) throw new Error('上一份预览还在生成，请稍候')
        previewRunning = true
        try {
          const config = readConfig()
          const date = today(config)
          const before = previewSnapshot()
          await invokePreview(ctx, config, date)
          const text = await waitForPreview(before)
          return json({ ok: true, date, text })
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
          return json({ ok: true, date, text, ready: hasText(text) })
        }
        const body = await readBody(request)
        if (typeof body.text !== 'string') throw new Error('缺少 text')
        assertCurrentDate(body, date)
        writeDraft(date, body.text)
        return json({ ok: true, date, chars: body.text.length, ...readPublicState() })
      },
    },
    {
      path: `${API}/draft/send`, methods: ['POST'],
      handler: async (request) => {
        const date = today(readConfig())
        const body = await readBody(request)
        const textProvided = Object.hasOwn(body, 'text')
        if (textProvided && !hasText(body.text)) throw new Error('日报内容为空或不是文本，拒绝发送')
        // 发送同样是写入类请求：日期必须带且必须是今天，不给「旧页面不带日期」留口子。
        assertCurrentDate(body, date)
        if (textProvided) writeDraft(date, body.text)
        const result = await sendDraft(date)
        // 已投递即补记 sentDate，sentToday 据此禁用发送按钮，避免重投。
        if (result.delivered) {
          try { markSent(date) } catch { /* 状态写不进去也改变不了「已投递」这个事实 */ }
        }
        const outcome = result.ok
          ? (result.delivered || result.marked !== false ? 'sent-by-user' : 'sent-unmarked')
          : (result.reason || 'not-sent')
        patchState({ lastRunAt: Date.now(), lastResult: outcome })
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
