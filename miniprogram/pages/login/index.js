const f = require('../../services/farm')
const { allItems } = require('../../services/pagination')
const { configuredRun } = require('../../services/alert-drill')
const same = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }
const visible = (page, scope, epoch) => !page.hidden && (page.actionEpoch || 0) === epoch && same(scope)
const identityApi = { get: path => f.api.get(path, { company: false }) }
Page({
  data: { loading: false, listLoading: false, error: '', query: '', note: '', companies: [], applications: [], results: [], searched: false, session: {}, localTest: f.config.localTest === true, localRuleDrill: !!configuredRun(f.config) },
  onLoad(options){this.alertCompany=options.alert_company||'';this.alertUnit=options.alert_unit||'';this.alertStatus=['ALL','ACTIVE'].includes(options.alert_status)?options.alert_status:'ACTIVE'},
  onShow() { this.hidden = false; return this.reload() },
  onHide() { this.hidden = true; this.actionEpoch = (this.actionEpoch || 0) + 1; this.actionBusy = false; this.setData({ loading: false }); this.sequence = (this.sequence || 0) + 1; this.searchSequence = (this.searchSequence || 0) + 1 },
  onUnload() { this.onHide() },
  async reload() {
    const sequence = this.sequence = (this.sequence || 0) + 1, scope = f.session.snapshot()
    this.setData({ ...(this.data.session.userId !== scope.userId ? { results: [], query: '', note: '', searched: false } : {}), session: scope, ...f.displayLabels, companies: [], applications: [], error: '', listLoading: !!scope.userId })
    if (!scope.userId) return
    const active = () => !this.hidden && sequence === this.sequence && same(scope)
    try {
      const [companies, applications] = await Promise.all([allItems(identityApi, '/me/companies'), allItems(identityApi, '/me/join-requests')])
      if (!active()) return
      const names = new Map(companies.concat(this.data.results).map(company => [company.organization_id, company.name || company.organization_name]))
      this.setData({ companies, applications: applications.map(item => ({ ...item, companyName: item.organization_name || names.get(item.organization_id) || '公司申请' })) })
    } catch (error) { if (active()) f.error(this, error) }
    finally { if (active()) this.setData({ listLoading: false }) }
  },
  async login(e) {
    if (this.actionBusy) return
    this.actionBusy = true; this.loginProfile = e.currentTarget.dataset.profile || ''; const scope = f.session.snapshot(), epoch = this.actionEpoch || 0; this.setData({ loading: true, error: '' })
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
      f.session.login(result); await this.reload()
    } catch (error) { if (visible(this, scope, epoch)) f.error(this, error) }
    finally { if (epoch === (this.actionEpoch || 0)) { this.actionBusy = false; if (!this.hidden) this.setData({ loading: false }) } }
  },
  retry() {
    if (this.data.session.userId) return this.reload()
    return this.login({ currentTarget: { dataset: { profile: this.loginProfile } } })
  },
  input(e) {
    const field = e.currentTarget.dataset.field
    if (!['query', 'note'].includes(field)) return
    if (field === 'query') { this.searchSequence = (this.searchSequence || 0) + 1; this.setData({ results: [], searched: false, loading: false }) }
    this.setData({ [field]: e.detail.value })
  },
  async search() {
    const query = this.data.query.trim()
    if (!query) { this.setData({ error: '请先输入公司名称。', results: [], searched: false }); return }
    const scope = f.session.snapshot(), sequence = this.searchSequence = (this.searchSequence || 0) + 1
    const active = () => !this.hidden && same(scope) && sequence === this.searchSequence && this.data.query.trim() === query
    this.setData({ loading: true, error: '', results: [], searched: false })
    try { const result = await allItems(identityApi, '/companies/public-search' + f.query({ q: query })); if (active()) this.setData({ results: result, searched: true }) }
    catch (error) { if (active()) f.error(this, error) }
    finally { if (active()) this.setData({ loading: false }) }
  },
  async apply(e) {
    if (this.actionBusy || !this.data.results.some(company => company.organization_id === e.currentTarget.dataset.id)) return
    const scope = f.session.snapshot(), epoch = this.actionEpoch || 0; this.actionBusy = true; this.setData({ loading: true, error: '' })
    try {
      await f.api.post('/companies/' + encodeURIComponent(e.currentTarget.dataset.id) + '/join-requests', { client_command_id: f.uuid(), note: this.data.note }, { company: false })
      if (!visible(this, scope, epoch)) return
      await this.reload(); if (visible(this, scope, epoch)) wx.showToast({ title: '申请已提交', icon: 'none' })
    } catch (error) { if (visible(this, scope, epoch)) f.error(this, error) }
    finally { if (epoch === (this.actionEpoch || 0)) { this.actionBusy = false; if (!this.hidden) this.setData({ loading: false }) } }
  },
  async withdraw(e) {
    const item = this.data.applications.find(value => value.request_id === e.currentTarget.dataset.id)
    if (this.actionBusy || !item || item.status !== 'PENDING') return
    const scope = f.session.snapshot(), epoch = this.actionEpoch || 0; this.actionBusy = true; this.setData({ loading: true, error: '' })
    try {
      await f.api.post('/me/join-requests/' + encodeURIComponent(item.request_id) + '/withdraw', { client_command_id: f.uuid(), expected_version: item.version, reason: '本人撤回加入申请' }, { company: false })
      if (visible(this, scope, epoch)) await this.reload()
    } catch (error) { if (visible(this, scope, epoch)) f.error(this, error) }
    finally { if (epoch === (this.actionEpoch || 0)) { this.actionBusy = false; if (!this.hidden) this.setData({ loading: false }) } }
  },
  async select(e) {
    const company = this.data.companies.find(value => value.organization_id === e.currentTarget.dataset.id)
    if (this.actionBusy || !company) return
    this.actionBusy = true; this.setData({ loading: true, error: '' }); f.session.clearCompany()
    const scope = f.session.snapshot(), epoch = this.actionEpoch || 0, active = () => visible(this, scope, epoch)
    let selectedScope = null
    try {
      const result = await f.api.post('/auth/company-context', { organization_id: company.organization_id }, { company: false })
      if (!active()) return
      f.session.select(result, company)
      selectedScope = f.session.snapshot(); const bootstrap = await f.api.get('/bootstrap')
      if (!visible(this, selectedScope, epoch)) return
      f.session.save('bootstrap', bootstrap); f.route(this.alertCompany===company.organization_id?'/pages/aiDetection/index'+f.query({unit_id:this.alertUnit,organization_id:this.alertCompany,alert_status:this.alertStatus}):'/pages/home/index')
    } catch (error) { if (visible(this, selectedScope || scope, epoch)) f.error(this, error) }
    finally { if (epoch === (this.actionEpoch || 0)) { this.actionBusy = false; if (!this.hidden) this.setData({ loading: false, session: f.session.snapshot() }) } }
  },
  home() { if (f.session.snapshot().organizationId) f.route('/pages/home/index') }
})
