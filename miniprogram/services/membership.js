// AI 会员：接口封装 + 显示换算（纯函数，便于测试）。
// 路径不带 /organizations/，由 services/api.js 按当前会话自动加公司前缀。小程序不算价格、不判断能不能用，只显示后台给的结果；
// 办理按钮显示与否只看后台回的 can_manage。页面上只显示百分比和“周一 0 点重置”，不显示点数。
const { compare } = require('./list-view')
const STATUS_TEXT = { NONE: '未开通', TRIAL: '试用中', GIFT: '赠送中', ACTIVE: '已开通', EXPIRING: '已开通', EXPIRED: '已到期' }
const STATUS_TONE = { NONE: 'muted', TRIAL: 'ok', GIFT: 'ok', ACTIVE: 'ok', EXPIRING: 'warn', EXPIRED: 'crit' }
const KIND_TEXT = { OPEN: '开通', RENEW: '续费', ADD_OBJECT: '加塘', ADDON: '加量' }
const CYCLE_TEXT = { MONTH: '月付', YEAR: '年付' }
const ORDER_STATUS_TEXT = { PENDING: '待确认到账', ACTIVE: '已生效', CANCELLED: '已取消', REFUNDED: '已退款', PARTIALLY_REFUNDED: '部分退款' }
const ORDER_STATUS_TONE = { PENDING: 'warn', ACTIVE: 'ok' }
const RESET_TEXT = '周一 0 点重置'
const BONUS_TEXT = '本周额度已用完，已免费为你加量一次。以后用完可以购买加量包。'
const OPEN_URL = '/membership/open/index'
const ORDERS_URL = '/membership/orders/index'
const OVERVIEW_URL = '/membership/index/index'
// 第二期线下付款：提交后联系平台付款。联系方式定了只改这一句
const CONTACT_TEXT = '付款方式：请联系平台'
const ADDON_TIERS = [0.5, 1]
const AREA_UNIT_TEXT = { MU: '亩', SQM: '平方米', HA: '公顷' }
const DAY = 86400000

// 后台时间 → 北京时间日期 “2027-01-08”；读不出来返回空串。
// endOfDay：后台的到期 / 覆盖到 / 保留到（expires_at / covers_until / hold_until）是“最后一天的次日 0 点（北京时间）”，
// 页面要显示最后一天，所以先减 1 毫秒再换日期；提交时间等普通时刻不减。
function dateText(value, endOfDay) {
  const t = typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isFinite(t) ? new Date(t - (endOfDay ? 1 : 0) + 8 * 3600000).toISOString().slice(0, 10) : ''
}
// 到期类时间 → 最后一天
const lastDayText = value => dateText(value, true)
// 付费期中（可以续费、加塘）；其他状态（含没开通、试用、赠送、已到期、读不出来）一律走开通
const PAID = ['ACTIVE', 'EXPIRING']
const isPaid = status => PAID.includes(status)

// 分 → “1,234.50 元”；不是整数返回空串
function fenText(fen) {
  if (!Number.isInteger(fen)) return ''
  const abs = Math.abs(fen), yuan = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return (fen < 0 ? '-' : '') + yuan + '.' + String(abs % 100).padStart(2, '0') + ' 元'
}

// 加量档位 0.5 → “本周 +50%”
function addonText(ratio) {
  const value = Number(ratio)
  return Number.isFinite(value) && value > 0 ? '本周 +' + Math.round(value * 100) + '%' : ''
}

