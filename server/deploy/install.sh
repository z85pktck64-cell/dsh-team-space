#!/usr/bin/env sh
# 团队空间数据服务 · Linux 安装脚本（systemd）
#
# 用法（在代码仓库根目录执行）：
#   sudo sh server/deploy/install.sh
#
# 前置：Node 20+、非 root 运行账号（默认 teamspace）
# 数据目录：/var/lib/team-space（store / device.json / dist）
# 代码目录：/opt/team-space
set -eu

NODE_BIN=${NODE_BIN:-$(command -v node || true)}
RUN_USER=${RUN_USER:-teamspace}
APP_DIR=/opt/team-space
DATA_DIR=/var/lib/team-space
SERVICE=team-space

if [ -z "$NODE_BIN" ]; then
  echo "✗ 找不到 node，请先安装 Node 20+（或设置 NODE_BIN）" >&2
  exit 1
fi

NODE_MAJOR=$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "✗ Node 版本过低：$( "$NODE_BIN" -v )，需要 20+" >&2
  exit 1
fi

echo "== 1/4 目录 =="
mkdir -p "$APP_DIR" "$DATA_DIR/storages"
if ! id -u "$RUN_USER" >/dev/null 2>&1; then
  useradd --system --home "$DATA_DIR" --shell /usr/sbin/nologin "$RUN_USER"
  echo "  已创建运行账号：$RUN_USER"
fi

echo "== 2/4 代码 =="
# 从当前仓库复制（排除 node_modules / .git / 备份）
tar -cf - --exclude=node_modules --exclude=.git --exclude='*.bak-*' . \
  | tar -xf - -C "$APP_DIR"
chown -R "$RUN_USER":"$RUN_USER" "$APP_DIR" "$DATA_DIR"

echo "== 3/4 systemd =="
cat > "/etc/systemd/system/$SERVICE.service" <<UNIT
[Unit]
Description=Team Space data service
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$RUN_USER
WorkingDirectory=$APP_DIR
Environment=TEAM_SPACE_DATA=$DATA_DIR
Environment=TEAM_SPACE_PORT=8080
ExecStart=$NODE_BIN $APP_DIR/server/standalone.mjs
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable "$SERVICE"
systemctl restart "$SERVICE"

echo "== 4/4 健康检查 =="
sleep 2
if command -v curl >/dev/null 2>&1; then
  curl -fsS "http://127.0.0.1:8080/health" && echo
fi

echo
echo "完成。"
echo "  服务：systemctl status $SERVICE"
echo "  日志：journalctl -u $SERVICE -f"
echo "  数据：$DATA_DIR/storages"
echo "  下一步：把 team-space.json 与 team-space-dist 放进 $DATA_DIR/storages 后重启服务"
