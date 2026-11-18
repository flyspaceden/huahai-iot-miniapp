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
const ownerBoot = { member: { is_company_permission_owner: true, permissions: ['members.read', 'members.permission_manage', 'members.join_review', 'members.update', 'members.scope_manage'] } }
const onboarding = (configured = []) => ({ membership_id: 'member', version: 3, status: 'ACTIVE', role_code: 'FARMER', scope_mode: 'SCOPED', configured, iam_account_created: false, farm_access_summary: { state: 'ACTIVE', scope: 'SCOPED', effective_permissions: ['production.feed'] } })
const list = items => ({ items, has_more: false })
test('business admin preset cannot substitute for highest owner; no member reads', async () => {
  const calls = [], { page } = fixture('company/people', async path => { calls.push(path); return { member: { role_code: 'COMPANY_ADMIN', is_company_permission_owner: false, permissions: ownerBoot.member.permissions } } })
  await page.onShow(); assert.equal(page.data.available, false); assert.equal(calls.length, 1)
})
test('401/403 clears protected rows, scopes and draft editor', async () => {
  const { page } = fixture('company/people', async () => { throw Object.assign(new Error('denied'), { status: 403 }) })
  page.data.members = [{ display_name: 'private' }]; page.data.selected = { user_id: 'private' }
  await page.onShow(); assert.equal(page.data.members.length, 0); assert.equal(page.data.selected, null); assert.equal(page.data.available, false)
})
test('late reply after company switch cannot show people', async () => {
  let resolve; const { page, scope } = fixture('company/people', () => new Promise(done => { resolve = done }))
  const pending = page.onShow(); await Promise.resolve(); scope.generation++; resolve(ownerBoot); await pending; assert.equal(page.data.available, false)
})
test('approval sends duties and scope together once; preserves no IAM promise', async () => {
  const writes = [], { page } = fixture('company/people', async path => path === '/bootstrap' ? ownerBoot : list([]), async (path, body) => { writes.push({ path, body }); return { request_id: 'join', membership_id: 'member', version: 2, status: 'APPROVED', onboarding_result: onboarding(['role', 'scope_mode', 'scopes']) } })
  await page.onShow(); page.setData({ selected: { request_id: 'join', applicant_name: '王师傅', version: 1, kind: 'application' }, scopeReady: true, units: [{ unit_id: 'pond', name: '一塘' }], selectedUnitIds: ['pond'] })
  await page.approve(); assert.equal(writes.length, 1); assert.equal(writes[0].body.scope_mode, 'SCOPED'); assert.equal(writes[0].body.scopes[0].unit_id, 'pond'); assert.match(page.data.notice, /工作范围/)
})
test('rejoin defaults to preserving post-suspension settings', async () => {
  let body; const { page } = fixture('company/people', async path => path === '/bootstrap' ? ownerBoot : path.startsWith('/members?') ? list([{ user_id: 'new', role_code: 'MANAGER', status: 'SUSPENDED' }]) : list([]), async (_, value) => { body = value; throw new Error('offline') })
  await page.onShow(); page.data.applications = [{ request_id: 'join', user_id: 'new', applicant_name: '王师傅', version: 1 }]
  await page.openApplication(event('join')); assert.equal(page.data.configureApproval, false)
  await page.approve(); assert.equal('role_code' in body, false); assert.equal('scopes' in body, false)
})
test('historical missing name permits explicit review; new requests still require name and rejection has no scope fields', async () => {
  let body; const { page } = fixture('company/people', async path => path === '/bootstrap' ? ownerBoot : list([]), async (_, value) => { body = value; throw new Error('offline') })
  await page.onShow(); page.setData({ selected: { kind: 'application', request_id: 'join', version: 1 }, scopeReady: true, selectedUnitIds: ['pond'], units: [{ unit_id: 'pond' }] })
  await page.approve(); assert.equal(body.decision, 'APPROVED'); assert.equal('applicant_name' in body, false)
  assert.throws(() => fixture('login').page.joinFields(), /姓名/)
  page.command = null; page.setData({ pending: false, saving: false, decision: 'REJECTED', reason: '资料待确认' }); await page.approve(); assert.equal(body.decision, 'REJECTED'); assert.equal('scopes' in body, false); assert.equal('role_code' in body, false)
})
test('lost approval response recovers receipt without a second write or new UUID', async () => {
  let writes = 0, receipt = false
  const { page, storage } = fixture('company/people', async path => path === '/bootstrap' ? ownerBoot : path.startsWith('/sync/receipts/') ? (receipt ? { request_id: 'join', membership_id: 'member', version: 2, status: 'APPROVED', onboarding_result: onboarding() } : Promise.reject(Object.assign(new Error('missing'), { status: 404 }))) : list([]), async () => { writes++; throw new Error('offline') })
  await page.onShow(); await page.begin({ path: '/join-requests/join/decision', method: 'post', title: '通过并开通', targetId: 'join', body: { expected_version: 1, decision: 'APPROVED' } })
  const id = storage['company-people-command-v1'].body.client_command_id; receipt = true; await page.retryCommand(); assert.equal(writes, 1); assert.equal(page.data.pending, false); assert.equal(id, 'command-1')
})
test('suspension asks once and carries original version', async () => {
  let written; const fx = fixture('company/people', async path => path === '/bootstrap' ? ownerBoot : list([]), async (_, body) => { written = body; return { membership_id: 'member', version: 8, status: 'SUSPENDED' } })
  await fx.page.onShow(); fx.page.data.selected = { kind: 'member', membership_id: 'member', version: 7, display_name: '王师傅', status: 'ACTIVE' }; await fx.page.suspend(); assert.equal(fx.modal, 1); assert.equal(written.expected_version, 7)
})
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

