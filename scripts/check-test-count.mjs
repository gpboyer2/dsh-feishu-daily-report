#!/usr/bin/env node
/**
 * @file 测试用例总检查器：统计总数上限，审新增/改动用例的空断言与文案断言，并拦「用例读配置/脚本/文档/组件源码」。
 * 通用流程只有这一份；每个仓库用 scripts/check-test-count.json 声明自己的测试组、目录、语言与上限。
 * 用例只在 source-lexer 的代码视图上认：字符串与注释里的 @Test、it( 不算用例，计数与候选清单同一份口径。
 * 用法：node scripts/check-test-count.mjs；--suggest 打印可删清单，--all 全仓库体检测试范围，--update-guard-baseline 重写断言基线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { isMain, REPO_ROOT, git, rel, stagedFiles, walkFiles } from './check-utils/common.mjs';
import {
  collectCandidates,
  collectJsBlocks,
  countCases,
  judgeJs,
  printBiggestFiles,
  printCandidates,
} from './check-utils/test-case-candidates.mjs';
import { runTestGuard } from './check-utils/test-guard.mjs';

/** 配置文件位置 */
const CONFIG_FILE = path.join(REPO_ROOT, 'scripts/check-test-count.json');

/** 仓库配置：测试组、上限、范围基线；引擎不猜布局，缺配置直接报错 */
const CONFIG = readConfig();

/** 用例总数上限：只挡测试无限膨胀，不逼着为凑数合并或删有效用例 */
const LIMIT = CONFIG.limit;

/** 范围体检的存量：这些测试文件读组件源码属于历史欠账，改造时收回，新增同类一律拦 */
const SCOPE_BASELINE = new Set(CONFIG.scopeBaseline ?? []);

/** 计数与体检都跳过的目录：依赖、版本库、构建产物、虚拟环境、本机排查与运行产物 */
const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'target', 'build', 'coverage',
  '.venv', 'venv', '__pycache__', '.tox', '.m2', 'logs', 'local-check', 'output', 'tmp',
]);

/** 工具自测：scripts/ 下的测试文件参与范围体检，但不计入项目用例 */
const TOOL_TEST = /\.(spec|test)\.[cm]?[jt]sx?$|(Test|Tests)\.java$|^test_.*\.py$|.*_test\.py$/;

/** 断言样式 / 文案门禁的存量基线：清完存量后重写，之后零容忍 */
const GUARD_BASELINE = path.join(REPO_ROOT, 'scripts/test-guard-baseline.json');

/** 读仓库配置并编译测试组：缺文件或字段不全就报错，不猜项目布局 */
function readConfig() {
  let raw;
  try {
    raw = fs.readFileSync(CONFIG_FILE, 'utf8');
  } catch {
    throw new Error(`缺少 ${CONFIG_FILE}：用它声明本仓库的测试组、目录与上限，检查器不猜布局`);
  }
  const config = JSON.parse(raw);
  if (!Number.isInteger(config.limit) || !Array.isArray(config.groups) || config.groups.length === 0) {
    throw new Error(`${CONFIG_FILE} 需要 limit（整数）与 groups（非空数组）`);
  }
  return { ...config, groups: config.groups.map(compileGroup) };
}

/**
 * 编译一个测试组：include 认文件名，requirePath 认路径片段，assertPattern 认断言助手。
 *
 * @param {Object} group 配置里的组
 * @returns {Object} 带 include 函数的组
 */
function compileGroup(group) {
  const include = group.include ? new RegExp(group.include) : null;
  const requirePath = group.requirePath ?? null;
  return {
    name: group.name,
    kind: group.kind,
    dirs: group.dirs ?? (group.dir ? [group.dir] : []),
    ui: group.ui === true,
    assertPattern: group.assertPattern ? new RegExp(group.assertPattern) : undefined,
    include: (name, abs) =>
      (!include || include.test(name)) &&
      (!requirePath || abs.split(path.sep).join('/').includes(requirePath)),
  };
}

