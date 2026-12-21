#!/usr/bin/env bash
# Beadify · 新源站联调自检（在本机 root 执行）
# 覆盖：服务状态 / 健康检查 / TLS vhost 路由 / 压缩多变体 / 安全头 /
#       3000 仅回环 / 未知 Host 444 / DB / 证书与定时器。
# 用法：bash verify.sh <源站 IPv4>；或设置 BEADIFY_ORIGIN_IP。
# --check-config 只检查参数。临时自签阶段用 -k；正式签发后可去掉 -k 再跑。
set -Eeuo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/config.sh"
check_only=0
if [[ "${1:-}" == --check-config ]]; then check_only=1; shift; fi
ORIGIN_IP="${1:-${BEADIFY_ORIGIN_IP:-}}"
if [[ "$#" -gt 1 ]] || ! valid_origin_ipv4 "$ORIGIN_IP"; then
  printf '%s\n' '请显式提供源站 IPv4，或设置 BEADIFY_ORIGIN_IP。' >&2
  exit 64
fi
if (( check_only )); then printf '%s\n' '验收配置有效（未执行验收）。'; exit 0; fi

PASS=0
FAIL=0
ok()   { printf '  \033[32mPASS\033[0m %s\n' "$*"; PASS=$((PASS+1)); }
bad()  { printf '  \033[31mFAIL\033[0m %s\n' "$*"; FAIL=$((FAIL+1)); }
check(){ if eval "$2" >/dev/null 2>&1; then ok "$1"; else bad "$1"; fi; }

echo "=== Beadify 新源站自检 $(date '+%F %T') ==="

echo; echo "[服务]"
check "beadify.service active"      'systemctl is-active --quiet beadify'
check "nginx.service active"        'systemctl is-active --quiet nginx'
check "certbot.timer active"        'systemctl is-active --quiet certbot.timer'
check "Node $(node -v) + zstd"      "node -e \"process.exit(typeof require('node:zlib').zstdCompress==='function'?0:1)\""
check "SQLite 库文件存在"            'test -s /data/beadify/beadify.db'

echo; echo "[本机 node 直连]"
HEALTH=$(curl -fsS --max-time 10 http://127.0.0.1:3000/api/health || true)
echo "  health: ${HEALTH:0:180}"
check "/api/health ok:true"         'echo "$HEALTH" | grep -q "\"ok\":true"'
check "/api/health db:true"         'echo "$HEALTH" | grep -q "\"db\":true"'
if curl -fsS --max-time 3 "http://$ORIGIN_IP:3000/api/health" >/dev/null 2>&1; then
  bad "3000 仅回环（配置的源站 IP 不可达）"
else
  ok "3000 仅回环（配置的源站 IP 不可达）"
fi

echo; echo "[TLS 反代 · doutu.design]"
C="curl -sk --resolve doutu.design:443:127.0.0.1 --resolve doutu.design:80:127.0.0.1 --resolve www.doutu.design:443:127.0.0.1 --max-time 15"
CODE=$($C -o /tmp/beadify-index.html -w '%{http_code}' https://doutu.design/ || true)
echo "  GET / -> $CODE ($(wc -c </tmp/beadify-index.html 2>/dev/null || echo 0) bytes)"
check "GET / 返回 200"              'test "$CODE" = 200'
check "HTML 含 module 入口"         'grep -q "type=\"module\"" /tmp/beadify-index.html'
check "80 正常路径 301 -> https"    "$C -o /dev/null -w '%{http_code}' http://doutu.design/ | grep -q 301"
check "80 ACME 路径不被 301"        "$C -o /dev/null -w '%{http_code}' http://doutu.design/.well-known/acme-challenge/probe | grep -q 404"
check "www -> 裸域 301"             "$C -o /dev/null -w '%{http_code}' https://www.doutu.design/ | grep -q 301"
check "未知 Host / IP 直连 444"     '! curl -sk --max-time 5 -o /dev/null https://127.0.0.1/ >/dev/null'

echo; echo "[压缩多变体 · 内容协商]"
APPURL=$(grep -oE 'js/app\.js\?v=[a-f0-9]+' /tmp/beadify-index.html | head -1 || true)
echo "  版本化入口: ${APPURL:-未找到}"
for enc in identity br gzip zstd; do
  if [ -n "$APPURL" ]; then
    HDR=$($C -D - -o /tmp/beadify-enc.bin -H "Accept-Encoding: $enc" "https://doutu.design/$APPURL" 2>/dev/null || true)
    CE=$(printf '%s' "$HDR" | tr -d '\r' | awk 'tolower($1)=="content-encoding:" {print $2}' | tail -1)
    SZ=$(wc -c </tmp/beadify-enc.bin 2>/dev/null || echo 0)
    if [ "$enc" = identity ]; then
      check "identity 未压缩 ($SZ B)" 'test "$SZ" -gt 10000 && ! echo "$HDR" | grep -qi "^content-encoding:"'
    else
      check "$enc 协商 ($SZ B, CE=$CE)" 'test "$CE" = "$enc" && test "$SZ" -gt 1000'
    fi
  fi
done

echo; echo "[响应头]"
HDRS=$($C -D - -o /dev/null https://doutu.design/ 2>/dev/null || true)
for h in 'strict-transport-security' 'content-security-policy' 'x-content-type-options' 'x-frame-options' 'referrer-policy' 'vary: accept-encoding'; do
  check "含 $h" "echo \"\$HDRS\" | grep -qi '$h'"
done

echo; echo "[系统与防护]"
check "ufw active"                  'ufw status | grep -q "Status: active"'
check "22/80/443 已放行"            'ufw status | grep -q "80/tcp" && ufw status | grep -q "443/tcp" && ufw status | grep -q "22/tcp"'
check "swap 已启用"                 'swapon --show | grep -q /swapfile'
check "BBR 生效"                    'sysctl -n net.ipv4.tcp_congestion_control | grep -q bbr'
check "每日 SQLite 备份 cron"       'crontab -l 2>/dev/null | grep -q backup-sqlite.js'
echo "  证书: $(openssl x509 -in /etc/nginx/certs/doutu.design.pem -noout -issuer -subject -enddate 2>/dev/null | tr '\n' ' ')"

echo; printf "=== 结果：%d PASS / %d FAIL ===\n" "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ] || exit 1
