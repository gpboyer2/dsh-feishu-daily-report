/**
 * @file 测试用例可删候选扫描：按分档给出文件、行号、用例名，供 check-test-count.mjs 超限时输出。
 * 支持 java / js / python 三类用例；js 组可判定空断言、纯文案、完全重复与组件渲染。
 * 用例的识别只在 source-lexer 的代码视图上做：字符串与注释里的字样不算用例，计数口径也只有这一份。
 */
import fs from 'node:fs';
import path from 'node:path';
import { rel, walkFiles } from './common.mjs';
import { codeView, commentFree, lineAt, matchBrace, matchParen } from './source-lexer.mjs';

/** 候选分档与输出顺序，越靠前越该删 */
export const LEVELS = [
  { kind: 'empty', label: '无断言', note: '整段没有 assert / expect / verify，删掉不损失断言覆盖' },
  { kind: 'copy', label: '只断言界面文案', note: '规则不许写，删掉或改成断言业务状态' },
  { kind: 'duplicate', label: '完全重复', note: '同文件里名称与正文都一样，属于复制粘贴' },
  { kind: 'mount', label: '组件渲染测试', note: '规则不写组件渲染；能改成纯函数测试就改，改不了再删' },
  { kind: 'weak', label: '弱断言', note: '只断言非空或真假，删前确认有没有别处覆盖同一分支' },
];

/** 永远不进的目录：依赖、构建产物、覆盖率、虚拟环境 */
const DEFAULT_SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'target', 'build', 'coverage',
  '.venv', 'venv', '__pycache__', '.tox',
]);

/** 中文字符 */
const CJK = /[\u4e00-\u9fa5]/;

