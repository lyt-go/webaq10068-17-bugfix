#!/usr/bin/env node
/**
 * 发布边界端到端验证：用真实浏览器（Chromium）在生产地址上跑完整场景。
 *
 *   node ops/verify.mjs
 *
 * 场景：
 * 1. 发布 v1（带调试资料）→ 两个页面可公开访问，v1 调试映射 404；
 * 2. 打开现场简报并保留标签页；发布切换期间在看板确认拦截规则、在简报保存正文；
 * 3. 发布 v2（带调试资料，资料暂缓入库）→ 旧页和新看板各提交一条测试故障；
 * 4. 新版故障对应新版看板：资料未到齐先「待定位」，到齐后同一条接着定位成功；
 * 5. 旧页稍晚到达的故障仍对应第一版简报；
 * 6. 发布 v3（普通构建）→ 页面正常，两版调试映射始终 404；
 * 7. 切换后重开简报正文仍在，看板已确认状态仍在。
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'
import { startInternalServer } from './internal-server.mjs'
import {
  FRONTEND_DIR,
  INTERNAL_HOST,
  INTERNAL_PORT,
  PROD_ORIGIN,
  RELEASES_DIR,
  VAR_DIR,
} from './lib/paths.mjs'
import { startPublicServer } from './public-server.mjs'

const INTERNAL_ORIGIN = `http://${INTERNAL_HOST}:${INTERNAL_PORT}`
const BULLETIN_TEXT = '<p>北岭步道夜间封闭，明早六点重开</p>'

const results = []
async function check(name, fn) {
  try {
    const detail = await fn()
    results.push({ name, ok: true })
    console.log(`  ✓ ${name}${detail ? `（${detail}）` : ''}`)
  } catch (error) {
    results.push({ name, ok: false, error })
    console.log(`  ✗ ${name} → ${error.message}`)
  }
}

function assert(cond, message) {
  if (!cond) throw new Error(message)
}

async function prodGet(pathname) {
  const res = await fetch(`${PROD_ORIGIN}${pathname}`)
  return { status: res.status, text: await res.text() }
}

async function internalGet(pathname) {
  const res = await fetch(`${INTERNAL_ORIGIN}${pathname}`)
  return { status: res.status, json: await res.json() }
}

function release(version, ...extra) {
  execFileSync('node', ['ops/release.mjs', '--version', version, ...extra], {
    cwd: path.resolve(OPS_DIR, '..'),
    stdio: 'pipe',
  })
  console.log(`  [发布] ${version} 已上线`)
}

function readRelease(version) {
  return JSON.parse(
    fs.readFileSync(path.join(RELEASES_DIR, version, 'release.json'), 'utf8'),
  )
}

/** 源文件中包含 needle 的行号（1 起）。 */
function sourceLineOf(file, needle) {
  const lines = fs.readFileSync(file, 'utf8').split('\n')
  const index = lines.findIndex((line) => line.includes(needle))
  if (index < 0) throw new Error(`${file} 里找不到 ${needle}`)
  return index + 1
}

const OPS_DIR = new URL('.', import.meta.url).pathname

