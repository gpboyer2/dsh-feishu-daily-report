import fs from 'node:fs'
import path from 'node:path'
import { errorDiagnostic } from '../utils/error.js'
import { git } from '../utils/process.js'
import { zonedIso, zonedTimestamp } from '../utils/time.js'
import { businessDate, scheduleTimezone } from './schedule.js'
import { readIdentities, readRepoIdentity } from './identity.js'
import { escapeRegExp, shortName } from '../utils/string.js'

export function parseGitLog(raw) {
  return raw.split('\x1e').map((block) => block.trim()).filter(Boolean).map((block) => {
    const [hash, time, subject] = block.split('\x1f')
    return { hash: (hash || '').slice(0, 8), time: time || '', subject: subject || '' }
  })
}

/** 业务日当天在配置时区下的起止：00:00:00 到 23:59:59，写成带偏移的时间交给 git。 */
export function dayRange(config, date) {
  const timeZone = scheduleTimezone(config)
  const start = zonedTimestamp(date, '00:00', timeZone)
  const end = zonedTimestamp(date, '23:59', timeZone) + 59000
  return { since: zonedIso(start, timeZone), until: zonedIso(end, timeZone), timezone: timeZone }
}

/** 单仓库失败只记入该仓库，不中断其余仓库取数。 */
export function collectRepositories(config, { date, since, until } = {}) {
  const day = date || businessDate(config)
  const range = dayRange(config, day)
  const from = since ?? range.since
  const to = until ?? range.until
  const result = { date: day, since: from, until: to, timezone: range.timezone, repositories: [] }
  const identities = readIdentities(config)
  const authorFilters = []
  for (const name of identities.names) authorFilters.push(`^${escapeRegExp(name)} <`)
  for (const email of identities.emails) authorFilters.push(`<${escapeRegExp(email)}>$`)
  for (const repoPath of config.repositories || []) {
    const entry = { name: shortName(repoPath), path: repoPath, author: null, branch: null, commits: [], error: null }
    if (!fs.existsSync(repoPath) || !fs.existsSync(path.join(repoPath, '.git'))) {
      entry.error = '目录不存在或不是 Git 仓库'
      result.repositories.push(entry)
      continue
    }
    const identity = readRepoIdentity(repoPath)
    entry.author = [identity?.name, identity?.email].filter(Boolean).join('|') || null
    if (authorFilters.length === 0) {
      entry.error = '未读到 Git 作者配置（user.name / user.email）'
      result.repositories.push(entry)
      continue
    }
    try {
      entry.branch = git(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD'])
      const args = [
        'log', ...authorFilters.map((pattern) => `--author=${pattern}`), `--since=${from}`,
        // 归属口径是提交时间：过滤与显示同一时间，改写提交时间后按新时间计入。
        '--date=format:%Y-%m-%d %H:%M', '--pretty=format:%H%x1f%cd%x1f%s%x1e',
      ]
      if (to) args.push(`--until=${to}`)
      // 提交时间按业务时区显示，与 --since/--until 的区间同一口径。
      entry.commits = parseGitLog(git(repoPath, args, { env: { TZ: range.timezone } }))
    } catch (error) {
      entry.error = errorDiagnostic(error).slice(0, 300)
    }
    result.repositories.push(entry)
  }
  return result
}
