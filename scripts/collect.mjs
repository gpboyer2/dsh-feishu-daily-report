#!/usr/bin/env node
/**
 * 收集指定 Git 仓库中「当前用户」当日提交，输出结构化 JSON。
 * 只负责取数，不生成日报、不发送消息 —— 组织语言由模型完成。
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const HERE = path.dirname(new URL(import.meta.url).pathname)
const CONFIG_PATH = process.env.CC_DR_CONFIG || path.resolve(HERE, '../config.json')

function readConfig() {
  if (!fs.existsSync(CONFIG_PATH)) throw new Error(`缺少配置文件：${CONFIG_PATH}`)
  return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'))
}

function git(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 15000,
  }).trim()
}

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

const config = readConfig()
const date = arg('date', new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' }))
const since = arg('since', `${date} 00:00:00`)
const until = arg('until', null)
const repos = config.repositories || []

const result = {
  date,
  since,
  until: until || 'now',
  repositories: [],
}

for (const repoPath of repos) {
  const name = path.basename(repoPath)
  const entry = { name, path: repoPath, author: null, branch: null, commits: [], error: null }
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
    const format = '%H%x1f%ad%x1f%s%x1e'
    const args = [
      'log',
      ...authorFilters.map((name) => `--author=${name}`),
      `--since=${since}`,
      '--date=format:%Y-%m-%d %H:%M',
      `--pretty=format:${format}`,
    ]
    if (until) args.push(`--until=${until}`)
    entry.author = authorFilters.join('|')
    const raw = git(repoPath, args)
    if (raw) {
      entry.commits = raw.split('\x1e').map((block) => block.trim()).filter(Boolean).map((block) => {
        const [hash, time, subject] = block.split('\x1f')
        return { hash: (hash || '').slice(0, 8), time: time || '', subject: subject || '' }
      })
    }
  } catch (error) {
    entry.error = String(error?.stderr || error?.message || error).slice(0, 300)
  }
  result.repositories.push(entry)
}

const out = JSON.stringify(result, null, 2)
process.stdout.write(out + '\n')
const dump = `/tmp/cc-feishu-daily-report-${date}.json`
fs.writeFileSync(dump, out, 'utf8')
process.stderr.write(`dump: ${dump}\n`)