/** 期望值是单个中文字符串字面量的断言 */
const STRING_ASSERTION =
  /\.\s*to(?:Be|Equal|StrictEqual|Contain|Match|Include)\s*\(\s*(['"`])((?:(?!\1)[\s\S])*)\1\s*\)/;

/** 异常文案属于接口契约，不算界面文案 */
const CONTRACT_MATCHER = /\.\s*to(?:Throw|ThrowError|Reject|Rejects|MatchInlineSnapshot)\b/;

/** js 断言：expect / assert.xxx / should */
const JS_ASSERT = /\b(?:expect|assert)(?:\.\w+)?\s*\(|\.should\b/;

/** Java 断言：任何 assert 开头的方法（含自定义 assertXxx 辅助）、verify、MockMvc 都算断言 */
const JAVA_ASSERT =
  /\bassert\w*\s*\(|\bverify(?:NoMoreInteractions|NoInteractions)?\s*\(|\bandExpect\s*\(|\bandDo\s*\(|\buntil\s*\(|\bassertNext\s*\(|\bexpectMessage\s*\(/;

/** Python 断言：assert 语句、pytest.raises、unittest self.assert* */
const PYTHON_ASSERT = /^\s*assert\b|pytest\.raises|self\.assert\w+\s*\(/m;

/** Java 用例注解：参数化用例也是一条 */
const JAVA_CASE_ANNOTATION = /@(?:Test|ParameterizedTest)\b/g;

/** js 用例声明：it / test 及其链式修饰，前面不能是点或标识符（避开 obj.test( 与 expect().test(） */
const JS_CASE_CALL = /(?<![\w$.])(?:it|test)((?:\.\w+)*)\s*\(/g;

/** 链式修饰里属于生命周期钩子或分组的关键字，不是用例 */
const JS_NOT_CASE = /\.(?:after|afterEach|before|beforeEach|describe|use|extend)\b/;

/** 组的目录列表 */
function dirsOf(group) {
  return group.dirs ?? [group.dir];
}

/** 用例块的行范围：视图与原文行号一致，按原文切出行文本 */
function sliceLines(lines, startLine, endLine) {
  return lines.slice(startLine - 1, endLine).join('\n');
}

/**
 * Java 用例：@Test / @ParameterizedTest 之后必须真的跟着一个有方法体的方法。
 *
 * @param {string} text 源文件全文
 * @returns {Array<{startLine: number, endLine: number, name: string, body: string, keyBody: string, title: string}>}
 */
export function javaCases(text) {
  const code = codeView(text, 'java');
  const raw = commentFree(text, 'java');
  const lines = text.split('\n');
  const cases = [];
  for (const match of code.matchAll(JAVA_CASE_ANNOTATION)) {
    const open = methodBodyOpen(code, match.index + match[0].length);
    if (open < 0) continue;
    const close = matchBrace(code, open);
    if (close < 0) continue;
    const startLine = lineAt(text, match.index);
    const endLine = lineAt(text, close);
    const header = text.slice(match.index, open);
    const display = [...header.matchAll(/@DisplayName\s*\(\s*"((?:[^"\\]|\\.)*)"\s*\)/g)].pop();
    cases.push({
      startLine,
      endLine,
      name: display ? display[1] : javaMethodName(code, open),
      body: code.slice(open, close + 1),
      keyBody: raw.slice(open, close + 1).replace(/\s+/g, ' ').trim(),
      title: lines[startLine - 1].trim(),
    });
  }
  return cases;
}

/** 注解之后的方法体 `{`：先跳过注解自己的参数与后续注解，再认方法参数列表 */
function methodBodyOpen(code, from) {
  let i = from;
  // 命中注解自己的参数列表，如 @Test(expected = X.class)、@ParameterizedTest(name = "{0}")
  if (code[i] === '(') {
    const close = matchParen(code, i);
    if (close < 0) return -1;
    i = close + 1;
  }
  for (;;) {
    const annotation = code.slice(i).match(/^\s*@[\w$.]+/);
    if (!annotation) break;
    i += annotation[0].length;
    if (code[i] === '(') {
      const close = matchParen(code, i);
      if (close < 0) return -1;
      i = close + 1;
    }
  }
  const paren = code.indexOf('(', i);
  const brace = code.indexOf('{', i);
  const semi = code.indexOf(';', i);
  // 没有参数列表就不是方法（类声明、字段），抽象方法没有方法体
  if (paren < 0) return -1;
  if (brace >= 0 && brace < paren) return -1;
  if (semi >= 0 && semi < paren) return -1;
  const close = matchParen(code, paren);
  if (close < 0) return -1;
  const body = code.indexOf('{', close);
  const end = code.indexOf(';', close);
  if (body < 0) return -1;
  if (end >= 0 && end < body) return -1;
  return body;
}

/** 从方法体的 `{` 往前找参数列表的 `)`，再配对到 `(`，返回方法名 */
function javaMethodName(code, openIndex) {
  const close = code.lastIndexOf(')', openIndex);
  if (close < 0) return '';
  let depth = 0;
  for (let i = close; i >= 0; i -= 1) {
    if (code[i] === ')') depth += 1;
    else if (code[i] === '(') {
      depth -= 1;
      if (depth === 0) {
        const name = code.slice(0, i).match(/(\w+)\s*$/);
        return name ? name[1] : '';
      }
    }
  }
  return '';
}

/**
 * Python 用例：模块级或类下的 test_ 函数；函数里再嵌套的 def、字符串里的 def 都不算。
 *
 * @param {string} text 源文件全文
 * @returns {Array<{startLine: number, endLine: number, name: string, body: string, title: string}>}
 */
export function pythonCases(text) {
  const code = codeView(text, 'python');
  const lines = code.split('\n');
  const original = text.split('\n');
  const cases = [];
  const stack = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim()) continue;
    const indent = line.match(/^[ \t]*/)[0].length;
    while (stack.length > 0 && indent <= stack[stack.length - 1].indent) stack.pop();
    const def = line.match(/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/);
    if (def) {
      const insideFunction = stack.some((item) => item.kind === 'def');
      if (!insideFunction && def[1].startsWith('test_')) {
        const end = suiteEnd(lines, i, indent);
        cases.push({
          startLine: i + 1,
          endLine: end + 1,
          name: def[1],
          body: sliceLines(lines, i + 1, end + 1),
          title: original[i].trim(),
        });
      }
      stack.push({ indent, kind: 'def' });
      continue;
    }
    if (/^\s*class\s+[A-Za-z_]\w*/.test(line)) stack.push({ indent, kind: 'class' });
  }
  return cases;
}

/** 缩进块的最后一行：下一条缩进不深于本块的非空行之前 */
function suiteEnd(lines, start, indent) {
  let end = start;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (!lines[i].trim()) continue;
    if (lines[i].match(/^\s*/)[0].length <= indent) break;
    end = i;
  }
  return end;
}

/**
 * js 用例：it / test 及其链式修饰的调用，按括号配对切块。
 *
 * @param {string} text 源文件全文
 * @returns {Array<{startLine: number, endLine: number, title: string, text: string}>}
 */
export function jsCases(text) {
  const code = codeView(text, 'js');
  const lines = text.split('\n');
  const cases = [];
  for (const match of code.matchAll(JS_CASE_CALL)) {
    if (JS_NOT_CASE.test(match[1] ?? '')) continue;
    const open = match.index + match[0].length - 1;
    let close = matchParen(code, open);
    if (close < 0) continue;
    // it.each(表)('标题', 回调) 是柯里化调用：数据参数在前，用例体在后，块要一直取到最后一个参数列表
    for (;;) {
      const next = code.slice(close + 1).match(/^\s*\(/);
      if (!next) break;
      const nextClose = matchParen(code, close + 1 + next[0].length - 1);
      if (nextClose < 0) break;
      close = nextClose;
    }
    const startLine = lineAt(text, match.index);
    const endLine = lineAt(text, close);
    cases.push({ startLine, endLine, title: lines[startLine - 1].trim(), text: sliceLines(lines, startLine, endLine) });
  }
  return cases;
}

/** 兼容旧调用名：前端用例块就是 js 用例 */
export const collectJsBlocks = jsCases;

/**
 * 一个文件里有多少条用例：三套测试共用一份解析，计数与候选扫描不会各说各话。
 *
 * @param {string} text 文件全文
 * @param {{kind: string}} group 组配置
 * @returns {number}
 */
export function countCases(text, group) {
  if (group.kind === 'java') return javaCases(text).length;
  if (group.kind === 'python') return pythonCases(text).length;
  return jsCases(text).length;
}

/** 用例标题：取 it / test 的第一个字符串参数 */
export function caseName(block) {
  const match = block.title.match(/^\s*(?:it|test)(?:\.\w+)*\s*\(\s*(['"`])([\s\S]*?)\1/);
  return match ? match[2].replace(/\s+/g, ' ').trim() : block.title;
}

/** 用例正文归一化：去注释、压空白，用来判「完全重复」 */
function normalizeBody(text) {
  return commentFree(text, 'js').replace(/\s+/g, ' ').trim();
}

/** 只断言非空、真假的 js 用例 */
function isWeakJs(body) {
  const calls = collectExpectCalls(body);
  if (calls.length === 0) return false;
  return calls.every((call) => /\.(?:not\s*\.\s*)?(?:toBeDefined|toBeTruthy|toBeFalsy|toBeNull|toBeUndefined)\s*\(/.test(call));
}

/** 收集块内每条完整的 expect(...) 语句，含跨行链式写法 */
function collectExpectCalls(text) {
  const calls = [];
  const pattern = /\bexpect\s*\(/g;
  let match;
  while ((match = pattern.exec(text))) {
    const open = match.index + match[0].length - 1;
    let end = matchParen(text, open);
    if (end < 0) break;
    for (;;) {
      const chain = text.slice(end + 1).match(/^\s*\.\s*[\w$]+\s*\(/);
      if (!chain) break;
      const nextOpen = end + 1 + chain[0].length - 1;
      const nextClose = matchParen(text, nextOpen);
      if (nextClose < 0) break;
      end = nextClose;
    }
    calls.push(text.slice(match.index, end + 1));
    pattern.lastIndex = end + 1;
  }
  return calls;
}

/** 判定 js 用例：空断言、纯文案；ui 组才判文案 */
export function judgeJs(block, group) {
  const body = commentFree(block.text, 'js');
  const ui = group.ui === true;
  if (!JS_ASSERT.test(body) && !(group.assertPattern && group.assertPattern.test(body))) {
    return { kind: 'empty', note: '整段没有 expect / assert，等于没测' };
  }
  if (!ui) return null;
  const calls = collectExpectCalls(body);
  if (calls.length === 0) return null;
  const literal = /(['"`])((?:(?!\1)[\s\S])*?)\1/g;
  const counts = new Map();
  for (const match of body.matchAll(literal)) {
    if (CJK.test(match[2])) counts.set(match[2], (counts.get(match[2]) ?? 0) + 1);
  }
  const copyOnly = calls.every((call) => {
    if (CONTRACT_MATCHER.test(call)) return false;
    const match = call.match(STRING_ASSERTION);
    if (!match) return false;
    const expected = match[2];
    return CJK.test(expected) && (counts.get(expected) ?? 0) === 1;
  });
  return copyOnly ? { kind: 'copy', note: '断言的全是中文界面文案' } : null;
}

/** 断言实参是不是裸值：只有标识符、字段访问、true/false/null 才算「没测什么」 */
function isBareArgument(args) {
  const text = args.trim();
  if (!text) return true;
  return /^[A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*$/.test(text) || /^(?:true|false|null)$/.test(text);
}

/** 只断言非空、真假、同一对象的 Java 用例 */
function isWeakJava(body) {
  const calls = [...body.matchAll(/\b(assert\w*|verify\w*)\s*\(/g)];
  if (calls.some((match) => match[1].startsWith('verify'))) return false;
  const weak = new Set(['assertNotNull', 'assertNull', 'assertTrue', 'assertFalse', 'assertSame', 'assertNotSame']);
  const asserts = calls.filter((match) => match[1] !== 'assert');
  if (asserts.length === 0) return false;
  return asserts.every((match) => {
    if (!weak.has(match[1])) return false;
    // assertTrue / assertFalse 里的条件如果是比较、方法调用，那是在断言业务结果，不算弱
    if (match[1] !== 'assertTrue' && match[1] !== 'assertFalse') return true;
    const open = match.index + match[0].length - 1;
    const close = matchParen(body, open);
    return close > open && isBareArgument(body.slice(open + 1, close));
  });
}

/** Java 用例：@DisplayName 优先，否则方法名 */
function scanJava(root, group, skipDirs) {
  const out = [];
  for (const dir of dirsOf(group)) {
    for (const abs of walkFiles(path.join(root, dir), { include: group.include, skipDirs })) {
      const file = rel(abs, root);
      const text = fs.readFileSync(abs, 'utf8');
      const seen = new Map();
      for (const item of javaCases(text)) {
        const key = `${item.name}\u0000${item.keyBody}`;
        if (seen.has(key)) {
          out.push({ kind: 'duplicate', group: group.name, file, line: item.startLine, name: item.name, note: `与第 ${seen.get(key)} 行的用例同名同正文` });
          continue;
        }
        seen.set(key, item.startLine);
        if (!JAVA_ASSERT.test(item.body) && !(group.assertPattern && group.assertPattern.test(item.body))) {
          out.push({ kind: 'empty', group: group.name, file, line: item.startLine, name: item.name, note: '方法体只调用了被测代码，没有 assert / verify' });
        } else if (isWeakJava(item.body)) {
          out.push({ kind: 'weak', group: group.name, file, line: item.startLine, name: item.name, note: '断言只有非空或真假判断' });
        }
      }
    }
  }
  return out;
}

/** js 用例：空断言、纯文案、重复、组件渲染 */
function scanJs(root, group, skipDirs) {
  const out = [];
  const ui = group.ui === true;
  for (const dir of dirsOf(group)) {
    for (const abs of walkFiles(path.join(root, dir), { include: group.include, skipDirs })) {
      const file = rel(abs, root);
      const text = fs.readFileSync(abs, 'utf8');
      const fileMounts = ui && /\b(?:shallowMount|mount)\s*\(/.test(codeView(text, 'js'));
      const seen = new Map();
      for (const block of jsCases(text)) {
        const name = caseName(block);
        const verdict = judgeJs(block, group);
        if (verdict) {
          out.push({ kind: verdict.kind, group: group.name, file, line: block.startLine, name, note: verdict.note });
          continue;
        }
        const key = `${name}\u0000${normalizeBody(block.text)}`;
        if (seen.has(key)) {
          out.push({ kind: 'duplicate', group: group.name, file, line: block.startLine, name, note: `与第 ${seen.get(key)} 行的用例同名同正文` });
          continue;
        }
        seen.set(key, block.startLine);
        if (isWeakJs(commentFree(block.text, 'js'))) {
          out.push({ kind: 'weak', group: group.name, file, line: block.startLine, name, note: '断言只有非空或真假判断' });
          continue;
        }
        if (fileMounts) {
          out.push({ kind: 'mount', group: group.name, file, line: block.startLine, name, note: '所在文件用了 mount / shallowMount，用例依赖组件挂载' });
        }
      }
    }
  }
  return out;
}

/** Python 用例：def test_ 起，按缩进收块 */
function scanPython(root, group, skipDirs) {
  const out = [];
  for (const dir of dirsOf(group)) {
    for (const abs of walkFiles(path.join(root, dir), { include: group.include, skipDirs })) {
      const file = rel(abs, root);
      for (const item of pythonCases(fs.readFileSync(abs, 'utf8'))) {
        if (!PYTHON_ASSERT.test(item.body)) {
          out.push({ kind: 'empty', group: group.name, file, line: item.startLine, name: item.name, note: '函数体没有 assert / pytest.raises' });
        }
      }
    }
  }
  return out;
}

/** 全部可删候选，按分档顺序、再按文件与行号排 */
export function collectCandidates({ root, groups, skipDirs = DEFAULT_SKIP_DIRS }) {
  const order = new Map(LEVELS.map((level, index) => [level.kind, index]));
  const all = [];
  for (const group of groups) {
    if (group.kind === 'java') all.push(...scanJava(root, group, skipDirs));
    else if (group.kind === 'python') all.push(...scanPython(root, group, skipDirs));
    else all.push(...scanJs(root, group, skipDirs));
  }
  return all.sort(
    (a, b) => order.get(a.kind) - order.get(b.kind) || a.file.localeCompare(b.file, 'zh') || a.line - b.line,
  );
}

/** 私用区、替换字符与典型 GBK 乱码字 */
const MOJIBAKE_CHARS = new Set('缁崵绮粻锛勬倞柊宥囩枂鎼梻鏁稉顓炵銊鐎剝澹掓鈧崗佺绠悊搴旂敤績鎺潈閿纭瀹銆閹哄牊娼堟鏅鍓潰鍘鐨犲眬閽鍑'.split(''));

/** 标题是否被错误转码 */
function isMojibake(text) {
  if (/[\uE000-\uF8FF\uFFFD]/.test(text)) return true;
  let hits = 0;
  for (const ch of new Set(text)) if (MOJIBAKE_CHARS.has(ch)) hits += 1;
  return hits >= 2;
}

/** 乱码标题替换成提示，正常标题原样返回 */
function displayCaseName(name) {
  return isMojibake(name) ? '（源文件转码损坏，建议修源码）' : name;
}

/** 打印可删候选清单；full 为 true 时每档全量列出 */
export function printCandidates({ candidates, total, limit, full, log, showPerLevel = 8 }) {
  const short = Math.max(0, total - limit);
  log(`   全仓库扫出可删候选 ${candidates.length} 条：`);
  if (short > 0) {
    log(
      candidates.length >= short
        ? `   删掉其中 ${short} 条即可回到上限内，清单按「删了最不心疼」排序。`
        : `   全部删掉仍超 ${short - candidates.length} 条，需要再合并同文件里的细碎用例。`,
    );
  } else {
    log('   当前未超限，这些候选用来腾余量，删哪条由你判断。');
  }
  for (const level of LEVELS) {
    const items = candidates.filter((item) => item.kind === level.kind);
    if (items.length === 0 && !full) continue;
    log('');
    log(`   ── ${level.label} · ${items.length} 条 ── ${level.note}`);
    if (items.length === 0) {
      log('      （无）');
      continue;
    }
    const shown = full ? items : items.slice(0, showPerLevel);
    for (const item of shown) {
      log(`      ${item.file}:${item.line}  ${displayCaseName(item.name)}`);
      log(`         ${item.group} · ${item.note}`);
    }
    if (shown.length < items.length) {
      const perFile = new Map();
      for (const item of items) perFile.set(item.file, (perFile.get(item.file) ?? 0) + 1);
      const top = [...perFile].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([file, count]) => `${file} ${count} 条`);
      log(`      ……还有 ${items.length - shown.length} 条，集中在：${top.join(' / ')}`);
      log('      完整清单：node scripts/check-test-count.mjs --suggest');
    }
  }
}

/** 用例条数最多的文件，用于合并细碎用例 */
export function printBiggestFiles(rows, log, count = 8) {
  const files = rows.slice().sort((a, b) => b.cases - a.cases).slice(0, count);
  log('');
  log('   用例条数最多的文件（合并细碎用例的线索）：');
  for (const row of files) log(`     ${String(row.cases).padStart(4)}  ${row.file}`);
}
