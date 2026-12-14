/**
 * @file 检查器公共工具：仓库根、git 调用、暂存区路径、递归遍历。
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 仓库根目录 */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** 所有检查器共同的跳过目录：依赖、版本库、构建产物、覆盖率、虚拟环境；专项目录各自叠加。 */
export const BASE_SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'target', 'build', 'coverage',
  '.venv', 'venv', '__pycache__', '.tox',
]);

/** 某个检查器实际使用的跳过集合：公共基线叠加它自己的专项目录，口径不再各写一份。 */
export function skipDirs(extra = []) {
  return new Set([...BASE_SKIP_DIRS, ...extra]);
}

/** 当前脚本是否被直接 node 执行（被别的脚本 import 时不成立）。 */
export function isMain(importMetaUrl) {
  if (!process.argv[1]) return false;
  const actual = (file) => {
    try {
      return fs.realpathSync(file);
    } catch {
      return path.resolve(file);
    }
  };
  return actual(process.argv[1]) === actual(fileURLToPath(importMetaUrl));
}

/** 统一走带 quotePath=false 的 git，非 ASCII 路径不转义 */
export function git(args, opts = {}) {
  return execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    maxBuffer: 128 * 1024 * 1024,
    ...opts,
  });
}

/** 绝对路径转 POSIX 相对路径，默认相对仓库根 */
export function rel(abs, base = REPO_ROOT) {
  return path.relative(base, abs).split(path.sep).join('/') || '.';
}

/** 读文件，不存在返回空串：直接读并按 ENOENT 兜底，不在「存在」与「读」之间留竞态窗口 */
export function readIfExists(p) {
  try { return fs.readFileSync(p, 'utf8'); } catch (error) {
    if (error?.code === 'ENOENT') return '';
    throw error;
  }
}

/** 读 JSON：文件不存在返回 fallback；格式损坏直接点名报错，不静默当成空配置。 */
export function readJsonFile(file, fallback = null) {
  if (!fs.existsSync(file)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`${file} 不是合法 JSON：${error.message}`);
  }
}

/** 本次暂存区改动的文件 */
export function stagedFiles(diffFilter = 'ACMR') {
  return git(['diff', '--cached', '--name-only', `--diff-filter=${diffFilter}`])
    .split('\n').map((file) => file.trim()).filter(Boolean);
}

/** 递归收集文件；include 收到文件名与绝对路径，skipDirs 决定不进的目录；目录不存在视作没有文件 */
export function walkFiles(dir, { include = () => true, skipDirs = BASE_SKIP_DIRS } = {}) {
  const out = [];
  const walk = (current) => {
    if (!fs.existsSync(current)) return;
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (skipDirs.has(entry.name)) continue;
      const abs = path.join(current, entry.name);
      if (entry.isDirectory()) walk(abs);
      else if (entry.isFile() && include(entry.name, abs)) out.push(abs);
    }
  };
  walk(dir);
  return out;
}

/** 文件内容摘要：断言「一个字节都没写」时比对改动前后用。 */
export function fileDigest(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}