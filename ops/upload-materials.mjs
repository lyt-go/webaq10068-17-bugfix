#!/usr/bin/env node
/**
 * 把暂存区里的调试资料（.map）补送进内部资料库。
 * 用于「公开资产已发布、调试资料稍后到齐」的场景：资料入库前，
 * 对应版本的故障在值班台显示「待定位」，入库后同一条故障可接着定位。
 *
 *   node ops/upload-materials.mjs <版本号>
 */
import fs from 'node:fs'
import path from 'node:path'
import { BUILD_OUTPUT_DIR, MATERIALS_DIR } from './lib/paths.mjs'

const version = process.argv[2]
if (!version) {
  console.error('用法：node ops/upload-materials.mjs <版本号>')
  process.exit(2)
}

const stagedDist = path.join(BUILD_OUTPUT_DIR, version, 'dist')
if (!fs.existsSync(stagedDist)) {
  console.error(`找不到版本 ${version} 的暂存产物：${stagedDist}`)
  process.exit(1)
}

function walk(dir, base = dir) {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full, base))
    else out.push(path.relative(base, full))
  }
  return out
}

const maps = walk(stagedDist).filter((rel) => rel.endsWith('.map'))
if (maps.length === 0) {
  console.error(`版本 ${version} 的暂存产物里没有调试资料（可能是普通构建）`)
  process.exit(1)
}

for (const rel of maps) {
  const to = path.join(MATERIALS_DIR, version, rel)
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.copyFileSync(path.join(stagedDist, rel), to)
}
console.log(`[materials] ${maps.length} 份调试映射已入内部库 materials/${version}/`)
