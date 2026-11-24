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
const member = (extra = {}) => ({ membership_id: 'm1', user_id: 'u1', display_name: '王小明', role_code: 'FARMER', status: 'ACTIVE', version: 3, phone_masked: '+86138****0000', wechat_bound: true, scope: { mode: 'UNITS', station_ids: [], unit_ids: ['e1'], label: '东平基地 1 口塘' }, can_manage: true, is_self: false, ...extra })
const application = { request_id: 'r1', version: 2, applicant_name: '李四', phone_masked: '+86139****1111', station_id: 'east', station_name: '东平基地', note: '我是东平的养殖员' }

function fixture(route, { authority = SUPER, check = { outcome: 'NEW' }, members = [member()], applications = [application], onPost, onPut, onPatch, modal = true } = {}) {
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
        if (url.startsWith('/members?')) return list(members)
        if (url.startsWith('/members/')) return members[0]
        if (url.startsWith('/join-requests')) return list(applications)
        if (url === '/stations') return list(stations)
        if (url === '/units') return list(units)
        throw new Error('unexpected GET ' + url)
      },
      async post(url, body) { writes.push({ method: 'POST', url, body: structuredClone(body) }); if (onPost) return onPost(url, body); return url === '/members/phone-check' ? check : url === '/members' ? { outcome: 'CREATED', member: member({ display_name: body.display_name }) } : { member: member() } },
      async patch(url, body) { writes.push({ method: 'PATCH', url, body: structuredClone(body) }); if (onPatch) return onPatch(url, body); return member() },
      async request(url, o) { writes.push({ method: o.method, url, body: structuredClone(o.data) }); if (onPut) return onPut(url, o.data); return { member: member() } }
    }
  }
  const wx = { showModal: o => { modals.push(o); o.success({ confirm: modal, content: 'x' }) }, showToast() {}, navigateTo: o => navs.push(['to', o.url]), redirectTo: o => navs.push(['redirect', o.url]), navigateBack: () => navs.push(['back']) }
  const file = path.join(root, route, 'index.js')
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), { Page: v => { page = v }, wx, console, require: n => n.endsWith('/farm') ? f : require(path.resolve(path.dirname(file), n)) })
  page.data = structuredClone(page.data); page.setData = v => Object.assign(page.data, v)
  return { page, f, calls, writes, modals, navs }
}
const typed = (page, field, value) => page.input({ currentTarget: { dataset: { field } }, detail: { value } })
const tap = (key, value) => ({ currentTarget: { dataset: { [key]: value } } })

test('名单页：待批准卡片、名单、添加入口；通过与不通过', async () => {
  const fx = fixture('people/list')
  await fx.page.onShow()
  assert.equal(fx.page.data.allowed, true)
  assert.equal(fx.page.data.applications[0].wantText, '申请加入东平基地')
  assert.equal(fx.page.data.members[0].roleName, '养殖员')
  fx.page.approve(tap('id', 'r1'))
  assert.deepEqual(fx.navs.at(-1), ['to', '/people/add/index?request=r1'])
  fx.page.add(); assert.deepEqual(fx.navs.at(-1), ['to', '/people/add/index'])
  fx.page.reject(tap('id', 'r1')); await new Promise(r => setImmediate(r))
  assert.equal(fx.writes.at(-1).url, '/join-requests/r1/decision')
  assert.deepEqual({ ...fx.writes.at(-1).body, client_command_id: undefined }, { client_command_id: undefined, expected_version: 2, decision: 'REJECTED', reason: 'x' })
})

test('名单页：没有管人权限时不读名单也不摆添加入口', async () => {
  const fx = fixture('people/list', { authority: { kind: 'NONE' } })
  await fx.page.onShow()
  assert.equal(fx.page.data.allowed, false)
  assert.match(fx.page.data.error, /没有人员管理权限/)
  assert.ok(!fx.calls.some(u => u.startsWith('/members')))
})

test('添加人员三步：手机号检查 → 职责 → 范围 → 提交，范围是指定的塘', async () => {
  const fx = fixture('people/add')
  await fx.page.onShow()
  assert.equal(fx.page.data.step, 1)
  assert.ok(!fx.page.data.roles.some(r => r.code === 'COMPANY_ADMIN'), '小程序不能添加公司超级管理员')
  typed(fx.page, 'name', '王小明'); typed(fx.page, 'phone', '13800000000')
  await fx.page.next()
  assert.deepEqual(fx.writes[0], { method: 'POST', url: '/members/phone-check', body: { phone: '13800000000' } })
  assert.equal(fx.page.data.step, 2)
  await fx.page.next(); assert.equal(fx.page.data.step, 2); assert.match(fx.page.data.error, /职责/)
  fx.page.chooseRole(tap('code', 'FARMER')); await fx.page.next()
  assert.equal(fx.page.data.step, 3); assert.equal(fx.page.data.scopeMode, 'UNITS')
  fx.page.toggleUnit(tap('id', 'e1')); fx.page.toggleUnit(tap('id', 'e2'))
  await fx.page.next()
  const body = fx.writes.at(-1).body
  assert.equal(fx.writes.at(-1).url, '/members')
  assert.deepEqual({ ...body, client_command_id: typeof body.client_command_id }, { client_command_id: 'string', display_name: '王小明', phone: '13800000000', role_code: 'FARMER', scope: { mode: 'UNITS', unit_ids: ['e1', 'e2'] } })
  assert.match(fx.page.data.done.text, /已添加 王小明/)
})

