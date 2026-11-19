// 设备与报修：读设备清单（盒子 + 探头，系统算出的数据状态）和报修单，现场一键报修。
// 后端接口（平台 src/huahai_iot_farm/api.py，均在 /organizations/{公司} 下，经 f.api 自动拼前缀）：
//   GET  /device-board                          设备清单，需 collection.read
//   GET  /device-work-orders?status=&device_id=  报修单（最多 200 条，未完成在前）
//   POST /device-work-orders                    报修 { client_command_id, device_kind, device_id, title(1-100), detail(≤2000) }
// 报修接口目前不收照片字段（多余字段会被 422 拒绝）：照片先按“异常”登记到设备所在塘的照片里，再在说明末尾注明张数。
// 后端若改为直接收 photo_ids 或放宽查看权限，只需改本文件的 ORDER_PHOTO_FIELD / canView。
const { clock } = require('./alerts')

const ORDER_PHOTO_FIELD = false
const VIEW_PERMISSION = 'collection.read'
const MAX_PHOTOS = 3
const TITLE_MAX = 100, DETAIL_MAX = 2000

const STATUS_TONES = { OFFLINE: 'crit', NO_DATA: 'warn', DELAYED: 'warn', NORMAL: 'ok', NOT_INSTALLED: 'muted' }
const ABNORMAL = new Set(['OFFLINE', 'NO_DATA', 'DELAYED'])
// 现场人员看到的报修进度：待处理 = 已报修。
const ORDER_TEXT = { OPEN: '已报修', IN_PROGRESS: '维修中', DONE: '已完成' }
const ORDER_TONES = { OPEN: 'warn', IN_PROGRESS: 'warn', DONE: 'ok' }

function canView(permissions = {}) { return permissions[VIEW_PERMISSION] === true }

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

function orderText(order) {
  if (!order) return ''
  const base = ORDER_TEXT[order.status] || order.status_label || '状态待核对'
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
    orderText: orderText(order), orderTone: order ? ORDER_TONES[order.status] || 'muted' : '',
    orderId: order ? order.order_id : '',
    canRepair: !active,
  }
}

function orderView(order, names = {}, now = Date.now()) {
  return {
    order_id: order.order_id, title: order.title || '报修', detail: order.detail || '',
    deviceText: names[order.device_id] || '设备',
    statusText: orderText(order), tone: ORDER_TONES[order.status] || 'muted',
    timeText: clock(order.created_at, now) ? '报修于 ' + clock(order.created_at, now) : '',
    closedText: order.status === 'DONE' && clock(order.closed_at, now) ? '完成于 ' + clock(order.closed_at, now) : '',
    noteText: order.resolution_note || '',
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
  }
}

// 我的塘卡片上的一行设备摘要：按塘统计异常台数和未完成报修。
function pondSummaries(board, orders) {
  const latest = latestOrders(orders), out = {}
  for (const item of (board && board.items) || []) {
    if (!item || !item.unit_id || !item.device_id) continue
    const row = out[item.unit_id] = out[item.unit_id] || { total: 0, abnormal: 0, repairing: 0 }
    row.total++
    if (ABNORMAL.has(item.data_status)) row.abnormal++
    const order = latest[item.device_id]
    if (order && order.status !== 'DONE') row.repairing++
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
  let detail = String(form.detail || '').trim()
  if (photoIds.length && !ORDER_PHOTO_FIELD) detail = (detail ? detail + '\n' : '') + '已拍现场照片 ' + photoIds.length + ' 张（在本塘照片“异常”分类里）'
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
  board: f => f.api.get('/device-board'),
  orders: (f, query = {}) => f.api.get('/device-work-orders' + (Object.keys(query).length ? f.query(query) : '')),
  create: (f, body) => f.api.post('/device-work-orders', body),
}

function errorText(f, error) {
  if (error && error.status === 403) return '当前账号没有设备查看或报修权限，请联系公司负责人'
  if (error && error.status === 404) return '设备不存在，或不在你可以查看的塘里，请下拉刷新后再试'
  return f.displayError(error)
}

module.exports = { ORDER_PHOTO_FIELD, MAX_PHOTOS, TITLE_MAX, DETAIL_MAX, canView, latestOrders, deviceView, orderView, boardView, pondSummaries, defaultTitle, orderPayload, registerPhoto, api, errorText }
