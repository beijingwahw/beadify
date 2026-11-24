#!/usr/bin/env bash
# Beadify · 一键发版到厦门新源站（在本地执行，Windows Git Bash 亦可）
#   bash deploy/xiamen/push.sh [ssh-host-alias]
# 默认别名 beadify-new（~/.ssh/config 指向 101.251.166.139，密钥登录）。
# 流程：本地打包 -> 上传发布包与套件 -> 远端 bootstrap -> 远端 verify。
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
KIT="$ROOT/deploy/xiamen"
HOST="${1:-beadify-new}"
REL=/tmp/beadify-release.tgz

cd "$ROOT"
echo "== 1/4 本地门禁（版本新鲜度 / 测试 / lint）=="
npm test >/tmp/beadify-push-test.log 2>&1 || { tail -30 /tmp/beadify-push-test.log; exit 1; }
npm run lint >/tmp/beadify-push-lint.log 2>&1 || { tail -30 /tmp/beadify-push-lint.log; exit 1; }
echo "  tests + lint OK"

echo "== 2/4 打包 =="
tar czf "$REL" \
  --exclude=node_modules --exclude=.git --exclude=coverage \
  --exclude=scratch --exclude=.audit --exclude=data \
  --exclude=.venv-oracle --exclude=.zcode --exclude=.workbuddy \
  --exclude=deploy/xiamen .
ls -lh "$REL"

echo "== 3/4 上传 =="
scp -q "$REL" "$HOST:/tmp/beadify-release.tgz"
ssh "$HOST" 'rm -rf /tmp/beadify-xiamen'
scp -q -r "$KIT" "$HOST:/tmp/beadify-xiamen"
ssh "$HOST" 'rm -rf /opt/beadify-deploy && cp -r /tmp/beadify-xiamen /opt/beadify-deploy && chmod +x /opt/beadify-deploy/*.sh && echo kit-installed'

echo "== 4/4 远端 bootstrap + verify =="
ssh "$HOST" 'bash /opt/beadify-deploy/bootstrap.sh'
ssh "$HOST" 'bash /opt/beadify-deploy/verify.sh'
