#!/usr/bin/env bash
#
# 一键部署：Node 检测/安装 → 注册 systemd 服务 → 开防火墙 → 自检
#
#   bash deploy/install.sh
#
# 可选环境变量：
#   HTTP_PORT=11752 MALL_PORT=5092 LOGIN_TCP_PORT=22001 GAME_TCP_PORT=58209 ADMIN_PORT=9000
#   ADMIN_USER=admin ADMIN_PASS=自定义密码
#
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SERVICE="stzb-mock"
UNIT="/etc/systemd/system/${SERVICE}.service"
CRED="/root/stzb-mock-credentials.txt"

HTTP_PORT="${HTTP_PORT:-11752}"
MALL_PORT="${MALL_PORT:-5092}"
LOGIN_TCP_PORT="${LOGIN_TCP_PORT:-22001}"
GAME_TCP_PORT="${GAME_TCP_PORT:-58209}"
ADMIN_PORT="${ADMIN_PORT:-9000}"
ADMIN_USER="${ADMIN_USER:-admin}"

green() { printf "\033[32m[部署]\033[0m %s\n" "$*"; }
warn()  { printf "\033[33m[部署]\033[0m %s\n" "$*"; }
die()   { printf "\033[31m[部署]\033[0m %s\n" "$*"; exit 1; }

[ "$(id -u)" = "0" ] || die "请用 root 运行：sudo bash deploy/install.sh"
[ -f "$APP_DIR/server.js" ] || die "没找到 server.js，请确认在项目根目录执行"

