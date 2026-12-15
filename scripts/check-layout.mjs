#!/usr/bin/env node
/**
 * @file 目录布局检查器：目录清单只认 docs/agents/LAYOUT.md 的目录树。
 * 默认只审本次暂存新增/改动，--all 才全仓库扫描。
 * 暂存模式：改名文件若 HEAD 原名已带同类命名违规（敏感词替换所致），视为存量放行；真新增仍拦。
 * 用法：node scripts/check-layout.mjs [--all]；退出码 0 = 合规，1 = 有违规。
 */
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, git, isMain, rel, stagedFiles, walkFiles } from './check-utils/common.mjs';

const LAYOUT_MD = path.join(REPO_ROOT, 'docs', 'agents', 'LAYOUT.md');
const TREE_ROOT = 'dsh-feishu-daily-report/';

/** 版本库内部、依赖与各 AI 工具的本机目录，不参与检查 */
const ALWAYS_SKIP_DIRS = new Set([
  '.git', 'node_modules',
  '.serena', '.qoder', '.meituan-catpaw', '.claude', '.catpaw',
  '.workbuddy', '.workbuddy-ai', '.vscode',
]);

/** 同义目录黑名单：顶层目录命中且未登记即违规；test/ 与 docs/ 是本项目已登记的位置，不在表内 */
const SYNONYM_DIRS = new Set([
  'screen', 'screens', 'screenshot', 'screenshots', 'captures', 'capture', 'snapshots', 'snapshot',
  'shots', 'shot', 'photo', 'photos', 'pic', 'pics', 'picture', 'pictures',
  'image', 'images', 'img', 'imgs', 'png', 'jpg', 'figure', 'figures',
  'media', 'res', 'resource', 'resources', 'static', 'asset', 'assets',
  'output', 'outputs', 'out', 'export', 'exports', 'result', 'results',
  'dump', 'dumps', 'temp', 'tmp', 'scratch', 'playground', 'demo', 'sandbox',
  'experiment', 'experiments', 'misc', 'others', 'miscellaneous', 'stuff', 'junk', 'trash',
  'bak', 'backup', 'backups', 'old', 'legacy', 'copy', 'copies', 'archive', 'archives',
  'v2', 'new', 'final', 'doc', 'document', 'documents', 'notes', 'reports', 'report',
  'tests', '__tests__', 'spec', 'specs', 'e2e', 'cypress', 'log', 'logs', 'debug', 'trace',
]);

/** 图片只许待在这些资源目录下（任意深度）；根级已登记的文件（如 icon.svg）另算 */
const IMAGE_ALLOWED_DIRS = [
  'docs/',
  'src/client/',
];

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.avif', '.bmp', '.ico']);

/** docs/ 入库范围：规则文档与测试用例文档 */
const DOCS_SCOPE = 'docs/';
const DOCS_ALLOWED_DIRS = ['docs/agents/', 'docs/verify/'];

/** 带分隔符与裸词两种「第二版」命名；裸词不放 draft：本项目的 draft 是日报草稿业务模块（src/draft.js），不是草稿版文件 */
const VERSION_SUFFIX = /([-_.](v\d+|new|old|final|copy|bak|backup|orig|tmp|temp|draft|副本|备份|最终版?|新版|旧版))(\.[a-z0-9]+)?$/i;
const VERSION_BARE = /^(v\d+|new|old|final|copy|bak|backup|orig|副本|备份|最终版?|新版|旧版)(\.[a-z0-9]+)?$/i;

const isEnvFile = (base) => base === '.env' || base.startsWith('.env.');

/** 文件名是否违反第二版/空格命名规则 */
const isBadFileName = (base) => {
  if (isEnvFile(base)) return false;
  const stem = base.replace(/\.[^.]+$/, '');
  return VERSION_SUFFIX.test(base) || VERSION_BARE.test(base) || VERSION_BARE.test(stem) || /\s/.test(base);
};

/** 钩子目录只许有一个入口：检查器全部放 scripts/，由 pre-commit 统一调，不再另造 pre-push 之类的钩子 */
const HOOK_DIR = '.githooks/';
const ALLOWED_HOOK = '.githooks/pre-commit';

/** 脚本目录只放检查器与开发脚本 */
const SCRIPT_TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;

