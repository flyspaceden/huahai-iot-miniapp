// 人员管理（场长管本基地的人）：名单、分步添加、通过申请、人员资料。页面用假 f.api，越界由服务端拒绝，这里只验证主流程和不摆出越界选项。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')
const root = path.join(__dirname, '../miniprogram')
const list = items => ({ items, has_more: false })
const SUPER = { kind: 'SUPER_ADMIN', station_ids: [], all_company: true, can_adjust: true, assignable_roles: ['COMPANY_ADMIN', 'MANAGER', 'TECHNICIAN', 'FARMER', 'WAREHOUSE', 'EQUIPMENT', 'OBSERVER'], pending_count: 1 }
const MANAGER = { kind: 'STATION_MANAGER', station_ids: ['east'], all_company: false, can_adjust: false, assignable_roles: ['TECHNICIAN', 'FARMER', 'WAREHOUSE', 'EQUIPMENT', 'OBSERVER'], pending_count: 0 }
const stations = [{ station_id: 'east', name: '东平基地', status: 'ACTIVE' }, { station_id: 'west', name: '西平基地', status: 'ACTIVE' }]
const units = [{ unit_id: 'e1', name: '东1塘', station_id: 'east', status: 'ACTIVE' }, { unit_id: 'e2', name: '东2塘', station_id: 'east', status: 'ACTIVE' }, { unit_id: 'w1', name: '西1塘', station_id: 'west', status: 'ACTIVE' }]
const member = (extra = {}) => ({ membership_id: 'm1', user_id: 'u1', display_name: '示例成员甲', role_code: 'FARMER', status: 'ACTIVE', version: 3, phone_masked: '+86138****0000', wechat_bound: true, scope: { mode: 'UNITS', station_ids: [], unit_ids: ['e1'], label: '东平基地 1 口塘' }, can_manage: true, is_self: false, ...extra })
const application = { request_id: 'r1', version: 2, applicant_name: '李四', phone_masked: '+86139****1111', station_id: 'east', station_name: '东平基地', note: '我是东平的养殖员' }

