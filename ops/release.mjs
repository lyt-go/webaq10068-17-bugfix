#!/usr/bin/env node
/**
 * 发布管线：构建 → 拆分公开资产与调试资料 → 原子切换线上版本。
 *
 *   node ops/release.mjs --version v1                 带调试资料构建并发布（资料同步入内部库）
 *   node ops/release.mjs --version v2 --defer-materials  先发公开资产，调试资料稍后由
 *                                                        ops/upload-materials.mjs 补入内部库
 *   node ops/release.mjs --version v3 --no-debug      普通构建（不产生调试资料）
 *
 * 边界约定：.map 永远不进入 var/releases/<版本>/public（公开站点根目录），
 * 只进入 var/materials/<版本>/（内部调试资料库）。
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {
  BUILD_OUTPUT_DIR,
  CURRENT_LINK,
  FRONTEND_DIR,
  MATERIALS_DIR,
  RELEASES_DIR,
} from './lib/paths.mjs'

function parseArgs(argv) {
  const args = { version: null, debug: true, deferMaterials: false }
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--version') args.version = argv[++i]
    else if (arg === '--no-debug') args.debug = false
    else if (arg === '--debug') args.debug = true
    else if (arg === '--defer-materials') args.deferMaterials = true
    else throw new Error(`未知参数：${arg}`)
  }
  if (!args.version) throw new Error('缺少 --version <版本号>')
  if (!/^[\w.-]+$/.test(args.version)) throw new Error(`版本号非法：${args.version}`)
  return args
}

/** 递归收集目录下文件的相对路径。 */
function walk(dir, base = dir) {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full, base))
    else out.push(path.relative(base, full))
  }
  return out
}

function copyFiltered(srcDir, destDir, predicate) {
  for (const rel of walk(srcDir)) {
    if (!predicate(rel)) continue
    const to = path.join(destDir, rel)
    fs.mkdirSync(path.dirname(to), { recursive: true })
    fs.copyFileSync(path.join(srcDir, rel), to)
  }
}

/** 从构建出的 html 里提取页面引用的 js/css 资产（script src 与 modulepreload/preload href）。 */
function extractAssets(html) {
  const assets = new Set()
  for (const m of html.matchAll(/(?:src|href)="(\/?assets\/[^"]+\.(?:js|css))"/g)) {
    assets.add(m[1].replace(/^\//, ''))
  }
  return [...assets].sort()
}

function main() {
  const { version, debug, deferMaterials } = parseArgs(process.argv)
  const releaseDir = path.join(RELEASES_DIR, version)
  const publicDir = path.join(releaseDir, 'public')
  const stagedDist = path.join(BUILD_OUTPUT_DIR, version, 'dist')

  console.log(`[release] 构建 ${version}（${debug ? '带调试资料' : '普通构建'}）…`)
  execFileSync('npm', ['run', 'build'], {
    cwd: FRONTEND_DIR,
    stdio: 'inherit',
    env: {
      ...process.env,
      RELEASE_VERSION: version,
      ...(debug ? { INTERNAL_DEBUG: '1' } : { INTERNAL_DEBUG: '0' }),
    },
  })

  // 1. 原始产物（含 .map）进入暂存区，绝不直接公开。
  fs.rmSync(path.join(BUILD_OUTPUT_DIR, version), { recursive: true, force: true })
  fs.mkdirSync(path.dirname(stagedDist), { recursive: true })
  fs.renameSync(path.join(FRONTEND_DIR, 'dist'), stagedDist)

  // 2. 公开目录只放非 .map 文件 —— 发布边界在这里落地。
  fs.rmSync(releaseDir, { recursive: true, force: true })
  copyFiltered(stagedDist, publicDir, (rel) => !rel.endsWith('.map'))

  // 3. 发布清单：页面 → 资产 → 应有调试资料，供内部值班台核对资料是否到齐。
  const maps = walk(stagedDist).filter((rel) => rel.endsWith('.map')).sort()
  const pages = {}
  for (const [page, htmlFile] of [
    ['dashboard', 'index.html'],
    ['briefing', 'desk.html'],
  ]) {
    const htmlPath = path.join(stagedDist, htmlFile)
    if (fs.existsSync(htmlPath)) {
      pages[page] = { html: htmlFile, assets: extractAssets(fs.readFileSync(htmlPath, 'utf8')) }
    }
  }
  const info = {
    version,
    debug,
    builtAt: new Date().toISOString(),
    pages,
    maps,
  }
  fs.writeFileSync(path.join(releaseDir, 'release.json'), `${JSON.stringify(info, null, 2)}\n`)

  // 4. 原子切换：先建临时软链再 rename，访客不会看到半个版本。
  fs.mkdirSync(RELEASES_DIR, { recursive: true })
  const tmpLink = path.join(RELEASES_DIR, `.current.${process.pid}`)
  fs.rmSync(tmpLink, { force: true })
  fs.symlinkSync(path.join(version, 'public'), tmpLink)
  fs.renameSync(tmpLink, CURRENT_LINK)
  console.log(`[release] 公开站点已切换到 ${version}（${maps.length} 份调试映射留在内部边界内）`)

  // 5. 调试资料默认同步入内部库；--defer-materials 时由 upload-materials.mjs 补送。
  if (debug && !deferMaterials) {
    copyFiltered(stagedDist, path.join(MATERIALS_DIR, version), (rel) => rel.endsWith('.map'))
    console.log(`[release] 调试资料已入内部库 materials/${version}/`)
  } else if (debug) {
    console.log(`[release] 调试资料暂缓入库，之后执行：node ops/upload-materials.mjs ${version}`)
  }
}

main()
