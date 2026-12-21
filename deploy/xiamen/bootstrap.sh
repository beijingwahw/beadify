#!/usr/bin/env bash
# Beadify · 新源站初始化（厦门电信 / Ubuntu 22.04.5 / 2C2G / 30G / 10M）
#
# 在服务器上以 root 执行：bash bootstrap.sh
# 前置：/tmp/beadify-release.tgz（发布包）已由 deploy/xiamen/push.sh 上传。
#
# 幂等约定：重复执行不会破坏线上状态——
#   /etc/beadify.env、/data/beadify/**、证书、swap 已存在时一律跳过；
#   只有代码目录 /opt/beadify 会被发布包覆盖（不含数据）。
#
# 与高配旧源站示例（4C8G、Ubuntu 24.04）的差异：
#   - 内存 2G：systemd 限额从 1500M/2G 收到 700M/1G，CPUQuota 300% -> 150%
#   - 无 swap：补 2G /swapfile（fstab 持久）
#   - nginx 1.18（22.04 发行版）：沿用 deploy/nginx.conf 的 listen 旧 h2 语法
#   - 证书：DNS 尚未指向本机，先签临时自签双 SAN 供联调；正式 LE 证书在
#     切换 DNS/ESA 后由 issue-cert.sh 签发（certbot webroot + timer 自动续期）
#   - TRUST_PROXY=1（仅 nginx 一层）；ESA 边缘切过来后须改成 2
#   - ufw 放行 80/443 给全部来源用于联调；切生产前按 esa-origin-pull-ips.txt
#     收窄回源白名单（见 RUNBOOK / 部署实录）
set -Eeuo pipefail

KIT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RELEASE=/tmp/beadify-release.tgz
APP=/opt/beadify
NODE_VER=v24.9.0
NODE_DIR="/usr/local/node-${NODE_VER}-linux-x64"
ORIGIN_CONF="$APP/deploy/nginx.conf"

log() { printf '\n\033[1;36m== %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31m!! %s\033[0m\n' "$*" >&2; exit 1; }

[[ "$(id -u)" -eq 0 ]] || die "必须以 root 执行"
[[ -f "$RELEASE" ]] || die "缺少发布包 $RELEASE（先跑 deploy/xiamen/push.sh）"

# ── 1. 基础软件 ────────────────────────────────────────────────────────────
log "1/10 安装基础软件（nginx / certbot / xz）"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq nginx curl ca-certificates xz-utils certbot
# Ubuntu 22.04 自带的 default 站点也是 80 default_server，会和 deploy/nginx.conf
# 的兜底 vhost 撞车，必须移除（不动 /etc/nginx/sites-available/default 原件）
rm -f /etc/nginx/sites-enabled/default

# ── 2. Node 24（zstd 协商需要 >= 23.8；旧源站同版本 v24.9.0）──────────────
log "2/10 安装 Node ${NODE_VER}（npmmirror 二进制）"
if [[ -x "$NODE_DIR/bin/node" ]] && "$NODE_DIR/bin/node" -v | grep -qx "$NODE_VER"; then
  echo "已安装，跳过"
else
  curl -fsSL --retry 3 -o /tmp/node.tar.xz \
    "https://registry.npmmirror.com/-/binary/node/${NODE_VER}/node-${NODE_VER}-linux-x64.tar.xz"
  tar -xJf /tmp/node.tar.xz -C /usr/local
  rm -f /tmp/node.tar.xz
fi
ln -sf "$NODE_DIR/bin/node" /usr/bin/node
ln -sf "$NODE_DIR/bin/npm"  /usr/bin/npm
ln -sf "$NODE_DIR/bin/npx"  /usr/bin/npx
node -v
node -e "const z=require('node:zlib'); console.log('zstdCompress:', typeof z.zstdCompress); if (typeof z.zstdCompress !== 'function') process.exit(1)"
node -e "require('node:sqlite'); console.log('node:sqlite: ok')"

# ── 3. swap + 内核参数（2G 内存必须有兜底）─────────────────────────────────
log "3/10 swap 2G + 内核网络参数"
if ! swapon --show | grep -q '/swapfile'; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
else
  echo "swap 已启用，跳过"
fi
cat > /etc/sysctl.d/99-beadify.conf <<'SYSCTL'
net.core.default_qdisc = fq
net.ipv4.tcp_congestion_control = bbr
net.core.somaxconn = 4096
net.ipv4.tcp_keepalive_time = 600
net.ipv4.tcp_keepalive_intvl = 30
net.ipv4.tcp_keepalive_probes = 3
net.ipv4.tcp_fin_timeout = 30
net.ipv4.tcp_tw_reuse = 1
net.ipv4.ip_local_port_range = 10240 65535
vm.swappiness = 10
SYSCTL
modprobe tcp_bbr 2>/dev/null || true
echo tcp_bbr > /etc/modules-load.d/beadify.conf
sysctl -p /etc/sysctl.d/99-beadify.conf >/dev/null