# ---------- 1. Node ----------
find_node() {
  local cand v
  for cand in "$(command -v node 2>/dev/null || true)" /usr/bin/node /usr/local/bin/node /www/server/nodejs/*/bin/node; do
    [ -n "$cand" ] && [ -x "$cand" ] || continue
    v="$("$cand" -v 2>/dev/null | sed 's/^v//' | cut -d. -f1)"
    [ -n "$v" ] && [ "$v" -ge 16 ] 2>/dev/null && { echo "$cand"; return 0; }
  done
  return 1
}

if NODE_BIN="$(find_node)"; then
  green "使用已有 Node：$NODE_BIN ($("$NODE_BIN" -v))"
else
  warn "未找到 Node 16+，尝试从国内镜像安装 Node 20"
  case "$(uname -m)" in
    x86_64)  ARCH=x64 ;;
    aarch64|arm64) ARCH=arm64 ;;
    *) die "不支持的架构 $(uname -m)，请手动安装 Node 18+" ;;
  esac
  VER="v20.18.0"
  URL="https://npmmirror.com/mirrors/node/${VER}/node-${VER}-linux-${ARCH}.tar.xz"
  mkdir -p /usr/local/lib/nodejs
  curl -fsSL --connect-timeout 10 "$URL" -o /tmp/node.tar.xz || die "下载 Node 失败，请手动装 Node 18+ 后重跑"
  tar -xJf /tmp/node.tar.xz -C /usr/local/lib/nodejs || die "解压 Node 失败（缺 xz？试 apt install xz-utils）"
  ln -sf "/usr/local/lib/nodejs/node-${VER}-linux-${ARCH}/bin/node" /usr/local/bin/node
  ln -sf "/usr/local/lib/nodejs/node-${VER}-linux-${ARCH}/bin/npm" /usr/local/bin/npm
  NODE_BIN=/usr/local/bin/node
  green "已安装 Node $("$NODE_BIN" -v) → $NODE_BIN"
fi

# ---------- 2. 面板密码 ----------
if [ -z "${ADMIN_PASS:-}" ]; then
  ADMIN_PASS="$(head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 12)"
  warn "未指定 ADMIN_PASS，已随机生成"
fi

# ---------- 3. 端口占用检查 ----------
for p in "$HTTP_PORT" "$MALL_PORT" "$LOGIN_TCP_PORT" "$GAME_TCP_PORT" "$ADMIN_PORT"; do
  if command -v ss >/dev/null && ss -lnt 2>/dev/null | grep -q ":${p} "; then
    warn "端口 ${p} 已被其他进程占用，服务可能起不来"
  fi
done

# ---------- 4. systemd ----------
if ! command -v systemctl >/dev/null; then
  warn "没有 systemd，改用 nohup 启动"
  cd "$APP_DIR"
  HOST=0.0.0.0 HTTP_PORT="$HTTP_PORT" MALL_PORT="$MALL_PORT" \
  LOGIN_TCP_PORT="$LOGIN_TCP_PORT" GAME_TCP_PORT="$GAME_TCP_PORT" ADMIN_PORT="$ADMIN_PORT" \
  ADMIN_USER="$ADMIN_USER" ADMIN_PASS="$ADMIN_PASS" \
  nohup "$NODE_BIN" server.js > /var/log/stzb-mock.log 2>&1 &
  echo $! > /var/run/stzb-mock.pid
  green "已用 nohup 启动，PID $(cat /var/run/stzb-mock.pid)"
else
  cat > "$UNIT" <<EOF
[Unit]
Description=stzb mock server (HTTP + TCP + dashboard)
After=network.target

[Service]
Type=simple
WorkingDirectory=${APP_DIR}
ExecStart=${NODE_BIN} ${APP_DIR}/server.js
Restart=always
RestartSec=3
LimitNOFILE=65535
Environment=HOST=0.0.0.0
Environment=HTTP_PORT=${HTTP_PORT}
Environment=MALL_PORT=${MALL_PORT}
Environment=LOGIN_TCP_PORT=${LOGIN_TCP_PORT}
Environment=GAME_TCP_PORT=${GAME_TCP_PORT}
Environment=ADMIN_PORT=${ADMIN_PORT}
Environment=ADMIN_USER=${ADMIN_USER}
Environment=ADMIN_PASS=${ADMIN_PASS}
Environment=PUBLIC_HOST=${PUBLIC_HOST:-}
StandardOutput=append:/var/log/stzb-mock.log
StandardError=append:/var/log/stzb-mock.log

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable "$SERVICE" >/dev/null 2>&1 || true
  systemctl restart "$SERVICE"
  sleep 1.5
  if systemctl is-active --quiet "$SERVICE"; then
    green "systemd 服务 ${SERVICE} 已启动并设为开机自启"
  else
    die "服务启动失败，看日志：journalctl -u ${SERVICE} -n 40 --no-pager  或 /var/log/stzb-mock.log"
  fi
fi

# ---------- 5. 防火墙 ----------
PORTS="$HTTP_PORT $MALL_PORT $LOGIN_TCP_PORT $GAME_TCP_PORT $ADMIN_PORT"
if command -v firewall-cmd >/dev/null && systemctl is-active --quiet firewalld 2>/dev/null; then
  for p in $PORTS; do firewall-cmd --permanent --add-port="${p}/tcp" >/dev/null 2>&1 || true; done
  firewall-cmd --reload >/dev/null 2>&1 || true
  green "firewalld 已放行：$PORTS"
elif command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q "Status: active"; then
  for p in $PORTS; do ufw allow "${p}/tcp" >/dev/null 2>&1 || true; done
  green "ufw 已放行：$PORTS"
else
  warn "未检测到 firewalld/ufw 在用，跳过系统防火墙（宝塔/云防火墙仍需单独放行）"
fi

# ---------- 6. 自检 ----------
sleep 0.5
CODE="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${HTTP_PORT}/gas3/g10/sdk/server_time" || true)"
if [ "$CODE" = "200" ]; then
  green "本机自检通过：HTTP ${HTTP_PORT} 返回 200"
else
  warn "本机自检异常（HTTP ${HTTP_PORT} 返回 ${CODE:-无响应}），看日志：tail -50 /var/log/stzb-mock.log"
fi

# ---------- 7. 输出 ----------
IP="$(curl -s --max-time 5 https://api.ip.sb/ip 2>/dev/null | tr -d ' \n' || true)"
[ -n "$IP" ] || IP="<你的公网IP>"

cat > "$CRED" <<EOF
stzb-mock 面板账号
地址：http://${IP}:${ADMIN_PORT}/
用户名：${ADMIN_USER}
密码：${ADMIN_PASS}
EOF
chmod 600 "$CRED"

cat <<EOF

────────────────────────────────────────────────────────────
 部署完成
────────────────────────────────────────────────────────────
 日志面板   http://${IP}:${ADMIN_PORT}/     （需登录）
 账号       ${ADMIN_USER} / ${ADMIN_PASS}
            凭据已存 ${CRED}

 游戏侧     http://${IP}:${HTTP_PORT}/
 登录页     http://${IP}:${HTTP_PORT}/api/auth/login
 商城       http://${IP}:${MALL_PORT}/mall
 TCP        ${IP}:${LOGIN_TCP_PORT}  登录服
            ${IP}:${GAME_TCP_PORT}  游戏服

 常用命令
   查看状态   systemctl status ${SERVICE}
   重启       systemctl restart ${SERVICE}
   看日志     tail -f /var/log/stzb-mock.log
────────────────────────────────────────────────────────────
 ⚠ 还需要在【腾讯云控制台 → 轻量应用服务器 → 防火墙】
   放行 TCP：${HTTP_PORT} ${MALL_PORT} ${LOGIN_TCP_PORT} ${GAME_TCP_PORT} ${ADMIN_PORT}
   否则外网访问不通（系统层放行不代表云防火墙放行）
────────────────────────────────────────────────────────────

EOF
