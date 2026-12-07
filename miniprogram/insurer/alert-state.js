// 保险端预警状态的唯一换算（塘详情、预警列表和详情共用，shared.js 也导出它）。
// 只有四种文字，不出现处理人或处理过程；已结束的预警不按严重程度上色（已恢复 ok、已关闭 muted）。
// 不依赖 services/farm，页面的显示换算文件（view.js）可以直接引用。
// 保险接口不给 kind：按 place / unit_name / title 判断是哪一类预警（第 4 期）。
// 有 place 且没挂单元名 → 基地天气（WEATHER）；标题以“土壤”开头 → 地块土壤（FIELD）；其余 → 塘口水质（POND）。
function sideOf(alert) {
  const a = alert || {}
  if (a.place && !a.unit_name) return 'WEATHER'
  if (/^土壤/.test(String(a.title || ''))) return 'FIELD'
  return 'POND'
}
// “处理中”按种类写：塘口“养殖方处理中”、地块“种植方处理中”、天气只写“处理中”。
const HANDLING_TEXT = { POND: '养殖方处理中', FIELD: '种植方处理中', WEATHER: '处理中' }

function alertState(alert) {
  const a = alert || {}
  if (a.condition === 'ACTIVE') {
    return {
      text: a.handling && a.handling !== 'NONE' ? HANDLING_TEXT[sideOf(a)] : '进行中',
      tone: a.severity === 'CRITICAL' ? 'crit' : 'warn',
    }
  }
  return a.condition === 'RECOVERED' ? { text: '已恢复', tone: 'ok' } : { text: '已结束', tone: 'muted' }
}

module.exports = { alertState, sideOf }
