// 人员管理（场长管本基地的人）：接口封装与界面用的纯函数。接口形状见第四期计划“接口”一节（F1–F13）。
// 越界一律由服务端拒绝；这里只负责不把越界的选项摆出来，并把服务端的中文原因原样交给页面。
const roleDefs = require('./roles')
const { allItems } = require('./pagination')

const ORDER = ['FARMER', 'TECHNICIAN', 'MANAGER', 'WAREHOUSE', 'EQUIPMENT', 'OBSERVER', 'SCREEN_VIEWER']
const DESC = {
  MANAGER: '管本基地的人和塘',
  TECHNICIAN: '看水质、做检测、处理预警',
  FARMER: '塘头记录：喂料、记死鱼、拍照',
  WAREHOUSE: '管仓库的进出',
  EQUIPMENT: '管设备与网关',
  OBSERVER: '只能查看，不能修改',
  SCREEN_VIEWER: '只能在电脑或大屏上看大屏'
}
const SCOPE_LABEL = { ALL_COMPANY: '全公司', STATIONS: '整个基地', UNITS: '指定的塘' }
const roleName = code => roleDefs.nameOf(code)
const normalizePhone = value => String(value || '').replace(/[\s-]/g, '')
const phoneValid = phone => /^1[3-9]\d{9}$/.test(phone)

function authorityView(result) {
  const r = result || {}
  const kind = ['SUPER_ADMIN', 'STATION_MANAGER'].includes(r.kind) ? r.kind : 'NONE'
  return {
    kind,
    stationIds: Array.isArray(r.station_ids) ? r.station_ids : [],
    allCompany: r.all_company === true,
    canAdjust: r.can_adjust === true,
    assignable: Array.isArray(r.assignable_roles) ? r.assignable_roles : [],
    pendingCount: Number.isInteger(r.pending_count) ? r.pending_count : 0
  }
}
// 职责卡片：只列服务端允许的；小程序里不能添加公司超级管理员。
function roleCards(authority, selected) {
  return ORDER.filter(code => authority.assignable.includes(code))
    .map(code => ({ code, name: roleName(code), desc: DESC[code] || '', selected: code === selected }))
}
// 场长不能选全公司；场长 / 仓管员只能全公司或整个基地。
function scopeOptions(role, authority) {
  const limited = role === 'MANAGER' || role === 'WAREHOUSE'
  const modes = []
  if (authority.kind === 'SUPER_ADMIN') modes.push('ALL_COMPANY')
  modes.push('STATIONS')
  // 只看大屏只按基地或全公司给范围，不挑塘。
  if (!limited && role !== 'SCREEN_VIEWER') modes.push('UNITS')
  return modes.map(mode => ({ mode, label: SCOPE_LABEL[mode] }))
}
function defaultScopeMode(options) {
  return (options.find(o => o.mode === 'UNITS') || options[0] || {}).mode || ''
}
// 能选的基地：超管全部；场长 = 自己的基地（全公司场长 = 全部基地）。
function stationChoices(authority, stations) {
  const rows = (stations || []).filter(s => s && s.station_id && (s.status === undefined || s.status === 'ACTIVE'))
  if (authority.kind === 'SUPER_ADMIN' || authority.allCompany) return rows
  return rows.filter(s => authority.stationIds.includes(s.station_id))
}
function unitChoices(stationRows, units) {
  const names = new Map(stationRows.map(s => [s.station_id, s.name]))
  return (units || []).filter(u => u && u.unit_id && names.has(u.station_id) && (u.status === undefined || u.status === 'ACTIVE'))
    .map(u => ({ unit_id: u.unit_id, name: u.name || '未命名塘', station_id: u.station_id, stationName: names.get(u.station_id) }))
}
// 把页面上的选择组装成服务端的范围输入；选择不完整时返回 { error }。
function buildScope(mode, stationIds, unitIds) {
  if (mode === 'ALL_COMPANY') return { scope: { mode } }
  if (mode === 'STATIONS') return stationIds.length ? { scope: { mode, station_ids: stationIds.slice(0, 50) } } : { error: '请至少选一个基地' }
  if (mode === 'UNITS') return unitIds.length ? { scope: { mode, unit_ids: unitIds.slice(0, 500) } } : { error: '请至少选一口塘' }
  return { error: '请先选择管哪些塘' }
}
const statusName = status => status === 'ACTIVE' ? '在用' : '已停用'
function memberView(m) {
  const scope = m.scope || {}
  return {
    ...m,
    roleName: roleName(m.role_code),
    statusName: statusName(m.status),
    active: m.status === 'ACTIVE',
    scopeLabel: scope.label || '未设置',
    phoneText: phoneText(m) || '未填写',
    wechatText: m.wechat_bound ? '已绑定' : '未登录过',
    display_name: m.display_name || '姓名待补充'
  }
}
function applicationView(a) {
  const base = a.station_name ? (/基地$/.test(a.station_name) ? a.station_name : a.station_name + '基地') : ''
  return { ...a, applicant_name: a.applicant_name || '待补姓名', phoneText: phoneText(a), wantText: base ? '申请加入' + base : '申请加入公司' }
}

// 显示用手机号（“我的账号”、人员名单、待批准）：去掉 +86，与电脑后台一致；只剩明文时本地打码。
function phoneText(me) {
  const masked = me && me.phone_masked
  if (masked) return String(masked).replace(/^\+86/, '')
  const phone = String(me && me.phone || '').replace(/^\+86/, '')
  return /^\d{11}$/.test(phone) ? phone.slice(0, 3) + '****' + phone.slice(-4) : ''
}

const api = {
  authority: async f => authorityView(await f.api.get('/me/member-authority')),
  structure: async (f, authority) => {
    const [stations, units] = await Promise.all([allItems(f.api, '/stations'), allItems(f.api, '/units')])
    const stationRows = stationChoices(authority, stations)
    return { stations: stationRows, units: unitChoices(stationRows, units) }
  },
  members: (f, { q = '', cursor = '', limit = 30 } = {}) => f.api.get('/members' + f.query({ q, cursor, limit })),
  member: async (f, id) => memberView(await f.api.get('/members/' + encodeURIComponent(id))),
  pending: async f => (await allItems(f.api, '/join-requests?status=PENDING')).map(applicationView),
  phoneCheck: (f, phone) => f.api.post('/members/phone-check', { phone }),
  add: (f, body) => f.api.post('/members', body),
  assign: (f, id, body) => f.api.request('/members/' + encodeURIComponent(id) + '/assignment', { method: 'PUT', data: body }),
  patch: (f, id, body) => f.api.patch('/members/' + encodeURIComponent(id), body),
  unbind: (f, id, body) => f.api.post('/members/' + encodeURIComponent(id) + '/wechat-unbind', body),
  decide: (f, id, body) => f.api.post('/join-requests/' + encodeURIComponent(id) + '/decision', body)
}
module.exports = { api, phoneText, roleName, normalizePhone, phoneValid, authorityView, roleCards, scopeOptions, defaultScopeMode, stationChoices, unitChoices, buildScope, memberView, applicationView, statusName, SCOPE_LABEL }
