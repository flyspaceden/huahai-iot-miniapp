// 保险预警的显示换算：只用接口白名单字段，状态文字只有四种、不带任何人名。
const { clock, duration } = require('../../services/alerts')
const { alertState } = require('../alert-state')

const blank = value => value === null || value === undefined || value === ''
const withUnit = (value, unit) => blank(value) ? '' : (String(value) + (unit ? ' ' + unit : ''))

const stateText = alert => alertState(alert).text
const toneOf = alert => alertState(alert).tone
const titleOf = alert => (alert.metric_name || '水质') + (alert.severity === 'CRITICAL' ? '严重预警' : '预警')
const whereOf = alert => [alert.organization_name, alert.station_name, alert.unit_name].filter(Boolean).join(' › ')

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
    title: titleOf(alert), where: whereOf(alert),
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
    points: series.filter(p => p && !blank(p.v)).map(p => Number(p.v)).filter(Number.isFinite),
  }
}

module.exports = { rowView, detailView, stateText }
