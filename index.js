/**
 * dsh-feishu-daily-report —— Host 半边。
 *
 * 到点不是直接发，而是两阶段：
 *   ① 提前 askAheadMinutes 分钟开会话生成草稿，弹 ask_user_question 让用户看／改；
 *   ② 到 deadline 若还没发，就用草稿（或用户改后的版本）兜底自动发。
 * 同一天只发一次，靠 send.mjs 的幂等保护避免会话与兜底重复投递。
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { dailyReportSkillProvider } from './src/skill.js'

const execFileAsync = promisify(execFile)

export const name = 'dsh-feishu-daily-report'

const API = '/api/feishu-daily-report'
const HOME = os.homedir()
const PLUGIN_DIR = path.dirname(fileURLToPath(import.meta.url))
const CONFIG_PATH = process.env.CC_DR_CONFIG || path.join(PLUGIN_DIR, 'config.json')
const PLUGIN_STATE_DIR = process.env.CC_DR_STATE_DIR || path.join(HOME, '.dsh/dsh-feishu-daily-report')
const STATE_PATH = path.join(PLUGIN_STATE_DIR, 'state.json')
const COLLECT = path.join(PLUGIN_DIR, 'scripts/collect.mjs')
const SEND = path.join(PLUGIN_DIR, 'scripts/send.mjs')

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

async function readBody(request) {
  if (!request || typeof request.text !== 'function') return {}
  const text = await request.text()
  if (!text) return {}
  try { return JSON.parse(text) } catch { throw new Error('请求体不是合法的 JSON') }
}

function readConfig() {
  // 公开仓库不收 config.json（里面有 Webhook）；首次运行从示例生成一份。
  if (!fs.existsSync(CONFIG_PATH)) {
    const example = path.join(PLUGIN_DIR, 'config.example.json')
    if (!fs.existsSync(example)) throw new Error(`插件配置不存在：${CONFIG_PATH}`)
    fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true })
    fs.copyFileSync(example, CONFIG_PATH)
  }
  return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'))
}

function writeConfig(patch) {
  const next = { ...readConfig(), ...patch }
  fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true })
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2) + '\n', 'utf8')
  return next
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'))
  } catch {
    return { nextRunAt: null, deadlineAt: null, lastRunAt: null, lastResult: null }
  }
}

function writeState(state) {
  fs.mkdirSync(PLUGIN_STATE_DIR, { recursive: true, mode: 0o700 })
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n', 'utf8')
  try { fs.chmodSync(STATE_PATH, 0o600) } catch { /* 非 POSIX 文件系统忽略 */ }
}

function maskWebhook(url) {
  if (!url || typeof url !== 'string') return ''
  const slash = url.lastIndexOf('/')
  if (slash < 0) return '****'
  const tail = url.slice(slash + 1)
  if (tail.length <= 8) return url.slice(0, slash + 1) + '****'
  return url.slice(0, slash + 1) + tail.slice(0, 4) + '…' + tail.slice(-4)
}

function log(message) {
  console.log(`[dsh-feishu-daily-report] ${message}`)
}

function today(config) {
  return new Date().toLocaleDateString('en-CA', { timeZone: config.schedule?.timezone || 'Asia/Shanghai' })
}

function draftPath(date) {
  return path.join(PLUGIN_STATE_DIR, `draft-${date}.md`)
}

/** 预览用临时文件：与草稿分开，点预览不会覆盖用户改好的草稿。 */
function previewPath(date) {
  return path.join(PLUGIN_STATE_DIR, `preview-${date}.md`)
}

/** 当天 HH:mm 的绝对时间；已过去就顺延到明天。 */
export function atTime(hhmm, from = Date.now()) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim())
  if (!match) throw new Error('时间格式应为 HH:mm')
  const date = new Date(from)
  date.setHours(Number(match[1]), Number(match[2]), 0, 0)
  if (date.getTime() <= from) date.setDate(date.getDate() + 1)
  return date.getTime()
}

function newSession(ctx, title, promptText) {
  const controller = ctx.get('sessionController')
  if (controller === undefined || typeof controller.create !== 'function') {
    throw new Error('sessionController 服务不可用，无法触发技能')
  }
  return (async () => {
    const created = await controller.create({ cwd: HOME })
    const sessionId = created?.sessionId
    if (!sessionId) throw new Error('创建日报会话失败：没有返回 sessionId')
    try { await controller.rename({ sessionId, title }) } catch { /* 命名失败不影响发送 */ }
    await controller.prompt({
      requestId: randomUUID(),
      sessionId,
      mode: 'queue',
      content: [{ type: 'text', text: promptText }],
    })
    return sessionId
  })()
}

