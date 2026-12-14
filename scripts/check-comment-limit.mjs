#!/usr/bin/env node
/**
 * @file 注释与单行委托函数检查器：注释按块核行数与措辞，委托查只把参数原样转手的空壳函数。
 * 注释上限：文件头 5 行、函数注释 2 行、普通注释 1 行；`@标签`、空行、shebang、装饰线不计数；不解析语法树，按注释符切块。
 * 委托口径：函数体只剩一条 return 调用、且包装名与被委托名近名即视为垃圾包装；函数上方写 `// delegate-ok: 原因` 豁免。
 * 暂存模式只审本次新增或加重的部分（委托命中会扩大到全仓同族），--all 全仓，--baseline 走台账，--json 出结构化结果。
 * 用法：node scripts/check-comment-limit.mjs [--all] [--json] [--baseline] [--update-baseline] [--force]
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseAddedLines as parseDiffRecords } from './check-utils/diff-lines.mjs';
import { REPO_ROOT, git, isMain, rel, stagedFiles, walkFiles } from './check-utils/common.mjs';
import { codeView, commentFree, lineIndex, matchBrace, syntaxOfExt } from './check-utils/source-lexer.mjs';
import {
  buildBaselineIndex,
  compareBaseline,
  fingerprint,
  loadBaseline,
  saveBaseline
} from './check-utils/comment-baseline.mjs';

export const LIMITS = { header: 5, function: 2, plain: 1 };

/** 参与检查的源码扩展名。加语言只改这一行。 */
export const CODE_EXTS = new Set([
  'js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts', 'vue', 'svelte',
  'py', 'java', 'kt', 'go', 'rs', 'c', 'h', 'cc', 'cpp', 'hpp', 'cs',
  'php', 'rb', 'swift', 'scala', 'sh', 'bash', 'sql', 'lua', 'dart',
]);

