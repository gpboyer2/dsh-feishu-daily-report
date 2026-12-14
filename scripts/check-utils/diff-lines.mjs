/**
 * @file git diff 新增行解析：md 套话检查与接口路径参数检查共用这一份。
 */

/**
 * 从 `git diff -U0` 里解出本次新增的行号与文本。
 * @param {string} diffText diff 输出
 * @returns {Array<{no:number, text:string}>} 新增行
 */
export function parseAddedLines(diffText) {
  const added = [];
  let no = 0;
  for (const line of diffText.split('\n')) {
    const m = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
    if (m) { no = Number(m[1]); continue; }
    if (no && line.startsWith('+') && !line.startsWith('+++')) { added.push({ no, text: line.slice(1) }); no++; }
  }
  return added;
}

/** 只关心被改动的行号时共用这一份，不再各自手写 hunk 解析。 */
export function addedLineNumbers(diffText) {
  return new Set(parseAddedLines(diffText).map(({ no }) => no));
}

export default { parseAddedLines, addedLineNumbers };
