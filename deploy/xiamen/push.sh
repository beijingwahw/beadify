#!/usr/bin/env bash
# Beadify · 一键发版到厦门新源站（在本地执行，Windows Git Bash 亦可）
#   bash deploy/xiamen/push.sh <SSH 目标> <源站 IPv4>
# 或显式设置 BEADIFY_SSH_TARGET、BEADIFY_ORIGIN_IP；密钥在本机 SSH 配置里选择。
# --check-config 只检查参数，不测试、更不连接主机。
# 流程：本地打包 -> 上传发布包与套件 -> 远端 bootstrap -> 远端 verify。
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
KIT="$ROOT/deploy/xiamen"
source "$KIT/config.sh"
check_only=0
if [[ "${1:-}" == --check-config ]]; then check_only=1; shift; fi
HOST="${1:-${BEADIFY_SSH_TARGET:-}}"
ORIGIN_IP="${2:-${BEADIFY_ORIGIN_IP:-}}"
if [[ "$#" -gt 2 ]] || ! valid_ssh_target "$HOST" || ! valid_origin_ipv4 "$ORIGIN_IP"; then
  printf '%s\n' '请显式提供 SSH 目标和源站 IPv4，或设置 BEADIFY_SSH_TARGET 与 BEADIFY_ORIGIN_IP。' >&2
  exit 64
fi
if (( check_only )); then printf '%s\n' '部署配置有效（未执行部署）。'; exit 0; fi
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
ssh "$HOST" bash /opt/beadify-deploy/verify.sh "$ORIGIN_IP"
