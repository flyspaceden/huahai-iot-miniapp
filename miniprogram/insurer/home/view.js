// 保险首页的展示数据：GET /insurer/home 的结果 → 三个数字（始终是全部的口径）、一行一个塘 / 地块、筛选用的基地和类型。
const { unitText } = require('../unit-text')
const { compare } = require('../../services/list-view')
const TYPES = { POND: '塘口', FIELD: '地块', COOP: '禽舍' }
const STATUS = { ALERTING: { text: '预警中', tone: 'crit' }, OFFLINE: { text: '设备离线', tone: 'muted' } }
const STATUSES = [{ value: 'ALERTING', label: '有预警' }, { value: 'OFFLINE', label: '设备离线' }]
const EMPTY_NONE = '暂时没有可以查看的塘。授权生效后会出现在这里。'

const count = value => Number.isFinite(Number(value)) ? Number(value) : 0
const nameOf = value => value && value.name ? String(value.name) : ''
const list = value => Array.isArray(value) ? value : []

// 一张卡片要画的内容
function card(unit) {
  const status = STATUS[unit.status] || { text: '', tone: '' }
  const readings = list(unit.readings).map(r => ({ name: r.metric_name || '', value: r.value_text == null ? '' : String(r.value_text), unit: unit.unit_type === 'FIELD' ? unitText(r.unit) : r.unit || '' })) // 地块单位“—”或空白不印；塘口照旧
  // readings 为 null：没开“读数”（或这类单元没有读数）；为 []：开了但此刻没有合格读数（塘口写“暂无读数”，地块写“还没有读数”）。
  let hint = ''
  if (!Array.isArray(unit.readings)) hint = '未开放读数'
  else if (!readings.length) hint = unit.unit_type === 'POND' ? '暂无读数' : '还没有读数'
  return {
    unitId: unit.unit_id, station: unit.station, place: unit.place, name: unit.name || '', typeText: TYPES[unit.unit_type] || '其他', typeTone: 'muted',
    statusText: status.text, statusTone: status.tone, readings, hint,
  }
}

// 三种排法里每行排第几：先排基地（有这种情况的基地在前），基地里再排塘，所以同一基地总挨在一起。
function rank(rows) {
  const put = (key, order) => rows.slice().sort((a, b) => order(a, b) || a.at - b.at).forEach((row, index) => { row.rank[key] = index })
  const first = state => {
    const hit = new Set(rows.filter(row => row.states.includes(state)).map(row => row.station))
    return (a, b) => hit.has(b.station) - hit.has(a.station) || a.stationAt - b.stationAt || b.states.includes(state) - a.states.includes(state)
  }
  put('alert', first('ALERTING'))
  put('offline', first('OFFLINE'))
  put('name', (a, b) => compare(a.place, b.place) || a.stationAt - b.stationAt || compare(a.name, b.name))
}

// 只有一种可选时不摆这组筛选
const pick = options => options.length > 1 ? options : []

function homeView(raw) {
  const data = raw || {}, stats = data.stats || {}, alerting = count(stats.alerting), rows = [], stations = []
  for (const group of list(data.groups)) {
    const station = [group.organization && group.organization.id, group.station && group.station.station_id].join('/')
    if (!stations.some(item => item.value === station)) stations.push({ value: station, label: [nameOf(group.organization), nameOf(group.station)].filter(Boolean).join(' › ') })
    const stationAt = stations.findIndex(item => item.value === station)
    for (const unit of list(group.units)) {
      // 正在预警的塘设备也可能离线：两边都算
      const states = [unit.status, unit.offline === true ? 'OFFLINE' : ''].filter((state, index, all) => state && all.indexOf(state) === index)
      rows.push({ ...unit, station, stationAt, place: stations[stationAt].label, states, at: rows.length, rank: {} })
    }
  }
  rank(rows)
  return {
    title: nameOf(data.insurer),
    stats: [
      { value: count(stats.units), label: '塘 / 地块', alert: false },
      { value: alerting, label: '预警中', alert: alerting > 0 },
      { value: count(stats.offline), label: '设备离线', alert: false },
    ],
    rows, stations: pick(stations),
    types: pick(Object.keys(TYPES).filter(type => rows.some(row => row.unit_type === type)).map(value => ({ value, label: TYPES[value] }))),
  }
}

module.exports = { homeView, card, STATUSES, EMPTY_NONE }
