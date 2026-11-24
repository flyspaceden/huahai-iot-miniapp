// 设备与报修：读设备清单（盒子 + 探头，系统算出的数据状态）和报修单，现场一键报修。
// 后端接口（平台 src/huahai_iot_farm/api.py，均在 /organizations/{公司} 下，经 f.api 自动拼前缀）：
//   GET  /device-board?unit_id=                        设备清单；塘成员（iot.telemetry.read + 塘范围）只看自己可见塘里装着的设备，
//                                                      设备负责人（collection.read）看全公司；每台带 can_report，响应带 scope=PONDS|COMPANY
//   GET  /device-work-orders?status=&device_id=&unit_id= 报修单（最多 200 条，未完成在前，带 photo_ids[] 与 status_label）
//   POST /device-work-orders                           报修 { client_command_id, device_kind, device_id, title(1-100), detail(≤2000), photo_ids(≤6) }
// 照片先按“异常”登记到设备所在塘（POST /photos 带 unit_id），拿到 photo_id 随报修提交；不在该塘的照片会被 422 PHOTO_INVALID 拒绝。
const { clock } = require('./alerts')

const ORDER_PHOTO_FIELD = true
// 有这两项之一才去读设备清单；能不能报修以每台设备的 can_report 为准。
const VIEW_PERMISSIONS = ['iot.telemetry.read', 'collection.read']
const MAX_PHOTOS = 6
const TITLE_MAX = 100, DETAIL_MAX = 2000

const STATUS_TONES = { OFFLINE: 'crit', NO_DATA: 'warn', DELAYED: 'warn', NORMAL: 'ok', NOT_INSTALLED: 'muted' }
const ABNORMAL = new Set(['OFFLINE', 'NO_DATA', 'DELAYED'])
// 现场人员看到的报修进度：待处理 = 已报修。
const ORDER_TEXT = { OPEN: '已报修', IN_PROGRESS: '维修中', DONE: '已完成' }
const ORDER_TONES = { OPEN: 'warn', IN_PROGRESS: 'warn', DONE: 'ok' }

function canView(permissions = {}) { return VIEW_PERMISSIONS.some(code => permissions[code] === true) }

// 每台设备只看一张单：有未完成的看未完成（最新的），否则看最近完成的那张。
function latestOrders(orders) {
  const byDevice = {}
  for (const order of orders || []) {
    if (!order || !order.device_id) continue
    const old = byDevice[order.device_id]
    const rank = o => (o.status === 'DONE' ? 0 : 1)
    if (!old || rank(order) > rank(old) || (rank(order) === rank(old) && String(order.created_at || '') > String(old.created_at || ''))) byDevice[order.device_id] = order
  }
  return byDevice
}

// 报修单状态文字：优先用后端的 status_label，没有时按状态码换算。
function statusLabel(order) { return (typeof order.status_label === 'string' && order.status_label.trim()) || ORDER_TEXT[order.status] || '状态待核对' }
function orderText(order) {
  if (!order) return ''
  const base = statusLabel(order)
  return order.status === 'DONE' && order.resolution_label ? base + ' · ' + order.resolution_label : base
}

function deviceView(item, order, now = Date.now()) {
  const status = item.data_status || ''
  const abnormal = ABNORMAL.has(status) || item.needs_review === true
  const active = !!order && order.status !== 'DONE'
  const last = clock(item.last_data_at, now)
  return {
    device_id: item.device_id, device_kind: item.kind, unit_id: item.unit_id || '',
    name: item.name || (item.kind === 'GATEWAY' ? '盒子' : '探头'),
    kindText: item.kind_label || (item.kind === 'GATEWAY' ? '盒子' : '探头'),
    placeText: item.unit_name || (item.installed === false ? '未安装' : '塘口待核对'),
    statusText: item.data_status_label || '状态待核对',
    statusTone: STATUS_TONES[status] || 'muted',
    lastText: last ? '最后数据 ' + last : item.installed === false ? '' : '还没有收到数据',
    reviewText: item.needs_review ? '归属待核对' : '',
    abnormal,
    canReport: item.can_report === true,
    orderText: orderText(order) || (item.open_orders > 0 ? '已报修' : ''), orderTone: order ? ORDER_TONES[order.status] || 'muted' : item.open_orders > 0 ? 'warn' : '',
    orderId: order ? order.order_id : '',
    // 只有后端说能报修（can_report）且没有未完成报修单的设备才给报修按钮。
    canRepair: item.can_report === true && !active && !(item.open_orders > 0),
  }
}

function noteFor(order) {
  const note = typeof order.resolution_note === 'string' ? order.resolution_note.trim() : ''
  if (note) return { noteLabel: '维修说明', noteText: note }
  if (order.resolution_label) return { noteLabel: '处理结果', noteText: order.resolution_label }
  return { noteLabel: '', noteText: '' }
}

function orderView(order, names = {}, now = Date.now()) {
  return {
    order_id: order.order_id, title: order.title || '报修', detail: order.detail || '',
    deviceText: names[order.device_id] || '设备',
    statusText: statusLabel(order), tone: ORDER_TONES[order.status] || 'muted',
    timeText: clock(order.created_at, now) ? '报修于 ' + clock(order.created_at, now) : '',
    closedText: order.status === 'DONE' && clock(order.closed_at, now) ? '完成于 ' + clock(order.closed_at, now) : '',
    photoText: Array.isArray(order.photo_ids) && order.photo_ids.length ? '附现场照片 ' + order.photo_ids.length + ' 张' : '',
    // 塘成员拿到的报修单是白名单字段（没有 resolution_note / assignee_id / updated_by / version）：
    // 有维修说明就显示维修说明，没有就显示处理结果。
    ...noteFor(order),
  }
}

