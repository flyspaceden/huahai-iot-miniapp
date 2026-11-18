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
