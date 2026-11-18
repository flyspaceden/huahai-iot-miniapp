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
