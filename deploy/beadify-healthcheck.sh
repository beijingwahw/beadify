#!/usr/bin/env bash
# Beadify · 站点自检（由 beadify-healthcheck.timer 每 5 分钟触发）
# 检查五件事：本机服务+DB / 公网边缘链路 / 源站证书余量 / 备份新鲜度 / 磁盘水位
# 语义：任一项失败 → stderr（journald err 级）+ 退出 1（unit 进 failed，
# `systemctl --failed` / journalctl -u beadify-healthcheck 可见）；全绿则静默
set -u

FAIL=0
fail() { echo "HEALTHCHECK-FAIL: $1" >&2; FAIL=1; }

# 1. 本机服务与数据库就绪
H=$(curl -s --max-time 5 http://127.0.0.1:3000/api/health || true)
echo "$H" | grep -q '"ok":true' && echo "$H" | grep -q '"db":true' \
  || fail "本机 /api/health 异常: ${H:-<无响应>}"

# 2. 公网链路（用户 → ESA 边缘 → 源站 全链）
B=$(curl -s --max-time 10 https://doutu.design/api/health || true)
echo "$B" | grep -q '"ok":true' \
  || fail "公网 https://doutu.design/api/health 不通（边缘或回源异常）: ${B:-<无响应>}"

# 3. 源站 TLS 证书剩余 > 14 天（acme-renew 失效的兜底哨兵）——双读：
#    磁盘文件 + 本机 443 实际握手。只读磁盘会在「acme 续了、reload 没送达、
#    nginx 持旧证书服务」的场景失明（acme-renew.service 注释里的那条失效链：
#    磁盘已是新日期，哨兵照样绿灯）；s_client 实取的是 nginx 进程内存里
#    正在服务的证书，SNI 命中主 vhost，回环握手不受 ufw 白名单影响
if END=$(openssl x509 -in /etc/nginx/certs/doutu.design.pem -noout -enddate 2>/dev/null | cut -d= -f2); then
  LEFT=$(( ( $(date -d "$END" +%s) - $(date +%s) ) / 86400 ))
  [ "$LEFT" -gt 14 ] || fail "源站 TLS 证书（磁盘文件）仅剩 ${LEFT} 天（acme-renew.timer 异常？）"
else
  fail "无法读取源站证书 /etc/nginx/certs/doutu.design.pem"
fi
if LIVE=$(echo | openssl s_client -connect 127.0.0.1:443 -servername doutu.design 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2) && [ -n "${LIVE:-}" ]; then
  LLIVE=$(( ( $(date -d "$LIVE" +%s) - $(date +%s) ) / 86400 ))
  [ "$LLIVE" -gt 14 ] || fail "nginx 线上实际服务的证书仅剩 ${LLIVE} 天（磁盘已新？reload 未送达——acme-renew 的 ExecStartPost 失效？）"
else
  fail "本机 443 握手实取线上证书失败（nginx 未监听 443？）"
fi

# 4. 数据库备份新鲜度 < 26h（每日 04:30 cron 的哨兵）
find /data/beadify/backups -name 'beadify-*.db' -mmin -1560 2>/dev/null | grep -q . \
  || fail "数据库备份超过 26 小时未更新（backup cron 异常？）"

# 5. 根分区水位 < 90%
USAGE=$(df --output=pcent / | tail -1 | tr -dc '0-9')
[ "${USAGE:-0}" -lt 90 ] || fail "根分区使用率 ${USAGE}%"

exit $FAIL
