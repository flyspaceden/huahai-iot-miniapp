// 预警详情：数值大字、近 2 小时曲线、时间线、“我来处理”与处理表单、补充备注。
// 微信通知点开即到这里：?alert_id=&organization_id=（不是当前公司时先请用户切换公司）。
const f = require('../../../services/farm')
const alerts = require('../../../services/alerts')

const sameScope = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }
const MEASURE_OPTIONS = alerts.MEASURES.map(m => ({ ...m, on: false }))

Page({
  data: { alert: null, loading: false, error: '', otherCompany: false, canRead: true, busy: '', actionError: '', formOpen: false, measures: MEASURE_OPTIONS, note: '', workOrder: true, formError: '', extraNote: '' },
  onLoad(options = {}) {
    this.alertId = options.alert_id || ''
    this.targetCompany = options.organization_id || ''
    this.commands = {}
  },
  onShow() {
    if (!f.requireCompany(this)) return
    const scope = f.session.snapshot()
    if (this.targetCompany && this.targetCompany !== scope.organizationId) { this.setData({ otherCompany: true, alert: null, loading: false }); return }
    if (!this.alertId) { this.setData({ error: '通知里的预警信息不完整，请到预警列表查看' }); return }
    if (f.permissions()['iot.alerts.read'] !== true) { this.setData({ canRead: false, alert: null, error: '当前账号没有预警查看权限，请联系公司负责人' }); return }
    this.setData({ otherCompany: false, canRead: true })
    return this.reload()
  },
  onHide() { this.sequence = (this.sequence || 0) + 1 },
  onPullDownRefresh() { return Promise.resolve(this.reload()).finally(() => wx.stopPullDownRefresh()) },
  async reload() {
    if (this.data.otherCompany || !this.data.canRead || !this.alertId) return
    const scope = f.session.snapshot(), sequence = this.sequence = (this.sequence || 0) + 1
    const active = () => sequence === this.sequence && sameScope(scope)
    this.setData({ loading: true, error: '' })
    try {
      const data = await alerts.api.detail(f, this.alertId)
      if (active()) this.show(data)
    } catch (error) {
      if (active()) this.setData({ alert: null, error: error.status === 404 ? '这条预警不存在，或你没有这口塘的查看权限' : f.displayError(error) })
    } finally {
      if (active()) this.setData({ loading: false })
    }
  },
  show(data) {
    const alert = alerts.detailView(data)
    this.setData({ alert, formOpen: this.data.formOpen && alert.condition === 'ACTIVE' })
  },
  // 同一个动作、同样内容重试时沿用同一个命令号（网络断了重点不会重复登记）；内容变了换新号。
  command(kind, body) {
    const key = JSON.stringify(body), held = this.commands[kind]
    const id = held && held.key === key ? held.id : f.uuid()
    this.commands[kind] = { key, id }
    return { client_command_id: id, ...body }
  },
  settle(kind) { delete this.commands[kind] },
  async run(kind, send) {
    if (this.data.busy) return false
    const scope = f.session.snapshot()
    this.setData({ busy: kind, actionError: '', formError: '' })
    try {
      const data = await send()
      if (!sameScope(scope)) return false
      this.settle(kind)
      this.show(data)
      return data
    } catch (error) {
      if (!sameScope(scope)) return false
      if (error.status && error.status < 500 && error.status !== 408) this.settle(kind)
      this.setData({ actionError: f.displayError(error) })
      // 别人先处理了 / 预警刚升级或已结束：重新读一次，让页面显示最新状态。
      if (error.status === 409) await this.reload()
      return false
    } finally {
      if (sameScope(scope)) this.setData({ busy: '' })
    }
  },
  async primary() {
    const alert = this.data.alert
    if (!alert || alert.condition !== 'ACTIVE') return
    if (alert.handling === 'NONE') return this.claim()
    alerts.collectGrant(f)
    this.setData({ formOpen: true, formError: '' })
  },
  async claim() {
    const alert = this.data.alert
    if (!alert || !alert.canClaim) return
    alerts.collectGrant(f)
    const body = this.command('claim', { revision: alert.revision })
    const done = await this.run('claim', () => alerts.api.claim(f, alert.alert_id, body))
    if (done) this.setData({ formOpen: true })
  },
  toggleMeasure(e) {
    const code = e.currentTarget.dataset.code
    this.setData({ measures: this.data.measures.map(m => m.code === code ? { ...m, on: !m.on } : m), formError: '' })
  },
  noteInput(e) { this.setData({ note: e.detail.value }) },
  workOrderChange() { this.setData({ workOrder: !this.data.workOrder }) },
  closeForm() { if (!this.data.busy) this.setData({ formOpen: false, formError: '' }) },
  async handle() {
    const alert = this.data.alert
    if (!alert || alert.condition !== 'ACTIVE') return
    const measures = this.data.measures.filter(m => m.on).map(m => m.code)
    if (!measures.length) { this.setData({ formError: '请至少选一项处理措施' }); return }
    const note = String(this.data.note || '').trim()
    if (note.length > 500) { this.setData({ formError: '备注最多 500 字' }); return }
    alerts.collectGrant(f)
    const repair = alert.kind === 'DEVICE' && measures.includes('DEVICE_REPAIR') && this.data.workOrder
    const body = this.command('handle', { revision: alert.revision, measures, note: note || null, create_work_order: repair })
    const done = await this.run('handle', () => alerts.api.handle(f, alert.alert_id, body))
    if (!done) return
    this.setData({ formOpen: false, note: '', measures: MEASURE_OPTIONS })
    const order = done.work_order
    wx.showToast({ title: order ? (order.created ? '已记录，并生成报修单' : order.reused ? '已记录，沿用未完成的报修单' : order.reason || '已记录') : '已记录处理', icon: 'none' })
  },
  extraInput(e) { this.setData({ extraNote: e.detail.value }) },
  async addNote() {
    const alert = this.data.alert, note = String(this.data.extraNote || '').trim()
    if (!alert || !note) return
    if (note.length > 500) { this.setData({ actionError: '备注最多 500 字' }); return }
    alerts.collectGrant(f)
    const body = this.command('note', { note })
    const done = await this.run('note', () => alerts.api.note(f, alert.alert_id, body))
    if (done) this.setData({ extraNote: '' })
  },
  pond() { if (this.data.alert && this.data.alert.unit_id) f.route('/pages/alerts/pond/index' + f.query({ unit_id: this.data.alert.unit_id })) },
  list() { f.route('/pages/alerts/index') },
  switchCompany() { f.route(this.alertLoginPath()) },
  alertLoginPath() { return this.targetCompany ? '/pages/login/index' + f.query({ alert_company: this.targetCompany, alert_id: this.alertId }) : '' },
})
