// 预警：进行中（无人处理 + 处理中）与历史（已恢复 / 已关闭）两段，同一数据源。
// 测试提醒消息会打开这里（?organization_id=），塘页面带 ?unit_id= 只看这口塘。
const f = require('../../services/farm')
const alerts = require('../../services/alerts')

const EMPTY_COUNTS = { active: 0, handling: 0, recovered_today: 0 }
const sameScope = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }

Page({
  data: { unitField: false, tab: 'current', items: [], counts: EMPTY_COUNTS, loading: false, error: '', hasMore: false, loadingMore: false, unitId: '', unitName: '', otherCompany: false, canRead: true, canConfigure: false, claiming: '', soundEnabled: false },
  onLoad(options = {}) {
    this.unitId = options.unit_id || ''
    this.targetCompany = options.organization_id || ''
    // 旧通知落地：第一次读到进行中预警后尝试定位到具体预警（只试一次）。
    this.legacy = options.legacy === '1' || options.legacy === 1 ? { unit_id: this.unitId, metric_code: options.metric_code || '', at: options.at || '' } : null
  },
  onShow() {
    if (!f.requireCompany(this)) return
    const scope = f.session.snapshot()
    if (this.targetCompany && this.targetCompany !== scope.organizationId) { this.setData({ otherCompany: true, items: [], loading: false }); return }
    const permissions = f.permissions()
    const units = (f.session.load('bootstrap', {}).units || [])
    const unit = this.unitId ? units.find(u => u.unit_id === this.unitId) : null
    this.setData({ otherCompany: false, canRead: permissions['iot.alerts.read'] === true, canConfigure: permissions['iot.alerts.configure'] === true, unitId: this.unitId, unitName: unit ? unit.name : this.unitId ? '所选单元' : '', unitField: !!(unit && unit.unit_type === 'FIELD'), soundEnabled: !!(f.alerts && f.alerts.snapshot && f.alerts.snapshot().soundEnabled) })
    if (permissions['iot.alerts.read'] !== true) { this.setData({ items: [], error: '当前账号没有预警查看权限，请联系场长或公司超级管理员' }); return }
    alerts.refreshChannels(f)
    return this.reload()
  },
  onHide() { this.sequence = (this.sequence || 0) + 1 },
  onPullDownRefresh() { return Promise.resolve(this.reload()).finally(() => wx.stopPullDownRefresh()) },
  async reload() {
    if (this.data.otherCompany || !this.data.canRead) return
    const scope = f.session.snapshot(), tab = this.data.tab, sequence = this.sequence = (this.sequence || 0) + 1
    const active = () => sequence === this.sequence && tab === this.data.tab && sameScope(scope)
    this.setData({ loading: true, error: '', hasMore: false })
    try {
      const unit_id = this.unitId || undefined
      if (tab === 'current') {
        const [open, handling] = await Promise.all([this.readAll('active', unit_id), this.readAll('handling', unit_id)])
        if (!active()) return
        this.cursor = null
        if (this.legacy) {
          const match = alerts.legacyMatch([...open.items, ...handling.items], this.legacy)
          this.legacy = null
          if (match) {
            const url = '/pages/alerts/detail/index' + f.query({ alert_id: match.alert_id, organization_id: scope.organizationId })
            wx.redirectTo({ url, fail: () => f.route(url) })
          }
        }
        this.setData({ items: [...open.items, ...handling.items].map(row => alerts.rowView(row)), counts: { ...EMPTY_COUNTS, ...(open.counts || handling.counts) } })
      } else {
        const ended = await alerts.api.list(f, 'ended', { unit_id })
        if (!active()) return
        this.cursor = ended.next_cursor || null
        this.setData({ items: (ended.items || []).map(row => alerts.rowView(row)), counts: { ...EMPTY_COUNTS, ...ended.counts }, hasMore: !!this.cursor })
      }
    } catch (error) {
      if (active()) this.setData({ items: [], error: f.displayError(error) })
    } finally {
      if (active()) this.setData({ loading: false })
    }
  },
  // 进行中两段都跟着 next_cursor 读完（最多 10 页），超过 50 条也不会漏掉。
  async readAll(status, unit_id) {
    const items = [], seen = new Set()
    let cursor, counts = null
    for (let page = 0; page < 10; page++) {
      const result = await alerts.api.list(f, status, { unit_id, cursor })
      counts = counts || result.counts
      for (const row of result.items || []) if (!seen.has(row.alert_id)) { seen.add(row.alert_id); items.push(row) }
      if (!result.next_cursor || result.next_cursor === cursor) break
      cursor = result.next_cursor
    }
    return { items, counts }
  },
  async more() {
    if (this.data.tab !== 'history' || !this.cursor || this.data.loadingMore) return
    const scope = f.session.snapshot(), sequence = this.sequence, cursor = this.cursor
    const active = () => sequence === this.sequence && this.data.tab === 'history' && sameScope(scope)
    this.setData({ loadingMore: true })
    try {
      const page = await alerts.api.list(f, 'ended', { unit_id: this.unitId || undefined, cursor })
      if (!active()) return
      const known = new Set(this.data.items.map(row => row.alert_id))
      this.cursor = page.next_cursor || null
      this.setData({ items: this.data.items.concat((page.items || []).filter(row => !known.has(row.alert_id)).map(row => alerts.rowView(row))), hasMore: !!this.cursor })
    } catch (error) {
      if (active()) wx.showToast({ title: f.displayError(error), icon: 'none' })
    } finally {
      if (active()) this.setData({ loadingMore: false })
    }
  },
  switchTab(e) {
    const tab = e.currentTarget.dataset.tab
    if (!['current', 'history'].includes(tab) || tab === this.data.tab) return
    this.setData({ tab, items: [] })
    return this.reload()
  },
  open(e) {
    const id = e.currentTarget.dataset.id
    if (!id) return
    f.route('/pages/alerts/detail/index' + f.query({ alert_id: id, organization_id: f.session.snapshot().organizationId }))
  },
  // 列表上直接“我来处理”：认领成功后进详情填措施；被别人抢先就提示是谁，并刷新列表。
  async claim(e) {
    const row = this.data.items.find(item => item.alert_id === e.currentTarget.dataset.id)
    if (!row || this.data.claiming) return
    if (!row.canClaim) return this.open(e)
    alerts.collectGrant(f)
    const scope = f.session.snapshot()
    this.setData({ claiming: row.alert_id })
    try {
      await alerts.api.claim(f, row.alert_id, { client_command_id: f.uuid(), revision: row.revision })
      if (!sameScope(scope)) return
      f.route('/pages/alerts/detail/index' + f.query({ alert_id: row.alert_id, organization_id: scope.organizationId, form: 1 }))
    } catch (error) {
      if (!sameScope(scope)) return
      wx.showToast({ title: f.displayError(error), icon: 'none' })
      if (error.status === 409 || error.status === 404) await this.reload()
    } finally {
      if (sameScope(scope)) this.setData({ claiming: '' })
    }
  },
  allUnits() { this.unitId = ''; this.setData({ unitId: '', unitName: '' }); return this.reload() },
  settings() { f.route('/pages/alerts/pond/index' + (this.unitId ? f.query({ unit_id: this.unitId }) : '')) },
  toggleSound() {
    try { f.alerts.toggleSound(); this.setData({ soundEnabled: f.alerts.snapshot().soundEnabled }) } catch (error) { wx.showToast({ title: f.displayError(error), icon: 'none' }) }
  },
  switchCompany() { f.route('/pages/login/index' + f.query({ alert_company: this.targetCompany })) },
  alertLoginPath() { return this.targetCompany ? '/pages/login/index' + f.query({ alert_company: this.targetCompany }) : '' },
})
