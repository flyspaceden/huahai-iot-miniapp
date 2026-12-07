const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path')
const event = id => ({ currentTarget: { dataset: { id } } })
function fixture(route, get, post) {
  let page, draft = {}, command = null, uuid = 0, modal = 0
  const scope = { authMode: 'WECHAT_BEARER', userId: 'owner', organizationId: 'company', generation: 1 }
  const storage = {}
  const f = { config: {}, displayLabels: {}, uuid: () => 'command-' + ++uuid, displayError: e => e.message, takeLoginNotice: () => '', error: (p, e) => p.setData({ error: e.message }), sessionExpired: () => false,
    session: { snapshot: () => ({ ...scope }), matches: old => old.generation === scope.generation, publicSnapshot: () => ({ ...scope }), loadJoinDraft: () => draft, saveJoinDraft: value => { draft = structuredClone(value) }, load: (key, fallback) => storage[key] || fallback, save: (key, value) => { storage[key] = structuredClone(value); if (key === 'company-people-command-v1') command = storage[key] } },
    requireCompany: () => true, api: { get: (...args) => get(...args), post: (...args) => post(...args), patch: (...args) => post(...args) } }
  const wx = { showModal: value => { modal++; value.success({ confirm: true }) }, showToast() {}, pageScrollTo() {} }
  const filename = path.join(__dirname, '../miniprogram/pages', route, 'index.js')
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { Page: value => { page = value }, wx, setTimeout, clearTimeout, require: name => name.endsWith('/farm') ? f : require(path.resolve(path.dirname(filename), name)) })
  page.data = structuredClone(page.data); page.setData = value => Object.assign(page.data, value); page.hidden = false
  return { page, f, scope, storage, get draft() { return draft }, get command() { return command }, get modal() { return modal }, get uuid() { return uuid } }
}
const list = items => ({ items, has_more: false })
test('search marks each pending request without mixing companies', () => {
  const { page } = fixture('login'); page.data.results = [{ organization_id: 'a' }, { organization_id: 'b' }]; page.data.applications = [{ organization_id: 'a', status: 'PENDING', request_id: 'req-a' }]; page.data.companies = [{ organization_id: 'b' }]
  page.updateSearchMembership(); assert.equal(page.data.results[0].pendingRequestId, 'req-a'); assert.equal(page.data.results[1].pendingRequestId, ''); assert.equal(page.data.results[1].joined, true)
})
test('withdrawal confirms once, persists command and resolves lost response read-only', async () => {
  let status = 'PENDING', writes = 0
  const fx = fixture('login', async () => list([{ request_id: 'join', version: 1, status }]), async () => { writes++; status = 'WITHDRAWN'; throw new Error('offline') })
  const { page } = fx; page.restoreJoinDraft(fx.scope); page.data.applications = [{ request_id: 'join', companyName: '华海', version: 1, status: 'PENDING' }]; page.reload = async () => {}
  await page.withdraw(event('join')); assert.equal(fx.modal, 1); assert.equal(page.data.withdrawPending, true); assert.equal(fx.draft.withdrawCommand.body.client_command_id, 'command-1')
  await page.retryWithdraw(); assert.equal(writes, 1); assert.equal(fx.uuid, 1); assert.equal(fx.modal, 1); assert.equal(page.data.withdrawPending, false)
})
test('withdrawal version conflict preserves original command and does not resend', async () => {
  let version = 1, writes = 0
  const fx = fixture('login', async () => list([{ request_id: 'join', version, status: 'PENDING' }]), async () => { writes++; throw new Error('offline') })
  fx.page.restoreJoinDraft(fx.scope); fx.page.data.applications = [{ request_id: 'join', companyName: '华海', version: 1, status: 'PENDING' }]
  await fx.page.withdraw(event('join')); version = 2; await fx.page.retryWithdraw(); assert.equal(writes, 1); assert.equal(fx.draft.withdrawCommand.body.expected_version, 1); assert.equal(fx.page.data.withdrawPending, true)
})
test('invalid application time never fabricates a valid date', () => { const { page } = fixture('login'); assert.equal(page.applicationTime('invalid'), ''); assert.equal(page.applicationTime(null), ''); assert.match(page.applicationTime('2026-11-14T15:30:00Z'), /2026-11-14/) })

test('failed application read cannot open a duplicate join form', () => {
  const fx = fixture('login'); fx.page.restoreJoinDraft(fx.scope); fx.page.data.results = [{ organization_id: 'company' }]; fx.page.data.applicationsReady = false
  fx.page.chooseJoinCompany(event('company')); assert.equal(fx.page.data.selectedJoinCompanyId, '')
  fx.page.data.applicationsReady = true; fx.page.chooseJoinCompany(event('company')); assert.equal(fx.page.data.selectedJoinCompanyId, 'company')
})

