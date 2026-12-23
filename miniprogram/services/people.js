// 人员管理（场长管本基地的人）：接口封装与界面用的纯函数。接口形状见第四期计划“接口”一节（F1–F13）。
// 越界一律由服务端拒绝；这里只负责不把越界的选项摆出来，并把服务端的中文原因原样交给页面。
const roleDefs = require('./roles')
const { allItems } = require('./pagination')
const { compare } = require('./list-view')

const ORDER = ['FARMER', 'TECHNICIAN', 'MANAGER', 'WAREHOUSE', 'EQUIPMENT', 'OBSERVER', 'SCREEN_VIEWER']
const DESC = {
  MANAGER: '管本基地的人和塘',
  TECHNICIAN: '看水质、做检测、处理预警',
  FARMER: '塘头记录：喂料、记死鱼、拍照',
  WAREHOUSE: '管仓库的进出',
  EQUIPMENT: '管设备与网关',
  OBSERVER: '只能查看，不能修改',
  SCREEN_VIEWER: '只能在电脑或大屏上看大屏',
  COMPANY_ADMIN: '管全公司的人、塘和设置'
}
const SCOPE_LABEL = { ALL_COMPANY: '全公司', STATIONS: '整个基地', UNITS: '指定的塘' }
// 锦鲤公司只用两种职责，叫法改成“管理员”“员工”；其余职责（如变成锦鲤公司前就有的）照原名显示。
const KOI_NAMES = { COMPANY_ADMIN: '管理员', FARMER: '员工' }
const KOI_DESC = { COMPANY_ADMIN: '管全公司的人、鱼池和设置', FARMER: '看水质、处理预警、填手工水质、拍照建档和报修' }
const roleName = (code, koi) => koi === true && KOI_NAMES[code] || roleDefs.nameOf(code)
// 是否锦鲤公司：由 farm.isKoi() 判断（读不到按水产公司）。
const koiOf = f => !!(f && typeof f.isKoi === 'function' && f.isKoi() === true)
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
// extra：改职责时对方现在的职责不在可选里（如公司超级管理员），也摆出来并默认选中，免得看起来像“没职责”。
// koi：锦鲤公司只列“员工”（养殖员），对方现在是公司超级管理员时把“管理员”也摆出来——仍按原规则，小程序里不能新设公司超级管理员。
function roleCards(authority, selected, extra, koi) {
  if (koi === true) {
    const codes = (extra === 'COMPANY_ADMIN' ? ['COMPANY_ADMIN'] : []).concat(authority.assignable.includes('FARMER') ? ['FARMER'] : [])
    return codes.map(code => ({ code, name: roleName(code, true), desc: KOI_DESC[code], selected: code === selected }))
  }
  const codes = ORDER.filter(code => authority.assignable.includes(code))
  if (extra && !codes.includes(extra)) codes.unshift(extra)
  return codes.map(code => ({ code, name: roleName(code), desc: DESC[code] || '', selected: code === selected }))
}
// 只看 / 只看大屏说“能看”，其他职责说“能管”。
const watcher = role => role === 'OBSERVER' || role === 'SCREEN_VIEWER'
const scopeTitle = role => watcher(role) ? '能看的范围' : '能管的范围'
// 每个范围选项下面一行大白话说明。
function scopeDesc(role, mode) {
  const v = watcher(role) ? '看' : '管'
  if (role === 'SCREEN_VIEWER') return mode === 'ALL_COMPANY' ? '能看全公司的大屏' : '能看选中基地的大屏'
  if (role === 'WAREHOUSE') return mode === 'ALL_COMPANY' ? '能管全公司所有基地的仓库' : '能管选中基地的仓库'
  if (role === 'MANAGER') return mode === 'ALL_COMPANY' ? '能管全公司所有基地的人和塘' : '能管选中基地的人和塘，以后新建的塘也算'
  if (mode === 'ALL_COMPANY') return '能' + v + '公司所有基地和塘，以后新建的也算'
  if (mode === 'STATIONS') return '能' + v + '选中基地里的所有塘，以后新建的塘也算'
  return '只能' + v + '下面勾选的塘'
}
// 默认“整个基地”排第一；场长不能选全公司；场长 / 仓管员 / 只看大屏不挑塘；公司超级管理员管全公司，不用选范围。
function scopeOptions(role, authority) {
  if (role === 'COMPANY_ADMIN') return []
  const limited = role === 'MANAGER' || role === 'WAREHOUSE'
  const modes = ['STATIONS']
  if (!limited && role !== 'SCREEN_VIEWER') modes.push('UNITS')
  if (authority.kind === 'SUPER_ADMIN') modes.push('ALL_COMPANY')
  return modes.map(mode => ({ mode, label: SCOPE_LABEL[mode], desc: scopeDesc(role, mode) }))
}
// 默认永远是“整个基地”，不默认全公司。
function defaultScopeMode(options) {
  return (options.find(o => o.mode === 'STATIONS') || options[0] || {}).mode || ''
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
    .map(u => ({ unit_id: u.unit_id, name: u.name || '未命名塘', station_id: u.station_id, stationName: names.get(u.station_id) })).sort(byName)
}
// 名字里的数字按大小排：2 号塘在 10 号塘前面
const byName = (a, b) => compare(String(a.name), String(b.name))
// 搜索：几个词都要有；不分大小写和空格
function finder(q) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean)
  return text => { const hay = String(text).replace(/\s+/g, '').toLowerCase(); return words.every(word => hay.includes(word)) }
}
// “指定的塘”按基地分组。q 搜塘名和基地名；only 只看已选；open 是展开着的基地；shown 是每组先画几口。
// 搜索或只看已选时，组里只剩符合的，组按钮也只管这些，所以按钮上写明是几口。
const SHOWN = 30
function unitGroups(stationRows, units, picked, { q = '', only = false, open = new Set(), shown = {} } = {}) {
  const match = finder(q), narrow = !!(q || only)
  return (stationRows || []).map(s => {
    const rows = (units || []).filter(u => u.station_id === s.station_id)
    const found = narrow ? rows.filter(u => (!only || picked.has(u.unit_id)) && match(u.name + '|' + s.name)) : rows
    const limit = shown[s.station_id] || SHOWN, opened = narrow || open.has(s.station_id)
    const allChecked = found.length > 0 && found.every(u => picked.has(u.unit_id))
    return {
      station_id: s.station_id, name: s.name, total: rows.length, found: found.length, picked: rows.filter(u => picked.has(u.unit_id)).length, open: opened, narrow, allChecked,
      action: groupAction(narrow, allChecked, found.length),
      units: opened ? found.slice(0, limit).map(u => ({ unit_id: u.unit_id, name: u.name, checked: picked.has(u.unit_id) })) : [], more: opened ? Math.max(0, found.length - limit) : 0
    }
  }).filter(g => g.found)
}
const groupAction = (narrow, all, count) => narrow ? (all ? '取消这 ' : '选上这 ') + count + ' 口' : all ? '取消全选' : '全选本基地'
// 选基地、选塘上面的工具条（components/list-bar）：条数少时不出现
function pickBar({ name, search, q, only, total, count }) {
  const visible = total > 8 || !!q || only
  return { visible, name, search, q, groups: [], chips: [], sorts: [], total: '', tabs: visible ? [{ key: 'only', value: only ? '1' : '', all: '全部', count: total, options: [{ value: '1', label: '只看已选', count }] }] : [] }
}
// 名单筛职责的选项
const roleOptions = koi => (koi === true ? ['COMPANY_ADMIN', 'FARMER'] : ['COMPANY_ADMIN', ...ORDER]).map(code => ({ value: code, label: roleName(code, koi) }))
// 服务端一个人最多收这么多；超出时拦住说清楚，不能悄悄少给。
const MAX_STATIONS = 50, MAX_UNITS = 500
// 把页面上的选择组装成服务端的范围输入；选择不完整时返回 { error }。
function buildScope(mode, stationIds, unitIds) {
  if (mode === 'ALL_COMPANY') return { scope: { mode } }
  if (mode === 'STATIONS') {
    if (stationIds.length > MAX_STATIONS) return { error: '一个人最多选 ' + MAX_STATIONS + ' 个基地，现在选了 ' + stationIds.length + ' 个，请去掉 ' + (stationIds.length - MAX_STATIONS) + ' 个' }
    return stationIds.length ? { scope: { mode, station_ids: stationIds } } : { error: '请至少选一个基地' }
  }
  if (mode === 'UNITS') {
    if (unitIds.length > MAX_UNITS) return { error: '一个人最多选 ' + MAX_UNITS + ' 口塘，现在选了 ' + unitIds.length + ' 口，请去掉 ' + (unitIds.length - MAX_UNITS) + ' 口，或者改选“整个基地”' }
    return unitIds.length ? { scope: { mode, unit_ids: unitIds } } : { error: '请至少选一口塘' }
  }
  return { error: '请先选范围' }
}
const statusName = status => status === 'ACTIVE' ? '在用' : '已停用'
function memberView(m, koi) {
  const scope = m.scope || {}
  return {
    ...m,
    roleName: roleName(m.role_code, koi),
    statusName: statusName(m.status),
    active: m.status === 'ACTIVE',
    scopeLabel: scope.label || '未设置',
    phoneText: phoneText(m) || '未填写',
    phoneTail: (phoneText(m).match(/(\d{4})$/) || [])[1] || '',
    wechatText: m.wechat_bound ? '已绑定' : '还没用微信登录过',
    display_name: m.display_name || '姓名待补充'
  }
}
function applicationView(a) {
  const base = a.station_name ? (/基地$/.test(a.station_name) ? a.station_name : a.station_name + '基地') : ''
  return { ...a, applicant_name: a.applicant_name || '待补姓名', phoneText: phoneText(a), wantText: base ? '申请加入' + base : '申请加入公司', needsBase: !a.station_id }
}
// 管不了这个人时，按页面已有的信息猜一个原因（服务端仍是最终判断）；猜不出就用通用说法。
const FALLBACK_REFUSAL = '你不能管理这个人，请由公司超级管理员处理。'
function manageRefusal(member, authority) {
  const m = member || {}
  if (m.can_manage || m.is_self) return ''
  if (!authority || authority.kind !== 'STATION_MANAGER') return FALLBACK_REFUSAL
  if (['MANAGER', 'COMPANY_ADMIN'].includes(m.role_code) || m.is_company_permission_owner) return '场长和公司超级管理员只能由公司超级管理员管理'
  const scope = m.scope || {}
  if (scope.mode === 'ALL_COMPANY' || (scope.station_ids || []).some(id => !authority.stationIds.includes(id))) return '这个人还管别的基地，请由公司超级管理员处理'
  return FALLBACK_REFUSAL
}
// 没有权限 / 管不了 / 人不在了：重试没用，只给“返回”。
const DENIED = ['CANNOT_CHANGE_SELF', 'SCOPE_FORBIDDEN', 'MEMBER_OUTSIDE_STATION', 'ROLE_NOT_ASSIGNABLE', 'SCOPE_OUTSIDE_STATION', 'MEMBER_NOT_FOUND']
const isDenied = error => !!error && (error.denied === true || error.status === 403 || error.status === 404 || DENIED.includes(error.reason_code))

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
  // 默认新加入的排最前（-joined_at）；status 只能一个值：ACTIVE / SUSPENDED / LEFT。
  members: (f, { q = '', status = '', sort = '-joined_at', cursor = '', limit = 20, role_code = '', station_id = '' } = {}) => f.api.get('/members' + f.query({ q, status, sort, cursor, limit, role_code, station_id })),
  stations: async (f, authority) => stationChoices(authority, await allItems(f.api, '/stations')),
  member: async (f, id) => memberView(await f.api.get('/members/' + encodeURIComponent(id)), koiOf(f)),
  pending: async f => (await allItems(f.api, '/join-requests?status=PENDING')).map(applicationView),
  phoneCheck: (f, phone) => f.api.post('/members/phone-check', { phone }),
  add: (f, body) => f.api.post('/members', body),
  assign: (f, id, body) => f.api.request('/members/' + encodeURIComponent(id) + '/assignment', { method: 'PUT', data: body }),
  patch: (f, id, body) => f.api.patch('/members/' + encodeURIComponent(id), body),
  unbind: (f, id, body) => f.api.post('/members/' + encodeURIComponent(id) + '/wechat-unbind', body),
  decide: (f, id, body) => f.api.post('/join-requests/' + encodeURIComponent(id) + '/decision', body)
}
module.exports = { api, phoneText, roleName, koiOf, normalizePhone, phoneValid, authorityView, roleCards, scopeOptions, scopeTitle, scopeDesc, defaultScopeMode, unitGroups, groupAction, pickBar, finder, roleOptions, manageRefusal, isDenied, stationChoices, unitChoices, buildScope, memberView, applicationView, statusName, SCOPE_LABEL }
