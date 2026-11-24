const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm')
const { createSession } = require('../miniprogram/services/session')
const event = id => ({ currentTarget: { dataset: { id } } })
const input = value => ({ detail: { value } })
function fixture() {
  const stored = new Map(), writes = [], calls = []
  let modalAnswer = true, modals = 0, allowed = true, version = 4, existingVersion = 8, offline = false, receipt = null, memberRole = 'FARMER', roleApi = null, storageFails = false, deniedMember = false, listFails = false, catalogWait = null, uuid = 0
  const wx = { getStorageSync: key => stored.get(key), setStorageSync(key, value) { if (storageFails && key.includes('draft')) throw new Error('disk full'); stored.set(key, structuredClone(value)) }, showModal(options) { modals++; options.success({ confirm: modalAnswer }) } }
  const session = createSession(wx)
  const login = (userId = 'owner', company = 'company') => { session.login({ user: { user_id: userId }, access_token: 'test-token' }); session.select({}, { organization_id: company }) }
  login()
  const member = () => ({ membership_id: 'member', user_id: 'target', display_name: '原成员', version, status: 'ACTIVE', role_code: memberRole, scope_mode: 'SCOPED' })
  const application = () => ({ request_id: 'join', user_id: 'applicant', applicant_name: '原申请人', version, status: 'PENDING' })
  const list = items => ({ items, has_more: false })
  const f = { session, uuid: () => 'command-' + ++uuid, displayError: error => error.message, sessionExpired: () => false, requireCompany: () => true,
    api: { async get(url) {
      calls.push(url)
      if (url === '/bootstrap') return { member: { is_company_permission_owner: allowed, permissions: ['members.permission_manage', 'members.read', 'members.update', 'members.scope_manage', 'members.join_review'] } }
      if (listFails && url.startsWith('/members?')) throw Object.assign(new Error('list unavailable'), { status: 503 })
      if (url === '/role-definitions' && roleApi) return roleApi
      if (url.startsWith('/sync/receipts/')) { if (receipt) return receipt; throw Object.assign(new Error('missing'), { status: 404 }) }
      if (url.startsWith('/members?')) return list(url.includes('q=applicant') ? [{ user_id: 'applicant', version: existingVersion, role_code: 'FARMER' }] : [member()])
      if (url.startsWith('/join-requests?')) return list([application()])
      if (url === '/members/member') { if (deniedMember) throw Object.assign(new Error('denied'), { status: 403 }); return member() }
      if (url.endsWith('/permissions')) return { version, effective_permissions: [], is_company_permission_owner: false }
      if (url.endsWith('/scopes')) return list([{ unit_id: 'pond', valid_until: '2027-01-01T00:00:00Z' }])
      if (url.startsWith('/units?')) { if (catalogWait) await catalogWait; return list([{ unit_id: 'pond', name: '原塘', status: 'ACTIVE' }, { unit_id: 'pond-b', name: '新塘', status: 'ACTIVE' }]) }
      if (url.startsWith('/warehouses?')) return list([])
      throw new Error('unexpected GET ' + url)
    }, async post(url, body) { writes.push({ url, body: structuredClone(body) }); if (offline) throw new Error('offline'); return receipt || { membership_id: 'member', version: version + 2, status: 'ACTIVE', role_code: body.role_code || 'FARMER', scope_mode: 'SCOPED', configured: ['role', 'scopes'], iam_account_created: false, farm_access_summary: { state: 'ACTIVE', scope: 'SCOPED', effective_permissions: [] } } } } }
  function page() {
    let result
    const file = path.join(__dirname, '../miniprogram/pages/company/people/index.js')
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), { Page: value => { result = value }, wx, require: name => name.endsWith('/farm') ? f : require(path.resolve(path.dirname(file), name)) })
    result.data = structuredClone(result.data); result.setData = value => Object.assign(result.data, value)
    return result
  }
  async function edit(p = page()) { p.data.tab = 'members'; await p.onShow(); await p.openMember(event('member')); await p.editMember(); return p }
  return { page, edit, stored, session, f, calls, writes, login, get modals() { return modals }, set allowed(v) { allowed = v }, set version(v) { version = v }, set existingVersion(v) { existingVersion = v }, set offline(v) { offline = v }, set receipt(v) { receipt = v }, set roleApi(v) { roleApi = v }, set memberRole(v) { memberRole = v }, set modalAnswer(v) { modalAnswer = v }, set storageFails(v) { storageFails = v }, set deniedMember(v) { deniedMember = v }, set listFails(v) { listFails = v }, set catalogWait(v) { catalogWait = v } }
}
test('native unload and re-entry restore ordinary inputs after fresh authorization with original CAS and timed scope', async () => {
  const fx = fixture(), first = await fx.edit()
  first.roleInput(input(2)); first.unitsInput(input(['pond', 'pond-b'])); first.reasonInput(input('本人核对原因'))
  first.onUnload(); const next = fx.page(); await next.onShow()
  assert.equal(next.data.memberEditing, true); assert.equal(next.data.reason, '本人核对原因'); assert.equal(next.data.roleIndex, 2)
  assert.deepEqual(Array.from(next.data.selectedUnitIds), ['pond', 'pond-b']); assert.equal(next.data.selected.version, 4); assert.equal(fx.writes.length, 0)
  await next.saveMember(); assert.equal(fx.writes.length, 1); assert.equal(fx.writes[0].body.expected_version, 4); assert.equal(fx.writes[0].body.scopes[0].valid_until, '2027-01-01T00:00:00Z')
  const after = fx.page(); await after.onShow(); assert.equal(after.data.selected, null)
})
test('cancelled discard keeps draft; explicit discard removes it without sending anything', async () => {
  const fx = fixture(), p = await fx.edit(); p.reasonInput(input('未提交'))
  fx.modalAnswer = false; await p.close(); assert.equal(p.data.memberEditing, true)
  p.onUnload(); const next = fx.page(); await next.onShow(); assert.equal(next.data.reason, '未提交')
  fx.modalAnswer = true; await next.discardDraft(); next.onUnload(); const after = fx.page(); await after.onShow(); assert.equal(after.data.selected, null); assert.equal(fx.writes.length, 0)
})
test('changed member version keeps visible draft blocked until explicit discard; never adopts current CAS', async () => {
  const fx = fixture(), p = await fx.edit(); p.reasonInput(input('原版本说明')); p.roleInput(input(1)); p.onUnload(); fx.version = 9
  const next = fx.page(); await next.onShow(); assert.equal(next.data.reason, '原版本说明'); assert.equal(next.data.selected.version, 4); assert.equal(next.data.draftConflict, true)
  await next.saveMember(); assert.equal(fx.writes.length, 0); await next.discardDraft(); assert.equal(next.data.selected, null)
  await next.openMember(event('member')); await next.editMember(); assert.equal(next.data.selected.version, 9); assert.equal(next.data.reason, '')
})
test('lost highest qualification and a different identity cannot expose the saved editor; original actor may recover after fresh authorization', async () => {
  const fx = fixture(), p = await fx.edit(); p.reasonInput(input('private')); p.onUnload(); fx.allowed = false
  const denied = fx.page(); await denied.onShow(); assert.equal(denied.data.selected, null); assert.equal(denied.data.reason, ''); assert.equal(denied.data.available, false)
  fx.allowed = true; fx.login('other'); const other = fx.page(); await other.onShow(); assert.equal(other.data.selected, null); assert.equal(other.data.reason, '')
  fx.login('owner'); const own = fx.page(); await own.onShow(); assert.equal(own.data.reason, 'private'); assert.equal(fx.writes.length, 0)
})
test('target detail 403 clears visible editor but does not delete the original local draft', async () => {
  const fx = fixture(), p = await fx.edit(); p.reasonInput(input('private')); p.onUnload(); fx.deniedMember = true
  const denied = fx.page(); await denied.onShow(); assert.equal(denied.data.selected, null); assert.equal(denied.data.reason, ''); assert.equal(denied.data.available, false)
  fx.deniedMember = false; const next = fx.page(); await next.onShow(); assert.equal(next.data.reason, 'private'); assert.equal(fx.writes.length, 0)
})
test('issued unknown command takes priority over ordinary draft and receipt recovery never generates another write', async () => {
  const fx = fixture(), p = await fx.edit(); p.roleInput(input(2)); p.reasonInput(input('保存前草稿')); fx.offline = true; await p.saveMember(); const original = structuredClone(p.command)
  p.onUnload(); const next = fx.page(); await next.onShow(); assert.equal(next.data.pending, true); assert.equal(next.data.memberEditing, false); assert.equal(next.data.reason, ''); assert.equal(next.command.body.client_command_id, original.body.client_command_id)
  fx.receipt = { membership_id: 'member', version: 6, status: 'ACTIVE', role_code: 'TECHNICIAN', scope_mode: 'SCOPED', configured: ['role'], iam_account_created: false, farm_access_summary: { state: 'ACTIVE', scope: 'SCOPED', effective_permissions: [] } }
  await next.retryCommand(); assert.equal(fx.writes.length, 1); assert.equal(next.data.pending, false); assert.equal(next.data.selected, null)
  const after = fx.page(); await after.onShow(); assert.equal(after.data.selected, null)
})
test('storage failure is visible and retains in-memory input rather than claiming persistence', async () => {
  const fx = fixture(), p = await fx.edit(); fx.storageFails = true; p.reasonInput(input('保留内存'))
  assert.equal(p.data.reason, '保留内存'); assert.match(p.data.error, /本机|草稿/); assert.equal(fx.writes.length, 0)
  p.onHide(); await p.onShow(); assert.equal(p.data.reason, '保留内存'); assert.equal(p.data.draftStored, false); assert.match(p.data.notice, /尚未保存在本机/)
})
test('ordinary application review draft restores rejection and reason without automatic decision', async () => {
  const fx = fixture(), p = fx.page(); await p.onShow(); await p.openApplication(event('join')); p.decisionInput({ currentTarget: { dataset: { decision: 'REJECTED' } } }); p.reasonInput(input('需要本人核实')); p.onUnload()
  const next = fx.page(); await next.onShow(); assert.equal(next.data.selected.request_id, 'join'); assert.equal(next.data.decision, 'REJECTED'); assert.equal(next.data.reason, '需要本人核实'); assert.equal(next.data.selected.version, 4); assert.equal(fx.writes.length, 0)
})
test('same-page background resume does not ask discard and another company never reads the old draft target', async () => {
  const fx = fixture(), p = await fx.edit(); p.reasonInput(input('原公司草稿')); p.onHide(); await p.onShow()
  assert.equal(p.data.reason, '原公司草稿'); assert.equal(fx.modals, 0)
  fx.login('owner', 'company-b'); const at = fx.calls.length; await p.onShow(); assert.equal(p.data.reason, ''); assert.equal(p.data.selected, null); assert.equal(fx.calls.slice(at).includes('/members/member'), false)
  fx.login('owner', 'company'); await p.onShow(); assert.equal(p.data.reason, '原公司草稿'); assert.equal(fx.writes.length, 0)
})
test('restored approval never silently adopts a changed existing-member version', async () => {
  const fx = fixture(), p = fx.page(); await p.onShow(); await p.openApplication(event('join')); p.configureInput(input(true)); p.unitsInput(input(['pond-b'])); p.reasonInput(input('原后补预设')); p.onUnload(); fx.existingVersion = 12
  const next = fx.page(); await next.onShow(); assert.equal(next.data.draftConflict, true); assert.equal(next.data.reason, '原后补预设'); assert.equal(next.data.existingMember.version, 8)
  assert.equal(next.data.units.find(row => row.unit_id === 'pond-b').checked, true)
  const template = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/company/people/index.wxml'), 'utf8').split("selected.kind==='application'")[1].split('memberEditing')[0]
  assert.match(template, /checkbox value="\{\{item.unit_id\}\}" checked="\{\{item.checked\}\}"/)
  assert.match(template, /checkbox value="\{\{item.warehouse_id\}\}" checked="\{\{item.checked\}\}"/)
  await next.approve(); assert.equal(fx.writes.length, 0); await next.discardDraft(); assert.equal(next.data.selected, null)
})
test('malformed local draft has an explicit discard exit and never restores private input or sends', async () => {
  const fx = fixture(); fx.session.save('company-people-draft-v1', { kind: 'bad', values: { reason: 'malformed private' } })
  const p = fx.page(); await p.onShow(); assert.equal(p.data.selected, null); assert.equal(p.data.reason, ''); assert.equal(p.data.hasDraft, true); assert.match(p.data.error, /草稿/)
  await p.discardDraft(); assert.equal(p.data.hasDraft, false); assert.equal(fx.writes.length, 0)
})
test('successful server save followed by draft cleanup failure retains original command for read-only recovery', async () => {
  const fx = fixture(), p = await fx.edit(); p.roleInput(input(2)); p.reasonInput(input('已保存后清理失败')); fx.storageFails = true
  await p.saveMember(); assert.equal(fx.writes.length, 1); assert.equal(p.data.pending, true); const id = p.command.body.client_command_id; assert.match(p.data.error, /已保存/)
  fx.storageFails = false; fx.receipt = { membership_id: 'member', version: 6, status: 'ACTIVE', role_code: 'TECHNICIAN', scope_mode: 'SCOPED', configured: ['role'], iam_account_created: false, farm_access_summary: { state: 'ACTIVE', scope: 'SCOPED', effective_permissions: [] } }
  await p.retryCommand(); assert.equal(fx.writes.length, 1); assert.equal(p.data.pending, false); assert.equal(p.data.hasDraft, false); assert.ok(fx.calls.includes('/sync/receipts/' + id))
})
test('list read failure cannot silently overwrite an unrecovered local draft through an old row', async () => {
  const fx = fixture(), p = await fx.edit(); p.reasonInput(input('列表失败前草稿')); p.onHide(); fx.listFails = true; await p.onShow()
  assert.equal(p.data.hasDraft, true); assert.equal(p.data.selected, null); fx.modalAnswer = false; await p.openMember(event('member')); assert.equal(p.data.selected, null); assert.equal(fx.modals, 1)
  fx.listFails = false; await p.onShow(); assert.equal(p.data.reason, '列表失败前草稿'); assert.equal(fx.writes.length, 0)
})
test('application controls wait for actual catalogs before accepting editable draft values', async () => {
  const fx = fixture(), p = fx.page(); await p.onShow(); let release; fx.catalogWait = new Promise(resolve => { release = resolve })
  const opening = p.openApplication(event('join')); await new Promise(resolve => setImmediate(resolve)); assert.equal(p.data.scopeReady, false)
  const template = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/company/people/index.wxml'), 'utf8').split("selected.kind==='application'")[1].split('memberEditing')[0]
  const controls = [...template.matchAll(/<(?:button|textarea|picker|switch|checkbox)\b[^>]*disabled="\{\{([^}]+)\}\}"/g)]
  assert.equal(controls.length, 8)
  for (const control of controls) assert.equal(vm.runInNewContext(control[1], { ...p.data }), true, control[0])
  release(); await opening; assert.equal(p.data.scopeReady, true)
  for (const control of controls) assert.equal(vm.runInNewContext(control[1], { ...p.data }), false, control[0])
  p.reasonInput(input('完整读取后输入')); p.onUnload(); const next = fx.page(); await next.onShow(); assert.equal(next.data.reason, '完整读取后输入'); assert.equal(fx.writes.length, 0)
})

