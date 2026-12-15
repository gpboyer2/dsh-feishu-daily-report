import { displayName, resolvePrompt } from './config.js'
import { CONFIG_PATH, COLLECT, PLUGIN_STATE_DIR, SEND } from './paths.js'

/** 取数说明：完整写进会话提示词，命令与落盘路径按插件运行时位置生成。 */
export function collectGuide(date) {
  return [
    '最终目的：生成符合团队规范、排版美观、各部门各岗位同事一眼就能明白用户今天做了哪些工作，工作内容都是有价值的。',
    '',
    '```bash',
    `node ${COLLECT} --date ${date}`,
    '```',
    '输出 JSON：`date` / `since` / `repositories[].{name, author, branch, commits[{hash,time,subject}], error}`。',
    `同时落盘 ${PLUGIN_STATE_DIR}/collect-${date}.json。`,
    '',
    '- 只取每个仓库 `git config user.name` 对应的提交；若配置里有 `authors`，则以 `authors` 为准（跨仓库作者名不一致时用它统一匹配），严禁混入他人提交。',
    '- 若用户指定了日期或时间范围，加 `--since="YYYY-MM-DD 00:00:00"` / `--until=...`。',
    '- 若某个仓库 `error` 非空，在日报里如实说明「该仓库未取到提交」，不要编造。',
    '- 若所有仓库都没有提交，**不要发送空日报**，直接告诉用户今天没有提交。',
  ].join('\n')
}

/** 预览与草稿会话共用的日报上下文：配置文件、日期署名与提示词。 */
export function reportContext(config, date, extra = '') {
  return [
    `配置文件：${CONFIG_PATH}`,
    `日期：${date}；署名：${displayName(config)}${extra}`,
    `日报提示词（格式、文风、条数一律以它为准）：\n${resolvePrompt(config) || '（未配置提示词）'}`,
  ].join('\n')
}

/** 发送命令：脚本保证同一天只发一次。 */
export function sendCommand(date, draft) {
  return `node ${SEND} --text-file ${draft} --date ${date}`
}
