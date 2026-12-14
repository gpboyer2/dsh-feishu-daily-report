/**
 * @file
 *
 * 测试断言禁令：期望值里出现类名 / CSS / className 记「样式」，界面层测试出现中文字面量记「文案」。
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { rel, walkFiles } from "./common.mjs";
import { codeView } from "./source-lexer.mjs";

const CJK = /[\u4e00-\u9fa5]/;

/** 类名：任意值写法 */
const CLASS_ARBITRARY = /(?:^|[\s"'`])(?:[a-z-]+:)*[a-z-]+-\[[^\]]+\]/;
/** 类名：数字档 */
const CLASS_NUMERIC =
  /(?:^|[\s"'`])(?:p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|w|h|min-w|max-w|gap|space-x|space-y|rounded|leading|tracking|opacity|z|inset|text|bg|border|font)-\d/;
/** 类名：本项目的 fdr- 前缀类（定义在 src/client/styles.js） */
const CLASS_PALETTE = /(?:^|[\s"'`])fdr-[a-z0-9-]+/;
/** 裸排版工具类：整串至少两个 token 才认，避免把 `"fixed"`、`"right"` 这种单词当类名 */
const CLASS_LAYOUT =
  /(?:^|\s)(?:flex|grid|inline-flex|items-center|justify-between|justify-center|shrink-0|grow|truncate|uppercase|hidden|block|inline-block|relative|absolute|fixed|sticky)(?:\s|$)/;
/** CSS 声明（行内样式、样式表片段） */
const CSS_DECLARATION =
  /(?:^|[;\s'"])(?:color|background(?:-color)?|font-size|font-weight|line-height|margin|padding|display|position|border-radius|z-index)\s*:/;
/** 呈现细节：类名属性、行内样式 */
const STYLE_ATTR = /\bclassName\b|\bclassList\b|style=\{\{|\.style\b/;

/** 文案断言的长度上限：标签、提示语都在这个长度内，更长的算内容不算文案 */
const COPY_MAX_LENGTH = 12;

/** 数字带量纲（`1.23 万`、`-2.0 亿`）：断言的是换算，不是文案 */
const NUMBER_WITH_UNIT = /^[+\-−]?\d[\d.,_\s]*[万亿千百]?$/;

/** 异常文案属于接口契约，不算界面文案；node:assert 的 throws / rejects 同样豁免 */
const CONTRACT_MATCHER = /toThrow|assertThrows|assertThatThrownBy|pytest\.raises|expectException|assertRaises|assert\.\s*(?:throws|rejects)/i;

/** 一条断言语句的起点 */
const ASSERTION_START = {
  js: /(?:\bassert\s*(?:\.\s*\w+)?\s*\(|\bexpect\s*\()/,
  java: /(?:\bassert\w*\s*\(|\bassertThat\w*\s*\(|\bverify\s*\(|\bisEqualTo\s*\(|\bhasText\s*\(|\bcontainsString\s*\()/,
  python: /(?:^\s*assert\b|\bself\.assert\w+\s*\()/,
};

/**
 * 一行里括号的净深度。
 *
 * <p>只认代码视图的行：字符串与注释里的括号在视图里已经是空格，不会影响配对。
 *
 * @param {string} codeLine 代码视图的一行
 * @returns {number}
 */
function depthDelta(codeLine) {
  let depth = 0;
  for (const ch of codeLine) {
    if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") depth -= 1;
  }
  return depth;
}

/**
 * 按顶层逗号切参数。
 *
 * @param {string} text 参数文本
 * @returns {string[]} 各参数原文
 */
function splitArgs(text) {
  const args = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") quote = ch;
    else if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") depth -= 1;
    else if (ch === "," && depth === 0) {
      args.push(text.slice(start, i));
      start = i + 1;
    }
  }
  args.push(text.slice(start));
  return args.map((item) => item.trim()).filter((item) => item.length > 0);
}

/**
 * 从开括号起取到配对的右括号之间的文本。
 *
 * @param {string} text 语句
 * @param {number} openIndex 开括号位置
 * @returns {string} 括号内的文本
 */
function callArgs(text, openIndex) {
  let depth = 0;
  let quote = null;
  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") quote = ch;
    else if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return text.slice(openIndex + 1, i);
    }
  }
  return "";
}

/**
 * 语句里的字符串字面量内容。
 *
 * @param {string} text 语句或参数文本
 * @returns {string[]} 字面量内容
 */
function literals(text) {
  return [...text.matchAll(/(['"`])((?:(?!\1)[\s\S])*?)\1/g)].map((match) => match[2]);
}

/**
 * 一段字面量像不像类名 / 样式。
 *
 * @param {string} text 字面量内容
 * @returns {boolean}
 */
function looksLikeStyle(text) {
  // 带中文的是文案不是类名，直接放过（文案另有判据）
  if (CJK.test(text)) return false;
  if (CLASS_ARBITRARY.test(text) || CLASS_NUMERIC.test(text) || CLASS_PALETTE.test(text)) return true;
  return text.trim().split(/\s+/).length >= 2 && CLASS_LAYOUT.test(text);
}

/**
 * 一条断言语句里被比较的「期望值」参数。
 *
 * @param {string} statement 断言语句
 * @param {string} language js / java / python
 * @returns {string[]} 期望值参数文本
 */
function expectedArgs(statement, language) {
  const out = [];
  if (language === "js") {
    for (const match of statement.matchAll(/\bassert\s*\.\s*(?:equal|strictEqual|deepEqual|deepStrictEqual|match)\s*\(/g)) {
      const args = splitArgs(callArgs(statement, match.index + match[0].length - 1));
      if (match[0].includes("match")) continue;
      if (args.length >= 2) out.push(args[1]);
    }
    for (const match of statement.matchAll(
      /\.\s*to(?:Be|Equal|StrictEqual|Contain|Match|Include|HaveTextContent|HaveClass|HaveStyle)\s*\(/g,
    )) {
      const args = splitArgs(callArgs(statement, match.index + match[0].length - 1));
      if (args.length >= 1) out.push(args[0]);
    }
    return out;
  }
  if (language === "java") {
    for (const match of statement.matchAll(/\b(?:assertEquals(?:_\w+)?|isEqualTo|hasText|containsString)\s*\(/g)) {
      const args = splitArgs(callArgs(statement, match.index + match[0].length - 1));
      if (args.length >= 1) out.push(args[0]);
    }
    return out;
  }
  for (const match of statement.matchAll(/==\s*/g)) {
    out.push(statement.slice(match.index + match[0].length));
  }
  for (const match of statement.matchAll(/\bassert(?:Equal|In|Regex)?\s*\(/g)) {
    out.push(...splitArgs(callArgs(statement, match.index + match[0].length - 1)).slice(0, 2));
  }
  return out;
}

/**
 * 扫一个测试文件，找出断言样式或文案的语句。
 *
 * @param {string} text 文件内容
 * @param {{language?: 'js'|'java'|'python', checkCopy?: boolean}} [options]
 *   language 决定断言写法；checkCopy 为 false 时只查样式（后端业务测试用）
 * @returns {Array<{line: number, kind: 'style'|'copy', snippet: string}>}
 */
export function findForbiddenAssertions(text, { language = "js", checkCopy = true } = {}) {
  const start = ASSERTION_START[language];
  if (!start) throw new Error(`不支持的测试语言：${language}`);
  const lines = text.split("\n");
  // 注释行与字符串内容在视图里已是空格：既不会误报断言，也省掉逐行判断注释前缀
  const codeLines = codeView(text, language).split("\n");
  const violations = [];
  let index = 0;

  while (index < lines.length) {
    if (!start.test(codeLines[index])) {
      index += 1;
      continue;
    }
    const startLine = index + 1;
    let statement = lines[index];
    let depth = depthDelta(codeLines[index]);
    let cursor = index;
    while (depth > 0 && cursor + 1 < lines.length && cursor - index < 30) {
      cursor += 1;
      statement += `\n${lines[cursor]}`;
      depth += depthDelta(codeLines[cursor]);
    }
    index = cursor + 1;

    const snippet = statement.replace(/\s+/g, " ").slice(0, 160);
    const literalList = literals(statement);

    if (STYLE_ATTR.test(statement) || literalList.some(looksLikeStyle) || literalList.some((item) => CSS_DECLARATION.test(item))) {
      violations.push({ line: startLine, kind: "style", snippet });
      continue;
    }
    if (!checkCopy || CONTRACT_MATCHER.test(statement)) continue;

    // 期望值是数组字面量时断言的是列表或枚举（如地区、状态码），属于业务数据，不是单条界面文案
    const copyHit = expectedArgs(statement, language).some(
      (arg) =>
        !/^\s*\[/.test(arg) &&
        literals(arg).some(
          (item) => CJK.test(item) && item.length <= COPY_MAX_LENGTH && !NUMBER_WITH_UNIT.test(item),
        ),
    );
    if (copyHit) violations.push({ line: startLine, kind: "copy", snippet });
  }

  return violations;
}

/** 违规类别的中文说明：检查脚本原样打印 */
export const VIOLATION_LABEL = {
  style: "断言样式（类名 / CSS / className）",
  copy: "断言界面文案",
};

/** 遍历测试文件时跳过的目录 */
const SKIP_DIRS = new Set([
  "node_modules", ".git", "dist", "target", "build", "coverage",
  ".venv", "venv", "__pycache__", ".tox", ".mvn", "out",
]);

/**
 * 扫一组测试目录，返回违规断言（带仓库相对路径）。
 *
 * @param {{root: string, groups: Array<{dirs?: string[], dir?: string, include: Function, language?: string, checkCopy?: boolean}>}} options
 * @returns {Array<{file: string, line: number, kind: string, snippet: string}>}
 */
export function collectViolations({ root, groups = [] }) {
  const found = [];
  for (const group of groups) {
    const dirs = group.dirs || (group.dir ? [group.dir] : []);
    for (const dir of dirs) {
      const files = walkFiles(join(root, dir), {
        include: group.include || (() => true),
        skipDirs: SKIP_DIRS,
      }).sort();
      for (const abs of files) {
        const hits = findForbiddenAssertions(readFileSync(abs, "utf8"), {
          language: group.language || group.kind || "js",
          checkCopy: group.checkCopy !== false,
        });
        const file = rel(abs, root);
        for (const hit of hits) found.push({ file, line: hit.line, kind: hit.kind, snippet: hit.snippet });
      }
    }
  }
  return found;
}

/** 违规的计数键：文件 + 类别，用作存量基线 */
function violationKey(item) {
  return `${item.file}|${item.kind}`;
}

/** 把违规按「文件|类别」汇总成计数表 */
function tally(violations) {
  const counts = {};
  for (const item of violations) counts[violationKey(item)] = (counts[violationKey(item)] || 0) + 1;
  return counts;
}

/**
 * 断言样式 / 文案的提交门禁：基线内的只提示，超出基线或新文件命中即拒。
 *
 * @param {{root: string, groups: Array<Object>, baselineFile: string, updateBaseline?: boolean, log?: Function}} options
 * @returns {{ok: boolean, backlog: number, fresh: Array<Object>}}
 */
export function runTestGuard({ root, groups, baselineFile, updateBaseline = false, log = console.log }) {
  const violations = collectViolations({ root, groups });
  const counts = tally(violations);

  if (updateBaseline) {
    writeFileSync(baselineFile, `${JSON.stringify({ counts }, null, 2)}
`);
    log(`已写入基线：${violations.length} 处存量（${Object.keys(counts).length} 个文件/类别）`);
    return { ok: true, backlog: violations.length, fresh: [] };
  }

  let baseline = { counts: {} };
  try {
    baseline = JSON.parse(readFileSync(baselineFile, "utf8"));
  } catch {
    baseline = { counts: {} };
  }

  const seen = {};
  const fresh = [];
  for (const item of violations) {
    const key = violationKey(item);
    seen[key] = (seen[key] || 0) + 1;
    const allowed = Number(baseline.counts?.[key] || 0);
    if (seen[key] > allowed) fresh.push(item);
  }

  if (violations.length > 0) {
    log(`⚠️ 存量断言样式 / 文案 ${violations.length} 处（基线冻结，新增必拒；清完请 --update-guard-baseline 收紧）。`);
  }
  if (fresh.length === 0) {
    log("✅ 没有新增断言样式或文案的用例。");
    return { ok: true, backlog: violations.length, fresh };
  }

  log(`❌ 新增断言样式或文案 ${fresh.length} 处。这两类不进用例：样式改内边距就红、文案改字就红，都不影响业务。`);
  log("   处理办法：删掉这类断言（同条用例里还有逻辑断言就只删那几行）；别改判据绕过去。");
  for (const item of fresh) log(`   ${item.file}:${item.line} [${VIOLATION_LABEL[item.kind] || item.kind}] ${item.snippet}`);
  return { ok: false, backlog: violations.length, fresh };
}