const names = p => Array.from(p.data.roles).map(r => r.name)
test('role picker shows the 6 selectable roles (fallback) and choosing 设备员 submits role_code=EQUIPMENT', async () => {
  const fx = fixture(), p = await fx.edit()
  assert.deepEqual(names(p), ['养殖员', '场长', '技术员', '仓管员', '设备员', '只看'])
  p.roleInput(input(names(p).indexOf('设备员'))); await p.saveMember()
  assert.equal(fx.writes.length, 1); assert.equal(fx.writes[0].body.role_code, 'EQUIPMENT')
})
test('role picker is built from the role-definitions API without the company super admin', async () => {
  const fx = fixture(); fx.roleApi = { items: [{ role_code: 'COMPANY_ADMIN', name: '公司超级管理员' }, { role_code: 'MANAGER', name: '场长' }, { role_code: 'EQUIPMENT', name: '设备员' }, { role_code: 'FARMER', name: '养殖员' }] }
  const p = await fx.edit()
  assert.deepEqual(names(p), ['养殖员', '场长', '设备员'])
  p.roleInput(input(2)); await p.saveMember(); assert.equal(fx.writes[0].body.role_code, 'EQUIPMENT')
})
test('platform person page no longer renders the per-code allow/deny editor', () => {
  const wxml = fs.readFileSync(path.join(__dirname, '../miniprogram/platform/person/index.wxml'), 'utf8')
  assert.ok(wxml.includes('个人调整请在电脑后台办理'))
  for (const word of ['单独允许', '单独禁止', 'bindchange="grant"', 'savePermissions']) assert.ok(!wxml.includes(word), word)
})

test('editing scope of a legacy PHOTO_MANAGER member keeps 职责待核对 and does not send role_code', async () => {
  const fx = fixture(); fx.memberRole = 'PHOTO_MANAGER'
  const p = await fx.edit()
  assert.equal(p.data.roleIndex, -1)
  p.unitsInput(input(['pond', 'pond-b'])); await p.saveMember()
  assert.equal(fx.writes.length, 1); assert.ok(!('role_code' in fx.writes[0].body)); assert.ok(Array.isArray(fx.writes[0].body.scopes))
})
