#!/usr/bin/env node
'use strict';
/* Beadify · SQLite 在线备份（cron 友好）
   用 VACUUM INTO 生成一致性快照：WAL 模式下与线上读写并发安全（等价
   backup API 的快照语义，参数绑定文件名、不拼接 SQL），随后对快照跑
   PRAGMA quick_check 自证完整性，再按 --keep 清理旧份（留存候选复检
   quick_check：坏份删除且不占保留名额）。
   用法： node tools/backup-sqlite.js --db /data/beadify/beadify.db \
             [--out /data/beadify/backups] [--keep 14]
   退出码：0 成功 / 1 用法与环境错误 / 2 快照完整性校验失败（坏快照保留现场）
   cron 示例（每日 04:30）： 30 4 * * * node /opt/beadify/tools/backup-sqlite.js \
     --db /data/beadify/beadify.db --keep 14 >> /var/log/beadify-backup.log 2>&1 */
const fs = require('node:fs');
const path = require('node:path');

function usage(exit) {
  // 用法错误（exit≠0）走 stderr：错误输出进 stdout 会污染 `2>/dev/null` 的日志管道
  const line = 'usage: node tools/backup-sqlite.js --db <file.sqlite> [--out <dir>] [--keep N]';
  if (exit !== 0) console.error(line); else console.log(line);
  process.exit(exit);
}

function parseArgs(argv) {
  const o = { db: null, out: null, keep: 14 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') usage(0);
    else if (a === '--db') o.db = argv[++i];
    else if (a === '--out') o.out = argv[++i];
    else if (a === '--keep') o.keep = Number(argv[++i]);
    else usage(1);
  }
  if (!o.db) usage(1);
  o.out = o.out || path.join(path.dirname(o.db), 'backups');
  if (!Number.isInteger(o.keep) || o.keep < 1) {
    console.error('--keep must be an integer >= 1'); process.exit(1);
  }
  return o;
}

