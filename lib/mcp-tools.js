/**
 * 团队空间的 MCP 工具定义与处理器（传输无关）。
 *
 * 两种传输共用这一份：
 *   · dev/mcp-server.mjs —— stdio（Codex 本地进程）
 *   · lib/index.js       —— HTTP（POST /api/team-space/mcp，零安装）
 *
 * 之所以抽出来：工具语义和「怎么传输」无关，抄两份必然走样。
 */

export const PROTOCOL = '2024-11-05'
// 工具集版本：新增/修改工具时 +0.1.0，客户端可用它判断是否需要重新拉取 tools/list。
export const TOOLSET_VERSION = '1.1.0'

export const TOOLS = [
  {
    name: 'team_space_list_skills',
    description: '列出团队空间里共享的技能（只返回名称与描述，不含正文）。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'team_space_get_skill',
    description: '按名称取一条技能的正文与完整包地址。多文件技能只有正文会丢 references/scripts；直接执行返回的 installCommand 即可装全（下载 + sha 校验 + 解压）。',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string', description: '技能名，例如 oi-prd-writer' } },
      required: ['name'],
      additionalProperties: false,
    },
  },
  {
    name: 'team_space_list_members',
    description: '列出团队成员设备（在线状态）与成员卡。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'team_space_list_handoffs',
    description: '列出委托（可只取某个状态）。',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['open', 'doing', 'done'], description: '按状态过滤，省略则全部' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'team_space_create_handoff',
    description: '发起一条委托给队友。target 是队友显示名，留空表示任何人都可接。',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '一句话标题' },
        brief: { type: 'string', description: '完整说明：要做什么、怎么复现、期望结果' },
        target: { type: 'string', description: '指定队友名称；留空表示任何人都可接' },
      },
      required: ['title', 'brief'],
      additionalProperties: false,
    },
  },
  {
    name: 'team_space_claim_handoff',
    description: '认领一条 open 状态的委托，认领后状态变为 doing。',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: '委托 id' } },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'team_space_complete_handoff',
    description: '给已认领（doing）的委托交回结果，状态变为 done。',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '委托 id' },
        result: { type: 'string', description: '结果正文：做了什么、结论、对方需要注意的' },
      },
      required: ['id', 'result'],
      additionalProperties: false,
    },
  },
  {
    name: 'team_space_upload_session',
    description: '把一条会话上传到团队空间（其他 agent 与 DSH 内分享用同一份规范）。'
      + '上传前必须先压缩：summary 写「核心提要」而不是逐字全文（目标 8 千字以内，最多 10 万字符）；'
      + 'files 只带最新产出文件的绝对路径（最多 20 个），不要贴文件内容；'
      + 'sessionKey 相同则覆盖同一条，不传则每次新建。',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '会话标题，写清项目 + 主题' },
        summary: { type: 'string', description: '核心提要（Markdown）：目标 / 关键结论 / 产出文件 / 未完成' },
        files: {
          type: 'array',
          items: { type: 'string' },
          description: '最新产出文件的绝对路径，最多 20 个',
        },
        cwd: { type: 'string', description: '项目路径（可选）' },
        messageCount: { type: 'number', description: '原会话消息条数（可选）' },
        sessionKey: { type: 'string', description: '去重键：相同则覆盖同一条，不传则每次新建' },
      },
      required: ['title', 'summary'],
      additionalProperties: false,
    },
  },
  {
    name: 'team_space_list_sessions',
    description: '列出团队共享的会话（标题、预览、文件路径），不含完整正文。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'team_space_list_repos',
    description: '列出团队链接索引（git 仓库、文档、看板、Wiki），含类型与产物预览地址。'
      + '用户说「打开 XX 的测试页面/正式页面」时，先在这里按 query 找到链接，'
      + '用返回的 preview.dev（测试）或 preview.prod（正式）地址。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '按名称/描述/标签/地址模糊过滤，例如「使用帮助」「生图」' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'team_space_share_repo',
    description: '登记或更新一条团队链接。name + url 必填；type 选 git/doc/wiki/board/other；'
      + 'previewDevUrl / previewProdUrl 是这个仓库产物的预览地址（可选）。',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '名称' },
        url: { type: 'string', description: '链接（不要带账号密码）' },
        type: { type: 'string', enum: ['git', 'doc', 'wiki', 'board', 'other'], description: '类型，默认 git' },
        description: { type: 'string', description: '一句话说明' },
        previewDevUrl: { type: 'string', description: '产物预览：开发/测试环境' },
        previewProdUrl: { type: 'string', description: '产物预览：正式环境' },
      },
      required: ['name', 'url'],
      additionalProperties: false,
    },
  },
  {
    name: 'team_space_list_plugins',
    description: '列出团队共享的插件清单（名称、版本、来源、审计结论、安装命令）。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'team_space_share_plugin',
    description: '登记或更新一条插件条目。只记录元数据，不安装。',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '包名，例如 dsh-taskboard' },
        version: { type: 'string', description: '版本' },
        source: { type: 'string', description: '来源（仓库/本地路径/npm）' },
        audit: { type: 'string', description: '审计结论' },
        installCommand: { type: 'string', description: '安装命令' },
        note: { type: 'string', description: '备注' },
      },
      required: ['name'],
      additionalProperties: false,
    },
  },
  {
    name: 'team_space_list_todos',
    description: '列出团队 TODO 清单（标题、负责人、状态）。',
    inputSchema: {
      type: 'object',
      properties: { status: { type: 'string', enum: ['open', 'doing', 'done'], description: '按状态过滤' } },
      additionalProperties: false,
    },
  },
  {
    name: 'team_space_add_todo',
    description: '新增或更新一条团队 TODO（title 必填）。',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '要做的事' },
        owner: { type: 'string', description: '负责人（可选）' },
        status: { type: 'string', enum: ['open', 'doing', 'done'], description: '默认 open' },
        note: { type: 'string', description: '备注（可选）' },
      },
      required: ['title'],
      additionalProperties: false,
    },
  },
  {
    name: 'team_space_get_session',
    description: '按标题或 id 取一条共享会话的正文快照。',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '会话记录 id（与 title 二选一）' },
        title: { type: 'string', description: '会话标题（与 id 二选一，用于按名字找）' },
      },
      additionalProperties: false,
    },
  },
]

