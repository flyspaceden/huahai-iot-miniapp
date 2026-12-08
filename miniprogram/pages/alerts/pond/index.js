// 本塘读数与提醒：近 24 小时各指标读数曲线（带提醒线）、指标开关与阈值、接收人、我还能收几条提醒、发送测试提醒。
// 读数只要监测查看权限；提醒设置部分要预警查看权限（没有就只显示读数）。
// 不带 ?unit_id= 打开时先列出各塘（开了几项、有没有人收、探头问题），点进某口塘再设置。
const f = require('../../../services/farm')
const alerts = require('../../../services/alerts')

const sameScope = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }

Page({
  data: {
    unitId: '', unitName: '', units: [], loading: false, error: '', canRead: true, canTelemetry: false, canConfigure: false, canPickMembers: false,
    readings: [], readingsLoading: false, readingsError: '',
    version: 0, items: [], recipients: [], recipientsVersion: 0, recipientsFallback: false,
    saving: '', itemsError: '', recipientsError: '', members: [], memberIndex: 0,
    remainingText: '', remainingLow: false, oaText: '', smsText: '', testResults: [], testError: '',
    words: { unit: '塘' }, isField: false, place: '本塘', hasField: false,
  },
  onLoad(options = {}) {
    this.unitId = options.unit_id || ''
    this.focus = { gateway_id: options.gateway_id || '', channel_id: options.channel_id || '' }
    this.commands = alerts.commandIds(() => f.uuid())
  },
  onShow() {
    if (!f.requireCompany(this)) return
    const permissions = f.permissions(), words = f.words()
    const unit = this.unitId ? (f.session.load('bootstrap', {}).units || []).find(u => u.unit_id === this.unitId) : null
    this.unit = unit || (this.unitId ? { unit_id: this.unitId } : null)
    const canRead = permissions['iot.alerts.read'] === true, canTelemetry = permissions['iot.telemetry.read'] === true && !!this.unitId
    // 地块叫“这块地”，不出现“塘”；列表里有地块时标题改成“塘或地块”。
    const isField = !!(unit && unit.unit_type === 'FIELD'), hasField = (f.session.load('bootstrap', {}).units || []).some(u => u && u.unit_type === 'FIELD')
    // 叫法按公司类型：锦鲤公司“鱼池”，水产公司“塘”；锦鲤公司的列表页导航栏标题跟着改。
    this.setData({ isField, hasField, place: isField ? '这块地' : '本' + words.unit, words, unitId: this.unitId, unitName: unit ? unit.name : this.unitId ? '本' + words.unit : '', canRead, canTelemetry, canConfigure: canRead && permissions['iot.alerts.configure'] === true, canPickMembers: permissions['members.read'] === true })
    if (!this.unitId && f.isKoi()) wx.setNavigationBarTitle({ title: '本' + words.unit + '提醒' })
    if (!canRead && !canTelemetry) { this.setData({ error: this.unitId ? '当前账号没有监测数据或预警查看权限，请联系场长或公司超级管理员' : '当前账号没有预警查看权限，请联系场长或公司超级管理员' }); return }
    if (this.unitId) wx.setNavigationBarTitle({ title: (unit ? unit.name + ' · ' : '') + (canRead ? '读数与提醒' : '读数') })
    return this.reload()
  },
  onHide() { this.sequence = (this.sequence || 0) + 1 },
  onPullDownRefresh() { return Promise.resolve(this.reload()).finally(() => wx.stopPullDownRefresh()) },
  async reload() {
    if (!this.data.canRead && !this.data.canTelemetry) return
    const scope = f.session.snapshot(), sequence = this.sequence = (this.sequence || 0) + 1
    const active = () => sequence === this.sequence && sameScope(scope)
    // 换账号/公司/塘时先丢掉上一次的读数，避免把别的塘（别的公司）的曲线画出来；
    // 同一口塘下拉刷新时保留旧曲线直到新读数到达，不闪成空白。
    const readingsKey = [scope.userId, scope.organizationId, scope.generation, this.unitId].join(':')
    const keep = readingsKey === this.readingsKey
    this.readingsKey = readingsKey
    if (!keep) this.readingsRaw = []
    this.setData({ loading: true, error: '', readingsError: '', ...(keep ? {} : { readings: [] }) })
    const side = [this.data.canRead ? this.loadChannels() : null, this.data.canTelemetry ? this.loadReadings(active) : null]
    try {
      if (!this.data.canRead) return
      if (!this.unitId) {
        const overview = await alerts.api.overview(f)
        if (!active()) return
        const types = new Map((f.session.load('bootstrap', {}).units || []).map(x => [x.unit_id, x.unit_type]))
        this.setData({ units: (overview.units || []).map(u => ({ ...u, isField: types.get(u.unit_id) === 'FIELD', summary: (u.enabled_count ? '已开 ' + u.enabled_count + ' 项' : '未开提醒') + ' · ' + (u.recipient_count ? u.recipient_count + ' 人接收' : '无人接收'), problemText: (u.problems || []).join('；') })) })
        return
      }
      const settings = await alerts.api.settings(f, this.unitId)
      if (active()) this.apply(settings)
    } catch (error) {
      if (active()) this.setData({ error: f.displayError(error) })
    } finally {
      await Promise.all(side)
      if (active()) this.setData({ loading: false })
    }
  },
  async loadReadings(active) {
    this.setData({ readingsLoading: true, readingsError: '' })
    try {
      const readings = await alerts.loadReadings(f, this.unit, this.focus)
      if (!active()) return
      this.readingsRaw = readings
      this.attachThresholds()
    } catch (error) {
      if (!active()) return
      this.readingsRaw = []
      this.setData({ readings: [], readingsError: f.displayError(error) })
    } finally {
      if (active()) this.setData({ readingsLoading: false })
    }
  },
  // 曲线上画出本塘已开启提醒项的预警线和严重线。
  attachThresholds() {
    const items = this.data.items || []
    this.setData({ readings: (this.readingsRaw || []).map(r => ({ ...r, thresholds: alerts.thresholdsFor(items.find(i => i.metric_code === r.metric_code)) })) })
  },
  async loadChannels() {
    const scope = f.session.snapshot()
    const value = await alerts.refreshChannels(f)
    if (!sameScope(scope)) return
    this.setData(value ? alerts.channelsView(value) : { remainingText: '提醒次数暂时读不到', remainingLow: false })
  },
  // 只改接收人时不覆盖还没保存的提醒项输入。
  apply(settings, { items = true } = {}) {
    const view = alerts.settingsView(settings, { reveal: this.data.canConfigure, me: f.session.snapshot().userId, place: this.data.isField ? '这块地' : undefined, field: this.data.isField })
    this.setData({ ...(items ? { version: view.version, items: view.items } : {}), recipients: view.recipients, recipientsVersion: view.recipientsVersion, recipientsFallback: view.recipientsFallback })
    if (items) this.attachThresholds()
  },
  openUnit(e) { const id = e.currentTarget.dataset.id; if (id) f.route('/pages/alerts/pond/index' + f.query({ unit_id: id })) },
  toggleItem(e) {
    if (!this.data.canConfigure) return
    const index = Number(e.currentTarget.dataset.index)
    this.setData({ ['items[' + index + '].enabled']: !!e.detail.value, ['items[' + index + '].touched']: true, itemsError: '' })
  },
  itemInput(e) {
    const { index, field } = e.currentTarget.dataset
    if (!['warn_low', 'warn_high', 'crit_low', 'crit_high', 'sustain_minutes'].includes(field)) return
    this.setData({ ['items[' + Number(index) + '].' + field]: e.detail.value, ['items[' + Number(index) + '].touched']: true, itemsError: '' })
  },
  // 写操作开始就让还在路上的读取作废（旧版本号不会覆盖保存结果）。
  beginWrite(kind, patch) { this.sequence = (this.sequence || 0) + 1; this.setData({ saving: kind, loading: false, ...patch }) },
  // 保存的列表就是本塘全部提醒项，带上读到时的版本号，别人刚改过会提示刷新。超时后再点保存沿用同一命令号。
  async saveItems() {
    if (!this.data.canConfigure || this.data.saving) return
    let items
    try { items = alerts.itemsPayload(this.data.items) } catch (error) { this.setData({ itemsError: error.message }); return }
    const scope = f.session.snapshot()
    const body = this.commands.body('items', { expected_version: this.data.version, items })
    this.beginWrite('items', { itemsError: '' })
    try {
      const result = await alerts.api.saveItems(f, this.unitId, body)
      if (!sameScope(scope)) return
      this.commands.settle('items')
      this.apply(result)
      wx.showToast({ title: '已保存', icon: 'success' })
    } catch (error) {
      if (!sameScope(scope)) return
      this.commands.failed('items', error)
      this.setData({ itemsError: f.displayError(error) + (error.status === 409 ? '（下拉刷新后再改）' : '') })
    } finally {
      if (sameScope(scope)) this.setData({ saving: '' })
    }
  },
  manualIds() { return this.data.recipients.filter(r => r.manual).map(r => r.user_id) },
  async saveRecipients(userIds) {
    if (!this.data.canConfigure || this.data.saving) return
    const scope = f.session.snapshot()
    const body = this.commands.body('recipients', { expected_version: this.data.recipientsVersion, user_ids: userIds })
    this.beginWrite('recipients', { recipientsError: '' })
    try {
      const result = await alerts.api.saveRecipients(f, this.unitId, body)
      if (!sameScope(scope)) return
      this.commands.settle('recipients')
      this.apply(result, { items: false })
      this.setData({ members: [] })
    } catch (error) {
      if (!sameScope(scope)) return
      this.commands.failed('recipients', error)
      this.setData({ recipientsError: f.displayError(error) + (error.status === 409 ? '（下拉刷新后再改）' : '') })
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
      this.setData({ members, memberIndex: 0, recipientsError: members.length ? '' : this.data.place + '没有其他可添加的成员' })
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
    if (this.data.saving || !this.data.canRead) return
    alerts.collectGrant(f)
    const scope = f.session.snapshot()
    const body = this.commands.body('test', {})
    this.setData({ saving: 'test', testError: '', testResults: [] })
    try {
      const result = await alerts.api.test(f, body)
      if (!sameScope(scope)) return
      this.commands.settle('test')
      this.setData({ testResults: alerts.testResultsView(result.results) })
      this.loadChannels()
    } catch (error) {
      if (!sameScope(scope)) return
      this.commands.failed('test', error)
      this.setData({ testError: f.displayError(error) })
    } finally {
      if (sameScope(scope)) this.setData({ saving: '' })
    }
  },
  // 用户主动要多攒次数：不受“还剩 ≥20 条 / 2 分钟一次”的节流限制。
  moreGrants() {
    alerts.collectGrant(f, { force: true }).then(result => { if (result) this.loadChannels() })
  },
  alerts() { f.route('/pages/alerts/index' + (this.unitId ? f.query({ unit_id: this.unitId }) : '')) },
})