# ── 4. 目录与权限 ──────────────────────────────────────────────────────────
log "4/10 目录与权限"
install -d -o root     -g root     -m 755 "$APP"
install -d -o www-data -g www-data -m 750 /data/beadify
install -d -o www-data -g www-data -m 750 /data/beadify/backups
install -d -o root     -g www-data -m 755 /var/www/certbot
install -d -o root     -g root     -m 755 /etc/nginx/certs

# ── 5. 发布包解包 + 生产依赖 ───────────────────────────────────────────────
log "5/10 解包发布版本 + npm ci --omit=dev"
tar xzf "$RELEASE" -C "$APP"
chown -R root:www-data "$APP"
[[ -f "$ORIGIN_CONF" ]] || die "发布包缺少 deploy/nginx.conf"
cd "$APP"
npm ci --omit=dev --registry=https://registry.npmmirror.com --no-audit --no-fund

# ── 6. 环境变量 + systemd 单元 ─────────────────────────────────────────────
log "6/10 写入 /etc/beadify.env 与 beadify.service"
if [[ ! -f /etc/beadify.env ]]; then
  cp "$KIT/beadify.env" /etc/beadify.env
  chown root:www-data /etc/beadify.env
  chmod 640 /etc/beadify.env
else
  echo "已存在，保留（不覆盖）"
fi
cp "$KIT/beadify.service" /etc/systemd/system/beadify.service
chmod 644 /etc/systemd/system/beadify.service
systemctl daemon-reload
systemctl enable beadify.service >/dev/null

# ── 7. 证书（兜底 + 临时业务证书）─────────────────────────────────────────
log "7/10 生成 TLS 证书（兜底自签 + 临时双 SAN 自签）"
if [[ ! -s /etc/nginx/certs/fallback.pem ]]; then
  openssl req -x509 -newkey rsa:2048 -nodes -days 3650 \
    -keyout /etc/nginx/certs/fallback.key -out /etc/nginx/certs/fallback.pem \
    -subj "/CN=invalid" >/dev/null 2>&1
fi
if [[ ! -s /etc/nginx/certs/doutu.design.pem ]]; then
  openssl req -x509 -newkey rsa:2048 -nodes -days 365 \
    -keyout /etc/nginx/certs/doutu.design.key -out /etc/nginx/certs/doutu.design.pem \
    -subj "/CN=doutu.design" \
    -addext "subjectAltName=DNS:doutu.design,DNS:www.doutu.design" >/dev/null 2>&1
  echo "!! 当前是临时自签证书，联调可用（curl -k）；切生产前必须执行 issue-cert.sh"
else
  echo "证书已存在，保留（正式证书为软链时同样不覆盖）"
fi
chmod 600 /etc/nginx/certs/*.key
chmod 644 /etc/nginx/certs/*.pem

# ── 8. nginx ───────────────────────────────────────────────────────────────
log "8/10 nginx 配置"
# server_tokens 允许出现在 http 上下文，conf.d 的文件正被 include 在 http 内，
# 直接前置一行即可，不必改发行版自带的 /etc/nginx/nginx.conf（避免 sed 覆写漂移）
{ echo 'server_tokens off;'; cat "$ORIGIN_CONF"; } > /etc/nginx/conf.d/beadify.conf
sed -i -E 's/worker_connections[[:space:]]+[0-9]+;/worker_connections 2048;/' /etc/nginx/nginx.conf
nginx -t
systemctl enable nginx >/dev/null

# ── 9. 防火墙 + 定时巡检/备份 ─────────────────────────────────────────────
log "9/10 ufw + certbot.timer + SQLite 每日备份"
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw allow 22/tcp    comment 'SSH' >/dev/null
ufw allow 80/tcp    comment 'HTTP (ACME + 301)' >/dev/null
ufw allow 443/tcp   comment 'HTTPS' >/dev/null
# 厂商管理代理 agent-server 原本就监听 0.0.0.0:13639（root 权限的 HTTP API）。
# 开 ufw 后保留可达，避免控制台的重启/监控功能失联；确认厂商管理段后应收窄来源。
ufw allow 13639/tcp comment 'provider agent-server' >/dev/null
ufw --force enable >/dev/null
ufw status | head -12
systemctl enable --now certbot.timer >/dev/null 2>&1 || true
if ! crontab -l 2>/dev/null | grep -q 'backup-sqlite.js'; then
  ( crontab -l 2>/dev/null || true
    echo '30 4 * * * /usr/bin/node /opt/beadify/tools/backup-sqlite.js --db /data/beadify/beadify.db --keep 14 >> /var/log/beadify-backup.log 2>&1'
  ) | crontab -
fi
echo 'crontab:' && crontab -l | tail -3

# ── 10. 启动与本机自检 ────────────────────────────────────────────────────
log "10/10 启动服务并自检"
systemctl restart beadify
systemctl restart nginx
sleep 2
systemctl is-active --quiet beadify || { journalctl -u beadify -n 40 --no-pager; die "beadify 未启动"; }
systemctl is-active --quiet nginx   || die "nginx 未启动"
curl -fsS http://127.0.0.1:3000/api/health || die "本机 /api/health 失败"
printf '\n\033[1;32m== bootstrap 完成 ==\033[0m\n'
printf '接着执行：bash %s/verify.sh <你配置的源站 IPv4>\n' "$KIT"
