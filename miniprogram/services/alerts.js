// 新版预警（/alerts、/units/{塘}/alert-items|alert-recipients、/alert-test、/me/alert-channels）的读写与显示换算。
// 页面只拿这里换算好的文字；数值保持后端给的字符串，不做四舍五入。
const MEASURES = [
  { code: 'AERATOR_ON', label: '开增氧机' },
  { code: 'WATER_CHANGE', label: '换水' },
  { code: 'STOP_FEED', label: '停止投喂' },
  { code: 'REDUCE_FEED', label: '减少投喂' },
  { code: 'MEDICATE', label: '用药' },
  { code: 'DEVICE_REPAIR', label: '设备检修' },
  { code: 'FALSE_ALARM', label: '误报' },
  { code: 'OTHER', label: '其他' },
]
const MEASURE_LABELS = MEASURES.reduce((all, m) => { all[m.code] = m.label; return all }, {})
const CHANNEL_LABELS = { MINIAPP: '小程序', WECHAT_OA: '服务号', SMS: '短信' }
const SOURCE_LABELS = { RESPONSIBLE: '塘负责人', MANUAL: '手动添加', MANAGER: '公司负责人' }
const NUMBER = /^-?(?:0|[1-9]\d{0,17})(?:\.\d{1,12})?$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const pad = n => String(n).padStart(2, '0')
// 北京时间：今天只显示时分，其余加月日。
function clock(value, now = Date.now()) {
  const t = Date.parse(value)
  if (!Number.isFinite(t)) return ''
  const d = new Date(t + 8 * 3600000), today = new Date(now + 8 * 3600000)
  const hm = pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes())
  const sameDay = d.getUTCFullYear() === today.getUTCFullYear() && d.getUTCMonth() === today.getUTCMonth() && d.getUTCDate() === today.getUTCDate()
  return sameDay ? hm : (d.getUTCMonth() + 1) + '月' + d.getUTCDate() + '日 ' + hm
}
function duration(minutes) {
  if (!Number.isFinite(minutes) || minutes < 0) return ''
  if (minutes < 60) return minutes + ' 分钟'
  if (minutes < 1440) return Math.floor(minutes / 60) + ' 小时' + (minutes % 60 ? ' ' + (minutes % 60) + ' 分钟' : '')
  const hours = Math.floor((minutes % 1440) / 60)
  return Math.floor(minutes / 1440) + ' 天' + (hours ? ' ' + hours + ' 小时' : '')
}

function pondName(row) {
  if (row.unit_name) return row.unit_name
  if (row.unit_code) return /塘$/.test(row.unit_code) ? row.unit_code : row.unit_code + '号塘'
  return row.kind === 'DEVICE' ? '网关' : '塘口待核对'
}
function stateText(row) {
  return ({
    OPEN: '进行中',
    CLAIMED: (row.claimed_by_name || '有人') + '处理中',
    HANDLED: '已处理·观察中',
    RECOVERED: '已恢复',
    AUTO_RECOVERED: '自动恢复·无人处理',
    CLOSED: '已关闭',
  })[row.display_state] || '状态待核对'
}
function rowView(row, now = Date.now()) {
  const ended = row.condition !== 'ACTIVE', pond = pondName(row)
  const severityText = row.severity === 'CRITICAL' ? '严重' : '预警'
  const state = stateText(row), lasting = duration(row.duration_minutes)
  const tone = ended ? (row.condition === 'RECOVERED' ? 'ok' : 'muted') : row.severity === 'CRITICAL' ? 'crit' : 'warn'
  let whenText
  if (!ended) whenText = lasting ? '已持续 ' + lasting : '刚刚开始'
  else if (row.condition === 'RECOVERED') whenText = (clock(row.recovered_at, now) || '') + ' 已恢复' + (lasting ? ' · 共 ' + lasting : '')
  else whenText = '已关闭' + (lasting ? ' · 共 ' + lasting : '')
  return {
    ...row,
    pondText: pond,
    placeText: [row.station_name, pond].filter(Boolean).join(' · '),
    titleText: pond + ' · ' + (row.metric_name || '预警'),
    valueText: row.last_value === null || row.last_value === undefined ? '' : String(row.last_value),
    unitText: row.unit || '',
    severityText,
    stateText: state,
    pillText: ended ? state : severityText + ' · ' + state,
    tone,
    whenText: whenText.trim(),
    openedText: clock(row.opened_at, now),
    ended,
    canClaim: row.condition === 'ACTIVE' && row.handling === 'NONE',
    primaryText: row.condition === 'ACTIVE' && row.handling === 'NONE' ? '我来处理' : '查看',
  }
}

