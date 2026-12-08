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
  // 地块土壤、基地天气预警的措施（中文名与后端 MEASURE_LABELS 一致）
  { code: 'IRRIGATE', label: '灌溉' },
  { code: 'DRAIN', label: '排水' },
  { code: 'ADJUST_PH', label: '调节酸碱度' },
  { code: 'REINFORCE', label: '加固设施' },
  { code: 'COLD_PROTECT', label: '防寒保温' },
  { code: 'HEAT_PROTECT', label: '遮阳降温' },
]
// 各种预警能选的措施，与后端一致：设备离线只能选检修 / 误报 / 其他（否则 MEASURE_NOT_ALLOWED）；
// 地块土壤预警、基地天气预警各有一组（否则 422）；塘口水质预警照旧八项。
const DEVICE_MEASURE_CODES = ['DEVICE_REPAIR', 'FALSE_ALARM', 'OTHER']
const POND_MEASURE_CODES = ['AERATOR_ON', 'WATER_CHANGE', 'STOP_FEED', 'REDUCE_FEED', 'MEDICATE', 'DEVICE_REPAIR', 'FALSE_ALARM', 'OTHER']
const SOIL_MEASURE_CODES = ['IRRIGATE', 'DRAIN', 'ADJUST_PH', 'DEVICE_REPAIR', 'FALSE_ALARM', 'OTHER']
const WEATHER_MEASURE_CODES = ['DRAIN', 'REINFORCE', 'COLD_PROTECT', 'HEAT_PROTECT', 'FALSE_ALARM', 'OTHER']
// 参数可以是预警（{ kind, unit_type }）或只给种类字符串（旧写法）。
function measuresFor(alert) {
  const row = typeof alert === 'string' ? { kind: alert } : alert || {}
  const codes = row.kind === 'DEVICE' ? DEVICE_MEASURE_CODES : row.kind === 'WEATHER' ? WEATHER_MEASURE_CODES : row.unit_type === 'FIELD' ? SOIL_MEASURE_CODES : POND_MEASURE_CODES
  return codes.map(code => { const m = MEASURES.find(x => x.code === code); return { code, value: code, label: m.label } })
}
// 预警标题（与后端 alert_view.type_label 一致）：塘口水质预警、地块土壤预警、天气按灾害、设备离线。
const HAZARD_TITLES = { RAIN: '暴雨预警', WIND: '大风预警', HEAT: '高温预警', COLD: '低温预警' }
function titleOf(row = {}) {
  if (row.kind === 'WEATHER') return HAZARD_TITLES[row.hazard] || '天气预警'
  if (row.kind === 'DEVICE') return '设备离线'
  return row.unit_type === 'FIELD' ? '土壤预警' : '水质预警'
}
const MEASURE_LABELS = MEASURES.reduce((all, m) => { all[m.code] = m.label; return all }, {})
const CHANNEL_LABELS = { MINIAPP: '小程序', WECHAT_OA: '服务号', SMS: '短信' }
const telemetry = require('./telemetry-sources')
const SOURCE_LABELS = { RESPONSIBLE: '塘负责人', MANUAL: '手动添加', MANAGER: '公司负责人' }
// 地块设置页的接收人来源：负责人写“地块负责人”，其余同塘口
const FIELD_SOURCE_LABELS = { ...SOURCE_LABELS, RESPONSIBLE: '地块负责人' }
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
  // 基地天气预警不挂单元：写成“某某基地（全基地）”
  if (row.kind === 'WEATHER') return (row.station_name || '所在基地') + '（全基地）'
  if (row.unit_name) return row.unit_name
  if (row.unit_type === 'FIELD') return row.unit_code || '地块待核对'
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
  // 关闭原因本身以“关闭”结尾（如“因修改提醒设置关闭”）就直接用，不再写“已关闭（…关闭）”
  else whenText = (!row.closed_reason_text ? '已关闭' : /关闭$/.test(row.closed_reason_text) ? row.closed_reason_text : '已关闭（' + row.closed_reason_text + '）') + (lasting ? ' · 共 ' + lasting : '')
  const weather = row.kind === 'WEATHER', kindTitle = row.title || titleOf(row)
  return {
    ...row,
    pondText: pond,
    kindTitle,
    placeText: weather ? pond : [row.station_name, pond].filter(Boolean).join(' · '),
    titleText: weather ? kindTitle : pond + ' · ' + (row.metric_name || '预警'),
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
// 预警越过的线：后端 threshold_text 固定写成“低于 3 mg/L”“高于 32 ℃”“低于 3 或高于 5 mg/L”，从中取出数值画虚线。
const LINE = /(低于|高于)\s*(-?\d+(?:\.\d+)?)/g
function thresholdLines(text) {
  const out = []
  for (const m of String(text || '').matchAll(LINE)) { const v = Number(m[2]); if (Number.isFinite(v) && !out.includes(v)) out.push(v) }
  return out
}
function detailView(data, now = Date.now()) {
  const view = rowView(data, now)
  const points = (data.series || []).map(p => Number(p.v)).filter(v => Number.isFinite(v))
  const handled = (data.logs || []).filter(l => l.kind === 'HANDLED').pop()
  return {
    ...view,
    seriesPoints: points,
    seriesThresholds: thresholdLines(data.threshold_text),
    seriesText: points.length ? '近 2 小时 · ' + points.length + ' 个读数' : '近 2 小时暂无可用读数',
    timeline: timeline(data.logs, now),
    noChannelLines: (data.no_channel_users || []).filter(Boolean).map(name => name + '：没有可用通知方式'),
    suggestion: data.suggestion || '',
    // 详情大标题第二行写指标名；设备离线的指标名就是“设备离线”，上一行标题已经写了，不再重复
    heroWhat: view.kind === 'DEVICE' || data.metric_name === view.kindTitle ? '' : (data.metric_name || ''),
    handledText: handled ? (handled.measures || []).map(code => MEASURE_LABELS[code] || code).join('、') : '',
    actionText: view.condition !== 'ACTIVE' ? '' : view.handling === 'NONE' ? '我来处理' : view.handling === 'CLAIMED' ? '填写处理措施' : '补充处理措施',
  }
}

// ---------------------------------------------------------------- 本塘提醒
const text = v => (v === null || v === undefined ? '' : String(v))
function probeText(item, place = '本塘') {
  const name = item.name || '指标'
  if (item.probe_state === 'UNBOUND') return place + name + '探头未绑定'
  if (item.probe_state === 'NO_DATA') return place + name + '没有收到可用数据'
  if (item.probe_state === 'OK') return item.last_value === null || item.last_value === undefined ? '探头正常' : '最新 ' + item.last_value + (item.unit ? ' ' + item.unit : '')
  return ''
}
function itemView(item, place) {
  return {
    metric_code: item.metric_code, name: item.name || '指标 ' + item.metric_code, unit: item.unit || '',
    enabled: !!item.enabled, configured: !!item.configured,
    warn_low: text(item.warn_low), warn_high: text(item.warn_high), crit_low: text(item.crit_low), crit_high: text(item.crit_high),
    sustain_minutes: text(item.sustain_minutes),
    probe_state: item.probe_state || '', probeText: probeText(item, place), probeWarn: item.probe_state === 'UNBOUND' || item.probe_state === 'NO_DATA',
    // 地块：CUSTOM = 自设线；STANDARD = 没自设、正在按国家标准判断（附说明）；null = 不判断。塘口没有这两个字段。
    source: item.source || '', standardText: item.source === 'STANDARD' ? text(item.standard_text) : '', touched: false,
  }
}
// 别人的小程序剩余次数只有有配置权的人能看到；看不到时不显示数字（避免误显示“0 条”）。
function recipientView(r, { reveal = true, me = '', field = false } = {}) {
  const c = r.channels || {}
  const show = (reveal || r.user_id === me) && Number.isInteger(c.miniapp_remaining)
  return {
    user_id: r.user_id, name: r.name || '未命名成员', source: r.source, sourceText: (field ? FIELD_SOURCE_LABELS : SOURCE_LABELS)[r.source] || '接收人',
    manual: r.source === 'MANUAL',
    channelText: [show ? '小程序还能收 ' + c.miniapp_remaining + ' 条' : '', c.oa_bound ? '服务号已绑定' : '服务号未绑定', c.sms ? '可收短信' : '不能收短信'].filter(Boolean).join(' · '),
  }
}
function settingsView(data, options = {}) {
  return {
    version: Number.isInteger(data.version) ? data.version : 0,
    recipientsVersion: Number.isInteger(data.recipients_version) ? data.recipients_version : 0,
    recipientsFallback: data.recipients_fallback === true,
    items: (data.items || []).map(item => itemView(item, options.place)),
    recipients: (data.recipients || []).map(r => recipientView(r, options)),
  }
}
// 只提交“开着的”或“已经配置过的”指标；没配置也没开的不进列表（保存的列表就是这口塘的全部提醒项）。
// 地块按国家标准判断的项（STANDARD，configured=false）没改过就不提交，免得变成自设线；改过（含关掉）才按自设提交。
function itemsPayload(items) {
  const chosen = items.filter(item => item.source === 'STANDARD' ? item.touched === true : item.enabled || item.configured)
  if (!chosen.length) throw new Error(items.some(item => item.source === 'STANDARD') ? '没有改动需要保存，这块地正按国家标准判断' : '请至少开启一项提醒')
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
  const m = (value && value.miniapp) || {}, sms = (value && value.sms) || {}
  // 新后端给 wechat_oa: { enabled, bound }；旧后端给 oa: { configured, bound }。
  const oa = value && value.wechat_oa ? { configured: value.wechat_oa.enabled === true, bound: value.wechat_oa.bound === true } : (value && value.oa) || {}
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
// options.force：用户主动点“多攒几次”时跳过节流。
function collectGrant(f, options) {
  try {
    if (!f || !f.alerts || typeof f.alerts.collectGrant !== 'function') return Promise.resolve(null)
    return Promise.resolve(f.alerts.collectGrant(options)).catch(() => null)
  } catch (_) { return Promise.resolve(null) /* 攒次数失败不打断主操作 */ }
}
// 读本人通知通道，并把剩余次数交给预警中心做节流；读不到时返回 null。
async function refreshChannels(f) {
  try {
    const value = await api.channels(f)
    try { if (f.alerts && typeof f.alerts.noteChannels === 'function') f.alerts.noteChannels(value) } catch (_) {}
    return value
  } catch (_) { return null }
}

// 同一动作、同样内容重试时沿用同一个命令号（网络断了重点不会重复登记）；内容变了、成功或明确被拒后换新号。
function commandIds(uuid) {
  const held = {}
  return {
    body(kind, body) { const key = JSON.stringify(body), old = held[kind]; const id = old && old.key === key ? old.id : uuid(); held[kind] = { key, id }; return { client_command_id: id, ...body } },
    settle(kind) { delete held[kind] },
    failed(kind, error) { if (error && error.status && error.status < 500 && error.status !== 408) delete held[kind] },
  }
}

// ---------------------------------------------------------------- 处理照片（在线直传，拿到 photo_id）
async function capturePhoto(f, source) {
  const files = await f.files.capture([source === 'album' ? 'album' : 'camera'], ['image'], 1)
  if (!Array.isArray(files) || !files[0] || !files[0].local_path) throw new Error('没有拿到照片，请重试')
  return files[0]
}
// options：种植记录也走这里，照片类别和备注不同（{ category: 'NORMAL', note: '种植记录照片' }）。
async function registerPhoto(f, file, source, unitId, options = {}) {
  const asset = await f.files.upload(file, 'photo')
  const captureAt = source === 'album' ? null : file.device_capture_at || null
  const result = await f.api.post('/photos', {
    client_command_id: f.uuid(), asset_id: asset.asset_id, capture_kind: source === 'album' ? 'ALBUM' : 'CAMERA',
    capture_at: captureAt, time_source: captureAt ? 'DEVICE' : 'UNKNOWN', category_code: options.category || 'ABNORMAL', note: options.note || '预警处理照片',
    ...(unitId ? { unit_id: unitId } : {}),
  })
  if (!result || typeof result.photo_id !== 'string' || !result.photo_id) throw new Error('照片登记结果不完整，请重试')
  return result.photo_id
}

// ---------------------------------------------------------------- 本塘 24 小时读数
const READING_LIMIT = 8
// 曲线上的提醒线：只画已开启提醒项填了的预警 / 严重上下限。
function thresholdsFor(item) {
  if (!item || !item.enabled) return []
  const out = []
  for (const field of ['warn_low', 'warn_high', 'crit_low', 'crit_high']) {
    const raw = String(item[field] === null || item[field] === undefined ? '' : item[field]).trim()
    if (raw && Number.isFinite(Number(raw))) out.push(Number(raw))
  }
  return out
}
function readingView(source, rows, error) {
  const label = (source.name || '指标 ' + source.metric_code) + (source.unit ? '（' + source.unit + '）' : '')
  if (error) return { key: telemetry.key(source), metric_code: source.metric_code, label, place: source.point_name || '', points: [], latestText: '', timeText: '', error: error.message || '读数读取失败' }
  const valued = (rows || []).filter(r => r.value !== null && r.value !== undefined && Number.isFinite(Number(r.value)))
  const last = valued[valued.length - 1]
  return {
    key: telemetry.key(source), metric_code: source.metric_code, gateway_id: source.gateway_id, channel_id: source.channel_id, label, place: source.point_name || '',
    points: valued.map(r => Number(r.value)), latestText: last ? String(last.value) : '', timeText: last ? clock(last.observed_at) : '', error: valued.length ? '' : '近 24 小时没有读数',
  }
}
async function loadReadings(f, unit, focus = {}) {
  const end = Date.now(), window = { time_from: new Date(end - 24 * 3600000).toISOString(), time_to: new Date(end).toISOString() }
  const value = await f.api.get('/units/' + enc(unit.unit_id) + '/iot/channels' + f.query(window))
  const scoped = telemetry.unitContext(value, unit)
  let list = telemetry.catalog(value, scoped, null)
  if (focus.gateway_id && focus.channel_id) list = list.filter(s => s.gateway_id === focus.gateway_id && s.channel_id === focus.channel_id).concat(list.filter(s => !(s.gateway_id === focus.gateway_id && s.channel_id === focus.channel_id)))
  list = list.slice(0, READING_LIMIT)
  return Promise.all(list.map(source => f.api.get('/units/' + enc(unit.unit_id) + '/iot/series' + f.query({ ...telemetry.query(source), ...window, buckets: 48 }))
    .then(series => readingView(source, telemetry.readings(series, scoped, source)), error => readingView(source, null, error))))
}

// 上线前发出的旧预警通知只带 塘 + 旧预警编号（旧编号在新预警里查不到，后端也没有新旧对照）。
// 落到本塘预警列表后尝试定位到对应的新预警：按 塘 → 指标（链接里有才用）→ 时间（有才用，取开始时间最近且相差不超过 6 小时的一条）筛选；
// 没有指标和时间时，只有这口塘恰好一条进行中的预警才算匹配，否则留在列表让人自己选。
const LEGACY_WINDOW_MS = 6 * 3600000
function legacyMatch(rows, { unit_id, metric_code, at } = {}) {
  if (!unit_id) return null
  let pool = (rows || []).filter(r => r && r.alert_id && r.unit_id === unit_id && r.condition === 'ACTIVE')
  if (metric_code !== undefined && metric_code !== '' && metric_code !== null) pool = pool.filter(r => String(r.metric_code) === String(metric_code))
  const t = Date.parse(at)
  if (Number.isFinite(t)) {
    const scored = pool.map(r => ({ r, d: Math.abs(Date.parse(r.opened_at) - t) })).filter(x => Number.isFinite(x.d) && x.d <= LEGACY_WINDOW_MS).sort((a, b) => a.d - b.d)
    return scored.length ? scored[0].r : null
  }
  return pool.length === 1 ? pool[0] : null
}

// 点读数：去本塘读数与提醒页（有监测或预警查看权限即可）；点塘的预警角标：去本塘预警列表（要预警查看权限）。
function monitorUrl(f, detail = {}) {
  const permissions = f.permissions ? f.permissions() : {}
  if (!detail.unit_id) return ''
  if (detail.channel_id) return permissions['iot.telemetry.read'] || permissions['iot.alerts.read'] ? '/pages/alerts/pond/index' + f.query({ unit_id: detail.unit_id, gateway_id: detail.gateway_id, channel_id: detail.channel_id }) : ''
  return permissions['iot.alerts.read'] ? '/pages/alerts/index' + f.query({ unit_id: detail.unit_id }) : ''
}
function openMonitor(f, detail = {}) {
  const url = monitorUrl(f, detail)
  if (url) return f.route(url)
  if (detail.unit_id && typeof wx !== 'undefined' && wx.showToast) wx.showToast({ title: detail.channel_id ? '当前账号没有监测数据查看权限' : '当前账号没有预警查看权限', icon: 'none' })
}

module.exports = { MEASURES, DEVICE_MEASURE_CODES, SOIL_MEASURE_CODES, WEATHER_MEASURE_CODES, measuresFor, titleOf, MEASURE_LABELS, UUID, clock, duration, rowView, detailView, thresholdLines, timeline, settingsView, itemView, recipientView, itemsPayload, channelsView, testResultsView, api, collectGrant, refreshChannels, commandIds, capturePhoto, registerPhoto, thresholdsFor, readingView, loadReadings, monitorUrl, openMonitor, legacyMatch }