/** 记录对应的包文件名（新记录只有 packageFile；老记录从绝对 URL 抠 file= 参数）。 */
function packageFileOf(item) {
  const direct = String(item?.packageFile ?? '').trim()
  if (direct) return direct
  const match = String(item?.packageUrl ?? '').match(/[?&]file=([^&]+)/)
  return match ? decodeURIComponent(match[1]) : ''
}

/** 链接投影：只给元数据与预览地址，不带正文。 */
const briefRepo = item => ({
  name: item.name ?? '',
  url: item.url ?? '',
  type: item.type ?? 'git',
  description: item.description ?? '',
  tags: item.tags ?? '',
  // 产物预览：dev = 测试环境，prod = 正式环境；空字符串表示这个链接没配预览
  preview: {
    dev: item.previewDevUrl ?? '',
    prod: item.previewProdUrl ?? '',
  },
  updatedAt: item.updatedAt ?? item.createdAt ?? null,
})

/**
 * 链接检索打分：整串命中最高，其次按 2-gram 命中数（中文短语「使用帮助」能靠「帮助」命中）。
 * 返回 0 表示不匹配；无 query 时全部返回。
 */
function repoScore(item, query) {
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return 1
  const hay = [item.name, item.description, item.tags, item.url].filter(Boolean).join(' ').toLowerCase()
  if (hay.includes(q)) return 100
  let hits = 0
  for (let i = 0; i < q.length - 1; i += 1) {
    if (hay.includes(q.slice(i, i + 2))) hits += 1
  }
  return hits
}