test('手机号已在本公司：停在第①步，显示姓名职责，能管就给“改职责和塘”', async () => {
  const fx = fixture('people/add', { check: { outcome: 'ACTIVE_HERE', display_name: '王小明', member: member() } })
  await fx.page.onShow(); typed(fx.page, 'name', '王小明'); typed(fx.page, 'phone', '13800000000')
  await fx.page.next()
  assert.equal(fx.page.data.step, 1)
  assert.equal(fx.page.data.error, '这个手机号已在本公司：王小明，养殖员')
  assert.equal(fx.page.data.canMemberLink, true)
  fx.page.openExisting(); assert.deepEqual(fx.navs.at(-1), ['redirect', '/people/add/index?member=m1'])
})

test('手机号是已停用的人：恢复或“是另一个人”（二次确认），选择随提交带上', async () => {
  const stopped = { outcome: 'STOPPED', display_name: '老王', stopped_here: true, can_be_new_person: true }
  const a = fixture('people/add', { check: stopped })
  await a.page.onShow(); typed(a.page, 'name', '新王'); typed(a.page, 'phone', '13800000000'); await a.page.next()
  assert.equal(a.page.data.step, 1); assert.equal(a.page.data.stoppedName, '老王')
  a.page.newPerson()
  assert.match(a.modals[0].content, /原来的人保留全部记录，但不能再用这个手机号登录/)
  assert.equal(a.page.data.ifStopped, 'NEW_PERSON'); assert.equal(a.page.data.step, 2)
  a.page.chooseRole(tap('code', 'OBSERVER')); await a.page.next(); a.page.chooseMode(tap('mode', 'STATIONS')); a.page.toggleStation(tap('id', 'east')); await a.page.next()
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
  assert.deepEqual(fx.page.data.units.map(u => u.unit_id), ['e1', 'e2'])
  fx.page.chooseRole(tap('code', 'FARMER'))
  assert.deepEqual(fx.page.data.scopeOptions.map(o => o.mode), ['STATIONS', 'UNITS'])
  fx.page.chooseRole(tap('code', 'WAREHOUSE'))
  assert.deepEqual(fx.page.data.scopeOptions.map(o => o.mode), ['STATIONS'])
  assert.equal(fx.page.data.stations[0].checked, true, '只有一个基地时直接选中')
})

test('超管：场长 / 仓管员只能全公司或整个基地，没有指定的塘', async () => {
  const fx = fixture('people/add')
  await fx.page.onShow()
  fx.page.chooseRole(tap('code', 'MANAGER'))
  assert.deepEqual(fx.page.data.scopeOptions.map(o => o.mode), ['ALL_COMPANY', 'STATIONS'])
})

test('通过申请：姓名手机号只读，范围默认选申请的基地，提交带 scope 走决定接口', async () => {
  const fx = fixture('people/add')
  fx.page.onLoad({ request: 'r1' }); await fx.page.onShow()
  assert.equal(fx.page.data.mode, 'request'); assert.equal(fx.page.data.identityLocked, true); assert.equal(fx.page.data.submitText, '通过并加入')
  await fx.page.next()
  assert.equal(fx.page.data.step, 2); assert.ok(!fx.writes.length, '申请不再检查手机号')
  fx.page.chooseRole(tap('code', 'TECHNICIAN')); await fx.page.next()
  assert.equal(fx.page.data.scopeMode, 'STATIONS')
  assert.deepEqual(fx.page.data.stations.filter(s => s.checked).map(s => s.station_id), ['east'])
  await fx.page.next()
  const w = fx.writes.at(-1)
  assert.equal(w.url, '/join-requests/r1/decision')
  assert.deepEqual({ ...w.body, client_command_id: undefined }, { client_command_id: undefined, expected_version: 2, decision: 'APPROVED', reason: '通过', role_code: 'TECHNICIAN', scope: { mode: 'STATIONS', station_ids: ['east'] } })
})

test('改职责和塘：从第②步开始，带版本，走 assignment 接口；服务端拒绝时原样显示原因', async () => {
  const fx = fixture('people/add', { onPut: () => { throw Object.assign(new Error('这个人不只在你管的基地，请由公司超级管理员处理'), { reason_code: 'MEMBER_OUTSIDE_STATION', status: 403 }) } })
  fx.page.onLoad({ member: 'm1' }); await fx.page.onShow()
  assert.equal(fx.page.data.step, 2); assert.equal(fx.page.data.roleCode, 'FARMER'); assert.equal(fx.page.data.scopeMode, 'UNITS')
  assert.deepEqual(fx.page.data.units.filter(u => u.checked).map(u => u.unit_id), ['e1'])
  fx.page.chooseRole(tap('code', 'TECHNICIAN')); await fx.page.next()
  await fx.page.next()
  const w = fx.writes.at(-1)
  assert.deepEqual({ method: w.method, url: w.url, v: w.body.expected_version, role: w.body.role_code }, { method: 'PUT', url: '/members/m1/assignment', v: 3, role: 'TECHNICIAN' })
  assert.match(fx.page.data.error, /不只在你管的基地/)
  assert.equal(fx.page.data.saving, false)
})

test('人员资料：解除微信绑定先确认并写明后果；停用确认；别人的资料没有操作', async () => {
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
  assert.deepEqual(P.scopeOptions('SCREEN_VIEWER', { kind: 'SUPER_ADMIN' }).map(o => o.mode), ['ALL_COMPANY', 'STATIONS'])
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