// 本地时间戳文件名（运维可读），毫秒段避免同秒多跑冲突。
// BEADIFY_BACKUP_STAMP 可注入确定性文件名（测试预置同名文件制造冲突）
function stamp(d) {
  const p = (n, w) => String(n).padStart(w || 2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`
    + `-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${p(d.getMilliseconds(), 3)}`;
}
const stampOf = () => process.env.BEADIFY_BACKUP_STAMP || stamp(new Date());
// -N 冲突后缀放宽为任意位数：旧版只认单个 (-\d)?，而重试逻辑曾产出
// `-1-2` 双后缀孤儿（见下），放宽后这些历史孤儿也重新纳入 prune 清理
const BACKUP_RE = /^beadify-\d{8}-\d{6}-\d{3}(-\d+)?\.db$/;

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(opts.db)) {
    console.error('database not found: ' + opts.db); process.exit(1);
  }
  // 快照 = patterns 全表（含 del_token 属主凭据）。lib/sqlite.js 拒绝把库
  // 文件放进 public/ 正是因为它可被整库下载；备份工具遵守同一收容规则，
  // --db 与 --out 任一落在静态根内即拒绝执行
  const PUBLIC_ROOT = path.resolve(__dirname, '..', 'public');
  // 两侧 toLowerCase 再比：NTFS/win32 大小写不敏感，`D:\BEADIFY\PUBLIC\x.db`
  // 字符串上绕过 startsWith 判定、文件系统上却真落在静态根内，可被整库下载
  const ROOT_LOWER = PUBLIC_ROOT.toLowerCase();
  const underPublic = p => {
    const r = path.resolve(p).toLowerCase();
    return r === ROOT_LOWER || r.startsWith(ROOT_LOWER + path.sep);
  };
  if (underPublic(opts.db) || underPublic(opts.out)) {
    console.error('refusing to read/write a database snapshot inside the static root (public/) — it would be downloadable');
    process.exit(1);
  }
  const { DatabaseSync } = require('node:sqlite'); // Node >= 22.13
  fs.mkdirSync(opts.out, { recursive: true });
  // 后缀一律从「原始时间戳基名」重算：旧版 replace 作用在已带 -1 的 target
  // 上，二次撞名产出 `-1-2` 双后缀——既脱离 BACKUP_RE 成为 prune 永远扫不到
  // 的孤儿，又因 `-`(0x2D) < `.`(0x2E) 的字典序排在基名快照前面
  const base = path.join(opts.out, 'beadify-' + stampOf() + '.db');
  let target = base;

  const db = new DatabaseSync(opts.db);
  db.exec('PRAGMA busy_timeout = 10000'); // 快照起始锁等待线上写入让路
  try {
    // VACUUM INTO 拒绝写入已存在文件：同一毫秒撞名（上一轮 cron 挂死未清）
    // 或残留同名旧份会直接抛异常炸掉整个 run——改为依次尝试 -1/-2 后缀。
    // 撞见的旧文件先验魔数：磁盘满时 VACUUM 半途死掉的「部分写」也占着
    // 文件名，旧逻辑一律绕开，一轮就能积出 3 个损坏快照且从不复检；
    // 魔数不是 SQLite 头的占位直接覆盖（它不是任何人的备份）
    const SQLITE_MAGIC = Buffer.from('SQLite format 3\0');
    const isSqliteFile = f => {
      try {
        const fd = fs.openSync(f, 'r');
        try {
          const head = Buffer.alloc(16);
          return fs.readSync(fd, head, 0, 16, 0) === 16 && head.equals(SQLITE_MAGIC);
        } finally { fs.closeSync(fd); }
      } catch { return false; }
    };
    // attempt is the SHARED collision budget: -N suffix retries and in-place
    // unlink retries both burn it, so the loop always terminates
    let attempt = 0;
    for (;;) {
      try {
        db.prepare('VACUUM INTO ?').run(target); // 一致性快照；文件名走参数绑定
        break;
      } catch (e) {
        if (!fs.existsSync(target)) throw e; // 非「文件已存在」类失败照常上抛
        if (!isSqliteFile(target)) {
          // 部分写/垃圾占位：unlink 后原位重试（VACUUM INTO 要求目标不存在）。
          // unlink failures count against the budget too: the old bare
          // `continue` never incremented anything, so a placeholder persistently
          // held by Windows antivirus looped forever here, re-paying VACUUM I/O
          // every round while cron showed a hang. Budget spent -> hard fail
          // naming the file instead of guessing again
          try { fs.unlinkSync(target); } catch { /* held: the budget check below decides */ }
          if (++attempt > 2) {
            throw new Error('cannot clear the placeholder backup target after ' + attempt
              + ' attempts (file held by another process/antivirus, or VACUUM keeps dying '
              + 'mid-write): ' + target);
          }
          continue;
        }
        if (attempt >= 2) throw e;
        target = base.replace(/(\.db)$/, '-' + ++attempt + '$1'); // 从 base 重算：-1、-2，永不叠加
      }
    }
  } finally {
    db.close();
  }

  // 自证完整性：坏备份比没有备份更危险，校验失败保留现场供排查。
  // Reopen + PRAGMA quick_check — shared by this self-check and the prune
  // recheck below; an unopenable or throwing file (truncated body, garbage
  // pages) counts as NOT ok, so both callers route it to their failure path
  // instead of dying on a stack trace
  const quickCheck = f => {
    let v = null;
    try {
      v = new DatabaseSync(f);
      const r = v.prepare('PRAGMA quick_check').get();
      return r ? r.quick_check : null;
    } catch { return null; }
    finally { if (v) try { v.close(); } catch { /* already unusable */ } }
  };
  const check = quickCheck(target);
  const size = fs.statSync(target).size;
  if (check !== 'ok') {
    console.error(`backup FAILED quick_check ('${check}') — kept for inspection: ${target}`);
    process.exit(2);
  }

  // 按 mtime 降序保留最新 N 份，其余删除。名字序在 -N 重试后缀上会倒序：
  // `'-'(0x2D) < '.'(0x2E)`，`…-123-1.db` 排在 `…-123.db` 之前，--keep 紧张时
  // 恰好先删掉刚通过 quick_check 的新快照、留下旧基名份，且日志仍报 ok
  let pruned = 0, corrupt = 0;
  const files = fs.readdirSync(opts.out)
    .filter(f => BACKUP_RE.test(f))
    .map(f => ({ f, m: fs.statSync(path.join(opts.out, f)).mtimeMs }))
    .sort((a, b) => b.m - a.m);
  // Retention recheck: the magic-number gate above cannot catch "intact
  // 16-byte header, truncated body" leftovers — VACUUM INTO writes page 1
  // first, so a process dying mid-write parks a valid magic on a broken file.
  // That file dodges overwrite (the suffix detour) AND the self-check (its run
  // died before verifying), then pure mtime pruning keeps the bad one inside
  // the retention window while deleting good ones. So every retention
  // candidate is reopened and quick_checked; a corrupt file is deleted and
  // does NOT consume a retention slot. Checks stop once keep healthy files
  // are secured (cost = keep + corrupt files met), and the fresh target is
  // skipped — verified seconds ago. Tradeoff: a full quick_check per retained
  // file is heavier than a header-only sanity, but the header is exactly what
  // this corruption preserves, so a cheap gate is no gate at all here
  const targetName = path.basename(target);
  let kept = 0;
  for (const { f } of files) {
    const full = path.join(opts.out, f);
    if (kept < opts.keep && (f === targetName || quickCheck(full) === 'ok')) { kept++; continue; }
    fs.rmSync(full, { force: true });
    pruned++;
    if (kept < opts.keep) corrupt++; // failed INSIDE the retention window: corrupt, not merely old
  }
  console.log(`backup ok: ${target} (${(size / 1024).toFixed(1)} KB, quick_check ok, pruned ${pruned}${corrupt ? ' (' + corrupt + ' corrupt)' : ''}, kept ${kept})`);
}

if (require.main === module) main();
// exported so tests assert pruning/naming against the REAL pattern instead of
// a hand-copied regex that would silently drift from the tool's behavior
module.exports = { BACKUP_RE };