test('withdrawal acknowledged before local cleanup failure retains its original in-memory command', async () => {
  let status = 'PENDING', writes = 0, cleanupFails = true
  const fx = fixture('login', async () => list([{ request_id: 'join', version: 1, status }]), async () => { writes++; status = 'WITHDRAWN'; return { request_id: 'join', status: 'WITHDRAWN' } })
  const save = fx.f.session.saveJoinDraft; fx.f.session.saveJoinDraft = value => { if (value.previousWithdrawCommand && cleanupFails) throw new Error('storage full'); return save(value) }
  fx.page.restoreJoinDraft(fx.scope); fx.page.data.applications = [{ request_id: 'join', companyName: '华海', version: 1, status: 'PENDING' }]; fx.page.reload = async () => {}
  await fx.page.withdraw(event('join')); assert.equal(fx.page.data.withdrawPending, true); assert.equal(fx.page.joinDraft.withdrawCommand.body.client_command_id, 'command-1')
  cleanupFails = false; await fx.page.retryWithdraw(); assert.equal(writes, 1); assert.equal(fx.page.data.withdrawPending, false)
})

test('申请时选基地：多个基地必须选一个，请求带 station_id；没选不提交', async () => {
  const stations = [{ station_id: 'east', name: '东平基地' }, { station_id: 'west', name: '西平基地' }], posts = []
  const fx = fixture('login', async path => path === '/companies/c/join-stations' ? { items: stations } : list([]), async (path, body) => { posts.push([path, body]); return { request_id: 'r' } })
  const { page } = fx; page.restoreJoinDraft(fx.scope); page.reload = async () => {}
  Object.assign(page.data, { results: [{ organization_id: 'c', name: '海丰水产' }], applicationsReady: true })
  await page.chooseJoinCompany(event('c')); page.data.applicantName = '示例成员甲'
  assert.equal(page.data.joinStations.length, 2); assert.equal(page.data.joinStationId, '')
  await page.apply(event('c')); assert.equal(page.data.joinError, '请先选择要加入的基地'); assert.equal(page.data.joinErrorAt, 'form'); assert.equal(page.data.error, ''); assert.equal(posts.length, 0)
  page.chooseStation(event('west')); await page.apply(event('c'))
  assert.equal(posts.length, 1); assert.equal(posts[0][0], '/companies/c/join-requests'); assert.equal(posts[0][1].station_id, 'west')
})

test('申请时选基地：只有一个基地自动选中；没有基地（404）照常申请且不带 station_id', async () => {
  const one = fixture('login', async path => path.endsWith('/join-stations') ? { items: [{ station_id: 'east', name: '东平基地' }] } : list([]), async () => ({}))
  one.page.restoreJoinDraft(one.scope); await one.page.chooseJoinCompany(Object.assign(event('c'), {})); one.page.data.results = [{ organization_id: 'c' }]
  one.page.data.applicationsReady = true; await one.page.chooseJoinCompany(event('c'))
  assert.equal(one.page.data.joinStationId, 'east')
  const posts = [], none = fixture('login', async path => { if (path.endsWith('/join-stations')) throw Object.assign(new Error('not found'), { status: 404 }); return list([]) }, async (path, body) => { posts.push(body); return {} })
  none.page.restoreJoinDraft(none.scope); none.page.reload = async () => {}
  Object.assign(none.page.data, { results: [{ organization_id: 'c' }], applicationsReady: true })
  await none.page.chooseJoinCompany(event('c')); none.page.data.applicantName = '示例成员甲'; assert.equal(none.page.data.stationsError, false); await none.page.apply(event('c'))
  assert.equal(posts.length, 1); assert.ok(!('station_id' in posts[0]))
})

test('申请状态：写明等哪个基地的场长批准；不通过显示原因并可重新申请；页面不显示编号', async () => {
  const fx = fixture('login', async path => path === '/me/join-requests' ? list([{ request_id: 'a', organization_id: 'c', status: 'PENDING', station_name: '东平基地' }, { request_id: 'b', organization_id: 'd', status: 'PENDING' }, { request_id: 'c', organization_id: 'e', status: 'REJECTED', decision_note: '不是我们公司的人', station_name: '西平' }]) : list([]), async () => ({}))
  fx.page.hidden = false; await fx.page.reload()
  const text = id => fx.page.data.applications.find(row => row.request_id === id).stationText
  assert.equal(text('a'), '已提交，等待东平基地场长批准'); assert.equal(text('b'), '已提交，等待公司超级管理员批准'); assert.equal(text('c'), '申请加入西平基地')
  assert.equal(fx.page.data.applications.find(row => row.request_id === 'c').canReapply, true)
  assert.equal(fx.page.data.statusNames.REJECTED, '不通过')
  assert.doesNotMatch(require('node:fs').readFileSync(path.join(__dirname, '../miniprogram/pages/login/index.wxml'), 'utf8'), /公司编号/)
})
