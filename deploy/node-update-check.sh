#!/usr/bin/env bash
# Beadify · Node 安全更新巡检（由 node-update-check.timer 每周触发）
# 只告警不自动升级：生产运行时上静默替换 Node 二进制 + 重启服务的风险，
# 大于晚几天人工执行更新。告警出口：stdout → journalctl -u node-update-check
set -u
export npm_config_cache=/tmp/node-update-cache
export HOME=/tmp/node-update-home   # 沙箱 ProtectHome 下给 npm 一个可写的 HOME

INSTALLED=$(/usr/bin/node -v 2>/dev/null | tr -d v)
LATEST=$(curl -sS --max-time 20 https://registry.npmmirror.com/-/binary/node/latest-v24.x/ 2>/dev/null \
  | grep -oE 'node-v24\.[0-9]+\.[0-9]+-linux-x64\.tar\.xz' | sort -uV | tail -1 \
  | grep -oE '24\.[0-9]+\.[0-9]+')

if [ -z "$LATEST" ] || [ -z "$INSTALLED" ]; then
  echo "SKIP: 无法确定版本（镜像不可达？installed=${INSTALLED:-?} latest=${LATEST:-?}），本轮跳过"
  exit 0
fi

if [ "$INSTALLED" != "$LATEST" ]; then
  echo "UPDATE-AVAILABLE: Node $LATEST > 已装 $INSTALLED —— 建议尽快执行安全更新："
  echo "  cd /tmp && curl -sSL -O https://registry.npmmirror.com/-/binary/node/latest-v24.x/node-v$LATEST-linux-x64.tar.xz"
  # SHASUMS256 校验不可省：tarball 直接 -C /usr/local 解包等于把镜像当可信
  # 源。npmmirror 的 SHASUMS256.txt 与官方 nodejs.org 同源同步（cnpm 不重算
  # 哈希），校验失败（镜像文件损坏/被篡改）立即停手，绝不解包
  echo "  curl -sSL -O https://registry.npmmirror.com/-/binary/node/latest-v24.x/SHASUMS256.txt"
  echo "  grep \"node-v$LATEST-linux-x64.tar.xz\$\" SHASUMS256.txt | sha256sum -c - || { echo 'SHASUMS256 校验失败，停手'; exit 1; }"
  echo "  tar -xJf node-v$LATEST-linux-x64.tar.xz -C /usr/local --strip-components=1"
  echo "  rm -f node-v*.tar.xz && systemctl restart beadify && node -v"
else
  echo "OK: Node $INSTALLED 已是 24.x 最新（$(date -I))"
fi

# 生产依赖漏洞通报（supabase-js + pg 的 prod 树）
# 注意 audit 必须走默认 registry（npmjs）：npmmirror 未实现 /-/npm/v1/security/*
# 端点（NOT_IMPLEMENTED）；服务器直连 npmjs 的 audit 实测可用
cd /opt/beadify || exit 0
if npm audit --omit=dev --json >/tmp/node-update-audit.json 2>/dev/null; then
  VULN=$(/usr/bin/node -e "try{const a=JSON.parse(require('fs').readFileSync('/tmp/node-update-audit.json'));console.log(a.metadata&&a.metadata.vulnerabilities?a.metadata.vulnerabilities.total:'unknown')}catch(e){console.log('unknown')}")
  case "$VULN" in
    unknown) echo "SKIP: npm audit 结果不可解析，本轮跳过依赖检查" ;;
    0)       echo "OK: 生产依赖无已知漏洞（$(date -I))" ;;
    *)       echo "NPM-AUDIT: 生产依赖存在 $VULN 个漏洞通报 —— ssh beadify 'cd /opt/beadify && npm audit --omit=dev' 查看详情" ;;
  esac
else
  echo "SKIP: npm audit 执行失败（网络？），本轮跳过依赖检查"
fi
exit 0