/** 插件投影。 */
const briefPlugin = item => ({
  name: item.name ?? '',
  version: item.version ?? '',
  source: item.source ?? '',
  audit: item.audit ?? '',
  installCommand: item.installCommand ?? '',
  updatedAt: item.updatedAt ?? item.createdAt ?? null,
})

/** TODO 投影。 */
const briefTodo = item => ({
  title: item.title ?? '',
  owner: item.owner ?? '',
  status: item.status ?? 'open',
  note: item.note ?? '',
  updatedAt: item.updatedAt ?? item.createdAt ?? null,
})

/** 列表投影里 skills 的 content 已被裁掉，这里只挑需要的字段，避免把 800KB 全塞给模型。 */
const briefSkill = item => ({
  id: item.id,
  name: item.name,
  description: item.description ?? '',
  updatedAt: item.updatedAt ?? item.createdAt ?? null,
  // 多文件技能（带 references/scripts）只有正文会缺东西。
  // 列表里先标出来，客户端才知道这条要不要走完整包。
  fileCount: item.fileCount ? Number(item.fileCount) : 0,
  hasPackage: Boolean(packageFileOf(item)),
})

const briefSession = item => ({
  id: item.id,
  title: item.title ?? '',
  preview: item.preview ?? '',
  messageCount: item.messageCount ?? 0,
  files: Array.isArray(item.files) ? item.files.slice(0, 10) : [],
  uploader: item.uploader?.label ?? '',
  updatedAt: item.updatedAt ?? item.createdAt ?? null,
})

const briefHandoff = item => ({
  id: item.id,
  title: item.title ?? '',
  target: item.target || '（任何人）',
  status: item.status ?? '',
  assignee: item.assignee ?? '',
  updatedAt: item.updatedAt ?? item.createdAt ?? null,
})

/**
 * 建一组处理器。
 * @param {object} options
 * @param {string} options.apiBase  形如 http://127.0.0.1:8080/api/team-space
 * @param {string} [options.device] 调用者设备 id（写操作要用）
 * @param {string} [options.user]   调用者显示名
 */
