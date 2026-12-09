#!/usr/bin/env node
/**
 * 公开站点服务（生产地址 http://127.0.0.1:5173/）。
 *
 * 只服务 var/releases/current 指向的公开目录：
 * - 任何 *.map 请求一律 404（调试资料不属于公开边界，纵深防御）；
 * - POST /api/fault-intake 接收页面故障上报，落盘到 var/faults.jsonl；
 * - 看板是 history 模式 SPA，未知路径回退 index.html；/desk.html 直接服务。
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { CURRENT_LINK, PUBLIC_HOST, PUBLIC_PORT } from './lib/paths.mjs'
import { appendFault } from './lib/store.mjs'

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
}

function publicRoot() {
  try {
    return fs.realpathSync(CURRENT_LINK)
  } catch {
    return null
  }
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Cache-Control': 'no-store', ...headers })
  res.end(body)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

export function createPublicServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
    const pathname = decodeURIComponent(url.pathname)

    // 故障上报入口（公开可达，浏览器同源提交）。
    if (pathname === '/api/fault-intake' && req.method === 'POST') {
      try {
        const body = await readBody(req)
        const record = appendFault(JSON.parse(body))
        send(res, 202, JSON.stringify({ ok: true, id: record.id }), {
          'Content-Type': 'application/json; charset=utf-8',
        })
      } catch {
        send(res, 400, JSON.stringify({ ok: false, message: '故障上报格式非法' }), {
          'Content-Type': 'application/json; charset=utf-8',
        })
      }
      return
    }

    // 发布边界：调试映射永不公开。即使目录里误放了 .map，也一律 404。
    if (pathname.endsWith('.map')) {
      send(res, 404, 'Not Found')
      return
    }

    if (pathname.startsWith('/api/')) {
      send(res, 404, JSON.stringify({ ok: false, message: 'Not Found' }), {
        'Content-Type': 'application/json; charset=utf-8',
      })
      return
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(res, 405, 'Method Not Allowed')
      return
    }

    const root = publicRoot()
    if (!root) {
      send(res, 503, '站点尚未发布')
      return
    }

    // 防目录穿越：解析后的真实路径必须仍在公开目录内。
    const candidate = path.resolve(root, `.${pathname}`)
    if (candidate !== root && !candidate.startsWith(root + path.sep)) {
      send(res, 404, 'Not Found')
      return
    }

    let file = candidate
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      const indexFile = path.join(candidate, 'index.html')
      if (fs.existsSync(indexFile)) {
        file = indexFile
      } else if (!path.extname(pathname)) {
        // SPA 路由回退（看板 history 模式）。
        file = path.join(root, 'index.html')
        if (!fs.existsSync(file)) {
          send(res, 404, 'Not Found')
          return
        }
      } else {
        send(res, 404, 'Not Found')
        return
      }
    }

    const ext = path.extname(file).toLowerCase()
    send(res, 200, fs.readFileSync(file), {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
    })
  })
}

export function startPublicServer(port = PUBLIC_PORT, host = PUBLIC_HOST) {
  const server = createPublicServer()
  return new Promise((resolve) => {
    server.listen(port, host, () => {
      console.log(`[public] 公开站点已上线：http://${host}:${port}/`)
      resolve(server)
    })
  })
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  startPublicServer()
}
