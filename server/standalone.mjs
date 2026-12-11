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
import { createAuth } from '../lib/auth.js'

const args = process.argv.slice(2)
const argOf = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}

const port = Number(argOf('port', process.env.TEAM_SPACE_PORT ?? 8080))
const dataDir = resolve(argOf('data', process.env.TEAM_SPACE_DATA ?? './data'))
const token = String(process.env.TEAM_SPACE_TOKEN ?? '').trim()
// 身份：TEAM_SPACE_AUTH=on 开启本地账号；默认关闭（内网无认证，保持原行为）
const AUTH_MODE = String(process.env.TEAM_SPACE_AUTH ?? '').trim().toLowerCase()
const auth = createAuth({ dataDir, enabled: ['on', '1', 'true', 'yes'].includes(AUTH_MODE) })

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

const CORS_HEADERS = {
  'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
  'access-control-allow-headers': 'content-type, x-team-space-version, x-team-space-channel, x-team-space-token, authorization',
  'access-control-max-age': '600',
  // Chromium 的 Private Network Access：从非私网页面（DSH 的 http://app/）
  // 访问私网 IP（192.168.x.x）时，预检必须显式允许，否则请求被拦成 Failed to fetch。
  'access-control-allow-private-network': 'true',
}

/** 统一回 JSON：必须带 CORS 头，否则浏览器跨源读不到 401 这种错误响应。 */
const json = (res, status, payload) => {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('access-control-allow-origin', '*')
  for (const [key, value] of Object.entries(CORS_HEADERS)) res.setHeader(key, value)
  res.end(JSON.stringify(payload))
}

const tokenOf = req => {
  const header = String(req.headers.authorization ?? '')
  if (header.toLowerCase().startsWith('bearer ')) return header.slice(7).trim()
  return String(req.headers['x-team-space-token'] ?? '').trim()
}

const PUBLIC_PATHS = new Set(['/health', '/', '/app', '/client.js'])
const isPublicPath = pathname =>
  PUBLIC_PATHS.has(pathname)
  || pathname.startsWith('/api/team-space/auth/')
  || pathname === '/api/team-space/self-config'
  // 下载插件包/技能包必须匿名可用：新成员还没登录，正是靠这个包装上插件
  || pathname === '/api/team-space/download'

async function readJson(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', chunk => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('请求体太大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}) }
      catch { reject(new Error('请求体不是合法 JSON')) }
    })
    req.on('error', reject)
  })
}

/** /api/team-space/auth/* —— 登录、当前用户、令牌签发与吊销、成员管理。 */
async function handleAuth(req, res, pathname) {
  const method = String(req.method ?? 'GET').toUpperCase()
  const mine = auth.verify(tokenOf(req))

  if (pathname === '/api/team-space/auth/login' && method === 'POST') {
    if (!auth.enabled) return json(res, 400, { ok: false, error: '服务未开启身份认证' })
    const body = await readJson(req)
    const result = auth.login(body.name, body.password)
    return json(res, 200, { ok: true, ...result })
  }
  if (pathname === '/api/team-space/auth/me' && method === 'GET') {
    if (!auth.enabled) return json(res, 200, { ok: true, auth: false })
    if (!mine) return json(res, 401, { ok: false, code: 'UNAUTHORIZED', error: '未登录' })
    return json(res, 200, { ok: true, auth: true, user: mine, tokens: auth.listTokens(mine.id) })
  }
  if (pathname === '/api/team-space/auth/token') {
    if (!auth.enabled) return json(res, 400, { ok: false, error: '服务未开启身份认证' })
    if (!mine) return json(res, 401, { ok: false, code: 'UNAUTHORIZED', error: '未登录' })
    if (method === 'POST') {
      const body = await readJson(req)
      const issued = auth.issueToken(mine.id, String(body.label ?? '').slice(0, 60))
      return json(res, 200, { ok: true, ...issued })
    }
    if (method === 'DELETE') {
      const body = await readJson(req)
      const revoked = auth.revokeToken(String(body.token ?? ''))
      return json(res, 200, { ok: revoked })
    }
  }
  if (pathname === '/api/team-space/auth/users') {
    if (!auth.enabled) return json(res, 400, { ok: false, error: '服务未开启身份认证' })
    if (!mine || mine.role !== 'admin') return json(res, 403, { ok: false, code: 'FORBIDDEN', error: '需要管理员' })
    if (method === 'GET') return json(res, 200, { ok: true, users: auth.listUsers() })
    if (method === 'POST') {
      const body = await readJson(req)
      const user = auth.createUser(body.name, body.password, body.role)
      return json(res, 200, { ok: true, user })
    }
  }
  if (pathname === '/api/team-space/auth/users/disable' && method === 'POST') {
    if (!auth.enabled) return json(res, 400, { ok: false, error: '服务未开启身份认证' })
    if (!mine || mine.role !== 'admin') return json(res, 403, { ok: false, code: 'FORBIDDEN', error: '需要管理员' })
    const body = await readJson(req)
    return json(res, 200, { ok: true, user: auth.disableUser(body.id, body.disabled !== false) })
  }
  return json(res, 404, { ok: false, error: `未知身份接口：${pathname}` })
}

