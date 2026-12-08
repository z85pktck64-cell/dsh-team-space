/**
 * 团队空间 · 身份与令牌（本地账号，零外部依赖）
 *
 * 设计：
 * - 账号与令牌都存数据目录的 storages/users.json，跟着数据一起备份/迁移
 * - 密码用 scrypt(salt) 存哈希，不存明文
 * - 令牌形如 ts_<随机>，服务端只存 sha256，泄露后能单独吊销
 * - 通过 TEAM_SPACE_AUTH=on 开启；默认关闭（内网无认证，保持原行为）
 *
 * 与 OIDC 的关系：这里只实现 local 提供方；之后接 OIDC 时，
 * users 表里 provider/providerSub 字段已经预留。
 */
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const TOKEN_PREFIX = 'ts_'
const TOKEN_DAYS = 90
const MAX_USERS = 200
const MAX_TOKENS_PER_USER = 10

/** 单个账号的最小投影（对外的安全视图）。 */
const publicUser = user => ({
  id: user.id,
  name: user.name,
  role: user.role,
  disabled: Boolean(user.disabled),
  provider: user.provider,
  createdAt: user.createdAt,
})

const sha256 = value => createHash('sha256').update(String(value)).digest('hex')

function hashPassword(password, salt) {
  return scryptSync(String(password), String(salt), 64).toString('hex')
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a))
  const right = Buffer.from(String(b))
  return left.length === right.length && timingSafeEqual(left, right)
}

/**
 * 建一个 auth 实例。`dataDir` 与数据服务一致（内部用 storages/users.json）。
 */
