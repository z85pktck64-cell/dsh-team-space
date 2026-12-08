#!/usr/bin/env node
/**
 * 团队空间 · 数据服务（独立进程，不依赖 DSH）
 *
 * 用法：
 *   node server/standalone.mjs --port 8080 --data /var/lib/team-space
 *   TEAM_SPACE_TOKEN=xxx node server/standalone.mjs
 *
 * 架构：复用插件的 apply()，用一个最小 ctx 收集路由表，再用 node:http 提供服务。
 * 一份代码两种跑法 —— DSH 插件（宿主内）与独立数据服务。
 *
 * 环境变量：
 *   TEAM_SPACE_PORT   监听端口（默认 8080，--port 优先）
 *   TEAM_SPACE_DATA   数据目录（默认 ./data，--data 优先）；内部结构 storages/…
 *   TEAM_SPACE_TOKEN  可选共享 token；设置后所有请求要带 x-team-space-token
 */
import http from 'node:http'
import { mkdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { apply } from '../lib/index.js'

const args = process.argv.slice(2)
const argOf = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}

const port = Number(argOf('port', process.env.TEAM_SPACE_PORT ?? 8080))
const dataDir = resolve(argOf('data', process.env.TEAM_SPACE_DATA ?? './data'))
const token = String(process.env.TEAM_SPACE_TOKEN ?? '').trim()

// 网页版前端（可读可写）：单文件，直接由数据服务托管
const WEB_FILE = new URL('./web/index.html', import.meta.url)

mkdirSync(resolve(dataDir, 'storages'), { recursive: true })
// store / device.json / dist 都落在数据目录下
process.env.DSH_HOME = dataDir
// 插件内嵌的 8081 端口不要开：本进程自己监听
process.env.TEAM_SPACE_NO_LAN = '1'

const routes = []
const ctx = {
  effect: (fn) => {
    const dispose = fn()
    return typeof dispose === 'function' ? dispose : () => {}
  },
  webServer: {
    register: (entry) => {
      routes.push(entry)
      return () => {}
    },
  },
  tools: {
    register: () => () => {},
  },
  // 数据服务不读 DSH 会话：这 4 条路由被调用时给出明确错误，而不是 TypeError
  sessionQuery: {
    readSession: async () => {
      throw new Error('数据服务模式不读取本机会话：请在前端本地读取后调用 /share/submit 上传提要')
    },
    readTitle: async () => null,
    readTitleSnapshots: async () => [],
  },
  sessionPersistence: {},
  agents: {},
  agentDefaultModel: { currentSelection: () => null },
  connection: {},
}

try {
  apply(ctx)
} catch (error) {
  console.error('[team-space] 路由注册失败：', error?.message ?? error)
  process.exit(1)
}

const json = (res, status, payload) => {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(payload))
}

const server = http.createServer(async (req, res) => {
  try {
    const { pathname: earlyPath } = new URL(req.url ?? '/', 'http://local')
    if (earlyPath === '/client.js') {
      try {
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' })
        res.end(readFileSync(new URL('../lib/client.js', import.meta.url)))
      } catch {
        res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('lib/client.js 缺失')
      }
      return
    }
    if (earlyPath === '/' || earlyPath === '/app') {
      try {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        res.end(readFileSync(WEB_FILE))
      } catch {
        res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('web/index.html 缺失')
      }
      return
    }
    if (req.url === '/health') {
      json(res, 200, { ok: true, service: 'team-space', routes: routes.length, data: dataDir })
      return
    }
    if (token) {
      const got = String(req.headers['x-team-space-token'] ?? '').trim()
      if (got !== token) {
        json(res, 401, { ok: false, error: '缺少或错误的 x-team-space-token' })
        return
      }
    }
    const { pathname } = new URL(req.url ?? '/', 'http://local')
    const entry = routes.find(item => item.kind === 'exact' && item.path === pathname)
    if (!entry) {
      json(res, 404, { ok: false, error: `未知路径：${pathname}` })
      return
    }
    await entry.handler(req, res)
  } catch (error) {
    if (!res.headersSent) json(res, 500, { ok: false, error: String(error?.message ?? error) })
    else res.end()
  }
})

server.listen(port, '0.0.0.0', () => {
  console.log(`[team-space] 数据服务已启动 http://0.0.0.0:${port}（${routes.length} 条路由）`)
  console.log(`[team-space] 数据目录：${dataDir}`)
  console.log(`[team-space] 认证：${token ? '已开启 token' : '未开启（内网）'}`)
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.log(`[team-space] 收到 ${signal}，关闭中…`)
    server.close(() => process.exit(0))
  })
}