function fixture(route, { authority = SUPER, check = { outcome: 'NEW' }, members = [member()], left, stationRows = stations, unitRows = units, applications = [application], onPost, onPut, onPatch, modal = true, sheet = 0, content = 'x' } = {}) {
  const calls = [], writes = [], modals = [], navs = []
  let uuid = 0, page
  const f = {
    config: {}, uuid: () => 'cmd-' + ++uuid, displayError: e => e.message, query: v => '?' + Object.entries(v).filter(([, x]) => x !== '' && x !== undefined).map(([k, x]) => k + '=' + x).join('&'),
    error: (p, e) => p.setData({ loading: false, error: e.message }), requireCompany: () => true,
    session: { snapshot: () => ({ userId: 'me', organizationId: 'org', generation: 1 }), matches: () => true },
    api: {
      async get(url) {
        calls.push(url)
        if (url === '/me/member-authority') return authority
        if (url.startsWith('/members?')) return list(left && url.includes('status=LEFT') ? left : members)
        if (url.startsWith('/members/')) return members[0]
        if (url.startsWith('/join-requests')) return list(applications)
        if (url === '/stations') return list(stationRows)
        if (url === '/units') return list(unitRows)
        throw new Error('unexpected GET ' + url)
      },
      async post(url, body) { writes.push({ method: 'POST', url, body: structuredClone(body) }); if (onPost) return onPost(url, body); return url === '/members/phone-check' ? check : url === '/members' ? { outcome: 'CREATED', member: member({ display_name: body.display_name }) } : { member: member() } },
      async patch(url, body) { writes.push({ method: 'PATCH', url, body: structuredClone(body) }); if (onPatch) return onPatch(url, body); return member() },
      async request(url, o) { writes.push({ method: o.method, url, body: structuredClone(o.data) }); if (onPut) return onPut(url, o.data); return { member: member() } }
    }
  }
  const toasts = []
  const wx = { showModal: o => { modals.push(o); o.success({ confirm: modal, content }) }, showActionSheet: o => { modals.push(o); o.success({ tapIndex: sheet }) }, showToast: o => toasts.push(o.title), pageScrollTo() {}, navigateTo: o => navs.push(['to', o.url]), redirectTo: o => navs.push(['redirect', o.url]), navigateBack: () => navs.push(['back']) }
  const file = path.join(root, route, 'index.js')
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { Page: v => { page = v }, wx, console, setTimeout, clearTimeout, require: n => n.endsWith('/farm') ? f : require(path.resolve(path.dirname(file), n)) })
  page.data = structuredClone(page.data); page.setData = v => { for (const [key, value] of Object.entries(v)) { const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.'); let at = page.data; for (const part of parts.slice(0, -1)) at = at[part]; at[parts.at(-1)] = value } }
  return { page, f, calls, writes, modals, navs, toasts }
}
const typed = (page, field, value) => page.input({ currentTarget: { dataset: { field } }, detail: { value } })
const tap = (key, value) => ({ currentTarget: { dataset: { [key]: value } } })

test('名单页：待批准卡片、名单、添加入口；通过与不通过', async () => {
  const fx = fixture('people/list')
  await fx.page.onShow()
  assert.equal(fx.page.data.allowed, true)
  assert.equal(fx.page.data.applications[0].wantText, '申请加入东平基地')
  assert.equal(fx.page.data.members.items[0].roleName, '养殖员')
  fx.page.approve(tap('id', 'r1'))
  assert.deepEqual(fx.navs.at(-1), ['to', '/people/add/index?request=r1'])
  fx.page.add(); assert.deepEqual(fx.navs.at(-1), ['to', '/people/add/index'])
  fx.page.reject(tap('id', 'r1')); await new Promise(r => setImmediate(r))
  assert.equal(fx.writes.at(-1).url, '/join-requests/r1/decision')
  assert.deepEqual({ ...fx.writes.at(-1).body, client_command_id: undefined }, { client_command_id: undefined, expected_version: 2, decision: 'REJECTED', reason: '不是本基地的人' })
  assert.equal(fx.page.data.pendingCount, 0, '只去掉处理完的那条')
  assert.equal(fx.calls.filter(u => u.startsWith('/members?')).length, 1, '不整页重读')
})

test('名单页：没有管人权限时不读名单也不摆添加入口', async () => {
  const fx = fixture('people/list', { authority: { kind: 'NONE' } })
  await fx.page.onShow()
  assert.equal(fx.page.data.allowed, false)
  assert.match(fx.page.data.error, /没有人员管理权限/)
  assert.ok(!fx.calls.some(u => u.startsWith('/members')))
})

test('添加人员两步：手机号检查 → 职责和范围同一页 → 提交；默认整个基地，可改指定的塘', async () => {
  const fx = fixture('people/add')
  await fx.page.onShow()
  assert.equal(fx.page.data.step, 1); assert.equal(fx.page.data.showSteps, true)
  assert.ok(!fx.page.data.roles.some(r => r.code === 'COMPANY_ADMIN'), '小程序不能添加公司超级管理员')
  typed(fx.page, 'name', '示例成员甲'); typed(fx.page, 'phone', '13800000000')
  await fx.page.next()
  assert.deepEqual(fx.writes[0], { method: 'POST', url: '/members/phone-check', body: { phone: '13800000000' } })
  assert.equal(fx.page.data.step, 2)
  await fx.page.next(); assert.equal(fx.page.data.step, 2); assert.match(fx.page.data.error, /职责/)
  fx.page.chooseRole(tap('code', 'FARMER'))
  assert.equal(fx.page.data.scopeMode, 'STATIONS'); assert.equal(fx.page.data.scopeTitle, '能管的范围')
  fx.page.chooseMode(tap('mode', 'UNITS'))
  fx.page.toggleUnit(tap('id', 'e1')); fx.page.toggleUnit(tap('id', 'e2'))
  assert.equal(fx.page.data.unitGroups.find(g => g.station_id === 'east').allChecked, true)
  await fx.page.next()
  const body = fx.writes.at(-1).body
  assert.equal(fx.writes.at(-1).url, '/members')
  assert.deepEqual({ ...body, client_command_id: typeof body.client_command_id }, { client_command_id: 'string', display_name: '示例成员甲', phone: '13800000000', role_code: 'FARMER', scope: { mode: 'UNITS', unit_ids: ['e1', 'e2'] } })
  assert.match(fx.page.data.done.text, /已添加 示例成员甲/)
  assert.equal(fx.page.data.done.hint, '请让他用微信打开小程序，用手机号 138****0000 验证后就能直接进入公司')
})

test('手机号已在本公司：停在第①步，显示姓名职责，能管就给“改职责和塘”', async () => {
  const fx = fixture('people/add', { check: { outcome: 'ACTIVE_HERE', display_name: '示例成员甲', member: member() } })
  await fx.page.onShow(); typed(fx.page, 'name', '示例成员甲'); typed(fx.page, 'phone', '13800000000')
  await fx.page.next()
  assert.equal(fx.page.data.step, 1)
  assert.equal(fx.page.data.error, '这个手机号已在本公司：示例成员甲，养殖员')
  assert.equal(fx.page.data.canMemberLink, true)
  fx.page.openExisting(); assert.deepEqual(fx.navs.at(-1), ['redirect', '/people/add/index?member=m1'])
})

test('手机号不能添加（如保险公司的人）：停在第①步，提示联系平台', async () => {
  const fx = fixture('people/add', { check: { outcome: 'NOT_ADDABLE' } })
  await fx.page.onShow(); typed(fx.page, 'name', '示例成员甲'); typed(fx.page, 'phone', '13800000000')
  await fx.page.next()
  assert.equal(fx.page.data.step, 1)
  assert.equal(fx.page.data.error, '这个手机号不能添加，请联系平台')
  assert.equal(fx.writes.length, 1)
})

test('手机号是已停用的人：恢复或“是另一个人”（二次确认），选择随提交带上', async () => {
  const stopped = { outcome: 'STOPPED', display_name: '老王', stopped_here: true, can_be_new_person: true }
  const a = fixture('people/add', { check: stopped })
  await a.page.onShow(); typed(a.page, 'name', '新王'); typed(a.page, 'phone', '13800000000'); await a.page.next()
  assert.equal(a.page.data.step, 1); assert.equal(a.page.data.stoppedName, '老王')
  a.page.newPerson()
  assert.match(a.modals[0].content, /原来的人保留全部记录，但不能再用这个手机号登录/)
  assert.equal(a.page.data.ifStopped, 'NEW_PERSON'); assert.equal(a.page.data.step, 2)
  a.page.chooseRole(tap('code', 'OBSERVER')); assert.equal(a.page.data.scopeTitle, '能看的范围'); a.page.toggleStation(tap('id', 'east')); await a.page.next()
  assert.equal(a.writes.at(-1).body.if_stopped, 'NEW_PERSON')
  assert.deepEqual(a.writes.at(-1).body.scope, { mode: 'STATIONS', station_ids: ['east'] })
  // 对方别家仍在用：不给“是另一个人”，只能恢复
  const b = fixture('people/add', { check: { ...stopped, can_be_new_person: false } })
  await b.page.onShow(); typed(b.page, 'name', '新王'); typed(b.page, 'phone', '13800000000'); await b.page.next()
  assert.equal(b.page.data.canNewPerson, false)
  b.page.restoreStopped(); assert.equal(b.page.data.ifStopped, 'RESTORE')
})

test('场长：职责里没有场长，范围没有全公司，只列本基地的基地和塘', async () => {
  const fx = fixture('people/add', { authority: MANAGER })
  await fx.page.onShow()
  assert.ok(!fx.page.data.roles.some(r => ['MANAGER', 'COMPANY_ADMIN'].includes(r.code)))
  assert.deepEqual(fx.page.data.stations.map(s => s.station_id), ['east'])
  fx.page.chooseRole(tap('code', 'FARMER')); fx.page.chooseMode(tap('mode', 'UNITS'))
  assert.deepEqual(fx.page.data.unitGroups.flatMap(g => g.units.map(u => u.unit_id)), ['e1', 'e2'])
  assert.deepEqual(fx.page.data.scopeOptions.map(o => o.mode), ['STATIONS', 'UNITS'])
  fx.page.chooseRole(tap('code', 'WAREHOUSE'))
  assert.deepEqual(fx.page.data.scopeOptions.map(o => o.mode), ['STATIONS'])
  assert.equal(fx.page.data.stations[0].checked, true, '只有一个基地时直接选中')
})

test('超管：场长 / 仓管员只能全公司或整个基地，没有指定的塘', async () => {
  const fx = fixture('people/add')
  await fx.page.onShow()
  fx.page.chooseRole(tap('code', 'MANAGER'))
  assert.deepEqual(fx.page.data.scopeOptions.map(o => o.mode), ['STATIONS', 'ALL_COMPANY'])
  assert.equal(fx.page.data.scopeMode, 'STATIONS', '默认整个基地，不默认全公司')
})

test('通过申请：直接从选职责开始（一页，无步骤条），范围默认选申请的基地，提交带 scope 走决定接口', async () => {
  const fx = fixture('people/add')
  fx.page.onLoad({ request: 'r1' }); await fx.page.onShow()
  assert.equal(fx.page.data.mode, 'request'); assert.equal(fx.page.data.submitText, '通过并加入')
  assert.equal(fx.page.data.step, 2); assert.equal(fx.page.data.showSteps, false)
  fx.page.chooseRole(tap('code', 'TECHNICIAN'))
  assert.equal(fx.page.data.scopeMode, 'STATIONS')
  assert.deepEqual(fx.page.data.stations.filter(s => s.checked).map(s => s.station_id), ['east'])
  await fx.page.next()
  const w = fx.writes.at(-1)
  assert.equal(w.url, '/join-requests/r1/decision'); assert.ok(!fx.writes.some(x => x.url === '/members/phone-check'), '申请不再检查手机号')
  assert.deepEqual({ ...w.body, client_command_id: undefined }, { client_command_id: undefined, expected_version: 2, decision: 'APPROVED', reason: '通过', role_code: 'TECHNICIAN', scope: { mode: 'STATIONS', station_ids: ['east'] } })
})

test('改职责和塘：从第②步开始，带版本，走 assignment 接口；服务端拒绝时原样显示原因', async () => {
  const fx = fixture('people/add', { onPut: () => { throw Object.assign(new Error('这个人不只在你管的基地，请由公司超级管理员处理'), { reason_code: 'MEMBER_OUTSIDE_STATION', status: 403 }) } })
  fx.page.onLoad({ member: 'm1' }); await fx.page.onShow()
  assert.equal(fx.page.data.step, 2); assert.equal(fx.page.data.roleCode, 'FARMER'); assert.equal(fx.page.data.scopeMode, 'UNITS')
  assert.deepEqual(fx.page.data.unitGroups.flatMap(g => g.units).filter(u => u.checked).map(u => u.unit_id), ['e1'])
  fx.page.chooseRole(tap('code', 'TECHNICIAN')); await fx.page.next()
  const w = fx.writes.at(-1)
  assert.deepEqual({ method: w.method, url: w.url, v: w.body.expected_version, role: w.body.role_code }, { method: 'PUT', url: '/members/m1/assignment', v: 3, role: 'TECHNICIAN' })
  assert.match(fx.page.data.error, /不只在你管的基地/)
  assert.equal(fx.page.data.saving, false)
})

test('人员资料：解除微信登录先确认并写明后果；停用确认；别人的资料没有操作', async () => {
  const fx = fixture('people/person')
  fx.page.onLoad({ id: 'm1' }); await fx.page.onShow()
  assert.equal(fx.page.data.member.wechatText, '已绑定')
  fx.page.unbind(); await new Promise(r => setImmediate(r))
  assert.match(fx.modals[0].content, /立即退出/)
  assert.equal(fx.writes.at(-1).url, '/members/m1/wechat-unbind'); assert.equal(fx.writes.at(-1).body.expected_version, 3)
  fx.page.stop(); await new Promise(r => setImmediate(r))
  assert.equal(fx.writes.at(-1).method, 'PATCH'); assert.equal(fx.writes.at(-1).body.status, 'SUSPENDED')
  const wxml = fs.readFileSync(path.join(root, 'people/person/index.wxml'), 'utf8')
  assert.match(wxml, /wx:if="\{\{member\.can_manage && !member\.is_self\}\}"/)
})

test('恢复：原手机号已给了别人时（服务端要求）必须填新手机号', async () => {
  const gone = member({ status: 'SUSPENDED', phone_masked: null })
  const onPatch = (url, body) => { if (!body.phone) throw Object.assign(new Error('原手机号已给了别人，请填一个新手机号'), { reason_code: 'PHONE_REQUIRED_FOR_RESTORE' }); return member() }
  const fx = fixture('people/person', { members: [gone], onPatch })
  fx.page.onLoad({ id: 'm1' }); await fx.page.onShow()
  await fx.page.restore(); assert.equal(fx.page.data.restoring, true); assert.equal(fx.writes.length, 1)
  fx.page.phoneInput({ detail: { value: '12' } }); await fx.page.submitRestore(); assert.match(fx.page.data.error, /11 位/)
  fx.page.phoneInput({ detail: { value: '13900000009' } }); await fx.page.submitRestore()
  assert.deepEqual({ ...fx.writes.at(-1).body, client_command_id: undefined }, { client_command_id: undefined, expected_version: 3, status: 'ACTIVE', phone: '13900000009' })
})

test('“我的”里只有能管人的账号看到人员管理，并带待批准角标', async () => {
  const mk = authority => { const fx = fixture('pages/user', { authority }); fx.page.hidden = false; return fx }
  const a = mk(SUPER); await a.page.loadPeople(); assert.deepEqual([a.page.data.people.show, a.page.data.people.pending], [true, 1])
  const b = mk({ kind: 'NONE' }); await b.page.loadPeople(); assert.equal(b.page.data.people.show, false)
  assert.match(fs.readFileSync(path.join(root, 'pages/user/index.wxml'), 'utf8'), /wx:if="\{\{people\.show\}\}"/)
})

test('人员页面文案里没有后台账号 / 最高负责人 / IAM / 验证器 / 编号', () => {
  for (const file of ['people/list/index.wxml', 'people/add/index.wxml', 'people/person/index.wxml', 'people/list/index.js', 'people/add/index.js', 'people/person/index.js', 'services/people.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, file), 'utf8'), /后台账号|最高负责人|IAM|验证器|编号/, file)
  }
})

test('“我的账号”：手机号一行带“更换”，点击进入更换模式；手机号显示服务端脱敏号', () => {
  const fx = fixture('pages/user'); const nav = []
  fx.page.data.session = { userId: 'me' }
  const wx = { navigateTo: o => nav.push(o.url) }
  const file = path.join(root, 'pages/user/index.js'); let page
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { Page: v => { page = v }, wx, console, require: n => n.endsWith('/farm') ? fx.f : require(path.resolve(path.dirname(file), n)) })
  page.data = { session: { userId: 'me' } }; page.changePhone()
  assert.deepEqual(nav, ['/pages/bindPhone/index?mode=change'])
  assert.equal(require('../miniprogram/services/people').phoneText({ phone_masked: '+86138****0000' }), '138****0000')
  assert.match(fs.readFileSync(path.join(root, 'pages/user/index.wxml'), 'utf8'), /bindtap="changePhone"/)
})

test('职责选项包含只看大屏：服务端 editable:false 也保留，范围只给基地 / 全公司', () => {
  const roles = require(path.join(root, 'services/roles.js')), P = require(path.join(root, 'services/people.js'))
  const rows = [{ role_code: 'FARMER', name: '养殖员' }, { role_code: 'COMPANY_ADMIN', name: '公司超级管理员' }, { role_code: 'SCREEN_VIEWER', name: '只看大屏', editable: false }]
  assert.deepEqual(roles.normalize({ items: rows }).map(r => r.code), ['FARMER', 'SCREEN_VIEWER'])
  assert.ok(roles.fallback.some(r => r.code === 'SCREEN_VIEWER' && r.name === '只看大屏'))
  const cards = P.roleCards({ assignable: ['FARMER', 'SCREEN_VIEWER'] }, '')
  assert.ok(cards.some(c => c.code === 'SCREEN_VIEWER' && c.desc))
  assert.deepEqual(P.scopeOptions('SCREEN_VIEWER', { kind: 'SUPER_ADMIN' }).map(o => o.mode), ['STATIONS', 'ALL_COMPANY'])
  assert.deepEqual(P.scopeOptions('SCREEN_VIEWER', { kind: 'STATION_MANAGER' }).map(o => o.mode), ['STATIONS'])
})

test('只看大屏的人：工作台显示说明卡，底栏没有我的塘和照片', () => {
  const { visibleTabs, isScreenViewer } = require(path.join(root, 'services/permissions.js'))
  const boot = { member: { role_code: 'SCREEN_VIEWER', permissions: ['photos.read', 'production.read'] } }
  assert.equal(isScreenViewer(boot), true)
  assert.equal(isScreenViewer({ member: { role_code: 'FARMER' } }), false)
  const perms = { 'photos.read': true, 'production.read': true, 'structure.unit.read': true }
  assert.deepEqual(visibleTabs(perms, true, {}, true).map(t => t.text), ['工作台', '我的'])
  assert.ok(visibleTabs(perms, true, {}, false).some(t => t.text === '我的塘'))
  const wxml = fs.readFileSync(path.join(root, 'pages/home/index.wxml'), 'utf8')
  assert.match(wxml, /wx:if="\{\{screenOnly\}\}"[^\n]*你的职责是只看大屏[^\n]*请在电脑上打开大屏[^\n]*扫码登录电脑后台/)
})

// —— 2026-11-24 人员管理易用性改进 ——
test('名单：新加入的在最前、在用 / 已停用筛选（已停用 = 停用 + 离开）、标出“我”和手机尾号', async () => {
  const fx = fixture('people/list', { members: [member({ is_self: true })], left: [member({ membership_id: 'm9', status: 'LEFT' })] })
  await fx.page.onShow()
  assert.match(fx.calls.find(u => u.startsWith('/members?')), /status=ACTIVE&sort=-joined_at/)
  assert.equal(fx.page.data.members.items[0].phoneTail, '0000')
  fx.calls.length = 0
  await fx.page.changeList({ currentTarget: { dataset: { list: 'members' } }, detail: { type: 'pick', values: { state: 'STOPPED' } } })
  assert.match(fx.calls.filter(u => u.startsWith('/members?'))[0], /status=SUSPENDED/)
  assert.deepEqual(fx.page.data.members.items.map(m => m.membership_id).at(-1), 'm9', '停用的不满一屏就接着读离开的')
  assert.match(fx.calls.filter(u => u.startsWith('/members?')).at(-1), /status=LEFT/)
  assert.equal(fx.page.data.members.foot.state, 'end')
  const wxml = fs.readFileSync(path.join(root, 'people/list/index.wxml'), 'utf8')
  assert.match(wxml, /（我）/); assert.match(wxml, /办公室大屏幕账号请在电脑后台创建和管理/)
})

test('名单：场长名下没有基地时说明原因并收起添加；平台超管进来有“换公司”；不通过选“其他”不写也带原因', async () => {
  const none = fixture('people/list', { authority: { ...MANAGER, station_ids: [] } })
  await none.page.onShow()
  assert.equal(none.page.data.noStations, true)
  const wxml = fs.readFileSync(path.join(root, 'people/list/index.wxml'), 'utf8')
  assert.match(wxml, /wx:if="\{\{!noStations\}\}" class="btn btn-primary people-fab"/)
  assert.match(wxml, /你没有管理的基地，请联系公司超级管理员/)
  none.page.switchCompany(); assert.deepEqual(none.navs.at(-1), ['to', '/platform/companies/index?next=people'])
  const other = fixture('people/list', { sheet: 2, content: '  ' })
  await other.page.onShow()
  other.page.reject(tap('id', 'r1')); await new Promise(r => setImmediate(r))
  assert.equal(other.writes.at(-1).body.reason, '其他')
})

test('添加：手机号在本公司但不归你管，说清楚找公司超级管理员', async () => {
  const fx = fixture('people/add', { authority: MANAGER, check: { outcome: 'ACTIVE_HERE', display_name: '张三' } })
  await fx.page.onShow(); typed(fx.page, 'name', '张三'); typed(fx.page, 'phone', '13800000000'); await fx.page.next()
  assert.equal(fx.page.data.error, '这个手机号已在本公司（张三），不在你管理的基地，请联系公司超级管理员')
  assert.equal(fx.page.data.canMemberLink, false)
})

test('添加：超管加场长 / 仓管员默认整个基地；指定的塘按基地分组可全选本基地', async () => {
  const fx = fixture('people/add')
  await fx.page.onShow()
  fx.page.chooseRole(tap('code', 'WAREHOUSE')); assert.equal(fx.page.data.scopeMode, 'STATIONS')
  assert.ok(fx.page.data.scopeOptions.every(o => o.desc))
  fx.page.chooseRole(tap('code', 'FARMER')); fx.page.chooseMode(tap('mode', 'UNITS'))
  assert.deepEqual(fx.page.data.unitGroups.map(g => [g.name, g.units.length]), [['东平基地', 2], ['西平基地', 1]])
  fx.page.toggleGroup(tap('id', 'east'))
  assert.deepEqual(fx.page.data.unitGroups.flatMap(g => g.units).filter(u => u.checked).map(u => u.unit_id), ['e1', 'e2'])
  fx.page.toggleGroup(tap('id', 'east'))
  assert.equal(fx.page.data.unitGroups.flatMap(g => g.units).filter(u => u.checked).length, 0)
})

test('改职责：对方是公司超级管理员时默认选中并提醒，降职前要确认', async () => {
  const boss = member({ role_code: 'COMPANY_ADMIN', scope: { mode: 'ALL_COMPANY', station_ids: [], unit_ids: [], label: '全公司' } })
  const fx = fixture('people/add', { members: [boss], modal: false })
  fx.page.onLoad({ member: 'm1' }); await fx.page.onShow()
  assert.equal(fx.page.data.roleCode, 'COMPANY_ADMIN')
  assert.ok(fx.page.data.roles.find(r => r.code === 'COMPANY_ADMIN').selected)
  assert.match(fx.page.data.adminWarning, /会失去全部管理权限/)
  fx.page.chooseRole(tap('code', 'TECHNICIAN')); fx.page.toggleStation(tap('id', 'east')); await fx.page.next()
  assert.match(fx.modals.at(-1).content, /失去全部管理权限/)
  assert.ok(!fx.writes.length, '没确认就不提交')
})

test('人员资料：管不了时说明原因、只给返回；恢复后说清楚恢复成了什么', async () => {
  const P = require(path.join(root, 'services/people.js'))
  const mgr = P.authorityView(MANAGER)
  assert.equal(P.manageRefusal(member({ can_manage: false, role_code: 'MANAGER' }), mgr), '场长和公司超级管理员只能由公司超级管理员管理')
  assert.equal(P.manageRefusal(member({ can_manage: false, scope: { mode: 'STATIONS', station_ids: ['east', 'west'] } }), mgr), '这个人还管别的基地，请由公司超级管理员处理')
  const denied = fixture('people/person', { onPatch: () => { throw Object.assign(new Error('这个人不只在你管的基地'), { status: 403, reason_code: 'MEMBER_OUTSIDE_STATION' }) } })
  denied.page.onLoad({ id: 'm1' }); await denied.page.onShow()
  await denied.page.change({ status: 'SUSPENDED' })
  assert.equal(denied.page.data.denied, true)
  const wxml = fs.readFileSync(path.join(root, 'people/person/index.wxml'), 'utf8')
  assert.match(wxml, /wx:if="\{\{denied\}\}" class="btn btn-ghost" bindtap="leave">返回/)
  const fx = fixture('people/person', { members: [member({ status: 'SUSPENDED' })] })
  fx.page.onLoad({ id: 'm1' }); await fx.page.onShow(); await fx.page.restore()
  assert.equal(fx.page.data.notice, '已恢复为：养殖员 · 东平基地 1 口塘')
})

// —— 2026-12-23 长列表 ——
test('名单：待批准先露 3 条可展开；按职责、基地筛；从资料返回停在原处', async () => {
  const people = Array.from({ length: 45 }, (_, i) => member({ membership_id: 'p' + i }))
  const fx = fixture('people/list', { applications: Array.from({ length: 5 }, (_, i) => ({ ...application, request_id: 'r' + i })) })
  const get = fx.f.api.get
  fx.f.api.get = async url => { if (!url.startsWith('/members?')) return get(url); fx.calls.push(url); const from = Number((/cursor=(\d+)/.exec(url) || [, 0])[1]); return { items: people.slice(from, from + 20), has_more: from + 20 < 45, next_cursor: String(from + 20) } }
  await fx.page.onShow()
  assert.deepEqual([fx.page.data.applications.length, fx.page.data.pendingCount], [3, 5])
  fx.page.togglePending(); assert.equal(fx.page.data.applications.length, 5)
  await fx.page.onReachBottom(); assert.equal(fx.page.data.members.items.length, 40)
  fx.page.onHide(); await fx.page.onShow(); assert.equal(fx.page.data.members.items.length, 40)
  await fx.page.changeList({ currentTarget: { dataset: { list: 'members' } }, detail: { type: 'pick', values: { role_code: 'FARMER', station_id: 'west' } } })
  assert.match(fx.calls.at(-1), /status=ACTIVE.*role_code=FARMER&station_id=west/)
})

test('选塘：几百口先折叠；搜索、折叠不丢已选；搜索时组按钮只选符合的；超过 500 口拦住不提交', async () => {
  const many = Array.from({ length: 620 }, (_, i) => ({ unit_id: 'u' + i, name: (i + 1) + ' 号塘', station_id: i < 600 ? 'east' : 'west', status: 'ACTIVE' }))
  const fx = fixture('people/add', { unitRows: many }), p = fx.page
  const look = (type, value) => p.changePick({ detail: type === 'only' ? { type: 'pick', values: { only: value } } : { type, value } })
  p.onLoad({ request: 'r1' }); await p.onShow()
  p.chooseRole(tap('code', 'FARMER')); p.chooseMode(tap('mode', 'UNITS'))
  assert.deepEqual(p.data.unitGroups.map(g => [g.total, g.units.length]), [[600, 0], [20, 0]])
  p.toggleOpen(tap('id', 'east')); assert.deepEqual([p.data.unitGroups[0].units.length, p.data.unitGroups[0].more], [30, 570])
  p.toggleUnit(tap('id', 'u0')); p.toggleOpen(tap('id', 'east'))
  look('search', '61'); assert.equal(p.data.unitGroups.find(g => g.station_id === 'west').action, '选上这 10 口')
  p.toggleGroup(tap('id', 'west')); look('search', '')
  assert.deepEqual(p.data.unitGroups.map(g => g.picked), [1, 10]); assert.equal(p.data.pickedText, '已选 11 口塘')
  look('only', '1'); assert.equal(p.data.unitGroups.flatMap(g => g.units).length, 11); look('only', '')
  p.toggleGroup(tap('id', 'east')); await p.next()
  assert.match(p.data.error, /最多选 500 口塘，现在选了 610 口/); assert.ok(!fx.writes.length)
  p.toggleGroup(tap('id', 'east')); await p.next()
  assert.equal(fx.writes.at(-1).body.scope.unit_ids.length, 10)
})
