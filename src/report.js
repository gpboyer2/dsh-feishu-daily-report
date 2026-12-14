import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { errorMessage } from '../utils/error.js'
import { runJsonScript } from '../utils/process.js'
import { readHostConfig, displayName, resolvePrompt } from './config.js'
import { draftPath, draftReady } from './draft.js'
import { HOME, CONFIG_PATH, COLLECT, SEND, PLUGIN_STATE_DIR } from './paths.js'

export function newSession(ctx, title, promptText) {
  const controller = ctx.get('sessionController')
  if (controller === undefined || typeof controller.create !== 'function') {
    throw new Error('sessionController 服务不可用，无法触发技能')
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
      // 宿主把 sessionController 包成了远程代理，prompt 的第二个参数是必填的取消信号；
      // 不传就会在 signal.throwIfAborted() 处崩（Cannot read properties of undefined）。
      await controller.prompt({
        requestId: randomUUID(), sessionId, mode: 'queue',
        content: [{ type: 'text', text: promptText }],
      }, new AbortController().signal)
      return sessionId
    } catch (error) {
      const detail = `[${stage}] ${error && error.stack ? error.stack : String(error)}`
      try {
        fs.mkdirSync(PLUGIN_STATE_DIR, { recursive: true, mode: 0o700 })
        fs.appendFileSync(path.join(PLUGIN_STATE_DIR, 'error.log'), `${new Date().toISOString()} ${detail}\n`)
      } catch { /* 记录失败不影响报错 */ }
      const reason = errorMessage(error)
      throw new Error(`开会话失败（${stage}）：${reason}`)
    }
  })()
}

/** 阶段①：生成草稿 → 弹窗问用户要不要改 → 按回答发送。 */
export function invokeReview(ctx, config, date) {
  const draft = draftPath(date)
  const prompt = [
    '调用技能 cc-feishu-daily-report，走「先确认再发送」流程。',
    `配置文件：${CONFIG_PATH}`,
    `日期：${date}；署名：${displayName(config)}；草稿文件：${draft}`,
    `日报提示词（格式、文风、条数一律以它为准）：\n${resolvePrompt(config) || '（未配置提示词）'}`,
    '1. 只生成草稿，不要发送：用 collect 收集配置中仓库当日提交，按上面的日报提示词组织成日报正文，写入草稿文件。若没有任何提交，不要发空日报，直接告诉用户。',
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
    `日期：${date}；署名：${displayName(config)}；草稿文件：${draft}`,
    `日报提示词（格式、文风、条数一律以它为准）：\n${resolvePrompt(config) || '（未配置提示词）'}`,
    `先 collect 取数，再按上面的日报提示词组织成日报正文写入草稿文件，最后执行：node ${SEND} --text-file ${draft} --date ${date}。`,
    '若没有任何提交，不要发送空日报。若脚本返回 already-sent，说明已经发过，不要重发。',
    note || '',
  ].filter(Boolean).join('\n')
  return newSession(ctx, `飞书日报 · ${date}`, prompt)
}

export async function sendDraft(date) {
  if (!draftReady(date)) throw new Error('NO_DRAFT')
  return runJsonScript(SEND, ['--text-file', draftPath(date), '--date', date])
}

/** 测试消息不影响当天日报的幂等标记。 */
export async function sendTestCard() {
  const config = readHostConfig()
  if (!config.webhook) throw new Error('还没有填写 Webhook')
  const file = path.join(os.tmpdir(), `feishu-daily-report-test-${Date.now()}.md`)
  fs.writeFileSync(file, '✅ 飞书日报机器人连接正常。\n\nWebhook 可用，到点自动发日报；草稿会提前生成，可以先看先改。\n', 'utf8')
  try {
    return await runJsonScript(SEND, ['--text-file', file, '--title', '🧪 飞书日报 · 连接测试', '--no-mark'])
  } finally {
    try { fs.unlinkSync(file) } catch { /* ignore */ }
  }
}

export function previewCollect() {
  return runJsonScript(COLLECT, [], { timeout: 60000 })
}
