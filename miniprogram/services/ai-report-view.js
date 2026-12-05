// 养殖公司“报告”页里的 AI 分析报告：把接口结果整理成按基地分组的列表
// 接口：GET /organizations/{org}/ai-reports → {enabled, can_download, items:[...]}
const clock = require('./record-time')
const object = value => !!value && typeof value === 'object' && !Array.isArray(value)
const text = value => typeof value === 'string' && value.trim().length > 0
const someId = value => text(value) && value.length <= 128 && !/[\s/?#]/.test(value)
const DISABLED = Object.freeze({ enabled: false, canDownload: false, groups: [], empty: false })
const invalid = () => Object.assign(new Error('AI 分析报告未完整读取，请重新读取'), { reason_code: 'AI_REPORT_INVALID' })

// 生成时间：按北京时间显示到分钟；读不出就不显示
function generatedLabel(value) {
  if (!text(value)) return ''
  const result = clock.inspect(value, 'Asia/Shanghai')
  return result && result.date && result.time ? result.date + ' ' + result.time : ''
}
function row(item) {
  if (!object(item) || !someId(item.report_id) || !someId(item.asset_id) || !text(item.station_name) || !text(item.title) || !text(item.period_label) || !Number.isSafeInteger(item.version) || item.version < 1 || item.station_id !== undefined && item.station_id !== null && !someId(item.station_id) || item.report_no !== undefined && item.report_no !== null && typeof item.report_no !== 'string') throw invalid()
  const generated = generatedLabel(item.generated_at)
  return {
    reportId: item.report_id, assetId: item.asset_id, title: item.title, periodLabel: item.period_label,
    meta: [item.report_no ? '编号 ' + item.report_no : '', '第' + item.version + '版', generated ? generated + ' 生成' : ''].filter(Boolean).join(' · '),
    stationKey: item.station_id || item.station_name, stationName: item.station_name, version: item.version, generatedAt: text(item.generated_at) ? item.generated_at : ''
  }
}
// 同一基地、同一期只留一份（版本高的、生成晚的优先），列表里不出现任何多份的痕迹
function newer(a, b) { return a.version !== b.version ? a.version > b.version : Date.parse(a.generatedAt || 0) > Date.parse(b.generatedAt || 0) }
function aiReportView(raw) {
  if (!object(raw) || raw.enabled !== true) return { ...DISABLED, groups: [] }
  if (!Array.isArray(raw.items)) throw invalid()
  const groups = [], byStation = new Map()
  for (const item of raw.items.map(row)) {
    let group = byStation.get(item.stationKey)
    if (!group) { group = { key: item.stationKey, title: item.stationName, rows: [] }; byStation.set(item.stationKey, group); groups.push(group) }
    const index = group.rows.findIndex(old => old.title === item.title && old.periodLabel === item.periodLabel)
    if (index < 0) group.rows.push(item)
    else if (newer(item, group.rows[index])) group.rows[index] = item
  }
  const clean = groups.map(group => ({ key: group.key, title: group.title, rows: group.rows.map(({ reportId, assetId, title, periodLabel, meta }) => ({ reportId, assetId, title, periodLabel, meta })) }))
  return { enabled: true, canDownload: raw.can_download === true, groups: clean, empty: clean.length === 0 }
}
// 页面点“查看/下载”时，只认列表里已有的文件编号
function findAsset(view, assetId) {
  if (!view || !Array.isArray(view.groups) || !someId(assetId)) return null
  for (const group of view.groups) for (const item of group.rows) if (item.assetId === assetId) return item
  return null
}
module.exports = { aiReportView, findAsset, generatedLabel }
