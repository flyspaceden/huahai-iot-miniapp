// 某块地的种植记录：时间新的在前，滑到底接着加载，可按类型和时间筛、切换看作废的；能记的人可以新记；“作废”只在后端给 can_void 的记录上出（本人或公司管理员）。
const f = require('../../services/farm')
const s = require('../shared')
const { createList, listEvents, listQuery, blank } = require('../../services/list-view')

const enc = encodeURIComponent
const sameScope = scope => { const now = f.session.snapshot(); return now.userId === scope.userId && now.organizationId === scope.organizationId && now.generation === scope.generation }

Page({
  ...listEvents,
  data: { canPhotos: false, unitId: '', unitName: '', canRead: true, canRecord: false, showVoided: false, list: blank(), error: '', voiding: '' },
  onLoad(options = {}) {
    this.unitId = options.unit_id || ''
    const page = this
    this.list = createList(this, 'list', {
      name: '种植记录', id: 'record_id',
      get empty() { return page.data.canRecord ? '还没有种植记录。农事做完记一笔，理赔时可作依据' : '还没有种植记录' },
      filters: [{ key: 'record_type', label: '做了什么', options: s.TYPES.map(({ code, label }) => ({ value: code, label })) }, { key: 'time', label: '时间', kind: 'time' }],
      scope: () => { const now = f.session.snapshot(); return [now.userId, now.organizationId, now.generation].join('|') },
      // 这个接口一批最多 50 条；回来时要重读更多条，由列表分几次取齐
      load: query => f.api.get('/units/' + enc(this.unitId) + '/planting-records?' + listQuery({ ...query, limit: Math.min(50, query.limit) }) + (this.data.showVoided ? '&include_voided=true' : '')),
      view: row => s.recordView(row), errorText: error => error.status === 404 ? '这块地不存在，或你没有查看权限' : f.displayError(error),
    })
  },
  onShow() {
    if (!f.requireCompany(this)) return
    const permissions = f.permissions()
    const unit = (f.session.load('bootstrap', {}).units || []).find(u => u.unit_id === this.unitId)
    this.setData({ unitId: this.unitId, unitName: unit ? unit.name : '', canRead: permissions['production.read'] === true, canRecord: permissions['production.observation'] === true, canPhotos: permissions['photos.read'] === true })
    if (typeof wx.setNavigationBarTitle === 'function') wx.setNavigationBarTitle({ title: unit ? unit.name + ' · 种植记录' : '种植记录' })
    if (!this.unitId) { this.setData({ error: '没有指定地块，请从地块详情进入' }); return }
    if (permissions['production.read'] !== true) { this.setData({ error: '当前账号没有生产记录查看权限，请联系场长或公司超级管理员' }); return }
    this.setData({ error: '' })
    return this.list.refresh()
  },
  onHide() { this.list.stop() },
  onUnload() { this.onHide() },
  onPullDownRefresh() { return Promise.resolve(this.ready() ? this.list.refresh() : null).finally(() => wx.stopPullDownRefresh()) },
  onReachBottom() { if (this.ready()) return this.list.more() },
  ready() { return !!this.unitId && this.data.canRead },
  toggleVoided() { if (!this.ready()) return; this.setData({ showVoided: !this.data.showVoided }); return this.list.load() },
  create() { if (this.data.canRecord && this.unitId) f.route('/planting/new/index' + f.query({ unit_id: this.unitId })) },
  // 照片在“现场照片”的照片详情里看
  photo(e) { if (!this.data.canPhotos) return; const id = e.currentTarget.dataset.id; if (id) f.route('/pages/gallery/detail/index?id=' + enc(id)) },
  // 作废要二次确认；只有本人或公司管理员能作废，其他人后端会拒绝并说明
  voidRecord(e) {
    const row = this.data.list.items.find(item => item.record_id === e.currentTarget.dataset.id)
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
      // 只动这一行，不整列重读：看已作废时留着并标上，不看时拿掉。接口回了这条记录就按它重算，没回就只标作废
      if (this.data.showVoided) this.list.patch(row.record_id, done && done.record_id ? done : { voided: true, can_void: false })
      else this.list.remove(row.record_id)
    } catch (error) {
      if (sameScope(scope)) wx.showToast({ title: f.displayError(error), icon: 'none' })
    } finally {
      if (sameScope(scope)) this.setData({ voiding: '' })
    }
  },
})
