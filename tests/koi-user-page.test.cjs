// 锦鲤公司：“我的”页多一组“鱼池”入口、隐藏批次历史和报告；复用页面把“塘”叫成“鱼池”；人员只列“管理员”“员工”。
// 水产公司看到的和改动前完全一样。只用内存替身，不访问 HTTP、数据库或微信。
const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '../miniprogram')
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
const list = items => ({ items, has_more: false })

function load(route, farm, wxStub = {}) {
  let definition
  const saved = { Page: global.Page, wx: global.wx }
  global.Page = def => { definition = def }
  global.wx = { showToast() {}, navigateTo() {}, showModal() {}, scanCode() {}, stopPullDownRefresh() {}, setNavigationBarTitle() {}, navigateBack() {}, switchTab() {}, ...wxStub }
  const target = path.join(ROOT, route + '.js')
  const original = Module._load
  Module._load = function (request, parent, ...rest) {
    if (/\/services\/farm$/.test(request)) return farm
    return original.call(this, request, parent, ...rest)
  }
  try { delete require.cache[target]; require(target) } finally { Module._load = original; global.Page = saved.Page }
  const page = { ...definition, data: JSON.parse(JSON.stringify(definition.data)), hidden: false }
  page.setData = function (patch) { for (const [key, value] of Object.entries(patch)) { const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.'); let at = this.data; for (const part of parts.slice(0, -1)) at = at[part]; at[parts.at(-1)] = value } }
  return page
}

const SUPER = { kind: 'SUPER_ADMIN', station_ids: [], all_company: true, can_adjust: true, assignable_roles: ['COMPANY_ADMIN', 'MANAGER', 'TECHNICIAN', 'FARMER', 'WAREHOUSE', 'EQUIPMENT', 'OBSERVER'], pending_count: 0 }
const member = extra => ({ membership_id: 'm1', user_id: 'u1', display_name: '示例成员甲', role_code: 'FARMER', status: 'ACTIVE', version: 3, phone_masked: '+86138****0000', wechat_bound: true, scope: { mode: 'STATIONS', station_ids: ['east'], unit_ids: [], label: '东平基地' }, can_manage: true, is_self: false, ...extra })

function farmStub(type, { permissions = {}, members = [member()] } = {}) {
  const koi = type === 'KOI'
  const scope = { authMode: 'WECHAT_BEARER', userId: 'me', organizationId: 'org1', generation: 1, company: { name: '华海' } }
  const bootstrap = { organization: { business_type: type }, member: { role_code: 'MANAGER', is_company_permission_owner: false }, units: [] }
  return {
    config: {}, uuid: () => 'cmd', displayError: e => e.message, query: () => '',
    session: { snapshot: () => ({ ...scope }), publicSnapshot: () => ({ ...scope }), load: (k, d) => k === 'bootstrap' ? bootstrap : d, matches: () => true },
    tab() {}, permissions: () => permissions, requireCompany: () => true,
    isKoi: () => koi, words: () => ({ unit: koi ? '鱼池' : '塘' }), businessType: () => type,
    queue: { list: () => [], subscribe: () => () => {} },
    sessionExpired: () => false, error: (p, e) => p.setData({ loading: false, error: e.message }),
    items: r => (Array.isArray(r) ? r : (r && r.items) || []),
    api: {
      get: async p => {
        if (p === '/me') return { user_id: 'me', display_name: '王场长', version: 2 }
        if (p === '/me/member-authority') return SUPER
        if (p === '/stations') return list([{ station_id: 'east', name: '东平基地', status: 'ACTIVE' }])
        if (p === '/units') return list([])
        if (p.startsWith('/members/')) return members[0]
        if (p.startsWith('/members')) return list(members)
        if (p.startsWith('/join-requests')) return list([])
        return {}
      },
      post: async () => ({}), patch: async () => ({}),
    },
    route() {},
  }
}

test('锦鲤公司“我的”页：多一组鱼池（鱼池管理、设备与报修），不显示批次历史和报告', async () => {
  const page = load('pages/user/index', farmStub('KOI', { permissions: { 'structure.unit.read': true, 'production.read': true, 'reports.read': true } }))
  await page.reload(); await flush()
  assert.deepEqual(page.data.koiEntries.map(e => [e.name, e.url]), [['鱼池管理', '/pages/company/structure/index'], ['设备与报修', '/pages/devices/index']])
  assert.equal(page.data.showBatchHistory, false)
  assert.equal(page.data.showReports, false)
  // 没有结构查看权限时不摆“鱼池管理”
  const limited = load('pages/user/index', farmStub('KOI', { permissions: {} }))
  await limited.reload(); await flush()
  assert.deepEqual(limited.data.koiEntries.map(e => e.name), ['设备与报修'])
})

test('水产公司“我的”页不变：没有鱼池组，批次历史和报告照旧按权限', async () => {
  const page = load('pages/user/index', farmStub('AQUACULTURE', { permissions: { 'structure.unit.read': true, 'production.read': true, 'reports.read': true } }))
  await page.reload(); await flush()
  assert.deepEqual(page.data.koiEntries, [])
  assert.equal(page.data.showBatchHistory, true)
  assert.equal(page.data.showReports, true)
  const none = load('pages/user/index', farmStub('AQUACULTURE', { permissions: {} }))
  await none.reload(); await flush()
  assert.equal(none.data.showBatchHistory, false)
  assert.equal(none.data.showReports, false)
  const wxml = fs.readFileSync(path.join(ROOT, 'pages/user/index.wxml'), 'utf8')
  assert.match(wxml, /wx:if="\{\{showBatchHistory\}\}"/)
  assert.match(wxml, /koiEntries/)
})

test('添加人员：锦鲤公司只列“员工”；改公司超级管理员的职责时列“管理员”“员工”；水产公司不变', async () => {
  const koiAdd = load('people/add/index', farmStub('KOI'))
  await koiAdd.onShow(); await flush()
  assert.deepEqual(koiAdd.data.roles.map(r => r.name), ['员工'])
  const koiEdit = load('people/add/index', farmStub('KOI', { members: [member({ role_code: 'COMPANY_ADMIN' })] }))
  koiEdit.onLoad({ member: 'm1' }); await koiEdit.onShow(); await flush()
  assert.deepEqual(koiEdit.data.roles.map(r => r.name), ['管理员', '员工'])
  assert.equal(koiEdit.data.roleCode, 'COMPANY_ADMIN')
  const aqua = load('people/add/index', farmStub('AQUACULTURE'))
  await aqua.onShow(); await flush()
  assert.deepEqual(aqua.data.roles.map(r => r.name), ['养殖员', '技术员', '场长', '仓管员', '设备员', '只看'])
})

test('人员名单和资料：锦鲤公司显示“管理员”“员工”，别的职责照实显示；水产公司不变', async () => {
  const rows = [member(), member({ membership_id: 'm2', role_code: 'COMPANY_ADMIN' }), member({ membership_id: 'm3', role_code: 'MANAGER' })]
  const koiList = load('people/list/index', farmStub('KOI', { members: rows }))
  await koiList.onShow(); await flush()
  assert.deepEqual(koiList.data.members.items.map(m => m.roleName), ['员工', '管理员', '场长'])
  const aquaList = load('people/list/index', farmStub('AQUACULTURE', { members: rows }))
  await aquaList.onShow(); await flush()
  assert.deepEqual(aquaList.data.members.items.map(m => m.roleName), ['养殖员', '公司超级管理员', '场长'])
  const koiPerson = load('people/person/index', farmStub('KOI'))
  koiPerson.onLoad({ id: 'm1' }); await koiPerson.onShow(); await flush()
  assert.equal(koiPerson.data.member.roleName, '员工')
  const aquaPerson = load('people/person/index', farmStub('AQUACULTURE'))
  aquaPerson.onLoad({ id: 'm1' }); await aquaPerson.onShow(); await flush()
  assert.equal(aquaPerson.data.member.roleName, '养殖员')
})

test('复用页面叫法：锦鲤公司“塘”显示为“鱼池”，导航栏标题跟着改；水产公司不变', async () => {
  for (const route of ['pages/devices/index', 'pages/alerts/pond/index', 'pages/company/structure/index']) {
    const wxml = fs.readFileSync(path.join(ROOT, route + '.wxml'), 'utf8')
    assert.doesNotMatch(wxml.replace(/\{\{[^}]*\}\}/g, ''), /塘/, route + ' 界面文字里不能写死“塘”')
  }
  const titles = []
  const wx = { setNavigationBarTitle: o => titles.push(o.title) }
  const koiDevices = load('pages/devices/index', farmStub('KOI'), wx)
  koiDevices.onLoad({ unit_id: 'u9' }); koiDevices.onShow()
  assert.equal(koiDevices.data.words.unit, '鱼池'); assert.equal(koiDevices.data.unitName, '本鱼池')
  const aquaDevices = load('pages/devices/index', farmStub('AQUACULTURE'), wx)
  aquaDevices.onLoad({ unit_id: 'u9' }); aquaDevices.onShow()
  assert.equal(aquaDevices.data.words.unit, '塘'); assert.equal(aquaDevices.data.unitName, '本塘')

  titles.length = 0
  const koiAlerts = load('pages/alerts/pond/index', farmStub('KOI'), wx)
  koiAlerts.onLoad({}); koiAlerts.onShow()
  assert.equal(koiAlerts.data.words.unit, '鱼池'); assert.deepEqual(titles, ['本鱼池提醒'])
  titles.length = 0
  const aquaAlerts = load('pages/alerts/pond/index', farmStub('AQUACULTURE'), wx)
  aquaAlerts.onLoad({}); aquaAlerts.onShow()
  assert.equal(aquaAlerts.data.words.unit, '塘'); assert.deepEqual(titles, [])

  titles.length = 0
  const koiStructure = load('pages/company/structure/index', farmStub('KOI'), wx)
  koiStructure.onShow()
  assert.equal(koiStructure.data.title, '基地与鱼池/地块'); assert.equal(koiStructure.data.registryText, '鱼池档案'); assert.doesNotMatch(koiStructure.data.description, /塘/)
  assert.deepEqual(titles, ['基地与鱼池/地块'])
  titles.length = 0
  const aquaStructure = load('pages/company/structure/index', farmStub('AQUACULTURE'), wx)
  aquaStructure.onShow()
  assert.equal(aquaStructure.data.title, '基地与塘口/地块'); assert.equal(aquaStructure.data.registryText, '塘口档案')
  assert.equal(aquaStructure.data.description, '塘口档案可在这里维护；基地、管理组和设备绑定请在电脑后台管理。')
  assert.deepEqual(titles, [])
})

test('电脑后台身份恢复失败：清掉权限的同时收起批次历史、报告和鱼池入口', async () => {
  const farm = farmStub('AQUACULTURE', { permissions: { 'production.read': true, 'reports.read': true } })
  const page = load('pages/user/index', farm)
  await page.reload(); await flush()
  assert.equal(page.data.showBatchHistory, true); assert.equal(page.data.showReports, true)
  farm.session.snapshot = () => ({ authMode: 'IAM_COOKIE', userId: 'me', organizationId: 'org1', generation: 1 })
  farm.ensureAdminSession = async () => { throw new Error('后台身份恢复失败') }
  await page.reload(); await flush()
  assert.equal(page.data.error, '后台身份恢复失败')
  assert.deepEqual(page.data.permissions, {})
  assert.deepEqual(page.data.koiEntries, [])
  assert.equal(page.data.showBatchHistory, false); assert.equal(page.data.showReports, false)
})

test('锦鲤公司“员工”的职责说明', async () => {
  const P = require('../miniprogram/services/people')
  assert.equal(P.roleCards({ assignable: ['FARMER'] }, '', '', true)[0].desc, '看水质、处理预警、填手工水质、拍照建档和报修')
})


test('“我的”身份卡：锦鲤公司按“管理员”“员工”叫；水产公司照原名', async () => {
  const withRole = (type, role, owner = false) => {
    const stub = farmStub(type)
    const boot = { organization: { business_type: type }, member: { role_code: role, is_company_permission_owner: owner }, units: [] }
    stub.session.load = (k, d) => k === 'bootstrap' ? boot : d
    return load('pages/user/index', stub)
  }
  // 管理员 = 公司超级管理员（is_company_permission_owner）
  const cases = [['KOI', 'FARMER', false, '员工'], ['KOI', 'COMPANY_ADMIN', true, '管理员'],
    ['AQUACULTURE', 'FARMER', false, '养殖员'], ['AQUACULTURE', 'MANAGER', false, '场长'],
    ['AQUACULTURE', 'COMPANY_ADMIN', true, '公司超级管理员']]
  for (const [type, role, owner, expected] of cases) {
    const page = withRole(type, role, owner)
    await page.reload(); await flush()
    assert.equal(page.data.roleText, expected, type + ' ' + role)
  }
})
