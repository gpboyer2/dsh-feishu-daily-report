#!/usr/bin/env node
/**
 * @file 敏感文案检查器：拦截文档、代码注释、文件名里重新出现的敏感词。
 *
 * 边界与历史替换保持一致：文档全文检查，代码只看注释（UI 文案/字符串不动），
 * 文件名与目录名整体检查。默认只审本次暂存新增/改动的行，--all 全仓库扫描。
 *
 * 保留词：密码、密钥；用户要求保留原文案的「知密/错密/密信/密度」不在词表。
 * 短语「未知MJ」是约定的缩写文案，整体豁免；未缩写的形式会被拦截。
 *
 * 用法：node scripts/check-sensitive-words.mjs [--all]
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseAddedLines } from './check-utils/diff-lines.mjs';
import { REPO_ROOT, git, isMain, rel, stagedFiles, walkFiles } from './check-utils/common.mjs';
import { commentsOnly, syntaxOfExt } from './check-utils/source-lexer.mjs';

/** 长词/易重叠词放前面：命中即占位，避免「无密级」被拆成两个词重复报 */
export const SENSITIVE = [
  '密级', '涉密', '保密', '定密', '解密', '机密', '绝密', '加密',
  '降密', '升密', '标密', '高密', '低密', '国密', '秘密', '免密',
  '非密', '无密', '军工',
];

/** 保护词：等长占位，避免「无密码」误命中「无密」、「避免密码」误命中「免密」 */
const PROTECTED = ['密码', '密钥'];
/** 约定的缩写文案：整段豁免；未缩写的形式不在表内，会被拦截 */
const EXEMPT = ['未知MJ'];
const PH = '\uE000';

/** 文档类：全文检查 */
const DOC_EXTS = new Set(['.md', '.markdown', '.txt', '.svg', '.html', '.htm', '.rst', '.adoc']);
/** 代码类：只检查注释 */
const CODE_EXTS = new Set([
  '.java', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.vue', '.py',
  '.sql', '.yml', '.yaml', '.sh', '.xml', '.css', '.less',
]);
/** 检查器自身豁免：词表就写在源码里 */
const SELF = 'scripts/check-sensitive-words.mjs';

/** 本机目录豁免：工作日志等不入库/不参与提交，且 `.workbuddy` 是保留目录 */
const isLocalOnly = (file) => file.split('/').some((seg) => seg === '.workbuddy' || seg === '.git');

/** 在一段文本里找敏感词，长词优先、命中即占位，不重复报重叠词 */
export function findSensitive(text) {
  let s = text;
  for (const word of [...EXEMPT, ...PROTECTED]) s = s.split(word).join(PH.repeat(word.length));
  const hits = [];
  for (const word of SENSITIVE) {
    let at = s.indexOf(word);
    while (at !== -1) {
      hits.push({ word, col: at + 1 });
      s = s.slice(0, at) + PH.repeat(word.length) + s.slice(at + word.length);
      at = s.indexOf(word);
    }
  }
  return hits;
}

/**
 * 注释视图：代码与字符串抹成空格，注释内容保留，换行保留（行号一一对应）。
 * 词法规则不在这里写，统一由 {@link commentsOnly} 按扩展名取写法，避免注释符口径各写一份。
 *
 * @param {string} text 源码全文
 * @param {string} ext 含点的扩展名
 * @returns {string} 与原文等长的视图
 */
export function commentView(text, ext) {
  return commentsOnly(text, syntaxOfExt(ext));
}

/** 暂存区模式：文件名 + 新增行（文档全文/代码注释） */
export function checkStaged() {
  const files = stagedFiles().filter((file) => file !== SELF && !isLocalOnly(file));
  const problems = [];
  let scanned = 0;
  for (const file of files) {
    for (const hit of findSensitive(file)) problems.push({ file, line: 0, col: hit.col, word: hit.word, kind: 'path' });
    const ext = path.extname(file).toLowerCase();
    const isDoc = DOC_EXTS.has(ext);
    const isCode = CODE_EXTS.has(ext);
    if (!isDoc && !isCode) continue;
    const added = parseAddedLines(git(['diff', '--cached', '-U0', '--', file]));
    if (added.length === 0) continue;
    const view = isCode ? commentView(fs.readFileSync(path.join(REPO_ROOT, file), 'utf8'), ext).split('\n') : null;
    scanned++;
    for (const { no, text } of added) {
      const target = isCode ? (view[no - 1] ?? '') : text;
      for (const hit of findSensitive(target)) problems.push({ file, line: no, col: hit.col, word: hit.word, kind: 'content' });
    }
  }
  return { files, problems, scanned };
}

/** 全量模式：扫全仓库的文件名 + 文档全文 + 代码注释 */
export function checkAll(root = REPO_ROOT) {
  const files = walkFiles(root).map((abs) => rel(abs, root)).filter((file) => file !== SELF && !isLocalOnly(file));
  const problems = [];
  let scanned = 0;
  for (const file of files) {
    for (const hit of findSensitive(file)) problems.push({ file, line: 0, col: hit.col, word: hit.word, kind: 'path' });
    const ext = path.extname(file).toLowerCase();
    const isDoc = DOC_EXTS.has(ext);
    const isCode = CODE_EXTS.has(ext);
    if (!isDoc && !isCode) continue;
    scanned++;
    const raw = fs.readFileSync(path.join(root, file), 'utf8');
    const view = isCode ? commentView(raw, ext) : raw;
    const lines = view.split('\n');
    lines.forEach((text, idx) => {
      for (const hit of findSensitive(text)) problems.push({ file, line: idx + 1, col: hit.col, word: hit.word, kind: 'content' });
    });
  }
  return { files, problems, scanned };
}

function format(p) {
  return p.kind === 'path'
    ? `${p.file}  文件名/路径含「${p.word}」`
    : `${p.file}:${p.line}:${p.col}  「${p.word}」是敏感文案，请改用缩写`;
}

function main() {
  const all = process.argv.includes('--all');
  const { files, problems, scanned } = all ? checkAll(REPO_ROOT) : checkStaged();
  if (problems.length === 0) {
    const scope = all ? `全仓库 ${scanned} 个文档/代码文件` : `本次暂存 ${files.length} 个文件（其中 ${scanned} 个文档/代码）`;
    console.log(`敏感文案：无命中（${scope}）`);
    process.exit(0);
  }
  console.error(`❌ 敏感文案/文件名命中 ${problems.length} 处：\n`);
  for (const p of problems.slice(0, 100)) console.error(`  · ${format(p)}`);
  if (problems.length > 100) console.error(`  ... 另有 ${problems.length - 100} 处`);
  console.error('\n敏感词表与豁免规则见 scripts/check-sensitive-words.mjs；文档/注释请用约定的缩写，文件名同理。');
  process.exit(1);
}

if (isMain(import.meta.url)) main();
