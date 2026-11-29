// 资料分类：文件名猜分类、默认标题、过期判定（与后台同义）
const assert = require('node:assert/strict'), test = require('node:test')
const c = require('../miniprogram/services/lab-category')

test('按文件名猜分类：先资质后检测，都不中为其他', () => {
  assert.equal(c.guessCategory('营业执照.pdf'), 'QUALIFICATION')
  assert.equal(c.guessCategory('2026水质检测报告.pdf'), 'LAB_REPORT')
  assert.equal(c.guessCategory('资质荣誉.pdf'), 'QUALIFICATION')
  assert.equal(c.guessCategory('合同.pdf'), 'OTHER')
  assert.equal(c.guessCategory(''), 'OTHER')
})

test('默认标题去掉最后一个扩展名', () => {
  assert.equal(c.titleFromFilename('资质荣誉.pdf'), '资质荣誉')
  assert.equal(c.titleFromFilename('a.b.pdf'), 'a.b')
  assert.equal(c.titleFromFilename('无扩展名'), '无扩展名')
})

test('过期：晚于有效期当天才算过期；旧资料默认检测报告+本塘', () => {
  assert.equal(c.isExpired('2026-11-28', '2026-11-29'), true)
  assert.equal(c.isExpired('2026-11-29', '2026-11-29'), false)
  assert.equal(c.isExpired(null, '2026-11-29'), false)
  assert.equal(c.shanghaiToday(Date.parse('2026-11-28T16:30:00Z')), '2026-11-29')
  assert.equal(c.categoryOf(undefined), 'LAB_REPORT'); assert.equal(c.scopeOf(null), 'UNIT')
})
