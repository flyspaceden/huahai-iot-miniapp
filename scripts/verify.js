const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process'), assert = require('node:assert/strict')
// VERIFY_MINIPROGRAM_ROOT 只给测试用：指向临时造的最小小程序目录。
const root = path.resolve(process.env.VERIFY_MINIPROGRAM_ROOT || path.join(__dirname, '../miniprogram')), app = JSON.parse(fs.readFileSync(path.join(root, 'app.json')))
// 检查的页面 = 主包页面 + 每个分包的 root/page。
const routes = [...app.pages, ...(app.subPackages || []).flatMap(pkg => pkg.pages.map(page => pkg.root.replace(/\/+$/, '') + '/' + page))]
const native = '/Applications/wechatwebdevtools.app/Contents/Resources/package.nw/node_modules/wcc-exec'
const files = []
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'miniprogram_npm'].includes(entry.name)) continue
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(file)
    else files.push(file)
  }
}
walk(root)
function cssInputs(file, seen = new Set()) {
  if (seen.has(file)) return [...seen]
  seen.add(file)
  for (const match of fs.readFileSync(file, 'utf8').matchAll(/^\s*@import\s+["']([^"']+)["']\s*;/gm)) {
    const dependency = match[1].startsWith('/') ? path.join(root, match[1]) : path.resolve(path.dirname(file), match[1])
    assert(dependency.startsWith(root + path.sep) && fs.existsSync(dependency), file + ' missing local import ' + match[1])
    cssInputs(dependency, seen)
  }
  return [...seen]
}
const active = new Set(routes.map(route => path.join(root, route)))
if (app.tabBar && app.tabBar.custom) active.add(path.join(root, 'custom-tab-bar/index'))
for (const route of active) {
  const config = JSON.parse(fs.readFileSync(route + '.json'))
  for (const value of Object.values(config.usingComponents || {})) {
    if (value.startsWith('.')) active.add(path.resolve(path.dirname(route), value))
    else if (value.startsWith('/')) active.add(path.join(root, value))
  }
}
let js = 0, json = 0, wxml = 0, wxss = 0
for (const file of files) {
  if (file.endsWith('.js')) {
    const result = cp.spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' })
    assert.equal(result.status, 0, file + ': ' + result.stderr); js++
  } else if (file.endsWith('.json')) {
    JSON.parse(fs.readFileSync(file)); json++
  } else if (file.endsWith('.wxml') && active.has(file.replace(/\.wxml$/, ''))) {
    const source = fs.readFileSync(file, 'utf8'), page = file.replace(/\.wxml$/, '.js'), own = fs.readFileSync(page, 'utf8')
    // 处理函数可能由页面直接 require 的本地工厂提供（如 services/rule-page.js 的 createRulePage 给的 reload / confirmOrdinaryDraft），一并算入。
    const deps = [...own.matchAll(/require\(\s*['"](\.[^'"]+)['"]\s*\)/g)].map(m => path.resolve(path.dirname(page), m[1]).replace(/(\.js)?$/, '.js')).filter(dep => fs.existsSync(dep))
    const code = [own, ...deps.map(dep => fs.readFileSync(dep, 'utf8'))].join('\n')
    for (const match of source.matchAll(/(?:bind|catch)(?:tap|input|change|columnchange|cancel|confirm|blur|focus)="([A-Za-z]\w*)"/g)) {
      assert(new RegExp('(?:async\\s+)?' + match[1] + '\\s*(?:\\(|:\\s*(?:async\\s+)?function\\s*\\()').test(code), file + ' missing handler ' + match[1])
    }
  }
}
for (const route of routes) {
  for (const extension of ['js', 'json', 'wxml', 'wxss']) assert(fs.existsSync(path.join(root, route + '.' + extension)), route + ' missing ' + extension)
}
for (const [extension, compiler] of [['wxml', 'wcc'], ['wxss', 'wcsc']]) {
  const executable = path.join(native, compiler)
  if (!fs.existsSync(executable)) { console.log('SKIP: native ' + compiler + ' not installed'); continue }
  for (const file of files.filter(file => file.endsWith('.' + extension))) {
    // wcsc 需要显式收到本地 import 文件，不能只传页面入口。
    const inputs = extension === 'wxss' ? cssInputs(file) : [file]
    const result = cp.spawnSync(executable, ['-o', '/tmp/farm-compiled-' + extension + '.js', ...inputs.map(input => path.relative(root, input))], { cwd: root, encoding: 'utf8' })
    assert.equal(result.status, 0, file + ': ' + result.stderr)
    if (extension === 'wxml') wxml++; else wxss++
  }
}
console.log(`PASS: ${js} JavaScript syntax, ${json} JSON, ${routes.length} routes, event handlers, ${wxml} WXML / ${wxss} WXSS native compiles`)
