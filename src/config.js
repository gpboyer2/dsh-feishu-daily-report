import fs from 'node:fs'
import path from 'node:path'
import { readJson, writeJson, readTextIfExists, writeText } from '../utils/file.js'
import { withFileLock, writeJsonLocked, LockLostError } from '../utils/lock.js'
import { isJsonObject } from '../utils/json.js'
import { mergeUnique } from '../utils/array.js'
import { pickOwn } from '../utils/object.js'
import { parseSchedule } from './schedule.js'
import { CONFIG_PATH, PLUGIN_DIR, PLUGIN_STATE_DIR } from './paths.js'

const DEFAULT_PROMPT_FILE = 'prompt.txt'
const CONFIG_LOCK = path.join(PLUGIN_STATE_DIR, 'config.lock')
export const PROMPT_EXAMPLE_PATH = path.join(PLUGIN_DIR, `${DEFAULT_PROMPT_FILE}.example`)

/** prompt 既可以是提示词正文，也可以是指向文本文件的路径（相对配置文件所在目录）。 */
export function promptFilePath(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text || text.length > 260 || /[\r\n]/.test(text)) return null
  if (!/\.(txt|md|markdown|prompt)$/i.test(text)) return null
  // 指针只限配置目录之内：不接受 .. 越界，也不接受绝对路径。
  if (path.isAbsolute(text) || text.split(/[\\/]/).includes('..')) return null
  return path.resolve(path.dirname(CONFIG_PATH), text)
}

/** 真正生效的提示词；默认 prompt.txt 缺失时从随包示例补一份，指向别的缺失文件直接报错。 */
export function resolvePrompt(config) {
  const value = typeof config?.prompt === 'string' ? config.prompt : ''
  const file = promptFilePath(value)
  if (!file) {
    const looksLikePath = /\.(txt|md|markdown|prompt)$/i.test(value.trim())
    if (looksLikePath && (value.includes('..') || path.isAbsolute(value.trim()))) {
      throw new Error(`提示词文件只能放在配置目录内：${value}`)
    }
    return value
  }
  if (!fs.existsSync(file)) {
    const isDefault = file === path.resolve(path.dirname(CONFIG_PATH), DEFAULT_PROMPT_FILE)
    if (!isDefault || !fs.existsSync(PROMPT_EXAMPLE_PATH)) throw new Error(`提示词文件不存在：${file}`)
    writeText(file, readTextIfExists(PROMPT_EXAMPLE_PATH))
  }
  return readTextIfExists(file)
}

/** Host 首次启动可生成配置；CLI 默认要求配置已经存在。 */
export function readConfig({ seed = false } = {}) {
  if (!fs.existsSync(CONFIG_PATH)) {
    if (!seed) throw new Error(`缺少配置文件：${CONFIG_PATH}`)
    const example = path.join(PLUGIN_DIR, 'config.example.json')
    if (!fs.existsSync(example)) throw new Error(`插件配置不存在：${CONFIG_PATH}`)
    writeJson(CONFIG_PATH, readJson(example))
  }
  const config = readJson(CONFIG_PATH)
  if (!isJsonObject(config)) throw new Error('配置必须是 JSON 对象')
  return config
}

export function readHostConfig() {
  return readConfig({ seed: true })
}

/** 随包示例里的仓库候选：页面未勾选的来源也来自这里，候选与样例只定义一次。 */
export function exampleRepositories() {
  try {
    const example = readJson(path.join(PLUGIN_DIR, 'config.example.json'))
    return Array.isArray(example?.repositories) ? example.repositories.filter((item) => typeof item === 'string') : []
  } catch {
    return []
  }
}

/** 日报署名：优先取 authors 里的中文名，取不到就退回第一个作者。 */
export function displayName(config) {
  const authors = (config.authors || []).filter(Boolean)
  return authors.find((name) => /[\u4e00-\u9fa5]/.test(name)) || authors[0] || '我'
}

export function writeConfig(patch) {
  return writeJsonLocked(CONFIG_LOCK, CONFIG_PATH, () => ({ ...readHostConfig(), ...patch }))
}

/** 只校验并构造变更，不落盘；提示词写文件以意图返回，由 applyConfig 在全部校验通过后执行。 */
export function configPatch(body, current = readHostConfig()) {
  if (!isJsonObject(body)) throw new Error('配置请求体必须是 JSON 对象')
  const patch = {}
  for (const key of ['webhook', 'prompt']) {
    if (Object.hasOwn(body, key) && typeof body[key] !== 'string') throw new Error(`${key} 必须是字符串`)
  }
  if (typeof body.webhook === 'string' && body.webhook.trim() && !body.webhook.includes('…')) {
    patch.webhook = body.webhook.trim()
  }
  let promptWrite = null
  if (typeof body.prompt === 'string') {
    // 提示词指向文件时，设置页改的是文件内容，配置里只留指针；指向正文时照旧写配置。
    const file = promptFilePath(current.prompt)
    if (file) promptWrite = { file, text: body.prompt }
    else patch.prompt = body.prompt
  }
  for (const key of ['repositories', 'authors']) {
    if (!Object.hasOwn(body, key)) continue
    if (!Array.isArray(body[key]) || body[key].some((item) => typeof item !== 'string')) throw new Error(`${key} 必须是字符串数组`)
    patch[key] = mergeUnique([], body[key].map((item) => item.trim()).filter(Boolean))
  }
  if (Object.hasOwn(body, 'schedule')) {
    if (!isJsonObject(body.schedule)) throw new Error('schedule 必须是 JSON 对象')
    const incoming = pickOwn(body.schedule, ['enabled', 'mode', 'time', 'deadline', 'timezone'])
    const merged = { ...parseSchedule(current.schedule), ...incoming }
    // 只带 time 的旧请求按 time 改时间，不被已有 deadline 遮蔽。
    if (incoming.time !== undefined && incoming.deadline === undefined) delete merged.deadline
    // 规范化同时丢掉 askAheadMinutes：草稿固定提前 30 分钟生成。
    patch.schedule = parseSchedule(merged)
  }
  return { patch, promptWrite }
}

/** 先校验后落盘：任何一项不合法都抛错，此时配置与提示词文件都不会被改动。 */
export function applyConfig(body) {
  return withFileLock(CONFIG_LOCK, (guard) => {
    const current = readHostConfig()
    const { patch, promptWrite } = configPatch(body, current)
    const existed = promptWrite ? fs.existsSync(promptWrite.file) : false
    const previous = promptWrite ? readTextIfExists(promptWrite.file) : ''
    if (promptWrite) {
      guard()
      writeText(promptWrite.file, promptWrite.text)
    }
    const next = { ...current, ...patch }
    try {
      guard()
      writeJson(CONFIG_PATH, next)
    } catch (error) {
      // 配置没写进去时回滚提示词；锁已易主则不回滚，guard 失败时只抛原错误。
      if (promptWrite) {
        try {
          guard()
          if (existed) writeText(promptWrite.file, previous)
          else fs.unlinkSync(promptWrite.file)
        } catch (rollbackError) {
          if (rollbackError instanceof LockLostError) throw error
          /* 真正的回滚 IO 失败只能如实报错 */
        }
      }
      throw error
    }
    return next
  })
}
