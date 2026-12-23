#!/usr/bin/env bash
#
# 更新代码（保留区服数据）
#
#   bash deploy/update.sh /tmp/stzb-mock.tar.gz
#
# 流程：停服 → 备份 data → 解压覆盖 → 还原 data → 起服 → 自检
#
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PKG="${1:-/tmp/stzb-mock.tar.gz}"
SERVICE="stzb-mock"

green() { printf "\033[32m[更新]\033[0m %s\n" "$*"; }
die()   { printf "\033[31m[更新]\033[0m %s\n" "$*"; exit 1; }

[ "$(id -u)" = "0" ] || die "请用 root 运行"
[ -f "$PKG" ] || die "找不到安装包：$PKG"

BAK="/tmp/stzb-data-$(date +%s)"
[ -d "$APP_DIR/data" ] && cp -a "$APP_DIR/data" "$BAK" && green "已备份区服数据到 $BAK"

systemctl stop "$SERVICE" 2>/dev/null || true

tar -xzf "$PKG" -C "$(dirname "$APP_DIR")"
green "代码已解压到 $(dirname "$APP_DIR")"

if [ -d "$BAK" ]; then
  mkdir -p "$APP_DIR/data"
  cp -a "$BAK/." "$APP_DIR/data/"
  green "区服数据已还原（不会被包里的默认数据覆盖）"
fi

systemctl start "$SERVICE"
sleep 1.5

if systemctl is-active --quiet "$SERVICE"; then
  green "服务已重启：$(systemctl is-active "$SERVICE")"
else
  die "启动失败，看：journalctl -u $SERVICE -n 40 --no-pager"
fi

CODE="$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:11752/gas3/g10/sdk/server_time || true)"
[ "$CODE" = "200" ] && green "自检通过" || die "自检失败（HTTP $CODE），看 /var/log/stzb-mock.log"