// 订单 → 列表一行
function orderView(order) {
  const o = order || {}, status = typeof o.status === 'string' ? o.status : ''
  const title = [KIND_TEXT[o.kind] || '申请', o.kind === 'ADDON' ? addonText(o.addon_ratio) : CYCLE_TEXT[o.cycle]].filter(Boolean).join(' · ')
  const hold = lastDayText(o.hold_until), until = lastDayText(o.covers_until), created = dateText(o.created_at)
  const noteText = status === 'PENDING' && hold ? '保留到 ' + hold : (status === 'ACTIVE' || status === 'PARTIALLY_REFUNDED') && until ? '有效期至 ' + until : ''
  const names = (Array.isArray(o.items) ? o.items : []).map(item => item && item.display_name).filter(name => typeof name === 'string' && name).sort((a, b) => compare(a, b))
  const discount = Number.isInteger(o.discount_fen) && o.discount_fen > 0
  const priceText = discount ? ['原价 ' + fenText(o.list_fen), (o.promotion_name || '优惠') + ' -' + fenText(o.discount_fen)].join(' · ') : ''
  return {
    id: typeof o.order_id === 'string' ? o.order_id : '', title, status, statusText: ORDER_STATUS_TEXT[status] || '处理中', statusTone: ORDER_STATUS_TONE[status] || 'muted',
    amountText: fenText(o.payable_fen), noteText, canCancel: status === 'PENDING',
    itemsText: names.join('、'), priceText, createdText: created ? created + ' 提交' : '',
  }
}

// 总览接口 → 页面要的样子；now 用于后台没给 days_left 时按到期时间推算
function overviewView(data, now) {
  const d = data || {}, status = typeof d.status === 'string' && STATUS_TEXT[d.status] ? d.status : ''
  const expires = lastDayText(d.expires_at)
  let days = Number.isInteger(d.days_left) ? d.days_left : null
  if (days === null && expires && Number.isFinite(now)) days = Math.ceil((Date.parse(d.expires_at) - now) / DAY)
  const live = status && status !== 'NONE' && status !== 'EXPIRED'
  const soon = live && days !== null && days >= 0 && days <= 7 ? '还有 ' + days + ' 天到期' : ''
  const expiresText = [live && expires ? '有效期至 ' + expires : status === 'EXPIRED' && expires ? '已于 ' + expires + ' 到期' : '', soon].filter(Boolean).join(' · ')
  const percent = typeof d.percent === 'number' && Number.isFinite(d.percent) ? Math.max(0, Math.min(100, Math.round(d.percent))) : null
  const bonus = d.bonus_notice === true
  const count = Number.isInteger(d.entitled_count) ? d.entitled_count : 0
  return {
    status, statusText: STATUS_TEXT[status] || '状态待核对', statusTone: STATUS_TONE[status] || 'muted', expiresText,
    percent, percentTone: percent === null ? '' : percent >= 100 ? 'crit' : d.warn === true ? 'warn' : 'ok',
    warnText: d.warn === true && !bonus ? '本周额度即将用完' : '', resetText: RESET_TEXT, bonusText: bonus ? BONUS_TEXT : '',
    entitledText: count > 0 ? '已开通 ' + count + ' 个塘或地块' : '',
    // 办理按钮：付费期中 → 续费 / 加塘 / 加量；其他 → 去开通（试用、赠送中另给加量）
    paid: isPaid(status), canAddon: isPaid(status) || status === 'TRIAL' || status === 'GIFT',
    canManage: d.can_manage === true,
    pending: Array.isArray(d.pending_orders) ? d.pending_orders.map(orderView) : [],
    unavailable: d.unavailable === true,
  }
}

// AI 功能被拒绝（402）时的入口；拍照识别任务上存的 KB_RECOGNITION_ 前缀原因码同样认。
// status 是总览的会员状态：付费期中（ACTIVE / EXPIRING）这口塘没开通或到期 → 加塘；其他状态 → 开通；额度用完 → 加量
function denialEntry(reasonCode, canManage, status) {
  const code = typeof reasonCode === 'string' ? reasonCode.replace(/^KB_RECOGNITION_/, '') : ''
  if (!['AI_NOT_ENTITLED', 'AI_EXPIRED', 'AI_QUOTA_EXHAUSTED'].includes(code)) return null
  if (canManage !== true) return { text: '请联系公司管理员', url: '' }
  if (code === 'AI_QUOTA_EXHAUSTED') return { text: '加量', url: OPEN_URL + '?kind=ADDON' }
  return isPaid(status) ? { text: '加塘', url: OPEN_URL + '?kind=ADD_OBJECT' } : { text: '去开通', url: OPEN_URL + '?kind=OPEN' }
}

