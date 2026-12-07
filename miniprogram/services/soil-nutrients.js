// 土壤养分（氮磷钾）化验值：把“最近一次化验”结构变成卡片要显示的内容。
// 只显示化验单里认出的数值；内容与后台保险大屏同名函数 nutrientView 一致。
const BASIS = '全国第二次土壤普查养分分级'
const EMPTY = '还没有化验数据'
const ORDER = [['N', '氮'], ['P', '磷'], ['K', '钾']]
const text = value => typeof value === 'string' && value.trim() ? value.trim() : ''
// 小色块：一、二级 ok，三级 plain，四到六级 warn，没有这一项 muted
function tone(grade) {
  if (grade === 1 || grade === 2) return 'ok'
  if (grade === 3) return 'plain'
  if (grade >= 4 && grade <= 6) return 'warn'
  return 'muted'
}
function emptyView() { return { available: false, dateText: '', institution: '', basisText: '', cells: [], lines: [], assetId: '', empty: EMPTY } }
function nutrientView(raw) {
  const value = raw && typeof raw === 'object' ? raw : {}
  const items = Array.isArray(value.items) ? value.items.filter(item => item && typeof item === 'object') : []
  if (value.available !== true || !items.length) return emptyView()
  const cells = [], lines = []
  for (const [code, element] of ORDER) {
    const item = items.find(row => row.code === code) || {}, valueText = text(item.value_text), grade = valueText && Number.isInteger(item.grade) ? item.grade : null
    cells.push({ code, element: text(item.element) || element, name: text(item.name), valueText: valueText || '未检', unit: valueText ? text(item.unit) : '', gradeLabel: grade ? text(item.grade_label) : '', tone: grade ? tone(grade) : 'muted' })
    if (valueText && text(item.hint)) lines.push(text(item.hint))
  }
  const sampledOn = text(value.sampled_on)
  return {
    available: true,
    dateText: sampledOn ? '采样日期 ' + sampledOn + (value.stale === true ? '（已超过一年）' : '') : '采样日期未填',
    institution: text(value.institution),
    basisText: '依据：' + BASIS,
    cells, lines,
    assetId: text(value.asset_id),
    empty: '',
  }
}
module.exports = { BASIS, EMPTY, tone, nutrientView }
