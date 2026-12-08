# 团队空间 · 数据服务 API

> 版本：v1（2026-12-08）· 数据服务：`server/standalone.mjs`
> 前端（DSH 插件 / 网页 / 手机）统一通过 HTTP 访问，不依赖 DSH。

## 1. 启动

```sh
node server/standalone.mjs --port 8080 --data /var/lib/team-space
# 可选：TEAM_SPACE_TOKEN=xxx
```

数据目录结构：

```
/var/lib/team-space/
└── storages/
    ├── team-space.json          # 数据（6 张表）
    ├── team-space-device.json   # 服务器实例 id
    └── team-space-dist/         # 技能包 / 插件包（.tgz）
```

## 2. 认证

默认无认证（内网）。设置 `TEAM_SPACE_TOKEN` 后，所有请求必须带：

```
x-team-space-token: <token>
```

## 2.1 身份认证（可选）

默认关闭（内网）。开启方式：

```sh
TEAM_SPACE_AUTH=on node server/standalone.mjs --port 8080 --data /var/lib/team-space
# 首次启动可指定管理员：TEAM_SPACE_ADMIN=name:password
```

| 接口 | 方法 | 说明 |
|---|---|---|
| `/api/team-space/auth/login` | POST | `{name, password}` → `{token, expiresAt, user}` |
| `/api/team-space/auth/me` | GET | 当前用户 + 自己的令牌列表 |
| `/api/team-space/auth/token` | POST | 签发个人令牌（给 agent 用，`{label}`） |
| `/api/team-space/auth/token` | DELETE | 吊销令牌 `{token}` |
| `/api/team-space/auth/users` | GET/POST | 成员列表 / 新建（仅 admin） |
| `/api/team-space/auth/users/disable` | POST | 停用/启用（仅 admin） |

请求带令牌的方式（二选一）：

```
x-team-space-token: ts_xxx
Authorization: Bearer ts_xxx
```

| 规则 | 说明 |
|---|---|
| 公开路径 | `/health`、`/`、`/app`、`/client.js`、`/api/team-space/auth/*`、`self-config` |
| 令牌有效期 | 90 天，可吊销 |
| 存储 | 数据目录 `storages/users.json`，随备份迁移 |
| 密码 | scrypt 哈希，不存明文 |

---

## 3. 通用约定

| 项 | 说明 |
|---|---|
| 响应 | JSON：`{ ok: true, ... }` 或 `{ ok: false, code, error }` |
| 通道 | header `x-team-space-channel: test` 写入测试通道，不污染真实数据 |
| 版本 | header `x-team-space-version`；低于服务器版本会返回 `426 UPGRADE_REQUIRED` |
| 健康检查 | `GET /health` → `{ ok, service, routes, data }` |

## 4. 数据接口

### 4.1 读

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/team-space/list` | 全部表（tasks/todos/handoffs/plugins/skills/repos/artifacts） |
| GET | `/api/team-space/detail?table=<表>&id=<id>` | 单条详情（含正文） |
| GET | `/api/team-space/member/list` | 成员卡 |
| GET | `/api/team-space/artifact/list` | artifact 薄实体列表 |
| GET | `/api/team-space/gateway-status` | 服务状态（含建议的服务器地址） |

### 4.2 写

| 方法 | 路径 | body 要点 |
|---|---|---|
| POST | `/api/team-space/entry/upsert` | `{ table, entry }`；同名 upsert |
| POST | `/api/team-space/entry/remove` | `{ table, id }` |
| POST | `/api/team-space/remove` | 兼容旧路径 |

### 4.3 会话

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/team-space/share/submit` | **上传提要**：`{ sessionId, title, text, files, messageCount, cwd }` |
| POST | `/api/team-space/share` | **410 GONE**：数据服务不读本机会话 |

> `text` 是核心提要（目标/结论/产出文件/未完成），上限 10 万字符。
> `files` 只传最新产出文件的绝对路径，最多 20 个。

### 4.4 委托

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/team-space/handoff/create` | `{ title, brief, target }` |
| POST | `/api/team-space/handoff/claim` | `{ id }` |
| POST | `/api/team-space/handoff/complete` | `{ id, result }` |
| POST | `/api/team-space/handoff/remove` | `{ id }` |
| POST | `/api/team-space/handoff/cancel` | `{ id }` |

### 4.5 技能 / 插件 / 包

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/team-space/install-skill` | 从包安装技能到本机（DSH 侧使用） |
| GET | `/api/team-space/download?file=<name>.tgz` | 下载技能包 / 插件包 |
| POST | `/api/team-space/install-plugin` | DSH 侧安装插件 |

### 4.6 MCP

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/team-space/mcp` | JSON-RPC 2.0，10 个 `team_space_*` 工具 |

### 4.7 门户

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/team-space/portal` | 只读门户页（浏览器直接打开） |

## 5. DSH 专用接口（数据服务模式下不可用）

| 路径 | 原因 |
|---|---|
| `/share` | 需要读本机会话文件 |
| `/local-session` | 需要读本机会话文件 |
| `/new-session` | 需要创建 DSH 会话 |
| `/profile/suggest` | 需要读会话生成成员卡 |
| `/local-state` | 需要读本机安装状态 |
| `/install`、`/plugin/enable` | 需要操作本机 DSH |

> 这些由前端的 DSH 插件在本地完成，不经过数据服务。

## 6. 示例

```sh
# 读列表
curl http://team-space.txzing.com:8080/api/team-space/list

# 写一条链接（测试通道）
curl -X POST http://team-space.txzing.com:8080/api/team-space/entry/upsert \
  -H 'content-type: application/json' \
  -H 'x-team-space-channel: test' \
  -d '{"table":"repos","entry":{"name":"示例","url":"https://example.com","type":"other"}}'

# 上传会话提要
curl -X POST http://team-space.txzing.com:8080/api/team-space/share/submit \
  -H 'content-type: application/json' \
  -d '{"sessionId":"agent-001","title":"示例会话","text":"# 目标\n…","files":["/tmp/a.md"]}'
```
