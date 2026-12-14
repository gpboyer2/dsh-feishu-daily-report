/**
 * @file 注释违规基线：把存量违规登记成台账，棘轮式只许减不许增。
 *
 * 键是「文件路径 + 注释正文指纹」，不含行号：代码上下移动、块位置变化都不会让台账失效，
 * 只有注释正文真的改了才算换了一条，逼迫改动者按新标准写。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** 基线文件结构版本，字段变了就递增。 */
export const BASELINE_VERSION = 1;

/** 注释正文的稳定指纹：只看内容，忽略缩进与行号。 */
export function fingerprint(contents) {
  const payload = contents.map((line) => line.trim()).filter(Boolean).join('\n');
  return crypto.createHash('sha256').update(payload).digest('hex').slice(0, 12);
}

/** 同一文件里正文完全相同的注释块会有多个，用出现序号区分，返回 键 → 条目。 */
export function buildBaselineIndex(items) {
  const seen = new Map();
  const index = new Map();
  for (const item of items) {
    const id = `${item.file}::${item.hash}`;
    const times = (seen.get(id) || 0) + 1;
    seen.set(id, times);
    index.set(times === 1 ? id : `${id}#${times}`, item);
  }
  return index;
}

/** 读基线：文件不存在按空台账处理；格式损坏直接抛错并带上路径，不静默吞掉。 */
export function loadBaseline(file) {
  if (!fs.existsSync(file)) {
    return { version: BASELINE_VERSION, keys: new Set() };
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`注释基线读不出来：${file}（${error.message}）`);
  }
  const keys = Array.isArray(parsed.keys) ? parsed.keys : [];
  return { version: parsed.version || BASELINE_VERSION, keys: new Set(keys) };
}

/** 写基线：键排序后落盘，保证每次生成的 diff 只反映真实的增减。 */
export function saveBaseline(file, keys, extra = {}) {
  const body = { version: BASELINE_VERSION, ...extra, count: keys.size, keys: [...keys].sort() };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
}

/** 与台账比对：fresh 是本次新冒出来的违规，stale 是已经修好可以销账的条目。 */
export function compareBaseline(currentKeys, baselineKeys) {
  const fresh = [...currentKeys].filter((key) => !baselineKeys.has(key)).sort();
  const stale = [...baselineKeys].filter((key) => !currentKeys.has(key)).sort();
  return { fresh, stale };
}