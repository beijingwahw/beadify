'use strict';
/* tools/backup-sqlite.js e2e：快照正确性（行数一致、quick_check 通过）、
   参数绑定路径、--keep 清理、错误退出码。需要 node:sqlite（Node >= 22.13），
   旧运行时跳过（与 test/sqlite.test.js 同一守卫）。 */
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

let DatabaseSync = null;
try { ({ DatabaseSync } = require('node:sqlite')); } catch { /* Node < 22.13 */ }

const TOOL = path.join(__dirname, '..', 'tools', 'backup-sqlite.js');
// the REAL prune pattern, imported (the tool only runs as a CLI): naming
// assertions below couple to the tool's actual behavior — a hand-copied regex
// here would match only itself and drift silently when the tool changes
const { BACKUP_RE } = require('../tools/backup-sqlite.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  if (!DatabaseSync) {
    console.log('   backup: node:sqlite unavailable (Node < 22.13) — suite skipped');
    return;
  }
  const { createSqliteClient } = require('../lib/sqlite');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beadify-backup-'));
  const dbFile = path.join(dir, 'beadify.db');
  const outDir = path.join(dir, 'backups');
  try {
    // 建库 + 写 5 行（走真实客户端，顺带覆盖 schema 自动应用）
    const db = createSqliteClient(dbFile);
    for (let i = 0; i < 5; i++) {
      const r = await db.from('patterns').insert({ name: 'b' + i, grid_w: 2, grid_h: 2, data: 'AAAAAAAA' }).select('id').single();
      assert.ok(!r.error && r.data, 'seed insert ok');
    }
    db.end();

    // timeout is load-bearing: run.js's suite-level watchdog is a setTimeout,
    // which can never fire while a spawnSync holds the event loop frozen — an
    // untimed spawn that hangs turns "test failure" into "CI hangs forever"
    const run = () => spawnSync(process.execPath, [TOOL, '--db', dbFile, '--out', outDir, '--keep', '2'], { encoding: 'utf8', timeout: 60000 });

    // 1) 快照包含全部行且完整性校验通过
    let p = run();
    assert.strictEqual(p.status, 0, 'backup exits 0 (stderr: ' + p.stderr + ')');
    let files = fs.readdirSync(outDir).filter(f => f.endsWith('.db'));
    assert.strictEqual(files.length, 1, 'one backup created');
    assert.ok(/^beadify-\d{8}-\d{6}-\d{3}\.db$/.test(files[0]), 'timestamped filename');
    assert.ok(p.stdout.includes('quick_check ok'), 'output reports quick_check ok');
    const verify = new DatabaseSync(path.join(outDir, files[0]));
    assert.strictEqual(verify.prepare('SELECT count(*) AS n FROM patterns').get().n, 5, 'snapshot carries all 5 rows');
    verify.close();

    // 2) WAL 并发下快照仍一致：开一个写入连接后再备份，行数应包含线上全部提交
    const writer = new DatabaseSync(dbFile);
    writer.exec('PRAGMA busy_timeout = 5000');
    writer.prepare("INSERT INTO patterns (id,name,grid_w,grid_h,mode,brand,tier,nospec,max_colors,data,created_at) VALUES ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','w',2,2,'perfect','mard',96,1,0,'AAAAAAAA','2037-01-01T00:00:00.000Z')").run();
    await sleep(5); // 毫秒级时间戳防同文件名
    p = run();
    assert.strictEqual(p.status, 0, 'concurrent-writer backup exits 0');
    writer.close();

    // 3) --keep 2：第三次备份后只剩最新两份
    await sleep(5);
    p = run();
    assert.strictEqual(p.status, 0, 'third backup exits 0');
    files = fs.readdirSync(outDir).filter(f => f.endsWith('.db')).sort();
    assert.strictEqual(files.length, 2, '--keep 2 leaves exactly two backups');
    assert.ok(p.stdout.includes('pruned 1'), 'output reports the pruned file');
    const newest = new DatabaseSync(path.join(outDir, files[1]));
    assert.strictEqual(newest.prepare('SELECT count(*) AS n FROM patterns').get().n, 6, 'newest snapshot has the concurrent write');
    newest.close();

    // 4) 同毫秒双撞名（P1-10）：注入固定 stamp，预置基名与 -1 两个占位
    //    文件。后缀必须从原始基名重算产出 -2（旧版在已后缀化的 target 上
    //    replace，产出脱离清理正则的 -1-2 孤儿）；三个文件都匹配 BACKUP_RE，
    //    --keep 1 按 mtime 保留刚校验通过的新快照（名字序会因 '-'<'.' 先删
    //    新后缀份、留旧基名份）
    {
      const STAMP = '20370102-030405-006';
      const staleBase = path.join(outDir, `beadify-${STAMP}.db`);
      const stale1 = path.join(outDir, `beadify-${STAMP}-1.db`);
      for (const f of [staleBase, stale1]) {
        const v = new DatabaseSync(f);
        v.exec('CREATE TABLE patterns (id text)'); v.close();
      }
      // 让占位文件的 mtime 明显早于新快照
      await sleep(1100);
      p = spawnSync(process.execPath, [TOOL, '--db', dbFile, '--out', outDir, '--keep', '1'],
        { encoding: 'utf8', timeout: 60000, env: Object.assign({}, process.env, { BEADIFY_BACKUP_STAMP: STAMP }) });
      assert.strictEqual(p.status, 0, 'double-collision backup exits 0 (stderr: ' + p.stderr + ')');
      const left = fs.readdirSync(outDir).filter(f => f.endsWith('.db'));
      assert.ok(left.includes(`beadify-${STAMP}-2.db`), 'second retry lands on -2 (recomputed from the base name)');
      assert.ok(!left.some(f => f.includes('-1-2')), 'no detached -1-2 double-suffix orphan');
      assert.strictEqual(left.length, 1, '--keep 1 after the collision leaves exactly one file');
      assert.ok(fs.statSync(path.join(outDir, left[0])).mtimeMs >= fs.statSync(dbFile).mtimeMs - 1
        || left[0] === `beadify-${STAMP}-2.db`, 'the survivor is the just-verified -2 snapshot (mtime-ordered prune)');
      // 历史孤儿（任意位数 -N）如今也匹配清理正则——断言用工具导出的
      // 「真实」BACKUP_RE（P2-34b：旧断言用测试自己手写的正则去匹配自己
      // 拼的字符串，与工具的命名规则零耦合，工具改名也永远绿）
      assert.ok(BACKUP_RE.test(`beadify-${STAMP}-12.db`), 'multi-digit suffixes match the real BACKUP_RE (prunable)');
      assert.ok(BACKUP_RE.test(`beadify-${STAMP}.db`), 'bare stamped names match the real BACKUP_RE');
      assert.ok(!BACKUP_RE.test(`beadify-${STAMP}-12.db.tmp`), 'foreign names stay invisible to prune');
    }

    // 4b) unlink 路径预算（P2-18）：删不掉的占位（目录：unlinkSync 恒失败
    //     EPERM/EISDIR）必须在耗尽重试预算后点名文件硬失败。旧版 continue
    //     不计数，Windows 杀软持续占用文件时无限循环、每轮重付 VACUUM I/O，
    //     cron 表现为挂死。目录占位是跨平台的确定性注入：VACUUM INTO 打不开、
    //     魔数门读不出头（readSync EISDIR）、unlink 也删不掉
    {
      const STAMP_HELD = '20370102-030420-009';
      const heldOut = path.join(dir, 'backups-held');
      const placeholder = path.join(heldOut, `beadify-${STAMP_HELD}.db`);
      fs.mkdirSync(placeholder, { recursive: true });
      p = spawnSync(process.execPath, [TOOL, '--db', dbFile, '--out', heldOut, '--keep', '2'],
        { encoding: 'utf8', timeout: 60000, env: Object.assign({}, process.env, { BEADIFY_BACKUP_STAMP: STAMP_HELD }) });
      assert.strictEqual(p.status, 1, 'undeletable placeholder exits non-zero (status null would mean the retry loop hung)');
      assert.match(p.stderr, /cannot clear the placeholder backup target/, 'the failure explains itself');
      assert.ok(p.stderr.includes(`beadify-${STAMP_HELD}.db`), 'the error names the held file');
      assert.match(p.stderr, /after 3 attempts/, 'bounded: exactly the retry budget was spent');
      assert.ok(fs.existsSync(placeholder), 'the placeholder itself is left untouched');
    }

    // 5) 错误路径：库不存在 -> 退出码 1；--help -> 0 且有 usage
    p = spawnSync(process.execPath, [TOOL, '--db', path.join(dir, 'nope.db')], { encoding: 'utf8', timeout: 30000 });
    assert.strictEqual(p.status, 1, 'missing db exits 1');
    p = spawnSync(process.execPath, [TOOL, '--help'], { encoding: 'utf8', timeout: 30000 });
    assert.strictEqual(p.status, 0, '--help exits 0');
    assert.ok(p.stdout.includes('usage:'), '--help prints usage');

    // 6) 用法错误走 stderr：--bad-flag 退出 1 且 usage 不污染 stdout
    p = spawnSync(process.execPath, [TOOL, '--bad-flag'], { encoding: 'utf8', timeout: 30000 });
    assert.strictEqual(p.status, 1, 'unknown flag exits 1');
    assert.match(p.stderr, /usage:/, 'usage for a bad flag goes to stderr');
    assert.strictEqual(p.stdout.trim(), '', 'stdout stays clean on usage errors');

    // 7) Windows 大小写绕过：NTFS 不区分大小写，--db/--out 仅大小写不同也
    //    落在真实静态根内，必须被收容检查拦下（win32-only：其它平台大小写
    //    即不同路径，拒绝反而错误）。探针用「唯一、不可能预先存在」的目录
    //    名：旧版指向 public/backups 并把已存在的真实目录先删掉再断言——
    //    既可能删用户数据，又把「本就存在」与「守卫污染」混为一谈
    if (process.platform === 'win32') {
      const realPublic = path.resolve(__dirname, '..', 'public');
      const twistedRoot = path.join(path.dirname(realPublic), path.basename(realPublic).toUpperCase());
      assert.notStrictEqual(twistedRoot, realPublic, 'sanity: the twisted case really differs in spelling');
      const probe = path.join(twistedRoot, 'backups-guard-probe-' + process.pid);
      p = spawnSync(process.execPath, [TOOL, '--db', dbFile, '--out', probe], { encoding: 'utf8', timeout: 30000 });
      assert.strictEqual(p.status, 1, 'case-twisted --out under public/ must be refused');
      assert.match(p.stderr, /refusing to read\/write a database snapshot inside the static root/);
      assert.ok(!fs.existsSync(probe), 'guard refused before creating anything under public/');
    }

    // 8) prune 留存复检（P2-19）：「16 字节头完好、中段截断」的半途尸
    //    （VACUUM INTO 从页 1 顺序写，先落盘的恰是魔数）骗过撞名魔数门经
    //    后缀绕行留存，纯 mtime 排名会把坏份留在保留名额里、删掉健康份。
    //    注入：取真实快照的头 4200 字节（页 1 + 零头）伪造「上一轮进程
    //    半途死掉」的现场——prune 必须复检后把坏份删除、由更旧的健康份顶替
    {
      const outDir2 = path.join(dir, 'backups-corrupt');
      const STAMPS = ['20370102-030410-100', '20370102-030411-100', '20370102-030412-100'];
      const run2 = stamp => spawnSync(process.execPath, [TOOL, '--db', dbFile, '--out', outDir2, '--keep', '2'],
        { encoding: 'utf8', timeout: 60000, env: Object.assign({}, process.env, { BEADIFY_BACKUP_STAMP: stamp }) });
      p = run2(STAMPS[0]);
      assert.strictEqual(p.status, 0, 'seed healthy snapshot exits 0 (stderr: ' + p.stderr + ')');
      const oldFile = path.join(outDir2, `beadify-${STAMPS[0]}.db`);
      const whole = fs.readFileSync(oldFile);
      assert.ok(whole.length > 4200, 'seed snapshot spans multiple pages (needed for a mid-body cut)');
      fs.writeFileSync(path.join(outDir2, `beadify-${STAMPS[1]}.db`), whole.slice(0, 4200));
      // pin the healthy seed clearly OLDEST (mtime is what prune ranks by);
      // timestamp ties would make the ranking order-dependent
      const past = new Date(Date.now() - 60000);
      fs.utimesSync(oldFile, past, past);
      p = run2(STAMPS[2]);
      assert.strictEqual(p.status, 0, 'run beside a corrupt sibling exits 0 (its own snapshot is healthy)');
      const left = fs.readdirSync(outDir2).filter(f => f.endsWith('.db')).sort();
      assert.deepStrictEqual(left, [`beadify-${STAMPS[0]}.db`, `beadify-${STAMPS[2]}.db`],
        'prune drops the truncated sibling and retains the older healthy snapshot');
      assert.ok(p.stdout.includes('1 corrupt'), 'output names the corrupt drop');
    }
  } finally {
    // Windows：刚关闭句柄的 sqlite 文件可能短暂 EPERM/EBUSY（杀毒扫描等），
    // rmSync 自带的重试即为此设计
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
    console.log('   backup: VACUUM INTO snapshot + quick_check + WAL-concurrent + --keep prune + double-collision suffix + undeletable-placeholder budget + corrupt-retention recheck + mtime prune + exit codes + case-guard');
}

module.exports = main();
