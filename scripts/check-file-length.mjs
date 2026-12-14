#!/usr/bin/env node
/**
 * @file 业务代码单文件行数检查器：超长文件必须按职责拆分，上限由 MAX_LINES 决定。
 * 用法：node scripts/check-file-length.mjs [--all]；退出码 0 = 合规，1 = 超长。
 * 用法：node scripts/check-file-length.mjs [--all|--baseline|--update-baseline]；退出码 0 = 合规。
 */
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, git, isMain, rel, stagedFiles, walkFiles } from './check-utils/common.mjs';

/** 单文件行数上限 */
export const MAX_LINES = 1200;

/** 业务代码所在目录，相对仓库根；根级 client.js 是 esbuild 产物，不按业务代码审 */
export const BUSINESS_DIRS = [
  'src',
  'utils',
  'scripts',
];

/** 参与检查的源码扩展名 */
const CODE_EXTS = new Set(['.java', '.vue', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py']);

/** 永远不进的目录：依赖、构建产物、覆盖率、虚拟环境 */
const SKIP_DIRS = new Set([
  'node_modules', 'dist', 'build', 'coverage', '.git', '.vite',
  'target', '.venv', '__pycache__', 'tests', '__tests__',
]);

/** 测试文件不算业务代码 */
const TEST_FILE = /\.(spec|test)\.[^.]+$|(Test|Tests)\.java$|^test_.*\.py$|.*_test\.py$/;

/** 统计文件行数，口径与 wc -l 一致 */
export function countLines(text) {
  if (text.length === 0) return 0;
  const breaks = text.split('\n').length - 1;
  return text.endsWith('\n') ? breaks : breaks + 1;
}

/** 是否算业务代码文件 */
function isBusinessCodeFile(absPath) {
  const base = path.basename(absPath);
  if (TEST_FILE.test(base)) return false;
  return CODE_EXTS.has(path.extname(base).toLowerCase());
}

/** 扫描业务代码，返回扫描结果与超长清单 */
export function scanBusinessFiles({ root = REPO_ROOT, dirs = BUSINESS_DIRS } = {}) {
  const absFiles = [];
  for (const dir of dirs) {
    const absDir = path.join(root, dir);
    if (fs.existsSync(absDir)) absFiles.push(...walkFiles(absDir, { include: isBusinessCodeFile, skipDirs: SKIP_DIRS }));
  }

  const scanned = [];
  const violations = [];
  for (const abs of absFiles) {
    const file = rel(abs, root);
    const lines = countLines(fs.readFileSync(abs, 'utf8'));
    scanned.push({ file, lines });
    if (lines > MAX_LINES) violations.push({ file, lines, over: lines - MAX_LINES });
  }

  scanned.sort((a, b) => a.file.localeCompare(b.file));
  violations.sort((a, b) => b.over - a.over);
  return { maxLines: MAX_LINES, scanned, violations };
}

/** 存量台账：登记已超长文件的当前行数，棘轮式只许缩小 */
const BASELINE_PATH = path.join(REPO_ROOT, 'scripts', 'check-utils', 'file-length-baseline.json');

/** 读存量台账：文件不存在按空台账处理，格式损坏直接抛错 */
export function loadLengthBaseline(file = BASELINE_PATH) {
  if (!fs.existsSync(file)) {
    return { version: 1, maxLines: MAX_LINES, files: {} };
  }
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  return { version: parsed.version || 1, maxLines: parsed.maxLines || MAX_LINES, files: parsed.files || {} };
}

/** 与台账比对：新增/加长是违规，降到上限以内是可销账条目 */
export function compareLengthBaseline(scanned, baseline) {
  const fresh = [];
  const grown = [];
  for (const item of scanned) {
    if (item.lines <= MAX_LINES) continue;
    const known = baseline.files[item.file];
    if (known === undefined) fresh.push(item);
    else if (item.lines > known) grown.push({ ...item, base: known });
  }
  const stale = Object.entries(baseline.files)
    .filter(([file, known]) => {
      const current = scanned.find((item) => item.file === file);
      return !current || current.lines <= MAX_LINES || current.lines < known;
    })
    .map(([file, known]) => ({ file, base: known }));
  return { fresh, grown, stale };
}

/** 写台账：只允许登记当前超长文件，行数按现状记录 */
export function saveLengthBaseline(scanned, file = BASELINE_PATH) {
  const files = {};
  for (const item of scanned) {
    if (item.lines > MAX_LINES) files[item.file] = item.lines;
  }
  const body = { version: 1, maxLines: MAX_LINES, count: Object.keys(files).length, files };
  fs.writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
}

/** 本次暂存新增、修改或改名的业务代码文件 */
function stagedChanged() {
  return stagedFiles('ACMR')
    .filter((file) => BUSINESS_DIRS.some((dir) => file === dir || file.startsWith(dir + '/')))
    .filter((file) => isBusinessCodeFile(file));
}

/** HEAD 版本的行数；新增文件在 HEAD 里不存在，按 0 行处理。 */
function headLineCount(file) {
  try {
    return countLines(git(['show', `HEAD:${file}`]));
  } catch {
    // git show 失败只有一种情况：本次新增文件在 HEAD 里没有，整份都算本次新增
    return 0;
  }
}

function report(scanned, violations, scope, full) {
  if (violations.length === 0) {
    const maxFile = scanned.reduce((best, cur) => (cur.lines > best.lines ? cur : best), { lines: 0, file: '' });
    const suffix = full ? `（当前最大 ${maxFile.lines} 行：${maxFile.file}）` : '';
    console.log(`行数合规：${scope}，均未超过 ${MAX_LINES} 行或台账登记值${suffix}`);
    process.exit(0);
  }

  console.error(`❌ 业务代码文件超长 ${violations.length} 个（上限 ${MAX_LINES} 行）：\n`);
  for (const v of violations) {
    const added = v.added > 0 ? `，本次 +${v.added} 行` : '';
    console.error(`  · ${v.file}  ${v.lines} 行（超出 ${v.over} 行${added}）`);
  }
  console.error('\n拆法：按职责把文件切成几个模块，每个文件只留一件事；不要靠压缩排版过关。');
  process.exit(1);
}

function checkAgainstBaseline(update) {
  const { scanned } = scanBusinessFiles();
  if (scanned.length === 0) {
    console.error('❌ 一个业务代码文件都没扫到：检查范围配错了（应为 src / utils / scripts 下的 js / mjs）。');
    process.exit(1);
  }
  const baseline = loadLengthBaseline();
  const { fresh, grown, stale } = compareLengthBaseline(scanned, baseline);

  if (update) {
    // 首次建账允许把现有超长文件一次性登记；之后只许收缩
    const firstRun = !fs.existsSync(BASELINE_PATH);
    if (!firstRun && (fresh.length || grown.length)) {
      console.error(`❌ 拒绝写台账：还有 ${fresh.length + grown.length} 个文件新增超长或继续加长，先拆掉再加 --update-baseline。`);
      process.exit(1);
    }
    if (grown.length) {
      console.error(`❌ 拒绝写台账：${grown.length} 个文件比台账还在加长，先拆回原行数再加 --update-baseline。`);
      process.exit(1);
    }
    saveLengthBaseline(scanned);
    console.log(`行数台账已收缩：登记 ${Object.keys(loadLengthBaseline().files).length} 个存量超长文件，销账 ${stale.length} 条。`);
    process.exit(0);
  }

  if (fresh.length || grown.length) {
    console.error(`❌ 行数台账不允许新增或加长（上限 ${MAX_LINES} 行）：\n`);
    for (const item of fresh) console.error(`  · 新增超长 ${item.file}  ${item.lines} 行（超出 ${item.lines - MAX_LINES} 行）`);
    for (const item of grown) console.error(`  · 继续加长 ${item.file}  ${item.lines} 行（台账 ${item.base} 行，本次 +${item.lines - item.base} 行）`);
    console.error('\n拆法：按职责把文件切成几个模块，每个文件只留一件事；不要靠压缩排版过关。');
    process.exit(1);
  }

  if (stale.length) {
    console.log(`行数台账可销账：${stale.length} 个文件已不再超长，跑 node scripts/check-file-length.mjs --update-baseline 收缩台账`);
  }
  console.log(`行数台账通过：存量 ${Object.keys(baseline.files).length} 个，本次无新增、无加长。`);
  process.exit(0);
}

function main() {
  if (process.argv.includes('--update-baseline')) {
    checkAgainstBaseline(true);
    return;
  }
  if (process.argv.includes('--baseline')) {
    checkAgainstBaseline(false);
    return;
  }
  if (process.argv.includes('--all')) {
    const { scanned, violations } = scanBusinessFiles();
    if (scanned.length === 0) {
      console.error('❌ 一个业务代码文件都没扫到：检查范围配错了（应为 src / utils / scripts 下的 js / mjs）。');
      process.exit(1);
    }
    report(scanned, violations, `全仓库 ${scanned.length} 个业务代码文件`, true);
    return;
  }

  const files = stagedChanged();
  if (files.length === 0) {
    console.log('行数合规：暂存区没有改动的业务代码文件');
    process.exit(0);
  }

  const scanned = [];
  const violations = [];
  const baseline = loadLengthBaseline();
  for (const file of files) {
    const lines = countLines(fs.readFileSync(path.join(REPO_ROOT, file), 'utf8'));
    scanned.push({ file, lines });
    if (lines <= MAX_LINES) continue;
    // 台账里登记过的存量文件，按台账行数放宽；没登记过的按 HEAD 行数判增量
    const allowed = baseline.files[file] ?? 0;
    if (allowed > 0 && lines <= allowed) {
      console.warn(`提示：${file} 存量超长 ${lines} 行，未超过台账 ${allowed} 行；建议后续按职责拆分。`);
      continue;
    }
    const headLines = headLineCount(file);
    if (allowed === 0 && headLines > 0 && lines <= headLines) {
      console.warn(`提示：${file} 既有 ${lines} 行，本次没有继续加长；建议后续按职责拆分。`);
      continue;
    }
    violations.push({ file, lines, over: lines - MAX_LINES, added: lines - headLines });
  }
  report(scanned, violations, `本次改动 ${files.length} 个业务代码文件`, false);
}

if (isMain(import.meta.url)) main();