/** 用 `//` 与块注释 `/* *\/` 的语言。Vue/Svelte 的 HTML 注释另算。 */
const C_STYLE = new Set(['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts', 'java', 'kt', 'go', 'rs', 'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'php', 'swift', 'scala', 'dart', 'vue', 'svelte']);
/** 用 `#` 注释的语言，三引号 docstring 也算注释。 */
const HASH_STYLE = new Set(['py', 'rb', 'sh', 'bash', 'yaml', 'yml', 'toml']);
/** 用 `--` 注释的语言。 */
const DASH_STYLE = new Set(['sql', 'lua']);

/** 判断一行是不是函数/类/方法声明，决定注释能否放宽到 2 行。 */
const FUNCTION_DECL = [
  /^\s*(export\s+)?(default\s+)?(async\s+)?function\b/,
  /^\s*(async\s+)?def\s+\w+/,
  /^\s*func\s+(\()?[^=]*\)?\s*\w+\s*\(/,
  /^\s*(pub(\([^)]*\))?\s+)?(async\s+)?(unsafe\s+)?(const\s+)?fn\s+\w+/,
  /^\s*((export|public|private|protected|internal|static|final|abstract|sealed)\s+)*(class|interface|enum|record|struct|trait|object)\s+\w+/,
  /^\s*(public|private|protected|internal|static|final|override|suspend)\b[^=;]*\(/,
  /^\s*(const|let|var)\s+[\w$]+\s*=\s*(async\s*)?(\([^)]*\)|[\w$]+)\s*=>/,
  /^\s*(async\s+)?(get\s+|set\s+|static\s+|readonly\s+)*(#?[A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(:[^{]+)?\{\s*$/,
];

/** 这些词后面跟括号是控制语句，不是函数声明。 */
const CONTROL_WORDS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'return', 'typeof', 'do', 'else',
  'with', 'try', 'finally', 'await', 'yield', 'new', 'delete', 'void', 'in', 'of',
]);

/** 这一行是不是函数/类/方法声明。 */
export function isFunctionDeclLine(line) {
  const text = line || '';
  if (!FUNCTION_DECL.some((re) => re.test(text))) return false;
  const first = text.trim().replace(/^export\s+/, '').split(/[\s(<]/)[0];
  return !CONTROL_WORDS.has(first);
}

/** 注释只许陈述代码的客观作用，不写来龙去脉与历史包袱 */
export const WHY_WORDS = ['为什么', '原因在于', '之所以', '原因是'];

/** 黑话表：按项目术语补充，本项目暂无；出现只在注释里自造的黑话时往这里加 */
export const JARGON = {};

/** 在一行注释正文里找内容问题；反引号内的词视为引用规则名，不算违规。 */
export function findStyleIssues(text) {
  const body = text.replace(/`[^`]*`/g, '');
  const issues = [];
  for (const word of WHY_WORDS) if (body.includes(word)) issues.push({ kind: 'why', word });
  for (const [bad, good] of Object.entries(JARGON)) if (body.includes(bad)) issues.push({ kind: 'jargon', word: bad, good });
  return issues;
}

/** `#` 开头的行不都是注释：C 预处理指令与 Rust 属性要排除。 */
const NOT_COMMENT_HASH = /^#\s*(\[|include\b|define\b|ifdef\b|ifndef\b|if\b|elif\b|else\b|endif\b|pragma\b|undef\b|error\b|line\b|import\b|using\b)/;

/**
 * 在整份源码里认出所有注释块，返回 [{ start, end }]（行号从 1 开始）；只做切块不做归类。
 */
export function findCommentBlocks(source, ext) {
  const blocks = [];
  const lines = source;
  const cStyle = C_STYLE.has(ext);
  const hashStyle = HASH_STYLE.has(ext);
  const dashStyle = DASH_STYLE.has(ext);

  let i = 0;
  while (i < lines.length) {
    const raw = lines[i];
    const s = raw.trim();
    let end = -1;
    let closed = true;

    // shebang 是解释器指令，不是注释，也不占文件头额度
    if (i === 0 && s.startsWith('#!')) {
      i++;
      continue;
    }

    // Python 三引号 docstring：以三引号独占开头才算文档注释
    if (hashStyle && /^("""|''')/.test(s)) {
      const q = s.slice(0, 3);
      const rest = s.slice(3);
      if (rest.includes(q)) {
        end = i;
      } else {
        let j = i + 1;
        while (j < lines.length && !lines[j].includes(q)) j++;
        closed = j < lines.length;
        end = Math.min(j, lines.length - 1);
      }
    }
    // HTML / Vue 注释
    else if (s.startsWith('<!--')) {
      let j = i;
      while (j < lines.length && !lines[j].includes('-->')) j++;
      closed = j < lines.length;
      end = Math.min(j, lines.length - 1);
      // 紧跟的下一行还是 HTML 注释，合进同一块（与 // 行的合并口径一致）
      while (end + 1 < lines.length && lines[end + 1].trim().startsWith('<!--')) {
        end++;
        while (end < lines.length && !lines[end].includes('-->')) end++;
        end = Math.min(end, lines.length - 1);
      }
    }
    // 块注释 /* */
    else if (cStyle && s.startsWith('/*')) {
      let j = i;
      while (j < lines.length && !lines[j].includes('*/')) j++;
      closed = j < lines.length;
      end = Math.min(j, lines.length - 1);
    }
    // 行注释 // 或 # 或 --
    else if (
      (cStyle && s.startsWith('//')) ||
      (hashStyle && s.startsWith('#') && !NOT_COMMENT_HASH.test(s)) ||
      (dashStyle && s.startsWith('--'))
    ) {
      let j = i;
      while (j + 1 < lines.length) {
        const n = lines[j + 1].trim();
        const continues =
          (cStyle && n.startsWith('//')) ||
          (hashStyle && n.startsWith('#') && !NOT_COMMENT_HASH.test(n)) ||
          (dashStyle && n.startsWith('--'));
        if (!continues) break;
        j++;
      }
      end = j;
    }

    if (end >= 0) {
      blocks.push({ start: i + 1, end: end + 1, closed });
      i = end + 1;
      continue;
    }
    i++;
  }
  return blocks;
}

/** 剥掉注释标记，返回这行的有效内容；空串表示不计数。 */
export function contentOf(line) {
  let s = line.trim();
  // shebang 是解释器指令，不是注释正文
  if (s.startsWith('#!')) return '';
  // 开闭分隔符单独成行时不算正文
  if (/^(\/\*+|\*+\/|<!--|-->|"""|'''|--)$/.test(s)) return '';
  if (s.startsWith('<!--')) s = s.slice(4);
  else if (s.startsWith('/*')) s = s.replace(/^\/\*+/, '');
  else if (s.startsWith('//')) s = s.replace(/^\/+/, '');
  else if (s.startsWith('--')) s = s.replace(/^-+/, '');
  else if (s.startsWith('#')) s = s.replace(/^#+/, '');
  else if (s.startsWith('"""') || s.startsWith("'''")) s = s.replace(/^("""|''')/, '');
  s = s.replace(/^\*+/, '').replace(/\*+\/$/, '').replace(/-->$/, '').replace(/("""|''')$/, '');
  s = s.trim();
  return s === '' || s.startsWith('@') ? '' : s;
}

/** 含字母或数字才叫有信息量 */
const HAS_TEXT = /[\p{L}\p{N}]/u;

/** 纯符号装饰线（分隔条）：只起视觉分隔作用，没有信息量，不占注释额度。 */
export function isDecorative(text) {
  if (!/[─━═=]{3,}/.test(text)) return false;
  return !HAS_TEXT.test(text);
}

/** 给块定性并数有效行。 */
export function classify(source, block) {
  const before = source.slice(0, block.start - 1);
  const atFileTop = before.every((l) => l.trim() === '' || l.startsWith('#!'));
  const nextLine = source[block.end] || '';
  const kind = atFileTop ? 'header' : isFunctionDeclLine(nextLine) ? 'function' : 'plain';
  const lines = source.slice(block.start - 1, block.end);
  const styleIssues = [];
  lines.forEach((raw, i) => {
    for (const issue of findStyleIssues(contentOf(raw))) {
      styleIssues.push({ ...issue, line: block.start + i, text: contentOf(raw) });
    }
  });
  const contents = lines.map(contentOf).filter((s) => s !== '');
  const counted = contents.filter((s) => !isDecorative(s));
  return {
    ...block,
    kind,
    lines,
    styleIssues,
    head: contents[0] || '',
    hash: fingerprint(contents),
    count: counted.length,
    limit: LIMITS[kind]
  };
}

/** 把违规块整理成给人看的说明。 */
export function formatViolation(file, block) {
  const head = block.lines.map(contentOf).find((s) => s !== '') || '';
  const preview = head.length > 40 ? `${head.slice(0, 40)}…` : head;
  const name = { header: '文件头注释', function: '函数注释', plain: '普通注释' }[block.kind];
  return `${file}:${block.start}-${block.end}  ${name} ${block.count} 行，上限 ${block.limit} 行\n     「${preview}」`;
}

/** 把「注释写了不该写的内容」整理成说明。 */
export function formatStyle(file, issue) {
  if (issue.kind === 'jargon') {
    return `${file}:${issue.line}  黑话「${issue.word}」，改用「${issue.good}」`;
  }
  return `${file}:${issue.line}  注释在解释「${issue.word}」，改成陈述它做什么\n     「${issue.text.slice(0, 50)}」`;
}

const extOf = (file) => path.extname(file).slice(1).toLowerCase();
/** 随包分发的第三方源码不按本仓库注释规范审：注释是上游的，改了就对不齐版本。 */
const isVendored = (file) => file.split('/').includes('vendor');
const isCodeFile = (file) => CODE_EXTS.has(extOf(file));

/** 从 `git diff -U0` 里解出本次新增的行号集合。 */
export function parseAddedLines(diffText) {
  return new Set(parseDiffRecords(diffText).map(({ no }) => no));
}

/** 块被这次改动碰到：块内任意一行在新增集合里。 */
export const isTouched = (block, added) => {
  for (let l = block.start; l <= block.end; l++) if (added.has(l)) return true;
  return false;
};

/** 取 HEAD 版本源码行；新文件没有 HEAD 版本，返回空数组。 */
function headLines(file) {
  try {
    return git(['show', `HEAD:${file}`], { stdio: ['ignore', 'pipe', 'ignore'] }).split('\n');
  } catch {
    return []; // 新文件在 HEAD 中不存在；stderr 已由 stdio 吞掉
  }
}

/**
 * 当前块相对 HEAD 是否只是存量违规被改动、没有加重。
 * 纯文案替换不改违规程度则放行；HEAD 无对应块、行数变多或 why/jargon 变多则拦截。
 */
export function isStagedOnlyRelabeled(block, headBlocks, index) {
  // 行号区间完全一致优先；行号漂移时退回同序号且位置邻近的块
  let head = headBlocks.find((b) => b.start === block.start && b.end === block.end);
  if (!head) {
    const candidate = headBlocks[index];
    if (candidate && Math.abs(candidate.start - block.start) <= 20) head = candidate;
  }
  if (!head) return false; // HEAD 里没有对应块：真新增

  if (block.count > head.count) return false; // 有效行数变多：加重
  const countKind = (issues, kind) => issues.filter((i) => i.kind === kind).length;
  if (countKind(block.styleIssues, 'why') > countKind(head.styleIssues, 'why')) return false;
  if (countKind(block.styleIssues, 'jargon') > countKind(head.styleIssues, 'jargon')) return false;
  if (!block.closed && head.closed) return false; // 注释未闭合吞掉代码：加重
  return true;
}

/** 暂存区模式：只审这次提交新增或加重的注释块，存量文案改动放行。 */
export function checkStaged() {
  const files = stagedFiles().filter((file) => isCodeFile(file) && !isVendored(file));

  const violations = [];
  for (const file of files) {
    const added = parseAddedLines(git(['diff', '--cached', '-U0', '--', file]));
    if (added.size === 0) continue;
    let source;
    try { source = git(['show', `:${file}`]).split('\n'); } catch { continue; }
    const head = headLines(file);
    const headBlocks = head.length
      ? findCommentBlocks(head, extOf(file)).map((b) => classify(head, b))
      : [];
    const blocks = findCommentBlocks(source, extOf(file));
    for (let index = 0; index < blocks.length; index++) {
      const block = blocks[index];
      if (!isTouched(block, added)) continue;
      const b = classify(source, block);
      if (isStagedOnlyRelabeled(b, headBlocks, index)) continue;
      if (b.count > b.limit) violations.push(formatViolation(file, b));
      for (const issue of b.styleIssues) violations.push(formatStyle(file, issue));
    }
  }
  return { files, violations };
}

/** 块没闭合说明注释吞掉了后面的代码，属于真错误，必须单独报。 */
export function formatUnclosed(file, block) {
  return `${file}:${block.start}-${block.end}  注释未闭合，已吞掉后面 ${block.end - block.start + 1} 行`;
}

/** 全量收集：每个注释块的定性结果，供全量检查、台账与 JSON 输出共用。 */
export function collect(root = REPO_ROOT) {
  const files = walkFiles(root, { include: isCodeFile })
    .map((abs) => rel(abs, root))
    .filter((file) => !isVendored(file));
  const blocks = [];
  const skipped = [];
  for (const file of files) {
    let source;
    try {
      source = fs.readFileSync(path.join(root, file), 'utf8').split('\n');
    } catch (error) {
      skipped.push({ file, message: error.message });
      continue;
    }
    for (const raw of findCommentBlocks(source, extOf(file))) {
      blocks.push({ file, ...classify(source, raw) });
    }
  }
  return { files, blocks, skipped };
}

/** 违规块：未闭合，或有效行数超上限。 */
export const isViolating = (block) => !block.closed || block.count > block.limit;

/** 全量模式：扫全仓库，存量违规也一并报出来。 */
export function checkAll(root = REPO_ROOT) {
  const { files, blocks, skipped } = collect(root);
  const violations = [];
  for (const block of blocks) {
    if (!block.closed) violations.push(formatUnclosed(block.file, block));
    if (block.count > block.limit) violations.push(formatViolation(block.file, block));
    for (const issue of block.styleIssues) violations.push(formatStyle(block.file, issue));
  }
  for (const item of skipped) violations.push(`${item.file}  读不出来，跳过：${item.message}`);
  return { files, violations, blocks };
}

const BASELINE_PATH = path.join(REPO_ROOT, 'scripts', 'check-utils', 'comment-baseline.json');

/** 参数解析：只认白名单，拼错直接报错，不静默忽略。 */
function parseArgs(argv) {
  const opts = { all: false, json: false, baseline: false, updateBaseline: false, force: false, baselinePath: BASELINE_PATH };
  for (const arg of argv.slice(2)) {
    if (arg === '--all') opts.all = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--baseline') opts.baseline = true;
    else if (arg === '--update-baseline') opts.updateBaseline = true;
    else if (arg === '--force') opts.force = true;
    else if (arg.startsWith('--baseline=')) {
      opts.baseline = true;
      opts.baselinePath = path.resolve(REPO_ROOT, arg.slice('--baseline='.length));
    } else {
      console.error(`未知参数：${arg}`);
      process.exit(2);
    }
  }
  return opts;
}

/** 当前全仓待容忍问题的台账索引：超限块与 `为什么` 类问题各成一条，键不含行号。 */
function collectBaselineIndex() {
  const { blocks } = collect(REPO_ROOT);
  const items = [];
  for (const block of blocks) {
    if (isViolating(block)) items.push({ file: block.file, hash: block.hash, block, kind: 'block' });
    for (const issue of block.styleIssues) {
      items.push({ file: block.file, hash: fingerprint([issue.text]), block, kind: 'style', issue });
    }
  }
  return buildBaselineIndex(items);
}

/** 台账路径的展示形式：仓库内用相对路径，仓库外保留原绝对路径。 */
function displayPath(file) {
  return file.startsWith(`${REPO_ROOT}${path.sep}`) ? rel(file, REPO_ROOT) : file;
}

/** 写台账：基线外新增必须当场修掉，不能靠重写台账抹平；已修复的条目自动销账。 */
function updateBaseline(file, force) {
  const index = collectBaselineIndex();
  const existing = loadBaseline(file);
  const { fresh } = compareBaseline(new Set(index.keys()), existing.keys);
  if (!force && fresh.length > 0) {
    console.error(`❌ 拒绝写台账：还有 ${fresh.length} 处基线外新增未处理，先修掉再加 --update-baseline。`);
    for (const key of fresh.slice(0, 10)) {
      const item = index.get(key);
      if (item) console.error(`  · ${item.file}:${item.block.start}`);
    }
    process.exit(1);
  }
  saveBaseline(file, new Set(index.keys()), { generatedAt: new Date().toISOString().slice(0, 10) });
  console.log(`注释台账已写入：${index.size} 条 → ${displayPath(file)}`);
}

/** 基线模式：只拦台账外新冒出来的违规，存量不阻塞推送。 */
function checkAgainstBaseline(file) {
  const index = collectBaselineIndex();
  const { keys } = loadBaseline(file);
  // 台账缺失说明本地没同步到最新规则数据，不是代码问题：提示后放行，别把人挡在推送外
  if (keys.size === 0) {
    console.log(`注释台账缺失或为空（${displayPath(file)}），跳过检查；请先拉取最新代码。`);
    return;
  }
  const { fresh, stale } = compareBaseline(new Set(index.keys()), keys);
  if (fresh.length > 0) {
    console.error(`❌ 新增注释违规 ${fresh.length} 处（基线外）：\n`);
    for (const key of fresh) {
      const item = index.get(key);
      if (!item) continue;
      const detail =
        item.kind === 'style'
          ? formatStyle(item.file, item.issue)
          : item.block.closed
            ? formatViolation(item.file, item.block)
            : formatUnclosed(item.file, item.block);
      console.error(`  · ${detail}\n`);
    }
    console.error('规则：文件头 ≤5 行、函数注释 ≤2 行、普通注释 ≤1 行；只陈述客观作用，不写「为什么」；不用黑话。');
    console.error(`台账：${displayPath(file)}（只许缩小；修好后跑 node scripts/check-comment-limit.mjs --update-baseline 销账）`);
    process.exit(1);
  }
  if (stale.length > 0) {
    console.log(`注释台账可销账：${stale.length} 条已不再违规，跑 node scripts/check-comment-limit.mjs --update-baseline 收缩台账`);
  }
  console.log(`注释基线通过：台账 ${keys.size} 条，本次无新增违规。`);
}

/** JSON 输出：把结果交给别的脚本消费，不再靠解析中文文本。 */
function reportJson() {
  const { files, blocks, skipped } = collect(REPO_ROOT);
  const violations = blocks.filter(isViolating).map((b) => ({
    file: b.file,
    start: b.start,
    end: b.end,
    kind: b.kind,
    count: b.count,
    limit: b.limit,
    closed: b.closed,
    head: b.head,
    hash: b.hash
  }));
  const styleIssues = blocks.flatMap((b) =>
    b.styleIssues.map((issue) => ({ file: b.file, line: issue.line, kind: issue.kind, word: issue.word }))
  );
  console.log(JSON.stringify({ files: files.length, skipped, violations, styleIssues, total: violations.length + styleIssues.length }, null, 2));
  process.exit(violations.length + styleIssues.length > 0 ? 1 : 0);
}

// ===== 单行委托函数检查：函数体只剩一条 return 调用、包装名与被委托名近名的空壳 =====

/** 依赖、构建产物与虚拟环境里的代码一概不查 */
const SKIP_PARTS = new Set([
  'node_modules', '.git', 'dist', 'build', 'target', 'coverage', '.venv', 'venv',
  '__pycache__', 'vendor', '.next', '.nuxt', 'out', '.husky',
]);

/** 委托检查参与的源码扩展名 */
const DELEGATE_EXTS = new Set(['.java', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.py']);

/** 测试文件不查：测试里的辅助函数允许为了构造数据而包一层 */
const TEST_FILE = /\.(spec|test)\.[^.]+$|(Test|Tests)\.java$|^test_.*\.py$|.*_test\.py$/;

/** 不是函数声明的块关键字，避免把 if/for 当成方法 */
const BLOCK_KEYWORDS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'else', 'do', 'try', 'return', 'new',
  'function', 'synchronized', 'foreach', 'case', 'throw', 'super', 'this', 'with', 'using', 'lock',
]);

/** 豁免标记 */
const EXEMPT = /delegate-ok/;

/** 文件是否属于委托检查范围 */
function isCheckedFile(file) {
  const posix = file.replaceAll('\\', '/');
  if (!DELEGATE_EXTS.has(path.extname(posix).toLowerCase())) return false;
  if (TEST_FILE.test(path.basename(posix))) return false;
  return !posix.split('/').some((part) => SKIP_PARTS.has(part));
}

/** 递归收集参与委托检查的源码文件 */
function walkCodeFiles(dir) {
  return walkFiles(dir, {
    include: (name) => DELEGATE_EXTS.has(path.extname(name).toLowerCase()),
    skipDirs: SKIP_PARTS,
  });
}

/** 参数是否无计算：裸标识符、成员链与固定字面量；带插值的模板串、嵌套调用、运算不算。 */
function isBareArg(raw) {
  const arg = raw.trim();
  if (arg === '') return true;
  if (/^(?:true|false|null|undefined|NaN|Infinity)$/.test(arg)) return true;
  if (/^(?:'[^']*'|"[^"]*"|`(?:[^`$]|\$(?!\{))*`)$/.test(arg)) return true;
  if (/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(arg)) return true;
  return /^(?:this|[A-Za-z_$][\w$]*)(?:\s*\.\s*[A-Za-z_$][\w$]*)*$/.test(arg);
}

/** 表达式是否「只调用一个函数，且实参都是裸值」 */
function asSingleCall(expr) {
  let text = expr.trim().replace(/;\s*$/, '').trim();
  // `return (g(v));` 里的括号是多余的，剥掉后再判断，别漏报
  while (text.startsWith('(') && text.endsWith(')')) {
    let depth = 0;
    let wraps = true;
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '(') depth++;
      else if (text[i] === ')' && --depth === 0 && i < text.length - 1) { wraps = false; break; }
    }
    if (!wraps) break;
    text = text.slice(1, -1).trim();
  }
  const m = text.match(/^(?:await\s+)?((?:this|[A-Za-z_$][\w$]*)(?:\s*\.\s*[A-Za-z_$][\w$]*)*)\s*\(([\s\S]*)\)$/);
  if (!m) return null;
  const callee = m[1].replace(/\s+/g, '');
  const args = m[2].trim() === '' ? [] : m[2].split(',');
  if (!args.every(isBareArg)) return null;
  return { callee, args };
}

/** 函数体是否只有一条 return 调用语句 */
function singleReturnCall(body) {
  const trimmed = body.trim();
  if (trimmed === '') return null;
  if (trimmed.includes(';') && !trimmed.endsWith(';')) return null;
  if (trimmed.slice(0, -1).includes(';')) return null;
  const withoutSemi = trimmed.replace(/;\s*$/, '').trim();
  if (!/^return\b/.test(withoutSemi)) return null;
  return asSingleCall(withoutSemi.replace(/^return\b/, ''));
}

/** 只认紧挨函数头的注释/注解块；中间隔了代码就停，避免豁免误伤下一个函数 */
function hasExemption(rawText, startLine) {
  const lines = rawText.split('\n');
  for (let i = startLine - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (EXEMPT.test(line)) return true;
    if (line === '' || /^(\/\/|\/\*|\*|#|@)/.test(line)) continue;
    break;
  }
  return false;
}

/** 收集花括号语言（Java / TS / JS / Vue）里的单行委托函数 */
function scanBraceLanguage(rawText, ext) {
  const syntax = syntaxOfExt(ext);
  const text = commentFree(rawText, syntax);
  const code = codeView(rawText, syntax);
  const lineOf = lineIndex(text);
  const found = [];
  const seen = new Set();

  const consider = (name, headIndex, bodyStart, bodyEnd, expression) => {
    if (!name || BLOCK_KEYWORDS.has(name)) return;
    if (bodyEnd < 0) return;
    const body = expression ?? text.slice(bodyStart + 1, bodyEnd);
    const call = expression ? asSingleCall(expression) : singleReturnCall(body);
    if (!call) return;
    // 挡掉真递归（自己调自己），但 a.load() 调 b.load() 是委托，照报
    if (call.callee === name || call.callee === `this.${name}`) return;
    const line = lineOf(headIndex);
    const key = String(bodyStart);
    if (seen.has(key)) return;
    seen.add(key);
    found.push({
      line,
      endLine: lineOf(Math.max(bodyStart, bodyEnd)),
      name,
      callee: call.callee,
      body: body.trim().replace(/\s+/g, ' ').slice(0, 80),
    });
  };

  // 形态一：function 声明 / 函数表达式
  for (const m of text.matchAll(/\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g)) {
    const open = text.indexOf('{', m.index + m[0].length);
    const close = open < 0 ? -1 : matchBrace(code, open);
    consider(m[1], m.index, open, close);
  }

  // 形态二：具名箭头函数，含 `const f = async (v) => toIso(v)` 与块体写法
  const arrow = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::\s*[^=]+)?=\s*(?:async\s*)?(?:<[^>\n]+>\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::\s*[^=]*?)?\s*=>/g;
  for (const m of text.matchAll(arrow)) {
    let i = m.index + m[0].length;
    while (i < text.length && /\s/.test(text[i])) i++;
    if (text[i] === '{') {
      const close = matchBrace(code, i);
      consider(m[1], m.index, i, close);
      continue;
    }
    const end = text.indexOf(';', i);
    const expression = text.slice(i, end < 0 ? text.length : end);
    consider(m[1], m.index, i, i, expression);
  }

  // 形态三：对象属性箭头，如 `const api = { f: (v) => g(v) }`
  const propArrow = /(?:^|[,{])\s*([A-Za-z_$][\w$]*)\s*:\s*(?:async\s*)?(?:<[^>\n]+>\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::\s*[^=]*?)?\s*=>/g;
  for (const m of text.matchAll(propArrow)) {
    let i = m.index + m[0].length;
    while (i < text.length && /\s/.test(text[i])) i++;
    if (text[i] === '{') {
      const close = matchBrace(code, i);
      consider(m[1], m.index, i, close);
      continue;
    }
    // 对象属性箭头没有分号收尾，截到行尾或对象结束的 }，别把 } 算进表达式
    const lineEnd = text.indexOf('\n', i);
    const brace = text.indexOf('}', i);
    const end = Math.min(...[lineEnd, brace].filter((x) => x >= 0), text.length);
    consider(m[1], m.index, i, i, text.slice(i, end));
  }

  // 形态四：类方法 / 对象方法 / Java 方法，签名必须在同一行内闭合
  const method = /^(?!\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\b)[ \t]*(?:@[\w.]+(?:\([^)]*\))?\s+)*(?:(?:public|protected|private|static|final|abstract|synchronized|native|default|strictfp|async|override|readonly|virtual|internal)\s+)*(?:<[^>{}\n]+>\s*)?(?:[A-Za-z_$][\w$<>[\],.? ]*\s+)?([A-Za-z_$][\w$]*)\s*\(([^;{}]*)\)\s*(?:throws\s+[\w$.,<>\\[\]?\s]+)?(?::\s*[^{}\n]+)?\{/gm;
  for (const m of text.matchAll(method)) {
    const open = m.index + m[0].length - 1;
    const close = matchBrace(code, open);
    consider(m[1], m.index, open, close);
  }

  return found;
}

/** 收集 Python 里的单行委托函数，按缩进切函数体 */
function scanPython(rawText) {
  const text = commentFree(rawText, 'python');
  const lines = text.split('\n');
  const found = [];
  const def = /^([ \t]*)(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(([\s\S]*?)\)\s*(?:->\s*[^:]+)?\s*:/;

  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(def);
    if (!m) continue;
    const indent = m[1].length;
    const name = m[2];
    const inline = lines[i].slice(m[0].length).trim();
    let body;
    if (inline !== '') {
      body = inline;
    } else {
      const statementLines = [];
      for (let j = i + 1; j < lines.length; j++) {
        if (lines[j].trim() === '') continue;
        const lead = lines[j].match(/^[ \t]*/)[0].length;
        if (lead <= indent) break;
        statementLines.push(lines[j].trim());
        if (statementLines.length > 1) break;
      }
      if (statementLines.length !== 1) continue;
      body = statementLines[0];
    }
    const call = singleReturnCall(body);
    if (!call) continue;
    if (call.callee === name || call.callee === `this.${name}`) continue;
    if (hasExemption(rawText, i)) continue;
    found.push({
      line: i + 1,
      endLine: inline !== '' ? i + 1 : i + 2,
      name,
      callee: call.callee,
      body: body.trim().replace(/\s+/g, ' ').slice(0, 80),
    });
  }
  return found;
}

/** 包装名与被委托名是否近名：去常见前缀后相同或包含，或编辑距离 ≤2。 */
function isNearAlias(name, callee) {
  if (callee.includes('.')) return false;
  const strip = (s) => {
    const lower = s.toLowerCase();
    const prefixes = ['get','set','is','has','can','to','build','create','update','delete','list','query','find','parse','format','resolve','load','fetch','handle','on','ensure','compute','convert','normalize'];
    const hit = prefixes.find((p) => lower.startsWith(p) && lower.length > p.length + 1);
    return hit ? lower.slice(hit.length) : lower;
  };
  const a = strip(name);
  const b = strip(callee);
  if (a === b || a.includes(b) || b.includes(a)) return true;
  if (Math.abs(a.length - b.length) > 2) return false;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev.splice(0, prev.length, ...cur);
  }
  return prev[b.length] <= 2;
}

/** 从源码找单行委托：仅直接函数调用且包装名与被委托名近名，跨对象调用不算。 */
function findDelegatingWrappers(rawText, ext) {
  const found = ext === '.py' ? scanPython(rawText) : scanBraceLanguage(rawText, ext);
  return found.filter(
    (item) => !hasExemption(rawText, item.line - 1) && !item.callee.includes('.') && isNearAlias(item.name, item.callee)
  );
}

/** 本次暂存新增的行号集合 */
function stagedAddedLines(file) {
  return parseAddedLines(git(['diff', '--cached', '-U0', '--', file]));
}

/** 从违规函数提取名字与委托目标，全仓把同名或委托到同目标的散落实现一并揪出 */
function collectFamily(stagedViolations, wholeRepo) {
  if (stagedViolations.length === 0) return [];
  const names = new Set(stagedViolations.flatMap((v) => [v.name, v.callee]).filter(Boolean));
  const seen = new Set();
  const family = [];
  const stagedKeys = new Set(stagedViolations.map((v) => `${v.file}:${v.line}`));
  for (const item of wholeRepo) {
    if (!names.has(item.name) && !names.has(item.callee)) continue;
    const key = `${item.file}:${item.line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    family.push({ ...item, fromStaged: stagedKeys.has(key) });
  }
  return family;
}

/** 全仓盘点单行委托函数，返回违规与扫描口径 */
function collectDelegateAll() {
  const violations = [];
  let scanned = 0;
  for (const abs of walkCodeFiles(REPO_ROOT)) {
    const file = rel(abs);
    if (!isCheckedFile(file)) continue;
    scanned++;
    for (const item of findDelegatingWrappers(fs.readFileSync(abs, 'utf8'), path.extname(file).toLowerCase())) {
      violations.push({ ...item, file });
    }
  }
  violations.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  return { violations, scope: `全仓库 ${scanned} 个业务源码文件（存量盘点）` };
}

/** 暂存模式只报本次碰到的委托，命中后扩大到全仓同族一并列出 */
function collectDelegateStaged() {
  const files = stagedFiles().filter((file) => isCheckedFile(file));
  const stagedViolations = [];
  for (const file of files) {
    const added = stagedAddedLines(file);
    if (added.size === 0) continue;
    const raw = fs.readFileSync(path.join(REPO_ROOT, file), 'utf8');
    for (const item of findDelegatingWrappers(raw, path.extname(file).toLowerCase())) {
      const touched = [...added].some((no) => no >= item.line && no <= item.endLine);
      if (touched) stagedViolations.push({ ...item, file });
    }
  }
  if (stagedViolations.length === 0) {
    return { violations: [], scope: `本次暂存 ${files.length} 个业务源码文件` };
  }
  const wholeRepo = [];
  for (const abs of walkCodeFiles(REPO_ROOT)) {
    const file = rel(abs);
    if (!isCheckedFile(file)) continue;
    for (const item of findDelegatingWrappers(fs.readFileSync(abs, 'utf8'), path.extname(file).toLowerCase())) {
      wholeRepo.push({ ...item, file });
    }
  }
  return { violations: collectFamily(stagedViolations, wholeRepo), scope: `本次暂存 ${files.length} 个业务源码文件（已扩大到全仓同族）` };
}

function main() {
  const opts = parseArgs(process.argv);
  if (opts.updateBaseline) return updateBaseline(opts.baselinePath, opts.force);
  if (opts.baseline) return checkAgainstBaseline(opts.baselinePath);
  if (opts.json) return reportJson();

  const { files, violations } = opts.all ? checkAll(REPO_ROOT) : checkStaged();
  const delegate = opts.all ? collectDelegateAll() : collectDelegateStaged();
  const scope = opts.all
    ? `全仓库 ${files.length} 个源码文件`
    : files.length === 0
      ? '暂存区没有源码文件'
      : `本次暂存 ${files.length} 个源码文件`;

  if (violations.length === 0) {
    console.log(`注释合规：${scope}（文件头 ≤${LIMITS.header} / 函数 ≤${LIMITS.function} / 普通 ≤${LIMITS.plain}，不写为什么、不用黑话）`);
  } else {
    console.error(`❌ 注释违规 ${violations.length} 处：\n`);
    for (const v of violations) console.error(`  · ${v}\n`);
    console.error('规则：文件头 ≤5 行、函数注释 ≤2 行、普通注释 ≤1 行；只陈述客观作用，不写「为什么」；不用黑话。');
  }

  if (delegate.violations.length === 0) {
    console.log(`委托函数合规：${delegate.scope}，没有单行转手函数`);
  } else {
    console.error(`❌ 发现单行委托函数 ${delegate.violations.length} 个（函数体只有一行，且只是把参数原样转给另一个函数）：\n`);
    for (const v of delegate.violations) {
      const tag = v.fromStaged === false ? '同族扩散' : '本次命中';
      console.error(`  · [${tag}] ${v.file}:${v.line}  ${v.name}() → ${v.callee}()`);
      console.error(`      函数体：「${v.body}」`);
    }
    console.error('\n改法：删掉包装函数，调用方直接调被委托的函数；被委托的函数名太专用（如 toBusinessIso），');
    console.error('      就把名字改成通用语义（如 formatDateTime），让所有调用方共用一处实现，别再各造一层壳。');
    console.error('      确属接口实现、框架固定签名等必须保留的，在函数上方写一行 `// delegate-ok: 原因`。');
  }

  process.exit(violations.length + delegate.violations.length > 0 ? 1 : 0);
}

if (isMain(import.meta.url)) main();