test('incomplete onboarding receipt never claims scope configured and keeps original command', async () => {
  const { page } = fixture('company/people', async path => path === '/bootstrap' ? ownerBoot : list([]), async () => ({ request_id: 'join', membership_id: 'member', version: 2, status: 'APPROVED', onboarding_result: onboarding([]) }))
  await page.onShow(); await page.begin({ path: '/join-requests/join/decision', method: 'post', title: '通过并开通', targetId: 'join', body: { expected_version: 1, decision: 'APPROVED', scope_mode: 'SCOPED', scopes: [{ unit_id: 'pond' }] } })
  assert.equal(page.data.pending, true); assert.match(page.data.error, /回执不完整/); assert.doesNotMatch(page.data.notice, /已加入/)
})

test('first definitive rejection unlocks editor while preserving failed command evidence', async () => {
  const fx = fixture('company/people', async path => path === '/bootstrap' ? ownerBoot : list([]), async () => { throw Object.assign(new Error('last owner'), { status: 409, reason_code: 'LAST_COMPANY_PERMISSION_OWNER' }) })
  await fx.page.onShow(); await fx.page.begin({ path: '/members/member', method: 'patch', targetId: 'member', body: { expected_version: 1, status: 'SUSPENDED' } })
  assert.equal(fx.page.data.pending, false); assert.equal(fx.page.command, null); assert.equal(fx.storage['company-people-command-v1-rejected'].body.client_command_id, 'command-1')
})
test('409 after an unknown response cannot unlock or replace original command', async () => {
  let writes = 0
  const fx = fixture('company/people', async path => path === '/bootstrap' ? ownerBoot : path.startsWith('/sync/receipts/') ? Promise.reject(Object.assign(new Error('missing'), { status: 404 })) : path === '/members/member' ? { membership_id: 'member', version: 1, status: 'ACTIVE' } : list([]), async () => { if (++writes === 1) throw new Error('offline'); throw Object.assign(new Error('conflict'), { status: 409 }) })
  await fx.page.onShow(); await fx.page.begin({ path: '/members/member', method: 'patch', targetId: 'member', body: { expected_version: 1, status: 'SUSPENDED' } }); await fx.page.retryCommand()
  assert.equal(fx.page.data.pending, true); assert.equal(fx.page.command.body.client_command_id, 'command-1'); assert.equal(fx.uuid, 1)
})
test('failed application read cannot open a duplicate join form', () => {
  const fx = fixture('login'); fx.page.restoreJoinDraft(fx.scope); fx.page.data.results = [{ organization_id: 'company' }]; fx.page.data.applicationsReady = false
  fx.page.chooseJoinCompany(event('company')); assert.equal(fx.page.data.selectedJoinCompanyId, '')
  fx.page.data.applicationsReady = true; fx.page.chooseJoinCompany(event('company')); assert.equal(fx.page.data.selectedJoinCompanyId, 'company')
})

