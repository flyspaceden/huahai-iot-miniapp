// AI 会员：接口封装 + 显示换算（纯函数，便于测试）。
// 路径不带 /organizations/，由 services/api.js 按当前会话自动加公司前缀。小程序不算价格、不判断能不能用，只显示后台给的结果；
// 办理按钮显示与否只看后台回的 can_manage。页面上只显示百分比和“周一 0 点重置”，不显示点数。
const STATUS_TEXT = { NONE: '未开通', TRIAL: '试用中', GIFT: '赠送中', ACTIVE: '已开通', EXPIRING: '已开通', EXPIRED: '已到期' }
const STATUS_TONE = { NONE: 'muted', TRIAL: 'ok', GIFT: 'ok', ACTIVE: 'ok', EXPIRING: 'warn', EXPIRED: 'crit' }
const KIND_TEXT = { OPEN: '开通', RENEW: '续费', ADD_OBJECT: '加塘', ADDON: '加量' }
const CYCLE_TEXT = { MONTH: '月付', YEAR: '年付' }
const ORDER_STATUS_TEXT = { PENDING: '待确认到账', ACTIVE: '已生效', CANCELLED: '已取消', REFUNDED: '已退款', PARTIALLY_REFUNDED: '部分退款' }
const ORDER_STATUS_TONE = { PENDING: 'warn', ACTIVE: 'ok' }
const RESET_TEXT = '周一 0 点重置'
const BONUS_TEXT = '本周额度已用完，已免费为你加量一次。以后用完可以购买加量包。'
const OPEN_URL = '/membership/open/index'
const DAY = 86400000

// 后台时间 → 北京时间日期 “2027-01-08”；读不出来返回空串
function dateText(value) {
  const t = typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isFinite(t) ? new Date(t + 8 * 3600000).toISOString().slice(0, 10) : ''
}

// 分 → “1,234.50 元”；不是整数返回空串
function fenText(fen) {
  if (!Number.isInteger(fen)) return ''
  const abs = Math.abs(fen), yuan = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return (fen < 0 ? '-' : '') + yuan + '.' + String(abs % 100).padStart(2, '0') + ' 元'
}

// 订单 → 列表一行
function orderView(order) {
  const o = order || {}, status = typeof o.status === 'string' ? o.status : ''
  const title = [KIND_TEXT[o.kind] || '申请', CYCLE_TEXT[o.cycle]].filter(Boolean).join(' · ')
  const hold = dateText(o.hold_until), until = dateText(o.covers_until)
  const noteText = status === 'PENDING' && hold ? '保留到 ' + hold : status === 'ACTIVE' && until ? '有效期至 ' + until : ''
  return { id: typeof o.order_id === 'string' ? o.order_id : '', title, statusText: ORDER_STATUS_TEXT[status] || '处理中', statusTone: ORDER_STATUS_TONE[status] || 'muted', amountText: fenText(o.payable_fen), noteText, canCancel: status === 'PENDING' }
}

// 总览接口 → 页面要的样子；now 用于后台没给 days_left 时按到期时间推算
function overviewView(data, now) {
  const d = data || {}, status = typeof d.status === 'string' && STATUS_TEXT[d.status] ? d.status : ''
  const expires = dateText(d.expires_at)
  let days = Number.isInteger(d.days_left) ? d.days_left : null
  if (days === null && expires && Number.isFinite(now)) days = Math.ceil((Date.parse(d.expires_at) - now) / DAY)
  const live = status && status !== 'NONE' && status !== 'EXPIRED'
  const soon = live && days !== null && days >= 0 && days <= 7 ? '还有 ' + days + ' 天到期' : ''
  const expiresText = [live && expires ? '有效期至 ' + expires : status === 'EXPIRED' && expires ? '已于 ' + expires + ' 到期' : '', soon].filter(Boolean).join(' · ')
  const percent = typeof d.percent === 'number' && Number.isFinite(d.percent) ? Math.max(0, Math.min(100, Math.round(d.percent))) : null
  const bonus = d.bonus_notice === true
  const count = Number.isInteger(d.entitled_count) ? d.entitled_count : 0
  return {
    status, statusText: STATUS_TEXT[status] || '', statusTone: STATUS_TONE[status] || 'muted', expiresText,
    percent, percentTone: percent === null ? '' : percent >= 100 ? 'crit' : d.warn === true ? 'warn' : 'ok',
    warnText: d.warn === true && !bonus ? '本周额度即将用完' : '', resetText: RESET_TEXT, bonusText: bonus ? BONUS_TEXT : '',
    entitledText: count > 0 ? '已开通 ' + count + ' 个塘或地块' : '',
    needsOpen: !status || status === 'NONE' || status === 'EXPIRED',
    canManage: d.can_manage === true,
    pending: Array.isArray(d.pending_orders) ? d.pending_orders.map(orderView) : [],
    unavailable: d.unavailable === true,
  }
}

// AI 功能被拒绝（402）时的入口；拍照识别任务上存的 KB_RECOGNITION_ 前缀原因码同样认
function denialEntry(reasonCode, canManage) {
  const code = typeof reasonCode === 'string' ? reasonCode.replace(/^KB_RECOGNITION_/, '') : ''
  const entry = { AI_NOT_ENTITLED: { text: '去开通', url: OPEN_URL }, AI_EXPIRED: { text: '去续费', url: OPEN_URL }, AI_QUOTA_EXHAUSTED: { text: '加量', url: OPEN_URL + '?kind=ADDON' } }[code]
  if (!entry) return null
  return canManage === true ? { ...entry } : { text: '请联系公司管理员', url: '' }
}

// GET /organizations/{公司}/ai-membership；公司前缀由 api 按当前会话加
function fetchOverview(f) { return f.api.get('/ai-membership') }

module.exports = { fetchOverview, overviewView, fenText, orderView, denialEntry, dateText, STATUS_TEXT, RESET_TEXT, OPEN_URL }
