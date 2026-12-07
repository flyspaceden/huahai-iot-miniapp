// 记一条种植记录：选类型、时间（最近 30 天内、北京时间）、说明，施肥 / 打药多“用了什么、用量”，可附照片。
// 照片走现有的在线上传（services/alerts 的拍照和照片登记，类别 NORMAL“普通照片”，归到这块地）。
// 提交时生成一次命令编号，网络失败再点用同一个，不会记两条；内容改了才换新编号。
const f = require('../../services/farm')
const alerts = require('../../services/alerts')
const s = require('../shared')

const enc = encodeURIComponent
const sameScope = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }

Page({
  data: { unitId: '', unitName: '', canRecord: true, canPhoto: false, types: s.TYPES, type: '', material: false, day: '', time: '', minDay: '', maxDay: '', note: '', materialName: '', materialAmount: '', photos: [], photoError: '', error: '', busy: false, limits: s.LIMITS },
  onLoad(options = {}) {
    this.unitId = options.unit_id || ''
    this.commands = s.commandHolder(() => f.uuid())
    const now = Date.now()
    this.setData({ day: s.dayOf(now), time: s.timeOf(now), minDay: s.dayOf(now - 30 * 86400000), maxDay: s.dayOf(now) })
  },
  onShow() {
    if (!f.requireCompany(this)) return
    const permissions = f.permissions()
    const unit = (f.session.load('bootstrap', {}).units || []).find(u => u.unit_id === this.unitId)
    this.setData({ unitId: this.unitId, unitName: unit ? unit.name : '', canRecord: permissions['production.observation'] === true, canPhoto: permissions['photos.submit'] === true })
    if (!this.unitId) this.setData({ error: '没有指定地块，请从地块详情进入' })
    else if (permissions['production.observation'] !== true) this.setData({ error: '当前账号没有记录农事的权限，请联系场长或公司超级管理员' })
  },
  pickType(e) {
    const code = e.currentTarget.dataset.code
    if (!s.TYPE_LABELS[code]) return
    this.setData({ type: code, material: s.needsMaterial(code), error: '' })
  },
  dayChange(e) { this.setData({ day: e.detail.value, error: '' }) },
  timeChange(e) { this.setData({ time: e.detail.value, error: '' }) },
  noteInput(e) { this.setData({ note: e.detail.value }) },
  materialNameInput(e) { this.setData({ materialName: e.detail.value }) },
  materialAmountInput(e) { this.setData({ materialAmount: e.detail.value }) },
  form() {
    const d = this.data
    return { record_type: d.type, day: d.day, time: d.time, note: d.note, material_name: d.materialName, material_amount: d.materialAmount, photo_ids: d.photos.filter(p => p.state === 'done' && p.photo_id).map(p => p.photo_id) }
  },
  async addPhoto(e) {
    if (!this.data.canPhoto || this.data.photos.length >= s.LIMITS.photos || !this.unitId) return
    const source = e.currentTarget.dataset.source === 'album' ? 'album' : 'camera'
    const scope = f.session.snapshot()
    let file
    try { file = await alerts.capturePhoto(f, source) } catch (error) {
      if (!sameScope(scope) || /cancel/i.test(String(error && (error.errMsg || error.message) || ''))) return
      this.setData({ photoError: '照片没有拍成：' + f.displayError(error) + '。可以不带照片提交。' })
      return
    }
    if (!sameScope(scope)) return
    const key = file.client_asset_id || String(Date.now())
    this.setData({ photoError: '', photos: this.data.photos.concat({ key, path: file.local_path, state: 'uploading', photo_id: '' }) })
    const patch = values => { if (sameScope(scope) && this.data.photos.some(p => p.key === key)) this.setData({ photos: this.data.photos.map(p => p.key === key ? { ...p, ...values } : p) }) }
    try {
      patch({ state: 'done', photo_id: await alerts.registerPhoto(f, file, source, this.unitId, { category: 'NORMAL', note: '种植记录照片' }) })
    } catch (error) {
      patch({ state: 'failed' })
      if (sameScope(scope)) this.setData({ photoError: '照片上传失败：' + f.displayError(error) + '。可以移除后不带照片提交。' })
    }
  },
  removePhoto(e) { const key = e.currentTarget.dataset.key; this.setData({ photos: this.data.photos.filter(p => p.key !== key), photoError: '' }) },
  async submit() {
    if (this.data.busy || !this.data.canRecord || !this.unitId) return
    if (this.data.photos.some(p => p.state === 'uploading')) { this.setData({ error: '照片还在上传，请稍等' }); return }
    const form = this.form()
    try { s.validate(form) } catch (error) { this.setData({ error: error.message }); return }
    const body = this.commands.body(form)
    const skipped = this.data.photos.filter(p => p.state !== 'done').length
    const scope = f.session.snapshot()
    this.setData({ busy: true, error: '' })
    try {
      await f.api.post('/units/' + enc(this.unitId) + '/planting-records', body)
      if (!sameScope(scope)) return
      this.commands.settle()
      wx.showToast({ title: skipped ? '已记录；' + skipped + ' 张未上传成功的照片没有附上' : '已记录', icon: 'none' })
      wx.navigateBack({ fail: () => f.route('/planting/list/index' + f.query({ unit_id: this.unitId })) })
    } catch (error) {
      if (!sameScope(scope)) return
      this.commands.failed(error)
      const retry = !error.status || error.status >= 500 || error.status === 408
      this.setData({ error: f.displayError(error) + (retry ? '。内容不变再点一次提交不会重复记录。' : '') })
    } finally {
      if (sameScope(scope)) this.setData({ busy: false })
    }
  },
})
