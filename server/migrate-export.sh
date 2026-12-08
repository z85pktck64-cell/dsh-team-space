#!/usr/bin/env sh
# 团队空间数据 · 从 DSH 机器导出（Mac）
#
# 用法：
#   sh server/migrate-export.sh [输出文件]
#   默认输出 /tmp/team-space-data.tgz
#
# 导出内容：
#   storages/team-space.json      数据（6 张表）
#   storages/team-space-dist/     技能包 + 插件包
#
# 导入（服务器上）：
#   tar -xzf team-space-data.tgz -C /var/lib/team-space
#   systemctl restart team-space
set -eu

OUT=${1:-/tmp/team-space-data.tgz}
DATA=${DSH_HOME:-$HOME/.dsh}
STORE="$DATA/storages/team-space.json"
DIST="$DATA/storages/team-space-dist"

if [ ! -f "$STORE" ]; then
  echo "✗ 找不到数据文件：$STORE" >&2
  exit 1
fi

STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/storages"
cp "$STORE" "$STAGE/storages/"
if [ -d "$DIST" ]; then
  cp -R "$DIST" "$STAGE/storages/"
fi

tar -czf "$OUT" -C "$STAGE" .
SIZE=$(du -h "$OUT" | awk '{print $1}')
COUNT=$(ls "$STAGE/storages/team-space-dist" 2>/dev/null | wc -l | tr -d ' ')

echo "✓ 已导出：${OUT}（${SIZE}）"
echo "  store：$STORE"
echo "  技能包：${COUNT} 个"
echo
echo "下一步："
echo "  scp $OUT <服务器>:/tmp/"
echo "  服务器上：tar -xzf /tmp/$(basename "$OUT") -C /var/lib/team-space && systemctl restart team-space"
