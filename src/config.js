import fs from 'node:fs'
import path from 'node:path'
import { readJson, writeJson } from '../utils/file.js'
import { CONFIG_PATH, PLUGIN_DIR } from './paths.js'

/** Host 首次启动可生成配置；CLI 默认要求配置已经存在。 */
export function readConfig({ seed = false } = {}) {
  if (!fs.existsSync(CONFIG_PATH)) {
    if (!seed) throw new Error(`缺少配置文件：${CONFIG_PATH}`)
    const example = path.join(PLUGIN_DIR, 'config.example.json')
    if (!fs.existsSync(example)) throw new Error(`插件配置不存在：${CONFIG_PATH}`)
    fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true })
    fs.copyFileSync(example, CONFIG_PATH)
  }
  return readJson(CONFIG_PATH)
}

export function readHostConfig() {
  return readConfig({ seed: true })
}

/** 日报署名：优先取 authors 里的中文名，取不到就退回第一个作者。 */
export function displayName(config) {
  const authors = (config.authors || []).filter(Boolean)
  return authors.find((name) => /[\u4e00-\u9fa5]/.test(name)) || authors[0] || '我'
}

export function writeConfig(patch) {
  const next = { ...readHostConfig(), ...patch }
  writeJson(CONFIG_PATH, next)
  return next
}

/** 只接受设置页允许更新的字段，不用掩码覆盖真实 Webhook。 */
export function configPatch(body) {
  const patch = {}
  if (typeof body.webhook === 'string' && body.webhook.trim() && !body.webhook.includes('…')) {
    patch.webhook = body.webhook.trim()
  }
  if (typeof body.prompt === 'string') patch.prompt = body.prompt
  for (const key of ['repositories', 'authors']) {
    if (Array.isArray(body[key])) patch[key] = body[key].map((item) => String(item).trim()).filter(Boolean)
  }
  if (body.schedule && typeof body.schedule === 'object') {
    const merged = { ...(readHostConfig().schedule || {}), ...body.schedule }
    if (!['daily', 'once'].includes(merged.mode)) throw new Error('定时模式只能是 daily 或 once')
    for (const key of ['time', 'deadline']) {
      if (merged[key] !== undefined && !/^\d{1,2}:\d{2}$/.test(String(merged[key]))) throw new Error(`${key} 格式应为 HH:mm`)
    }
    if (merged.askAheadMinutes !== undefined && (!Number.isFinite(Number(merged.askAheadMinutes)) || Number(merged.askAheadMinutes) < 1)) {
      throw new Error('提前询问分钟数必须是不小于 1 的数字')
    }
    patch.schedule = merged
  }
  return patch
}