function areaText(value, unit) {
  if (value === null || value === undefined || value === '') return ''
  const number = Number(value)
  return ((Number.isFinite(number) ? String(Number(number.toFixed(4))) : String(value)) + ' ' + (AREA_UNIT_TEXT[unit] || unit || '')).trim()
}

// 可选的塘和地块 → 勾选列表。没核定的置灰不能勾；加塘只列已核定、还没开通的。picked 是勾上的 unit_id 数组
function pickView(items, picked, kind) {
  const chosen = new Set(Array.isArray(picked) ? picked : [])
  const list = (Array.isArray(items) ? items : []).filter(item => item && typeof item.unit_id === 'string' && (kind !== 'ADD_OBJECT' || (item.verified === true && item.entitled !== true)))
  const rows = list.map(item => {
    const verified = item.verified === true, area = areaText(item.area_value, item.area_unit)
    const sub = verified ? [item.unit_type === 'FIELD' ? '地块' : '', item.category_name, area ? '核定 ' + area : '', Number.isInteger(item.units) ? item.units + ' 单元' : '', item.entitled === true ? '已开通' : ''].filter(Boolean).join(' · ') : ''
    return {
      id: item.unit_id, name: item.name || '未命名', sub, base: typeof item.station_name === 'string' ? item.station_name.trim() : '', field: item.unit_type === 'FIELD', entitled: item.entitled === true, units: Number.isInteger(item.units) ? item.units : 0, priceText: verified && Number.isInteger(item.monthly_fen) ? fenText(item.monthly_fen) + '/月' : '',
      checked: verified && chosen.has(item.unit_id), disabled: !verified, hint: verified ? '' : '待平台核定，暂时不能开通',
    }
  })
  return { rows, count: rows.filter(row => row.checked).length }
}

// 报价 → 底部价格栏
function quoteView(q) {
  const d = q || {}, discount = Number.isInteger(d.discount_fen) && d.discount_fen > 0
  const promotion = d.promotion && typeof d.promotion.name === 'string' ? d.promotion.name : ''
  return { listText: fenText(d.list_fen), discountText: discount ? (promotion || '优惠') + ' -' + fenText(d.discount_fen) : '', payableText: fenText(d.payable_fen) }
}

// GET /organizations/{公司}/ai-membership；公司前缀由 api 按当前会话加
function fetchOverview(f) { return f.api.get('/ai-membership') }
// 以下只限公司最高权限（can_manage）；页面先看总览的 can_manage 再调
function fetchObjects(f) { return f.api.get('/ai-membership/objects') }
// 报价请求不能带 client_command_id（后台 extra=forbid）
function quote(f, payload) { return f.api.post('/ai-membership/quote', payload) }
// 建单 = 报价请求 + client_command_id；同一次申请重试沿用同一个 id
function submitOrder(f, payload, commandId) { return f.api.post('/ai-membership/orders', { ...payload, client_command_id: commandId }) }
function fetchOrders(f) { return f.api.get('/ai-membership/orders') }
function cancelOrder(f, orderId) { return f.api.post('/ai-membership/orders/' + encodeURIComponent(orderId) + '/cancel', {}) }

module.exports = {
  fetchOverview, fetchObjects, quote, submitOrder, fetchOrders, cancelOrder,
  overviewView, fenText, orderView, pickView, quoteView, addonText, denialEntry, dateText, lastDayText, isPaid,
  STATUS_TEXT, KIND_TEXT, CYCLE_TEXT, RESET_TEXT, OPEN_URL, ORDERS_URL, OVERVIEW_URL, CONTACT_TEXT, ADDON_TIERS,
}
