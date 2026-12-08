// 预警详情：数值大字、近 2 小时曲线、时间线、“我来处理”与处理表单（措施 + 备注 + 照片）、补充备注。
// 微信通知点开即到这里：?alert_id=&organization_id=（不是当前公司时先请用户切换公司）；列表上认领后带 form=1 直接展开表单。
const f = require('../../../services/farm')
const alerts = require('../../../services/alerts')

const sameScope = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }
const measureOptions = alert => alerts.measuresFor(alert).map(m => ({ ...m, on: false }))
const MEASURE_OPTIONS = measureOptions({ kind: 'WATER', unit_type: 'POND' })
// 备注示例按预警种类给，不在地块和天气预警上出现“增氧机”
const notePlaceholder = alert => alert.kind === 'WEATHER' ? '例如：已疏通排水沟' : alert.kind === 'DEVICE' ? '例如：重新接好了电源' : alert.unit_type === 'FIELD' ? '例如：灌溉了 1 小时' : '例如：开了两台增氧机'
// 天气预警不挂单元：照片要归到这个基地里的某个在用单元（后端只收本基地单元的照片）。
// 按预警的 station_id 找本账号能看到的单元；旧接口没有 station_id 时退回按基地名找（同名基地可能挑错）。
function baseUnits(alert) {
  if (!alert || alert.kind !== 'WEATHER') return []
  const boot = f.session.load('bootstrap', {}) || {}, directory = f.session.load('directory', {}) || {}
  const ids = alert.station_id ? [alert.station_id] : [...(boot.stations || []), ...(directory.stations || [])].filter(s => s && s.name && s.name === alert.station_name).map(s => s.station_id)
  return (boot.units || []).filter(u => u && u.unit_id && ids.includes(u.station_id) && (!u.status || u.status === 'ACTIVE')).map(u => ({ unit_id: u.unit_id, name: u.name || u.code || '未命名单元' }))
}
const MAX_PHOTOS = 6

