const f = require('../../../services/farm')
const { allItems } = require('../../../services/pagination')
const { copyBackend } = require('../../management-link')
const key = 'company-people-command-v1'
const draftKey = 'company-people-draft-v1'
const roleDefs = require('../../../services/roles')
let roles = roleDefs.fallback.slice()
const roleName = code => roleDefs.nameOf(code, roles)
const current = (page, scope, sequence) => !page.hidden && page.sequence === sequence && f.session.matches(scope)
Page({
  data: { session: {}, loading: false, saving: false, error: '', notice: '', available: false, canReview: false, canUpdate: false, canScope: false, tab: 'pending', members: [], applications: [], selected: null, query: '', hasMore: false, roles, roleIndex: 0, decision: 'APPROVED', reason: '', units: [], warehouses: [], scopeReady: false, existingMember: null, configureApproval: true, pending: false, selectedUnitIds: [], selectedWarehouseIds: [], scopeNames: [], effectiveNames: [], isOwner: false, memberEditing: false, allCompany: false, hasDraft: false, draftStored: false, draftConflict: false, preservedScopeCount: 0, hasTimedScopes: false, legacyReset: false },
  onShow() { this.hidden = false; return this.reload(true) },
  onHide() { this.rememberDraft(); this.hidden = true; this.sequence = (this.sequence || 0) + 1; this.detailSequence = (this.detailSequence || 0) + 1; this.setData({ saving: false }) },
  onUnload() { this.onHide() },
  clear(error) { this.command = null; this.unsavedDraft = null; this.memberScopes = []; this.memberSelection = null; this.memberEditBaseline = null; this.setData({ query: '', reason: '', roleIndex: 0, existingMember: null, scopeReady: false, selectedUnitIds: [], selectedWarehouseIds: [], legacyReset: false, allCompany: false, notice: '', available: false, members: [], applications: [], selected: null, memberEditing: false, units: [], warehouses: [], scopeNames: [], effectiveNames: [], canReview: false, canUpdate: false, canScope: false, pending: false, loading: false, saving: false, hasDraft: false, draftConflict: false, error }) },
  fail(error, scope, sequence) {
    if (!current(this, scope, sequence) && !f.sessionExpired(error, scope)) return
    if ([401, 403].includes(error.status)) this.clear(f.displayError(error))
    else this.setData({ error: f.displayError(error) })
  },
  async reload(resumeDraft) {
    const entering = f.session.snapshot(), changed = this.generation !== undefined && this.generation !== entering.generation
    // 旧账号/公司资料先清理，不能让旧草稿确认拦住新上下文的权限核验。
    if (changed) this.clear('')
    if (this.data.saving || !changed && resumeDraft !== true && !await this.confirmDiscard()) return
    const sequence = this.sequence = (this.sequence || 0) + 1
    this.detailSequence = (this.detailSequence || 0) + 1
    if (!f.requireCompany(this)) return
    const scope = f.session.snapshot(), same = this.generation === scope.generation
    this.generation = scope.generation
    this.setData({ loading: true, available: false, selected: null, memberEditing: false, scopeReady: false, reason: '', hasDraft: false, draftConflict: false, error: '', ...(same ? {} : { members: [], applications: [], units: [], warehouses: [], query: '', pending: false, notice: '' }) })
    try {
      const boot = await f.api.get('/bootstrap')
      if (!current(this, scope, sequence)) return
      const codes = boot && boot.member && boot.member.permissions
      if (!Array.isArray(codes)) throw new Error('人员权限未完整读取，请重试')
      const owner = boot.member.is_company_permission_owner === true && codes.includes('members.permission_manage')
      if (!owner || !codes.includes('members.read')) { this.clear('人员管理由本公司的公司超级管理员办理'); return }
      f.session.save('bootstrap', boot)
      roles = await roleDefs.load(f.api)
      if (!current(this, scope, sequence)) return
      this.setData({ roles })
      const command = f.session.load(key, null)
      if (command && (command.userId !== scope.userId || command.organizationId !== scope.organizationId || !command.body || typeof command.body.client_command_id !== 'string' || !['post', 'patch'].includes(command.method) || !/^\/(join-requests\/[A-Za-z0-9_-]+\/decision|members\/[A-Za-z0-9_-]+(?:\/configuration)?)$/.test(command.path))) throw new Error('原人员操作需要核对，已停止保存')
      this.command = command
      const ordinaryDraft = !command && (this.unsavedDraft || f.session.load(draftKey, null))
      this.setData({ available: true, canReview: codes.includes('members.join_review') && codes.includes('members.scope_manage'), canUpdate: codes.includes('members.update'), canScope: codes.includes('members.scope_manage'), pending: !!command, hasDraft: !!ordinaryDraft, draftStored: !!ordinaryDraft && (!this.unsavedDraft || this.data.draftStored !== false), notice: command ? '上次操作结果待核对，请继续原操作' : this.data.notice, units: [], warehouses: [] })
      await this.readList(scope, sequence)
      if (current(this, scope, sequence) && !command) await this.restoreDraft(scope, sequence)
    } catch (error) { this.fail(error, scope, sequence) }
    finally { if (current(this, scope, sequence)) this.setData({ loading: false }) }
  },
  async readList(scope, sequence, cursor = '') {
    const path = this.data.tab === 'members' ? '/members?limit=20&q=' + encodeURIComponent(this.data.query.trim()) + '&sort=-joined_at' : '/join-requests?limit=20&status=PENDING'
    const result = await f.api.get(path + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''))
    if (!current(this, scope, sequence)) return
    if (!result || !Array.isArray(result.items) || result.has_more && (!result.next_cursor || result.next_cursor === cursor)) throw new Error('人员列表未完整读取，请重试')
    this.nextCursor = result.has_more ? result.next_cursor : ''
    if (this.data.tab === 'members') this.setData({ members: (cursor ? this.data.members : []).concat(result.items.map(item => ({ ...item, roleName: roleName(item.role_code), statusName: item.status === 'ACTIVE' ? (item.farm_access_summary && item.farm_access_summary.state === 'INACTIVE' ? '账号不可访问' : '已加入') : item.status === 'SUSPENDED' ? '已停用' : '已退出' }))), hasMore: !!result.has_more })
    else this.setData({ applications: (cursor ? this.data.applications : []).concat(result.items.filter(item => item.status === 'PENDING')), hasMore: !!result.has_more })
  },
  async switchTab(e) { const tab = e.currentTarget.dataset.tab; if (!['members', 'pending'].includes(tab) || this.data.loading || this.data.saving || !await this.confirmDiscard()) return; this.setData({ tab, selected: null, hasMore: false }); return this.reload() },
  queryInput(e) { this.setData({ query: e.detail.value }) },
  async more() { if (!this.data.available || this.data.loading || this.data.saving || !this.data.hasMore) return; const scope = f.session.snapshot(), sequence = this.sequence; this.setData({ loading: true }); try { await this.readList(scope, sequence, this.nextCursor) } catch (error) { this.fail(error, scope, sequence) } finally { if (current(this, scope, sequence)) this.setData({ loading: false }) } },
  async openApplication(e, restored) {
    const item = restored || this.data.applications.find(row => row.request_id === e.currentTarget.dataset.id)
    if (!this.data.available || !this.data.canReview || this.data.pending || this.data.loading && !restored || this.data.saving || !item || !restored && !await this.confirmDiscard()) return
    const scope = f.session.snapshot(), sequence = this.sequence, ticket = this.detailSequence = (this.detailSequence || 0) + 1
    this.setData({ selected: { ...item, kind: 'application' }, decision: 'APPROVED', roleIndex: 0, reason: '', selectedUnitIds: [], selectedWarehouseIds: [], existingMember: null, configureApproval: true, scopeReady: false, error: '' })
    try {
      const [units, warehouses, members] = await Promise.all([allItems(f.api, '/units?limit=100'), allItems(f.api, '/warehouses?limit=100'), allItems(f.api, '/members?limit=100&q=' + encodeURIComponent(item.user_id))])
      if (!current(this, scope, sequence) || ticket !== this.detailSequence) return
      const existingMember = members.find(row => row.user_id === item.user_id) || null
      this.setData({ existingMember: existingMember && { ...existingMember, roleName: roleName(existingMember.role_code) }, configureApproval: !existingMember, units: units.filter(item => item.status === 'ACTIVE'), warehouses: warehouses.filter(item => item.status === 'ACTIVE'), scopeReady: true })
    } catch (error) { this.fail(error, scope, sequence) }
  },
  async openMember(e, restored) {
    const id = e.currentTarget.dataset.id
    if (!this.data.available || this.data.pending || this.data.loading && !restored || this.data.saving || !restored && (!this.data.members.some(row => row.membership_id === id) || !await this.confirmDiscard())) return
    const scope = f.session.snapshot(), sequence = this.sequence, ticket = this.detailSequence = (this.detailSequence || 0) + 1
    this.setData({ selected: null, error: '', loading: true })
    try {
      const [member, scopes, permissions] = await Promise.all([f.api.get('/members/' + encodeURIComponent(id)), f.api.get('/members/' + encodeURIComponent(id) + '/scopes'), f.api.get('/members/' + encodeURIComponent(id) + '/permissions')])
      if (!current(this, scope, sequence) || ticket !== this.detailSequence) return
      if (!member || member.membership_id !== id || !Number.isSafeInteger(member.version) || member.version !== permissions.version || !Array.isArray(permissions.effective_permissions) || !Array.isArray(scopes.items)) throw new Error('成员资料已有变化，请重新读取')
      this.memberScopes = scopes.items.map(row => Object.fromEntries(['station_id', 'group_id', 'unit_id', 'warehouse_id', 'valid_from', 'valid_until'].filter(field => row[field] != null).map(field => [field, row[field]])))
      const boot = f.session.load('bootstrap', {}), names = new Map([...(boot.units || []).map(row => [row.unit_id, row.name]), ...(boot.stations || []).map(row => [row.station_id, row.name]), ...(boot.groups || []).map(row => [row.group_id, row.name]), ...(boot.warehouses || []).map(row => [row.warehouse_id, row.name])]), catalog = boot.permission_catalog || []
      this.setData({ memberEditing: false, selected: { ...member, kind: 'member', roleName: roleName(member.role_code) }, isOwner: permissions.is_company_permission_owner === true, scopeNames: scopes.items.map(row => names.get(row.unit_id || row.station_id || row.group_id || row.warehouse_id) || '范围档案待读取'), effectiveNames: permissions.effective_permissions.map(code => { const item = catalog.find(row => row.code === code); return item && (item.name || item.label) || code }) })
    } catch (error) { this.fail(error, scope, sequence) }
    finally { if (current(this, scope, sequence)) this.setData({ loading: false }) }
  },
  async editMember() {
    const item = this.data.selected
    if (!this.data.available || !this.data.canUpdate || !this.data.canScope || this.data.isOwner || this.data.pending || this.data.saving || !item || item.kind !== 'member') return
    const scope = f.session.snapshot(), sequence = this.sequence, ticket = this.detailSequence = (this.detailSequence || 0) + 1
    const legacyReset = item.status !== 'ACTIVE' && !item.access_reset_at
    if (legacyReset) this.memberScopes = []
    this.memberSelection = null; this.memberEditBaseline = { role_code: legacyReset ? 'FARMER' : item.role_code, scope_mode: legacyReset ? 'SCOPED' : item.scope_mode }
    this.setData({ memberEditing: true, legacyReset, scopeReady: false, roleIndex: legacyReset ? 0 : roles.findIndex(role => role.code === item.role_code), allCompany: !legacyReset && item.scope_mode === 'ALL_COMPANY', reason: '', error: '', selectedUnitIds: [], selectedWarehouseIds: [] })
    try {
      const [units, warehouses] = await Promise.all([allItems(f.api, '/units?limit=100'), allItems(f.api, '/warehouses?limit=100')])
      if (!current(this, scope, sequence) || ticket !== this.detailSequence) return
      const activeUnits = units.filter(row => row.status === 'ACTIVE'), activeWarehouses = warehouses.filter(row => row.status === 'ACTIVE'), scopes = this.memberScopes || []
      const selectedUnitIds = [...new Set(scopes.filter(row => activeUnits.some(unit => unit.unit_id === row.unit_id)).map(row => row.unit_id))], selectedWarehouseIds = [...new Set(scopes.filter(row => activeWarehouses.some(warehouse => warehouse.warehouse_id === row.warehouse_id)).map(row => row.warehouse_id))]
      this.memberSelection = { units: selectedUnitIds.slice().sort(), warehouses: selectedWarehouseIds.slice().sort() }
      this.setData({ units: activeUnits.map(row => ({ ...row, checked: selectedUnitIds.includes(row.unit_id) })), warehouses: activeWarehouses.map(row => ({ ...row, checked: selectedWarehouseIds.includes(row.warehouse_id) })), selectedUnitIds, selectedWarehouseIds, hasTimedScopes: scopes.some(row => row.valid_until || row.valid_from && new Date(row.valid_from).getTime() > Date.now()), preservedScopeCount: scopes.filter(row => !selectedUnitIds.includes(row.unit_id) && !selectedWarehouseIds.includes(row.warehouse_id)).length, scopeReady: true })
    } catch (error) { this.fail(error, scope, sequence) }
  },
  async cancelMemberEdit() { if (!this.data.saving && !this.data.pending && await this.confirmDiscard()) this.setData({ memberEditing: false, error: '' }) },
  allCompanyInput(e) { if (!this.data.saving && !this.data.pending) { this.setData({ allCompany: e.detail.value }); this.rememberDraft() } },
  saveMember() {
    if (this.data.draftConflict) { this.setData({ error: '原资料已变化，请核对草稿后放弃并重新读取。' }); return }
    const item = this.data.selected, role = roles[this.data.roleIndex]
    if (!this.data.available || !this.data.canUpdate || !this.data.canScope || this.data.isOwner || this.data.pending || this.data.saving || !this.data.memberEditing || !this.data.scopeReady || !item || item.kind !== 'member') return
    if (!Number.isSafeInteger(item.version) || item.version < 1 || (!role && this.data.legacyReset) || !this.memberSelection) { this.setData({ error: '成员配置未完整读取，请重新打开' }); return }
    const mode = this.data.allCompany ? 'ALL_COMPANY' : 'SCOPED', body = { expected_version: item.version, ...(this.data.legacyReset ? { role_code: role.code, scope_mode: mode, scopes: [] } : {}) }
    if (role && role.code !== item.role_code) body.role_code = role.code
    if (mode !== item.scope_mode) body.scope_mode = mode
    const units = this.data.selectedUnitIds, warehouses = this.data.selectedWarehouseIds
    if (units.some(id => !this.data.units.some(row => row.unit_id === id)) || warehouses.some(id => !this.data.warehouses.some(row => row.warehouse_id === id))) { this.setData({ error: '范围已变化，请重新打开成员' }); return }
    if (JSON.stringify(units.slice().sort()) !== JSON.stringify(this.memberSelection.units) || JSON.stringify(warehouses.slice().sort()) !== JSON.stringify(this.memberSelection.warehouses)) {
      const original = this.memberScopes || []
      body.scopes = original.filter(row => !this.data.units.some(unit => unit.unit_id === row.unit_id) && !this.data.warehouses.some(warehouse => warehouse.warehouse_id === row.warehouse_id) || units.includes(row.unit_id) || warehouses.includes(row.warehouse_id))
      units.filter(id => !original.some(row => row.unit_id === id)).forEach(unit_id => body.scopes.push({ unit_id }))
      warehouses.filter(id => !original.some(row => row.warehouse_id === id)).forEach(warehouse_id => body.scopes.push({ warehouse_id }))
    }
    if (Object.keys(body).length === 1) { this.setData({ error: '没有需要保存的修改' }); return }
    if (body.scope_mode === 'ALL_COMPANY' && !this.data.reason.trim()) { this.setData({ error: '开放全公司范围请填写具体原因' }); return }
    if (this.data.reason.trim()) body.reason = this.data.reason.trim()
    return this.begin({ path: '/members/' + encodeURIComponent(item.membership_id) + '/configuration', method: 'post', title: '成员配置已保存', targetId: item.membership_id, targetStatus: item.status, body })
  },
  dirty() {
    const selected = this.data.selected
    if (!selected || this.data.pending) return false
    if (selected.kind === 'application') return !!(this.data.reason.trim() || this.data.roleIndex || this.data.selectedUnitIds.length || this.data.selectedWarehouseIds.length || this.data.decision !== 'APPROVED' || this.data.existingMember && this.data.configureApproval)
    if (!this.data.memberEditing || !this.memberSelection) return false
    const baseline = this.memberEditBaseline || selected
    return !!(this.data.reason.trim() || (!!roles[this.data.roleIndex] && roles[this.data.roleIndex].code !== baseline.role_code) || this.data.allCompany !== (baseline.scope_mode === 'ALL_COMPANY') || JSON.stringify(this.data.selectedUnitIds.slice().sort()) !== JSON.stringify(this.memberSelection.units) || JSON.stringify(this.data.selectedWarehouseIds.slice().sort()) !== JSON.stringify(this.memberSelection.warehouses))
  },
  rememberDraft() {
    const scope = f.session.snapshot(), item = this.data.selected
    if (this.hidden || this.generation !== scope.generation || !this.data.available || this.data.pending || this.command || !this.data.scopeReady || !item || !this.dirty() && !this.data.hasDraft || !Number.isSafeInteger(item.version)) return
    const values = Object.fromEntries(['roleIndex', 'decision', 'configureApproval', 'reason', 'selectedUnitIds', 'selectedWarehouseIds', 'allCompany'].map(field => [field, this.data[field]]))
    const draft = { authMode: scope.authMode, userId: scope.userId, organizationId: scope.organizationId, kind: item.kind, id: item.request_id || item.membership_id, version: item.version, existingMemberVersion: this.data.existingMember && this.data.existingMember.version || null, values }
    this.unsavedDraft = draft
    try { f.session.save(draftKey, draft); this.setData({ hasDraft: true, draftStored: true }) }
    catch (_) { this.setData({ hasDraft: true, draftStored: false, error: '未保存修改暂未保存在本机，请保留当前页面后重试。' }) }
  },
  clearDraft() { f.session.save(draftKey, null); this.unsavedDraft = null; this.setData({ hasDraft: false, draftConflict: false }) },
  async restoreDraft(scope, sequence) {
    const draft = this.unsavedDraft || f.session.load(draftKey, null)
    if (!draft) return
    this.setData({ hasDraft: true, draftStored: !this.unsavedDraft || this.data.draftStored !== false })
    const values = draft.values
    if (draft.authMode !== scope.authMode || draft.userId !== scope.userId || draft.organizationId !== scope.organizationId || !['member', 'application'].includes(draft.kind) || typeof draft.id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(draft.id) || !Number.isSafeInteger(draft.version) || draft.version < 1 || !values || typeof values.reason !== 'string' || !Number.isInteger(values.roleIndex) || (values.roleIndex !== -1 && !roles[values.roleIndex]) || !['APPROVED', 'REJECTED'].includes(values.decision) || !Array.isArray(values.selectedUnitIds) || !Array.isArray(values.selectedWarehouseIds) || [...values.selectedUnitIds, ...values.selectedWarehouseIds].some(id => typeof id !== 'string') || typeof values.allCompany !== 'boolean' || typeof values.configureApproval !== 'boolean') throw new Error('本机人员草稿需要核对，未自动恢复。')
    this.setData({ tab: draft.kind === 'member' ? 'members' : 'pending' })
    if (draft.kind === 'application') {
      if (!this.data.canReview) return
      const item = (await allItems(f.api, '/join-requests?limit=100&status=PENDING')).find(row => row.request_id === draft.id)
      if (!current(this, scope, sequence)) return
      if (!item) { this.setData({ error: '原申请已不在待办中，草稿保留；可放弃草稿并重读。' }); return }
      await this.openApplication(null, item)
    } else {
      if (!this.data.canUpdate || !this.data.canScope) return
      await this.openMember({ currentTarget: { dataset: { id: draft.id } } }, true)
      if (!current(this, scope, sequence) || !this.data.available || !this.data.selected || this.data.isOwner) return
      await this.editMember()
    }
    if (!current(this, scope, sequence) || !this.data.available || !this.data.scopeReady || !this.data.selected) return
    const existing = this.data.existingMember, expectedExisting = draft.existingMemberVersion
    const conflict = this.data.selected.version !== draft.version || draft.kind === 'application' && (existing && existing.version || null) !== expectedExisting || values.selectedUnitIds.some(id => !this.data.units.some(row => row.unit_id === id)) || values.selectedWarehouseIds.some(id => !this.data.warehouses.some(row => row.warehouse_id === id))
    this.setData({ ...values, selected: { ...this.data.selected, version: draft.version }, existingMember: existing && { ...existing, version: expectedExisting }, units: this.data.units.map(row => ({ ...row, checked: values.selectedUnitIds.includes(row.unit_id) })), warehouses: this.data.warehouses.map(row => ({ ...row, checked: values.selectedWarehouseIds.includes(row.warehouse_id) })), hasDraft: true, draftConflict: conflict, notice: conflict ? '原资料或范围已变化。草稿仍保留，请核对后放弃并重新读取。' : this.data.draftStored ? '上次未保存修改已恢复，请核对后保存。' : '未保存修改从当前页面恢复，尚未保存在本机。' })
  },
  async discardDraft() {
    if (!this.data.available || this.data.pending || this.data.saving || this.data.loading) return
    const scope = f.session.snapshot(), sequence = this.sequence
    const answer = await new Promise(resolve => wx.showModal({ title: '放弃未保存修改', content: '放弃本机草稿，并读取当前资料。', confirmText: '放弃并重读', success: resolve, fail: () => resolve({ confirm: false }) }))
    if (!answer.confirm || !current(this, scope, sequence)) return
    try { this.clearDraft(); this.setData({ selected: null, memberEditing: false }); return this.reload(true) }
    catch (_) { this.setData({ error: '本机草稿暂未清理，请保留当前页面后重试。' }) }
  },
  async confirmDiscard() {
    if (!this.dirty() && !this.data.hasDraft) return true
    const scope = f.session.snapshot(), sequence = this.sequence
    const answer = await new Promise(resolve => wx.showModal({ title: '放弃未保存修改', content: '本次职责和范围尚未保存。', confirmText: '放弃修改', success: resolve, fail: () => resolve({ confirm: false }) }))
    if (!answer.confirm || !current(this, scope, sequence)) return false
    try { this.clearDraft(); return true }
    catch (_) { this.setData({ error: '本机草稿暂未清理，请保留当前页面后重试。' }); return false }
  },
  async close() { if (this.data.saving || this.data.pending || !await this.confirmDiscard()) return; this.detailSequence = (this.detailSequence || 0) + 1; this.setData({ selected: null, memberEditing: false }) },
  decisionInput(e) { if (!this.data.saving && !this.data.pending) { this.setData({ decision: e.currentTarget.dataset.decision }); this.rememberDraft() } },
  configureInput(e) { if (!this.data.saving && !this.data.pending) { this.setData({ configureApproval: e.detail.value }); this.rememberDraft() } },
  roleInput(e) { if (!this.data.saving && !this.data.pending) { this.setData({ roleIndex: Number(e.detail.value) }); this.rememberDraft() } },
  reasonInput(e) { if (!this.data.saving && !this.data.pending) { this.setData({ reason: e.detail.value }); this.rememberDraft() } },
  unitsInput(e) { if (!this.data.saving && !this.data.pending) { this.setData({ selectedUnitIds: e.detail.value, units: this.data.units.map(row => ({ ...row, checked: e.detail.value.includes(row.unit_id) })) }); this.rememberDraft() } },
  warehousesInput(e) { if (!this.data.saving && !this.data.pending) { this.setData({ selectedWarehouseIds: e.detail.value, warehouses: this.data.warehouses.map(row => ({ ...row, checked: e.detail.value.includes(row.warehouse_id) })) }); this.rememberDraft() } },
  approve() {
    if (this.data.draftConflict) { this.setData({ error: '原资料已变化，请核对草稿后放弃并重新读取。' }); return }
    const item = this.data.selected
    if (!this.data.available || !this.data.canReview || this.data.pending || this.data.saving || !item || item.kind !== 'application') return
    const approved = this.data.decision === 'APPROVED', configure = this.data.configureApproval, role = roles[this.data.roleIndex]
    if (!Number.isSafeInteger(item.version) || item.version < 1) { this.setData({ error: '申请版本未完整读取，请刷新' }); return }
    if (approved && configure && this.data.existingMember && (!Number.isSafeInteger(this.data.existingMember.version) || this.data.existingMember.version < 1)) { this.setData({ error: '成员配置版本尚未确认，请重新读取申请' }); return }
    if (approved && (!this.data.scopeReady || configure && (!role || !this.data.selectedUnitIds.length))) { this.setData({ error: '请选择实际负责的塘口' }); return }
    if (!approved && !this.data.reason.trim()) { this.setData({ error: '请填写暂不通过的原因' }); return }
    const units = this.data.selectedUnitIds.filter(id => this.data.units.some(row => row.unit_id === id)), warehouses = this.data.selectedWarehouseIds.filter(id => this.data.warehouses.some(row => row.warehouse_id === id))
    if (approved && (units.length !== this.data.selectedUnitIds.length || warehouses.length !== this.data.selectedWarehouseIds.length)) { this.setData({ error: '授权范围已变化，请重新读取' }); return }
    return this.begin({ path: '/join-requests/' + encodeURIComponent(item.request_id) + '/decision', method: 'post', title: approved ? '通过并开通' : '暂不通过', targetId: item.request_id, body: { expected_version: item.version, decision: approved ? 'APPROVED' : 'REJECTED', reason: this.data.reason.trim() || (configure ? '批准加入；职责：' + role.name + '；塘口：' + units.map(id => this.data.units.find(row => row.unit_id === id).name).join('、') : '批准恢复加入，沿用已配置的职责与范围'), ...(approved && configure ? { ...(this.data.existingMember ? { expected_member_version: this.data.existingMember.version } : {}), role_code: role.code, scope_mode: 'SCOPED', scopes: units.map(unit_id => ({ unit_id })).concat(warehouses.map(warehouse_id => ({ warehouse_id }))) } : {}) } })
  },
  async suspend() {
    const item = this.data.selected, scope = f.session.snapshot(), sequence = this.sequence
    if (!this.data.available || !this.data.canUpdate || this.data.pending || this.data.saving || !item || item.kind !== 'member' || item.status !== 'ACTIVE') return
    this.setData({ saving: true })
    try {
      const answer = await new Promise((resolve, reject) => wx.showModal({ title: '停止该公司访问', content: item.display_name + (this.data.isOwner ? '是公司超级管理员。停用将停止其公司管理及业务访问，最后一位公司超级管理员的保护仍由系统核验。' : '将不能再访问本公司。其他公司的访问不变。'), confirmText: '停用成员', confirmColor: '#A83A38', success: resolve, fail: reject }))
      if (!current(this, scope, sequence) || !answer.confirm) return
      this.setData({ saving: false })
      return this.begin({ path: '/members/' + encodeURIComponent(item.membership_id), method: 'patch', title: '成员已停用', targetId: item.membership_id, body: { expected_version: item.version, status: 'SUSPENDED' } })
    } catch (error) { this.fail(error, scope, sequence) }
    finally { if (current(this, scope, sequence) && !this.command) this.setData({ saving: false }) }
  },
  begin(next) {
    if (this.command || this.data.pending || this.data.saving) return
    const scope = f.session.snapshot()
    if (this.hidden || this.generation !== scope.generation) return
    const command = { ...next, userId: scope.userId, organizationId: scope.organizationId, body: { ...next.body, client_command_id: f.uuid() } }
    try { f.session.save(key, command); this.command = command; this.setData({ pending: true, error: '' }); return this.retryCommand() }
    catch (error) { this.setData({ error: f.displayError(error) }) }
  },
  async retryCommand() {
    if (!this.command || !this.data.available || this.data.saving) return
    const command = this.command, scope = f.session.snapshot(), sequence = this.sequence
    if (this.hidden || this.generation !== scope.generation) return
    const configuring = command.path.endsWith('/configuration'), deciding = command.path.startsWith('/join-requests/')
    if (command.userId !== scope.userId || command.organizationId !== scope.organizationId || deciding && !this.data.canReview || !deciding && !this.data.canUpdate || configuring && !this.data.canScope) return
    this.setData({ saving: true, error: '', notice: '' })
    let accepted = false
    try {
      let result
      if (command.attempted) {
        try { result = await f.api.get('/sync/receipts/' + encodeURIComponent(command.body.client_command_id)) }
        catch (error) { if (error.status !== 404) throw error }
        if (!current(this, scope, sequence)) return
        if (!result) {
          const latest = !deciding ? await f.api.get('/members/' + encodeURIComponent(command.targetId)) : (await allItems(f.api, '/join-requests?limit=100')).find(row => row.request_id === command.targetId)
          if (!current(this, scope, sequence)) return
          if (!latest || latest.version !== command.body.expected_version || deciding && latest.status !== 'PENDING') throw new Error('资料已变化且原回执未确认，请保留原操作并核对最新状态')
        }
      }
      if (!result) {
        this.command = { ...command, attempted: true }; f.session.save(key, this.command)
        result = await f.api[command.method](command.path, command.body)
      }
      if (!current(this, scope, sequence)) return
      if (!result || !Number.isSafeInteger(result.version) || (configuring ? result.version <= command.body.expected_version : result.version !== command.body.expected_version + 1) || (deciding ? result.request_id !== command.targetId || result.status !== command.body.decision || command.body.decision === 'APPROVED' && (!result.onboarding_result || result.onboarding_result.membership_id !== result.membership_id) : result.membership_id !== command.targetId || result.status !== (configuring ? command.targetStatus : 'SUSPENDED'))) throw new Error('保存回执尚未确认，请继续核对原操作')
      if (configuring || deciding && command.body.decision === 'APPROVED') {
        const opened = configuring ? result : result.onboarding_result, summary = opened.farm_access_summary
        const configured = ['role_code', 'scope_mode', 'scopes', 'grants'].filter(field => Object.prototype.hasOwnProperty.call(command.body, field)).map(field => ({ role_code: 'role' })[field] || field)
        if (opened.status !== (configuring ? command.targetStatus : 'ACTIVE') || !Number.isSafeInteger(opened.version) || opened.version < 1 || opened.iam_account_created !== false || !Array.isArray(opened.configured) || configured.some(field => !opened.configured.includes(field)) || command.body.role_code && opened.role_code !== command.body.role_code || command.body.scope_mode && opened.scope_mode !== command.body.scope_mode || !summary || opened.status !== 'ACTIVE' && summary.state !== 'INACTIVE' || !['ACTIVE', 'INACTIVE'].includes(summary.state) || !['ALL_COMPANY', 'SCOPED', 'UNCONFIGURED'].includes(summary.scope) || !Array.isArray(summary.effective_permissions)) throw new Error('职责或范围开通回执不完整，请保留原操作核对')
      }
      accepted = true
      this.clearDraft()
      f.session.save(key, null); this.command = null
      let notice = command.title
      if (configuring) notice = result.status !== 'ACTIVE' ? '岗位配置已保存；仍保持' + (result.status === 'SUSPENDED' ? '停用' : '退出') + '状态' : result.farm_access_summary.state === 'INACTIVE' ? '配置已保存；该账号当前不可访问' : '成员配置已保存'
      else if (command.title === '通过并开通') notice = result.onboarding_result.farm_access_summary.state === 'INACTIVE' ? '已加入；该账号当前不可访问' : result.onboarding_result.farm_access_summary.scope === 'UNCONFIGURED' ? '已加入；工作范围尚未配置' : command.body.scopes ? '已加入并保存职责、工作范围' : '已恢复加入，沿用已有配置'
      this.setData({ pending: false, selected: null, notice, saving: false })
      await this.reload()
    } catch (error) { if (current(this, scope, sequence)) { if (accepted) this.setData({ error: '已保存，请重新读取人员列表。' }); else {
        if (!command.attempted && [409, 422].includes(error.status)) {
          try { f.session.save(key + '-rejected', { ...command, rejection: { status: error.status, reason_code: error.reason_code || '', message: f.displayError(error) } }); f.session.save(key, null); this.command = null; this.setData({ pending: false, notice: '本次操作未生效，请核对资料后重新处理' }) }
          catch (storageError) { this.setData({ error: f.displayError(storageError) }); return }
        }
        this.fail(error, scope, sequence)
        if (this.data.available && this.command) this.setData({ notice: '保存结果待核对，请稍后继续核对原操作' })
      } } }
    finally { if (current(this, scope, sequence)) this.setData({ saving: false }) }
  },
  copyBackend() { return copyBackend(wx) },
  async join() { if (!this.data.pending && !this.data.saving && await this.confirmDiscard()) wx.navigateTo({ url: '/pages/login/index' }) },
  async home() { if (!this.data.pending && !this.data.saving && await this.confirmDiscard()) f.route('/pages/home/index') }
})