test('explicit rejoin configuration carries the observed member version for CAS', async () => {
  let body; const { page } = fixture('company/people', async path => path === '/bootstrap' ? ownerBoot : list([]), async (_, value) => { body = value; throw new Error('offline') })
  await page.onShow(); page.setData({ selected: { kind: 'application', request_id: 'join', applicant_name: '王师傅', version: 1 }, existingMember: { version: 9 }, configureApproval: true, scopeReady: true, units: [{ unit_id: 'pond', name: '一塘' }], selectedUnitIds: ['pond'] })
  await page.approve(); assert.equal(body.expected_member_version, 9)
})
test('member configuration preserves untouched station and timed unit scopes in one command', async () => {
  let body; const fx = fixture('company/people', async path => path === '/bootstrap' ? ownerBoot : list([]), async (_, value) => { body = value; return { membership_id: 'member', version: 8, status: 'SUSPENDED', role_code: 'PHOTO_MANAGER', scope_mode: 'SCOPED', configured: ['role', 'scopes'], iam_account_created: false, farm_access_summary: { state: 'INACTIVE', scope: 'UNCONFIGURED', effective_permissions: [] } } })
  await fx.page.onShow(); fx.page.memberScopes = [{ station_id: 'base', valid_from: '2026-01-01T00:00:00Z' }, { unit_id: 'pond-a', valid_from: '2026-12-01T00:00:00Z', valid_until: '2027-01-01T00:00:00Z' }]; fx.page.memberSelection = { units: ['pond-a'], warehouses: [] }
  fx.page.setData({ selected: { kind: 'member', membership_id: 'member', version: 4, status: 'SUSPENDED', role_code: 'FARMER', scope_mode: 'SCOPED' }, isOwner: false, memberEditing: true, scopeReady: true, roleIndex: 2, units: [{ unit_id: 'pond-a' }, { unit_id: 'pond-b' }], selectedUnitIds: ['pond-a', 'pond-b'] })
  await fx.page.saveMember(); assert.equal(body.expected_version, 4); assert.equal(body.role_code, 'PHOTO_MANAGER'); assert.equal(body.scopes.length, 3); assert.equal(body.scopes[0].station_id, 'base'); assert.equal(body.scopes[1].valid_until, '2027-01-01T00:00:00Z'); assert.equal('grants' in body, false); assert.equal(fx.page.data.pending, false)
})
test('unchanged member configuration sends nothing; ALL_COMPANY needs a reason', async () => {
  let writes = 0; const { page } = fixture('company/people', async path => path === '/bootstrap' ? ownerBoot : list([]), async () => { writes++ })
  await page.onShow(); page.memberScopes = []; page.memberSelection = { units: [], warehouses: [] }; page.setData({ selected: { kind: 'member', membership_id: 'member', version: 4, status: 'ACTIVE', role_code: 'FARMER', scope_mode: 'SCOPED' }, isOwner: false, memberEditing: true, scopeReady: true })
  await page.saveMember(); assert.equal(writes, 0); assert.match(page.data.error, /没有需要保存/); page.data.allCompany = true; await page.saveMember(); assert.equal(writes, 0); assert.match(page.data.error, /具体原因/)
})
test('company highest member cannot use ordinary configuration editor', async () => {
  let reads = 0; const { page } = fixture('company/people', async path => { reads++; return path === '/bootstrap' ? ownerBoot : list([]) })
  await page.onShow(); const count = reads; page.setData({ selected: { kind: 'member', membership_id: 'member' }, isOwner: true }); await page.editMember(); assert.equal(page.data.memberEditing, false); assert.equal(reads, count)
})
test('scope checkbox state survives hiding the scoped selection', () => {
  const { page } = fixture('company/people'); page.data.units = [{ unit_id: 'a', checked: true }, { unit_id: 'b', checked: false }]; page.unitsInput({ detail: { value: ['b'] } }); assert.equal(page.data.units[0].checked, false); assert.equal(page.data.units[1].checked, true)
})