/** scripts 下是否放了测试用例 */
export function isScriptTestFile(file) {
  return file.startsWith('scripts/') && SCRIPT_TEST_FILE.test(path.basename(file));
}

/** 用例文件：前端 spec/test、后端 Test/Tests、Python test_*.py */
const TEST_FILE = /\.(spec|test)\.[cm]?[jt]sx?$|(Test|Tests)\.java$|^test_.*\.py$|.*_test\.py$/;

/** 用例只能写在 test/ 下 */
const TEST_SOURCE_ROOTS = [
  'test/',
];

/** 用例是否放错了地方：配置、脚本、构建文件的旁边与仓库根都不许有用例 */
export function isMisplacedTestFile(file) {
  return TEST_FILE.test(path.basename(file)) && !TEST_SOURCE_ROOTS.some((root) => file.startsWith(root));
}

/** 允许新增文件的位置：只在业务目录里加代码、测试与随包配置 */
const NEW_FILE_DIRS = ['src/', 'utils/', 'scripts/', 'test/'];

/** 允许新增文件的扩展名：代码、测试与随包配置 */
const NEW_FILE_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.vue', '.json', '.svg', '.yml', '.yaml']);

/** 规则文档新增的放行开关，由环境变量控制。 */
const ALLOW_NEW_RULE_DOC = process.env.FDR_ALLOW_NEW_RULE_DOC === '1';
/** 规则文档目录。 */
const RULE_DOC_DIR = 'docs/agents/';
/** 测试用例文档目录与扩展名。 */
const TESTCASE_DOC_DIR = 'docs/verify/';
const TESTCASE_DOC_EXTS = new Set(['.md', '.csv']);

/**
 * 规则文档新增的显式放行开关，默认拒绝；FDR_ALLOW_NEW_RULE_DOC=1 时允许 docs/agents 下新增 .md。
 * @param {{allowRuleDoc?: boolean}} options 放行开关，默认读环境变量
 */
export function isBusinessAddition(file, { allowRuleDoc = ALLOW_NEW_RULE_DOC } = {}) {
  if (NEW_FILE_DIRS.some((dir) => file.startsWith(dir)) && NEW_FILE_EXTS.has(path.extname(file).toLowerCase())) return true;
  if (file.startsWith(TESTCASE_DOC_DIR) && TESTCASE_DOC_EXTS.has(path.extname(file).toLowerCase())) return true;
  return allowRuleDoc && file.startsWith(RULE_DOC_DIR) && path.extname(file).toLowerCase() === '.md';
}

const problems = [];

/** 解析 LAYOUT.md 里以仓库名开头的那棵目录树 */
function parseLayout() {
  const empty = { dirs: new Set(), rootFiles: new Set() };
  if (!fs.existsSync(LAYOUT_MD)) {
    problems.push('找不到 docs/agents/LAYOUT.md，无法校验目录布局');
    return empty;
  }

  const lines = fs.readFileSync(LAYOUT_MD, 'utf8').split('\n');
  const start = lines.findIndex(
    (line, i) => line.trim().startsWith('```') && lines.slice(i + 1, i + 4).join('\n').includes(TREE_ROOT),
  );
  if (start === -1) {
    problems.push(`docs/agents/LAYOUT.md 里找不到目录树代码块（应包含 ${TREE_ROOT}）`);
    return empty;
  }

  const dirs = new Set();
  const rootFiles = new Set();
  const stack = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim().startsWith('```')) break;
    const match = line.match(/^((?:│   |    )*)[├└]── (.+)$/);
    if (!match) continue;

    const depth = match[1].length / 4;
    const token = match[2].trim().split(/\s+/)[0];
    const isDir = token.endsWith('/');
    const name = token.replace(/\/$/, '');
    stack.length = depth;
    stack.push(name);
    const full = stack.join('/');
    if (isDir) dirs.add(full);
    else if (depth === 0) rootFiles.add(name);
  }
  return { dirs, rootFiles };
}

/** 目录本身或任一祖先已登记，即视为已登记 */
function registered(dir, known) {
  const parts = dir.split('/');
  for (let i = parts.length; i >= 1; i--) {
    if (known.has(parts.slice(0, i).join('/'))) return true;
  }
  return false;
}

/** 文件的所有目录祖先，从浅到深 */
function ancestors(file) {
  const parts = file.split('/');
  const out = [];
  for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join('/'));
  return out;
}

