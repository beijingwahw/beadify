'use strict';
/* tools/oracle/gen_reference.py 版本钉住断言的运行时验证（23 号报告 §5.1 悬决项）。
   背景：gen_reference.py 的 assert_pinned_versions() 在第八轮加入，但本机没有
   colour-science/numpy（.venv-oracle 是空壳），断言只做过 py_compile + 静态审查
   ——「下次锁定环境重生成时首跑即验」悬而未决。本套件用桩模块（stub colour /
   numpy 包，版本号可注入）把 EXACT 的生成器代码真实执行起来，钉住断言的全部
   三条路径：
     A 匹配   —— 桩版本 == requirements.txt 锁定值 → 静默通过
     B 漂移   —— colour-science 9.9.9 vs 锁定 0.4.7 → RuntimeError（拒绝生成）
     C 未钉住 —— requirements.txt 缺该包名 → RuntimeError（先钉再算）
   这验证的是 OUR 断言逻辑的真实运行行为（不验证上游库本身的数值——那属于
   锁定环境重生成流程）。python 不在的环境按仓库惯例（golden-image 先例）
   显式跳过退出 0；本机 python 3.14 下三场景全部真跑。 */
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const GEN = path.join(__dirname, '..', 'tools', 'oracle', 'gen_reference.py');
// 锁定值从 requirements.txt 现读（不硬编码副本：换版本时本套件跟着走）
const PINNED = {};
for (const line of fs.readFileSync(path.join(__dirname, '..', 'tools', 'oracle', 'requirements.txt'), 'utf8').split('\n')) {
  const m = line.match(/^([A-Za-z0-9_.-]+)==(.+)$/);
  if (m) PINNED[m[1].toLowerCase()] = m[2].trim();
}

// 桩包目录：colour（含 appearance/difference 子模块，覆盖生成器顶层 import）
// + numpy。__version__ 按场景注入——生成器 exec_module 时即从桩解析。
function writeStubs(dir, versions) {
  fs.mkdirSync(path.join(dir, 'colour', 'appearance'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'colour', 'difference'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'numpy'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'colour', '__init__.py'), `__version__ = ${JSON.stringify(versions.colour)}\n`);
  fs.writeFileSync(path.join(dir, 'numpy', '__init__.py'), `__version__ = ${JSON.stringify(versions.numpy)}\n`);
  // 顶层 `from colour.appearance import …` 只需名字存在（断言路径不会调用它们）
  fs.writeFileSync(path.join(dir, 'colour', 'appearance', '__init__.py'),
    'XYZ_to_Hellwig2022 = lambda *a, **k: None\nVIEWING_CONDITIONS_HELLWIG2022 = {"Average": None}\n');
  fs.writeFileSync(path.join(dir, 'colour', 'difference', '__init__.py'),
    'delta_E_CIE2000 = lambda *a, **k: None\ndelta_E_ITP = lambda *a, **k: None\n');
}

// 独立 harness：sys.path 前插桩目录 → importlib 按 EXACT 文件加载生成器
// （__name__ 为模块名，`if __name__ == "__main__"` 不触发 main()）→ 调断言。
// 结果走 JSON + 退出码：0=断言通过，3=RuntimeError（消息随行）。
const HARNESS = [
  'import sys, json, importlib.util',
  'stub, script = sys.argv[1], sys.argv[2]',
  'sys.path.insert(0, stub)',
  'spec = importlib.util.spec_from_file_location("gen_reference", script)',
  'mod = importlib.util.module_from_spec(spec)',
  'spec.loader.exec_module(mod)',
  'try:',
  '    mod.assert_pinned_versions()',
  '    print(json.dumps({"ok": True}))',
  'except RuntimeError as e:',
  '    print(json.dumps({"ok": False, "msg": str(e)}))',
  '    sys.exit(3)',
].join('\n');

function findPython() {
  for (const exe of ['python', 'python3']) {
    const probe = spawnSync(exe, ['-c', 'import sys; print(sys.version_info >= (3, 6))'], { timeout: 15000 });
    if (!probe.error && probe.status === 0 && probe.stdout.toString().trim() === 'True') return exe;
  }
  return null;
}

// 跑一个场景：stubs 预生成到 tmp 下；script 用生成器真身（C 场景传入副本目录）
function runScenario(py, tmp, name, versions, scriptPath) {
  const stubDir = path.join(tmp, `stub-${name}`);
  writeStubs(stubDir, versions);
  const harness = path.join(tmp, `harness-${name}.py`);
  fs.writeFileSync(harness, HARNESS);
  return spawnSync(py, ['-I', harness, stubDir, scriptPath], { timeout: 30000 });
}

async function main() {
  const py = findPython();
  if (!py) {
    console.log('   oracle: skipped (no python >= 3.6 on PATH — the pinned-version assertion runs for real only where python exists; see tools/oracle/requirements.txt)');
    return;
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'beadify-oracle-'));
  try {
    assert.ok(PINNED['colour-science'] && PINNED.numpy, 'requirements.txt 解析出两包锁定值');

    // A 匹配：桩版本 == 锁定 → 断言静默通过（退出 0）
    const a = runScenario(py, tmp, 'match',
      { colour: PINNED['colour-science'], numpy: PINNED.numpy }, GEN);
    assert.strictEqual(a.status, 0, `A 匹配场景应通过（stderr: ${a.stderr}）`);
    assert.strictEqual(JSON.parse(a.stdout.toString()).ok, true, 'A: assert_pinned_versions 静默放行');

    // B 漂移：colour-science 9.9.9 → RuntimeError 拒绝生成
    const b = runScenario(py, tmp, 'mismatch',
      { colour: '9.9.9', numpy: PINNED.numpy }, GEN);
    assert.strictEqual(b.status, 3, 'B: 漂移场景必须以 RuntimeError 拒绝（退出码 3）');
    const bmsg = JSON.parse(b.stdout.toString()).msg;
    assert.match(bmsg, new RegExp(`colour-science 9\\.9\\.9 != pinned ${PINNED['colour-science'].replace(/\./g, '\\.')}`),
      'B: 报错同时点名实际版本与锁定版本');

    // C 未钉住：把生成器拷进只锁了 numpy 的临时目录（断言按 __file__ 同目录
    // 找 requirements.txt），colour-science 缺席 → RuntimeError 要求先钉住
    const solo = path.join(tmp, 'solo');
    fs.mkdirSync(solo);
    fs.copyFileSync(GEN, path.join(solo, 'gen_reference.py'));
    fs.writeFileSync(path.join(solo, 'requirements.txt'), `numpy==${PINNED.numpy}\n`);
    const c = runScenario(py, tmp, 'unpinned',
      { colour: PINNED['colour-science'], numpy: PINNED.numpy }, path.join(solo, 'gen_reference.py'));
    assert.strictEqual(c.status, 3, 'C: 未钉住场景必须以 RuntimeError 拒绝（退出码 3）');
    assert.match(JSON.parse(c.stdout.toString()).msg, /colour-science is not pinned/,
      'C: 报错指名缺钉的包');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

module.exports = main().then(() => console.log('   oracle: gen_reference.py 版本钉住断言三场景真跑通过（匹配放行 / 漂移拒绝 / 未钉拒绝）'));
