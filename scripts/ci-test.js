// CI 与本地全量测试同一入口（仓库根目录）：TZ=Asia/Shanghai node scripts/ci-test.js
// 1) 阻断测试：tests/*.test.cjs + tests/*.test.js，除去已知失败清单涉及的文件，必须全部通过。
// 2) 遗留测试：清单涉及的文件逐个跑，只豁免清单里的用例（文件名::顶层用例名）；
//    出现清单外失败即失败；清单内用例变成通过则提示删除。
// 用 Node 而不用 bash：macOS 自带 bash 3.2 没有 mapfile / 关联数组，本地与 CI 要跑同一份脚本。
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process')
const root = path.resolve(__dirname, '..'), LIST = 'tests/legacy-known-failures.txt'
const ARGS = ['--test', '--test-concurrency=1', '--test-timeout=60000']
const WHOLE = '(整个文件)'

function run(extra, files) {
  const r = cp.spawnSync(process.execPath, [...ARGS, ...extra, ...files], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  return { ok: r.status === 0, out: (r.stdout || '') + (r.stderr || '') }
}
const tail = (text, n) => text.trimEnd().split('\n').slice(-n).join('\n')

const baseline = fs.readFileSync(path.join(root, LIST), 'utf8').split('\n').map(s => s.trim()).filter(s => s && !s.startsWith('#'))
const legacy = new Map()
for (const line of baseline) {
  const i = line.indexOf('::')
  if (i <= 0) { console.error(`::error::${LIST} 格式错误（应为 文件名::用例名）：${line}`); process.exit(1) }
  const file = line.slice(0, i)
  if (!fs.existsSync(path.join(root, 'tests', file))) { console.error(`::error::${LIST} 里的 tests/${file} 不存在`); process.exit(1) }
  if (!legacy.has(file)) legacy.set(file, new Set())
  legacy.get(file).add(line)
}

// 1) 阻断测试
const blocking = fs.readdirSync(path.join(root, 'tests')).filter(f => /\.test\.c?js$/.test(f) && !legacy.has(f)).sort().map(f => 'tests/' + f)
console.log(`阻断测试文件数：${blocking.length}`)
let failed = false
if (blocking.length) {
  const r = run([], blocking)
  if (!r.ok) {
    failed = true
    console.log('::error::阻断测试失败。失败用例：')
    console.log(r.out.split('\n').filter(l => /^\s*✖|not ok/.test(l)).slice(0, 40).join('\n'))
    console.log('---- 输出尾部 ----\n' + tail(r.out, 40))
  } else {
    console.log(r.out.split('\n').filter(l => /^ℹ (tests|pass|fail|duration_ms)/.test(l)).join('\n'))
  }
}

// 2) 遗留测试（用例级比对）
let unexpected = 0, fixed = 0
for (const [file, expected] of [...legacy].sort()) {
  const r = run(['--test-reporter=tap'], ['tests/' + file])
  const actual = new Set()
  for (const m of r.out.matchAll(/^not ok \d+ - (.*)$/gm)) {
    const name = m[1].replace(/ # (TODO|SKIP).*$/, '')
    actual.add(`${file}::${name === 'tests/' + file ? WHOLE : name}`)
  }
  const extra = [...actual].filter(c => !expected.has(c))
  extra.forEach(c => console.log(`::error::清单外的新失败：${c}`))
  if (extra.length) console.log('---- 输出尾部 ----\n' + tail(r.out, 20))
  unexpected += extra.length
  for (const c of expected) if (!actual.has(c)) { fixed++; console.log(`::notice::已能通过，请从 ${LIST} 删除：${c}`) }
}
console.log(`遗留测试：基线 ${baseline.length} 个已知失败用例；清单外新失败 ${unexpected} 个；已转为通过 ${fixed} 个`)
if (failed || unexpected) process.exit(1)