/** 文件是否落在某个测试组里 */
function inGroup(group, file) {
  const abs = path.join(REPO_ROOT, file);
  return group.dirs.some((dir) => file.startsWith(`${dir}/`)) && group.include(path.posix.basename(file), abs);
}

/** 是否本仓库声明的测试文件 */
function isConfiguredTest(file) {
  return CONFIG.groups.some((group) => inGroup(group, file));
}

/** 按文件统计各套测试的用例条数：解析口径与 --suggest 的候选扫描一致 */
export function collectTests() {
  const rows = [];
  for (const group of CONFIG.groups) {
    for (const dir of group.dirs) {
      const absDir = path.join(REPO_ROOT, dir);
      if (!fs.existsSync(absDir)) continue;
      for (const abs of walkFiles(absDir, { include: group.include, skipDirs: SKIP_DIRS })) {
        const cases = countCases(fs.readFileSync(abs, 'utf8'), group);
        if (cases === 0) continue;
        rows.push({ file: rel(abs), group: group.name, cases });
      }
    }
  }
  return rows;
}

/** 暂存区里该文件的新增行号集合 */
function addedLines(file) {
  const diff = git(['diff', '--cached', '-U0', '--', file]);
  const result = new Set();
  let current = 0;
  for (const raw of diff.split('\n')) {
    const hunk = raw.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      current = Number(hunk[1]);
      continue;
    }
    if (raw.startsWith('+++') || raw.startsWith('---')) continue;
    if (raw.startsWith('+')) {
      result.add(current);
      current += 1;
    } else if (raw.startsWith(' ')) {
      current += 1;
    }
  }
  return result;
}

/** 本次提交新增/改动的前端用例：只审命中新增行的块 */
function checkStagedFrontendCases() {
  const uiGroups = CONFIG.groups.filter((group) => group.ui && group.kind === 'js');
  const group = uiGroups[0];
  if (!group) return { specs: [], problems: [] };
  const specs = stagedFiles('AM').filter((file) => uiGroups.some((item) => inGroup(item, file)));
  const problems = [];
  for (const file of specs) {
    const text = git(['show', `:${file}`]);
    const touched = addedLines(file);
    if (touched.size === 0) continue;
    for (const block of collectJsBlocks(text)) {
      const hit = [...touched].some((line) => line >= block.startLine && line <= block.endLine);
      if (!hit) continue;
      const verdict = judgeJs(block, group);
      if (!verdict || verdict.kind === 'weak') continue;
      problems.push({ file, line: block.startLine, title: block.title, ...verdict });
    }
  }
  return { specs, problems };
}

/** 打印暂存用例的违规项 */
function printStagedProblems(problems) {
  console.error(`❌ 前端测试 ${problems.length} 处新增/改动的用例不合格：`);
  for (const item of problems) {
    console.error(`   ${item.file}:${item.line}  ${item.title}`);
    console.error(`      原因：${item.kind === 'copy' ? '文案类用例' : '空断言用例'}`);
    console.error(`      ${item.note}`);
  }
  console.error('   规则：用例只断言业务结果；空断言与纯文案断言都不算用例。');
}

