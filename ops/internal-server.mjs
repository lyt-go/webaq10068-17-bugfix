#!/usr/bin/env node
/**
 * 内部值班台（http://127.0.0.1:5174/，仅本机回环，不对公开站点暴露）。
 *
 * 值班人员在这里按「实际页面版本」查故障位置：
 * - 故障列表实时读取 var/faults.jsonl；
 * - 定位动作用该故障所属版本的调试资料（var/materials/<版本>/）还原源码位置；
 * - 资料未到齐时故障显示「待定位」，到齐后同一条故障可接着定位。
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { INTERNAL_HOST, INTERNAL_PORT, MATERIALS_DIR } from './lib/paths.mjs'
import { lookupOriginalPosition } from './lib/sourcemap.mjs'
import { frameUrlPath, parseStackFrames } from './lib/stack.mjs'
import {
  currentVersion,
  faultStatus,
  listReleases,
  materialsStatus,
  readFaults,
  updateFault,
} from './lib/store.mjs'

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Cache-Control': 'no-store', ...headers })
  res.end(body)
}

function sendJson(res, status, data) {
  send(res, status, JSON.stringify(data), { 'Content-Type': 'application/json; charset=utf-8' })
}

/** 用故障所属版本的调试资料定位；返回 { ok, status, location?, missing? }。 */
function locateFault(fault) {
  if (fault.location) return { ok: true, status: '已定位', location: fault.location }
  const frames = parseStackFrames(fault.stack)
  const missing = []
  let sawMap = false
  for (const frame of frames) {
    const urlPath = frameUrlPath(frame.url)
    if (!urlPath) continue
    const mapFile = path.join(MATERIALS_DIR, fault.version, `${urlPath.replace(/^\//, '')}.map`)
    if (!fs.existsSync(mapFile)) {
      missing.push(urlPath)
      continue
    }
    sawMap = true
    let map
    try {
      map = JSON.parse(fs.readFileSync(mapFile, 'utf8'))
    } catch {
      continue
    }
    const hit = lookupOriginalPosition(map, frame.line, frame.column)
    if (!hit) continue
    const location = {
      ...hit,
      asset: urlPath,
      generated: { line: frame.line, column: frame.column },
      version: fault.version,
      page: fault.page,
    }
    updateFault(fault.id, { location, locatedAt: new Date().toISOString() })
    return { ok: true, status: '已定位', location }
  }
  if (!sawMap) {
    return { ok: false, status: '待定位', missing: [...new Set(missing)] }
  }
  return { ok: false, status: '无法定位', message: '调试资料在，但调用栈帧没有命中映射' }
}

