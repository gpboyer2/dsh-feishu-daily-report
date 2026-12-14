// 可选技能注册：本仓库当前不随包分发 SKILL.md，入口据此不注册 provider。
// 保留此模块供日后随包分发技能时使用；SKILL.md 不存在时由入口跳过，不向宿主抛错。
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const SKILL_NAME = 'cc-feishu-daily-report'
export const SKILL_PROVIDER = 'dsh-feishu-daily-report'

const BUNDLED_RANK = 600
const INVOCATION = { modelInvocable: true, userInvocable: true }

/** 随插件分发的技能文件位置。 */
export function bundledSkillPath() {
  return resolve(dirname(fileURLToPath(import.meta.url)), '../SKILL.md')
}

/** 拆出 SKILL.md 的 description 与正文。 */
export function parseSkill(raw) {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  const end = text.indexOf('\n---\n', 4)
  if (!text.startsWith('---\n') || end < 0) throw new Error('飞书日报 SKILL.md 的 frontmatter 格式错误')
  const match = /^description:[ \t]*(.+)$/m.exec(text.slice(4, end))
  if (!match) throw new Error('飞书日报 SKILL.md 缺少 description')
  let description = match[1].trim()
  if (description.startsWith('"')) description = JSON.parse(description)
  return { description, content: text.slice(end + 5) }
}

export function dailyReportSkillProvider(path = bundledSkillPath()) {
  const load = () => parseSkill(readFileSync(path, 'utf8'))
  const base = {
    name: SKILL_NAME,
    invocation: INVOCATION,
    source: 'bundled',
    provider: SKILL_PROVIDER,
    path,
    resourceBase: { kind: 'directory', path: dirname(path) },
  }
  return {
    name: SKILL_PROVIDER,
    list: async () => [{ ...base, description: load().description, rank: BUNDLED_RANK, locator: path }],
    get: async () => {
      const { description, content } = load()
      return { ...base, description, content }
    },
  }
}