// 设备清单 + 报修单 → 页面数据；unitId 给出时只看这口塘的设备与报修单。
function boardView(board, orders, { unitId = '', now = Date.now() } = {}) {
  const latest = latestOrders(orders)
  const all = ((board && board.items) || []).filter(item => item && item.device_id && (!unitId || item.unit_id === unitId))
  const devices = all.map(item => deviceView(item, latest[item.device_id], now))
  const names = {}
  for (const item of (board && board.items) || []) if (item && item.device_id) names[item.device_id] = (item.name || '') + (item.unit_name ? '（' + item.unit_name + '）' : '')
  const records = (orders || []).filter(o => o && (!unitId || o.unit_id === unitId)).map(o => orderView(o, names, now))
  return {
    problems: devices.filter(d => d.abnormal),
    normal: devices.filter(d => !d.abnormal),
    records,
    count: devices.length,
    canReport: devices.some(d => d.canReport),
  }
}

// 我的塘卡片上的一行设备摘要：按塘统计异常台数和未完成报修。
function pondSummaries(board, orders) {
  const latest = latestOrders(orders), out = {}
  for (const item of (board && board.items) || []) {
    // 入口只给能报修的设备：塘里没有一台 can_report 的设备就不显示这一行。
    if (!item || !item.unit_id || !item.device_id || item.can_report !== true) continue
    const row = out[item.unit_id] = out[item.unit_id] || { total: 0, abnormal: 0, repairing: 0 }
    row.total++
    if (ABNORMAL.has(item.data_status)) row.abnormal++
    const order = latest[item.device_id]
    if ((order && order.status !== 'DONE') || item.open_orders > 0) row.repairing++
  }
  for (const id of Object.keys(out)) {
    const r = out[id]
    r.text = r.abnormal ? '设备 ' + r.abnormal + ' 台异常' + (r.repairing ? ' · ' + r.repairing + ' 台已报修' : ' · 去报修') : r.repairing ? '设备 ' + r.repairing + ' 台维修中' : '设备 ' + r.total + ' 台正常'
    r.tone = r.abnormal && r.repairing < r.abnormal ? 'warn' : ''
  }
  return out
}

function defaultTitle(device) {
  return String((device.name || '设备') + (device.abnormal ? ' ' + device.statusText : ' 需要检修')).slice(0, TITLE_MAX)
}

// 报修表单 → 请求体；校验失败抛出可直接显示的错误。
function orderPayload(device, form, photoIds = []) {
  const title = String(form.title || '').trim()
  if (!title) throw new Error('请写一句哪里不对')
  if (title.length > TITLE_MAX) throw new Error('标题最多 ' + TITLE_MAX + ' 字')
  const detail = String(form.detail || '').trim()
  if (photoIds.length > MAX_PHOTOS) throw new Error('照片最多 ' + MAX_PHOTOS + ' 张')
  if (detail.length > DETAIL_MAX) throw new Error('说明最多 ' + DETAIL_MAX + ' 字')
  return {
    device_kind: device.device_kind, device_id: device.device_id, title, detail: detail || null,
    ...(ORDER_PHOTO_FIELD && photoIds.length ? { photo_ids: photoIds } : {}),
  }
}

// 报修照片：在线上传原图，按“异常”登记到设备所在塘，拿到照片编号。
async function registerPhoto(f, file, source, unitId) {
  const asset = await f.files.upload(file, 'photo')
  const captureAt = source === 'album' ? null : file.device_capture_at || null
  const result = await f.api.post('/photos', {
    client_command_id: f.uuid(), asset_id: asset.asset_id, capture_kind: source === 'album' ? 'ALBUM' : 'CAMERA',
    capture_at: captureAt, time_source: captureAt ? 'DEVICE' : 'UNKNOWN', category_code: 'ABNORMAL', note: '设备报修照片', unit_id: unitId,
  })
  if (!result || typeof result.photo_id !== 'string' || !result.photo_id) throw new Error('照片登记结果不完整，请重试')
  return result.photo_id
}

const api = {
  board: (f, query = {}) => f.api.get('/device-board' + (Object.keys(query).length ? f.query(query) : '')),
  orders: (f, query = {}) => f.api.get('/device-work-orders' + (Object.keys(query).length ? f.query(query) : '')),
  create: (f, body) => f.api.post('/device-work-orders', body),
}

const REASONS = {
  SCOPE_FORBIDDEN: '只能给自己可见的塘里的设备报修',
  DEVICE_NOT_FOUND: '设备不存在或已不在本公司，请下拉刷新后再看',
  DEVICE_NOT_INSTALLED: '设备还没有装到塘里，请联系设备负责人报修',
  PHOTO_INVALID: '照片没有归到设备所在的塘，请移除照片后重拍，或不带照片报修',
}
function errorText(f, error) {
  const reason = error && (error.reason_code || (error.error && error.error.reason_code))
  if (reason && REASONS[reason]) return REASONS[reason]
  if (error && error.status === 403) return '当前账号没有设备查看或报修权限，请联系场长或公司超级管理员'
  if (error && error.status === 404) return '设备不存在，或不在你可以查看的塘里，请下拉刷新后再试'
  return f.displayError(error)
}

module.exports = { REASONS, ORDER_PHOTO_FIELD, MAX_PHOTOS, TITLE_MAX, DETAIL_MAX, canView, latestOrders, deviceView, orderView, boardView, pondSummaries, defaultTitle, orderPayload, registerPhoto, api, errorText }
