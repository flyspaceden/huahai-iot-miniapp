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

test('塘口和地块：选项带类型、归属标签按关联单元类型、养殖报告只算塘口', () => {
  assert.equal(c.unitOptionLabel({ unit_type: 'FIELD', base_name: '东平', name: '荔枝一区' }), '地块 · 东平 / 荔枝一区')
  assert.equal(c.unitOptionLabel({ unit_type: 'POND', base_name: '东平', name: '1 号塘' }), '塘口 · 东平 / 1 号塘')
  const units = [{ unit_id: 'p', unit_type: 'POND' }, { unit_id: 'f', unit_type: 'FIELD' }, { unit_id: 'x' }]
  assert.equal(c.unitScopeLabel(['f'], units, '本塘'), '地块')
  assert.equal(c.unitScopeLabel(['p', 'f'], units, '本塘'), '塘口和地块')
  assert.equal(c.unitScopeLabel(['p'], units, '本塘'), '本塘')
  assert.equal(c.unitScopeLabel(['f', 'x'], units, '本塘'), '本塘', '有不知道类型的单元时保持原文字')
  assert.equal(c.unitScopeLabel([], units, '塘', '塘口或地块'), '塘口或地块', '还没选')
  assert.deepEqual([{ unit_type: 'POND' }, { unit_type: 'FIELD' }, {}].map(c.isPond), [true, false, true])
})
