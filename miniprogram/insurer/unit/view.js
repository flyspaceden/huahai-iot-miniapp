// 保险塘 / 地块详情的显示换算：接口结果 → 页面直接能用的文字。只读，没有任何填写或处理的入口。
// 每一块一个种类代码；页面按 sectionOrder 排块，后续加块只需在 ORDER / TITLES 里已有的位置补换算和读取。
const { unitTypeNames, eventNames } = require('../../services/labels')
const { clock } = require('../../services/alerts')
const { analysisView } = require('../../services/water-analysis')
const { weatherView } = require('../../services/weather')
const { observedView } = require('../../services/field-monitor')
const { alertState, sideOf } = require('../alert-state')
const { unitText } = require('../unit-text')
const { CATEGORIES, CATEGORY_LABELS, categoryOf } = require('../../services/lab-category')
const { nutrientView } = require('../../services/soil-nutrients')

const DASH = '—'
// 固定顺序：档案、读数和曲线、设备状态、预警、AI 分析和建议、养殖记录、现场照片、报告和检测资料、天气。
const ORDER = ['PROFILE', 'READINGS', 'DEVICES', 'ALERTS', 'AI', 'RECORDS', 'PHOTOS', 'DOCUMENTS', 'WEATHER']
const TITLES = { PROFILE: '基本档案', READINGS: '读数和曲线', DEVICES: '设备状态', ALERTS: '预警', AI: 'AI 分析和建议', RECORDS: '养殖记录', PHOTOS: '现场照片', DOCUMENTS: '报告和检测资料', WEATHER: '天气' }
// 地块的记录块是种植记录（第 4 期）；其余块标题塘口、地块一样。
const titleOf = (unit, code) => code === 'RECORDS' && unit && unit.unit_type === 'FIELD' ? '种植记录' : TITLES[code]
const DISCLAIMER = 'AI 输出仅作参考'
const RANGES = [{ code: '24h', label: '近 24 小时' }, { code: '7d', label: '近 7 天' }]
const DEVICE_TONES = { NORMAL: 'ok', DELAYED: 'warn', OFFLINE: 'crit' }
// 保险端预警状态只分四种，不出现处理人或处理过程（换算见 ../alert-state.js，与预警页同一份）。
const alertStateText = a => alertState(a).text
// 天气预警的认法与预警页同一份（../alert-state 的 sideOf：优先 kind，旧接口按 place / unit_name 推断）
const isWeather = a => sideOf(a) === 'WEATHER'
const STATUS_PILLS = { ALERTING: ['预警中', 'crit'], OFFLINE: ['设备离线', 'warn'] }

const text = value => typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value)
const list = value => Array.isArray(value) ? value.filter(item => item && typeof item === 'object') : []
const day = value => text(value).slice(0, 10)

function sectionOrder(unit) {
  const open = unit && Array.isArray(unit.categories) ? unit.categories : []
  return ORDER.filter(code => open.includes(code))
}

function profileView(unit) {
  const u = unit || {}, org = (u.organization || {}).name, station = (u.station || {}).name
  const area = u.area_value !== null && u.area_value !== undefined && u.area_value !== '' ? text(u.area_value) + (u.area_unit ? ' ' + u.area_unit : '') : DASH
  const species = (Array.isArray(u.species) ? u.species : []).filter(Boolean)
  const pill = STATUS_PILLS[u.status] || ['', '']
  return {
    name: text(u.name),
    pageTitle: u.unit_type === 'FIELD' ? '地块详情' : '塘详情',
    placeText: [org, station].filter(Boolean).join(' › ') + (u.valid_until ? ' · 可查看到 ' + day(u.valid_until) : ''),
    speciesLabel: u.unit_type === 'FIELD' ? '作物' : '品种',
    typeText: unitTypeNames[u.unit_type] || DASH,
    areaText: area,
    speciesText: species.length ? species.join('、') : DASH,
    locationText: u.geometry ? '已标定地理范围' : '未标定',
    statusText: pill[0], statusTone: pill[1],
  }
}

