// 保险首页的展示数据：把 GET /insurer/home 的结果整理成三个数字、筛选项和“公司 › 基地”分组卡片。
const { unitText } = require('../unit-text')
const FILTERS = [
  { id: 'all', label: '全部' },
  { id: 'alert', label: '有预警' },
  { id: 'pond', label: '塘口' },
  { id: 'field', label: '地块' },
]
const TYPES = { POND: '塘口', FIELD: '地块', COOP: '禽舍' }
const STATUS = { ALERTING: { text: '预警中', tone: 'crit' }, OFFLINE: { text: '设备离线', tone: 'muted' } }
const EMPTY_NONE = '暂时没有可以查看的塘。授权生效后会出现在这里。'
const EMPTY_FILTERED = '没有符合的塘。'

const count = value => Number.isFinite(Number(value)) ? Number(value) : 0
const nameOf = value => value && value.name ? String(value.name) : ''

function matches(unit, filter) {
  if (filter === 'alert') return unit.status === 'ALERTING'
  if (filter === 'pond') return unit.unit_type === 'POND'
  if (filter === 'field') return unit.unit_type !== 'POND'
  return true
}

function card(unit) {
  const status = STATUS[unit.status] || { text: '', tone: '' }
  const readings = Array.isArray(unit.readings)
    ? unit.readings.map(r => ({ name: r.metric_name || '', value: r.value_text == null ? '' : String(r.value_text), unit: unit.unit_type === 'FIELD' ? unitText(r.unit) : r.unit || '' })) // 地块单位“—”或空白不印；塘口照旧
    : []
  // readings 为 null：没开“读数”（或这类单元没有读数）；为 []：开了但此刻没有合格读数（塘口写“暂无读数”，地块写“还没有读数”）。
  let hint = ''
  if (!Array.isArray(unit.readings)) hint = '未开放读数'
  else if (!readings.length) hint = unit.unit_type === 'POND' ? '暂无读数' : '还没有读数'
  return {
    unitId: unit.unit_id, name: unit.name || '', typeText: TYPES[unit.unit_type] || '其他', typeTone: 'muted',
    statusText: status.text, statusTone: status.tone, readings, hint,
  }
}

function homeView(raw, filter) {
  const data = raw || {}
  const active = FILTERS.some(x => x.id === filter) ? filter : 'all'
  const stats = data.stats || {}
  const alerting = count(stats.alerting)
  const source = Array.isArray(data.groups) ? data.groups : []
  const total = source.reduce((n, g) => n + (Array.isArray(g.units) ? g.units.length : 0), 0)
  const groups = source.map(g => ({
    title: [nameOf(g.organization), nameOf(g.station)].filter(Boolean).join(' › '),
    units: (Array.isArray(g.units) ? g.units : []).filter(u => matches(u, active)).map(card),
  })).filter(g => g.units.length)
  return {
    title: nameOf(data.insurer),
    stats: [
      { value: count(stats.units), label: '塘 / 地块', alert: false },
      { value: alerting, label: '预警中', alert: alerting > 0 },
      { value: count(stats.offline), label: '设备离线', alert: false },
    ],
    filters: FILTERS.map(x => ({ ...x, active: x.id === active })),
    groups,
    empty: groups.length ? '' : (total ? EMPTY_FILTERED : EMPTY_NONE),
  }
}

module.exports = { homeView }
