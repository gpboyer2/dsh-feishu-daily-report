#!/usr/bin/env node
/** 取数 CLI：只收集提交，不生成日报、不发送消息。 */
import fs from 'node:fs'
import path from 'node:path'
import { writeJson, PRIVATE_DIR_MODE } from '../utils/file.js'
import { arg, emit } from '../utils/cli.js'
import { readConfig } from '../src/config.js'
import { collectRepositories } from '../src/collect.js'
import { assertDate, businessDate } from '../src/schedule.js'
import { PLUGIN_STATE_DIR } from '../src/paths.js'

/** 取数快照只留最近 7 天，避免状态目录无限增长。 */
const KEEP_DAYS = 7

export function isOldDump(name, date, today) {
  const match = /^collect-(\d{4}-\d{2}-\d{2})\.json$/.exec(name)
  if (!match || match[1] === today || match[1] === date) return false
  return (Date.parse(today + 'T00:00:00Z') - Date.parse(match[1] + 'T00:00:00Z')) > KEEP_DAYS * 86400000
}

function sweepOldDumps(date, today) {
  try {
    for (const name of fs.readdirSync(PLUGIN_STATE_DIR)) {
      // 归属只由文件名里的日期决定，不看可变的 mtime：并发重写不会让旧日期文件变成新快照。
      if (isOldDump(name, date, today)) {
        try { fs.unlinkSync(path.join(PLUGIN_STATE_DIR, name)) } catch { /* 已被清掉 */ }
      }
    }
  } catch { /* 目录还不存在 */ }
}

const config = readConfig()
const date = assertDate(arg('date', businessDate(config)))
const today = businessDate(config)
const result = collectRepositories(config, { date, since: arg('since', null), until: arg('until', null) })
emit(result)
// 取数结果含提交内容，落在私有状态目录而不是世界可读的 /tmp。
const dump = path.join(PLUGIN_STATE_DIR, `collect-${date}.json`)
writeJson(dump, result, { directoryMode: PRIVATE_DIR_MODE })
sweepOldDumps(date, today)
process.stderr.write(`dump: ${dump}\n`)
