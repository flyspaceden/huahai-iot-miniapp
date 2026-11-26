// 设备与报修：本塘（?unit_id=）或全部可见设备，异常的排在前面；后端标了 can_report 且没有未完成报修单的设备可一键报修，
// 可选填说明与现场照片。提交后设备行和“报修记录”显示 已报修 / 维修中 / 已完成。
const f = require('../../services/farm')
const devices = require('../../services/devices')
const alerts = require('../../services/alerts')

const sameScope = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }
const EMPTY_FORM = { title: '', detail: '' }

Page({
  data: { unitId: '', unitName: '', loading: false, error: '', denied: false, problems: [], normal: [], records: [], count: 0, sheet: null, form: EMPTY_FORM, photos: [], photoError: '', saving: false, sheetError: '', canPhoto: false, maxPhotos: devices.MAX_PHOTOS, words: { unit: '塘' } },
  onLoad(options = {}) {
    this.unitId = options.unit_id || ''
    this.commands = alerts.commandIds(() => f.uuid())
  },
  onShow() {
    if (!f.requireCompany(this)) return
    const permissions = f.permissions(), words = f.words()
    const unit = this.unitId ? (f.session.load('bootstrap', {}).units || []).find(u => u.unit_id === this.unitId) : null
    // 叫法按公司类型：锦鲤公司“鱼池”，水产公司“塘”。
    this.setData({ words, unitId: this.unitId, unitName: unit ? unit.name : this.unitId ? '本' + words.unit : '', canPhoto: permissions['photos.submit'] === true })
    if (this.unitId && wx.setNavigationBarTitle) wx.setNavigationBarTitle({ title: (unit ? unit.name + ' · ' : '') + '设备与报修' })
    if (!devices.canView(permissions)) { this.setData({ denied: true, error: '当前账号没有设备查看权限，请联系公司负责人', problems: [], normal: [], records: [] }); return }
    this.setData({ denied: false })
    return this.reload()
  },
  onHide() { this.sequence = (this.sequence || 0) + 1 },
  onPullDownRefresh() { return Promise.resolve(this.reload()).finally(() => wx.stopPullDownRefresh()) },
  async reload() {
    if (this.data.denied) return
    const scope = f.session.snapshot(), sequence = this.sequence = (this.sequence || 0) + 1
    const active = () => sequence === this.sequence && sameScope(scope)
    this.setData({ loading: true, error: '' })
    try {
      const filter = this.unitId ? { unit_id: this.unitId } : {}
      const [board, orders] = await Promise.all([devices.api.board(f, filter), devices.api.orders(f, filter)])
      if (!active()) return
      this.devices = {}
      const view = devices.boardView(board, f.items(orders), { unitId: this.unitId })
      for (const d of view.problems.concat(view.normal)) this.devices[d.device_id] = d
      this.setData(view)
    } catch (error) {
      if (!active()) return
      this.setData({ error: devices.errorText(f, error), ...(error && error.status === 403 ? { problems: [], normal: [], records: [], count: 0 } : {}) })
    } finally {
      if (active()) this.setData({ loading: false })
    }
  },
  openRepair(e) {
    const device = (this.devices || {})[e.currentTarget.dataset.id]
    if (!device || !device.canRepair || this.data.saving) return
    alerts.collectGrant(f)
    this.setData({ sheet: { device_id: device.device_id, name: device.name, placeText: device.placeText, statusText: device.statusText, unit_id: device.unit_id }, form: { title: devices.defaultTitle(device), detail: '' }, photos: [], photoError: '', sheetError: '' })
  },
  closeRepair() { if (!this.data.saving) this.setData({ sheet: null }) },
  noop() {},
  input(e) {
    const field = e.currentTarget.dataset.field
    // 错误提示已经是空就不再清，免得每个按键都触发重排
    if (field === 'title' || field === 'detail') this.setData({ ['form.' + field]: e.detail.value, ...(this.data.sheetError ? { sheetError: '' } : {}) })
  },
  // 现场照片：在线直传到设备所在塘（没装在塘里的设备不能拍）。失败只在表单里说明，不影响不带照片提交。
  async addPhoto(e) {
    const sheet = this.data.sheet
    if (!sheet || !sheet.unit_id || !this.data.canPhoto || this.data.saving || this.data.photos.length >= devices.MAX_PHOTOS) return
    const source = e.currentTarget.dataset.source === 'album' ? 'album' : 'camera'
    const scope = f.session.snapshot()
    let file
    try { file = await alerts.capturePhoto(f, source) } catch (error) {
      if (!sameScope(scope) || /cancel/i.test(String(error && (error.errMsg || error.message) || ''))) return
      this.setData({ photoError: '照片没有拍成：' + f.displayError(error) + '。可以不带照片直接报修。' })
      return
    }
    if (!sameScope(scope) || this.data.sheet !== sheet) return
    const key = file.client_asset_id || String(Date.now())
    this.setData({ photoError: '', photos: this.data.photos.concat({ key, path: file.local_path, state: 'uploading', photo_id: '' }) })
    const patch = values => { if (sameScope(scope) && this.data.sheet === sheet && this.data.photos.some(p => p.key === key)) this.setData({ photos: this.data.photos.map(p => p.key === key ? { ...p, ...values } : p) }) }
    try {
      patch({ state: 'done', photo_id: await devices.registerPhoto(f, file, source, sheet.unit_id) })
    } catch (error) {
      patch({ state: 'failed' })
      if (sameScope(scope) && this.data.sheet === sheet) this.setData({ photoError: '照片上传失败：' + f.displayError(error) + '。可以移除后不带照片报修。' })
    }
  },
  removePhoto(e) {
    if (this.data.saving) return
    const key = e.currentTarget.dataset.key
    this.setData({ photos: this.data.photos.filter(p => p.key !== key), photoError: '' })
  },
  // 同一内容重试沿用同一命令号（网络断了重点不会重复报修）；成功或明确被拒后换新号。
  async submit() {
    const sheet = this.data.sheet, device = sheet && (this.devices || {})[sheet.device_id]
    if (!sheet || !device || this.data.saving) return
    if (this.data.photos.some(p => p.state === 'uploading')) { this.setData({ sheetError: '照片还在上传，请稍等' }); return }
    const photoIds = this.data.photos.filter(p => p.state === 'done' && p.photo_id).map(p => p.photo_id)
    let body
    try { body = this.commands.body('repair:' + device.device_id, devices.orderPayload(device, this.data.form, photoIds)) } catch (error) { this.setData({ sheetError: error.message }); return }
    const scope = f.session.snapshot()
    // 提交开始就让还在路上的读取作废，避免旧清单把“已报修”翻回去。
    this.sequence = (this.sequence || 0) + 1
    this.setData({ saving: true, sheetError: '', loading: false })
    try {
      await devices.api.create(f, body)
      if (!sameScope(scope)) return
      this.commands.settle('repair:' + device.device_id)
      this.setData({ saving: false, sheet: null, photos: [] })
      wx.showToast({ title: '已报修', icon: 'success' })
      return this.reload()
    } catch (error) {
      if (!sameScope(scope)) return
      this.commands.failed('repair:' + device.device_id, error)
      this.setData({ saving: false, sheetError: devices.errorText(f, error) })
    }
  },
  allDevices() { this.unitId = ''; this.setData({ unitId: '', unitName: '' }); if (wx.setNavigationBarTitle) wx.setNavigationBarTitle({ title: '设备与报修' }); return this.reload() },
})
