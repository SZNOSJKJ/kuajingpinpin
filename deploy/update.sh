#!/usr/bin/env bash
# 日常发版脚本：拉代码 → 装依赖 → 迁移 → 构建 → 重启 → 健康检查
# 用法：bash deploy/update.sh
set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_NAME="pinyunbao"

cd "$APP_DIR"

echo "[deploy] 拉取代码"
git pull --ff-only

echo "[deploy] 安装依赖"
npm ci

echo "[deploy] Prisma Client"
npx prisma generate

echo "[deploy] 数据库迁移"
npx prisma migrate deploy

echo "[deploy] 构建"
npm run build

echo "[deploy] 重启"
pm2 restart "$APP_NAME"

echo "[deploy] 健康检查"
for i in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:3000/api/health" >/dev/null 2>&1; then
    echo "[deploy] OK"
    exit 0
  fi
  sleep 2
done

echo "[deploy] 健康检查失败，请查看 pm2 logs $APP_NAME" >&2
exit 1
