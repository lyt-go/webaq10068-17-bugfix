import fs from 'node:fs'
import path from 'node:path'
import { FAULTS_FILE, MATERIALS_DIR, RELEASES_DIR, VAR_DIR } from './paths.mjs'

function ensureVarDir() {
  fs.mkdirSync(VAR_DIR, { recursive: true })
}

/** 读取全部故障记录（按接收顺序）。 */
export function readFaults() {
  try {
    const raw = fs.readFileSync(FAULTS_FILE, 'utf8')
    return raw
      .split('\n')
      .filter((line) => line.trim() !== '')
      .map((line) => JSON.parse(line))
  } catch {
    return []
  }
}

/** 追加一条故障，返回带 id 的完整记录。 */
export function appendFault(report) {
  ensureVarDir()
  const faults = readFaults()
  const id = faults.reduce((max, f) => Math.max(max, Number(f.id) || 0), 0) + 1
  const record = {
    id,
    receivedAt: new Date().toISOString(),
    version: String(report.version ?? 'unknown'),
    page: String(report.page ?? 'unknown'),
    message: String(report.message ?? ''),
    stack: String(report.stack ?? ''),
    href: String(report.href ?? ''),
    time: String(report.time ?? ''),
    location: null,
  }
  fs.appendFileSync(FAULTS_FILE, `${JSON.stringify(record)}\n`)
  return record
}

/** 回写一条故障（定位结果落盘），保持同一条记录可接着处理。 */
export function updateFault(id, patch) {
  const faults = readFaults()
  const index = faults.findIndex((f) => Number(f.id) === Number(id))
  if (index < 0) return null
  faults[index] = { ...faults[index], ...patch }
  ensureVarDir()
  fs.writeFileSync(FAULTS_FILE, faults.map((f) => `${JSON.stringify(f)}\n`).join(''))
  return faults[index]
}

/** 读取某个版本的发布清单（公开元数据，不含调试资料本体）。 */
export function readReleaseInfo(version) {
  try {
    return JSON.parse(fs.readFileSync(path.join(RELEASES_DIR, version, 'release.json'), 'utf8'))
  } catch {
    return null
  }
}

export function listReleases() {
  try {
    return fs
      .readdirSync(RELEASES_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort()
  } catch {
    return []
  }
}

export function currentVersion() {
  try {
    return fs.readlinkSync(path.join(RELEASES_DIR, 'current')).split(path.sep)[0]
  } catch {
    return null
  }
}

function materialExists(version, assetPath) {
  return fs.existsSync(path.join(MATERIALS_DIR, version, `${assetPath}.map`))
}

/**
 * 某版本某页面的调试资料是否到齐：页面引用的每个 js 资产都要有对应 .map。
 * 版本不存在、页面未知、或普通构建（无调试资料）都视为未到齐。
 */
export function materialsReady(version, page) {
  const info = readReleaseInfo(version)
  if (!info || !info.debug) return false
  const pageInfo = info.pages?.[page]
  if (!pageInfo) return false
  const jsAssets = pageInfo.assets.filter((a) => a.endsWith('.js'))
  if (jsAssets.length === 0) return false
  return jsAssets.every((asset) => materialExists(version, asset))
}

/** 某版本的调试资料到位情况（按页面），供值班台展示。 */
export function materialsStatus(version) {
  const info = readReleaseInfo(version)
  if (!info) return null
  const pages = {}
  for (const [page, pageInfo] of Object.entries(info.pages ?? {})) {
    const jsAssets = pageInfo.assets.filter((a) => a.endsWith('.js'))
    pages[page] = {
      expected: jsAssets.length,
      arrived: jsAssets.filter((a) => materialExists(version, a)).length,
    }
  }
  return { version, debug: info.debug, builtAt: info.builtAt, pages }
}

/** 故障状态：已定位 / 可定位（资料齐，待处理）/ 待定位（资料缺）。 */
export function faultStatus(fault) {
  if (fault.location) return '已定位'
  return materialsReady(fault.version, fault.page) ? '可定位' : '待定位'
}