/** 阶段①：生成草稿 → 弹窗问用户要不要改 → 按回答发送。 */
export function invokeReview(ctx, config, date) {
  const draft = draftPath(date)
  const prompt = [
    '调用技能 cc-feishu-daily-report，走「先确认再发送」流程。',
    `配置文件：${CONFIG_PATH}`,
    `日期：${date}；草稿文件：${draft}`,
    '1. 只生成草稿，不要发送：用 collect 收集配置中仓库当日提交，按配置里的提示词组织成日报正文，写入草稿文件。若没有任何提交，不要发空日报，直接告诉用户。',
    '2. 用 ask_user_question 弹卡片问用户：「今日日报已就绪，要修改后再发吗？」选项写「直接发送」「我要修改」，并允许用户输入自己的答案。',
    '3. 用户选「直接发送」：草稿就是最终稿。用户选「我要修改」或直接在输入框写了内容：按用户写的改写草稿；用户文本本身就是完整日报时直接采用。把最终稿覆盖写入草稿文件。',
    `4. 调用 send 脚本发送：node ${SEND} --text-file ${draft} --date ${date}。脚本保证同一天只发一次；若返回 already-sent，说明兜底已发，不要再发。`,
    '5. 只回报发送结果与提交数量，不要回显完整 Webhook。',
  ].join('\n')
  return newSession(ctx, `飞书日报待确认 · ${date}`, prompt)
}

/** 兜底／立即发送：不询问，直接生成并发送。 */
export function invokeDirect(ctx, config, date, note) {
  const draft = draftPath(date)
  const prompt = [
    '调用技能 cc-feishu-daily-report，立即生成并发送今天的日报，不要弹窗询问。',
    `配置文件：${CONFIG_PATH}`,
    `日期：${date}；草稿文件：${draft}`,
    `先 collect 取数，再按提示词组织成日报正文写入草稿文件，最后执行：node ${SEND} --text-file ${draft} --date ${date}。`,
    '若没有任何提交，不要发送空日报。若脚本返回 already-sent，说明已经发过，不要重发。',
    note || '',
  ].filter(Boolean).join('\n')
  return newSession(ctx, `飞书日报 · ${date}`, prompt)
}

/** 兜底发送已有草稿；草稿不存在时返回特殊错误让调用方开会话现生成。 */
export async function sendDraft(date) {
  const file = draftPath(date)
  if (!fs.existsSync(file) || !fs.readFileSync(file, 'utf8').trim()) throw new Error('NO_DRAFT')
  const { stdout } = await execFileAsync(process.execPath, [SEND, '--text-file', file, '--date', date], {
    encoding: 'utf8', timeout: 15000,
  })
  return JSON.parse(stdout.trim())
}

/** 测试按钮：只发固定文本，不影响当天日报的幂等标记。 */
async function sendTestCard() {
  const config = readConfig()
  if (!config.webhook) throw new Error('还没有填写 Webhook')
  const file = path.join(os.tmpdir(), `feishu-daily-report-test-${Date.now()}.md`)
  fs.writeFileSync(file, '✅ 飞书日报机器人连接正常。\n\nWebhook 可用，到点会先给你看草稿，没人回复会在截止时间前自动发。\n', 'utf8')
  try {
    const { stdout } = await execFileAsync(process.execPath, [SEND, '--text-file', file, '--title', '🧪 飞书日报 · 连接测试', '--no-mark'], {
      encoding: 'utf8', timeout: 15000,
    })
    return JSON.parse(stdout.trim())
  } finally {
    try { fs.unlinkSync(file) } catch { /* ignore */ }
  }
}

async function previewCollect() {
  const { stdout } = await execFileAsync(process.execPath, [COLLECT], {
    encoding: 'utf8', timeout: 60000,
  })
  return JSON.parse(stdout.trim())
}

/** 只生成日报文案、不发送：让用户在设置页先看到「到底会发出去什么」。 */
export function invokePreview(ctx, config, date) {
  const file = previewPath(date)
  try { fs.unlinkSync(file) } catch { /* 没有旧预览文件 */ }
  const prompt = [
    '调用技能 cc-feishu-daily-report，只生成日报预览，不要发送、不要弹窗、不要写草稿文件。',
    `配置文件：${CONFIG_PATH}`,
    `日期：${date}`,
    '1. 用 collect 收集配置中仓库当日提交（只统计本人的提交）。',
    `2. 按配置里的提示词把提交组织成日报正文，写入 ${file}。文件里只放正文，不要标题、不要解释、不要清单符号。`,
    '3. 若所有仓库都没有提交，就在文件里写一行「今天没有提交」。',
    '4. 写完后回复一句话即可，不要重复正文。',
  ].join('\n')
  return newSession(ctx, `飞书日报预览 · ${date}`, prompt)
}