// 地块的读数单位“—”或空白时不印单位（如土壤pH）；塘口照旧原样显示。
function readingsView(res, unitType) {
  const field = unitType === 'FIELD'
  const items = list(res && res.items).map(r => ({
    key: text(r.channel_key), name: text(r.metric_name) || DASH,
    valueText: text(r.value_text) || DASH, unit: field ? unitText(r.unit) : text(r.unit), timeText: clock(r.observed_at),
  }))
  return { items, empty: !items.length }
}

function seriesView(res) {
  const points = list(res && res.points).filter(p => p.v !== null && p.v !== undefined && p.v !== '').map(p => Number(p.v)).filter(Number.isFinite)
  return { state: 'ready', points, empty: !points.length }
}

function devicesView(res) {
  const items = list(res && res.items).map(d => ({
    name: text(d.name) || DASH, statusText: text(d.status_label), tone: DEVICE_TONES[d.status] || 'muted', timeText: clock(d.last_data_at),
    probes: list(d.probes).map(p => ({ name: text(p.name) || DASH, metricText: text(p.metric_name), statusText: text(p.status_label), tone: DEVICE_TONES[p.status] || 'muted', timeText: clock(p.last_data_at) })),
  }))
  return { items, empty: !items.length }
}

// 预警块：塘口水质、地块土壤写指标名；所在基地的天气预警（第 4 期）写灾害标题（暴雨预警等），下面一行写“某某基地（全基地）”。
function alertsView(res, unitId, unitName) {
  const items = list(res && res.items).map(a => ({
    alertId: text(a.alert_id), title: isWeather(a) ? text(a.title) || '天气预警' : text(a.metric_name) || '预警',
    placeText: isWeather(a) ? text(a.place) : '',
    valueText: a.last_value === null || a.last_value === undefined ? '' : text(a.last_value) + (a.unit ? ' ' + a.unit : ''),
    stateText: alertState(a).text, tone: alertState(a).tone, openedText: clock(a.opened_at),
    url: '/insurer/alerts/detail/index?unit_id=' + encodeURIComponent(unitId) + '&alert_id=' + encodeURIComponent(text(a.alert_id)),
  }))
  const nameParam = text(unitName) ? '&unit_name=' + encodeURIComponent(text(unitName)) : ''
  return { items, empty: !items.length, endedUrl: '/insurer/alerts/index?unit_id=' + encodeURIComponent(unitId) + nameParam }
}

function aiView(res) {
  const raw = res && res.analysis, analysis = raw ? analysisView(raw) : null
  const inputs = list(raw && raw.inputs).map(i => ({ label: text(i.label), valueText: text(i.value_text) || DASH, timeText: clock(i.observed_at) }))
  const advice = list(res && res.advice).map(a => ({ title: text(a.title), content: text(a.content), timeText: clock(a.generated_at) }))
  return {
    hasResult: !!analysis || advice.length > 0,
    levelText: analysis ? analysis.levelText : '', analyzedText: analysis ? analysis.analyzedText : '',
    conclusion: analysis ? analysis.conclusion : '', adviceText: analysis ? analysis.advice : '',
    limitation: analysis ? analysis.detail.limitation : '',
    items: analysis ? analysis.detail.table : [],
    inputs, advice, disclaimer: DISCLAIMER,
  }
}

// 一条养殖记录 → “日期 事件名 数量”；转塘把事件名换成去向或来处。
function eventView(e) {
  const others = (Array.isArray(e.other_units) ? e.other_units : []).filter(Boolean).join('、') || '其他塘'
  let nameText = eventNames[e.event_type] || '记录'
  if (e.event_type === 'TRANSFER') nameText = e.direction === 'OUT' ? '转出到 ' + others : e.direction === 'IN' ? '从 ' + others + ' 转入' : nameText
  const amounts = []
  if (e.event_type === 'FEED') { if (e.feed_kg !== null && e.feed_kg !== undefined) amounts.push(text(e.feed_kg) + ' kg') }
  else {
    if (e.count !== null && e.count !== undefined) amounts.push(text(e.count) + ' 尾')
    if (e.weight_kg !== null && e.weight_kg !== undefined) amounts.push(text(e.weight_kg) + ' kg')
  }
  return { id: text(e.record_id), dateText: day(e.business_date), nameText, amountText: amounts.join(' · '), recorderText: text(e.recorder_name) }
}

