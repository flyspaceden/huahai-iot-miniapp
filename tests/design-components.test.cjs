// 设计底子：折线缩放与状态 pill 色调映射（纯函数，无需小程序运行时）。
const test = require('node:test')
const assert = require('node:assert/strict')
const { scalePoints } = require('../miniprogram/components/hh-sparkline/scale')
const { pillClass } = require('../miniprogram/components/hh-pill/tone')

test('sparkline scales points into box', () => {
  const { points, thresholdY } = scalePoints([1, 5, 3], 100, 40, 2, 4)
  assert.equal(points.length, 3)
  for (const p of points) { assert.ok(p.x >= 4 && p.x <= 96); assert.ok(p.y >= 4 && p.y <= 36) }
  assert.equal(points[0].x, 4); assert.equal(points[2].x, 96)
  assert.ok(points[1].y < points[0].y) // 大值在上
  assert.ok(thresholdY > 4 && thresholdY < 36)
  assert.equal(scalePoints([], 100, 40).points.length, 0)
  assert.equal(scalePoints([3, 3], 100, 40).points.length, 2) // 平线不除零
})

test('pill maps tone to class', () => {
  assert.equal(pillClass('crit'), 'pill-crit')
  assert.equal(pillClass('warn'), 'pill-warn')
  assert.equal(pillClass('ok'), 'pill-ok')
  assert.equal(pillClass('x'), 'pill-muted')
})

test('pill and empty components share app.wxss styles', () => {
  const fs = require('node:fs')
  for (const c of ['hh-pill', 'hh-empty']) {
    const j = JSON.parse(fs.readFileSync(`${__dirname}/../miniprogram/components/${c}/index.json`, 'utf8'))
    assert.equal(j.styleIsolation, 'apply-shared')
  }
})

test('pill tap shows full text only when long', () => {
  let def
  global.Component = d => { def = d }
  delete require.cache[require.resolve('../miniprogram/components/hh-pill/index.js')]
  require('../miniprogram/components/hh-pill/index.js')
  const toasts = []
  global.wx = { showToast: o => toasts.push(o) }
  def.methods.onTap.call({ data: { text: '短文字' } })
  assert.equal(toasts.length, 0)
  const long = '这是一个很长很长的状态文字'
  def.methods.onTap.call({ data: { text: long } })
  assert.deepEqual(toasts, [{ title: long, icon: 'none' }])
})

test('accent contrast: white on --accent-strong >= 4.5, white on --accent < 4.5', () => {
  const lum = hex => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
  const css = require('node:fs').readFileSync(`${__dirname}/../miniprogram/app.wxss`, 'utf8')
  const tok = n => css.match(new RegExp(`--${n}:(#[0-9A-Fa-f]{6})`))[1]
  assert.ok(ratio('#FFFFFF', tok('accent-strong')) >= 4.5)
  assert.ok(ratio('#FFFFFF', tok('accent-deep')) >= 4.5)
  assert.ok(ratio('#FFFFFF', tok('accent')) < 4.5) // 主色只用于边框/指示，不承载白字
  assert.ok(ratio(tok('accent-strong'), tok('accent-weak')) >= 4.5)
  assert.ok(ratio('#FFFFFF', tok('warn-strong')) >= 4.5) // 警示色白字/白底文字
  assert.ok(ratio(tok('warn-strong'), '#FFFFFF') >= 4.5)
})

test('sparkline/empty use design tokens instead of literal colours', () => {
  const fs = require('node:fs')
  const dir = `${__dirname}/../miniprogram`
  const css = fs.readFileSync(`${dir}/app.wxss`, 'utf8')
  const tokens = require('../miniprogram/styles/tokens')
  for (const [name, value] of Object.entries(tokens)) {
    const m = css.match(new RegExp(`--${name}:(#[0-9A-Fa-f]{6})`))
    assert.ok(m, `app.wxss 缺少令牌 --${name}`)
    assert.equal(value.toUpperCase(), m[1].toUpperCase(), `styles/tokens.js 的 ${name} 与 app.wxss 不一致`)
  }
  const hex = /#[0-9A-Fa-f]{3,8}\b/
  assert.doesNotMatch(fs.readFileSync(`${dir}/components/hh-empty/index.wxss`, 'utf8'), hex)
  assert.doesNotMatch(fs.readFileSync(`${dir}/components/hh-sparkline/index.js`, 'utf8'), hex)
  assert.doesNotMatch(fs.readFileSync(`${dir}/components/hh-sparkline/index.wxss`, 'utf8'), hex)
})

// 递归列出小程序里某类文件（跳过 node_modules）。
function walk(dir, ext, out = []) {
  const fs = require('node:fs'), p = require('node:path')
  for (const name of fs.readdirSync(dir)) {
    if (name === 'node_modules') continue
    const full = p.join(dir, name), stat = fs.statSync(full)
    if (stat.isDirectory()) walk(full, ext, out)
    else if (full.endsWith(ext)) out.push(full)
  }
  return out
}

test('.btn: no duplicated primary rule; non-button .btn uses is-disabled, never disabled attribute', () => {
  const fs = require('node:fs')
  const root = `${__dirname}/../miniprogram`
  const css = fs.readFileSync(`${root}/app.wxss`, 'utf8')
  assert.doesNotMatch(css, /\.btn\.btn-primary/, '.btn 已是主按钮，不要再写 .btn.btn-primary')
  assert.match(css, /\.btn\.is-disabled\{[^}]*pointer-events:none/)
  assert.match(css, /\.btn\[disabled\],\.btn\.is-disabled\{opacity/)
  // 幽灵按钮的按下反馈必须写在幽灵底色之后，否则被覆盖
  assert.ok(css.indexOf('.btn.btn-ghost:active') > css.indexOf('.btn.btn-ghost{'))
  for (const file of walk(root, '.wxml')) {
    const src = fs.readFileSync(file, 'utf8')
    for (const tag of src.match(/<(view|text|label|navigator)\b[^>]*>/g) || []) {
      if (!/class="[^"]*\bbtn\b/.test(tag)) continue
      assert.doesNotMatch(tag, /\sdisabled=/, `${file}: view 上的 disabled 无效，改用 is-disabled 类：${tag}`)
    }
  }
})
