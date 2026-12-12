#!/usr/bin/env bash
# 备份：每天数据库，每周日打包上传文件；保留 14 天
# crontab 示例：0 3 * * * bash /var/www/pinyunbao/deploy/backup.sh >> /var/log/pinyunbao/backup.log 2>&1
set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/pinyunbao}"
KEEP_DAYS="${KEEP_DAYS:-14}"
STAMP="$(date +%Y%m%d-%H%M%S)"

mkdir -p "$BACKUP_DIR"

DATABASE_URL="$(grep -E '^DATABASE_URL=' "$APP_DIR/.env" | head -n1 | cut -d= -f2- | tr -d '"')"
if [ -z "$DATABASE_URL" ]; then
  echo "未在 .env 找到 DATABASE_URL" >&2
  exit 1
fi
# pg_dump 不认 Prisma 的 ?schema= 参数
DATABASE_URL="${DATABASE_URL%%\?*}"

echo "[backup] 数据库 -> $BACKUP_DIR/db-$STAMP.sql.gz"
pg_dump "$DATABASE_URL" | gzip > "$BACKUP_DIR/db-$STAMP.sql.gz"

if [ "$(date +%u)" = "7" ] && [ -d "$APP_DIR/public/uploads" ]; then
  echo "[backup] 上传文件 -> $BACKUP_DIR/uploads-$STAMP.tar.gz"
  tar czf "$BACKUP_DIR/uploads-$STAMP.tar.gz" -C "$APP_DIR/public" uploads
fi

find "$BACKUP_DIR" -name 'db-*.sql.gz' -mtime +"$KEEP_DAYS" -delete
find "$BACKUP_DIR" -name 'uploads-*.tar.gz' -mtime +"$((KEEP_DAYS * 4))" -delete

echo "[backup] 完成"