export function createHandlers({ apiBase, device = 'mcp', user = 'MCP 客户端', channel = 'prod', version = '', token = '' }) {
  // 通道走 header：MCP 客户端设 TEAM_SPACE_CHANNEL=test 后，造出来的数据进测试通道，
  // 不会出现在同事看到的真实列表里，也不会触发企微通知。
  const channelHeaders = channel === 'test' ? { 'x-team-space-channel': 'test' } : {}
  // 服务开启认证后，MCP 处理器内部还要回调 /api/team-space/*，
  // 那个回环请求同样要带令牌，否则 tools/call 会被判 401（tools/list 不回调，所以看不出来）。
  const authHeaders = String(token ?? '').trim() ? { 'x-team-space-token': String(token).trim() } : {}
  const api = async (path, init = {}) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 20_000)
    try {
      const response = await fetch(`${apiBase}/${path}`, {
        ...init,
        signal: controller.signal,
        headers: { 'content-type': 'application/json', ...channelHeaders, ...authHeaders, ...(init.headers ?? {}) },
      })
      const text = await response.text()
      let data = null
      try { data = text ? JSON.parse(text) : null } catch { data = { raw: text } }
      if (!response.ok) throw new Error(data?.error || data?.message || `HTTP ${response.status}`)
      return data
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    // 版本管理：handleRpc 用它填充 initialize 与 tools/list 的元信息
    serverVersion: String(version || ''),

    async team_space_list_skills() {
      const data = await api('list')
      const rows = (data?.tables?.skills ?? []).map(briefSkill)
      return { count: rows.length, skills: rows }
    },

    async team_space_get_skill(args) {
      const name = String(args.name ?? '').trim()
      if (!name) throw new Error('缺少 name')
      const data = await api('list')
      const hit = (data?.tables?.skills ?? []).find(item => item.name === name)
      if (!hit) throw new Error(`没有名为 ${name} 的技能`)
      const detail = await api(`detail?table=skills&id=${encodeURIComponent(hit.id)}`)
      const packageName = String(hit.name ?? '').replace(/[^\w.\-]/g, '') || 'skill'
      // 包地址按**当前** apiBase 拼：store 里只存文件名，所以主服务器换 IP 不会变成死链。
      const packageFile = packageFileOf(hit)
      const packageUrl = packageFile ? `${apiBase}/download?file=${encodeURIComponent(packageFile)}` : ''
      // 给客户端一条能直接粘进终端的命令：下载 → 校验 sha → 解压到技能目录。
      // 只有 packageUrl 的话，客户端还得自己拼 curl/tar，很容易漏掉 sha 校验。
      // 注意：macOS 用 shasum，Linux 一般用 `sha256sum -c -`。
      // 先删旧目录再解压：tar 覆盖已存在文件在某些文件系统上会失败，
      // 而且旧版有、新版删掉的文件会被留下来，变成新旧混杂。
      // packageName 已经过 [^\w.\-] 过滤，拼进路径不会穿越。
      const installCommand = packageUrl
        ? [
            `curl -fsSL -o /tmp/${packageName}.tgz "${packageUrl}"`,
            `&& echo "${hit.packageSha256}  /tmp/${packageName}.tgz" | shasum -a 256 -c -`,
            `&& rm -rf ~/.dsh/skills/${packageName}`,
            `&& mkdir -p ~/.dsh/skills`,
            `&& tar -xzf /tmp/${packageName}.tgz -C ~/.dsh/skills`,
            `&& echo "已装到 ~/.dsh/skills/${packageName}"`,
          ].join(' ')
        : ''
      return {
        name: hit.name,
        description: hit.description ?? '',
        content: detail?.entry?.content ?? '',
        // 正文只有 SKILL.md：带 references/scripts 的技能要靠这几个字段自己下载解压，
        // 否则拿到的是一个残缺技能（api-test-automation-pro 有 65 个文件）。
        packageFile,
        packageUrl,
        packageSha256: hit.packageSha256 || '',
        fileCount: hit.fileCount ? Number(hit.fileCount) : 0,
        installCommand,
      }
    },

    async team_space_list_members() {
      // 两个概念别混：设备来自 gateway-status（谁在线），成员卡来自 member/list（能力画像）
      const [status, cards] = await Promise.all([
        api('gateway-status').catch(() => null),
        api('member/list').catch(() => null),
      ])
      const devices = (status?.devices ?? []).map(d => ({ name: d.name ?? '', online: !!d.online }))
      const memberCards = (cards?.members ?? []).map(c => ({ name: c.name ?? '', bio: c.bio ?? '' }))
      return {
        onlineDevices: status?.onlineDevices ?? devices.filter(d => d.online).length,
        totalDevices: status?.joins ?? devices.length,
        devices,
        memberCards,
      }
    },

    async team_space_list_handoffs(args) {
      const status = String(args.status ?? '').trim()
      const data = await api('list')
      let rows = data?.tables?.handoffs ?? []
      if (status) rows = rows.filter(item => item.status === status)
      return { count: rows.length, handoffs: rows.map(briefHandoff) }
    },

    async team_space_create_handoff(args) {
      const title = String(args.title ?? '').trim()
      const brief = String(args.brief ?? '').trim()
      if (!title) throw new Error('缺少 title')
      if (!brief) throw new Error('缺少 brief')
      const created = await api('handoff/create', {
        method: 'POST',
        body: JSON.stringify({
          title,
          brief,
          target: String(args.target ?? '').trim(),
          owner: user,
          deviceId: device,
          author: { name: user, avatar: '' },
        }),
      })
      return { ok: true, id: created?.item?.id ?? created?.id ?? '', title }
    },

    async team_space_claim_handoff(args) {
      const id = String(args.id ?? '').trim()
      if (!id) throw new Error('缺少 id')
      await api('handoff/claim', { method: 'POST', body: JSON.stringify({ id, by: user }) })
      return { ok: true, id, status: 'doing' }
    },

    async team_space_complete_handoff(args) {
      const id = String(args.id ?? '').trim()
      const result = String(args.result ?? '').trim()
      if (!id) throw new Error('缺少 id')
      if (!result) throw new Error('缺少 result')
      await api('handoff/complete', { method: 'POST', body: JSON.stringify({ id, result, by: user }) })
      return { ok: true, id, status: 'done' }
    },

    async team_space_list_sessions() {
      const data = await api('list')
      const rows = (data?.tables?.tasks ?? []).map(briefSession)
      return { count: rows.length, sessions: rows }
    },

    async team_space_get_session(args) {
      const id = String(args.id ?? '').trim()
      const title = String(args.title ?? '').trim()
      if (!id && !title) throw new Error('需要 id 或 title')
      const data = await api('list')
      const rows = data?.tables?.tasks ?? []
      const hit = id
        ? rows.find(item => item.id === id)
        : rows.find(item => (item.title ?? '') === title) ?? rows.find(item => (item.title ?? '').includes(title))
      if (!hit) throw new Error('没有找到这条会话')
      const detail = await api(`detail?table=tasks&id=${encodeURIComponent(hit.id)}`)
      return { title: hit.title ?? '', cwd: hit.cwd ?? '', text: detail?.entry?.text ?? '' }
    },

    async team_space_list_repos(args) {
      const data = await api('list')
      const query = String(args?.query ?? '').trim()
      const rows = (data?.tables?.repos ?? [])
        .map(item => ({ item, score: repoScore(item, query) }))
        .filter(row => row.score > 0)
        .sort((a, b) => b.score - a.score)
        .map(row => briefRepo(row.item))
      return { count: rows.length, query, repos: rows }
    },

    async team_space_share_repo(args) {
      const name = String(args.name ?? '').trim()
      const url = String(args.url ?? '').trim()
      if (!name) throw new Error('缺少 name')
      if (!url) throw new Error('缺少 url')
      const entry = {
        name, url,
        type: ['git', 'doc', 'wiki', 'board', 'other'].includes(args.type) ? args.type : 'git',
        description: String(args.description ?? ''),
        previewDevUrl: String(args.previewDevUrl ?? ''),
        previewProdUrl: String(args.previewProdUrl ?? ''),
        verifiedAt: new Date().toISOString(),
      }
      const created = await api('entry/upsert', { method: 'POST', body: JSON.stringify({ table: 'repos', entry }) })
      return { ok: true, id: created?.entry?.id ?? '', name }
    },

    async team_space_list_plugins() {
      const data = await api('list')
      const rows = (data?.tables?.plugins ?? []).map(briefPlugin)
      return { count: rows.length, plugins: rows }
    },

    async team_space_share_plugin(args) {
      const name = String(args.name ?? '').trim()
      if (!name) throw new Error('缺少 name')
      const entry = {
        name,
        version: String(args.version ?? ''),
        source: String(args.source ?? ''),
        audit: String(args.audit ?? ''),
        installCommand: String(args.installCommand ?? ''),
        note: String(args.note ?? ''),
      }
      const created = await api('entry/upsert', { method: 'POST', body: JSON.stringify({ table: 'plugins', entry }) })
      return { ok: true, id: created?.entry?.id ?? '', name }
    },

    async team_space_list_todos(args) {
      const data = await api('list')
      const status = String(args.status ?? '').trim()
      const rows = (data?.tables?.todos ?? [])
        .filter(item => !status || item.status === status)
        .map(briefTodo)
      return { count: rows.length, todos: rows }
    },

    async team_space_add_todo(args) {
      const title = String(args.title ?? '').trim()
      if (!title) throw new Error('缺少 title')
      const entry = {
        title,
        owner: String(args.owner ?? ''),
        status: ['open', 'doing', 'done'].includes(args.status) ? args.status : 'open',
        note: String(args.note ?? ''),
      }
      const created = await api('entry/upsert', { method: 'POST', body: JSON.stringify({ table: 'todos', entry }) })
      return { ok: true, id: created?.entry?.id ?? '', title }
    },

    async team_space_upload_session(args) {
      const title = String(args.title ?? '').trim()
      const summary = String(args.summary ?? '').trim()
      if (!title) throw new Error('缺少 title')
      if (!summary) throw new Error('缺少 summary')
      // 规范：提要不是全文。超过 10 万字符说明没压缩，直接拒，别把存储撑爆。
      if (summary.length > 100_000) {
        throw new Error(`summary 太长（${summary.length} 字符）：请压缩成 8 千字以内的核心提要，最多 10 万字符`)
      }
      const files = Array.isArray(args.files)
        ? args.files.map(item => String(item).trim()).filter(Boolean).slice(0, 20)
        : []
      const sessionKey = String(args.sessionKey ?? '').trim()
      const sessionId = sessionKey || `agent-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`
      const created = await api('share/submit', {
        method: 'POST',
        body: JSON.stringify({
          sessionId,
          title,
          cwd: String(args.cwd ?? ''),
          text: summary,
          files,
          messageCount: Number(args.messageCount) || 0,
          preview: summary.split('\n').map(line => line.trim()).find(line => line && !line.startsWith('#'))?.slice(0, 80) ?? '',
          uploader: { label: user, avatar: '', deviceId: device },
          author: { name: user, avatar: '' },
        }),
      })
      return { ok: true, id: created?.item?.id ?? '', sessionId, files: files.length }
    },
  }
}