// 时间线：服务端每发一条通知写一条日志，连续的“已通知”合并成一行，避免刷屏。
function logText(log) {
  const who = log.actor_name || ''
  const measures = (log.measures || []).map(code => MEASURE_LABELS[code] || code).join('、')
  switch (log.kind) {
    case 'OPENED': return log.note || ((log.payload || {}).severity === 'CRITICAL' ? '开始严重预警' : '开始预警') + ((log.payload || {}).threshold_text ? '：' + log.payload.threshold_text : '')
    case 'ESCALATED': return log.note || '升级为严重预警' + ((log.payload || {}).threshold_text ? '：' + log.payload.threshold_text : '')
    case 'NOTIFY_FAILED': return '通知失败：' + (log.note || '原因未知')
    case 'CLAIMED': return log.note || (who ? who + ' 认领处理' : '已认领处理')
    case 'HANDLED': return (who ? who + ' ' : '') + '已处理' + (measures ? '：' + measures : '') + (log.note ? '。' + log.note : '')
    case 'NOTE': return (who ? who + '：' : '备注：') + (log.note || '')
    case 'RECOVERED': return log.note || '数值恢复正常'
    case 'RULE_CHANGED': return log.note || '因修改提醒设置关闭'
    case 'CLOSED': return log.note || '预警已关闭'
    default: return log.note || '记录'
  }
}
function timeline(logs = [], now = Date.now()) {
  const out = []
  for (const log of logs) {
    const time = clock(log.at, now)
    const last = out[out.length - 1]
    if (log.kind === 'NOTIFIED') {
      const who = log.note || '已通知'
      if (last && last.kind === 'NOTIFIED' && last.time === time) { last.names.push(who); last.text = '已通知 ' + last.names.join('、'); continue }
      out.push({ key: String(log.log_id || out.length), kind: 'NOTIFIED', time, names: [who], text: '已通知 ' + who, tone: '' })
      continue
    }
    out.push({ key: String(log.log_id || out.length), kind: log.kind, time, text: logText(log), tone: log.kind === 'NOTIFY_FAILED' || log.kind === 'ESCALATED' ? 'crit' : log.kind === 'RECOVERED' ? 'ok' : '' })
  }
  return out.map(({ names, ...rest }) => rest)
}
function detailView(data, now = Date.now()) {
  const view = rowView(data, now)
  const points = (data.series || []).map(p => Number(p.v)).filter(v => Number.isFinite(v))
  const handled = (data.logs || []).filter(l => l.kind === 'HANDLED').pop()
  return {
    ...view,
    seriesPoints: points,
    seriesText: points.length ? '近 2 小时 · ' + points.length + ' 个读数' : '近 2 小时暂无可用读数',
    timeline: timeline(data.logs, now),
    noChannelLines: (data.no_channel_users || []).filter(Boolean).map(name => name + '：没有可用通知方式'),
    suggestion: data.suggestion || '',
    handledText: handled ? (handled.measures || []).map(code => MEASURE_LABELS[code] || code).join('、') : '',
    actionText: view.condition !== 'ACTIVE' ? '' : view.handling === 'NONE' ? '我来处理' : view.handling === 'CLAIMED' ? '填写处理措施' : '补充处理措施',
  }
}

// ---------------------------------------------------------------- 本塘提醒
const text = v => (v === null || v === undefined ? '' : String(v))
function probeText(item) {
  const name = item.name || '指标'
  if (item.probe_state === 'UNBOUND') return '本塘' + name + '探头未绑定'
  if (item.probe_state === 'NO_DATA') return '本塘' + name + '没有收到可用数据'
  if (item.probe_state === 'OK') return item.last_value === null || item.last_value === undefined ? '探头正常' : '最新 ' + item.last_value + (item.unit ? ' ' + item.unit : '')
  return ''
}
function itemView(item) {
  return {
    metric_code: item.metric_code, name: item.name || '指标 ' + item.metric_code, unit: item.unit || '',
    enabled: !!item.enabled, configured: !!item.configured,
    warn_low: text(item.warn_low), warn_high: text(item.warn_high), crit_low: text(item.crit_low), crit_high: text(item.crit_high),
    sustain_minutes: text(item.sustain_minutes),
    probe_state: item.probe_state || '', probeText: probeText(item), probeWarn: item.probe_state === 'UNBOUND' || item.probe_state === 'NO_DATA',
  }
}
function recipientView(r) {
  const c = r.channels || {}
  const remaining = Number.isInteger(c.miniapp_remaining) ? '小程序还能收 ' + c.miniapp_remaining + ' 条' : '小程序次数未知'
  return {
    user_id: r.user_id, name: r.name || '未命名成员', source: r.source, sourceText: SOURCE_LABELS[r.source] || '接收人',
    manual: r.source === 'MANUAL',
    channelText: [remaining, c.oa_bound ? '服务号已绑定' : '服务号未绑定', c.sms ? '可收短信' : '不能收短信'].join(' · '),
  }
}
function settingsView(data) {
  return {
    version: Number.isInteger(data.version) ? data.version : 0,
    recipientsVersion: Number.isInteger(data.recipients_version) ? data.recipients_version : 0,
    recipientsFallback: data.recipients_fallback === true,
    items: (data.items || []).map(itemView),
    recipients: (data.recipients || []).map(recipientView),
  }
}
// 只提交“开着的”或“已经配置过的”指标；没配置也没开的不进列表（保存的列表就是这口塘的全部提醒项）。
function itemsPayload(items) {
  const chosen = items.filter(item => item.enabled || item.configured)
  if (!chosen.length) throw new Error('请至少开启一项提醒')
  return chosen.map(item => {
    const level = (field, label) => {
      const value = String(item[field] || '').trim()
      if (!value) return null
      if (!NUMBER.test(value)) throw new Error(item.name + label + '请填数字')
      return value
    }
    const sustain = String(item.sustain_minutes || '').trim()
    if (!/^\d{1,3}$/.test(sustain) || Number(sustain) < 1 || Number(sustain) > 240) throw new Error(item.name + '持续时间请填 1–240 分钟')
    const out = { metric_code: item.metric_code, enabled: !!item.enabled, warn_low: level('warn_low', '预警下限'), warn_high: level('warn_high', '预警上限'), crit_low: level('crit_low', '严重下限'), crit_high: level('crit_high', '严重上限'), sustain_minutes: Number(sustain) }
    if (out.warn_low === null && out.warn_high === null) throw new Error(item.name + '请至少填一条预警线')
    return out
  })
}
function channelsView(value) {
  const m = (value && value.miniapp) || {}, oa = (value && value.oa) || {}, sms = (value && value.sms) || {}
  return {
    remainingText: m.configured === false ? '微信提醒尚未开通' : '还能收 ' + (Number.isInteger(m.remaining) ? m.remaining : 0) + ' 条提醒',
    remainingLow: m.configured !== false && !(m.remaining > 0),
    oaText: oa.configured ? (oa.bound ? '服务号已绑定' : '服务号未绑定') : '服务号未开通',
    smsText: sms.configured ? (sms.phone_verified ? '可收短信' : '手机号未验证，不能收短信') : '短信未开通',
  }
}
function testResultsView(results) {
  return (results || []).map(r => ({
    channel: r.channel, label: CHANNEL_LABELS[r.channel] || r.channel,
    text: ({ SENT: '已送达', FAILED: '失败', SKIPPED: '未发送', NOT_CONFIGURED: '未开通' })[r.status] || '结果未知',
    reason: r.reason || '', tone: r.status === 'SENT' ? 'ok' : r.status === 'FAILED' ? 'crit' : 'muted',
  }))
}