async function main() {
  console.log('▶ 清理运行目录并启动公开站点与内部值班台…')
  fs.rmSync(VAR_DIR, { recursive: true, force: true })
  const publicServer = await startPublicServer()
  const internalServer = await startInternalServer()

  const browser = await chromium.launch()
  try {
    // ---------- 第一次发布：v1，带调试资料 ----------
    console.log('\n▶ 第一次发布：v1（带调试资料构建）')
    release('v1', '--debug')
    const v1 = readRelease('v1')
    assert(v1.maps.length > 0, 'v1 应产出调试资料')

    await check('v1 看板页面公开可访问', async () => {
      const { status, text } = await prodGet('/')
      assert(status === 200, `HTTP ${status}`)
      assert(text.includes('id="app"'), '看板入口缺失')
    })
    await check('v1 现场简报公开可访问', async () => {
      const { status, text } = await prodGet('/desk.html')
      assert(status === 200, `HTTP ${status}`)
      assert(text.includes('现场简报'), '简报内容缺失')
    })
    await check('v1 调试映射公开请求全部 404', async () => {
      for (const map of v1.maps) {
        const { status } = await prodGet(`/${map}`)
        assert(status === 404, `/${map} 返回 ${status}`)
      }
      return `${v1.maps.length} 份`
    })

    // ---------- 打开简报并保留标签页；切换期间的值班操作 ----------
    console.log('\n▶ 打开现场简报（保留标签页），并在看板确认拦截规则')
    const context = await browser.newContext()
    const briefTab = await context.newPage()
    await briefTab.goto(`${PROD_ORIGIN}/desk.html`)
    await briefTab.waitForSelector('#draft')

    const dashTab = await context.newPage()
    await dashTab.goto(`${PROD_ORIGIN}/filtr`)
    await dashTab.waitForSelector('.data-table tbody tr')

    let confirmedRowId = null
    await check('发布切换期间：看板确认拦截规则成功', async () => {
      const btn = dashTab.locator('button[data-testid$="-启用规则"]').first()
      const testid = await btn.getAttribute('data-testid')
      confirmedRowId = testid.match(/^action-(\d+)-/)[1]
      await btn.click()
      await dashTab.waitForSelector(`tr[data-testid="row-${confirmedRowId}"][data-status="已确认"]`)
      return `规则 #${confirmedRowId} 已确认`
    })

    await check('发布切换期间：简报保存一段正文成功', async () => {
      await briefTab.fill('#draft', BULLETIN_TEXT)
      await briefTab.click('#save')
      await briefTab.waitForFunction(
        (expected) => document.querySelector('#published').textContent.includes(expected),
        '北岭步道夜间封闭',
      )
    })

    // ---------- 第二次发布：v2，带调试资料但暂缓入库 ----------
    console.log('\n▶ 第二次发布：v2（带调试资料，资料暂缓入库）')
    release('v2', '--debug', '--defer-materials')
    const v2 = readRelease('v2')

    await check('公开站点已切换到 v2 看板', async () => {
      const { text } = await prodGet('/')
      const v2Asset = v2.pages.dashboard.assets.find((a) => a.endsWith('.js'))
      assert(text.includes(v2Asset), `页面仍引用旧资产（期望 ${v2Asset}）`)
    })
    await check('v1、v2 两版调试映射公开请求均 404', async () => {
      for (const map of [...v1.maps, ...v2.maps]) {
        const { status } = await prodGet(`/${map}`)
        assert(status === 404, `/${map} 返回 ${status}`)
      }
      return `${v1.maps.length + v2.maps.length} 份`
    })

    // ---------- 旧页与新看板各提交一条测试故障 ----------
    console.log('\n▶ 新看板与旧简报页各提交一条测试故障')
    await dashTab.goto(`${PROD_ORIGIN}/filtr`)
    await dashTab.waitForSelector('.data-table tbody tr')

    await check('切换后看板上已确认的拦截规则仍在', async () => {
      const status = await dashTab
        .locator(`tr[data-testid="row-${confirmedRowId}"]`)
        .getAttribute('data-status')
      assert(status === '已确认', `当前状态 ${status}`)
    })

    await dashTab.evaluate(() => window.__submitTestFault())
    console.log('  [故障] 新看板（v2）测试故障已提交')
    await briefTab.evaluate(() => window.__submitTestFault())
    console.log('  [故障] 旧简报页（v1）测试故障稍晚到达')

    const faultsRes = await internalGet('/api/faults')
    const v2Fault = faultsRes.json.find((f) => f.version === 'v2' && f.page === 'dashboard')
    const v1Fault = faultsRes.json.find((f) => f.version === 'v1' && f.page === 'briefing')
    assert(v2Fault, '内部没有收到 v2 看板故障')
    assert(v1Fault, '内部没有收到 v1 简报故障')

    // ---------- 资料缺齐前：待定位 ----------
    console.log('\n▶ 调试资料缺齐前：值班台显示待定位')
    await check('v2 故障状态为「待定位」（资料未到）', async () => {
      assert(v2Fault.status === '待定位', `实际状态 ${v2Fault.status}`)
    })
    await check('定位请求被暂缓并提示待定位', async () => {
      const res = await fetch(`${INTERNAL_ORIGIN}/api/faults/${v2Fault.id}/locate`, { method: 'POST' })
      assert(res.status === 409, `HTTP ${res.status}`)
      const body = await res.json()
      assert(body.status === '待定位', `实际 ${body.status}`)
    })

    const opsTab = await context.newPage()
    await opsTab.goto(`${INTERNAL_ORIGIN}/`)
    await check('值班台页面上这条故障可见且为待定位', async () => {
      await opsTab.waitForSelector(`[data-testid="fault-${v2Fault.id}-status"]`)
      const text = await opsTab.textContent(`[data-testid="fault-${v2Fault.id}-status"]`)
      assert(text.trim() === '待定位', `页面显示 ${text}`)
    })

    // ---------- 资料到齐后：同一条故障接着处理 ----------
    console.log('\n▶ 调试资料到齐：同一条故障接着定位')
    execFileSync('node', ['ops/upload-materials.mjs', 'v2'], {
      cwd: path.resolve(OPS_DIR, '..'),
      stdio: 'pipe',
    })
    console.log('  [资料] v2 调试资料已入内部库')

    const expectedDashLine = sourceLineOf(
      path.join(FRONTEND_DIR, 'src/fault/test-fault.ts'),
      "throw new Error('看板测试故障')",
    )
    await check('v2 故障对应新版看板源码位置', async () => {
      const res = await fetch(`${INTERNAL_ORIGIN}/api/faults/${v2Fault.id}/locate`, { method: 'POST' })
      assert(res.status === 200, `HTTP ${res.status}`)
      const { location } = await res.json()
      assert(location.source.endsWith('src/fault/test-fault.ts'), `来源 ${location.source}`)
      assert(location.line === expectedDashLine, `行号 ${location.line}，期望 ${expectedDashLine}`)
      return `${location.source}:${location.line}`
    })

    const expectedDeskLine = sourceLineOf(
      path.join(FRONTEND_DIR, 'desk.js'),
      "throw new Error('现场简报测试故障')",
    )
    await check('旧页稍晚到达的故障仍对应第一版简报', async () => {
      const res = await fetch(`${INTERNAL_ORIGIN}/api/faults/${v1Fault.id}/locate`, { method: 'POST' })
      assert(res.status === 200, `HTTP ${res.status}`)
      const { location } = await res.json()
      assert(location.source.endsWith('desk.js'), `来源 ${location.source}`)
      assert(location.line === expectedDeskLine, `行号 ${location.line}，期望 ${expectedDeskLine}`)
      assert(location.version === 'v1', `版本 ${location.version}`)
      return `${location.source}:${location.line}`
    })

    await check('值班台页面上两条故障均已定位', async () => {
      await opsTab.reload()
      await opsTab.waitForSelector(`[data-testid="fault-${v2Fault.id}-status"]`)
      for (const fault of [v2Fault, v1Fault]) {
        const text = await opsTab.textContent(`[data-testid="fault-${fault.id}-status"]`)
        assert(text.trim() === '已定位', `故障 #${fault.id} 显示 ${text}`)
      }
    })

    // ---------- 切换后重开简报 ----------
    await check('发布切换后重新打开简报，保存的正文仍在', async () => {
      await briefTab.reload()
      await briefTab.waitForSelector('#draft')
      const draft = await briefTab.inputValue('#draft')
      assert(draft === BULLETIN_TEXT, `正文为 ${draft}`)
      await briefTab.waitForFunction(
        (expected) => document.querySelector('#published').textContent.includes(expected),
        '北岭步道夜间封闭',
      )
    })

    // ---------- 第三次发布：v3 普通构建 ----------
    console.log('\n▶ 第三次发布：v3（普通构建，无调试资料）')
    release('v3', '--no-debug')
    const v3 = readRelease('v3')

    await check('普通构建不含任何调试资料', async () => {
      assert(v3.maps.length === 0, `v3 产出 ${v3.maps.length} 份映射`)
    })
    await check('普通构建下两个页面公开可访问', async () => {
      const home = await prodGet('/')
      assert(home.status === 200, `看板 HTTP ${home.status}`)
      const desk = await prodGet('/desk.html')
      assert(desk.status === 200, `简报 HTTP ${desk.status}`)
      const tab = await context.newPage()
      await tab.goto(`${PROD_ORIGIN}/`)
      await tab.waitForSelector('.app-title')
      await tab.goto(`${PROD_ORIGIN}/desk.html`)
      await tab.waitForSelector('#draft')
      await tab.close()
    })
    await check('普通构建下两版调试映射公开请求仍均 404', async () => {
      for (const map of [...v1.maps, ...v2.maps]) {
        const { status } = await prodGet(`/${map}`)
        assert(status === 404, `/${map} 返回 ${status}`)
      }
    })
    await check('历史故障的定位结果不受新发布影响', async () => {
      const { json } = await internalGet('/api/faults')
      for (const id of [v2Fault.id, v1Fault.id]) {
        const fault = json.find((f) => f.id === id)
        assert(fault && fault.status === '已定位', `故障 #${id} 状态 ${fault?.status}`)
      }
    })
  } finally {
    await browser.close()
    publicServer.close()
    internalServer.close()
  }

  const failed = results.filter((r) => !r.ok)
  console.log(`\n════════ 验证结果：${results.length - failed.length}/${results.length} 项通过 ════════`)
  if (failed.length > 0) {
    for (const f of failed) console.log(`  未通过：${f.name}`)
    process.exit(1)
  }
}

main().catch((error) => {
  console.error('验证执行失败：', error)
  process.exit(1)
})
