// 地块（FIELD）详情：土壤曲线、设备状态、基地气象站实测的显示换算。保险公司看地块（第 2 期 Task 9）也复用 observedView。
// 后端接口（平台 /api/iot/farm/v1/organizations/{公司} 下，经 f.api 自动拼前缀）：
//   GET /units/{unit_id}/iot/series?gateway_id&channel_id&time_from&time_to&buckets=48   一个通道的读数曲线（后端每项读数各占一个通道）
//   GET /device-board?unit_id=                                                     这个地块的设备
//   GET /stations/{station_id}/weather-observed                                    基地气象站实测七项，气象站带二氧化碳时多一项
const { deviceView } = require('./devices')
const alerts = require('./alerts')

const NO_STATION = '这个基地还没有气象站'
const NO_DEVICE = '这个地块还没有登记设备'
const NO_SERIES = '这段时间没有读数'
const RAIN_GAP = '数据有中断，实际可能更多'
const RANGES = { '24h': 24 * 3600000, '7d': 7 * 24 * 3600000 }
const BUCKETS = 48
// 只画真实设备上报的合格读数（来源 DEVICE、质量 GOOD），演练、人工和质量不合格的点都不画。

const present = value => value !== null && value !== undefined && value !== ''

// 没更新的读数写“X 分钟前”或“X 小时前”。
function agoText(value, now = Date.now()) {
  const t = Date.parse(value)
  if (!Number.isFinite(t)) return ''
  const minutes = Math.max(1, Math.floor((now - t) / 60000))
  return minutes < 60 ? minutes + ' 分钟前' : Math.floor(minutes / 60) + ' 小时前'
}

// 气象实测：各项按后端给的顺序；无数据写“无数据”、不写单位；没更新的写多久以前；雨量有中断时加说明。
function observedView(raw, now = Date.now()) {
  if (!raw || raw.configured !== true) return { configured: false, stationName: '', rows: [], empty: NO_STATION }
  const rows = (Array.isArray(raw.items) ? raw.items : []).filter(Boolean).map((item, index) => {
    const missing = item.state === 'NO_DATA' || !present(item.value_text)
    const notes = []
    if (!missing && item.state === 'STALE') notes.push(agoText(item.observed_at, now))
    if (!missing && item.incomplete === true) notes.push(RAIN_GAP)
    return {
      key: item.code || String(index), label: item.label || '气象读数',
      valueText: missing ? '无数据' : String(item.value_text), unit: missing ? '' : item.unit || '',
      note: notes.filter(Boolean).join(' · '),
    }
  })
  return { configured: true, stationName: raw.station_name || '', rows, empty: rows.length ? '' : '还没有读数' }
}

// 曲线的点：按后端给的时间顺序取有效数值；给了指标编码时只留这一项（防御性筛选）。
function seriesPoints(raw, metricCode) {
  const want = present(metricCode) ? Number(metricCode) : null
  return ((raw && Array.isArray(raw.items)) ? raw.items : [])
    .filter(row => row && (want === null || Number(row.metric_code) === want))
    .filter(row => row.source_type === 'DEVICE' && row.quality === 'GOOD')
    .filter(row => present(row.value) && Number.isFinite(Number(row.value)))
    .map(row => Number(row.value))
}

// 曲线请求参数：24 小时 / 7 天，固定 48 段。
function seriesQuery(reading, range = '24h', now = Date.now()) {
  const span = RANGES[range] || RANGES['24h']
  return { gateway_id: reading.gateway_id, channel_id: reading.channel_id, time_from: new Date(now - span).toISOString(), time_to: new Date(now).toISOString(), buckets: BUCKETS }
}

// 设备：每台一行（名称、状态小标签、最后数据时间），状态和时间的写法同设备页。
function deviceRows(raw, now = Date.now()) {
  return ((raw && Array.isArray(raw.items)) ? raw.items : []).filter(item => item && item.device_id).map(item => {
    const view = deviceView(item, null, now)
    return { key: view.device_id, name: view.name, statusText: view.statusText, tone: view.statusTone, lastText: view.lastText }
  })
}

// 列表卡片（首页、生产列表）上点读数：地块进地块详情（在那里看曲线），塘口照旧去本塘读数与提醒。
function openReading(f, detail = {}) {
  if (detail.unit_type === 'FIELD') { if (detail.unit_id) f.route('/pages/unit/index' + f.query({ unit_id: detail.unit_id })); return }
  return alerts.openMonitor(f, detail)
}

module.exports = { openReading, NO_STATION, NO_DEVICE, NO_SERIES, RANGES, BUCKETS, agoText, observedView, seriesPoints, seriesQuery, deviceRows }