// ---------------------------------------------------------------- 接口
const enc = encodeURIComponent
const api = {
  list: (f, status, { unit_id, cursor, limit } = {}) => f.api.get('/alerts' + f.query({ status, unit_id, cursor, limit })),
  detail: (f, id) => f.api.get('/alerts/' + enc(id)),
  claim: (f, id, body) => f.api.post('/alerts/' + enc(id) + '/claim', body),
  handle: (f, id, body) => f.api.post('/alerts/' + enc(id) + '/handle', body),
  note: (f, id, body) => f.api.post('/alerts/' + enc(id) + '/notes', body),
  settings: (f, unit) => f.api.get('/units/' + enc(unit) + '/alert-items'),
  saveItems: (f, unit, body) => f.api.request('/units/' + enc(unit) + '/alert-items', { method: 'PUT', data: body }),
  saveRecipients: (f, unit, body) => f.api.request('/units/' + enc(unit) + '/alert-recipients', { method: 'PUT', data: body }),
  overview: f => f.api.get('/alert-settings'),
  channels: f => f.api.get('/me/alert-channels'),
  test: (f, body) => f.api.post('/alert-test', body),
}

// 按钮点击时顺带请求微信订阅授权；任何异常都吞掉，绝不影响点击本来要做的事。
// 返回的 Promise 只在需要刷新“还能收 N 条”时使用，永不 reject；主操作不要等它。
function collectGrant(f) {
  try {
    if (!f || !f.alerts || typeof f.alerts.collectGrant !== 'function') return Promise.resolve(null)
    return Promise.resolve(f.alerts.collectGrant()).catch(() => null)
  } catch (_) { return Promise.resolve(null) /* 攒次数失败不打断主操作 */ }
}
// 点读数 / 点塘的预警角标：有预警查看权限时去本塘预警（点读数去本塘提醒，可看各指标最新值）。
function monitorUrl(f, detail = {}) {
  const permissions = f.permissions ? f.permissions() : {}
  if (!permissions['iot.alerts.read'] || !detail.unit_id) return ''
  return (detail.channel_id ? '/pages/alerts/pond/index' : '/pages/alerts/index') + f.query({ unit_id: detail.unit_id })
}
function openMonitor(f, detail = {}) {
  const url = monitorUrl(f, detail)
  if (url) return f.route(url)
  const permissions = f.permissions ? f.permissions() : {}
  if (!permissions['iot.alerts.read'] && typeof wx !== 'undefined' && wx.showToast) wx.showToast({ title: '监测读数与预警需要预警查看权限，请联系公司负责人', icon: 'none' })
}

module.exports = { MEASURES, MEASURE_LABELS, UUID, clock, duration, rowView, detailView, timeline, settingsView, itemView, itemsPayload, channelsView, testResultsView, api, collectGrant, monitorUrl, openMonitor }
