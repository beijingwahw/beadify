#!/usr/bin/env bash
# Beadify · 签发正式 Let's Encrypt 双 SAN 证书（切生产前执行）
#
# 前置（控制台操作，脚本无法代劳）：
#   1. 域名 doutu.design / www.doutu.design 的 HTTP-01 请求能到达本机 80 或 443
#      的 /.well-known/acme-challenge/ ——ESA 回源协议为 HTTPS 时，nginx 的
#      443 vhost 已带 ACME 短路，token 由 /var/www/certbot 直接吐出、不回源到 node
#   2. 若 ESA 边缘拦截了 ACME 路径，临时把该路径设为「不缓存 / 直接回源」，
#      或改用 DNS-01（certbot --manual --preferred-challenges dns，配合 DNS API）
#   3. 备案/接入状态允许本机作为源站
#
# 用法：LE_EMAIL=your-acme-email@example.com bash issue-cert.sh（换成运营者邮箱）。
# --check-config 只检查参数，不申请证书。
# 成功后：正式证书软链进 /etc/nginx/certs/，certbot.timer 每日自动续期，
#         续期 deploy-hook 自动 nginx -s reload。
set -Eeuo pipefail

source "$(dirname "${BASH_SOURCE[0]}")/config.sh"
check_only=0
if [[ "${1:-}" == --check-config ]]; then check_only=1; shift; fi
EMAIL="${1:-${LE_EMAIL:-}}"
if [[ "$#" -gt 1 ]] || ! valid_certificate_email "$EMAIL"; then
  printf '%s\n' '请设置运营者的 LE_EMAIL 或显式传入证书联系人邮箱。' >&2
  exit 64
fi
if (( check_only )); then printf '%s\n' '证书申请配置有效（未申请证书）。'; exit 0; fi
DOMAIN=doutu.design
WEBROOT=/var/www/certbot
LIVE="/etc/letsencrypt/live/$DOMAIN"

[[ "$(id -u)" -eq 0 ]] || { echo "需要 root" >&2; exit 1; }
install -d -o root -g www-data -m 755 "$WEBROOT/.well-known/acme-challenge"

echo "== 预检：ACME 路径可达性 =="
TOKEN=certbot-probe-$$
echo "$TOKEN" > "$WEBROOT/.well-known/acme-challenge/$TOKEN"
PROBE=$(curl -s --max-time 10 -o /dev/null -w '%{http_code}' \
  "http://127.0.0.1/.well-known/acme-challenge/$TOKEN" \
  -H "Host: $DOMAIN" || true)
PROBE_TLS=$(curl -sk --max-time 10 "https://127.0.0.1/.well-known/acme-challenge/$TOKEN" \
  --resolve "$DOMAIN:443:127.0.0.1" -H "Host: $DOMAIN" || true)
rm -f "$WEBROOT/.well-known/acme-challenge/$TOKEN"
echo "  80  -> HTTP $PROBE ; 443 -> ${PROBE_TLS:0:40}"
[[ "$PROBE" = 200 || "$PROBE_TLS" = "$TOKEN" ]] || {
  echo "!! 本机 ACME 路径不通（检查 nginx -t / conf.d/beadify.conf / 防火墙）" >&2; exit 1; }

echo "== 申请证书（webroot, 双 SAN）=="
certbot certonly --webroot -w "$WEBROOT" \
  -d "$DOMAIN" -d "www.$DOMAIN" \
  --agree-tos -m "$EMAIL" --no-eff-email --non-interactive \
  --deploy-hook 'nginx -s reload'

[[ -s "$LIVE/fullchain.pem" && -s "$LIVE/privkey.pem" ]] || { echo "证书未生成" >&2; exit 1; }
ln -sfn "$LIVE/fullchain.pem" /etc/nginx/certs/$DOMAIN.pem
ln -sfn "$LIVE/privkey.pem"   /etc/nginx/certs/$DOMAIN.key
nginx -t
systemctl reload nginx
systemctl enable --now certbot.timer >/dev/null 2>&1 || true
openssl x509 -in "/etc/nginx/certs/$DOMAIN.pem" -noout -issuer -subject -enddate
echo "== 完成。去掉 verify.sh 的 -k 可复验正式证书 =="
