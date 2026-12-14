#!/usr/bin/env node
/**
 * @file 配置链检查器：package.json 的入口与补丁、pre-commit 引用的检查器、配置样例与真实配置的键、入库文件里的密钥，逐段对上。
 * 只比名字与来源，不解析语义；哪里对不上就点名到键或文件。
 * 用法：node scripts/check-config-plumbing.mjs；退出码 0 = 合规，1 = 有断口。
 */
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, git, isMain } from './check-utils/common.mjs';

const PKG_FILE = 'package.json';
const HOOK_FILE = '.githooks/pre-commit';
const CONFIG_EXAMPLE = 'config.example.json';
const CONFIG_RUNTIME = 'config.json';
const PROMPT_EXAMPLE = 'prompt.txt.example';

/** 飞书机器人 Webhook：带 token 的完整地址，入库即泄露 */
const WEBHOOK = /open\.feishu\.cn\/open-apis\/bot\/v2\/hook\/[A-Za-z0-9-]+/;

/** 读 JSON；文件不存在返回 null，解析失败直接抛错，不静默当成空配置 */
function readJson(file) {
  const abs = path.join(REPO_ROOT, file);
  if (!fs.existsSync(abs)) return null;
  try {
    return JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch (error) {
    throw new Error(`${file} 不是合法 JSON：${error.message}`);
  }
}

/** package.json 里声明的入口、导出与补丁文件都得真的存在 */
export function checkPackageEntries(pkg) {
  const issues = [];
  const exists = (file) => fs.existsSync(path.join(REPO_ROOT, file));
  if (pkg.main && !exists(pkg.main)) issues.push(`main 指向的 ${pkg.main} 不存在`);
  for (const [name, target] of Object.entries(pkg.exports ?? {})) {
    const file = typeof target === 'string' ? target : target?.default;
    if (!file) continue;
    // 通配导出（如 ./locale/*.json）是按需提供的可选资源，目录可以不存在，只审写死的文件
    if (file.includes('*')) continue;
    if (!exists(file)) issues.push(`exports「${name}」指向的 ${file} 不存在`);
  }
  const patch = pkg.dsh?.bundle?.patch;
  if (patch && !exists(patch)) issues.push(`dsh.bundle.patch 指向的 ${patch} 不存在`);
  return issues;
}

/** pre-commit 里调用的脚本都得存在：钩子写了、文件没跟上来，提交时才会炸 */
export function checkHookScripts(hookText) {
  const issues = [];
  const called = new Set();
  for (const match of hookText.matchAll(/(?:node|bash|sh)\s+"\$root\/([^"]+)"/g)) called.add(match[1]);
  for (const file of called) {
    if (!fs.existsSync(path.join(REPO_ROOT, file))) issues.push(`${HOOK_FILE} 调用的 ${file} 不存在`);
  }
  if (called.size === 0) issues.push(`${HOOK_FILE} 里没有解析出任何检查器调用，钩子可能写坏了`);
  return issues;
}

/** 把对象的键拍平成「a.b.c」集合，数组只记下标个数 */
export function flattenKeys(value, prefix = '') {
  const keys = new Set();
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return keys;
  for (const [key, child] of Object.entries(value)) {
    const full = prefix ? `${prefix}.${key}` : key;
    keys.add(full);
    for (const nested of flattenKeys(child, full)) keys.add(nested);
  }
  return keys;
}

/** 历史兼容键：真实配置里留着不算断口，保存时会被迁移成 deadline。 */
const LEGACY_KEYS = new Set(['schedule.time', 'schedule.askAheadMinutes'])

/** 样例与真实配置的键要一一对上：真实配置多出来的键，样例里也得有，否则别人照着样例填会漏 */
export function checkConfigKeys(example, runtime) {
  if (!example) return [`缺少 ${CONFIG_EXAMPLE}：没有样例，别人不知道该怎么填`];
  const exampleKeys = flattenKeys(example);
  if (!runtime) return [];
  const issues = [];
  for (const key of flattenKeys(runtime)) {
    if (LEGACY_KEYS.has(key) || exampleKeys.has(key)) continue;
    issues.push(`${CONFIG_RUNTIME} 的键 ${key} 在 ${CONFIG_EXAMPLE} 里没有`);
  }
  return issues;
}

/** 入库文件里不许出现带 token 的 Webhook：样例、文档、脚本都不行 */
export function checkNoSecretInTracked() {
  const issues = [];
  const tracked = git(['ls-files']).split('\n').map((file) => file.trim()).filter(Boolean);
  for (const file of tracked) {
    const abs = path.join(REPO_ROOT, file);
    if (!fs.existsSync(abs)) continue;
    let text;
    try {
      text = fs.readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    const hit = text.match(WEBHOOK);
    if (hit) issues.push(`${file} 里有真实 Webhook（${hit[0].slice(0, 48)}…），入库即泄露，改成空串`);
  }
  return issues;
}

/** 样例文件本身要齐：提示词样例不能缺，也不能是空的 */
export function checkExamples() {
  const issues = [];
  const abs = path.join(REPO_ROOT, PROMPT_EXAMPLE);
  if (!fs.existsSync(abs)) issues.push(`缺少 ${PROMPT_EXAMPLE}：没有样例，别人不知道提示词该怎么写`);
  else if (fs.readFileSync(abs, 'utf8').trim() === '') issues.push(`${PROMPT_EXAMPLE} 是空的`);
  return issues;
}

function main() {
  const pkg = readJson(PKG_FILE);
  const hookText = fs.existsSync(path.join(REPO_ROOT, HOOK_FILE))
    ? fs.readFileSync(path.join(REPO_ROOT, HOOK_FILE), 'utf8')
    : '';

  const groups = [
    [`${PKG_FILE} 入口`, pkg ? checkPackageEntries(pkg) : [`缺少 ${PKG_FILE}`]],
    [`${HOOK_FILE} 调用链`, hookText ? checkHookScripts(hookText) : [`缺少 ${HOOK_FILE}：提交前检查不会生效`]],
    ['配置样例', [...checkConfigKeys(readJson(CONFIG_EXAMPLE), readJson(CONFIG_RUNTIME)), ...checkExamples()]],
    ['入库密钥', checkNoSecretInTracked()],
  ];

  const failed = groups.filter(([, issues]) => issues.length > 0);
  if (failed.length === 0) {
    console.log(`配置链合规：${groups.map(([name]) => name).join('、')}逐段对上`);
    process.exit(0);
  }

  console.error('❌ 配置链有断口：\n');
  for (const [name, issues] of failed) {
    console.error(`  ${name}`);
    for (const issue of issues) console.error(`   · ${issue}`);
  }
  console.error('\n改法：入口与钩子引用的文件补齐或改对；样例与真实配置的键保持一致；真实 Webhook 只留在本机 config.json。');
  process.exit(1);
}

if (isMain(import.meta.url)) main();
