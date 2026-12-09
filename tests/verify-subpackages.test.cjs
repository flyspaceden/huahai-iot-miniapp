// scripts/verify.js 同时检查主包页面与分包页面（四件套 + 事件处理函数），用临时目录造最小小程序。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), os = require('node:os'), path = require('node:path')
const { spawnSync } = require('node:child_process')

const REPO = path.join(__dirname, '..')

function writePage(dir, route, { wxml = '<view class="screen"></view>', dropWxss = false } = {}) {
  const base = path.join(dir, route)
  fs.mkdirSync(path.dirname(base), { recursive: true })
  fs.writeFileSync(base + '.js', 'Page({ data: {} })\n')
  fs.writeFileSync(base + '.json', JSON.stringify({ usingComponents: {} }))
  fs.writeFileSync(base + '.wxml', wxml)
  if (!dropWxss) fs.writeFileSync(base + '.wxss', '.screen{display:block}\n')
}

function fixture({ dropSubWxss = false, subWxml } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-subpkg-'))
  fs.writeFileSync(path.join(dir, 'app.json'), JSON.stringify({
    pages: ['pages/home/index'],
    subPackages: [{ root: 'recognition', pages: ['create/index'] }]
  }))
  writePage(dir, 'pages/home/index')
  writePage(dir, 'recognition/create/index', { dropWxss: dropSubWxss, wxml: subWxml })
  return dir
}

const run = dir => spawnSync(process.execPath, ['scripts/verify.js'], { cwd: REPO, encoding: 'utf8', env: { ...process.env, VERIFY_MINIPROGRAM_ROOT: dir } })

test('分包页面缺 wxss 时失败', () => {
  const r = run(fixture({ dropSubWxss: true }))
  assert.notEqual(r.status, 0); assert.match(r.stderr, /recognition\/create\/index missing wxss/)
})

test('分包页面绑定了不存在的处理函数时失败', () => {
  const r = run(fixture({ subWxml: '<view bindtap="nothere"></view>' }))
  assert.notEqual(r.status, 0); assert.match(r.stderr, /missing handler nothere/)
})

test('主包与分包都齐全时通过，并计入分包路由', () => {
  const r = run(fixture({})); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /\b2 routes/)
})

test('真实小程序目录通过（含新分包 recognition）', () => {
  const r = spawnSync(process.execPath, ['scripts/verify.js'], { cwd: REPO, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr)
  const app = JSON.parse(fs.readFileSync(path.join(REPO, 'miniprogram/app.json'), 'utf8'))
  assert.deepEqual(app.subPackages.find(p => p.root === 'recognition').pages, ['create/index', 'result/index', 'records/index'])
  assert.deepEqual(app.subPackages.find(p => p.root === 'membership').pages, ['index/index', 'open/index', 'orders/index'])
})
