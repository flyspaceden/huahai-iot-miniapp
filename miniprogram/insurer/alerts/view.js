// 保险预警的显示换算：只用接口白名单字段，状态文字只有四种、不带任何人名。
const { clock, duration } = require('../../services/alerts')

const blank = value => value === null || value === undefined || value === ''
const withUnit = (value, unit) => blank(value) ? '' : (String(value) + (unit ? ' ' + unit : ''))

function stateText(alert) {
  if (alert.condition === 'ACTIVE') return alert.handling && alert.handling !== 'NONE' ? '养殖方处理中' : '进行中'
  return alert.condition === 'RECOVERED' ? '已恢复' : '已结束'
}
function toneOf(alert) {
  if (alert.condition === 'ACTIVE') return alert.severity === 'CRITICAL' ? 'crit' : 'warn'
  return alert.condition === 'RECOVERED' ? 'ok' : 'muted'
}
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
    lastText: withUnit(alert.last_value, alert.unit),
    peakText: withUnit(alert.peak_value, alert.unit),
    points: series.filter(p => p && !blank(p.v)).map(p => Number(p.v)).filter(Number.isFinite),
  }
}

module.exports = { rowView, detailView, stateText }
