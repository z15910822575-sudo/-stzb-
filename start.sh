#!/bin/sh
# 启动服务端（零依赖，不需要 npm install）
cd "$(dirname "$0")" || exit 1

if ! command -v node >/dev/null 2>&1; then
  echo "未找到 node，请先安装 Node.js 18+"
  exit 1
fi

exec node server.js