/** 检查单条路径的根文件、图片、文件名与目录链；renamedFrom 是本次改名的 HEAD 原名 */
function inspectFile(file, layout, { checkDirs = true, renamedFrom = null, docsScope = true } = {}) {
  const base = path.basename(file);

  if (!file.includes('/') && !layout.rootFiles.has(base)) {
    const hint = base.endsWith('.md')
      ? '根级只允许目录树里登记的文件；非业务文档不入库，业务代码放 src/、utils/、scripts/、test/。'
      : '根级只允许 LAYOUT.md 目录树里列出的文件；脚本放 scripts/。';
    problems.push(`根目录越界文件：${file}\n     → ${hint}`);
  }

  const isRootFile = !file.includes('/') && layout.rootFiles.has(base);
  if (IMAGE_EXTS.has(path.extname(base).toLowerCase()) && !isRootFile && !IMAGE_ALLOWED_DIRS.some((dir) => file.startsWith(dir))) {
    problems.push(`图片放错位置：${file}\n     → 图片只放 docs/ 与 src/client/，根级只许目录树里登记的文件。`);
  }

  // 只拦新增：docs/ 里已经入库的存量文档按用户口径留着不动，--all 体检不再重复报它们
  if (docsScope && file.startsWith(DOCS_SCOPE) && !DOCS_ALLOWED_DIRS.some((dir) => file.startsWith(dir))) {
    problems.push(`docs 越界入库：${file}\n     → docs/ 只有 agents/ 能进库；方案、手册、笔记留本机，不入库。`);
  }

  if (file.startsWith(HOOK_DIR) && file !== ALLOWED_HOOK) {
    problems.push(`多造钩子：${file}\n     → .githooks/ 只允许 pre-commit 一个钩子；新检查写成 scripts/ 下的检查器，由 pre-commit 统一调用。`);
  }

  if (isScriptTestFile(file)) {
    problems.push(`脚本目录不放测试用例：${file}\n     → scripts/ 只放检查器与开发脚本，这类检查器不写单元测试，改完直接跑一遍看输出即可。`);
  }

  if (isMisplacedTestFile(file)) {
    problems.push(
      `用例放错位置：${file}\n     → 用例只写在 test/ 下；配置、脚本、构建文件的规矩进 scripts/ 门禁，别写用例。`,
    );
  }

  // 改名文件若 HEAD 原名已带同类违规（敏感词替换只换字不改命名结构），视为存量放行。
  const inheritedBadName = renamedFrom && isBadFileName(path.basename(renamedFrom));
  if (isBadFileName(base) && !inheritedBadName) {
    problems.push(`文件名不规范：${file}\n     → 文件名不用空格，不许出现 v2/new/final/copy/副本 这类第二版命名。`);
  }

  if (!checkDirs) return;
  for (const dir of ancestors(file)) {
    if (registered(dir, layout.dirs)) continue;
    if (!dir.includes('/') && SYNONYM_DIRS.has(dir.toLowerCase())) {
      problems.push(`同义目录名：${dir}\n     → 这个用途在 LAYOUT.md 里已有登记位置，换名字另造一份同样是违规。`);
    } else {
      problems.push(`未登记目录：${dir}\n     → 先查 LAYOUT.md「想干的事 → 已登记位置」表；确实要新建，先把条目写进目录树。`);
    }
  }
}

/** 递归收集目录，跳过版本库、依赖与工具目录 */
function collectDirs(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || ALWAYS_SKIP_DIRS.has(entry.name)) continue;
    const abs = path.join(dir, entry.name);
    out.push(abs);
    collectDirs(abs, out);
  }
  return out;
}

