#!/usr/bin/env node
/**
 * @file 查 md 里的 AI 套话：只收删掉后句子意思不变的纯填充词。
 *
 * 与注释检查器同一条思路：只审本次提交新增的行，存量不追究。
 * 词表刻意保守——宁可漏报，也不误杀「闭环」「颗粒度」这类有信息增量的词。
 *
 * 用法：node scripts/check-md-filler.mjs [--all]
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseAddedLines } from './check-utils/diff-lines.mjs';
import { REPO_ROOT, git, isMain, rel, stagedFiles, walkFiles } from './check-utils/common.mjs';

/** 纯填充词：删掉之后句子意思不变，任何技术文档里都没有信息量。 */
export const FILLER = [
  '综上所述', '总而言之', '总的来说', '总体而言', '总体来看',
  '值得注意的是', '需要强调的是', '需要指出的是', '值得一提的是',
  '不难发现', '众所周知', '由此可见',
  '在当今', '随着人工智能', '随着技术',
  '话不多说', '言归正传',
  '打法',
];

/**
 * 在一段文本的新增行里找套话。
 *
 * 代码块里的内容一律跳过：README 里的示例代码、提示词模板不该被当成散文审。
 */
export function findFiller(lines) {
  const hits = [];
  let inFence = false;
  for (const { no, text } of lines) {
    if (/^\s*(```|~~~)/.test(text)) { inFence = !inFence; continue; }
    if (inFence) continue;
    for (const word of FILLER) {
      let at = text.indexOf(word);
      while (at !== -1) { hits.push({ line: no, word, col: at + 1 }); at = text.indexOf(word, at + 1); }
    }
  }
  return hits;
}

const isMd = (file) => path.extname(file).toLowerCase() === '.md';

/** 规则文档本身豁免：它要在正文里列出这些词作反例，否则写规则就通不过规则 */
export const isRuleDoc = (file) => /(^|\/)docs\/agents\/[A-Z-]+\.md$/.test(file);

/** 暂存区模式：只看这次提交新增的 md 行。 */
export function checkStaged() {
  const files = stagedFiles().filter((file) => isMd(file) && !isRuleDoc(file));

  const problems = [];
  for (const file of files) {
    const added = parseAddedLines(git(['diff', '--cached', '-U0', '--', file]));
    if (added.length === 0) continue;
    for (const hit of findFiller(added)) problems.push({ file, ...hit });
  }
  return { files, problems };
}

/** 全量模式：扫全仓库的 md。 */
export function checkAll(root = REPO_ROOT) {
  const files = walkFiles(root, { include: isMd })
    .map((abs) => rel(abs, root))
    .filter((file) => !isRuleDoc(file));

  const problems = [];
  for (const file of files) {
    const text = fs.readFileSync(path.join(root, file), 'utf8').split('\n');
    const lines = text.map((t, i) => ({ no: i + 1, text: t }));
    for (const hit of findFiller(lines)) problems.push({ file, ...hit });
  }
  return { files, problems };
}

function format(problem) {
  return `${problem.file}:${problem.line}:${problem.col}  「${problem.word}」删掉后句子意思不变，属于纯填充`;
}

function main() {
  const all = process.argv.includes('--all');
  const { files, problems } = all ? checkAll(REPO_ROOT) : checkStaged();

  if (problems.length === 0) {
    const scope = all ? `全仓库 ${files.length} 个 md` : files.length === 0 ? '暂存区没有 md' : `本次暂存 ${files.length} 个 md`;
    console.log(`md 无套话：${scope}`);
    process.exit(0);
  }

  console.error(`❌ md 里有 AI 套话 ${problems.length} 处：\n`);
  for (const p of problems) console.error(`  · ${format(p)}`);
  console.error('\n规则：删掉空话直接说事。真需要展开的，写成条目、表格或代码。');
  process.exit(1);
}

if (isMain(import.meta.url)) main();
