import fs from 'node:fs'
import path from 'node:path'
import { errorDiagnostic } from '../utils/error.js'
import { git } from '../utils/process.js'

export function parseGitLog(raw) {
  return raw.split('\x1e').map((block) => block.trim()).filter(Boolean).map((block) => {
    const [hash, time, subject] = block.split('\x1f')
    return { hash: (hash || '').slice(0, 8), time: time || '', subject: subject || '' }
  })
}

/** 单仓库失败只记入该仓库，不中断其余仓库取数。 */
export function collectRepositories(config, { date, since, until }) {
  const result = { date, since, until: until || 'now', repositories: [] }
  for (const repoPath of config.repositories || []) {
    const entry = { name: path.basename(repoPath), path: repoPath, author: null, branch: null, commits: [], error: null }
    if (!fs.existsSync(repoPath) || !fs.existsSync(path.join(repoPath, '.git'))) {
      entry.error = '目录不存在或不是 Git 仓库'
      result.repositories.push(entry)
      continue
    }
    try {
      entry.author = git(repoPath, ['config', 'user.name'])
      entry.branch = git(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD'])
      const authors = (config.authors || []).filter(Boolean)
      const authorFilters = authors.length ? authors : [entry.author].filter(Boolean)
      const args = [
        'log', ...authorFilters.map((name) => `--author=${name}`), `--since=${since}`,
        '--date=format:%Y-%m-%d %H:%M', '--pretty=format:%H%x1f%ad%x1f%s%x1e',
      ]
      if (until) args.push(`--until=${until}`)
      entry.author = authorFilters.join('|')
      entry.commits = parseGitLog(git(repoPath, args))
    } catch (error) {
      entry.error = errorDiagnostic(error).slice(0, 300)
    }
    result.repositories.push(entry)
  }
  return result
}
