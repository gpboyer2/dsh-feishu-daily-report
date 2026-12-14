import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/** 不经过 shell，保留脚本的 JSON 输出协议。 */
export async function runJsonScript(script, args = [], { timeout = 15000 } = {}) {
  const { stdout } = await execFileAsync(process.execPath, [script, ...args], {
    encoding: 'utf8', timeout,
  })
  return JSON.parse(stdout.trim())
}

export function git(cwd, args, { env } = {}) {
  return execFileSync('git', args, {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000,
    ...(env ? { env: { ...process.env, ...env } } : {}),
  }).trim()
}