Page({
  data: { photoUnits: [], photoUnitIndex: 0, placeholder: '例如：开了两台增氧机', alert: null, loading: false, error: '', otherCompany: false, canRead: true, canPhoto: false, busy: '', actionError: '', formOpen: false, measures: MEASURE_OPTIONS, note: '', workOrder: true, formError: '', extraNote: '', photos: [], photoError: '', takeoverText: '', workOrderNotice: '', workOrderTone: '' },
  onLoad(options = {}) {
    this.alertId = options.alert_id || ''
    this.targetCompany = options.organization_id || ''
    this.openForm = options.form === '1' || options.form === 1
    this.commands = alerts.commandIds(() => f.uuid())
    this.mine = false
  },
  onShow() {
    if (!f.requireCompany(this)) return
    const scope = f.session.snapshot()
    if (this.targetCompany && this.targetCompany !== scope.organizationId) { this.setData({ otherCompany: true, alert: null, loading: false }); return }
    if (!this.alertId) { this.setData({ error: '通知里的预警信息不完整，请到预警列表查看' }); return }
    const permissions = f.permissions()
    if (permissions['iot.alerts.read'] !== true) { this.setData({ canRead: false, alert: null, error: '当前账号没有预警查看权限，请联系场长或公司超级管理员' }); return }
    this.setData({ otherCompany: false, canRead: true, canPhoto: permissions['photos.submit'] === true })
    alerts.refreshChannels(f)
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
      if (active()) this.setData({ alert: null, error: error.status === 404 ? '这条预警不存在，或你没有查看权限' : f.displayError(error) })
    } finally {
      if (active()) this.setData({ loading: false })
    }
  },
  show(data) {
    const alert = alerts.detailView(data)
    let formOpen = this.data.formOpen
    if (this.openForm && alert.condition === 'ACTIVE') { formOpen = true; this.openForm = false }
    const patch = { alert, formOpen: formOpen && alert.condition === 'ACTIVE', takeoverText: this.takeover(alert) }
    // 措施按预警类型给：设备离线只有检修/误报/其他；类型变了才重置勾选。
    const allowed = alerts.measuresFor(alert)
    if (this.data.measures.length !== allowed.length || this.data.measures.some(m => !allowed.some(o => o.code === m.code))) patch.measures = measureOptions(alert)
    patch.placeholder = notePlaceholder(alert)
    if (alert.kind === 'WEATHER') { const units = baseUnits(alert); patch.photoUnits = units; if (this.data.photoUnitIndex >= units.length) patch.photoUnitIndex = 0 }
    if (typeof wx.setNavigationBarTitle === 'function') wx.setNavigationBarTitle({ title: alert.kindTitle || '预警详情' })
    this.setData(patch)
  },
  // 别人正在处理：提交前先说清楚“提交后改由你处理”（后端允许接手并留记录）。
  // 优先用后端的 claimed_by_me / handled_by_me；旧后端没有这两个字段时按姓名比较，本页刚认领过的算自己。
  takeover(alert) {
    if (alert.condition !== 'ACTIVE' || alert.handling === 'NONE' || this.mine) return ''
    const who = alert.handling === 'HANDLED' ? alert.handled_by_name || alert.claimed_by_name : alert.claimed_by_name
    if (typeof alert.claimed_by_me === 'boolean') {
      if (alert.claimed_by_me || alert.handled_by_me === true) return ''
      return '由' + (who || '其他人') + '处理中，提交将改由你处理'
    }
    const me = (f.session.snapshot().user || {}).display_name
    if (!who || (me && who === me)) return ''
    return '由' + who + '处理中，提交将改由你处理'
  },
  async run(kind, send) {
    if (this.data.busy) return false
    const scope = f.session.snapshot()
    // 动作开始就让之前还在路上的读取作废，避免旧结果盖掉动作结果。
    this.sequence = (this.sequence || 0) + 1
    this.setData({ busy: kind, actionError: '', formError: '', loading: false })
    try {
      const data = await send()
      if (!sameScope(scope)) return false
      this.commands.settle(kind)
      this.show(data)
      return data
    } catch (error) {
      if (!sameScope(scope)) return false
      this.commands.failed(kind, error)
      this.setData({ actionError: error && error.reason_code === 'MEASURE_NOT_ALLOWED' ? '设备离线预警只能选“设备检修 / 误报 / 其他”，请重新选择后提交' : f.displayError(error) })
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
    this.setData({ formOpen: true, formError: '' })
  },
  async claim() {
    const alert = this.data.alert
    if (!alert || !alert.canClaim) return
    alerts.collectGrant(f)
    const body = this.commands.body('claim', { revision: alert.revision })
    const done = await this.run('claim', () => alerts.api.claim(f, alert.alert_id, body))
    if (done) { this.mine = true; this.setData({ formOpen: true, takeoverText: '' }) }
  },
  toggleMeasure(e) {
    const code = e.currentTarget.dataset.code
    this.setData({ measures: this.data.measures.map(m => m.code === code ? { ...m, on: !m.on } : m), formError: '' })
  },
  noteInput(e) { this.setData({ note: e.detail.value }) },
  workOrderChange() { this.setData({ workOrder: !this.data.workOrder }) },
  closeForm() { if (!this.data.busy) this.setData({ formOpen: false, formError: '' }) },
  // 照片在线直传：先上传原图拿到照片编号，再随“已处理”提交。失败就在表单里说明，不影响不带照片提交。
  async addPhoto(e) {
    const alert = this.data.alert
    if (!alert || !this.data.canPhoto || this.data.photos.length >= MAX_PHOTOS) return
    // 天气预警：照片归到选中的本基地单元；一个都没有就不能附照片
    const photoUnit = alert.kind === 'WEATHER' ? (this.data.photoUnits[this.data.photoUnitIndex] || {}).unit_id : alert.unit_id
    if (alert.kind === 'WEATHER' && !photoUnit) { this.setData({ photoError: '找不到这个基地里你能看的塘或地块，暂时不能附照片，可以不带照片提交。' }); return }
    const source = e.currentTarget.dataset.source === 'album' ? 'album' : 'camera'
    const scope = f.session.snapshot()
    let file
    try { file = await alerts.capturePhoto(f, source) } catch (error) {
      if (!sameScope(scope) || /cancel/i.test(String(error && (error.errMsg || error.message) || ''))) return
      this.setData({ photoError: '照片没有拍成：' + f.displayError(error) + '。可以不带照片直接提交。' })
      return
    }
    if (!sameScope(scope)) return
    const key = file.client_asset_id || String(Date.now())
    this.setData({ photoError: '', photos: this.data.photos.concat({ key, path: file.local_path, state: 'uploading', photo_id: '' }) })
    const patch = values => { if (sameScope(scope) && this.data.photos.some(p => p.key === key)) this.setData({ photos: this.data.photos.map(p => p.key === key ? { ...p, ...values } : p) }) }
    try {
      const photoId = await alerts.registerPhoto(f, file, source, photoUnit)
      patch({ state: 'done', photo_id: photoId })
    } catch (error) {
      patch({ state: 'failed' })
      if (sameScope(scope)) this.setData({ photoError: '照片上传失败：' + f.displayError(error) + '。可以移除后不带照片提交。' })
    }
  },
  // 天气预警换照片归属的单元：已拍的照片归在原单元，换了就清掉重拍，免得提交时混着两处。
  photoUnitChange(e) {
    const index = Number(e.detail.value)
    if (!this.data.photoUnits[index] || index === this.data.photoUnitIndex) return
    this.setData({ photoUnitIndex: index, photos: [], photoError: '' })
  },
  removePhoto(e) {
    const key = e.currentTarget.dataset.key
    this.setData({ photos: this.data.photos.filter(p => p.key !== key), photoError: '' })
  },
  async handle() {
    const alert = this.data.alert
    if (!alert || alert.condition !== 'ACTIVE') return
    const measures = this.data.measures.filter(m => m.on).map(m => m.code)
    if (!measures.length) { this.setData({ formError: '请至少选一项处理措施' }); return }
    const note = String(this.data.note || '').trim()
    if (note.length > 500) { this.setData({ formError: '备注最多 500 字' }); return }
    alerts.collectGrant(f)
    const repair = alert.kind === 'DEVICE' && measures.includes('DEVICE_REPAIR') && this.data.workOrder
    const photoIds = this.data.photos.filter(p => p.state === 'done' && p.photo_id).map(p => p.photo_id)
    const skipped = this.data.photos.filter(p => p.state !== 'done').length
    const body = this.commands.body('handle', { revision: alert.revision, measures, note: note || null, photo_ids: photoIds, create_work_order: repair })
    const done = await this.run('handle', () => alerts.api.handle(f, alert.alert_id, body))
    if (!done) return
    this.mine = true
    const order = done.work_order
    const notice = order ? (order.created ? '已生成报修单' : order.reused ? '沿用了这台网关未完成的报修单' : '未生成报修单：' + (order.reason || '原因未知')) : ''
    this.setData({ formOpen: false, note: '', measures: measureOptions(alert), photos: [], photoError: '', takeoverText: '', workOrderNotice: notice, workOrderTone: order && !order.created && !order.reused ? 'warn' : 'ok' })
    wx.showToast({ title: skipped ? '已记录；' + skipped + ' 张未上传成功的照片没有附上' : '已记录处理', icon: 'none' })
  },
  extraInput(e) { this.setData({ extraNote: e.detail.value }) },
  async addNote() {
    const alert = this.data.alert, note = String(this.data.extraNote || '').trim()
    if (!alert || !note) return
    if (note.length > 500) { this.setData({ actionError: '备注最多 500 字' }); return }
    alerts.collectGrant(f)
    const body = this.commands.body('note', { note })
    const done = await this.run('note', () => alerts.api.note(f, alert.alert_id, body))
    if (done) this.setData({ extraNote: '' })
  },
  pond() { if (this.data.alert && this.data.alert.unit_id) f.route('/pages/alerts/pond/index' + f.query({ unit_id: this.data.alert.unit_id })) },
  list() { f.route('/pages/alerts/index') },
  switchCompany() { f.route(this.alertLoginPath()) },
  alertLoginPath() { return this.targetCompany ? '/pages/login/index' + f.query({ alert_company: this.targetCompany, alert_id: this.alertId }) : '' },
})