/** 读文件 / 列目录的调用：命中这些才把这一行当"拿文件做被测对象" */
const READ_CALL =
  /\b(readFileSync|readFile|readdirSync|readdir|Files\.readAllBytes|Files\.readAllLines|Files\.readString|Files\.list|Files\.walk|Files\.lines|Files\.newInputStream|createReadStream|getResourceAsStream|FileInputStream|FileReader)\s*\(/;

/** 配置文件与脚本的特征：文件名或路径片段 */
const FORBIDDEN_TARGETS = [
  /\.config\.[cm]?[jt]s$/, // vite.config.ts / vitest.config.ts / tailwind.config.js 一类
  /(^|\/)(package\.json|tsconfig[^/]*\.json|pnpm-lock\.yaml|package-lock\.json|yarn\.lock)$/,
  /(^|\/)\.env[^/]*$/,
  /(^|\/)(docker-compose[^/]*\.ya?ml|Dockerfile)$/,
  /\.(ya?ml|yml|properties|toml|ini)$/,
  /(^|\/)(pom\.xml|build\.gradle[^/]*|settings\.gradle[^/]*)$/,
  /^scripts\//,
  /(^|\/)scripts\//,
  /^docs\//,
  /(^|\/)docs\//,
  /^\.githooks\//,
  /(^|\/)\.githooks\//,
  /(^|\/)etc\//,
  /(^|\/)(AGENTS|README|CHANGELOG)\.md$/,
  /\.md$/,
  /\.vue$/, // 组件源码：要验行为就测导出的函数，别扫源码文本
];

/** 路径字面量：'xxx' / "xxx" / `xxx`，只要不含空白与换行 */
const PATH_LITERAL = /['"`]([^'"`\s]{2,200})['"`]/g;

/** 常量定义：JS 的 const NAME = '...'、Java 的 static final String NAME = "..."，以及 Paths.get("...") 这种路径常量 */
const CONST_DEF =
  /(?:const|let|var|static\s+final\s+String|final\s+String|private\s+static\s+final\s+String|Path|static\s+final\s+Path)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:Paths\.get\(\s*|Path\.of\(\s*)?['"]([^'"\s]{2,200})['"]/g;

/** 路径指向配置 / 脚本 / 文档即为违规目标 */
export function isForbiddenTarget(value) {
  const text = value.replace(/\\/g, '/').trim();
  if (!text) return false;
  return FORBIDDEN_TARGETS.some((pattern) => pattern.test(text));
}

/** 抽出一个文件里所有指向配置 / 脚本 / 文档的路径字面量常量名 */
export function forbiddenConstants(text) {
  const names = new Set();
  for (const match of text.matchAll(CONST_DEF)) {
    if (isForbiddenTarget(match[2])) names.add(match[1]);
  }
  return names;
}

/** 扫描一份测试源码，返回违规说明（空数组表示这文件只管业务代码） */
export function findViolations(text) {
  const constants = forbiddenConstants(text);
  const violations = [];
  const lines = text.split('\n');
  lines.forEach((line, index) => {
    if (!READ_CALL.test(line)) return;
    const at = `${index + 1}`;
    for (const literal of line.matchAll(PATH_LITERAL)) {
      if (isForbiddenTarget(literal[1])) {
        violations.push(`第 ${at} 行读取 ${literal[1]}：用例只测业务函数，别读配置/脚本/文档/组件源码`);
      }
    }
    for (const name of constants) {
      if (new RegExp(`\\b${name}\\b`).test(line)) {
        violations.push(`第 ${at} 行读取 ${name}（指向配置/脚本/文档/组件源码）：用例只测业务函数`);
      }
    }
  });
  return [...new Set(violations)];
}

function absoluteOf(file) {
  return path.isAbsolute(file) ? file : path.join(REPO_ROOT, file);
}

/** --all 的体检范围：配置里的测试目录 + scripts 下的工具自测 */
function allScopeFiles() {
  const found = [];
  for (const group of CONFIG.groups) {
    for (const dir of group.dirs) {
      const absDir = path.join(REPO_ROOT, dir);
      if (!fs.existsSync(absDir)) continue;
      found.push(...walkFiles(absDir, { include: group.include, skipDirs: SKIP_DIRS }).map((abs) => rel(abs)));
    }
  }
  const scripts = path.join(REPO_ROOT, 'scripts');
  if (fs.existsSync(scripts)) {
    found.push(
      ...walkFiles(scripts, { include: (name) => TOOL_TEST.test(name), skipDirs: SKIP_DIRS }).map((abs) => rel(abs)),
    );
  }
  return [...new Set(found)];
}

/** 范围体检的文件：默认只看暂存改动，--all 扫全仓 */
function scopeFiles({ all }) {
  if (all) return allScopeFiles();
  return stagedFiles('ACMR').filter(
    (file) => isConfiguredTest(file) || (file.startsWith('scripts/') && TOOL_TEST.test(file)),
  );
}

function runTestScope({ all }) {
  const files = scopeFiles({ all });
  const problems = [];
  for (const file of files) {
    if (SCOPE_BASELINE.has(file)) continue;
    const abs = absoluteOf(file);
    if (!fs.existsSync(abs)) continue;
    for (const violation of findViolations(fs.readFileSync(abs, 'utf8'))) {
      problems.push(`${file}：${violation}`);
    }
  }
  return { files, problems };
}

function main() {
  const suggestOnly = process.argv.includes('--suggest');
  const all = process.argv.includes('--all');
  const updateBaseline = process.argv.includes('--update-guard-baseline');
  const rows = collectTests();
  const total = rows.reduce((sum, row) => sum + row.cases, 0);
  const byGroup = CONFIG.groups
    .map((group) => [group.name, rows.filter((row) => row.group === group.name).reduce((sum, row) => sum + row.cases, 0)])
    .filter(([, cases]) => cases > 0)
    .map(([name, cases]) => `${name} ${cases}`)
    .join(' / ') || '无用例';

  const guard = runTestGuard({
    root: REPO_ROOT,
    groups: CONFIG.groups.map((group) => ({
      dirs: group.dirs,
      include: group.include,
      language: group.kind,
      checkCopy: group.ui,
    })),
    baselineFile: GUARD_BASELINE,
    updateBaseline,
    log: console.log,
  });
  if (updateBaseline) process.exit(guard.ok ? 0 : 1);

  if (suggestOnly) {
    const candidates = collectCandidates({ root: REPO_ROOT, groups: CONFIG.groups, skipDirs: SKIP_DIRS });
    const short = Math.max(0, total - LIMIT);
    console.log(`测试用例 ${total} 条（${byGroup}），上限 ${LIMIT} 条，余量 ${Math.max(0, LIMIT - total)} 条。`);
    if (short > 0) console.log(`❌ 已超过上限 ${short} 条。`);
    printCandidates({ candidates, total, limit: LIMIT, full: true, log: console.log });
    if (short > 0) printBiggestFiles(rows, console.log);
    process.exit(guard.ok && short === 0 ? 0 : 1);
  }

  const { specs, problems } = checkStagedFrontendCases();
  const scope = runTestScope({ all });
  const over = total > LIMIT;

  if (guard.ok && !over && problems.length === 0 && scope.problems.length === 0) {
    console.log(`✅ 测试用例 ${total} 条（${byGroup}，上限 ${LIMIT}），文件 ${rows.length} 个。`);
    console.log(
      specs.length === 0
        ? '✅ 本次提交没有前端测试文件改动。'
        : `✅ 前端测试 ${specs.length} 个文件，新增/改动的用例都有业务断言。`,
    );
    console.log(
      scope.files.length === 0
        ? '✅ 测试范围合规：本次没有测试文件改动。'
        : `✅ 测试范围合规：${scope.files.length} 个测试文件都在测业务代码或工具函数。`,
    );
    console.log('   想看全仓库哪些用例可以删：node scripts/check-test-count.mjs --suggest');
    process.exit(0);
  }

  if (scope.problems.length > 0) {
    console.error(`❌ 有 ${scope.problems.length} 处测试跑偏（配置、脚本、文档、组件源码都不参与用例）：\n`);
    for (const item of scope.problems) console.error(`   · ${item}`);
    console.error('\n改法：这类检查做成 scripts/ 门禁，或者直接删掉；用例只留给会失败的业务逻辑与纯函数。');
  }
  if (problems.length > 0) printStagedProblems(problems);
  if (over) {
    const candidates = collectCandidates({ root: REPO_ROOT, groups: CONFIG.groups, skipDirs: SKIP_DIRS });
    console.error(`❌ 测试用例 ${total} 条，超过上限 ${LIMIT} 条，超出 ${total - LIMIT} 条（${byGroup}）。`);
    console.error('   处理办法：先删下面清单里的用例；不够再合并同一被测函数的细碎用例。');
    printCandidates({ candidates, total, limit: LIMIT, full: false, log: console.error });
    printBiggestFiles(rows, console.error);
  }
  process.exit(1);
}

if (isMain(import.meta.url)) main();
