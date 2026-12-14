#!/usr/bin/env node
/** 取数 CLI：只收集提交，不生成日报、不发送消息。 */
import { writeJson } from '../utils/file.js'
import { arg, emit } from '../utils/cli.js'
import { dateInTimezone } from '../utils/time.js'
import { readConfig } from '../src/config.js'
import { collectRepositories } from '../src/collect.js'

const config = readConfig()
const date = arg('date', dateInTimezone())
const since = arg('since', `${date} 00:00:00`)
const until = arg('until', null)
const result = collectRepositories(config, { date, since, until })
emit(result)
const dump = `/tmp/cc-feishu-daily-report-${date}.json`
writeJson(dump, result)
process.stderr.write(`dump: ${dump}\n`)