function recordsView(res) {
  const cycles = list(res && res.cycles), current = cycles.find(c => c.state === 'OPEN') || null
  const events = res && res.events || {}
  return {
    cycle: current ? { speciesText: (Array.isArray(current.species) ? current.species : []).filter(Boolean).join('、') || DASH, openedText: day(current.opened_at) || DASH } : null,
    items: list(events.items).map(eventView),
    nextCursor: events.next_cursor || '',
  }
}

// 地块的种植记录（第 4 期）：一行“类型 · 用了什么 用量 · 几张照片”，下面是北京时间、记录人和说明。
// 保险方只看照片张数，接口不给照片本身，这里也不出任何可点的照片。
function plantingLine(p) {
  const r = p || {}, count = Number(r.photo_count) || 0
  const material = [text(r.material_name).trim(), text(r.material_amount).trim()].filter(Boolean).join(' ')
  return [text(r.type_label) || '记录', material, count > 0 ? count + ' 张照片' : ''].filter(Boolean).join(' · ')
}
const pad2 = n => String(n).padStart(2, '0')
// 北京时间“年-月-日 时:分”；读不出时间时为空。
function beijingTime(value) {
  const ms = Date.parse(text(value))
  if (!Number.isFinite(ms)) return ''
  const d = new Date(ms + 8 * 3600000)
  return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()) + ' ' + pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes())
}
function plantingView(res) {
  const planting = res && res.planting || {}
  const items = list(planting.items).map(r => ({
    id: text(r.record_id), line: plantingLine(r), timeText: beijingTime(r.occurred_at), note: text(r.note), recorderText: text(r.recorder_name),
  }))
  return { planting: true, items, nextCursor: text(planting.next_cursor) }
}

// 现场照片：每张一格，缩略图另外下载后填 url（接口已按拍摄时间新的在前，页面在日期变了的地方写日期）。
function photoView(p) {
  return { id: text(p.photo_id), assetId: text(p.asset_id), date: day(p.capture_date) || day(p.captured_at) || '日期不详', url: '', failed: false }
}
function photosView(res) {
  return { items: list(res && res.items).filter(p => p.asset_id).map(photoView), nextCursor: text(res && res.next_cursor) }
}
// 详情页里先露 n 条，后面还有就给“查看全部”
const brief = (body, n) => ({ ...body, items: body.items.slice(0, n), all: body.items.length > n || !!body.nextCursor })

// 报告和检测资料：每行标题和日期；报告是 PDF，资料按文件类型分 PDF / 图片 / 其他。
// 资料按分类（资质证照 / 检测报告 / 其他资料）分组显示，分类名与资料分类功能同一份映射；没有分类或分类不认识的按检测报告。
// labs 保持接口原顺序的平铺列表（点开时按序号取），labGroups 只是分组显示用，每条带回它在 labs 里的序号。
// 每类先露 3 份，total 是这一类共几份。
const DOCS_SHOWN = 3, DOCS_MAX = 100
const fileKind = type => /^application\/pdf$/i.test(text(type)) ? 'pdf' : /^image\//i.test(text(type)) ? 'image' : 'other'
function labGroups(labs) {
  return CATEGORIES.map(category => ({ category, label: CATEGORY_LABELS[category], items: labs.map((item, index) => ({ ...item, index })).filter(item => item.category === category) }))
    .filter(group => group.items.length).map(group => ({ ...group, items: group.items.slice(0, DOCS_SHOWN), total: group.items.length }))
}
// 地块的氮磷钾化验值卡片（与养殖公司地块详情同一份 nutrientView）；读失败只在卡片里写一句。
const NUTRIENTS_FAILED = '化验值读取失败'
const nutrientsView = raw => nutrientView(raw)
const nutrientsFailed = () => ({ available: false, dateText: '', institution: '', basisText: '', cells: [], lines: [], assetId: '', empty: '', error: NUTRIENTS_FAILED })
// nutrients 只有地块传：地块先显示化验值卡片，下面是资料分组，不出“养殖报告”小标题。
function documentsView(res, nutrients) {
  const reports = list(res && res.reports).filter(r => r.asset_id).map(r => ({
    id: text(r.report_id), assetId: text(r.asset_id), title: text(r.title) || '养殖报告', kind: 'pdf', at: text(r.updated_at),
    dateText: r.date_from && r.date_to ? day(r.date_from) + ' 至 ' + day(r.date_to) : day(r.date_to || r.date_from || r.updated_at),
  }))
  const labs = list(res && res.lab_documents).filter(d => d.asset_id).map(d => {
    const category = categoryOf(d.category)
    return { id: text(d.document_id), assetId: text(d.asset_id), title: text(d.title) || CATEGORY_LABELS[category], kind: fileKind(d.content_type), dateText: day(d.updated_at), at: text(d.updated_at), category, categoryText: CATEGORY_LABELS[category] }
  })
  const field = !!nutrients
  return {
    reports, labs, labGroups: labGroups(labs), shown: DOCS_SHOWN, opening: '',
    nutrients: field ? nutrients : null, showReports: !field,
    empty: !reports.length && !labs.length, emptyText: field ? '还没有检测资料' : '还没有报告和检测资料',
  }
}

