// AI 分析报告：列表整理（按基地分组、同期只留一份、文字里不出现“保险公司”）
const assert = require('node:assert/strict'), test = require('node:test')
const { aiReportView, findAsset } = require('../miniprogram/services/ai-report-view')
const item = (extra = {}) => ({ report_id: 'r1', asset_id: 'a1', station_id: 's1', station_name: '示例基地', title: '承保基地月度AI分析报告', period_label: '2026-11-17 至 2026-12-16（保险期第 1 个月）', report_no: 'AIC-M01-20261117-77B2D0', version: 1, generated_at: '2026-12-17T06:00:05+08:00', ...extra })

test('没开通时没有这一组', () => {
  const v = aiReportView({ enabled: false, can_download: false, items: [] })
  assert.equal(v.enabled, false); assert.deepEqual(v.groups, [])
  for (const raw of [null, undefined, {}, { enabled: 'true', items: [item()] }]) assert.equal(aiReportView(raw).enabled, false)
})

test('开通后按基地分组，文字里没有“保险”', () => {
  const v = aiReportView({ enabled: true, can_download: true, items: [item()] })
  assert.equal(v.groups[0].title, '示例基地')
  assert.ok(!JSON.stringify(v).includes('保险公司'))
  assert.equal(v.canDownload, true); assert.equal(v.empty, false)
  assert.deepEqual(v.groups[0].rows[0], { reportId: 'r1', assetId: 'a1', title: '承保基地月度AI分析报告', periodLabel: '2026-11-17 至 2026-12-16（保险期第 1 个月）', meta: '编号 AIC-M01-20261117-77B2D0 · 第1版 · 2026-12-17 06:00 生成' })
})

test('多个基地分开；同一基地同一期只留一份（版本高的）', () => {
  const v = aiReportView({ enabled: true, can_download: false, items: [
    item({ report_id: 'r1', asset_id: 'a1', version: 1 }),
    item({ report_id: 'r2', asset_id: 'a2', version: 2 }),
    item({ report_id: 'r3', asset_id: 'a3', station_id: 's2', station_name: '第二基地' }),
    item({ report_id: 'r4', asset_id: 'a4', period_label: '2026-12-17 至 2027-01-16（保险期第 2 个月）' })
  ] })
  assert.deepEqual(v.groups.map(g => [g.title, g.rows.map(r => r.reportId)]), [['示例基地', ['r2', 'r4']], ['第二基地', ['r3']]])
  assert.equal(v.canDownload, false)
  assert.equal(findAsset(v, 'a2').reportId, 'r2'); assert.equal(findAsset(v, 'a1'), null, '被替下的那份不能再打开')
})

test('开通但没有报告：空状态；数据不完整：报错', () => {
  assert.deepEqual(aiReportView({ enabled: true, can_download: true, items: [] }), { enabled: true, canDownload: true, groups: [], empty: true })
  assert.throws(() => aiReportView({ enabled: true, can_download: true, items: [item({ asset_id: '' })] }), /未完整读取/)
  assert.throws(() => aiReportView({ enabled: true, can_download: true }), /未完整读取/)
})

test('生成时间按北京时间显示：后端给 Z 也对', () => {
  const v = aiReportView({ enabled: true, can_download: false, items: [item({ generated_at: '2026-12-16T22:00:05Z' })] })
  assert.match(v.groups[0].rows[0].meta, /2026-12-17 06:00 生成$/)
  assert.equal(aiReportView({ enabled: true, can_download: false, items: [item({ generated_at: '不是时间' })] }).groups[0].rows[0].meta, '编号 AIC-M01-20261117-77B2D0 · 第1版')
})