const CONSOLE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>故障定位值班台（内部）</title>
<style>
  body { font-family: system-ui, "PingFang SC", "Microsoft YaHei", sans-serif; margin: 24px; color: #1f2933; }
  h1 { font-size: 20px; } h2 { font-size: 16px; margin-top: 24px; }
  table { border-collapse: collapse; width: 100%; margin-top: 8px; }
  th, td { border: 1px solid #d9dee4; padding: 6px 10px; font-size: 13px; text-align: left; }
  th { background: #f2f5f8; }
  .badge { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 12px; }
  .st-pending { background: #fef3c7; color: #92400e; }
  .st-ready { background: #dbeafe; color: #1d4ed8; }
  .st-done { background: #dcfce7; color: #166534; }
  button { font-size: 12px; padding: 2px 10px; cursor: pointer; }
  .muted { color: #6b7280; font-size: 12px; }
  .loc { font-family: ui-monospace, monospace; font-size: 12px; }
</style>
</head>
<body>
<h1>故障定位值班台（内部）</h1>
<p class="muted">故障按页面版本归档；调试资料（SourceMap）只在内部库，公开站点不可下载。</p>

<h2>发布与调试资料</h2>
<table id="releases">
  <thead><tr><th>版本</th><th>构建</th><th>线上</th><th>看板资料</th><th>简报资料</th></tr></thead>
  <tbody></tbody>
</table>

<h2>故障列表 <button id="refresh" data-testid="refresh">刷新</button></h2>
<table id="faults">
  <thead><tr><th>#</th><th>接收时间</th><th>版本</th><th>页面</th><th>故障信息</th><th>状态</th><th>源码位置</th><th>操作</th></tr></thead>
  <tbody></tbody>
</table>

<script>
const PAGE_NAMES = { dashboard: '看板', briefing: '现场简报' }
const STATUS_CLASS = { '待定位': 'st-pending', '可定位': 'st-ready', '已定位': 'st-done' }

async function refresh() {
  const [faults, releases] = await Promise.all([
    fetch('/api/faults').then((r) => r.json()),
    fetch('/api/releases').then((r) => r.json()),
  ])
  const rt = document.querySelector('#releases tbody')
  rt.replaceChildren(...releases.map((rel) => {
    const tr = document.createElement('tr')
    tr.dataset.testid = 'release-' + rel.version
    const pageCells = ['dashboard', 'briefing'].map((p) => {
      const st = rel.materials?.pages?.[p]
      if (!rel.debug) return '普通构建'
      if (!st) return '—'
      return st.arrived >= st.expected ? '到齐（' + st.arrived + '）' : '缺 ' + (st.expected - st.arrived) + ' 份'
    })
    tr.innerHTML = '<td>' + rel.version + '</td><td>' + (rel.debug ? '带调试资料' : '普通构建') + '</td>' +
      '<td>' + (rel.current ? '● 线上' : '') + '</td><td>' + pageCells[0] + '</td><td>' + pageCells[1] + '</td>'
    return tr
  }))
  const ft = document.querySelector('#faults tbody')
  ft.replaceChildren(...faults.map((f) => {
    const tr = document.createElement('tr')
    tr.dataset.testid = 'fault-' + f.id
    const loc = f.location
      ? f.location.source + ':' + f.location.line + ':' + f.location.column
      : '—'
    tr.innerHTML =
      '<td>' + f.id + '</td><td>' + f.receivedAt + '</td><td>' + f.version + '</td>' +
      '<td>' + (PAGE_NAMES[f.page] ?? f.page) + '</td><td></td>' +
      '<td><span class="badge ' + (STATUS_CLASS[f.status] ?? '') + '" data-testid="fault-' + f.id + '-status">' + f.status + '</span></td>' +
      '<td class="loc" data-testid="fault-' + f.id + '-location">' + loc + '</td>' +
      '<td><button data-testid="fault-' + f.id + '-locate" data-id="' + f.id + '">定位</button></td>'
    tr.children[4].textContent = f.message
    return tr
  }))
}

document.querySelector('#faults').addEventListener('click', async (event) => {
  const btn = event.target.closest('button[data-id]')
  if (!btn) return
  const res = await fetch('/api/faults/' + btn.dataset.id + '/locate', { method: 'POST' })
  if (res.status === 409) alert('调试资料未到齐，这条故障仍待定位')
  await refresh()
})
document.querySelector('#refresh').addEventListener('click', refresh)
refresh()
setInterval(refresh, 3000)
</script>
</body>
</html>
`

export function createInternalServer() {
  return http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
    const pathname = url.pathname

    if (pathname === '/' && req.method === 'GET') {
      send(res, 200, CONSOLE_HTML, { 'Content-Type': 'text/html; charset=utf-8' })
      return
    }

    if (pathname === '/api/faults' && req.method === 'GET') {
      const faults = readFaults().map((f) => ({ ...f, status: faultStatus(f) }))
      sendJson(res, 200, faults)
      return
    }

    const locateMatch = pathname.match(/^\/api\/faults\/(\d+)\/locate$/)
    if (locateMatch && req.method === 'POST') {
      const fault = readFaults().find((f) => Number(f.id) === Number(locateMatch[1]))
      if (!fault) {
        sendJson(res, 404, { ok: false, message: '故障不存在' })
        return
      }
      const result = locateFault(fault)
      if (result.ok) {
        sendJson(res, 200, result)
      } else if (result.status === '待定位') {
        sendJson(res, 409, result)
      } else {
        sendJson(res, 422, result)
      }
      return
    }

    if (pathname === '/api/releases' && req.method === 'GET') {
      const current = currentVersion()
      const releases = listReleases().map((version) => {
        const status = materialsStatus(version)
        return {
          version,
          current: version === current,
          debug: status?.debug ?? false,
          builtAt: status?.builtAt ?? null,
          materials: { pages: status?.pages ?? {} },
        }
      })
      sendJson(res, 200, releases)
      return
    }

    sendJson(res, 404, { ok: false, message: 'Not Found' })
  })
}

export function startInternalServer(port = INTERNAL_PORT, host = INTERNAL_HOST) {
  const server = createInternalServer()
  return new Promise((resolve) => {
    server.listen(port, host, () => {
      console.log(`[internal] 值班台已上线：http://${host}:${port}/`)
      resolve(server)
    })
  })
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  startInternalServer()
}