test('view-only close has no confirmation; edited member closes after one discard confirmation', async () => {
  const fx = fixture('company/people'); fx.page.data.selected = { kind: 'member', role_code: 'FARMER', scope_mode: 'SCOPED' }; await fx.page.close(); assert.equal(fx.modal, 0)
  fx.page.memberSelection = { units: [], warehouses: [] }; fx.page.setData({ selected: { kind: 'member', role_code: 'FARMER', scope_mode: 'SCOPED' }, memberEditing: true, roleIndex: 1 }); await fx.page.close(); assert.equal(fx.modal, 1); assert.equal(fx.page.data.selected, null)
})
test('active membership with disabled business identity accepts saved configuration and reports unavailable access', async () => {
  const fx = fixture('company/people', async path => path === '/bootstrap' ? ownerBoot : list([]), async () => ({ membership_id: 'member', version: 3, status: 'ACTIVE', role_code: 'PHOTO_MANAGER', scope_mode: 'SCOPED', configured: ['role'], iam_account_created: false, farm_access_summary: { state: 'INACTIVE', scope: 'UNCONFIGURED', effective_permissions: [] } }))
  await fx.page.onShow(); await fx.page.begin({ path: '/members/member/configuration', method: 'post', title: '成员配置已保存', targetId: 'member', targetStatus: 'ACTIVE', body: { expected_version: 1, role_code: 'PHOTO_MANAGER' } }); assert.equal(fx.page.data.pending, false); assert.match(fx.page.data.notice, /当前不可访问/)
})
test('legacy inactive edit starts a clean new preset and never revives historical scopes', async () => {
  let body; const fx = fixture('company/people', async path => path === '/bootstrap' ? ownerBoot : path.startsWith('/units') ? list([{ unit_id: 'pond', status: 'ACTIVE' }]) : list([]), async (_, value) => { body = value; throw new Error('offline') })
  await fx.page.onShow(); fx.page.memberScopes = [{ station_id: 'old-base' }, { unit_id: 'old-pond' }]; fx.page.setData({ selected: { kind: 'member', membership_id: 'member', version: 2, status: 'LEFT', role_code: 'PHOTO_MANAGER', scope_mode: 'ALL_COMPANY', access_reset_at: null }, isOwner: false })
  await fx.page.editMember(); assert.equal(fx.page.data.roleIndex, 0); assert.equal(fx.page.data.allCompany, false); assert.equal(fx.page.data.selectedUnitIds.length, 0); assert.equal(fx.page.data.legacyReset, true); assert.equal(fx.page.dirty(), false)
  fx.page.unitsInput({ detail: { value: ['pond'] } }); await fx.page.saveMember(); assert.equal(body.role_code, 'FARMER'); assert.equal(body.scope_mode, 'SCOPED'); assert.equal(body.scopes.length, 1); assert.equal(body.scopes[0].unit_id, 'pond')
})

test('withdrawal acknowledged before local cleanup failure retains its original in-memory command', async () => {
  let status = 'PENDING', writes = 0, cleanupFails = true
  const fx = fixture('login', async () => list([{ request_id: 'join', version: 1, status }]), async () => { writes++; status = 'WITHDRAWN'; return { request_id: 'join', status: 'WITHDRAWN' } })
  const save = fx.f.session.saveJoinDraft; fx.f.session.saveJoinDraft = value => { if (value.previousWithdrawCommand && cleanupFails) throw new Error('storage full'); return save(value) }
  fx.page.restoreJoinDraft(fx.scope); fx.page.data.applications = [{ request_id: 'join', companyName: '华海', version: 1, status: 'PENDING' }]; fx.page.reload = async () => {}
  await fx.page.withdraw(event('join')); assert.equal(fx.page.data.withdrawPending, true); assert.equal(fx.page.joinDraft.withdrawCommand.body.client_command_id, 'command-1')
  cleanupFails = false; await fx.page.retryWithdraw(); assert.equal(writes, 1); assert.equal(fx.page.data.withdrawPending, false)
})

test('account/company change clears old dirty editor before any discard confirmation', async () => {
  const fx = fixture('company/people', async path => path === '/bootstrap' ? ownerBoot : list([]))
  await fx.page.onShow(); fx.page.memberSelection = { units: [], warehouses: [] }; fx.page.setData({ selected: { kind: 'member', membership_id: 'private-a', role_code: 'FARMER', scope_mode: 'SCOPED' }, members: [{ display_name: 'private-a' }], memberEditing: true, roleIndex: 1, reason: 'private draft', query: 'private search' })
  fx.scope.organizationId = 'company-b'; fx.scope.generation++; await fx.page.onShow(); assert.equal(fx.modal, 0); assert.equal(fx.page.data.selected, null); assert.equal(fx.page.data.reason, ''); assert.equal(fx.page.data.query, ''); assert.equal(fx.page.data.members.length, 0)
})

test('stale queued write handler cannot allocate a command in another company namespace', async () => {
  let writes = 0; const fx = fixture('company/people', async path => path === '/bootstrap' ? ownerBoot : list([]), async () => { writes++ })
  await fx.page.onShow(); fx.scope.organizationId = 'company-b'; fx.scope.generation++
  await fx.page.begin({ path: '/members/old-member/configuration', method: 'post', targetId: 'old-member', targetStatus: 'ACTIVE', body: { expected_version: 1, role_code: 'MANAGER' } })
  assert.equal(writes, 0); assert.equal(fx.uuid, 0); assert.equal(fx.command, null)
})
