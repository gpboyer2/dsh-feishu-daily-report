/**
 * @file 源码词法视图：把注释、字符串/字符/模板字面量的内容等长换成空格，换行原样保留。
 * 门禁里凡是「数一数源码里有几个 X」的判断都先过这里，字符串与注释里的字样不再算代码。
 * 偏移与行号一一对应，所以可以拿视图上的位置回原文取文字；一门语言只在这里写一份写法。
 */

/** 各语言的注释与字面量写法：brace 系是 Java/C/C++，python 只有 # 与三引号，js 多模板串与正则 */
const SYNTAX = {
  java: { line: ['//'], block: [['/*', '*/']], quotes: ['"', "'"], textBlock: '"""' },
  cpp: { line: ['//'], block: [['/*', '*/']], quotes: ['"', "'"], textBlock: null },
  // python 的三引号是文档字符串，按注释算：不参与代码结构判断，注释视图里当注释文字审
  python: { line: ['#'], block: [], quotes: ['"', "'"], docstrings: ['"""', "'''"] },
  js: { line: ['//'], block: [['/*', '*/']], quotes: ['"', "'", '`'], regex: true },
  css: { line: [], block: [['/*', '*/']], quotes: [] },
  // less/scss 同时支持 // 与 /* */，不能按纯 css 只认块注释，否则行注释里的敏感词会漏审
  less: { line: ['//'], block: [['/*', '*/']], quotes: [] },
  sql: { line: ['--'], block: [['/*', '*/']], quotes: ["'", '"'] },
  hash: { line: ['#'], block: [], quotes: [] },
  html: { line: [], block: [['<!--', '-->']], quotes: [] },
  // vue 单文件组件：脚本段是 js，模板段是 html，两种注释都要认
  vue: { line: ['//'], block: [['/*', '*/'], ['<!--', '-->']], quotes: ['"', "'", '`'], regex: true },
};

/** 扩展名到词法写法：一门语言的注释符只在这里认一次，门禁别再各自判断扩展名 */
const EXT_SYNTAX = {
  '.java': 'java', '.kt': 'java', '.cs': 'java',
  '.c': 'cpp', '.h': 'cpp', '.cc': 'cpp', '.cpp': 'cpp', '.hpp': 'cpp',
  '.py': 'python',
  '.sql': 'sql', '.lua': 'sql',
  '.css': 'css', '.less': 'less', '.scss': 'less',
  '.yml': 'hash', '.yaml': 'hash', '.sh': 'hash', '.bash': 'hash', '.zsh': 'hash',
  '.xml': 'html', '.svg': 'html', '.html': 'html', '.htm': 'html',
  '.vue': 'vue',
};

/** 正则字面量前面可能出现、且不会让斜杠变成除号的字符 */
const REGEX_PRECEDERS = '([{=,:;!&|?+-*%~^<>';

/**
 * 扩展名到词法写法的对应：一处写清，别在每道门禁里各判一次 `.py`。
 *
 * @param {string} ext 含点的扩展名，如 `.ts`
 * @returns {string} java / cpp / python / js / css / less / sql / hash / html / vue
 */
export function syntaxOfExt(ext) {
  return EXT_SYNTAX[ext] ?? 'js';
}

/**
 * 生成词法视图：comments / literals 各自决定要不要把注释、字面量内容抹成空格。
 *
 * @param {string} text 源码全文
 * @param {string} syntax java / cpp / python / js / css / less / sql / hash / html / vue
 * @param {{comments?: boolean, literals?: boolean, code?: boolean}} [options] 默认两者都抹；`code: false` 表示只留注释
 * @returns {string} 与原文等长、换行位置一致的视图
 */
