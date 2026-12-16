import fs from 'node:fs'
import path from 'node:path'
import { git } from '../utils/process.js'

/** 目录存在且带 .git 才算 Git 仓库。 */
export function isGitRepo(repoPath) {
  return fs.existsSync(repoPath) && fs.existsSync(path.join(repoPath, '.git'))
}

/** 读取单个仓库当前生效的 Git 身份；仓库不存在或不是仓库返回 null。 */
export function readRepoIdentity(repoPath) {
  if (!isGitRepo(repoPath)) return null
  const read = (key) => {
    try { return git(repoPath, ['config', key]) } catch { return '' }
  }
  return { name: read('user.name'), email: read('user.email') }
}

/** 每次取数都从各仓库当前 Git 配置读取本人身份，跨仓库去重。 */
export function readIdentities(config) {
  const names = []
  const emails = []
  for (const repoPath of config.repositories || []) {
    const identity = readRepoIdentity(repoPath)
    if (!identity) continue
    if (identity.name && !names.includes(identity.name)) names.push(identity.name)
    if (identity.email && !emails.includes(identity.email)) emails.push(identity.email)
  }
  return { names, emails }
}

/** 日报署名：优先取自动读到的中文名，取不到就退回第一个名字。 */
export function displayName(config) {
  const { names } = readIdentities(config)
  return names.find((name) => /[\u4e00-\u9fa5]/.test(name)) || names[0] || '我'
}
