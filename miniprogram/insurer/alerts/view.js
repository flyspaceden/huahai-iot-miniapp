// 保险预警的显示换算：只用接口白名单字段，状态文字只有四种、不带任何人名。
const { clock, duration } = require('../../services/alerts')
const { alertState, sideOf } = require('../alert-state')

const blank = value => value === null || value === undefined || value === ''
const withUnit = (value, unit) => blank(value) ? '' : (String(value) + (unit ? ' ' + unit : ''))

const stateText = alert => alertState(alert).text
const toneOf = alert => alertState(alert).tone
// 基地天气预警（第 4 期）：接口给 place“某某基地（全基地）”，其余预警 place 为 null。
const isWeather = alert => sideOf(alert) === 'WEATHER'
const severe = alert => alert.severity === 'CRITICAL' ? '严重预警' : '预警'
// 标题：塘口水质、地块土壤按指标名（“溶解氧严重预警”“土壤湿度预警”）；天气按灾害（“暴雨预警”“暴雨严重预警”）。
const titleOf = alert => isWeather(alert)
  ? String(alert.title || '天气预警').replace(/预警$/, '') + severe(alert)
  : (alert.metric_name || '水质') + severe(alert)
// 位置：天气预警写到“某某基地（全基地）”，不挂某块地；其余写到塘或地块。
const whereOf = alert => isWeather(alert)
  ? [alert.organization_name, alert.place].filter(Boolean).join(' › ')
  : [alert.organization_name, alert.station_name, alert.unit_name].filter(Boolean).join(' › ')
// 详情里“位置”那一行的名字：地块的土壤预警不写“塘”。
const placeLabel = alert => ({ WEATHER: '范围', FIELD: '所在地块', POND: '所在塘' })[sideOf(alert)]

function rowView(alert, now = Date.now()) {
  const lasting = duration(alert.duration_minutes)
  let whenText
  if (alert.condition === 'ACTIVE') whenText = [clock(alert.opened_at, now) && clock(alert.opened_at, now) + ' 开始', lasting && '已持续 ' + lasting].filter(Boolean).join(' · ')
  else if (alert.condition === 'RECOVERED') whenText = [clock(alert.recovered_at, now) && clock(alert.recovered_at, now) + ' 已恢复', lasting && '共 ' + lasting].filter(Boolean).join(' · ')
  else whenText = ['已结束', lasting && '共 ' + lasting].filter(Boolean).join(' · ')
  return {
    alertId: alert.alert_id, unitId: alert.unit_id,
    title: titleOf(alert), where: whereOf(alert),
    valueText: withUnit(alert.last_value, alert.unit),
    stateText: stateText(alert), tone: toneOf(alert), whenText,
  }
}

function detailView(alert, now = Date.now()) {
  const series = Array.isArray(alert.series) ? alert.series : []
  return {
    title: titleOf(alert), where: whereOf(alert), placeLabel: placeLabel(alert),
    stateText: stateText(alert), tone: toneOf(alert),
    openedText: clock(alert.opened_at, now),
    recoveredText: alert.condition === 'RECOVERED' ? clock(alert.recovered_at, now) : '',
    durationText: duration(alert.duration_minutes),
    // 已结束的预警写“最后数值”，进行中写“当前值”
    lastLabel: alert.condition === 'ACTIVE' ? '当前值' : '最后数值',
    lastText: withUnit(alert.last_value, alert.unit),
    // peak_value 是最严重时的数值（溶解氧等偏低类指标是最低值）；接口不给指标方向，统一写“极值”
    peakLabel: '极值',
    peakText: withUnit(alert.peak_value, alert.unit),
    // 天气预警不画曲线（接口本来也不给）
    points: isWeather(alert) ? [] : series.filter(p => p && !blank(p.v)).map(p => Number(p.v)).filter(Number.isFinite),
  }
}

// ———— 本机筛选：每条属于哪个基地、多严重、哪一类 ————
const KINDS = { POND: '塘口水质', FIELD: '地块土壤', WEATHER: '天气' }
const SEVERITY = { CRITICAL: '严重', WARNING: '一般' }
const stationOf = alert => [alert.organization_name, alert.station_name].filter(Boolean).join(' › ')
const severityOf = alert => alert.severity === 'CRITICAL' ? 'CRITICAL' : 'WARNING'
const kindOf = sideOf
// 只列眼前这些预警里有的；只有一种、又没在用时不摆这组
function optionsOf(rows, chosen = {}) {
  const group = (key, of, label) => {
    const found = new Map()
    rows.forEach(row => { const value = of(row); if (value && !found.has(value)) found.set(value, label(value, row)) })
    return found.size > 1 || chosen[key] ? Array.from(found, ([value, text]) => ({ value, label: text })) : []
  }
  return {
    station: group('station', stationOf, value => value),
    unit: group('unit', row => isWeather(row) ? '' : row.unit_id, (_, row) => [row.unit_name || '塘', row.station_name].filter(Boolean).join(' · ')),
    severity: group('severity', severityOf, value => SEVERITY[value]),
    kind: group('kind', kindOf, value => KINDS[value]),
  }
}

module.exports = { rowView, detailView, stateText, isWeather, stationOf, severityOf, kindOf, optionsOf }