/** 等预览文件写稳（内容非空且 1.6 秒内不再变化），最多等 timeoutMs。 */
async function waitForPreview(date, timeoutMs = 150000) {
  const file = previewPath(date)
  const started = Date.now()
  let last = ''
  let stableSince = 0
  while (Date.now() - started < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, 800))
    if (!fs.existsSync(file)) continue
    const text = fs.readFileSync(file, 'utf8')
    if (!text.trim()) continue
    if (text !== last) {
      last = text
      stableSince = Date.now()
      continue
    }
    if (Date.now() - stableSince > 1600) return text
  }
  throw new Error('生成预览超时（150 秒），请看新会话里的进展，或稍后重试')
}

export function apply(ctx) {
  let askTimer = null
  let deadlineTimer = null
  let previewRunning = false

  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['skills'], (skillCtx) => {
        skillCtx.skills.registerProvider(() => dailyReportSkillProvider())
      })
    } catch (error) {
      log(`技能注册失败：${String(error?.message || error)}`)
    }
  }

  function clearTimers() {
    if (askTimer) clearTimeout(askTimer)
    if (deadlineTimer) clearTimeout(deadlineTimer)
    askTimer = null
    deadlineTimer = null
  }

  function scheduleAll() {
    clearTimers()
    let config
    try { config = readConfig() } catch { return }
    const schedule = config.schedule || {}
    const state = readState()
    if (!schedule.enabled) {
      state.nextRunAt = null
      state.deadlineAt = null
      writeState(state)
      return
    }
    const now = Date.now()
    const deadline = atTime(schedule.deadline || schedule.time, now)
    const ahead = Math.max(1, Number(schedule.askAheadMinutes) || 30) * 60 * 1000
    const ask = Math.max(now + 1000, deadline - ahead)
    state.nextRunAt = ask
    state.deadlineAt = deadline
    writeState(state)

    askTimer = setTimeout(async () => {
      askTimer = null
      const current = readConfig()
      const date = today(current)
      const latest = readState()
      try {
        latest.lastSessionId = await invokeReview(ctx, current, date)
        latest.lastResult = 'review-started'
        log(`已生成草稿并弹窗询问，会话 ${latest.lastSessionId}`)
      } catch (error) {
        latest.lastResult = `review-failed: ${String(error?.message || error).slice(0, 300)}`
        log(`询问阶段失败：${latest.lastResult}`)
      }
      latest.lastRunAt = Date.now()
      writeState(latest)
    }, Math.max(1000, ask - now))

    deadlineTimer = setTimeout(async () => {
      deadlineTimer = null
      const current = readConfig()
      const date = today(current)
      const latest = readState()
      try {
        const result = await sendDraft(date)
        latest.lastResult = result.ok ? 'auto-sent' : (result.reason || 'auto-sent')
        log(`兜底发送：${latest.lastResult}`)
      } catch (error) {
        if (String(error?.message).includes('NO_DRAFT')) {
          try {
            latest.lastSessionId = await invokeDirect(ctx, current, date, '兜底：到截止时间草稿还没生成，直接生成并发送。')
            latest.lastResult = 'auto-generated'
          } catch (inner) {
            latest.lastResult = `auto-failed: ${String(inner?.message || inner).slice(0, 300)}`
          }
        } else {
          latest.lastResult = `auto-failed: ${String(error?.message || error).slice(0, 300)}`
        }
        log(`兜底处理：${latest.lastResult}`)
      }
      if (current.schedule?.mode === 'once') {
        writeConfig({ schedule: { ...current.schedule, enabled: false } })
      }
      latest.lastRunAt = Date.now()
      writeState(latest)
      scheduleAll()
    }, Math.max(1000, deadline - now))

    for (const timer of [askTimer, deadlineTimer]) {
      if (timer && typeof timer.unref === 'function') timer.unref()
    }
  }

  try { scheduleAll() } catch (error) { log(`初始化定时器失败：${error?.message || error}`) }

  const routes = [
    {
      path: `${API}/state`,
      methods: ['GET'],
      handler: () => {
        const config = readConfig()
        const state = readState()
        const schedule = config.schedule || {}
        const date = today(config)
        return json({
          webhookMasked: maskWebhook(config.webhook),
          webhookSet: Boolean(config.webhook),
          prompt: config.prompt || '',
          repositories: config.repositories || [],
          authors: config.authors || [],
          schedule: {
            enabled: false, mode: 'daily', time: '17:00', deadline: '17:30', askAheadMinutes: 30,
            timezone: 'Asia/Shanghai', ...schedule,
          },
          nextRunAt: state.nextRunAt,
          deadlineAt: state.deadlineAt,
          draftReady: fs.existsSync(draftPath(date)) && Boolean(fs.readFileSync(draftPath(date), 'utf8').trim()),
          sentDate: state.sentDate || null,
          lastRunAt: state.lastRunAt,
          lastResult: state.lastResult,
          pluginDir: PLUGIN_DIR,
        })
      },
    },
    {
      path: `${API}/config`,
      methods: ['POST'],
      handler: async (request) => {
        const body = await readBody(request)
        const patch = {}
        if (typeof body.webhook === 'string' && body.webhook.trim() && !body.webhook.includes('…')) {
          patch.webhook = body.webhook.trim()
        }
        if (typeof body.prompt === 'string') patch.prompt = body.prompt
        if (Array.isArray(body.repositories)) {
          patch.repositories = body.repositories.map((item) => String(item).trim()).filter(Boolean)
        }
        if (Array.isArray(body.authors)) patch.authors = body.authors.map((item) => String(item).trim()).filter(Boolean)
        if (body.schedule && typeof body.schedule === 'object') {
          const merged = { ...(readConfig().schedule || {}), ...body.schedule }
          if (!['daily', 'once'].includes(merged.mode)) throw new Error('定时模式只能是 daily 或 once')
          for (const key of ['time', 'deadline']) {
            if (merged[key] !== undefined && !/^\d{1,2}:\d{2}$/.test(String(merged[key]))) throw new Error(`${key} 格式应为 HH:mm`)
          }
          if (merged.askAheadMinutes !== undefined && (!Number.isFinite(Number(merged.askAheadMinutes)) || Number(merged.askAheadMinutes) < 1)) {
            throw new Error('提前询问分钟数必须是不小于 1 的数字')
          }
          patch.schedule = merged
        }
        const config = writeConfig(patch)
        scheduleAll()
        const state = readState()
        return json({ ok: true, webhookMasked: maskWebhook(config.webhook), nextRunAt: state.nextRunAt, deadlineAt: state.deadlineAt })
      },
    },
    {
      path: `${API}/test`,
      methods: ['POST'],
      handler: async () => json({ ok: true, result: await sendTestCard() }),
    },
    {
      path: `${API}/preview`,
      methods: ['POST'],
      handler: async () => {
        if (previewRunning) throw new Error('上一份预览还在生成，请稍候')
        previewRunning = true
        try {
          const config = readConfig()
          const date = today(config)
          const stats = await previewCollect()
          invokePreview(ctx, config, date)
          const text = await waitForPreview(date)
          return json({ ok: true, date, text, repositories: stats.repositories || [] })
        } finally {
          previewRunning = false
        }
      },
    },
    {
      path: `${API}/draft`,
      methods: ['GET', 'POST'],
      handler: async (request) => {
        const config = readConfig()
        const date = today(config)
        if (request.method === 'GET') {
          const file = draftPath(date)
          const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
          return json({ ok: true, date, text, ready: Boolean(text.trim()) })
        }
        const body = await readBody(request)
        if (typeof body.text !== 'string') throw new Error('缺少 text')
        fs.mkdirSync(PLUGIN_STATE_DIR, { recursive: true, mode: 0o700 })
        fs.writeFileSync(draftPath(date), body.text, 'utf8')
        return json({ ok: true, date, chars: body.text.length })
      },
    },
    {
      path: `${API}/draft/send`,
      methods: ['POST'],
      handler: async (request) => {
        const config = readConfig()
        const date = today(config)
        const body = await readBody(request)
        if (typeof body.text === 'string' && body.text.trim()) {
          fs.mkdirSync(PLUGIN_STATE_DIR, { recursive: true, mode: 0o700 })
          fs.writeFileSync(draftPath(date), body.text, 'utf8')
        }
        const result = await sendDraft(date)
        const state = readState()
        state.lastRunAt = Date.now()
        state.lastResult = result.ok ? 'sent-by-user' : (result.reason || 'sent')
        writeState(state)
        return json({ ok: true, result })
      },
    },
    {
      path: `${API}/now`,
      methods: ['POST'],
      handler: async () => {
        const config = readConfig()
        const sessionId = await invokeDirect(ctx, config, today(config), '用户点了「立即生成并发送」，跳过询问。')
        const state = readState()
        state.lastRunAt = Date.now()
        state.lastSessionId = sessionId
        state.lastResult = 'triggered'
        writeState(state)
        return json({ ok: true, sessionId, note: '已在新会话中直接生成并发送' })
      },
    },
  ]

  ctx.inject(['connection'], (scope) => {
    const connection = scope.connection
    if (!connection || typeof connection.fetch?.register !== 'function') {
      log('connection.fetch 不可用，设置页无法访问 Host 路由')
      return
    }
    for (const route of routes) {
      scope.effect(() => connection.fetch.register({
        path: route.path,
        methods: route.methods,
        requestBody: 'buffered',
        fetch: async (request) => {
          try {
            return await route.handler(request)
          } catch (error) {
            const message = String(error?.message || error)
            log(`${request.method} ${route.path}: ${message}`)
            return json({ error: message }, 400)
          }
        },
      }), `${name}: ${route.path}`)
    }
  })
}