export function createAuth({ dataDir, enabled = false }) {
  const file = join(dataDir, 'storages', 'users.json')

  const empty = () => ({ users: [], tokens: [] })

  function read() {
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8'))
      return {
        users: Array.isArray(raw?.users) ? raw.users : [],
        tokens: Array.isArray(raw?.tokens) ? raw.tokens : [],
      }
    } catch {
      return empty()
    }
  }

  function write(data) {
    mkdirSync(dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`)
    renameSync(tmp, file)
  }

  function findUserByName(data, name) {
    const wanted = String(name ?? '').trim().toLowerCase()
    if (!wanted) return null
    return data.users.find(user => String(user.name).toLowerCase() === wanted) ?? null
  }

  /**
   * 首次启动：没有任何账号时，按环境变量或一次性口令创建管理员。
   * 返回 { name, password } 仅用于打印一次性口令；已有账号时返回 null。
   */
  function bootstrap(adminSpec = '') {
    const data = read()
    if (data.users.length) return null
    let name = 'admin'
    let password = ''
    if (adminSpec.includes(':')) {
      const [left, ...rest] = adminSpec.split(':')
      if (left.trim()) name = left.trim()
      password = rest.join(':')
    }
    const generated = !password
    if (!password) password = randomBytes(9).toString('base64url')
    createUser(name, password, 'admin')
    return { name, password, generated }
  }

  function createUser(name, password, role = 'member') {
    const trimmed = String(name ?? '').trim()
    if (!trimmed) throw new Error('缺少用户名')
    if (trimmed.length > 40) throw new Error('用户名太长（最多 40 字）')
    if (String(password ?? '').length < 6) throw new Error('密码至少 6 位')
    const data = read()
    if (findUserByName(data, trimmed)) throw new Error('用户名已存在')
    if (data.users.length >= MAX_USERS) throw new Error('账号数已达上限')
    const salt = randomBytes(16).toString('hex')
    const user = {
      id: `u_${randomBytes(8).toString('hex')}`,
      name: trimmed,
      role: role === 'admin' ? 'admin' : 'member',
      provider: 'local',
      providerSub: '',
      salt,
      passwordHash: hashPassword(password, salt),
      disabled: false,
      createdAt: Date.now(),
    }
    data.users.push(user)
    write(data)
    return publicUser(user)
  }

  /** 用户名 + 密码换令牌。 */
  function login(name, password) {
    const data = read()
    const user = findUserByName(data, name)
    if (!user || user.disabled) throw new Error('用户名或密码不对')
    if (!safeEqual(hashPassword(password, user.salt), user.passwordHash)) {
      throw new Error('用户名或密码不对')
    }
    const issued = issueTokenFor(data, user)
    write(data)
    return { token: issued.token, expiresAt: issued.expiresAt, user: publicUser(user) }
  }

  function issueTokenFor(data, user) {
    const alive = data.tokens.filter(token => token.userId === user.id && !token.revokedAt && token.expiresAt > Date.now())
    // 每个账号最多保留 N 个有效令牌，超出把最旧的标吊销
    if (alive.length >= MAX_TOKENS_PER_USER) {
      const oldest = alive.sort((a, b) => a.createdAt - b.createdAt)[0]
      oldest.revokedAt = Date.now()
    }
    const token = `${TOKEN_PREFIX}${randomBytes(24).toString('base64url')}`
    const record = {
      hash: sha256(token),
      userId: user.id,
      createdAt: Date.now(),
      expiresAt: Date.now() + TOKEN_DAYS * 24 * 60 * 60 * 1000,
      lastUsedAt: 0,
      revokedAt: 0,
      label: '',
    }
    data.tokens.push(record)
    return { token, expiresAt: record.expiresAt }
  }

  /** 已登录用户再签发一个令牌（给 agent 用）。 */
  function issueToken(userId, label = '') {
    const data = read()
    const user = data.users.find(item => item.id === userId)
    if (!user || user.disabled) throw new Error('账号不存在或已停用')
    const issued = issueTokenFor(data, user)
    const record = data.tokens.find(item => item.hash === sha256(issued.token))
    if (record) record.label = String(label).slice(0, 60)
    write(data)
    return { token: issued.token, expiresAt: issued.expiresAt }
  }

  /** 校验令牌，返回用户或 null；顺带刷新 lastUsedAt。 */
  function verify(token) {
    const raw = String(token ?? '').trim()
    if (!raw) return null
    const data = read()
    const hash = sha256(raw)
    const record = data.tokens.find(item => item.hash === hash)
    if (!record) return null
    if (record.revokedAt) return null
    if (record.expiresAt <= Date.now()) return null
    const user = data.users.find(item => item.id === record.userId)
    if (!user || user.disabled) return null
    // 使用记录：不每次都写盘，节流到 1 分钟
    if (Date.now() - (record.lastUsedAt || 0) > 60_000) {
      record.lastUsedAt = Date.now()
      try { write(data) } catch { /* 写失败不影响校验 */ }
    }
    return publicUser(user)
  }

  function revokeToken(token) {
    const data = read()
    const hash = sha256(String(token ?? '').trim())
    const record = data.tokens.find(item => item.hash === hash)
    if (!record) return false
    record.revokedAt = Date.now()
    write(data)
    return true
  }

  /** 列出某用户的令牌（不含明文，只有指纹与状态）。 */
  function listTokens(userId) {
    const data = read()
    return data.tokens
      .filter(item => item.userId === userId)
      .map(item => ({
        hash: item.hash.slice(0, 12),
        label: item.label || '',
        createdAt: item.createdAt,
        lastUsedAt: item.lastUsedAt || 0,
        expiresAt: item.expiresAt,
        revoked: Boolean(item.revokedAt),
      }))
  }

  function listUsers() {
    return read().users.map(publicUser)
  }

  function disableUser(id, disabled = true) {
    const data = read()
    const user = data.users.find(item => item.id === id)
    if (!user) throw new Error('账号不存在')
    user.disabled = Boolean(disabled)
    write(data)
    return publicUser(user)
  }

  return {
    enabled: Boolean(enabled),
    enabledAt: enabled ? Date.now() : 0,
    file,
    bootstrap,
    createUser,
    login,
    issueToken,
    verify,
    revokeToken,
    listTokens,
    listUsers,
    disableUser,
  }
}