// “查看全部”：报告和各类资料排成一张表，按分类分标签。接口两样各最多给 100 份，给满了就照实说。
function documentRows(res) {
  const { reports, labs } = documentsView(res)
  const rows = reports.map(item => ({ ...item, group: 'REPORT' })).concat(labs.map(item => ({ ...item, group: item.category })))
  const groups = [{ value: 'REPORT', label: '养殖报告' }].concat(CATEGORIES.map(value => ({ value, label: CATEGORY_LABELS[value] })))
  return { rows, groups: groups.filter(group => rows.some(row => row.group === group.value)), capped: reports.length >= DOCS_MAX || labs.length >= DOCS_MAX }
}

// 预报：每个时点一行（时间、天气、气温、风）。
function forecastView(forecast) {
  if (!forecast || !Array.isArray(forecast.items)) return []
  return list(forecast.items).map(i => ({
    timeText: clock(i.valid_at), conditionText: text(i.condition_text),
    temperatureText: i.temperature_c === null || i.temperature_c === undefined ? '' : text(i.temperature_c) + '℃',
    windText: [i.wind_direction_text, i.wind_power_text].filter(Boolean).join(' '),
  }))
}

// 天气：先是基地气象站实测（接口 observed.configured 为真才有，换算与养殖公司地块详情同一份 observedView），
// 下面是现在的天气（交给 weatherView；读不到时它给状态文字；资料不对它会抛错，整块按读取失败处理）和预报。
// 实测读不到（后端 observed.error 为真）时只写“气象站实测暂时读不到”，天气其余照常；单位“—”或空白的不印单位。
const OBSERVED_ERROR = '气象站实测暂时读不到'
function observedSection(raw) {
  if (!raw || raw.configured !== true) return null
  if (raw.error === true) return { configured: true, stationName: text(raw.station_name), rows: [], empty: '', error: OBSERVED_ERROR }
  const view = observedView(raw)
  return { ...view, rows: view.rows.map(row => ({ ...row, unit: unitText(row.unit) })) }
}
function weatherSectionView(res) {
  const value = res || {}
  const observed = observedSection(value.observed)
  return { stationName: text(value.station_name), observed, current: weatherView(value.current), forecast: forecastView(value.forecast) }
}

module.exports = { alertStateText, ORDER, TITLES, titleOf, plantingLine, plantingView, RANGES, DISCLAIMER, sectionOrder, profileView, readingsView, seriesView, devicesView, alertsView, aiView, recordsView, eventView, photosView, brief, labGroups, documentsView, documentRows, nutrientsView, nutrientsFailed, NUTRIENTS_FAILED, forecastView, weatherSectionView, OBSERVED_ERROR }
