// 某块地的种植记录：时间新的在前，可切换看作废的；能记的人可以新记；“作废”只在后端给 can_void 的记录上出（本人或公司管理员）。
const f = require('../../services/farm')
const s = require('../shared')

const enc = encodeURIComponent
const sameScope = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }

Page({
  data: { canPhotos: false, unitId: '', unitName: '', canRead: true, canRecord: false, showVoided: false, items: [], loading: false, loadingMore: false, hasMore: false, error: '', voiding: '' },
  onLoad(options = {}) { this.unitId = options.unit_id || '' },
  onShow() {
    if (!f.requireCompany(this)) return
    const permissions = f.permissions()
    const unit = (f.session.load('bootstrap', {}).units || []).find(u => u.unit_id === this.unitId)
    this.setData({ unitId: this.unitId, unitName: unit ? unit.name : '', canRead: permissions['production.read'] === true, canRecord: permissions['production.observation'] === true, canPhotos: permissions['photos.read'] === true })
    if (typeof wx.setNavigationBarTitle === 'function') wx.setNavigationBarTitle({ title: unit ? unit.name + ' · 种植记录' : '种植记录' })
    if (!this.unitId) { this.setData({ items: [], error: '没有指定地块，请从地块详情进入' }); return }
    if (permissions['production.read'] !== true) { this.setData({ items: [], error: '当前账号没有生产记录查看权限，请联系场长或公司超级管理员' }); return }
    return this.reload()
  },
  onHide() { this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.onHide() },
  onPullDownRefresh() { return Promise.resolve(this.reload()).finally(() => wx.stopPullDownRefresh()) },
  onReachBottom() { return this.more() },
  path(cursor) { return '/units/' + enc(this.unitId) + '/planting-records' + f.query({ limit: 20, include_voided: this.data.showVoided ? 'true' : undefined, cursor }) },
  async reload() {
    if (!this.unitId || !this.data.canRead) return
    const scope = f.session.snapshot(), sequence = this.sequence = (this.sequence || 0) + 1
    const active = () => sequence === this.sequence && sameScope(scope)
    this.setData({ loading: true, error: '' })
    try {
      const page = await f.api.get(this.path())
      if (!active()) return
      this.cursor = page.next_cursor || null
      this.setData({ items: (page.items || []).map(row => s.recordView(row)), hasMore: !!this.cursor })
    } catch (error) {
      if (active()) this.setData({ items: [], error: error.status === 404 ? '这块地不存在，或你没有查看权限' : f.displayError(error) })
    } finally {
      if (active()) this.setData({ loading: false })
    }
  },
  async more() {
    if (!this.cursor || this.data.loadingMore || this.data.loading) return
    const scope = f.session.snapshot(), sequence = this.sequence, cursor = this.cursor
    const active = () => sequence === this.sequence && sameScope(scope)
    this.setData({ loadingMore: true })
    try {
      const page = await f.api.get(this.path(cursor))
      if (!active()) return
      const known = new Set(this.data.items.map(row => row.record_id))
      this.cursor = page.next_cursor || null
      this.setData({ items: this.data.items.concat((page.items || []).filter(row => !known.has(row.record_id)).map(row => s.recordView(row))), hasMore: !!this.cursor })
    } catch (error) {
      if (active()) wx.showToast({ title: f.displayError(error), icon: 'none' })
    } finally {
      if (active()) this.setData({ loadingMore: false })
    }
  },
  toggleVoided() { this.setData({ showVoided: !this.data.showVoided, items: [] }); return this.reload() },
  create() { if (this.data.canRecord && this.unitId) f.route('/planting/new/index' + f.query({ unit_id: this.unitId })) },
  // 照片在“现场照片”的照片详情里看
  photo(e) { if (!this.data.canPhotos) return; const id = e.currentTarget.dataset.id; if (id) f.route('/pages/gallery/detail/index?id=' + enc(id)) },
  // 作废要二次确认；只有本人或公司管理员能作废，其他人后端会拒绝并说明
  voidRecord(e) {
    const row = this.data.items.find(item => item.record_id === e.currentTarget.dataset.id)
    if (!row || row.voided || !row.canVoid || this.data.voiding || !this.data.canRecord) return
    return new Promise(resolve => wx.showModal({
      title: '作废这条' + row.title + '记录？', content: s.VOID_CONFIRM, confirmText: '作废', confirmColor: '#A33D31',
      success: result => resolve(result && result.confirm ? this.doVoid(row) : null), fail: () => resolve(null),
    }))
  },
  async doVoid(row) {
    const scope = f.session.snapshot()
    this.setData({ voiding: row.record_id })
    try {
      const done = await f.api.post('/units/' + enc(this.unitId) + '/planting-records/' + enc(row.record_id) + '/void', {})
      if (!sameScope(scope)) return
      wx.showToast({ title: '已作废', icon: 'none' })
      // 接口回了这条记录就按它重算；没回（假值）时 row 已是换算过的显示行，直接标成已作废——
      // 不能再交给 recordView（它要原始行，会把标题退回“种植记录”、丢掉时间和用料）
      const view = done && done.record_id ? s.recordView(done) : { ...row, voided: true, canVoid: false }
      this.setData({ items: this.data.showVoided ? this.data.items.map(item => item.record_id === row.record_id ? view : item) : this.data.items.filter(item => item.record_id !== row.record_id) })
    } catch (error) {
      if (sameScope(scope)) wx.showToast({ title: f.displayError(error), icon: 'none' })
    } finally {
      if (sameScope(scope)) this.setData({ voiding: '' })
    }
  },
})
