// 人员管理名单：待批准卡片 + 名单 + 添加人员。场长只会拿到本基地的人，越界由服务端拒绝。
const f = require('../../services/farm')
const P = require('../../services/people')
Page({
  data: { session: {}, loading: false, error: '', notice: '', allowed: false, authority: { pendingCount: 0 }, applications: [], members: [], query: '', hasMore: false, cursor: '', loadingMore: false, busyId: '' },
  onShow() { this.hidden = false; return this.reload() },
  onHide() { this.hidden = true; this.sequence = (this.sequence || 0) + 1 },
  onUnload() { this.onHide() },
  async reload() {
    if (!f.requireCompany(this)) return
    const sequence = this.sequence = (this.sequence || 0) + 1, scope = f.session.snapshot()
    const active = () => !this.hidden && sequence === this.sequence && f.session.matches(scope)
    this.setData({ loading: true, error: '' })
    try {
      const authority = await P.api.authority(f)
      if (!active()) return
      if (authority.kind === 'NONE') { this.setData({ allowed: false, loading: false, error: '当前账号没有人员管理权限' }); return }
      const [result, applications] = await Promise.all([P.api.members(f, { q: this.data.query.trim() }), P.api.pending(f)])
      if (!active()) return
      this.setData({ allowed: true, authority, loading: false, applications, members: (result.items || []).map(P.memberView), hasMore: !!result.has_more, cursor: result.next_cursor || '' })
    } catch (error) { if (active()) f.error(this, error) }
  },
  queryInput(e) { this.setData({ query: e.detail.value }) },
  search() { if (!this.data.loading) return this.reload() },
  async more() {
    if (!this.data.hasMore || this.data.loadingMore || this.data.loading) return
    const scope = f.session.snapshot(), sequence = this.sequence
    this.setData({ loadingMore: true })
    try {
      const result = await P.api.members(f, { q: this.data.query.trim(), cursor: this.data.cursor })
      if (this.hidden || sequence !== this.sequence || !f.session.matches(scope)) return
      this.setData({ members: this.data.members.concat((result.items || []).map(P.memberView)), hasMore: !!result.has_more, cursor: result.next_cursor || '' })
    } catch (error) { if (!this.hidden) f.error(this, error) }
    finally { if (!this.hidden) this.setData({ loadingMore: false }) }
  },
  add() { wx.navigateTo({ url: '/people/add/index' }) },
  open(e) { wx.navigateTo({ url: '/people/person/index?id=' + encodeURIComponent(e.currentTarget.dataset.id) }) },
  approve(e) { wx.navigateTo({ url: '/people/add/index?request=' + encodeURIComponent(e.currentTarget.dataset.id) }) },
  // 不通过只要求写原因；通过要走“职责 → 范围”两步，所以跳到分步页。
  reject(e) {
    const item = this.data.applications.find(row => row.request_id === e.currentTarget.dataset.id)
    if (!item || this.data.busyId) return
    wx.showModal({
      title: '不通过', editable: true, placeholderText: '请写明不通过的原因', confirmText: '不通过',
      success: res => {
        if (!res || !res.confirm) return
        const reason = String(res.content || '').trim()
        if (!reason) { wx.showToast({ title: '请写明不通过的原因', icon: 'none' }); return }
        return this.sendReject(item, reason)
      }
    })
  },
  async sendReject(item, reason) {
    const scope = f.session.snapshot()
    this.setData({ busyId: item.request_id, error: '' })
    try {
      await P.api.decide(f, item.request_id, { client_command_id: f.uuid(), expected_version: item.version, decision: 'REJECTED', reason })
      if (this.hidden || !f.session.matches(scope)) return
      wx.showToast({ title: '已不通过', icon: 'none' })
      await this.reload()
    } catch (error) { if (!this.hidden) f.error(this, error) }
    finally { if (!this.hidden) this.setData({ busyId: '' }) }
  }
})
