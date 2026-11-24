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
test('invalid application time never fabricates a valid date', () => { const { page } = fixture('login'); assert.equal(page.applicationTime('invalid'), '时间待核对'); assert.equal(page.applicationTime(null), ''); assert.match(page.applicationTime('2026-11-14T15:30:00Z'), /2026-11-14/) })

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