const server = http.createServer(async (req, res) => {
  try {
    const { pathname: earlyPath } = new URL(req.url ?? '/', 'http://local')
    // 跨源响应统一带 CORS：认证中间件、404、静态文件都可能在路由层之外直接返回
    res.setHeader('access-control-allow-origin', '*')
    for (const [key, value] of Object.entries(CORS_HEADERS)) res.setHeader(key, value)
    // 身份：登录/令牌/成员管理走独立分支；其余非公开路径校验令牌
    if (earlyPath.startsWith('/api/team-space/auth/')) {
      // 登录接口同样会被浏览器跨源预检：不处理 OPTIONS 会返回 404，
      // 浏览器直接拒绝发登录请求（插件表现就是「加入不上去」）。
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
          'access-control-allow-headers': 'content-type, x-team-space-version, x-team-space-channel, x-team-space-token, authorization',
          'access-control-max-age': '600',
          'access-control-allow-private-network': 'true',
        })
        res.end()
        return
      }
      await handleAuth(req, res, earlyPath)
      return
    }
    // OPTIONS 是浏览器 CORS 预检，规范上不带凭据；拦掉它会让跨源请求直接失败
    // （插件在 http://app/ 里访问服务器，就是这个场景，表现是「连不上」）。
    if (auth.enabled && req.method !== 'OPTIONS' && !isPublicPath(earlyPath)) {
      const me = auth.verify(tokenOf(req))
      if (!me) {
        json(res, 401, { ok: false, code: 'UNAUTHORIZED', error: '缺少或无效的令牌（x-team-space-token / Authorization: Bearer）' })
        return
      }
      req.authUser = me
    }
    if (earlyPath === '/client.js') {
      try {
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'no-store' })
        res.end(readFileSync(new URL('../lib/client.js', import.meta.url)))
      } catch {
        res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('lib/client.js 缺失')
      }
      return
    }
    if (earlyPath === '/' || earlyPath === '/app') {
      try {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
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

if (auth.enabled) {
  const info = auth.bootstrap(String(process.env.TEAM_SPACE_ADMIN ?? '').trim())
  if (info) {
    console.log(`[team-space] 首次启动，已创建管理员：${info.name}`)
    if (info.generated) console.log(`[team-space] 一次性口令：${info.password}（登录后请生成个人令牌）`)
  }
}

server.listen(port, '0.0.0.0', () => {
  console.log(`[team-space] 数据服务已启动 http://0.0.0.0:${port}（${routes.length} 条路由）`)
  console.log(`[team-space] 数据目录：${dataDir}`)
  console.log(`[team-space] 认证：${auth.enabled ? '已开启（本地账号 + 每人令牌）' : token ? '全局 token' : '未开启（内网）'}`)
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.log(`[team-space] 收到 ${signal}，关闭中…`)
    server.close(() => process.exit(0))
  })
}
