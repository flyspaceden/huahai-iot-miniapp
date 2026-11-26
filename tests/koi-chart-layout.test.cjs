// 锦鲤指标曲线的布局换算：y 轴范围、优秀区间、预警线、坐标刻度。
const test = require('node:test')
const assert = require('node:assert/strict')
const { chartLayout } = require('../miniprogram/components/koi-chart/layout')

const P = { l: 30, r: 8, t: 8, b: 20 }
const START = Date.parse('2026-11-25T00:00:00+08:00')
// 每半小时一个点。
const pts = values => values.map((v, i) => ({ t: new Date(START + i * 1800000).toISOString(), v }))
// 一段跨度的点：7d → 7 天内均匀 8 个点。
const span = text => {
  const ms = parseInt(text, 10) * 86400000
  return Array.from({ length: 8 }, (_, i) => ({ t: new Date(START + (ms * i) / 7).toISOString(), v: 6 + i * 0.1 }))
}
const BASE = { series: [], manualPoints: [], bands: [], alertLine: null, width: 300, height: 150, padding: P }

test('y 轴包住数据、优秀区间和预警线', () => {
  const l = chartLayout({ series: pts([6.8, 7.4, 8.4, 5.8]), manualPoints: [], bands: [{ level: 'GREAT', low: 8, high: null }],
    alertLine: { low: 5, high: null }, width: 300, height: 150, padding: { l: 30, r: 8, t: 8, b: 20 } })
  assert.ok(l.yMin < 5 && l.yMax > 8.4)
  assert.equal(l.line.length, 4)
  assert.equal(l.alertYs.length, 1)
  assert.ok(l.bandRect.h > 0)
})

test('没有任何数据返回 null', () => {
  assert.equal(chartLayout({ series: [], manualPoints: [], bands: [], alertLine: null, width: 300, height: 150, padding: P }), null)
})

test('只有手工点也能画', () => {
  const l = chartLayout({ series: [], manualPoints: pts([120, 110]), bands: [{ level: 'GREAT', low: 100, high: 200 }], alertLine: null, width: 300, height: 150, padding: P })
  assert.equal(l.dots.length, 2); assert.equal(l.line.length, 0)
})

test('跨度超过一天用日期做标签', () => {
  assert.match(chartLayout({ ...BASE, series: span('7d') }).xTicks[0].label, /^\d{2}\/\d{2}$/)
})

test('一天以内用时分做标签，刻度三个；点都落在绘图区里', () => {
  const l = chartLayout({ ...BASE, series: pts([6, 7, 8, 7, 6]) })
  assert.equal(l.xTicks.length, 3)
  assert.equal(l.xTicks[0].label, '00:00')
  assert.equal(l.xTicks[2].label, '02:00')
  for (const p of l.line) {
    assert.ok(p.x >= P.l && p.x <= 300 - P.r)
    assert.ok(p.y >= P.t && p.y <= 150 - P.b)
  }
  // 值越大越靠上。
  assert.ok(l.line[2].y < l.line[0].y)
  assert.ok(l.yTicks.length >= 2)
})

test('没有优秀区间时 bandRect 为 null；双边预警线两条', () => {
  const l = chartLayout({ ...BASE, series: pts([6, 7]), bands: [{ level: 'OK', low: 6, high: 8 }], alertLine: { low: 5, high: 9 } })
  assert.equal(l.bandRect, null)
  assert.equal(l.alertYs.length, 2)
})

test('空值、空串、非数字的读数直接丢掉，不当成 0 画', () => {
  const series = pts([7, null, 7.2, '', '  ', 'abc', undefined, '7.1'])
  const l = chartLayout({ ...BASE, series })
  assert.equal(l.line.length, 3)
  assert.ok(l.yMin > 6.9, 'yMin 不应被 0 拉低：' + l.yMin)
  // 全部无效：没有优秀区间/预警线时返回 null。
  assert.equal(chartLayout({ ...BASE, series: pts([null, '']) }), null)
})
