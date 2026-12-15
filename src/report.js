import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { errorMessage } from '../utils/error.js'
import { runJsonScript } from '../utils/process.js'
import { PRIVATE_DIR_MODE, PRIVATE_FILE_MODE } from '../utils/file.js'
import { readHostConfig } from './config.js'
import { draftPath, draftReady, NoDraftError } from './draft.js'
import { HOME, SEND, PLUGIN_STATE_DIR } from './paths.js'
import { collectGuide, reportContext, sendCommand } from './prompt.js'

export function newSession(ctx, title, promptText) {
  const controller = ctx.get('sessionController')
  if (controller === undefined || typeof controller.create !== 'function') {
    throw new Error('sessionController 服务不可用，无法开会话')
  }
  return (async () => {
    let stage = 'create'
    try {
      const created = await controller.create({ cwd: HOME })
      const sessionId = created?.sessionId
      if (!sessionId) throw new Error('没有返回 sessionId')
      stage = 'rename'
      try { await controller.rename({ sessionId, title }) } catch { /* 命名失败不影响发送 */ }
      stage = 'prompt'
      // 宿主把 sessionController 包成远程代理，prompt 第二个参数是必填的取消信号，缺失会在 throwIfAborted 处崩。
      await controller.prompt({
        requestId: randomUUID(), sessionId, mode: 'queue',
        content: [{ type: 'text', text: promptText }],
      }, new AbortController().signal)
      return sessionId
    } catch (error) {
      const detail = `[${stage}] ${error && error.stack ? error.stack : String(error)}`
      try {
        fs.mkdirSync(PLUGIN_STATE_DIR, { recursive: true, mode: PRIVATE_DIR_MODE })
        const logFile = path.join(PLUGIN_STATE_DIR, 'error.log')
        fs.appendFileSync(logFile, `${new Date().toISOString()} ${detail}\n`, { mode: PRIVATE_FILE_MODE })
        // 旧版本留下的日志是 0644，补一次权限。
        try { fs.chmodSync(logFile, PRIVATE_FILE_MODE) } catch { /* 非 POSIX 文件系统忽略 */ }
      } catch { /* 记录失败不影响报错 */ }
      const reason = errorMessage(error)
      throw new Error(`开会话失败（${stage}）：${reason}`)
    }
  })()
}

/** 会话提示词的公共段：提示词正文只来自配置。 */
function sessionHeader(config, date, draft) {
  return [collectGuide(date), '', reportContext(config, date, `；草稿文件：${draft}`)]
}

/** 阶段①：生成草稿 → 弹窗问用户要不要改 → 按回答发送。 */
export function invokeReview(ctx, config, date) {
  const draft = draftPath(date)
  const prompt = [
    ...sessionHeader(config, date, draft),
    '1. 只生成草稿，不要发送：用 collect 收集配置中仓库当日提交（只统计本人的提交），按上面的日报提示词把提交组织成日报正文，写入草稿文件。若没有任何提交，不要发空日报，直接告诉用户。',
    '2. 用 ask_user_question 弹卡片问用户：「今日日报已就绪，要修改后再发吗？」选项写「直接发送」「我要修改」，并允许用户输入自己的答案。',
    '3. 用户选「直接发送」：草稿就是最终稿。用户选「我要修改」或直接在输入框写了内容：按用户写的改写草稿；用户文本本身就是完整日报时直接采用。把最终稿覆盖写入草稿文件。',
    `4. 发送：\`${sendCommand(date, draft)}\`。若返回 already-sent，说明兜底已发，不要再发。`,
    '5. 只回报发送结果与提交数量，不要回显完整 Webhook。',
  ].join('\n')
  return newSession(ctx, `飞书日报待确认 · ${date}`, prompt)
}

/** 兜底／立即发送：不询问，直接生成并发送。 */
export function invokeDirect(ctx, config, date, note) {
  const draft = draftPath(date)
  const prompt = [
    ...sessionHeader(config, date, draft),
    '1. 用 collect 收集配置中仓库当日提交（只统计本人的提交），按上面的日报提示词把提交组织成日报正文，写入草稿文件。',
    '2. 若没有任何提交，不要发送空日报，直接告诉用户。',
    `3. 发送：\`${sendCommand(date, draft)}\`。若返回 already-sent，说明已经发过，不要重发。`,
    note || '',
  ].filter(Boolean).join('\n')
  return newSession(ctx, `飞书日报 · ${date}`, prompt)
}

export async function sendDraft(date) {
  if (!draftReady(date)) throw new NoDraftError(date)
  // 发送脚本最坏要等锁 10 秒、投递 10 秒、再等状态锁，超时给足，避免把已发出未标记的子进程杀掉。
  return runJsonScript(SEND, ['--text-file', draftPath(date), '--date', date], { timeout: 60000 })
}

/** 测试消息不影响当天日报的幂等标记。 */
export async function sendTestCard() {
  const config = readHostConfig()
  if (!config.webhook) throw new Error('还没有填写 Webhook')
  const file = path.join(PLUGIN_STATE_DIR, `test-${Date.now()}.md`)
  fs.mkdirSync(PLUGIN_STATE_DIR, { recursive: true, mode: PRIVATE_DIR_MODE })
  fs.writeFileSync(file, '✅ 飞书日报机器人连接正常。\n\nWebhook 可用，到点自动发日报；草稿会提前生成，可以先看先改。\n', { encoding: 'utf8', mode: PRIVATE_FILE_MODE })
  try {
    return await runJsonScript(SEND, ['--text-file', file, '--title', '🧪 飞书日报 · 连接测试', '--no-mark'])
  } finally {
    try { fs.unlinkSync(file) } catch { /* ignore */ }
  }
}
