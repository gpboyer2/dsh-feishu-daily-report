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

function sweepOldDumps() {
  try {
    for (const name of fs.readdirSync(PLUGIN_STATE_DIR)) {
      if (!/^collect-\d{4}-\d{2}-\d{2}\.json$/.test(name)) continue
      const file = path.join(PLUGIN_STATE_DIR, name)
      try {
        if (Date.now() - fs.statSync(file).mtimeMs > KEEP_DAYS * 86400000) fs.unlinkSync(file)
      } catch { /* 已被清掉 */ }
    }
  } catch { /* 目录还不存在 */ }
}

const config = readConfig()
const date = assertDate(arg('date', businessDate(config)))
const result = collectRepositories(config, { date, since: arg('since', null), until: arg('until', null) })
emit(result)
// 取数结果含提交内容，落在私有状态目录而不是世界可读的 /tmp。
const dump = path.join(PLUGIN_STATE_DIR, `collect-${date}.json`)
writeJson(dump, result, { directoryMode: PRIVATE_DIR_MODE })
sweepOldDumps()
process.stderr.write(`dump: ${dump}\n`)