/**
 * 处理一条 JSON-RPC 消息，返回要回给客户端的对象；通知类消息返回 null。
 * 传输层（stdio / HTTP）只负责收发，不碰这里的分发逻辑。
 */
export async function handleRpc(message, handlers) {
  const { id, method, params } = message ?? {}
  if (id === undefined) return null

  try {
    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: PROTOCOL,
          capabilities: { tools: {} },
          serverInfo: { name: 'team-space', version: handlers.serverVersion || 'unknown' },
          // MCP 也支持 instructions：客户端（Codex/Claude）会把它喂给模型，
          // 让 Agent 在没有额外提示的情况下也知道这套工具怎么用。
          instructions: [
            '团队空间：团队共享的会话、委托、技能、插件、链接、Todo。',
            '所有工具以 team_space_ 开头；写操作需要令牌（x-team-space-token）。',
            '委托流程：list_handoffs(open) → claim_handoff(by=你的名字) → complete_handoff(result=结果)。',
            '查链接的测试/正式地址：team_space_list_repos(query) 返回 preview.dev / preview.prod。',
          ].join('\n'),
        },
      }
    }
    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          tools: TOOLS,
          // 工具集版本与服务器版本分开：客户端可据此判断是否需要重新发现工具
          _meta: { toolsetVersion: TOOLSET_VERSION, serverVersion: handlers.serverVersion || 'unknown' },
        },
      }
    }
    if (method === 'tools/call') {
      const name = params?.name
      const handler = handlers[name]
      if (!handler) return { jsonrpc: '2.0', id, error: { code: -32000, message: `未知工具：${name}` } }
      const result = await handler(params?.arguments ?? {})
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] } }
    }
    if (method === 'ping') return { jsonrpc: '2.0', id, result: {} }
    return { jsonrpc: '2.0', id, error: { code: -32000, message: `不支持的方法：${method}` } }
  } catch (error) {
    // 工具执行失败也作为正常 result 返回 isError，让模型能看到原因
    if (method === 'tools/call') {
      return {
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: `调用失败：${error.message}` }], isError: true },
      }
    }
    return { jsonrpc: '2.0', id, error: { code: -32000, message: String(error.message) } }
  }
}
