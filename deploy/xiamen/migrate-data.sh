#!/usr/bin/env bash
# Beadify · 从旧源站迁移 SQLite 数据到本机（厦门新源站）
#
# 新源站当前是空库（首次查询自动建表）。切生产前必须把旧源站的图纸数据带过来，
# 否则画廊/分享链接会全空且旧链接 404。
#
# 用法（在本机以 root 执行）：
#   bash migrate-data.sh /path/to/snapshot.db
#   bash migrate-data.sh deploy-user@previous-origin.example.com:/data/beadify/backups/xxx.db   # 走 scp
#
# 在旧源站生成一致性快照（VACUUM INTO，WAL 并发安全、quick_check 自证）：
#   ssh "$BEADIFY_OLD_SSH_TARGET" 'node /opt/beadify/tools/backup-sqlite.js --db /data/beadify/beadify.db'
# 然后从 /data/beadify/backups/ 里取最新的一个传过来。
#
# 前置：SSH 到旧源站的密钥已配置到本机 root（或本地已有快照文件）。
set -Eeuo pipefail

SRC="${1:-}"
DB=/data/beadify/beadify.db
TMP=/tmp/beadify-migrate.db
[[ -n "$SRC" ]] || { echo "用法: bash migrate-data.sh <快照.db | user@host:/path>" >&2; exit 1; }
[[ "$(id -u)" -eq 0 ]] || { echo "需要 root" >&2; exit 1; }

echo "== 1/5 取快照 =="
if [[ "$SRC" == *:* ]]; then scp -q "$SRC" "$TMP"; else cp -f "$SRC" "$TMP"; fi
ls -lh "$TMP"

echo "== 2/5 校验快照（quick_check + 表结构 + 行数）=="
ROWS=$(node - "$TMP" <<'NODE'
const { DatabaseSync } = require('node:sqlite');
const d = new DatabaseSync(process.argv[2], { readOnly: true });
const qc = d.prepare('PRAGMA quick_check').get();
if (!qc || String(Object.values(qc)[0]) !== 'ok') { console.error('quick_check 失败'); process.exit(1); }
const t = d.prepare("SELECT count(*) c FROM sqlite_master WHERE type='table' AND name='patterns'").get();
if (!t || !t.c) { console.error('缺少 patterns 表'); process.exit(1); }
const c = d.prepare('SELECT count(*) c FROM patterns').get().c;
console.log(c);
d.close();
NODE
)
echo "  源库行数: $ROWS"

echo "== 3/5 备份当前库后停服 =="
install -d -o www-data -g www-data -m 750 /data/beadify/backups
if [[ -s "$DB" ]]; then
  cp -a "$DB" "/data/beadify/backups/pre-migration-$(date +%F-%H%M%S).db"
fi
systemctl stop beadify

echo "== 4/5 落库（清掉旧 WAL 边车，避免新库配旧日志）=="
rm -f "$DB" "$DB-wal" "$DB-shm"
install -o www-data -g www-data -m 640 "$TMP" "$DB"
rm -f "$TMP"
systemctl start beadify
sleep 2

echo "== 5/5 验收 =="
curl -fsS http://127.0.0.1:3000/api/health | cut -c1-140; echo
AFTER=$(curl -fsS http://127.0.0.1:3000/api/patterns | python3 -c 'import sys,json;print(len(json.load(sys.stdin)["patterns"]))')
echo "  画廊首页条数: $AFTER （源库共 $ROWS 行，分页 60/页属正常）"
echo "  逐条抽查分享链接：curl -s -o /dev/null -w '%{http_code}' 'https://doutu.design/?p=<id>'"
echo "== 迁移完成 =="
