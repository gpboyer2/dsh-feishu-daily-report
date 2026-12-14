#!/usr/bin/env node
/**
 * @file 客户端打包：构建参数与版本号只有这一份，版本取自 package.json，页面与测试共用。
 * 用法：node scripts/build-client.mjs；退出码 0 = 根级 client.js 已按模块化源码重写。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { isMain } from './check-utils/common.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** 包版本：页面里显示的构建号只认这一个来源。 */
export function pluginVersion() {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'))
  if (typeof pkg.version !== 'string' || !pkg.version) throw new Error('package.json 缺少 version')
  return pkg.version
}

/** 打包参数：宿主仍提供 React，产物是浏览器可直接加载的 IIFE。 */
export function clientBuildOptions(version = pluginVersion()) {
  return {
    absWorkingDir: REPO_ROOT, entryPoints: ['src/client/index.js'], bundle: true,
    format: 'iife', platform: 'browser', target: 'es2020', charset: 'utf8',
    outfile: 'client.js', metafile: true, define: { __PLUGIN_VERSION__: JSON.stringify(version) },
  }
}

/** 打包一次；write=false 只产出内存里的结果，供测试比对入库产物。 */
export async function buildClient({ write = true } = {}) {
  const version = pluginVersion()
  const result = await build({ ...clientBuildOptions(version), write })
  if (write) process.stdout.write(`client.js 已更新（版本 ${version}）\n`)
  return result
}

if (isMain(import.meta.url)) await buildClient()