export function maskSource(text, syntax, { comments = true, literals = true, code = true } = {}) {
  const cfg = SYNTAX[syntax] ?? SYNTAX.js;
  const out = text.split('');
  const blank = (index) => {
    if (out[index] !== '\n') out[index] = ' ';
  };
  let lastSignificant = '';
  let i = 0;
  while (i < text.length) {
    // 注释段总是按注释跳过整段：要抹就抹成空格，要留就原样留，字面量规则不掺进来
    const lineMark = cfg.line.find((mark) => text.startsWith(mark, i));
    if (lineMark) {
      while (i < text.length && text[i] !== '\n') {
        if (comments) blank(i);
        i += 1;
      }
      continue;
    }
    const blockMark = cfg.block.find(([open]) => text.startsWith(open, i));
    if (blockMark) {
      const [open, close] = blockMark;
      const end = text.indexOf(close, i + open.length);
      const stop = end < 0 ? text.length : end + close.length;
      while (i < stop) {
        if (comments) blank(i);
        i += 1;
      }
      continue;
    }
    const docMark = cfg.docstrings?.find((mark) => text.startsWith(mark, i));
    if (docMark) {
      const end = text.indexOf(docMark, i + docMark.length);
      const stop = end < 0 ? text.length : end + docMark.length;
      while (i < stop) {
        if (comments) blank(i);
        i += 1;
      }
      continue;
    }
    const ch = text[i];
    // 字面量不抹时也得整段跳过它：否则字符串/正则里的 // 会被当成真注释，把同一行后面的代码抹掉
    if (!literals) {
      if (cfg.textBlock && text.startsWith(cfg.textBlock, i)) {
        const end = text.indexOf(cfg.textBlock, i + cfg.textBlock.length);
        i = end < 0 ? text.length : end + cfg.textBlock.length;
        continue;
      }
      if (cfg.quotes.includes(ch)) {
        i = skipLiteral(text, i, ch);
        continue;
      }
      if (cfg.regex && ch === '/' && REGEX_PRECEDERS.includes(lastSignificant)) {
        const end = skipRegex(text, i);
        if (end > i) {
          lastSignificant = '/';
          i = end;
          continue;
        }
      }
    }
    if (literals) {
      if (cfg.textBlock && text.startsWith(cfg.textBlock, i)) {
        const end = text.indexOf(cfg.textBlock, i + cfg.textBlock.length);
        const stop = end < 0 ? text.length : end + cfg.textBlock.length;
        while (i < stop) {
          blank(i);
          i += 1;
        }
        continue;
      }
      if (cfg.quotes.includes(ch)) {
        const end = skipLiteral(text, i, ch);
        while (i < end) {
          blank(i);
          i += 1;
        }
        continue;
      }
      if (cfg.regex && ch === '/' && REGEX_PRECEDERS.includes(lastSignificant)) {
        const end = skipRegex(text, i);
        if (end > i) {
          while (i < end) {
            blank(i);
            i += 1;
          }
          lastSignificant = '/';
          continue;
        }
      }
    }
    if (!/\s/.test(ch)) lastSignificant = ch;
    if (!code) blank(i);
    i += 1;
  }
  return out.join('');
}

/** 从引号起跳到配对的引号之后（含转义），返回结束偏移 */
function skipLiteral(text, start, quote) {
  let i = start + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === quote) return i + 1;
    if (ch === '\n' && quote !== '`') return i;
    i += 1;
  }
  return text.length;
}

/** 从斜杠起跳到正则字面量之后；一眼看不出是正则（没闭合）时返回 -1，按除号处理 */
function skipRegex(text, start) {
  let inClass = false;
  let i = start + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '\n') return -1;
    if (ch === '[') inClass = true;
    else if (ch === ']') inClass = false;
    else if (ch === '/' && !inClass) return i + 1;
    i += 1;
  }
  return -1;
}

/**
 * 代码视图：注释与字面量都抹掉。判断结构（有几个用例、几处断言、花括号怎么配）用它。
 *
 * @param {string} text 源码全文
 * @param {string} syntax java / cpp / python / js
 * @returns {string}
 */
export function codeView(text, syntax) {
  return maskSource(text, syntax, { comments: true, literals: true });
}

/**
 * 去注释视图：只抹注释，保留字面量正文。判断「这段断言期望的是什么文案」用它。
 *
 * @param {string} text 源码全文
 * @param {string} syntax java / cpp / python / js / css / less / sql / hash / html / vue
 * @returns {string}
 */
export function commentFree(text, syntax) {
  return maskSource(text, syntax, { comments: true, literals: false });
}

/**
 * 注释视图：只留注释，代码与字面量正文都抹成空格。审「注释里有没有该改的文案」用它。
 *
 * <p>与 {@link commentFree} 正好相反：那边要代码结构，这边只要注释文字。
 *
 * @param {string} text 源码全文
 * @param {string} syntax java / cpp / python / js / css / less / sql / hash / html / vue
 * @returns {string}
 */
export function commentsOnly(text, syntax) {
  return maskSource(text, syntax, { comments: false, literals: true, code: false });
}

/**
 * 建行号索引：给定字符偏移返回 1 基行号。
 *
 * <p>一个文件里要换算很多次行号时用它，别每处各写一遍数换行的循环。
 *
 * @param {string} text 源码全文
 * @returns {(offset: number) => number} 偏移转行号的函数
 */
export function lineIndex(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '\n') starts.push(i + 1);
  }
  return (offset) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid] <= offset) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  };
}

/**
 * 偏移转行号（从 1 开始）；只换算一次时用它，多次换算用 {@link lineIndex}。
 *
 * @param {string} text 源码全文
 * @param {number} offset 字符偏移
 * @returns {number}
 */
export function lineAt(text, offset) {
  return lineIndex(text)(offset);
}

/**
 * 从开括号起找配对的闭括号。
 *
 * <p>传进来的应当是代码视图：字面量与注释里的括号已被抹成空格，不参与配对。
 *
 * @param {string} text 代码视图
 * @param {number} openIndex 开括号位置
 * @returns {number} 配对闭括号的位置；不配对返回 -1
 */
export function matchParen(text, openIndex) {
  let depth = 0;
  for (let i = openIndex; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * 从 `{` 起找配对的 `}`。
 *
 * <p>入口不是花括号说明调用方拿到的是字面量里的位置，直接判不配对，别去配下一段代码的括号。
 *
 * @param {string} text 代码视图
 * @param {number} openIndex 左花括号位置
 * @returns {number} 配对右花括号的位置；不配对返回 -1
 */
export function matchBrace(text, openIndex) {
  if (text[openIndex] !== '{') return -1;
  let depth = 0;
  for (let i = openIndex; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}
