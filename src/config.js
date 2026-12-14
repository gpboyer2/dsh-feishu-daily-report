import fs from 'node:fs'
import path from 'node:path'
import { readJson, writeJson, readTextIfExists, writeText } from '../utils/file.js'
import { isJsonObject } from '../utils/json.js'
import { parseTime, validateTimezone } from '../utils/time.js'
import { mergeUnique } from '../utils/array.js'
import { pickOwn } from '../utils/object.js'
import { CONFIG_PATH, PLUGIN_DIR } from './paths.js'

const DEFAULT_PROMPT_FILE = 'prompt.txt'
export const PROMPT_EXAMPLE_PATH = path.join(PLUGIN_DIR, `${DEFAULT_PROMPT_FILE}.example`)

/** prompt 既可以是提示词正文，也可以是指向文本文件的路径（相对配置文件所在目录）。 */
export function promptFilePath(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text || text.length > 260 || /[\r\n]/.test(text)) return null
  if (!/\.(txt|md|markdown|prompt)$/i.test(text)) return null
  return path.resolve(path.dirname(CONFIG_PATH), text)
}

/** 真正生效的提示词；默认 prompt.txt 缺失时从随包示例补一份，指向别的缺失文件直接报错。 */
export function resolvePrompt(config) {
  const value = typeof config?.prompt === 'string' ? config.prompt : ''
  const file = promptFilePath(value)
  if (!file) return value
  if (!fs.existsSync(file)) {
    const isDefault = file === path.resolve(path.dirname(CONFIG_PATH), DEFAULT_PROMPT_FILE)
    if (!isDefault || !fs.existsSync(PROMPT_EXAMPLE_PATH)) throw new Error(`提示词文件不存在：${file}`)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.copyFileSync(PROMPT_EXAMPLE_PATH, file)
  }
  return readTextIfExists(file)
}

/** Host 首次启动可生成配置；CLI 默认要求配置已经存在。 */
export function readConfig({ seed = false } = {}) {
  if (!fs.existsSync(CONFIG_PATH)) {
    if (!seed) throw new Error(`缺少配置文件：${CONFIG_PATH}`)
    const example = path.join(PLUGIN_DIR, 'config.example.json')
    if (!fs.existsSync(example)) throw new Error(`插件配置不存在：${CONFIG_PATH}`)
    fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true })
    fs.copyFileSync(example, CONFIG_PATH)
  }
  const config = readJson(CONFIG_PATH)
  if (!isJsonObject(config)) throw new Error('配置必须是 JSON 对象')
  return config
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
  if (!isJsonObject(body)) throw new Error('配置请求体必须是 JSON 对象')
  const patch = {}
  for (const key of ['webhook', 'prompt']) {
    if (Object.hasOwn(body, key) && typeof body[key] !== 'string') throw new Error(`${key} 必须是字符串`)
  }
  if (typeof body.webhook === 'string' && body.webhook.trim() && !body.webhook.includes('…')) {
    patch.webhook = body.webhook.trim()
  }
  if (typeof body.prompt === 'string') {
    // 提示词指向文件时，设置页改的是文件内容，配置里只留指针；指向正文时照旧写配置。
    const file = promptFilePath(readHostConfig().prompt)
    if (file) writeText(file, body.prompt)
    else patch.prompt = body.prompt
  }
  for (const key of ['repositories', 'authors']) {
    if (!Object.hasOwn(body, key)) continue
    if (!Array.isArray(body[key]) || body[key].some((item) => typeof item !== 'string')) throw new Error(`${key} 必须是字符串数组`)
    patch[key] = mergeUnique([], body[key].map((item) => item.trim()).filter(Boolean))
  }
  if (Object.hasOwn(body, 'schedule')) {
    if (!isJsonObject(body.schedule)) throw new Error('schedule 必须是 JSON 对象')
    const merged = { enabled: false, mode: 'daily', deadline: '17:00', timezone: 'Asia/Shanghai', ...(readHostConfig().schedule || {}) }
    Object.assign(merged, pickOwn(body.schedule, ['enabled', 'mode', 'time', 'deadline', 'timezone']))
    // 提前量已从产品里去掉：草稿固定提前 30 分钟生成，旧配置里的字段不再写回。
    delete merged.askAheadMinutes
    if (typeof merged.enabled !== 'boolean') throw new Error('定时开关必须是布尔值')
    if (!['daily', 'once'].includes(merged.mode)) throw new Error('定时模式只能是 daily 或 once')
    for (const key of ['time', 'deadline']) {
      if (merged[key] !== undefined) {
        if (typeof merged[key] !== 'string') throw new Error(`${key} 格式应为 HH:mm`)
        parseTime(merged[key])
      }
    }
    try { validateTimezone(merged.timezone) } catch { throw new Error('定时时区无效') }
    patch.schedule = merged
  }
  return patch
}
