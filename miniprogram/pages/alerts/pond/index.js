// 本塘提醒：指标开关与阈值、接收人、我还能收几条提醒、发送测试提醒。
// 不带 ?unit_id= 打开时先列出各塘（开了几项、有没有人收、探头问题），点进某口塘再设置。
const f = require('../../../services/farm')
const alerts = require('../../../services/alerts')

const sameScope = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }

Page({
  data: {
    unitId: '', unitName: '', units: [], loading: false, error: '', canRead: true, canConfigure: false, canPickMembers: false,
    version: 0, items: [], recipients: [], recipientsVersion: 0, recipientsFallback: false,
    saving: '', itemsError: '', recipientsError: '', members: [], memberIndex: 0,
    remainingText: '', remainingLow: false, oaText: '', smsText: '', testResults: [], testError: '',
  },
  onLoad(options = {}) { this.unitId = options.unit_id || '' },
  onShow() {
    if (!f.requireCompany(this)) return
    const permissions = f.permissions()
    const unit = this.unitId ? (f.session.load('bootstrap', {}).units || []).find(u => u.unit_id === this.unitId) : null
    this.setData({ unitId: this.unitId, unitName: unit ? unit.name : this.unitId ? '本塘' : '', canRead: permissions['iot.alerts.read'] === true, canConfigure: permissions['iot.alerts.configure'] === true, canPickMembers: permissions['members.read'] === true })
    if (permissions['iot.alerts.read'] !== true) { this.setData({ error: '当前账号没有预警查看权限，请联系公司负责人' }); return }
    if (this.unitId) wx.setNavigationBarTitle({ title: (unit ? unit.name + ' · ' : '') + '本塘提醒' })
    return this.reload()
  },
  onHide() { this.sequence = (this.sequence || 0) + 1 },
  onPullDownRefresh() { return Promise.resolve(this.reload()).finally(() => wx.stopPullDownRefresh()) },
  async reload() {
    if (!this.data.canRead) return
    const scope = f.session.snapshot(), sequence = this.sequence = (this.sequence || 0) + 1
    const active = () => sequence === this.sequence && sameScope(scope)
    this.setData({ loading: true, error: '' })
    const channels = this.loadChannels()
    try {
      if (!this.unitId) {
        const overview = await alerts.api.overview(f)
        if (!active()) return
        this.setData({ units: (overview.units || []).map(u => ({ ...u, summary: (u.enabled_count ? '已开 ' + u.enabled_count + ' 项' : '未开提醒') + ' · ' + (u.recipient_count ? u.recipient_count + ' 人接收' : '无人接收'), problemText: (u.problems || []).join('；') })) })
        return
      }
      const settings = await alerts.api.settings(f, this.unitId)
      if (active()) this.apply(settings)
    } catch (error) {
      if (active()) this.setData({ error: f.displayError(error) })
    } finally {
      await channels
      if (active()) this.setData({ loading: false })
    }
  },
  async loadChannels() {
    const scope = f.session.snapshot()
    try { const value = await alerts.api.channels(f); if (sameScope(scope)) this.setData(alerts.channelsView(value)) } catch (_) { if (sameScope(scope)) this.setData({ remainingText: '提醒次数暂时读不到', remainingLow: false }) }
  },
  // 只改接收人时不覆盖还没保存的提醒项输入。
  apply(settings, { items = true } = {}) {
    const view = alerts.settingsView(settings)
    this.setData({ ...(items ? { version: view.version, items: view.items } : {}), recipients: view.recipients, recipientsVersion: view.recipientsVersion, recipientsFallback: view.recipientsFallback })
  },
  openUnit(e) { const id = e.currentTarget.dataset.id; if (id) f.route('/pages/alerts/pond/index' + f.query({ unit_id: id })) },
  toggleItem(e) {
    if (!this.data.canConfigure) return
    const index = Number(e.currentTarget.dataset.index)
    this.setData({ ['items[' + index + '].enabled']: !!e.detail.value, itemsError: '' })
  },
  itemInput(e) {
    const { index, field } = e.currentTarget.dataset
    if (!['warn_low', 'warn_high', 'crit_low', 'crit_high', 'sustain_minutes'].includes(field)) return
    this.setData({ ['items[' + Number(index) + '].' + field]: e.detail.value, itemsError: '' })
  },
  // 保存的列表就是本塘全部提醒项，带上读到时的版本号，别人刚改过会提示刷新。
  async saveItems() {
    if (!this.data.canConfigure || this.data.saving) return
    let items
    try { items = alerts.itemsPayload(this.data.items) } catch (error) { this.setData({ itemsError: error.message }); return }
    const scope = f.session.snapshot()
    this.setData({ saving: 'items', itemsError: '' })
    try {
      const result = await alerts.api.saveItems(f, this.unitId, { client_command_id: f.uuid(), expected_version: this.data.version, items })
      if (!sameScope(scope)) return
      this.apply(result)
      wx.showToast({ title: '已保存', icon: 'success' })
    } catch (error) {
      if (sameScope(scope)) this.setData({ itemsError: f.displayError(error) + (error.status === 409 ? '（下拉刷新后再改）' : '') })
    } finally {
      if (sameScope(scope)) this.setData({ saving: '' })
    }
  },
  manualIds() { return this.data.recipients.filter(r => r.manual).map(r => r.user_id) },
  async saveRecipients(userIds) {
    if (!this.data.canConfigure || this.data.saving) return
    const scope = f.session.snapshot()
    this.setData({ saving: 'recipients', recipientsError: '' })
    try {
      const result = await alerts.api.saveRecipients(f, this.unitId, { client_command_id: f.uuid(), expected_version: this.data.recipientsVersion, user_ids: userIds })
      if (!sameScope(scope)) return
      this.apply(result, { items: false })
      this.setData({ members: [] })
    } catch (error) {
      if (sameScope(scope)) this.setData({ recipientsError: f.displayError(error) + (error.status === 409 ? '（下拉刷新后再改）' : '') })
    } finally {
      if (sameScope(scope)) this.setData({ saving: '' })
    }
  },
  removeRecipient(e) {
    const id = e.currentTarget.dataset.id
    if (!id) return
    return this.saveRecipients(this.manualIds().filter(user => user !== id))
  },
  // 可选的人：本塘范围内的在职成员（需要成员查看权限）；没有查看预警权限的人保存时会被拒绝并提示。
  async loadMembers() {
    if (!this.data.canConfigure || !this.data.canPickMembers) return
    const scope = f.session.snapshot()
    try {
      const result = await f.api.get('/members' + f.query({ unit_id: this.unitId, status: 'ACTIVE' }))
      if (!sameScope(scope)) return
      const taken = new Set(this.data.recipients.map(r => r.user_id))
      const members = f.items(result).filter(m => m.user_id && !taken.has(m.user_id)).map(m => ({ user_id: m.user_id, name: m.display_name || m.applicant_name || '未命名成员' }))
      this.setData({ members, memberIndex: 0, recipientsError: members.length ? '' : '本塘没有其他可添加的成员' })
    } catch (error) {
      if (sameScope(scope)) this.setData({ recipientsError: f.displayError(error) })
    }
  },
  memberChange(e) {
    const member = this.data.members[Number(e.detail.value)]
    if (member) return this.saveRecipients(this.manualIds().concat(member.user_id))
  },
  // 测试提醒会用掉一次小程序提醒次数：点的时候顺带再攒一次。
  async sendTest() {
    if (this.data.saving) return
    alerts.collectGrant(f)
    const scope = f.session.snapshot()
    this.setData({ saving: 'test', testError: '', testResults: [] })
    try {
      const result = await alerts.api.test(f, { client_command_id: f.uuid() })
      if (!sameScope(scope)) return
      this.setData({ testResults: alerts.testResultsView(result.results) })
      this.loadChannels()
    } catch (error) {
      if (sameScope(scope)) this.setData({ testError: f.displayError(error) })
    } finally {
      if (sameScope(scope)) this.setData({ saving: '' })
    }
  },
  moreGrants() {
    alerts.collectGrant(f).then(result => { if (result) this.loadChannels() })
  },
  alerts() { f.route('/pages/alerts/index' + (this.unitId ? f.query({ unit_id: this.unitId }) : '')) },
})
