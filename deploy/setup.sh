#!/usr/bin/env bash
# 跨境拼PIN 首次部署脚本（Ubuntu 22.04+，需 root）
# 用法：sudo bash deploy/setup.sh <域名> [SEED=1]
#   示例：sudo SEED=1 bash deploy/setup.sh pinyunbao.com
set -euo pipefail

DOMAIN="${1:-}"
if [ -z "$DOMAIN" ]; then
  echo "用法：sudo bash deploy/setup.sh <域名>" >&2
  exit 1
fi

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_NAME="pinyunbao"
DB_NAME="pinyunbao"
DB_USER="pinyunbao"
UPLOAD_DIR="$APP_DIR/public/uploads/pricelists"

if [ "$(id -u)" -ne 0 ]; then
  echo "请用 root 运行：sudo bash deploy/setup.sh $DOMAIN" >&2
  exit 1
fi

log() { printf '\n[deploy] %s\n' "$1"; }

log "1/9 安装系统依赖"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl git nginx postgresql postgresql-contrib openssl ca-certificates

if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/v\([0-9]*\).*/\1/')" -lt 22 ]; then
  log "2/9 安装 Node.js 22（PDF/OCR 解析依赖要求 Node ≥ 20.19）"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
else
  log "2/9 Node.js 已安装：$(node -v)"
fi
npm install -g pm2

log "3/9 准备数据库"
systemctl enable --now postgresql
DB_PASSWORD="${DB_PASSWORD:-$(openssl rand -base64 24 | tr -dc 'A-Za-z0-9' | head -c 24)}"
sudo -u postgres psql -v ON_ERROR_STOP=1 <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${DB_USER}') THEN
    CREATE ROLE ${DB_USER} LOGIN PASSWORD '${DB_PASSWORD}';
  ELSE
    ALTER ROLE ${DB_USER} WITH LOGIN PASSWORD '${DB_PASSWORD}';
  END IF;
END
\$\$;
SQL
if ! sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='${DB_NAME}'" | grep -q 1; then
  sudo -u postgres createdb -O "$DB_USER" "$DB_NAME"
fi

log "4/9 生成环境变量 .env"
if [ ! -f "$APP_DIR/.env" ]; then
  cat > "$APP_DIR/.env" <<EOF
DATABASE_URL="postgresql://${DB_USER}:${DB_PASSWORD}@127.0.0.1:5432/${DB_NAME}?schema=public"
NEXTAUTH_URL="https://${DOMAIN}"
NEXTAUTH_SECRET="$(openssl rand -base64 32)"
CREDENTIAL_ENC_KEY="$(openssl rand -base64 32)"
INSURER_WEBHOOK_SECRET="$(openssl rand -hex 24)"
PAYMENT_WEBHOOK_SECRET="$(openssl rand -hex 24)"
TRACKING_CRON_SECRET="$(openssl rand -hex 24)"
ALLOW_MOCK_PAYMENT="false"
EOF
  chmod 600 "$APP_DIR/.env"
  echo "已生成 $APP_DIR/.env"
else
  echo ".env 已存在，跳过（如数据库密码不一致请手动修改 DATABASE_URL）"
fi

cd "$APP_DIR"

log "5/9 安装依赖并生成 Prisma Client"
npm ci
npx prisma generate

log "6/9 执行数据库迁移"
npx prisma migrate deploy

if [ "${SEED:-0}" = "1" ]; then
  log "6.1 初始化基础数据（会创建演示账号，完成后请立即清理）"
  npm run db:seed
fi

log "7/9 准备上传目录并构建"
mkdir -p "$UPLOAD_DIR"
npm run build

log "8/9 启动应用（PM2）"
mkdir -p /var/log/pinyunbao
pm2 delete "$APP_NAME" >/dev/null 2>&1 || true
pm2 start deploy/ecosystem.config.cjs
pm2 save

log "9/9 配置 Nginx"
sed -e "s|__DOMAIN__|${DOMAIN}|g" -e "s|__APP_DIR__|${APP_DIR}|g" deploy/nginx.conf.template > "/etc/nginx/sites-available/${APP_NAME}.conf"
ln -sf "/etc/nginx/sites-available/${APP_NAME}.conf" "/etc/nginx/sites-enabled/${APP_NAME}.conf"
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl reload nginx

cat <<EOF

部署完成。请继续执行：
  1) 申请 HTTPS 证书：apt-get install -y certbot python3-certbot-nginx && certbot --nginx -d ${DOMAIN}
  2) 开机自启 PM2：pm2 startup systemd -u root --hp /root（按输出执行提示的命令）
  3) 健康检查：curl -fsS https://${DOMAIN}/api/health
  4) 配置备份：将 deploy/backup.sh 加入 crontab（0 3 * * *）
  5) 若执行了 seed：立即登录后台修改管理员密码，并禁用 seller1~4 演示账号
EOF
