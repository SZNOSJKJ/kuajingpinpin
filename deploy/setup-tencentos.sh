#!/usr/bin/env bash
# 跨境拼PIN 首次部署脚本（TencentOS Server 3.x / RHEL 8 系，需 root）
# 用法：bash deploy/setup-tencentos.sh <域名> [SEED=1]
set -euo pipefail

DOMAIN="${1:-}"
if [ -z "$DOMAIN" ]; then
  echo "用法：bash deploy/setup-tencentos.sh <域名>" >&2
  exit 1
fi

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_NAME="pinyunbao"
DB_NAME="pinyunbao"
DB_USER="pinyunbao"
UPLOAD_DIR="$APP_DIR/public/uploads/pricelists"

if [ "$(id -u)" -ne 0 ]; then
  echo "请用 root 运行" >&2
  exit 1
fi

log() { printf '\n[deploy] %s\n' "$1"; }

log "1/9 安装系统依赖"
dnf install -y curl git nginx postgresql-server postgresql-contrib openssl tar

if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/v\([0-9]*\).*/\1/')" -lt 22 ]; then
  log "2/9 安装 Node.js 22（PDF/OCR 解析依赖要求 Node ≥ 20.19）"
  curl -fsSL https://rpm.nodesource.com/setup_22.x | bash -
  dnf install -y nodejs
else
  log "2/9 Node.js 已安装：$(node -v)"
fi
npm install -g pm2

log "3/9 初始化并启动 PostgreSQL"
if [ ! -f /var/lib/pgsql/data/PG_VERSION ]; then
  postgresql-setup --initdb
fi
systemctl enable --now postgresql

EXISTING_DB_PASSWORD=""
if [ -f "$APP_DIR/.env" ]; then
  EXISTING_DB_PASSWORD="$(grep -E '^DATABASE_URL=' "$APP_DIR/.env" | head -n1 | sed -E 's|.*//[^:]+:([^@]+)@.*|\1|')"
fi
DB_PASSWORD="${DB_PASSWORD:-${EXISTING_DB_PASSWORD:-$(openssl rand -base64 24 | tr -dc 'A-Za-z0-9' | head -c 24)}}"
SQL_FILE="/tmp/pinyunbao-init.sql"
cat > "$SQL_FILE" <<SQL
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
chmod 600 "$SQL_FILE"
chown postgres:postgres "$SQL_FILE"
su - postgres -c "psql -v ON_ERROR_STOP=1 -f $SQL_FILE"
rm -f "$SQL_FILE"
if ! su - postgres -c "psql -tAc \"SELECT 1 FROM pg_database WHERE datname='${DB_NAME}'\"" | grep -q 1; then
  su - postgres -c "createdb -O ${DB_USER} ${DB_NAME}"
fi

# 允许 127.0.0.1 密码登录
PG_HBA=/var/lib/pgsql/data/pg_hba.conf
sed -i -E 's|^(host[[:space:]]+all[[:space:]]+all[[:space:]]+127\.0\.0\.1/32[[:space:]]+).*|\1md5|' "$PG_HBA"
sed -i -E 's|^(host[[:space:]]+all[[:space:]]+all[[:space:]]+::1/128[[:space:]]+).*|\1md5|' "$PG_HBA"
systemctl reload postgresql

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
  echo ".env 已存在，跳过"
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
mkdir -p "$UPLOAD_DIR" /var/log/pinyunbao
npm run build

log "8/9 启动应用（PM2）"
pm2 delete "$APP_NAME" >/dev/null 2>&1 || true
pm2 start deploy/ecosystem.config.cjs
pm2 save

log "9/9 配置 Nginx"
sed -e "s|__DOMAIN__|${DOMAIN}|g" -e "s|__APP_DIR__|${APP_DIR}|g" deploy/nginx.conf.template > /etc/nginx/conf.d/pinyunbao.conf
nginx -t
systemctl enable --now nginx
systemctl reload nginx

cat <<EOF

部署完成。请继续：
  1) 云控制台安全组放行 80、443
  2) HTTPS：dnf install -y epel-release && dnf install -y certbot python3-certbot-nginx && certbot --nginx -d ${DOMAIN}
  3) 开机自启：pm2 startup systemd -u root --hp /root（按输出执行）
  4) 健康检查：curl -fsS https://${DOMAIN}/api/health
  5) 若执行了 seed：立即登录后台禁用 seller1~4 演示账号并处理演示管理员
EOF
