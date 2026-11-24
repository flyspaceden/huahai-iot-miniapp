const f = require('../../services/farm')
const { takePending } = require('../../services/qr-login')
const { allItems } = require('../../services/pagination')
const { configuredRun } = require('../../services/alert-drill')
const { platformUser } = require('../../services/admin-auth')
const same = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }
const expiredScope = (error, scope) => f.sessionExpired(error, scope) || error.status === 403 && error.reason_code === 'ADMIN_PLATFORM_REQUIRED' && f.sessionExpired({ status: 401 }, scope)
const visible = (page, scope, epoch) => !page.hidden && (page.actionEpoch || 0) === epoch && same(scope)
const stationBase = name => name ? (/基地$/.test(name) ? name : name + '基地') : ''
// 申请状态说明：选了基地就写明由哪个基地的场长批准；没选基地（旧申请）只到公司超级管理员。
const stationText = item => {
  const base = stationBase(item.station_name)
  if (item.status === 'PENDING') return base ? '已提交，等待' + base + '场长批准' : '已提交，等待公司超级管理员批准'
  return base ? '申请加入' + base : ''
}
const identityApi = { get: path => f.api.get(path, { company: false }) }
Page({
  data: { joinOpen: false, hasPendingApp: false, verifiedPhone: '', loading: false, listLoading: false, error: '', query: '', applicantName: '', contactPhone: '', joinNotes: {}, selectedJoinCompanyId: '', joinPendingName: '', editRequestId: '', editRequestVersion: null, joinPending: false, joinRejected: false, joinStations: [], joinStationId: '', stationsLoading: false, stationsError: false, applicationsReady: false, withdrawPending: false, withdrawPendingName: '', companies: [], applications: [], results: [], searched: false, searchLoading: false, searchError: '', searchPage: 1, searchHasMore: false, session: {}, adminMode: false, platformReady: false, logoutIncomplete: false, adminOpen: false, adminBusy: false, adminMfa: false, adminUseRecovery: false, adminLoginName: '', adminError: '', localTest: f.config.localTest === true, localRuleDrill: !!configuredRun(f.config) },
  onLoad(options={}){this.fromBind=options.from==='bind';this.alertCompany=options.alert_company||'';this.alertUnit=options.alert_unit||'';this.alertId=options.alert_id||'';this.alertStatus=['ALL','ACTIVE'].includes(options.alert_status)?options.alert_status:'ALL'},
  alertLoginPath(){return this.alertCompany?'/pages/login/index'+f.query({alert_company:this.alertCompany,alert_unit:this.alertUnit,alert_id:this.alertId,alert_status:this.alertStatus}):''},
  onShow() { this.hidden = false; if (!this.data.logoutIncomplete && this.ensureRoot()) return; return this.reload() },
  ensureRoot(error) {
    const scope = f.session.snapshot()
    if (scope.userId && scope.organizationId) return false
    const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : []
    if (pages.length > 1) { f.loginRoot(this, error); return true }
    if (typeof wx.hideHomeButton === 'function') wx.hideHomeButton()
    return false
  },
  onHide() { this.hidden = true; this.cancelSearch(); this.cancelAdminLogin(); this.setData({ loading: false, searchLoading: false }); this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.onHide() },
  async reload() {
    const sequence = this.sequence = (this.sequence || 0) + 1
    let scope = f.session.snapshot()
    this.cancelSearch()
    if (this.data.logoutIncomplete) { this.setData({ session: f.session.publicSnapshot(), adminMode: scope.authMode === 'IAM_COOKIE', platformReady: false, error: this.localLogoutNotice, loading: false, listLoading: false }); return }
    const adminMode = scope.authMode === 'IAM_COOKIE'
    this.setData({ ...(this.data.session.userId !== scope.userId || this.data.session.authMode !== scope.authMode ? { results: [], query: '', searched: false, joinOpen: false, verifiedPhone: '' } : {}), session: f.session.publicSnapshot(), adminMode, platformReady: false, ...f.displayLabels, statusNames: { ...(f.displayLabels || {}).statusNames, REJECTED: '不通过' }, companies: [], applications: [], applicationsReady: false, error: f.takeLoginNotice(), listLoading: !!scope.userId })
    this.restoreJoinDraft(scope)
    if (!this.data.error && this.joinDraft && this.joinDraft.command && this.joinDraft.command.wasUnknown) this.setData({ error: '原申请提交结果仍待核对，请刷新我的申请或重试原申请' })
    if (!scope.userId) { this.setData({ searchLoading: false, searchError: '', searchHasMore: false }); return }
    if (adminMode) {
      const active = () => !this.hidden && sequence === this.sequence && same(scope)
      try {
        const restored = await f.ensureAdminSession()
        if (this.hidden || sequence !== this.sequence || !f.session.matches(restored)) return
        scope = f.session.snapshot()
        this.setData({ session: f.session.publicSnapshot(), platformReady: scope.authMode === 'IAM_COOKIE' && scope.authVerified && platformUser(scope.adminUser) })
        const companies = await allItems(identityApi, '/me/companies')
        if (active()) this.setData({ companies, session: f.session.publicSnapshot() })
      } catch (error) { if (!this.hidden && sequence === this.sequence && (same(scope) || expiredScope(error, scope))) this.setData({ error: f.displayError(error), session: f.session.publicSnapshot(), adminMode: f.session.snapshot().authMode === 'IAM_COOKIE', platformReady: same(scope) && this.data.platformReady, listLoading: false, searchLoading: false }) }
      finally { if (active()) this.setData({ listLoading: false, searchLoading: false }) }
      return
    }
    const search = this.search()
    const active = () => !this.hidden && sequence === this.sequence && same(scope)
    try {
      this.loadVerifiedPhone(scope)
      const [companies, applications] = await Promise.all([allItems(identityApi, '/me/companies'), allItems(identityApi, '/me/join-requests')])
      if (!active()) return
      const names = new Map(companies.concat(this.data.results).map(company => [company.organization_id, company.name || company.organization_name]))
      this.setData({ companies, applicationsReady: true, applications: applications.map(item => ({ ...item, companyName: item.organization_name || names.get(item.organization_id) || '公司申请', createdLabel: this.applicationTime(item.created_at), decidedLabel: this.applicationTime(item.decided_at), stationText: stationText(item), canReapply: item.status === 'REJECTED', canEnter: companies.some(company => company.organization_id === item.organization_id && (!company.status || company.status === 'ACTIVE')) })), hasPendingApp: applications.some(item => item.status === 'PENDING' || item.status === 'REJECTED' || item.status === 'APPROVED' && !companies.some(company => company.organization_id === item.organization_id && (!company.status || company.status === 'ACTIVE'))) })
      this.updateSearchMembership()
      this.reconcileWithdrawal()
      // 刚验证手机号认领人员后回来：只有一家正常公司就直接进入，省一步点选。
      if (this.fromBind) {
        this.fromBind = false
        if (this.resumeQr()) return
        const only = scope.authMode === 'WECHAT_BEARER' && companies.length === 1 && (!companies[0].status || companies[0].status === 'ACTIVE') ? companies[0] : null
        if (only) { await this.select({ currentTarget: { dataset: { id: only.organization_id } } }) }
      }
    } catch (error) { if (active()) f.error(this, error) }
    finally { if (active()) this.setData({ listLoading: false }); await search }
  },
  // 已加入公司的人：申请区默认收起，点按钮再展开。
  openJoin() { if (!this.data.loading && !this.data.listLoading) this.setData({ joinOpen: true }) },
  // 已验证手机号的人申请加入时不用再填联系电话（服务端本来就以验证过的手机号为准），只显示遮掩后的号码。
  async loadVerifiedPhone(scope) {
    try {
      const phone = await f.api.get('/me/phone', { company: false })
      if (this.hidden || !same(scope)) return
      const shown = phone && phone.phone_verified ? String(phone.phone || '').replace(/^\+86/, '') : ''
      this.setData({ verifiedPhone: shown })
    } catch (_) { /* 读不到就照旧让用户填联系电话 */ }
  },
  // 扫码登录电脑后台时被要求先登录：登录完成后回到确认页。
  resumeQr() { const code = takePending(); if (!code) return false; if (!f.session.authReady || !f.session.authReady()) return false; wx.reLaunch({ url: '/pages/qrLogin/index' + f.query({ code }) }); return true },
  openPlatform() { const scope = f.session.snapshot(); if (!this.hidden && this.data.platformReady && scope.authMode === 'IAM_COOKIE' && scope.authVerified && platformUser(scope.adminUser)) f.route('/platform/home/index') },
  async switchAccount() {
    if (this.actionBusy || this.switchingAccount) return
    this.switchingAccount = true; this.cancelSearch(); this.cancelAdminLogin(); this.sequence = (this.sequence || 0) + 1
    this.actionBusy = true; this.setData({ loading: true, error: '', platformReady: false })
    let outcome
    try { outcome = await f.logout() }
    catch (error) { outcome = error }
    finally { this.actionBusy = false; this.switchingAccount = false }
    const cleared = { joinOpen: false, hasPendingApp: false, verifiedPhone: '', companies: [], applications: [], results: [], query: '', searched: false, loading: false, listLoading: false, searchLoading: false, platformReady: false }
    if (!outcome || outcome.localExitSucceeded !== true) {
      this.localLogoutNotice = outcome && outcome.reason_code === 'CONTEXT_CHANGED' ? f.displayError(outcome) : '本机资料锁定失败：本机退出未完成，暂勿关闭；请恢复本机存储后重试。'
      this.setData({ ...cleared, session: f.session.publicSnapshot(), adminMode: f.session.snapshot().authMode === 'IAM_COOKIE', logoutIncomplete: true, error: this.localLogoutNotice })
      return
    }
    this.setData({ ...cleared, session: {}, adminMode: false, logoutIncomplete: false })
    f.loginRoot(this, outcome.serverExitSucceeded === true ? undefined : new Error('服务端退出尚未确认；本机登录已清除，请联网后重新登录。'))
  },
  async login(e) {
    if (this.actionBusy) return
    if (this.data.adminOpen) this.cancelAdminLogin()
    this.actionBusy = true; this.loginProfile = e.currentTarget.dataset.profile || ''; let scope = f.session.snapshot(); const epoch = this.actionEpoch || 0; this.setData({ loading: true, error: '' })
    try {
      let result
      if (e.currentTarget.dataset.profile) {
        if (!f.config.localTest) throw new Error('本地测试入口未启用')
        if (e.currentTarget.dataset.profile === 'drill_owner' && !configuredRun(f.config)) throw new Error('本地演练入口未启用')
        result = await f.api.post('/auth/local-session', { profile: e.currentTarget.dataset.profile }, { company: false })
      } else {
        const code = await new Promise((resolve, reject) => wx.login({ success: value => value.code ? resolve(value.code) : reject(new Error('微信未返回临时凭据')), fail: reject }))
        if (!visible(this, scope, epoch)) return
        result = await f.api.post('/auth/wechat', { code }, { company: false })
      }
      if (!visible(this, scope, epoch)) return
      f.session.login(result)
      // 登录本身就会换成新用户：之后的“页面仍有效”检查要对照登录后的会话，否则会被当成账号已切换而静默中止。
      scope = f.session.snapshot()
      if (!e.currentTarget.dataset.profile) {
        // 第一次微信登录先验证手机号（一个手机号一个人），验证后回到这里继续。
        const phone = await f.api.get('/me/phone', { company: false })
        if (!visible(this, scope, epoch)) return
        if (phone && phone.binding_required) { wx.navigateTo({ url: '/pages/bindPhone/index' }); return }
      }
      if (!e.currentTarget.dataset.profile && this.resumeQr()) return
      await this.reload()
    } catch (error) { if (visible(this, scope, epoch)) f.error(this, error) }
    finally { if (epoch === (this.actionEpoch || 0)) { this.actionBusy = false; if (!this.hidden) this.setData({ loading: false }) } }
  },
  openAdminLogin() {
    if (this.actionBusy) return
    f.adminAuth.clearChallenge()
    this.setData({ adminOpen: true, adminMfa: false, adminUseRecovery: false, adminError: '' })
  },
  cancelAdminLogin() {
    f.adminAuth.clearChallenge()
    this.actionEpoch = (this.actionEpoch || 0) + 1; this.actionBusy = false
    this.setData({ adminOpen: false, adminBusy: false, adminMfa: false, adminUseRecovery: false, adminLoginName: '', adminError: '' })
  },
  adminAccountInput(e) { this.setData({ adminLoginName: e.detail.value }) },
  adminRecovery() { if (!this.data.adminBusy) this.setData({ adminUseRecovery: !this.data.adminUseRecovery, adminError: '' }) },
  async adminLogin(e) {
    if (this.actionBusy || !this.data.adminOpen) return
    const scope = f.session.snapshot(), epoch = this.actionEpoch || 0, values = e.detail.value || {}
    this.actionBusy = true; this.setData({ adminBusy: true, adminError: '' })
    let result, accepted = false
    try {
      result = this.data.adminMfa
        ? await f.adminAuth.verify(this.data.adminUseRecovery ? { recoveryCode: values.recoveryCode } : { code: values.code })
        : await f.adminAuth.begin(values.loginName || this.data.adminLoginName, values.password)
      if (!visible(this, scope, epoch)) return
      if (result.status === 'MFA_REQUIRED') { this.setData({ adminMfa: true, adminUseRecovery: false }); return }
      f.session.loginAdmin(result, scope); accepted = true
      f.adminAuth.clearChallenge()
      this.setData({ adminOpen: false, adminMfa: false, adminUseRecovery: false, adminLoginName: '', adminError: '', session: f.session.publicSnapshot(), adminMode: true })
      wx.reLaunch({ url: '/platform/home/index' })
    } catch (error) {
      if (visible(this, scope, epoch)) this.setData({ adminError: f.displayError(error), ...(error.reason_code === 'AUTH_MFA_CHALLENGE_INVALID' ? { adminMfa: false, adminUseRecovery: false } : {}) })
    } finally {
      if (result && result.status === 'AUTHENTICATED' && !accepted) {
        try { await f.adminAuth.logout({ adminCookie: result.adminCookie, csrfToken: result.csrfToken }) } catch (_) {}
      }
      if (epoch === (this.actionEpoch || 0)) { this.actionBusy = false; if (!this.hidden) this.setData({ adminBusy: false }) }
    }
  },
  retry() {
    if (this.data.logoutIncomplete) return this.switchAccount()
    if (this.data.session.userId) return this.reload()
    return this.login({ currentTarget: { dataset: { profile: this.loginProfile } } })
  },
  cancelSearch() {
    if (this.searchTimer) clearTimeout(this.searchTimer)
    this.searchTimer = null
    this.searchSequence = (this.searchSequence || 0) + 1
  },
  input(e) {
    const field = e.currentTarget.dataset.field
    if (!['query', 'note', 'applicantName', 'contactPhone'].includes(field) || this.data.joinPending) return
    if (field === 'note') {
      const id = e.currentTarget.dataset.id
      if (!id || !this.data.results.some(item => item.organization_id === id)) return
      const joinNotes = { ...this.data.joinNotes, [id]: e.detail.value }
      this.setData({ joinNotes, results: this.data.results.map(item => ({ ...item, joinNote: joinNotes[item.organization_id] || '' })) })
    } else this.setData({ [field]: e.detail.value })
    if (field !== 'query') { try { this.saveJoinDraft() } catch (error) { f.error(this, error) }; return }
    this.cancelSearch()
    const scope = f.session.snapshot(), sequence = this.searchSequence
    this.setData({ results: [], searched: false, searchLoading: !!scope.userId && !this.hidden, searchError: '', searchPage: 1, searchHasMore: false })
    if (!scope.userId || this.hidden) return
    this.searchTimer = setTimeout(() => {
      this.searchTimer = null
      if (!this.hidden && same(scope) && sequence === this.searchSequence) this.search()
    }, 300)
  },
  search() {
    this.searchCursors = ['']
    return this.loadSearchPage('', 1)
  },
  nextSearchPage() {
    if (!this.data.searchLoading && this.data.searchHasMore) return this.loadSearchPage(this.searchNextCursor, this.data.searchPage + 1)
  },
  previousSearchPage() {
    if (!this.data.searchLoading && this.data.searchPage > 1) return this.loadSearchPage(this.searchCursors[this.data.searchPage - 2], this.data.searchPage - 1)
  },
  async loadSearchPage(cursor, page) {
    this.cancelSearch()
    const query = this.data.query.trim(), scope = f.session.snapshot(), sequence = this.searchSequence
    if (!scope.userId || this.hidden || scope.authMode === 'IAM_COOKIE') return
    const active = () => !this.hidden && same(scope) && sequence === this.searchSequence && this.data.query.trim() === query
    this.searchCursors = (this.searchCursors || ['']).slice(0, page)
    this.searchCursors[page - 1] = cursor
    this.setData({ searchLoading: true, searchError: '', results: [], searched: false, searchPage: page, searchHasMore: false })
    try {
      const result = await identityApi.get('/companies/public-search?q=' + encodeURIComponent(query) + '&limit=20' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''))
      if (!active()) return
      const rows = Array.isArray(result) ? result : result && result.items
      if (!Array.isArray(rows) || rows.length > 20) throw new Error('公司列表返回异常，请重试。')
      if (result.has_more && (typeof result.next_cursor !== 'string' || !result.next_cursor || this.searchCursors.includes(result.next_cursor))) throw new Error('公司列表分页异常，请重试。')
      this.searchNextCursor = result.has_more ? result.next_cursor : ''
      this.setData({ results: rows, searched: true, searchHasMore: !!result.has_more }); this.updateSearchMembership()
    } catch (error) {
      if (!active()) return
      this.setData({ searchError: f.displayError(error), searched: true })
      if (error.reason_code === 'AUTH_REQUIRED') f.error(this, error)
    } finally { if (active()) this.setData({ searchLoading: false }) }
  },
  applicationTime(value) {
    if (!value) return ''
    const date = new Date(value)
    if (!Number.isFinite(date.getTime())) return '时间待核对'
    const pad = number => String(number).padStart(2, '0')
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
  },
  updateSearchMembership() {
    this.setData({ results: this.data.results.map(company => { const pending = this.data.applications.find(item => item.organization_id === company.organization_id && item.status === 'PENDING'); return { ...company, joinNote: this.data.joinNotes[company.organization_id] || '', joined: this.data.companies.some(item => item.organization_id === company.organization_id && (!item.status || item.status === 'ACTIVE')), pendingRequestId: pending && pending.request_id || '' } }) })
  },
  viewApplication(e) {
    const id = e.currentTarget.dataset.id
    if (!this.data.applications.some(item => item.request_id === id)) return
    if (typeof wx.pageScrollTo === 'function') wx.pageScrollTo({ selector: '#application-' + id, duration: 200 })
  },
  reconcileWithdrawal() {
    const command = this.joinDraft && this.joinDraft.withdrawCommand
    if (!command) return
    const item = this.data.applications.find(item => item.request_id === command.requestId)
    if (!item || item.status === 'PENDING') return
    const previous = this.joinDraft
    this.joinDraft = { ...previous, previousWithdrawCommand: command, withdrawCommand: null }
    try { this.saveJoinDraft() } catch (error) { this.joinDraft = previous; throw error }
    this.setData({ withdrawPending: false, withdrawPendingName: '', error: item.status === 'WITHDRAWN' ? '' : '申请已由公司处理，请查看最新进度' })
  },
  restoreJoinDraft(scope) {
    const context = scope.authMode + ':' + scope.userId
    if (this.joinContext === context && this.joinReady) return
    this.joinContext = context; this.joinDraft = null; this.joinReady = false
    this.setData({ applicantName: '', contactPhone: '', joinNotes: {}, selectedJoinCompanyId: '', joinPendingName: '', editRequestId: '', editRequestVersion: null, joinPending: false, joinRejected: false, withdrawPending: false, withdrawPendingName: '' })
    if (!scope.userId || scope.authMode === 'IAM_COOKIE') return
    try {
      this.joinDraft = f.session.loadJoinDraft() || {}
      const command = this.joinDraft.command
      if (command && (!['post', 'patch'].includes(command.method) || !command.body || typeof command.body.client_command_id !== 'string' || command.path !== (command.method === 'post' ? '/companies/' + encodeURIComponent(command.organizationId) + '/join-requests' : '/me/join-requests/' + encodeURIComponent(command.requestId)))) throw new Error('原申请草稿需要核对，已停止提交')
      const withdrawal = this.joinDraft.withdrawCommand
      if (withdrawal && (!withdrawal.body || typeof withdrawal.body.client_command_id !== 'string' || !Number.isSafeInteger(withdrawal.body.expected_version) || withdrawal.path !== '/me/join-requests/' + encodeURIComponent(withdrawal.requestId) + '/withdraw')) throw new Error('原撤回操作需要核对，已停止提交')
      this.setData({ withdrawPending: !!withdrawal, withdrawPendingName: withdrawal && withdrawal.organizationName || '' })
      this.joinReady = true
      const editing = (this.joinDraft.applicationDrafts || {})[this.joinDraft.editRequestId]
      this.setData({ ...this.newJoinValues(), ...(editing ? { applicantName: editing.applicantName, contactPhone: editing.contactPhone } : {}), query: this.joinDraft.query || '', selectedJoinCompanyId: this.joinDraft.selectedJoinCompanyId || '', joinPendingName: command && command.organizationName || '', joinNotes: this.joinDraft.joinNotes || {}, editRequestId: this.joinDraft.editRequestId || '', editRequestVersion: editing && editing.version || null, joinPending: !!this.joinDraft.command, joinRejected: !!this.joinDraft.rejected && !(command && command.wasUnknown) })
    } catch (error) { f.error(this, error) }
  },
  saveJoinDraft() {
    const scope = f.session.snapshot()
    if (!this.joinReady) throw new Error('申请草稿尚未读取，请刷新后重试')
    if (this.joinContext !== scope.authMode + ':' + scope.userId) throw new Error('账号已切换，请重新读取申请')
    const fields = { applicantName: this.data.applicantName, contactPhone: this.data.contactPhone }
    const draft = { ...this.joinDraft, ...(!this.data.editRequestId ? fields : { applicationDrafts: { ...this.joinDraft.applicationDrafts, [this.data.editRequestId]: { ...fields, version: this.data.editRequestVersion } } }), query: this.data.query, selectedJoinCompanyId: this.data.selectedJoinCompanyId, joinNotes: this.data.joinNotes, editRequestId: this.data.editRequestId }
    f.session.saveJoinDraft(draft); this.joinDraft = draft
  },
  newJoinValues() {
    const name = String((f.session.snapshot().user || {}).display_name || '').trim()
    return { applicantName: (this.joinDraft && this.joinDraft.applicantName) ?? (name !== '新用户' ? name : ''), contactPhone: this.joinDraft && this.joinDraft.contactPhone || '' }
  },
  joinFields() {
    const applicant_name = this.data.applicantName.trim(), contact_phone = this.data.verifiedPhone ? '' : this.data.contactPhone.trim()
    if (!applicant_name || applicant_name === '新用户') throw new Error('请填写申请人姓名')
    if (applicant_name.length > 200) throw new Error('姓名不能超过200个字')
    if (contact_phone && (contact_phone.length > 40 || !/^[+0-9 ()-]+$/.test(contact_phone) || !/[0-9]/.test(contact_phone))) throw new Error('联系电话格式有误，请填写数字、区号或加号')
    return { applicant_name, contact_phone: contact_phone || null }
  },
  editApplication(e) {
    const item = this.data.applications.find(value => value.request_id === e.currentTarget.dataset.id)
    if (this.actionBusy || !this.joinReady || (this.data.joinPending || this.data.withdrawPending) || !item || item.status !== 'PENDING') return
    const saved = (this.joinDraft.applicationDrafts || {})[item.request_id]
    this.setData({ selectedJoinCompanyId: '', editRequestId: item.request_id, editRequestVersion: saved ? saved.version : item.version, applicantName: saved ? saved.applicantName : item.applicant_name || this.newJoinValues().applicantName, contactPhone: saved ? saved.contactPhone : item.contact_phone || '', error: '' })
    try { this.saveJoinDraft() } catch (error) { f.error(this, error) }
  },
  cancelApplicationEdit() {
    if (this.actionBusy || this.data.joinPending) return
    this.setData({ ...this.newJoinValues(), editRequestId: '', editRequestVersion: null }); try { this.saveJoinDraft() } catch (error) { f.error(this, error) }
  },
  async reviseJoin() {
    if (this.actionBusy || !this.data.joinRejected || this.joinDraft.command.wasUnknown) return
    const scope = f.session.snapshot(), previous = this.joinDraft
    if (previous.command.method === 'patch') {
      await this.reload()
      if (!same(scope) || this.hidden) return
      const item = this.data.applications.find(item => item.request_id === previous.command.requestId)
      if (!item || item.status !== 'PENDING') { this.setData({ error: '申请已处理或暂不可读取，请刷新核对原申请' }); return }
      this.setData({ editRequestVersion: item.version })
    }
    this.joinDraft = { ...previous, previousCommand: previous.command, command: null, rejected: false }
    try { this.saveJoinDraft(); this.setData({ joinPending: false, joinRejected: false, error: '' }) }
    catch (error) { this.joinDraft = previous; f.error(this, error) }
  },
  chooseJoinCompany(e) {
    const id = e.currentTarget.dataset.id
    if (this.actionBusy || !this.data.applicationsReady || !this.joinReady || this.data.joinPending || !this.data.results.some(company => company.organization_id === id && !company.joined)) return
    if (this.data.applications.some(item => item.organization_id === id && item.status === 'PENDING')) { this.setData({ error: '已有待审核申请，请在我的申请中补充资料' }); return }
    this.setData({ ...this.newJoinValues(), selectedJoinCompanyId: id, editRequestId: '', editRequestVersion: null, error: '' })
    try { this.saveJoinDraft() } catch (error) { f.error(this, error) }
    return this.loadJoinStations(id)
  },
  // 选公司后读它开放的基地：0 个不用选，1 个自动选中，多个必须选一个。
  async loadJoinStations(id) {
    const scope = f.session.snapshot(), token = this.stationToken = (this.stationToken || 0) + 1
    const current = () => !this.hidden && token === this.stationToken && same(scope) && this.data.selectedJoinCompanyId === id
    this.setData({ joinStations: [], joinStationId: '', stationsLoading: true, stationsError: false })
    try {
      const result = await identityApi.get('/companies/' + encodeURIComponent(id) + '/join-stations')
      if (!current()) return
      const rows = (Array.isArray(result) ? result : result && result.items || []).filter(row => row && row.station_id)
      this.setData({ joinStations: rows, joinStationId: rows.length === 1 ? rows[0].station_id : '', stationsLoading: false })
    } catch (error) {
      if (!current()) return
      // 404 = 这家公司没有开放基地可选，照常申请；其他错误先让人重试，不带着不完整的信息提交。
      this.setData(error.status === 404 ? { stationsLoading: false } : { stationsLoading: false, stationsError: true, error: f.displayError(error) })
    }
  },
  chooseStation(e) {
    const id = e.currentTarget.dataset.id
    if (this.data.joinPending || !this.data.joinStations.some(row => row.station_id === id)) return
    this.setData({ joinStationId: id, error: '' })
  },
  // 不通过后重新申请：把这家公司重新找出来并打开申请表。
  async reapply(e) {
    const { id, name } = e.currentTarget.dataset
    if (this.actionBusy || this.data.joinPending || !this.joinReady || !this.data.applicationsReady) return
    this.setData({ query: name || '' })
    await this.search()
    if (this.hidden) return
    return this.chooseJoinCompany({ currentTarget: { dataset: { id } } })
  },
  cancelJoinCompany() {
    if (this.actionBusy || this.data.joinPending) return
    this.stationToken = (this.stationToken || 0) + 1; this.setData({ selectedJoinCompanyId: '', joinStations: [], joinStationId: '', stationsLoading: false, stationsError: false }); try { this.saveJoinDraft() } catch (error) { f.error(this, error) }
  },
  async apply(e) {
    const id = e.currentTarget.dataset.id
    if (this.actionBusy || !this.data.applicationsReady || !this.joinReady || this.data.joinPending || this.data.editRequestId || this.data.selectedJoinCompanyId !== id || !this.data.results.some(company => company.organization_id === id)) return
    if (this.data.companies.some(company => company.organization_id === id)) return this.select(e)
    if (this.data.applications.some(item => item.organization_id === id && item.status === 'PENDING')) { this.setData({ error: '已有待审核申请，请在我的申请中补充资料' }); return }
    if (this.data.stationsLoading || this.data.stationsError) return
    if (this.data.joinStations.length > 1 && !this.data.joinStationId) { this.setData({ error: '请先选择要加入的基地' }); return }
    return this.submitJoin({ method: 'post', stationId: this.data.joinStationId, organizationId: id, organizationName: (this.data.results.find(item => item.organization_id === id) || {}).name || '', path: '/companies/' + encodeURIComponent(id) + '/join-requests' })
  },
  saveApplication() {
    const item = this.data.applications.find(value => value.request_id === this.data.editRequestId)
    if (this.actionBusy || (this.data.joinPending || this.data.withdrawPending) || !item || item.status !== 'PENDING') return
    return this.submitJoin({ method: 'patch', organizationId: item.organization_id, organizationName: item.companyName, requestId: item.request_id, path: '/me/join-requests/' + encodeURIComponent(item.request_id), expected_version: this.data.editRequestVersion })
  },
  retryJoin() { if (!this.actionBusy && this.data.joinPending) return this.submitJoin() },
  async submitJoin(next) {
    const scope = f.session.snapshot(), epoch = this.actionEpoch || 0
    if (this.actionBusy || this.data.withdrawPending || !this.joinReady || scope.authMode === 'IAM_COOKIE' || !scope.userId) return
    this.actionBusy = true; this.setData({ loading: true, error: '' })
    let accepted = false, wasUnknown = false
    try {
      if (!this.joinDraft || !this.joinDraft.command) {
        if (!next) throw new Error('原申请草稿不存在，请重新读取')
        const fields = this.joinFields()
        if (next.method === 'patch' && (!Number.isSafeInteger(next.expected_version) || next.expected_version < 1)) throw new Error('原申请版本需要核对，请刷新后重试')
        this.joinDraft = { ...this.joinDraft, command: { method: next.method, path: next.path, organizationId: next.organizationId, organizationName: next.organizationName, requestId: next.requestId || '', body: { client_command_id: f.uuid(), ...fields, ...(next.method === 'patch' ? { expected_version: next.expected_version } : { note: this.data.joinNotes[next.organizationId] || '', ...(next.stationId ? { station_id: next.stationId } : {}) }) } }, rejected: false }
      }
      const command = this.joinDraft.command
      wasUnknown = !!command.wasUnknown
      command.wasUnknown = true
      this.joinDraft.rejected = false
      this.setData({ joinPendingName: command.organizationName || '', joinPending: true, joinRejected: false })
      this.saveJoinDraft()
      await f.api[command.method](command.path, command.body, { company: false })
      if (!visible(this, scope, epoch)) return
      accepted = true
      const applicationDrafts = { ...this.joinDraft.applicationDrafts }
      if (command.method === 'patch') delete applicationDrafts[command.requestId]
      this.joinDraft = { ...this.joinDraft, applicationDrafts, command: null, rejected: false, editRequestId: '', selectedJoinCompanyId: '' }
      this.setData({ ...(command.method === 'patch' ? this.newJoinValues() : {}), selectedJoinCompanyId: '', editRequestId: '', editRequestVersion: null, joinPending: false, joinRejected: false })
      this.saveJoinDraft()
      await this.reload(); if (visible(this, scope, epoch)) wx.showToast({ title: command.method === 'patch' ? '资料已保存' : '申请已提交', icon: 'none' })
    } catch (error) {
      if (visible(this, scope, epoch) && error.reason_code === 'PHONE_REQUIRED') { wx.navigateTo({ url: '/pages/bindPhone/index' }); return }
      if (visible(this, scope, epoch)) {
        if (!accepted && this.joinDraft && this.joinDraft.command && [409, 422].includes(error.status)) {
          this.joinDraft.rejected = !wasUnknown
          this.joinDraft.command.wasUnknown = wasUnknown
          try { this.saveJoinDraft() } catch (_) {}
          this.setData({ joinRejected: !wasUnknown })
          if (wasUnknown) error = new Error('原申请提交结果仍待核对，请刷新我的申请或重试原申请')
        }
        f.error(this, error)
      }
    } finally { if (epoch === (this.actionEpoch || 0)) { this.actionBusy = false; if (!this.hidden) this.setData({ loading: false }) } }
  },
  async withdraw(e) {
    const item = this.data.applications.find(value => value.request_id === e.currentTarget.dataset.id)
    if (this.actionBusy || this.data.joinPending || !this.joinReady || this.data.withdrawPending || !item || item.status !== 'PENDING') return
    const scope = f.session.snapshot(), epoch = this.actionEpoch || 0
    this.actionBusy = true
    try {
      const answer = await new Promise((resolve, reject) => wx.showModal({ title: '撤回加入申请', content: '撤回后，公司将不再处理这次申请。', confirmText: '撤回申请', success: resolve, fail: reject }))
      if (!answer.confirm || !visible(this, scope, epoch)) return
      if (!Number.isSafeInteger(item.version) || item.version < 1) throw new Error('申请版本未完整读取，请刷新')
      this.joinDraft = { ...this.joinDraft, withdrawCommand: { requestId: item.request_id, organizationName: item.companyName, path: '/me/join-requests/' + encodeURIComponent(item.request_id) + '/withdraw', body: { client_command_id: f.uuid(), expected_version: item.version, reason: '本人撤回加入申请' } } }
      this.saveJoinDraft()
      this.setData({ withdrawPending: true, withdrawPendingName: item.companyName })
    } catch (error) { if (visible(this, scope, epoch)) f.error(this, error); return }
    finally { this.actionBusy = false }
    if (visible(this, scope, epoch) && this.data.withdrawPending) return this.retryWithdraw()
  },
  async retryWithdraw() {
    if (this.actionBusy || !this.joinReady || !this.joinDraft || !this.joinDraft.withdrawCommand) return
    const scope = f.session.snapshot(), epoch = this.actionEpoch || 0
    if (scope.authMode === 'IAM_COOKIE') return
    this.actionBusy = true; this.setData({ loading: true, error: '' })
    let accepted = false
    try {
      // 先读原申请；回包丢失只恢复原命令，不生成新的撤回。
      const applications = await allItems(identityApi, '/me/join-requests')
      if (!visible(this, scope, epoch)) return
      const command = this.joinDraft.withdrawCommand, item = applications.find(row => row.request_id === command.requestId)
      if (!item) throw new Error('原申请尚未读到，请刷新核对撤回结果')
      if (item.status === 'PENDING') {
        if (item.version !== command.body.expected_version) throw new Error('申请资料已变化，请先刷新核对，原撤回操作仍保留')
        const result = await f.api.post(command.path, command.body, { company: false })
        if (!visible(this, scope, epoch)) return
        if (!result || result.request_id !== command.requestId || result.status !== 'WITHDRAWN') throw new Error('撤回回执尚未确认，请核对原操作')
      }
      accepted = true
      const previous = this.joinDraft
      this.joinDraft = { ...previous, previousWithdrawCommand: command, withdrawCommand: null }
      try { this.saveJoinDraft() } catch (error) { this.joinDraft = previous; throw error }
      this.setData({ withdrawPending: false, withdrawPendingName: '' })
      await this.reload()
      if (visible(this, scope, epoch)) wx.showToast({ title: item.status === 'PENDING' || item.status === 'WITHDRAWN' ? '申请已撤回' : '申请已处理', icon: 'none' })
    } catch (error) { if (visible(this, scope, epoch)) this.setData({ error: (accepted ? '撤回已确认，请刷新申请进度。' : '撤回结果待核对，请继续核对原操作。') + f.displayError(error) }) }
    finally { if (epoch === (this.actionEpoch || 0)) { this.actionBusy = false; if (!this.hidden) this.setData({ loading: false }) } }
  },
  async select(e) {
    const company = this.data.companies.find(value => value.organization_id === e.currentTarget.dataset.id)
    if (this.actionBusy || !company) return
    if (f.session.snapshot().authMode === 'IAM_COOKIE') {
      this.actionBusy = true; this.setData({ loading: true, error: '' })
      const epoch = this.actionEpoch || 0
      try {
        const selected = await f.enterPlatformCompany(company)
        if (!this.hidden && epoch === (this.actionEpoch || 0) && f.session.matches(selected)) wx.reLaunch({ url: '/pages/home/index' })
      } catch (error) { if (!this.hidden && epoch === (this.actionEpoch || 0)) this.setData({ error: f.displayError(error) }) }
      finally { if (!this.hidden && epoch === (this.actionEpoch || 0)) { this.actionBusy = false; this.setData({ loading: false, session: f.session.publicSnapshot() }) } }
      return
    }
    this.actionBusy = true; this.setData({ loading: true, error: '' }); f.session.clearCompany()
    const scope = f.session.snapshot(), epoch = this.actionEpoch || 0, active = () => visible(this, scope, epoch)
    let selectedScope = null
    try {
      const result = await f.api.post('/auth/company-context', { organization_id: company.organization_id }, { company: false })
      if (!active()) return
      f.session.select(result, company)
      selectedScope = f.session.snapshot(); const bootstrap = await f.api.get('/bootstrap')
      if (!visible(this, selectedScope, epoch)) return
      f.session.save('bootstrap', bootstrap); f.route(this.alertCompany===company.organization_id?(this.alertId?'/pages/alerts/detail/index'+f.query({alert_id:this.alertId,organization_id:this.alertCompany}):'/pages/alerts/index'+f.query({organization_id:this.alertCompany})):'/pages/home/index')
    } catch (error) { if (visible(this, selectedScope || scope, epoch)) { if (error.status !== 401 && this.ensureRoot(error)) return; this.setData({ loading: false, error: f.displayError(error) }) } }
    finally { if (epoch === (this.actionEpoch || 0)) { this.actionBusy = false; if (!this.hidden) this.setData({ loading: false, session: f.session.publicSnapshot() }) } }
  },
  home() { if (f.session.snapshot().organizationId) f.route('/pages/home/index') }
})