/** 批量判断哪些路径被 gitignore 覆盖 */
function ignoredSet(absPaths) {
  const out = new Set();
  if (absPaths.length === 0) return out;
  try {
    const res = git(['check-ignore', '--stdin'], {
      input: absPaths.map((abs) => rel(abs)).join('\n'),
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    for (const line of res.split('\n')) {
      if (line.trim()) out.add(path.resolve(REPO_ROOT, line.trim()));
    }
  } catch {
    /* 一条都没被忽略时 git 退出码为 1，按空集合处理 */
  }
  return out;
}

/** 算出运行期产物目录：整目录被忽略，或内部文件全被忽略 */
function exemptDirs(diskDirs, diskFiles, ignored) {
  const exempt = new Set();
  for (const dir of diskDirs) {
    if (ignored.has(dir)) {
      exempt.add(dir);
      continue;
    }
    const prefix = dir + path.sep;
    const inside = diskFiles.filter((file) => file.startsWith(prefix));
    if (inside.length > 0 && inside.every((file) => ignored.has(file))) exempt.add(dir);
  }
  return exempt;
}

/** 目录本身或任一祖先在豁免集合里 */
function inheritsExempt(dir, exempt) {
  let cur = dir;
  while (cur !== REPO_ROOT && cur !== path.dirname(cur)) {
    if (exempt.has(cur)) return true;
    cur = path.dirname(cur);
  }
  return false;
}

/** 本次暂存改名的 新路径 -> HEAD 旧路径（低阈值，覆盖敏感词替换后相似度下降的改名） */
function stagedRenames() {
  const out = new Map();
  const tokens = git(['diff', '--cached', '--name-status', '-M20%', '-z']).split('\0').filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const status = tokens[i];
    if (status.startsWith('R')) {
      out.set(tokens[i + 2], tokens[i + 1]); // git 输出「旧路径 新路径」，存成 新->旧
      i += 2;
    } else if (status === 'A' || status === 'M') {
      i += 1;
    }
  }
  return out;
}

/** 暂存区模式：只审本次新增或改名的路径；新增文件还必须是业务代码、测试或随包配置 */
function runStaged(layout) {
  const renames = stagedRenames();
  const files = stagedFiles('AR');
  for (const file of files) {
    inspectFile(file, layout, { renamedFrom: renames.get(file) || null });
    if (!isBusinessAddition(file)) {
      problems.push(`非业务文件禁止新增：${file}\n     → 只允许在 ${NEW_FILE_DIRS.join('、')} 下新增代码、测试与随包配置；台账、清单、笔记、报告一律不入库。确属用户当次明确要求的规则文档，在 ${RULE_DOC_DIR} 下新增 .md 时带 FDR_ALLOW_NEW_RULE_DOC=1 放行。`);
    }
  }
  return files.length;
}

/** 全量模式：扫全仓库，存量违规一并报出来 */
function runAll(layout) {
  const diskDirs = collectDirs(REPO_ROOT);
  const diskFiles = walkFiles(REPO_ROOT, { skipDirs: ALWAYS_SKIP_DIRS });
  const ignored = ignoredSet([...diskDirs, ...diskFiles]);
  const exempt = exemptDirs(diskDirs, diskFiles, ignored);

  for (const abs of diskDirs) {
    if (inheritsExempt(abs, exempt)) continue;
    const dir = rel(abs);
    if (registered(dir, layout.dirs)) continue;
    if (!dir.includes('/') && SYNONYM_DIRS.has(dir.toLowerCase())) {
      problems.push(`同义目录名：${dir}\n     → 这个用途在 LAYOUT.md 里已有登记位置，换名字另造一份同样是违规。`);
    } else {
      problems.push(`未登记目录：${dir}\n     → 先查 LAYOUT.md「想干的事 → 已登记位置」表；确实要新建，先把条目写进目录树。`);
    }
  }

  for (const abs of diskFiles) {
    if (ignored.has(abs)) continue;
    inspectFile(rel(abs), layout, { checkDirs: false, docsScope: false });
  }
  return { dirs: diskDirs.length, files: diskFiles.length };
}

function main() {
  const all = process.argv.includes('--all');
  const layout = parseLayout();
  if (layout.dirs.size === 0) {
    console.error(`❌ ${problems[0] || 'LAYOUT.md 目录树为空'}`);
    process.exit(1);
  }

  const scope = all ? runAll(layout) : runStaged(layout);

  if (problems.length === 0) {
    const detail = all
      ? `${scope.dirs} 个目录、${scope.files} 个文件全部落在 LAYOUT.md 登记范围内`
      : `本次暂存 ${scope} 个文件都在 LAYOUT.md 登记范围内`;
    console.log(`布局合规：${detail}`);
    process.exit(0);
  }

  console.error(`❌ 目录布局违规 ${problems.length} 处：\n`);
  for (const problem of problems) console.error(`  · ${problem}\n`);
  console.error('规则见 docs/agents/LAYOUT.md。');
  process.exit(1);
}

if (isMain(import.meta.url)) main();
